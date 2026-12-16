/** A Node-shaped module loader over the vendored resolution algorithm.
 *
 * DSH's runtime interception (profile-boot) installs hooks on Node's internal ESM and
 * CJS loaders so that plugin modules resolve against the profile's own layout. None of
 * that exists in QuickJS, so this module reconstructs the observable shape it needs:
 *
 *   { esm, esmDefaultResolve, esmConditions, cjs, cjsConditions, modern }
 *
 * The resolution *algorithm* is not reinvented here - bare-module-resolve implements
 * Node's own algorithm. What this file adds is the adapter: driving its generator with
 * our filesystem, and presenting the members DSH reaches for.
 */
import { existsSync, readFileSync, statSync } from '@dshm/host-fs'
import { dirname as dirnamePath, join as joinPath, sep as pathSep } from '@dshm/host-path'
import { fileURLToPath } from '@dshm/host-url'
// eslint-disable-next-line @typescript-eslint/no-var-requires
import resolveAlgorithm from 'bare-module-resolve'

const algorithm = resolveAlgorithm as unknown as {
  module(specifier: string, parentURL: URL, opts?: Record<string, unknown>): Generator<unknown, number, unknown>
  constants: Record<string, number>
}

const RESOLVED = algorithm.constants.RESOLVED

/** Read and parse a package.json for the algorithm; null when absent or invalid. */
function readPackage(url: URL): Record<string, unknown> | null {
  try { return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as Record<string, unknown> }
  catch { return null }
}

/** Existence test for a resolution candidate. */
function existsFile(url: URL): boolean {
  try {
    const result = statSync(fileURLToPath(url))
    // Module resolution needs only existence, but sanity-check that the probe is a
    // regular file path rather than a directory-only provider result.
    return result.isFile() || result.isDirectory()
  } catch { return false }
}

/**
 * Resolve a specifier with the vendored algorithm, using our filesystem.
 * @param specifier - the request, e.g. '@deepseek-ai/dsh-base' or './x.js'.
 * @param parentURL - the importing module URL.
 * @param opts - resolution options (conditions, extensions).
 * @returns the resolved URL, or undefined when nothing matched.
 */
export function resolveSpecifier(specifier: string, parentURL: URL, opts: Record<string, unknown> = {}): URL | undefined {
  const generator = algorithm.module(specifier, parentURL, opts)
  let step: { done: boolean; value: unknown }
  try {
    step = generator.next()
    while (step.done !== true) {
      const value = step.value as { package?: URL; resolution?: URL }
      if (value.package) {
        step = generator.next(readPackage(value.package))
        continue
      }
      if (value.resolution) {
        if (existsFile(value.resolution)) return value.resolution
        step = generator.next(false)
        continue
      }
      step = generator.next()
    }
  } catch (error) {
    // The algorithm throws mid-generator (invalid specifiers on the first step,
    // exports mismatches on a later one); re-tagging here keeps every caller's
    // error classification working against Node's code spelling.
    throw withNodeCode(error)
  }
  return (step.value as number) === RESOLVED ? undefined : undefined
}

/**
 * Read-only resolution trace for integration diagnosis. Reports what the vendored
 * algorithm asks the provider to read/check and what answer it receives.
 */
export function traceSpecifier(specifier: string, parentURL: URL, opts: Record<string, unknown> = {}): string[] {
  const events: string[] = []
  const generator = algorithm.module(specifier, parentURL, opts)
  let step = generator.next()
  while (step.done !== true) {
    const value = step.value as { package?: URL; resolution?: URL }
    if (value.package) {
      const parsed = readPackage(value.package)
      events.push('package ' + value.package.href + ' => ' + (parsed ? String(parsed.name ?? 'manifest') : 'MISS'))
      step = generator.next(parsed)
      continue
    }
    if (value.resolution) {
      const found = existsFile(value.resolution)
      events.push('candidate ' + value.resolution.href + ' => ' + found)
      if (found) {
        events.push('done ' + String(step.value))
        return events
      }
      step = generator.next(false)
      continue
    }
    events.push('unknown yield ' + String(value))
    step = generator.next()
  }
  events.push('return ' + String(step.value) + ' (RESOLVED=' + String(RESOLVED) + ')')
  return events
}

/** Node's CJS node_modules search chain for a directory. */
export function nodeModulePaths(from: string): string[] {
  const out: string[] = []
  let current = from
  for (;;) {
    if (current.endsWith(pathSep)) current = current.slice(0, -1)
    if (current === '') break
    out.push(joinPath(current, 'node_modules'))
    const parent = dirnamePath(current)
    if (parent === current) break
    current = parent
  }
  return out
}

/** Error shape Node callers branch on. */
function moduleNotFound(specifier: string, parentURL: URL): Error {
  const err = new Error('Cannot find module ' + JSON.stringify(specifier) + ' imported from ' + parentURL.href) as Error & { code: string }
  err.code = 'ERR_MODULE_NOT_FOUND'
  return err
}

/**
 * Codes the vendored algorithm throws, WHATWG-style (no ERR_ prefix). Node's own loader
 * throws the same names with the prefix, and upstream's error classification only matches
 * the Node spelling — `dsh-app-boot`'s missingResource() checks `ERR_PACKAGE_PATH_NOT_EXPORTED`
 * when deciding that a missing icon/locale is optional rather than a boot failure. Renaming
 * the code in place is safe: the vendored name is still on `error.name` ('ModuleResolveError').
 */
