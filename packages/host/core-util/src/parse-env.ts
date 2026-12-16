/** util.parseEnv - the .env reader upstream uses for project and user env files. */

const KEY = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*([\s\S]*?)\s*$/

function decodeDoubleQuoted(raw: string): string {
  return raw.slice(1, -1)
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
}

/**
 * Parse a dotenv document into a plain object.
 * @param input - file contents.
 * @returns the parsed key/value pairs; later keys win, as in Node.
 */
export function parseEnv(input: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = KEY.exec(rawLine)
    if (!match) continue
    const key = match[1]
    let value = match[2]
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = decodeDoubleQuoted(value)
    else if (value.startsWith('\'') && value.endsWith('\'') && value.length >= 2) value = value.slice(1, -1)
    else {
      const hash = value.indexOf(' #')
      if (hash >= 0) value = value.slice(0, hash).trim()
    }
    out[key] = value
  }
  return out
}
