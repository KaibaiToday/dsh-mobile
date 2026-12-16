/** Native save requests and their completed SAF results. */
export interface NativeSaveRequest {
  readonly url: string
  readonly name?: string
  readonly mediaType?: string
  readonly mode: 'download' | 'saveAs'
}

/** The saved destination is an Android content URI, not a filesystem path. */
export type NativeSaveResult = { readonly status: 'cancelled' } | { readonly status: 'saved'; readonly path: string }

interface Reply { readonly type: string; readonly id?: string; readonly message?: string; readonly path?: string }

const EVENT = 'dshm:mobile-download-port'
const LIMIT = 1024 * 1024 * 1024
const CHUNK = 64 * 1024
const TIMEOUT = 300_000

/** Owns one native message port and serializes acknowledged SAF writes. */
export class DownloadBridge {
  private port: MessagePort | undefined
  private disposed = false
  private sequence = 0
  private readonly pending = new Map<string, { id: string; resolve: (reply: Reply) => void; reject: (error: Error) => void }>()
  private readonly ready: Promise<MessagePort>
  private readyPort!: (port: MessagePort) => void
  private readyReject!: (error: Error) => void
  private readonly timer = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly onPort = (event: MessageEvent<string>): void => this.receive(event.data)
  private readonly onPortError = (): void => this.rejectAll(new Error('Native download channel failed'))
  private readonly onAnnouncement = (event: Event): void => {
    const port = (event as CustomEvent<MessagePort>).detail
    if (port) this.attach(port)
  }

  constructor(private readonly target: Window = window, private readonly fetcher: typeof fetch = fetch) {
    this.ready = new Promise((resolve, reject) => { this.readyPort = resolve; this.readyReject = reject })
    target.addEventListener(EVENT, this.onAnnouncement)
  }

  /** Send a URL or Blob through the native save picker and await a completed URI. */
  async save(request: NativeSaveRequest, signal: AbortSignal): Promise<NativeSaveResult> {
    signal.throwIfAborted()
    if (this.disposed) throw new Error('Mobile file actions disposed')
    const port = await this.waitPort(signal)
    const url = new URL(request.url, this.target.location.href)
    if (url.protocol !== 'blob:' && url.origin !== this.target.location.origin) throw new Error('Cross-origin downloads are not supported')
    const response = await this.fetcher(url.href, { credentials: 'same-origin', referrerPolicy: 'no-referrer', signal })
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'Download authorization failed' : 'Download request failed')
    const reader = response.body?.getReader()
    if (!reader) throw new Error('Download response has no readable body')
    const id = String(++this.sequence)
    const completion = this.wait(id, 'saved', signal)
    port.postMessage(JSON.stringify({ type: 'begin', id, name: request.name ?? this.filename(url), mime: response.headers.get('content-type') ?? request.mediaType ?? 'application/octet-stream' }))
    let total = 0
    try {
      await this.wait(id, 'ready', signal)
      while (true) {
        signal.throwIfAborted()
        const part = await reader.read()
        if (part.done) break
        total += part.value.byteLength
        if (part.value.byteLength > CHUNK || total > LIMIT) throw new Error('Download exceeds the 1 GiB native limit')
        port.postMessage(JSON.stringify({ type: 'chunk', id, data: this.encode(part.value) }))
        await this.wait(id, 'ack', signal)
      }
      port.postMessage(JSON.stringify({ type: 'finish', id }))
      const reply = await completion
      if (reply.type !== 'saved' || !reply.path?.startsWith('content://')) throw new Error('Native save did not return a content URI')
      return { status: 'saved', path: reply.path }
    } catch (error) {
      try { port.postMessage(JSON.stringify({ type: 'cancel', id })) } catch { /* Port may be closed by navigation. */ }
      reader.cancel(error).catch(() => {})
      this.clear(id)
      throw error instanceof Error ? error : new Error(String(error))
    }
  }

  /** Close pending writes and remove listeners when the Client plugin unloads. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.target.removeEventListener(EVENT, this.onAnnouncement)
    this.port?.removeEventListener('message', this.onPort)
    this.port?.removeEventListener('messageerror', this.onPortError)
    this.port?.close()
    this.port = undefined
    this.rejectAll(new Error('Mobile file actions disposed'))
    this.readyReject(new Error('Native download port was not received'))
  }

  private attach(port: MessagePort): void {
    if (this.disposed) { port.close(); return }
    this.port?.close()
    this.port = port
    port.addEventListener('message', this.onPort)
    port.addEventListener('messageerror', this.onPortError)
    port.start()
    this.readyPort(port)
  }

  private waitPort(signal: AbortSignal): Promise<MessagePort> {
    if (this.port) return Promise.resolve(this.port)
    return new Promise((resolve, reject) => {
      const abort = (): void => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      signal.addEventListener('abort', abort, { once: true })
      this.ready.then(port => { signal.removeEventListener('abort', abort); resolve(port) }, error => { signal.removeEventListener('abort', abort); reject(error) })
    })
  }

  private wait(id: string, type: string, signal: AbortSignal): Promise<Reply> {
    return new Promise((resolve, reject) => {
      if (!this.timer.has(id)) this.armTimeout(id)
      const abort = (): void => {
        this.pending.delete(`${id}:${type}`)
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        if (![...this.pending.values()].some(pending => pending.id === id)) this.clear(id)
      }
      signal.addEventListener('abort', abort, { once: true })
      this.pending.set(`${id}:${type}`, { id, resolve: reply => { signal.removeEventListener('abort', abort); resolve(reply) }, reject: error => { signal.removeEventListener('abort', abort); reject(error) } })
    })
  }

  private receive(raw: string): void {
    let message: Reply
    try { message = JSON.parse(raw) as Reply } catch { this.rejectAll(new Error('Malformed native save reply')); return }
    if (!message.id) return
    const terminal = message.type === 'cancelled' || message.type === 'error'
    const waiter = this.pending.get(`${message.id}:${message.type}`)
    if (!waiter && !terminal) return
    const timer = this.timer.get(message.id)
    if (timer) clearTimeout(timer)
    this.timer.delete(message.id)
    if (terminal) {
      const error = message.type === 'cancelled' ? new DOMException('Save cancelled', 'AbortError') : new Error(message.message ?? 'Native save failed')
      for (const [key, pending] of [...this.pending]) {
        if (pending.id === message.id) { this.pending.delete(key); pending.reject(error) }
      }
      return
    }
    this.pending.delete(`${message.id}:${message.type}`)
    waiter?.resolve(message)
    if ([...this.pending.values()].some(pending => pending.id === message.id)) this.armTimeout(message.id)
  }

  private armTimeout(id: string): void {
    const timer = setTimeout(() => {
      const error = new Error('Native save timed out')
      for (const [key, pending] of [...this.pending]) if (pending.id === id) { this.pending.delete(key); pending.reject(error) }
      this.timer.delete(id)
    }, TIMEOUT)
    this.timer.set(id, timer)
  }

  private clear(id: string): void {
    for (const [key, pending] of this.pending) if (pending.id === id) this.pending.delete(key)
    const timer = this.timer.get(id)
    if (timer) clearTimeout(timer)
    this.timer.delete(id)
  }
  private rejectAll(error: Error): void {
    for (const [key, waiter] of this.pending) { this.pending.delete(key); waiter.reject(error) }
    for (const [id, timer] of this.timer) { clearTimeout(timer); this.timer.delete(id) }
  }
  private filename(url: URL): string { return decodeURIComponent(url.pathname.split('/').pop() || 'download') }
  private encode(bytes: Uint8Array): string {
    let text = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) text += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
    return btoa(text)
  }
}