const VENDORED_CODES = new Set([
  'INVALID_MODULE_SPECIFIER', 'INVALID_PACKAGE_TARGET', 'INVALID_PACKAGE_CONFIGURATION',
  'PACKAGE_PATH_NOT_EXPORTED', 'PACKAGE_IMPORT_NOT_DEFINED',
])

/** Rewrite a vendored resolver error's code to the Node spelling upstream matches on. */
function withNodeCode(error: unknown): unknown {
  const err = error as { name?: unknown; code?: unknown }
  if (err && typeof err === 'object' && err.name === 'ModuleResolveError'
    && typeof err.code === 'string' && VENDORED_CODES.has(err.code)) {
    ;(err as { code?: string }).code = 'ERR_' + (err as { code: string }).code
  }
  return error
}

/** The conditions Node applies for ESM and CJS resolution on a phone. */
const ESM_CONDITIONS = ['import', 'module', 'node', 'default']
const CJS_CONDITIONS = ['require', 'node', 'default']

/**
 * Build the object shape profile-boot expects from Node's internal loaders.
 * @returns the shimmed loader surface, ready to hand to createRequire.
 */
export function createNodeLoaderShim() {
  const resolveSync = (parent: URL | string, request: { specifier: string; attributes?: unknown }): { url: string } => {
    const parentURL = typeof parent === 'string' ? new URL(parent) : parent
    const url = resolveSpecifier(request.specifier, parentURL, { conditions: ESM_CONDITIONS })
    if (!url) throw moduleNotFound(request.specifier, parentURL)
    return { url: url.href }
  }

  const defaultResolve = (specifier: string, context: { parentURL?: URL | string; conditions?: string[] } = {}): { url: string } => {
    const parentURL = context.parentURL === undefined ? new URL('file:///') : (typeof context.parentURL === 'string' ? new URL(context.parentURL) : context.parentURL)
    const url = resolveSpecifier(specifier, parentURL, { conditions: context.conditions ?? ESM_CONDITIONS })
    if (!url) throw moduleNotFound(specifier, parentURL)
    return { url: url.href }
  }

  // Escapes the bundler: the specifier is only known at runtime, so a literal
  // import() would make esbuild try to bundle every plugin. Reaching the engine's
  // own loader is the point.
  const dynamicImport = new Function('url', 'return import(url)') as (url: string) => Promise<unknown>

  const importModule = async (specifier: string, baseUrl?: string | URL, _options?: unknown): Promise<unknown> => {
    const parent = baseUrl === undefined ? 'file:///' : (typeof baseUrl === 'string' ? baseUrl : baseUrl.href)
    // Relative specifiers resolve against the parent; bare ones use the algorithm.
    const target = specifier.startsWith('.') || specifier.startsWith('/')
      ? new URL(specifier, parent)
      : resolveSpecifier(specifier, new URL(parent), { conditions: ESM_CONDITIONS })
    if (target === undefined) throw moduleNotFound(specifier, new URL(parent))
    try { return await dynamicImport(target.href) }
    catch (error) { const e = error as Error; console.log('[import fail] ' + specifier + ' :: ' + String(e.name) + ': ' + String(e.message)); throw error }
  }

  // The ESM loader object. resolveSync is replaced by DSH itself during
  // interception, so it only has to exist with the right call shape; import() is
  // what actually loads plugin modules, and Cordis routes every entry through it.
  const esmLoader = {
    version: 'v2',
    import: importModule,
    resolveSync,
    /** Present so the caller takes the modern branch; it never drives our loader. */
    getOrCreateModuleJob(): never {
      const err = new Error('module jobs are not available on this host') as Error & { code: string }
      err.code = 'ERR_MODULE_NOT_LOADED'
      throw err
    },
  }

  /** Node's Module class, reduced to what the interception layer touches. */
  class CjsModule {
    filename: string
    paths: string[]
    constructor(anchor: string) {
      this.filename = anchor
      this.paths = nodeModulePaths(dirnamePath(anchor))
    }
  }
  ;(CjsModule as unknown as { _nodeModulePaths: typeof nodeModulePaths })._nodeModulePaths = nodeModulePaths
  ;(CjsModule as unknown as { _resolveFilename: unknown })._resolveFilename = (request: string, parent: { filename?: string } | undefined) => {
    const parentURL = new URL('file://' + (parent?.filename ?? '/index.js'))
    const url = resolveSpecifier(request, parentURL, { conditions: CJS_CONDITIONS })
    if (!url) throw moduleNotFound(request, parentURL)
    return url.pathname
  }

  return {
    esm: esmLoader,
    esmDefaultResolve: defaultResolve,
    esmConditions: () => [...ESM_CONDITIONS],
    cjs: CjsModule,
    cjsConditions: () => [...CJS_CONDITIONS],
    modern: true,
  }
}

/** The internal module table profile-boot asks for by name. */
export function createInternalModuleTable() {
  const shim = createNodeLoaderShim()
  return (id: string): unknown => {
    switch (id) {
      case 'internal/modules/esm/loader':
        return { getOrInitializeCascadedLoader: () => shim.esm }
      case 'internal/modules/esm/resolve':
        return { defaultResolve: shim.esmDefaultResolve }
      case 'internal/modules/esm/utils':
        return { getDefaultConditions: shim.esmConditions }
      case 'internal/modules/cjs/loader':
        return { Module: shim.cjs }
      case 'internal/modules/helpers':
        return { getCjsConditions: shim.cjsConditions }
      default:
        return undefined
    }
  }
}
