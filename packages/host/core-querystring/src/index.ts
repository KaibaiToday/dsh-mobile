/** Host implementation of node:querystring (the legacy URL-encoded helpers). */

/**
 * Parse an application/x-www-form-urlencoded string.
 * @param input - query string, with or without a leading '?'.
 */
export function parse(input: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  const text = String(input).replace(/^\?/, '')
  if (text === '') return out
  for (const pair of text.split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    const rawKey = eq < 0 ? pair : pair.slice(0, eq)
    const rawValue = eq < 0 ? '' : pair.slice(eq + 1)
    const key = decodeURIComponent(rawKey.replace(/\+/g, ' '))
    const value = decodeURIComponent(rawValue.replace(/\+/g, ' '))
    const existing = out[key]
    if (existing === undefined) out[key] = value
    else if (Array.isArray(existing)) existing.push(value)
    else out[key] = [existing, value]
  }
  return out
}

/**
 * Serialise an object into an x-www-form-urlencoded string.
 * @param input - values to encode; arrays repeat the key.
 */
export function stringify(input: Record<string, unknown>): string {
  const parts: string[] = []
  const encode = (value: unknown): string => encodeURIComponent(String(value))
  for (const key of Object.keys(input)) {
    const value = input[key]
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) parts.push(encode(key) + '=' + encode(item))
    } else {
      parts.push(encode(key) + '=' + encode(value))
    }
  }
  return parts.join('&')
}

export function escape(value: string): string { return encodeURIComponent(String(value)) }
export function unescape(value: string): string { return decodeURIComponent(String(value)) }

export default { parse, stringify, escape, unescape }
