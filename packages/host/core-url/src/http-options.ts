/** url.urlToHttpOptions - the shape http.request accepts. */

/**
 * Turn a URL into http.request options.
 * @param url - parsed URL.
 */
export function urlToHttpOptions(url: URL): Record<string, unknown> {
  const options: Record<string, unknown> = {
    protocol: url.protocol,
    hostname: url.hostname,
    hash: url.hash,
    search: url.search,
    pathname: url.pathname,
    path: (url.pathname || '/') + (url.search || ''),
    href: url.href,
  }
  if (url.port !== '') options.port = Number(url.port)
  if (url.username !== '' || url.password !== '') {
    options.auth = decodeURIComponent(url.username) + ':' + decodeURIComponent(url.password)
  }
  return options
}
