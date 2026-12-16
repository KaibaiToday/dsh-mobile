/** Host implementation of node:http.
 *
 * txiki.js exposes a Fetch-style HTTP server (`tjs.serve`) plus a managed WebSocket
 * upgrade, so this module adapts that contract to Node's `http.createServer` shape:
 * an `IncomingMessage` fed from the request body stream, a `ServerResponse` collected
 * into a `Response`, and the usual server lifecycle events.
 *
 * `res.socket` is deliberately left undefined: upstream treats a missing socket as
 * "no raw connection", which skips response compression and header flushing that this
 * host cannot honour anyway.
 */
import { Emitter } from '@dshm/host-events'
import { Buffer } from '@dshm/host-buffer'
import { Readable } from '@dshm/host-stream'
import { nativeWebSocketCallbacks, UpgradeSocket, type NativeUpgradeServer } from './upgrade.ts'

/** HTTP status text table, as far as callers rely on it. */
export const STATUS_CODES: Record<number, string> = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content',
  301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified',
  307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 413: 'Payload Too Large',
  415: 'Unsupported Media Type', 422: 'Unprocessable Entity', 426: 'Upgrade Required',
  429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented',
  502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
}

const METHODS_WITHOUT_BODY = new Set(['GET', 'HEAD', 'DELETE', 'OPTIONS', 'TRACE'])

function lowerHeaders(from: Headers): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {}
  for (const [name, value] of from.entries()) {
    const key = name.toLowerCase()
    const existing = headers[key]
    if (key === 'set-cookie') {
      headers[key] = existing === undefined ? [value] : [...(existing as string[]), value]
    } else {
      headers[key] = existing === undefined ? value : String(existing) + ', ' + value
    }
  }
  return headers
}

/** One server request: headers, body stream, and the abort signal Node exposes. */
export class IncomingMessage extends Readable {
  method: string | undefined
  url: string | undefined
  httpVersion = '1.1'
  httpVersionMajor = 1
  httpVersionMinor = 1
  aborted = false
  complete = false
  readonly headers: Record<string, string | string[]>
  readonly rawHeaders: string[] = []
  readonly socket = undefined
  readonly signal: AbortSignal
  readonly controller: AbortController
  #body: ReadableStream<Uint8Array> | null
  #reading = false
  #reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  #detachAbort: () => void

  constructor(request: Request) {
    super()
    this.method = request.method
    this.url = new URL(request.url).pathname + new URL(request.url).search
    this.headers = lowerHeaders(request.headers)
    for (const [name, value] of Object.entries(this.headers)) {
      this.rawHeaders.push(name, Array.isArray(value) ? value.join(', ') : value)
    }
    this.controller = new AbortController()
    this.signal = this.controller.signal
    this.#body = request.body
    const onAbort = () => this.destroy(Object.assign(new Error('The request was aborted'), { code: 'ECONNRESET' }))
    // txiki server Requests have a null signal unless the native transport supplied
    // one. Keep our Node-facing controller even when no peer signal is available.
    const peerSignal = request.signal as AbortSignal | null
    this.#detachAbort = () => peerSignal?.removeEventListener('abort', onAbort)
    peerSignal?.addEventListener('abort', onAbort, { once: true })
    if (peerSignal?.aborted) queueMicrotask(onAbort)
  }

