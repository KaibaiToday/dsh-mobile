/** Host implementation of node:module.
 *
 * The engine loads modules itself, so most of Node's hooks have no meaning here. What
 * remains is the reflection the harness uses to decide whether a specifier is a
 * builtin, plus createRequire, which plugin code calls to load CommonJS.
 */

/** Node's builtin list, as the engine exposes it. */
const BUILTINS = new Set([
  'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'crypto', 'dns',
  'dns/promises', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector',
  'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'readline', 'readline/promises',
  'repl', 'sea', 'sqlite', 'stream', 'stream/promises', 'stream/web', 'string_decoder',
  'timers', 'timers/promises', 'tls', 'tty', 'url', 'util', 'util/types', 'v8', 'vm',
  'worker_threads', 'zlib',
])

import { existsSync } from '@dshm/host-fs'
import { dirname, join, normalize } from '@dshm/host-path'
import { fileURLToPath } from '@dshm/host-url'
import { readFileSync } from '@dshm/host-fs'
import { resolvePaths } from './resolve.ts'
// A local binding is required: `export ... from` re-exports without introducing the
// name into this module's scope.
import { createInternalModuleTable } from './node-loader.ts'

/** True when the specifier names a Node builtin (with or without the node: prefix). */
export function isBuiltin(specifier: string): boolean {
  const name = String(specifier)
  return BUILTINS.has(name.startsWith('node:') ? name.slice(5) : name)
}

export { createInternalModuleTable, createNodeLoaderShim, nodeModulePaths, resolvePaths, resolveSpecifier, traceSpecifier } from './node-loader.ts'

/**
 * Vendored modules standing in for Node internals.
 *
 * `node-addon-require-builtin` is how Node code reaches its own internal module table.
 * That table does not exist here, so we hand back an equivalent built on the vendored
 * resolution algorithm - the caller then installs working resolution hooks instead of
 * failing at startup. Anything else asked of this map is genuinely absent.
 */
let internalModuleTable: ((id: string) => unknown) | undefined

const VENDORED_MODULES: Record<string, unknown> = {
  'node-addon-require-builtin': {
    // Built lazily: the loader module pulls in the filesystem provider, and eager
    // construction here would run before that module finishes initializing.
    requireBuiltin: (id: string) => {
      if (internalModuleTable === undefined) internalModuleTable = createInternalModuleTable()
      return internalModuleTable(id)
    },
  },
}

/**
 * Build a require() bound to a base path.
 * @param filename - file URL or path the require is relative to.
 */
export function createRequire(filename: string | URL): RequireFunction {
  const base = String(filename)
  const resolve = (specifier: string): string => {
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      const parent = base.startsWith('file:') ? fileURLToPath(base) : base
      // An absolute specifier is already the target; only a './' or '../' one is relative to
      // the requiring file. join() would splice an absolute path onto the parent directory.
      const target = specifier.startsWith('/')
        ? normalize(specifier)
        : normalize(join(dirname(parent), specifier))
      if (existsSync(target)) return target
      const err = new Error("Cannot find module '" + specifier + "' from '" + base + "'") as Error & { code: string }
      err.code = 'MODULE_NOT_FOUND'
      throw err
    }
    const paths = resolvePaths(base)
    for (const candidate of paths ?? []) {
      const probe = join(candidate, specifier)
      // A bare package resolves to its directory; a subpath ('pkg/package.json') resolves to
      // that file, which is how consumers locate a package's assets and manifest.
      if (existsSync(join(probe, 'package.json'))) return probe
      if (existsSync(probe) && !existsSync(join(probe, 'package.json'))) return probe
    }
    // Subpaths under a package that Node resolves without checking 'exports' (package.json
    // itself, deep asset files) are located inside the installed tree.
    for (const candidate of paths ?? []) {
      const slash = specifier.indexOf('/')
      if (slash <= 0) break
      const packageDir = join(candidate, specifier.slice(0, slash))
      const rest = specifier.slice(slash + 1)
      if (!existsSync(join(packageDir, 'package.json'))) continue
      const target = join(packageDir, rest)
      if (existsSync(target)) return target
    }
    const err = new Error("Cannot find module '" + specifier + "' from '" + base + "'") as Error & { code: string }
    err.code = 'MODULE_NOT_FOUND'
    throw err
  }
  const require = (specifier: string): unknown => {
    if (specifier in VENDORED_MODULES) return VENDORED_MODULES[specifier]
    const resolved = resolve(specifier)
    if (resolved.endsWith('.json')) {
      try { return JSON.parse(readFileSync(resolved, 'utf8')) }
      catch (error) { throw error }
    }
    const err = new Error(
      'require(' + JSON.stringify(specifier) + ') is not available on this host: ' +
      'the engine has no CommonJS loader (required from ' + base + ')',
    ) as Error & { code: string }
    err.code = 'ERR_REQUIRE_UNAVAILABLE'
    throw err
  }
  // Node hangs .paths off the resolve function; DSH calls it to locate profile bundles.
  // Node's resolve.paths(request) ignores the request and reports the directories the
  // bound module would search; it must therefore close over `base`, not take it.
  ;(resolve as unknown as { paths: (request: string) => string[] | null }).paths = () => resolvePaths(base)
  ;(require as unknown as { resolve: typeof resolve }).resolve = resolve
  return require as RequireFunction
}

/** The shape Node's createRequire returns, including resolve.paths. */
export interface RequireFunction {
  (specifier: string): unknown
  resolve: ((specifier: string) => string) & { paths: (specifier: string) => string[] | null }
}

/** No-op: there is no separate ESM namespace object to reconcile with CJS exports. */
export function syncBuiltinESMExports(): void {}

/** No-op: module resolution is the bundler's job, done at build time. */
export function registerHooks(): void {}

/** TypeScript stripping at runtime is not supported; plugins ship compiled. */
export function stripTypeScriptTypes(code: string): string {
  const err = new Error('stripTypeScriptTypes is not available on this host: plugins must be precompiled') as Error & { code: string }
  err.code = 'ERR_TS_STRIP_UNAVAILABLE'
  throw err
}

export const builtinModules = [...BUILTINS]

export default { isBuiltin, createRequire, syncBuiltinESMExports, registerHooks, stripTypeScriptTypes, builtinModules }
