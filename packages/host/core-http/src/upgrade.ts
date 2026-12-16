import { Emitter } from '@dshm/host-events'

const upgradeWebSocket = Symbol.for('dshm.http.websocketUpgrade')

/** The txiki managed handle deliberately does not expose a TCP byte stream. */
export interface NativeWebSocket {
  readonly data: unknown
  readonly bufferedAmount: number
  sendText(text: string): void
  sendBinary(data: ArrayBuffer | ArrayBufferView): void
  ping?(data: ArrayBuffer | ArrayBufferView): void
  close(code?: number, reason?: string): void
}

interface WebSocketCallbacks {
  open(ws: NativeWebSocket): void
  message(ws: NativeWebSocket, data: string | ArrayBuffer): void
  close(ws: NativeWebSocket, code: number, reason: string): void
  error?(ws: NativeWebSocket, error: unknown): void
  pong?(ws: NativeWebSocket, data: ArrayBuffer): void
}

export interface NativeUpgradeServer {
  upgrade(request: Request, options: { data: unknown; headers?: Record<string, string> }): boolean
}

/** Socket-shaped admission token for Node upgrade listeners, not a raw socket. */
export class UpgradeSocket extends Emitter {
  #destroyed = false
  #accept: ((headers?: Record<string, string>) => boolean) | undefined
  #callbacks: WebSocketCallbacks | undefined
  #native: NativeWebSocket | undefined
  #pending: ReturnType<typeof setTimeout> | undefined
  readonly remoteAddress: string | undefined

  constructor(server: NativeUpgradeServer, request: Request, remoteAddress?: string) {
    super()
    this.remoteAddress = remoteAddress
    this.#accept = (headers) => server.upgrade(request, { data: this, headers })
  }

  get destroyed(): boolean { return this.#destroyed }

  [upgradeWebSocket](callbacks: WebSocketCallbacks, headers?: Record<string, string>): boolean {
    if (this.destroyed || this.#accept === undefined) return false
    const accept = this.#accept
    this.#accept = undefined
    if (!accept(headers)) return false
    this.#callbacks = callbacks
    // Native normally establishes synchronously or on the next event-loop turn.
    // A failed handshake may never call close on an unestablished handle.
    this.#pending = setTimeout(() => this.destroy(), 10_000)
    return true
  }

  /** Seal admission immediately after the listener returns. */
  seal(): void {
    this.#accept = undefined
    if (this.#callbacks === undefined) this.destroy()
  }

  end(): this { return this.destroy() }

  destroy(error?: unknown): this {
    if (this.destroyed) return this
    this.#destroyed = true
    this.#accept = undefined
    this.#clearPending()
    if (this.#native !== undefined) this.#native.close()
    setTimeout(() => {
      try { if (error !== undefined) this.emit('error', error) }
      finally { this.emit('close') }
    }, 0)
    return this
  }

  #clearPending(): void {
    if (this.#pending !== undefined) clearTimeout(this.#pending)
    this.#pending = undefined
  }

  open(ws: NativeWebSocket): void {
    this.#clearPending()
    this.#native = ws
    if (this.destroyed) { ws.close(); return }
    this.#callbacks?.open(ws)
  }

  message(ws: NativeWebSocket, data: string | ArrayBuffer): void {
    if (!this.destroyed) this.#callbacks?.message(ws, data)
  }

  error(ws: NativeWebSocket, error: unknown): void {
    if (!this.destroyed) this.#callbacks?.error?.(ws, error)
  }

  pong(ws: NativeWebSocket, data: ArrayBuffer): void {
    if (!this.destroyed) this.#callbacks?.pong?.(ws, data)
  }

  close(ws: NativeWebSocket, code: number, reason: string): void {
    this.#native = undefined
    const callbacks = this.#callbacks
    this.#callbacks = undefined
    this.destroy()
    callbacks?.close(ws, code, reason)
  }
}

/** Each native connection retains its token in the upgrade's per-socket data. */
export const nativeWebSocketCallbacks: WebSocketCallbacks = {
  open: (ws) => defer(ws, (token) => token.open(ws)),
  message: (ws, data) => defer(ws, (token) => token.message(ws, data)),
  close: (ws, code, reason) => defer(ws, (token) => token.close(ws, code, reason)),
  error: (ws, error) => defer(ws, (token) => token.error(ws, error)),
  pong: (ws, data) => defer(ws, (token) => token.pong(ws, data)),
}

function defer(ws: NativeWebSocket, run: (token: UpgradeSocket) => void): void {
  const token = ws.data
  // Run user callbacks outside libwebsockets' event callback, in arrival order.
  if (token instanceof UpgradeSocket) setTimeout(() => run(token), 0)
}
