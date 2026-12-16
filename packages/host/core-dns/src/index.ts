/** node:dns - replaced by the platform bridge on this host.
 *
 * Kept as a module so the dependency graph resolves, but every operation throws
 * ENOTSUP naming the replacement. A stub returning empty data would surface later
 * as a confusing bug inside a tool, which is worse than failing at the call site.
 */

export function lookup(): never {
  const err = new Error('node:dns is not available on this host: hostname resolution belongs to the platform layer (bridge.system)') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function resolve(): never {
  const err = new Error('node:dns is not available on this host: hostname resolution belongs to the platform layer (bridge.system)') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function resolve4(): never {
  const err = new Error('node:dns is not available on this host: hostname resolution belongs to the platform layer (bridge.system)') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function resolve6(): never {
  const err = new Error('node:dns is not available on this host: hostname resolution belongs to the platform layer (bridge.system)') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}


// Node's resolver option flags. DNS lookups themselves are unavailable on this host, but
// callers read these constants while building options, so they must exist.
export const ADDRCONFIG = 32
export const V4MAPPED = 8
export const ALL = 16
export const NODATA = 'ENODATA'
export const FORMERR = 'EFORMERR'
export const SERVFAIL = 'ESERVFAIL'
export const NOTFOUND = 'ENOTFOUND'
export const NOTIMP = 'ENOTIMP'
export const REFUSED = 'EREFUSED'
export const BADQUERY = 'EBADQUERY'
export const BADNAME = 'EBADNAME'
export const BADFAMILY = 'EBADFAMILY'
export const BADRESP = 'EBADRESP'
export const CONNREFUSED = 'ECONNREFUSED'
export const TIMEOUT = 'ETIMEOUT'
export const EOF = 'EOF'
export const FILE = 'EFILE'
export const NOMEM = 'ENOMEM'
export const DESTRUCTION = 'EDESTRUCTION'
export const BADSTR = 'EBADSTR'
export const BADFLAGS = 'EBADFLAGS'
export const NONAME = 'ENONAME'
export const BADHINTS = 'EBADHINTS'
export const NOTINITIALIZED = 'ENOTINITIALIZED'
export const LOADIPHLPAPI = 'ELOADIPHLPAPI'
export const ADDRGETNETWORKPARAMS = 'EADDRGETNETWORKPARAMS'
export const CANCELLED = 'ECANCELLED'

/** The promise face of the resolver; every lookup reports ENOTSUP on this host. */
export const promises = { lookup, resolve, resolve4, resolve6 }

export default { lookup, resolve, resolve4, resolve6, promises, ADDRCONFIG, V4MAPPED, ALL }