  /** Keep a single native body reader shared by events, iteration and toWeb. */
  override _read(): void {
    if (this.#reading || this.destroyed || this.complete) return
    if (this.#body === null) { this.#finishBody(); return }
    this.#reading = true
    try { this.#reader ??= this.#body.getReader() }
    catch (error) { this.#reading = false; this.destroy(error as Error); return }
    void this.#reader.read().then(({ done, value }) => {
      this.#reading = false
      if (this.destroyed) return
      if (done) { this.#finishBody(); return }
      this.push(Buffer.from(value))
    }, error => { this.#reading = false; this.destroy(error instanceof Error ? error : new Error(String(error))) })
  }

  #finishBody(): void {
    this.complete = true
    this.#detachAbort()
    this.#reader?.releaseLock()
    this.#reader = null
    this.push(null)
  }

  /** Stop native reads on early rejection, Web cancellation or peer disconnect. */
  override destroy(error?: Error): this {
    if (this.destroyed) return this
    this.#detachAbort()
    super.destroy(error)
    if (!this.complete) {
      this.aborted = true
      queueMicrotask(() => this.emit('aborted'))
      this.controller.abort(error)
    }
    const reader = this.#reader
    this.#reader = null
    if (reader) {
      void reader.cancel(error).catch(() => {}).finally(() => reader.releaseLock())
    } else if (this.#body && !this.complete) {
      void this.#body.cancel(error).catch(() => {})
    }
    return this
  }
}

/** The mutable half: headers and body writes collected into one Response. */
export class ServerResponse extends Emitter {
  statusCode = 200
  statusMessage = ''
  headersSent = false
  writableEnded = false
  finished = false
  destroyed = false
  readonly socket = undefined
  readonly req: IncomingMessage
  #headers = new Map<string, string | string[]>()
  #chunks: Uint8Array[] = []
  #controller: ReadableStreamDefaultController<Uint8Array> | null = null
  #closed: () => void
  readonly done: Promise<void>

  constructor(req: IncomingMessage) {
    super()
    this.req = req
    this.done = new Promise((resolve) => { this.#closed = resolve })
    req.once('aborted', () => {
      if (this.writableEnded || this.destroyed) return
      this.destroyed = true
      this.#closed()
      this.emit('close')
    })
  }

  setHeader(name: string, value: string | string[] | number): this {
    this.#headers.set(name.toLowerCase(), typeof value === 'number' ? String(value) : value)
    return this
  }
  getHeader(name: string): string | string[] | undefined { return this.#headers.get(name.toLowerCase()) }
  getHeaders(): Record<string, string | string[]> { return Object.fromEntries(this.#headers) }
  hasHeader(name: string): boolean { return this.#headers.has(name.toLowerCase()) }
  removeHeader(name: string): void { this.#headers.delete(name.toLowerCase()) }
  writeHead(statusCode: number, statusMessageOrHeaders?: string | Record<string, unknown>, maybeHeaders?: Record<string, unknown>): this {
    this.statusCode = statusCode
    const headers = typeof statusMessageOrHeaders === 'string' ? maybeHeaders : statusMessageOrHeaders
    if (typeof statusMessageOrHeaders === 'string') this.statusMessage = statusMessageOrHeaders
    if (headers !== undefined) for (const [k, v] of Object.entries(headers)) if (v !== undefined) this.setHeader(k, v as string | string[])
    this.headersSent = true
    return this
  }
  flushHeaders(): void { this.headersSent = true }
  write(chunk: string | Uint8Array, encodingOrCallback?: string | (() => void), maybeCallback?: () => void): boolean {
    const callback = typeof encodingOrCallback === 'function' ? encodingOrCallback : maybeCallback
    const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
    this.headersSent = true
    if (this.#controller !== null) { if (!this.writableEnded) this.#controller.enqueue(bytes) }
    else this.#chunks.push(bytes)
    callback?.()
    return true
  }
  end(chunkOrCallback?: string | Uint8Array | (() => void), encodingOrCallback?: string | (() => void)): this {
    const chunk = typeof chunkOrCallback === 'function' ? undefined : chunkOrCallback
    const callback = typeof chunkOrCallback === 'function' ? chunkOrCallback : (typeof encodingOrCallback === 'function' ? encodingOrCallback : undefined)
    if (chunk !== undefined) this.write(chunk)
    this.writableEnded = true
    this.finished = true
    this.headersSent = true
    this.#controller?.close()
    this.#closed()
    callback?.()
    this.emit('finish')
    return this
  }
  destroy(error?: Error): void {
    if (error !== undefined) this.emit('error', error)
    this.end()
  }

  /** Turn the collected writes into the Response tjs returns to the client. */
  toResponse(method: string | undefined): Response {
    const headers = new Headers()
    for (const [name, value] of this.#headers) {
      if (Array.isArray(value)) for (const item of value) headers.append(name, item)
      else headers.set(name, value)
    }
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.#controller = controller
        for (const chunk of this.#chunks) controller.enqueue(chunk)
        this.#chunks = []
        // The handler may already have finished before this stream was created.
        if (this.writableEnded) controller.close()
      },
    })
    const nullBody = method === 'HEAD' || this.statusCode === 204 || this.statusCode === 304
    return new Response(nullBody ? null : body, { status: this.statusCode, headers })
  }
}

type RequestListener = (req: IncomingMessage, res: ServerResponse) => void

/** Node-shaped HTTP server over one tjs.serve instance. */
export class Server extends Emitter {
  #handler: RequestListener
  #native: { port: number; close(): Promise<void> } | undefined
  #listenHost = '0.0.0.0'
  #tls: { cert: string; key: string } | undefined

  constructor(handler: RequestListener) {
    super()
    this.#handler = handler
  }

  /** Provide TLS material so the native listener terminates TLS itself. */
  setTls(tls: { cert: string; key: string }): void { this.#tls = tls }

  /** Start listening; the callback fires once the port is bound. */
  listen(port: number | string, hostOrCallback?: string | (() => void), maybeCallback?: () => void): this {
    const host = typeof hostOrCallback === 'string' ? hostOrCallback : undefined
    const callback = typeof hostOrCallback === 'function' ? hostOrCallback : maybeCallback
    if (host !== undefined) this.#listenHost = host
    // Command-line values arrive as text; the engine's listener requires a number and rejects
    // the whole vhost otherwise ('failed to create HTTP server vhost').
    const numericPort = typeof port === 'number' ? port : Number.parseInt(String(port), 10)
    if (!Number.isFinite(numericPort) || numericPort < 0) {
      const err = new Error('node:http listen: invalid port ' + JSON.stringify(port)) as Error & { code: string }
      err.code = 'ERR_SOCKET_BAD_PORT'
      queueMicrotask(() => this.emit('error', err))
      return this
    }
    const tjs = (globalThis as unknown as { tjs?: { serve(options: Record<string, unknown>): { port: number; close(): Promise<void> } } }).tjs
    if (tjs === undefined || typeof tjs.serve !== 'function') {
      const err = new Error('node:http needs the txiki HTTP server (tjs.serve)') as Error & { code: string }
      err.code = 'ENOTSUP'
      queueMicrotask(() => this.emit('error', err))
      return this
    }
    // The engine's server requires an explicit vhost to bind; without it lws rejects the
    // instance ('failed to create HTTP server vhost').
    this.#native = tjs.serve({
      port: numericPort,
      listenIp: this.#listenHost ?? '0.0.0.0',
      ...(this.#tls === undefined ? {} : { tls: this.#tls }),
      fetch: (request: Request, context?: { server: NativeUpgradeServer; remoteAddress?: string }) => this.#dispatch(request, context),
      websocket: nativeWebSocketCallbacks,
    })
    queueMicrotask(() => callback?.())
    return this
  }

  /** Bridge one Fetch request onto the Node handler contract. */
  async #dispatch(request: Request, context?: { server: NativeUpgradeServer; remoteAddress?: string }): Promise<Response> {
    const upgradeHeader = (request.headers.get('upgrade') ?? '').toLowerCase()
    if (upgradeHeader === 'websocket') {
      if (context !== undefined) {
        const req = new IncomingMessage(request)
        const socket = new UpgradeSocket(context.server, request, context.remoteAddress)
        try { this.emit('upgrade', req, socket, Buffer.from(new Uint8Array(0))) }
        catch (error) { socket.destroy(error) }
        finally { socket.seal() }
      }
      // txiki reads only the synchronous native upgrade decision on a WS request.
      return new Response('WebSocket upgrade required', { status: 426 })
    }
    const req = new IncomingMessage(request)
    const res = new ServerResponse(req)
    try {
      this.#handler(req, res)
    } catch (error) {
      this.emit('clientError', error)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('Internal Server Error')
    }
    // Node's contract is that the listener owns the response until it ends it. The engine,
    // however, takes a Fetch Response and streams it itself, so the collected body has to be
    // complete before it is handed over. Awaiting 'done' is what makes a handler that writes
    // asynchronously (every served asset) produce content instead of an empty reply.
    await res.done
    // The handler may answer asynchronously. The response body streams whatever it writes and
    // closes when the handler ends it, so the fetch handler returns immediately instead of
    // waiting for the whole answer — which is also what keeps long-lived SSE replies open.
    return res.toResponse(request.method)
  }

  address(): { address: string; family: string; port: number } {
    return { address: this.#listenHost, family: this.#listenHost.includes(':') ? 'IPv6' : 'IPv4', port: this.#native?.port ?? 0 }
  }
  close(callback?: (error?: Error) => void): this {
    const native = this.#native
    this.#native = undefined
    void (native?.close() ?? Promise.resolve()).then(() => {
      this.emit('close')
      callback?.()
    }, (error: Error) => callback?.(error))
    return this
  }
  closeAllConnections(): void {}
  closeIdleConnections(): void {}
  setTimeout(): this { return this }
  ref(): this { return this }
  unref(): this { return this }
}

/** Node's createServer(handler) and createServer(options, handler). */
export function createServer(optionsOrHandler?: Record<string, unknown> | RequestListener, maybeHandler?: RequestListener): Server {
  const handler = typeof optionsOrHandler === 'function' ? optionsOrHandler : (maybeHandler ?? ((_req: IncomingMessage, res: ServerResponse) => { res.writeHead(404); res.end() }))
  return new Server(handler)
}

function unavailable(operation: string): never {
  const err = new Error('node:http.' + operation + ' is not available on this host: outbound HTTP uses the platform fetch client') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

/** Outbound requests go through fetch, not this module. */
export function request(): never { unavailable('request') }
export function get(): never { unavailable('get') }

export default { createServer, request, get, Server, IncomingMessage, ServerResponse, STATUS_CODES }
