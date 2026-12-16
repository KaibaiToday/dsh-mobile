/** Host implementation of node:url.
 *
 * URL and URLSearchParams come from the runtime globals (installed by
 * @dshm/runtime-txiki); this module adds Node's two path conversions, which are what
 * the closure actually imports.
 */

/** Percent-decode a file URL path, tolerating malformed escapes as Node does. */
function decodePath(value: string): string {
  try { return decodeURIComponent(value) } catch { return value }
}

/**
 * Convert a file: URL to a filesystem path.
 * @param url - a file URL, string or URL object.
 */
export function fileURLToPath(url: string | URL): string {
  const parsed = typeof url === 'string' ? new globalThis.URL(url) : url
  if (parsed.protocol !== 'file:') {
    throw new TypeError('The URL must be of scheme file')
  }
  let pathname = decodePath(parsed.pathname)
  // Windows file URLs may carry a leading slash before the drive letter.
  if (/^\/[A-Za-z]:/.test(pathname)) pathname = pathname.slice(1)
  if (parsed.hostname !== '' && parsed.hostname !== 'localhost') {
    return '//' + parsed.hostname + pathname
  }
  return pathname
}

/**
 * Convert a filesystem path to a file: URL.
 * @param path - absolute path in the host namespace.
 */
export function pathToFileURL(path: string): URL {
  const normalized = String(path).replace(/\\/g, '/')
  const withLeadingSlash = normalized.startsWith('/') ? normalized : '/' + normalized
  return new globalThis.URL('file://' + withLeadingSlash.split('/').map((segment) => {
    if (segment === '') return ''
    // A drive letter stays literal; everything else is percent-encoded.
    if (/^[A-Za-z]:$/.test(segment)) return segment
    return encodeURIComponent(segment)
  }).join('/'))
}

/** Node keeps these on the module too. */
export const URL_ = globalThis.URL
export const URLSearchParams_ = globalThis.URLSearchParams
export { urlToHttpOptions } from './http-options.ts'

export default { fileURLToPath, pathToFileURL, URL: globalThis.URL, URLSearchParams: globalThis.URLSearchParams }

/** Node re-exports the WHATWG URL class; the engine provides it as a global. */
export const URL = globalThis.URL
export const URLSearchParams = globalThis.URLSearchParams
