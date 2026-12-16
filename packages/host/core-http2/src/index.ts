/** node:http2 - not available on this host; see node:http. */

function unavailable(): never {
  const err = new Error('node:http2 is not available on this host: the mobile surface uses the native bridge transport') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export const connect = unavailable
export const createServer = unavailable
export const createSecureServer = unavailable
export const constants = {}
export default { connect, createServer, createSecureServer, constants }
