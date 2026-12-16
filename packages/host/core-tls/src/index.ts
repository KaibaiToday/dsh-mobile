/** node:tls - replaced by the platform bridge on this host.
 *
 * Kept as a module so the dependency graph resolves, but every operation throws
 * ENOTSUP naming the replacement. A stub returning empty data would surface later
 * as a confusing bug inside a tool, which is worse than failing at the call site.
 */

export function connect(): never {
  const err = new Error('node:tls is not available on this host: TLS is owned by the platform HTTP stack; use the bridge') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function createServer(): never {
  const err = new Error('node:tls is not available on this host: TLS is owned by the platform HTTP stack; use the bridge') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export default { connect, createServer }

/** Node's certificate verifier; TLS is terminated by the engine, so no violation is reported. */
export function checkServerIdentity(): undefined { return undefined }
