/** Host implementation of node:https.
 *
 * txiki's server terminates TLS itself, so this is the same Node-shaped server as
 * node:http with the loaded key/certificate handed to the native listener. Clients are
 * not supported here for the same reason as node:http: outbound traffic uses fetch.
 */
import { Server, STATUS_CODES, IncomingMessage, ServerResponse } from '@dshm/host-http'

export { STATUS_CODES, IncomingMessage, ServerResponse }

/** Create a TLS server; `options.cert`/`key` are PEM text as Node accepts them. */
export function createServer(options?: Record<string, unknown> | ((req: IncomingMessage, res: ServerResponse) => void), maybeHandler?: (req: IncomingMessage, res: ServerResponse) => void): Server {
  const handler = typeof options === 'function' ? options : (maybeHandler ?? ((_req: IncomingMessage, res: ServerResponse) => { res.writeHead(404); res.end() }))
  const server = new Server(handler)
  if (options === undefined || typeof options === 'function') {
    throw Object.assign(new Error('https.createServer needs an explicit certificate and key on this host'), { code: 'ENOTSUP' })
  }
  if (typeof options === 'object') {
    const cert = options.cert
    const key = options.key
    const pem = (value: unknown, field: string): string => {
      const text = typeof value === 'string' ? value : value instanceof Uint8Array ? new TextDecoder().decode(value) : undefined
      if (!text?.trim()) throw Object.assign(new TypeError('https.createServer requires PEM ' + field), { code: 'ERR_INVALID_ARG_VALUE' })
      return text
    }
    server.setTls({ cert: pem(cert, 'cert'), key: pem(key, 'key') })
  }
  return server
}

function unavailable(operation: string): never {
  const err = new Error('node:https.' + operation + ' is not available on this host: outbound HTTPS uses the platform fetch client') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function request(): never { unavailable('request') }
export function get(): never { unavailable('get') }

export default { createServer, request, get, Server, IncomingMessage, ServerResponse, STATUS_CODES }
