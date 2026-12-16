/** util.inspect - enough of Node's formatter for logs and tool output.
 *
 * Node's inspect is large. This covers primitives, strings quoting, arrays,
 * objects, Map/Set, Date/RegExp/Error, depth limiting, and circular markers;
 * every covered case is frozen from Node in tests/contract/fixtures/util.cases.mjs.
 */

export interface InspectOptions {
  readonly depth?: number
  readonly colors?: boolean
  readonly compact?: boolean | number
  readonly breakLength?: number
  readonly showHidden?: boolean
}

const QUOTE = "'"

function quoteString(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(new RegExp(QUOTE, 'g'), '\\' + QUOTE)
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
  return QUOTE + escaped + QUOTE
}

function isIdentifier(key: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
}

/**
 * Render a value the way util.inspect does for the supported cases.
 * @param value - anything.
 * @param options - depth controls recursion, matching Node's default of 2.
 */
export function inspect(value: unknown, options: InspectOptions = {}): string {
  const depth = options.depth === undefined ? 2 : options.depth
  const seen = new Set<object>()

  const render = (input: unknown, level: number): string => {
    if (input === null) return 'null'
    if (input === undefined) return 'undefined'
    const type = typeof input
    if (type === 'string') return quoteString(input as string)
    if (type === 'number') return Object.is(input, -0) ? '-0' : String(input)
    if (type === 'bigint') return String(input) + 'n'
    if (type === 'boolean' || type === 'symbol') return String(input)
    if (type === 'function') {
      const fn = input as { name?: string }
      return fn.name ? '[Function: ' + fn.name + ']' : '[Function (anonymous)]'
    }
    const obj = input as object
    if (seen.has(obj)) return '[Circular *1]'
    if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? 'Invalid Date' : obj.toISOString()
    if (obj instanceof RegExp) return String(obj)
    // Node prints '<name>: <message>'. Reading stack[0] looks equivalent on V8 but
    // QuickJS puts the frame there, so build the header from the parts.
    if (obj instanceof Error) return obj.name + ': ' + obj.message
    if (level < 0) return Array.isArray(obj) ? '[Array]' : '[Object]'
    seen.add(obj)
    try {
      if (Array.isArray(obj)) {
        if (obj.length === 0) return '[]'
        const items = obj.map((item) => render(item, level - 1))
        return '[ ' + items.join(', ') + ' ]'
      }
      if (obj instanceof Map) {
        if (obj.size === 0) return 'Map(0) {}'
        const items = [...obj.entries()].map(([k, v]) => render(k, level - 1) + ' => ' + render(v, level - 1))
        return 'Map(' + obj.size + ') { ' + items.join(', ') + ' }'
      }
      if (obj instanceof Set) {
        if (obj.size === 0) return 'Set(0) {}'
        const items = [...obj.values()].map((v) => render(v, level - 1))
        return 'Set(' + obj.size + ') { ' + items.join(', ') + ' }'
      }
      const entries = Object.entries(obj as Record<string, unknown>)
      if (entries.length === 0) return '{}'
      const items = entries.map(([key, v]) => (isIdentifier(key) ? key : quoteString(key)) + ': ' + render(v, level - 1))
      return '{ ' + items.join(', ') + ' }'
    } finally {
      seen.delete(obj)
    }
  }

  return render(value, depth)
}

export { inspect as format }
