/** Node's CommonJS module path search, in pure JavaScript.
 *
 * `require.resolve.paths(name)` returns the node_modules directories Node would try,
 * most specific first, ending at the filesystem root. DSH calls it to locate profile
 * bundles, so the algorithm has to be real rather than a stub: the layout it walks is
 * the one we ship on the device.
 */
import { dirname, join, parse, sep } from '@dshm/host-path'
import { fileURLToPath } from '@dshm/host-url'

const NODE_MODULES = 'node_modules'

/** Every ancestor directory of `from`, nearest first, including `from` itself. */
function ancestors(from: string): string[] {
  const out: string[] = []
  let current = from
  for (;;) {
    out.push(current)
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return out
}

/**
 * The node_modules directories Node would search for a module required from `from`.
 * @param from - absolute path of the requiring file or directory.
 * @returns candidate directories, nearest first; empty for a bare specifier.
 */
export function resolvePaths(from: string): string[] | null {
  if (typeof from !== 'string' || from === '') return null
  // createRequire is commonly called with import.meta.url. Node accepts that URL
  // form but resolve.paths returns filesystem directories, not file: URLs.
  if (from.startsWith('file:')) {
    try { from = fileURLToPath(from) } catch { return null }
  }
  // A Node installation also searches its own global folders; there is no Node here,
  // so the chain stops at the filesystem root.
  //
  // The anchor is normally a *file* path (createRequire(import.meta.url) passes a
  // file), so the search starts at its directory, not at the file itself.
  const start = from.endsWith('/') || from.endsWith(sep) ? from.slice(0, -1) : dirname(from)
  const root = parse(start).root
  const dirs = ancestors(start).filter((dir) => dir.length >= root.length)
  return dirs.map((dir) => join(dir, NODE_MODULES))
}

/**
 * Resolve a bare package name to a directory, as Node would.
 * @param from - absolute path to resolve from.
 * @param name - package name, optionally with a subpath.
 * @param exists - existence test, injected so this stays testable.
 */
export function resolvePackage(from: string, name: string, exists: (path: string) => boolean): string | undefined {
  const paths = resolvePaths(from)
  if (!paths) return undefined
  for (const base of paths) {
    const candidate = join(base, name)
    if (exists(join(candidate, 'package.json'))) return candidate
  }
  return undefined
}
