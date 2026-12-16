/** node:net - sockets are not available to this host.
 *
 * Mobile traffic goes through the platform HTTP client or the remote execution world,
 * never through Node's TCP API. Entry points throw ENOTSUP naming the replacement so
 * a caller gets a diagnosis instead of a hang. isIP is pure and works.
 */

/** Node's isIP: 4 for IPv4, 6 for IPv6, 0 when it is neither. */
export function isIP(input: string): number {
  const value = String(input)
  const octets = value.split('.')
  if (octets.length === 4 && octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return 4
  if (/^[0-9a-fA-F:]+$/.test(value) && value.includes(':')) return 6
  return 0
}

function unavailable(operation: string): never {
  const err = new Error('node:net.' + operation + ' is not available on this host: outbound traffic uses the platform HTTP client, not TCP sockets') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function createServer(): never { unavailable('createServer') }
export function connect(): never { unavailable('connect') }
export function createConnection(): never { unavailable('createConnection') }

/** Node's Socket class shape; constructing one throws for the reason above. */
export class Socket {
  constructor() { unavailable('Socket') }
}

export default { isIP, createServer, connect, createConnection, Socket }
