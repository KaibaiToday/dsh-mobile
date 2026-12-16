/** util.isDeepStrictEqual - structural equality with Object.is semantics for leaves. */

function tagOf(value: unknown): string { return Object.prototype.toString.call(value) }

/**
 * Compare two values the way Node's strict deep equality does.
 * @param a - left value.
 * @param b - right value.
 * @returns true when the values are indistinguishable under Object.is at the leaves.
 */
export function isDeepStrictEqual(a: unknown, b: unknown): boolean {
  const seen = new Map<unknown, unknown>()
  const eq = (x: unknown, y: unknown): boolean => {
    if (Object.is(x, y)) return true
    if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false
    if (tagOf(x) !== tagOf(y)) return false
    const previous = seen.get(x)
    if (previous !== undefined) return previous === y
    seen.set(x, y)

    if (x instanceof Date && y instanceof Date) return x.getTime() === y.getTime()
    if (x instanceof RegExp && y instanceof RegExp) return x.source === y.source && x.flags === y.flags
    if (x instanceof Error && y instanceof Error) return x.name === y.name && x.message === y.message
    if (ArrayBuffer.isView(x) && ArrayBuffer.isView(y)) {
      const left = new Uint8Array(x.buffer, x.byteOffset, x.byteLength)
      const right = new Uint8Array(y.buffer, y.byteOffset, y.byteLength)
      if (left.length !== right.length) return false
      for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
      return true
    }
    if (x instanceof Map && y instanceof Map) {
      if (x.size !== y.size) return false
      for (const [key, value] of x) {
        if (!y.has(key)) return false
        if (!eq(value, y.get(key))) return false
      }
      return true
    }
    if (x instanceof Set && y instanceof Set) {
      if (x.size !== y.size) return false
      for (const value of x) if (!y.has(value)) return false
      return true
    }
    const xKeys = Object.keys(x as object)
    const yKeys = Object.keys(y as object)
    if (xKeys.length !== yKeys.length) return false
    for (const key of xKeys) {
      if (!Object.prototype.hasOwnProperty.call(y, key)) return false
      if (!eq((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key])) return false
    }
    return true
  }
  return eq(a, b)
}
