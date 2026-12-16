// scripts/stage-device-layout.mjs - build the on-device node_modules layout.
//
// DSH resolves profile bundles and their plugins with Node's CommonJS search, so the
// device needs a real directory tree: package.json files for resolution, and the
// plugin code for the imports that follow. The bundler cannot stand in for this
// because the tree is discovered at runtime from the profile's bundles.
//
// Only what actually runs is copied: sources, type declarations, source maps and
// Windows/Darwin binaries are dropped, as are optional platform packages that belong
// to other operating systems.
//
//   node scripts/stage-device-layout.mjs            # build .stage/ locally
//
// Pushing the layout to a device is a separate step: node scripts/deploy-device.mjs
// (this script has no adb access on purpose - staging stays testable without one).
import { createRequire } from 'node:module'
import { hostModuleMap } from '../build/host-map.mjs'
import { stageMobilePackages } from '../build/stage-mobile-packages.mjs'
import { mobileImplementationDirectories } from '../packages/profile-mobile/release-implementations.mjs'
import { mobileReleaseComposition } from '../packages/profile-mobile/release-composition.mjs'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adaptJsonlPublication } from '../packages/profile-mobile/jsonl-publication.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const NODE_MODULES = join(ROOT, 'node_modules')
const STAGE = join(ROOT, '.stage')
const args = process.argv.slice(2)
if (args.length > 0) {
  console.log('stage: ignoring unknown arguments ' + JSON.stringify(args) + ' (deploy with scripts/deploy-device.mjs)')
}

/** Extensions the runtime never reads. */
const SKIP_EXT = new Set(['.map', '.ts', '.tsx', '.md', '.txt', '.pdb', '.lib', '.exp', '.h', '.hpp', '.c', '.cpp', '.o', '.a'])

/** Directory names that hold build-time-only material. */
const SKIP_DIRS = new Set(['src', 'test', 'tests', '__tests__', 'coverage', 'docs', 'example', 'examples', 'node_modules', '.git'])

/**
 * Packages that only exist for desktop/wasm runtimes and are never loadable on mobile.
 * Excluding them keeps the staged tree and APK lean.
 */
const SKIP_PACKAGE_PREFIXES = [
  '@deepseek-ai/libreoffice-kit-',
]

/**
 * Locale data files kept for @formatjs/intl-* polyfills.
 * The runtime only loads en.js at boot; zh variants are kept for Chinese environments.
 */
const KEEP_INTL_LOCALES = new Set(['en.js', 'en-US.js', 'zh.js', 'zh-Hans.js', 'zh-CN.js'])

function isSkippedPackage(name) {
  return SKIP_PACKAGE_PREFIXES.some((prefix) => name.startsWith(prefix))
}

/**
 * Decide whether a file belongs in the device layout.
 * @param file - basename of the file.
 * @returns true when the runtime could need it.
 */
function keep(file) {
  const lower = file.toLowerCase()
  const dot = lower.lastIndexOf('.')
  const ext = dot === -1 ? '' : lower.slice(dot)
  if (ext === '.exe' || ext === '.dll' || ext === '.node') return false
  if (SKIP_EXT.has(ext)) return false
  if (lower.endsWith('.d.ts')) return false
  return true
}

/**
 * Copy one package directory, filtered.
 * @param from - source package directory.
 * @param to - destination package directory.
 * @param pkgName - npm package name for package-specific pruning.
 * @returns bytes copied.
 */
function copyPackage(from, to, pkgName = '') {
  const isFormatjsIntl = pkgName.startsWith('@formatjs/intl-')
  // Each level counts only its own files: accumulating into a shared closure variable
  // and also returning it double-counts every ancestor's subtotal.
  const walk = (source, target, skipDir = true, inLocaleData = false) => {
    mkdirSync(target, { recursive: true })
    let bytes = 0
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      const src = join(source, entry.name)
      const dst = join(target, entry.name)
      if (entry.isDirectory()) {
        // Only package-root sources are skipped: published builds nest their output under
        // build/src or dist/src, and those files are exactly what the runtime loads.
        if (skipDir && SKIP_DIRS.has(entry.name)) continue
        bytes += walk(src, dst, false, inLocaleData || (isFormatjsIntl && entry.name === 'locale-data'))
        continue
      }
      if (!keep(entry.name)) continue
      if (inLocaleData && !KEEP_INTL_LOCALES.has(entry.name)) continue
      copyFileSync(src, dst)
      bytes += statSync(src).size
    }
    return bytes
  }
  return walk(from, to)
}

/** Reads a package manifest, or undefined when the package is not installed. */
function manifestOf(name) {
  const dir = join(NODE_MODULES, name)
  const file = join(dir, 'package.json')
  if (!existsSync(file)) return undefined
  return { dir, json: JSON.parse(readFileSync(file, 'utf8')) }
}

/** Transitive dependency closure of the profile's bundles. */
function closure(roots) {
  const seen = new Set()
  const missing = new Set()
  const queue = [...roots]
  while (queue.length > 0) {
    const name = queue.shift()
    if (seen.has(name) || isSkippedPackage(name)) continue
    seen.add(name)
    const found = manifestOf(name)
    if (found === undefined) { missing.add(name); continue }
    // peerDependencies matter: cordis plugin packages declare the framework and the
    // services they expect, not as regular dependencies. Leaving them out stages a
    // tree whose plugins import bare specifiers that resolve to nothing.
    const deps = {
      ...(found.json.dependencies ?? {}),
      ...(found.json.optionalDependencies ?? {}),
      ...(found.json.peerDependencies ?? {}),
    }
    for (const dep of Object.keys(deps)) if (!seen.has(dep)) queue.push(dep)
  }
  return { seen, missing }
}

const profileDir = join(STAGE, 'profiles')
rmSync(STAGE, { recursive: true, force: true })
mkdirSync(join(STAGE, 'node_modules'), { recursive: true })

// The anchor DSH derives from its own module URL: <dir of dsh-app.mjs>/../package.json
copyFileSync(join(NODE_MODULES, '@deepseek-ai/dsh/package.json'), join(STAGE, 'package.json'))

// Both shipped surfaces are staged: the device runs whichever profile the launcher
// selects, and computing one closure for both costs nothing at layout time.
// The Intl polyfills are runtime infrastructure, not profile dependencies: the engine has
// no ICU, so the launcher installs them before DSH loads.
const roots = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless', '@deepseek-ai/dsh-web-app',
  '@formatjs/intl-datetimeformat', '@formatjs/intl-durationformat',
  '@formatjs/intl-getcanonicallocales', '@formatjs/intl-listformat',
  '@formatjs/intl-locale', '@formatjs/intl-numberformat', '@formatjs/intl-pluralrules']
const { seen, missing } = closure(roots)

let total = 0
let copied = 0
for (const name of seen) {
  const found = manifestOf(name)
  if (found === undefined) continue
  total += copyPackage(found.dir, join(STAGE, 'node_modules', name), name)
  copied++
}

// The engine's module loader handles relative URLs only, so every bare specifier a
// plugin imports needs an entry. An import map is the supported way to provide that:
// one entry per package for its entry point, plus a trailing-slash entry so subpaths
// inside the package resolve too.
const imports = {}
// Packages whose manifest entry is CommonJS but which ship a real ESM build. Mapping
// the CJS file would force a loader we do not have, so point at the ESM artifact.
const ESM_OVERRIDES = {
  jsbi: 'dist/jsbi.mjs',
  // The OpenTelemetry packages publish a CommonJS `main` plus a parallel ESM build. Pointing
  // at the ESM build is what lets their named exports link in this engine.
  '@opentelemetry/api-logs': 'build/esm/index.js',
  '@opentelemetry/core': 'build/esm/index.js',
  '@opentelemetry/resources': 'build/esm/index.js',
  '@opentelemetry/sdk-trace': 'build/esm/index.js',
  '@opentelemetry/sdk-metrics': 'build/esm/index.js',
  '@opentelemetry/sdk-logs': 'build/esm/index.js',
  '@opentelemetry/otlp-exporter-base': 'build/esm/index.js',
  '@opentelemetry/otlp-transformer': 'build/esm/index.js',
}
// One stable module URL shared by the bundled app entry and runtime Node wrappers.
// URL-imported host modules have their own globalThis in txiki, so cross-bundle
// capability state lives in this single module record instead.
const sharedCapabilitiesSource = join(ROOT, 'dist-runtime/shared-capabilities.js')
const sharedCapabilitiesTarget = join(STAGE, 'shared-capabilities.mjs')
if (existsSync(sharedCapabilitiesSource)) {
  writeFileSync(sharedCapabilitiesTarget, readFileSync(sharedCapabilitiesSource, 'utf8'))
  imports['@dshm/shared-capabilities'] = 'file:///data/local/tmp/dshm/shared-capabilities.mjs'
}
// Node plugins use node:* builtins, but txiki's import map knows only file URLs.
// Generate thin ESM wrappers for each implemented host module and map the built-in
// specifiers to them. The app bundle has its own static copy; these wrappers serve
// only runtime-imported plugins and share provider singletons through the bundled app.
const hostManifest = JSON.parse(readFileSync(join(ROOT, 'packages/host/manifest.json'), 'utf8'))
const hostWrapperDir = join(STAGE, 'host')
// Start clean: a wrapper from an earlier layout can otherwise shadow the current one.
rmSync(hostWrapperDir, { recursive: true, force: true })
mkdirSync(hostWrapperDir, { recursive: true })

const hostMapping = hostModuleMap(ROOT)
for (const [specifier, entry] of hostMapping.modules) {
  const source = join(ROOT, 'dist-host', entry.output)
  if (!existsSync(source)) throw new Error('Missing host artifact for ' + specifier + ': ' + source + '; rebuild packages first')
  copyFileSync(source, join(hostWrapperDir, entry.output))
  imports[specifier] = 'file:///data/local/tmp/dshm/host/' + entry.output
}
imports.global = 'file:///data/local/tmp/dshm/host/core-global.mjs'

for (const name of seen) {
  const found = manifestOf(name)
  if (found === undefined) continue
  const json = found.json
  const exportsField = json.exports
  let entry = json.main
  if (typeof exportsField === 'string') entry = exportsField
  else if (exportsField && typeof exportsField === 'object') {
    const dot = exportsField['.']
    if (typeof dot === 'string') entry = dot
    else if (dot && typeof dot === 'object') entry = dot.default ?? dot.import ?? dot.require
  }
  if (typeof entry !== 'string') entry = 'lib/index.js'
  const entryPath = join(found.dir, entry)
  if (!existsSync(entryPath)) continue
  const device = '/data/local/tmp/node_modules/' + name
  imports[name] = 'file://' + device + '/' + entry.replace(/^\.\//, '')
  imports[name + '/'] = 'file://' + device + '/'
  // txiki's import map treats prefix keys literally rather than substituting the
  // unmatched suffix. Emit exact keys for declared exports so package subpaths resolve.
  const addExport = (key, target) => {
    if (typeof key !== 'string' || !key.startsWith('./') || key.includes('*')) return
    let selected = target
    if (selected && typeof selected === 'object') selected = selected.default ?? selected.import ?? selected.require
    if (typeof selected !== 'string' || selected.startsWith('./src/')) return
    const local = join(found.dir, selected)
    if (existsSync(local)) imports[name + '/' + key.slice(2)] = 'file://' + device + '/' + selected.replace(/^\.\//, '')
  }
  if (typeof json.exports === 'object' && json.exports !== null) {
    for (const [key, target] of Object.entries(json.exports)) addExport(key, target)
  }
}
// Fallback: a package can be copied without a map entry when the closure walk and the
// entry-point heuristic disagree (array `exports`, custom `main`). Anything actually
// staged must be importable, so map every remaining package to its manifest entry.
for (const scopeOrName of readdirSync(join(STAGE, 'node_modules'))) {
  const group = scopeOrName.startsWith('@')
    ? readdirSync(join(STAGE, 'node_modules', scopeOrName)).map((n) => scopeOrName + '/' + n)
    : [scopeOrName]
  for (const name of group) {
    const found = manifestOf(name)
    if (found === undefined) continue
    const json = found.json
    let entry = json.main
    const dot = typeof json.exports === 'object' && json.exports !== null && !Array.isArray(json.exports) ? json.exports['.'] : undefined
    // Export targets nest (./x -> { import -> { default } }) and some manifests use the
    // sugar form without a "." key, so resolve through the known condition chain.
    const pick = (value) => {
      if (typeof value === 'string') return value
      if (Array.isArray(value)) { for (const item of value) { const nested = pick(item); if (nested !== undefined) return nested } return undefined }
      if (!value || typeof value !== 'object') return undefined
      for (const key of ['node', 'import', 'module', 'default', 'require']) {
        const next = pick(value[key])
        if (next !== undefined) return next
      }
      return undefined
    }
    if (json.exports && typeof json.exports === 'object' && json.exports['.'] === undefined) {
      const sugar = pick(json.exports)
      if (typeof sugar === 'string') entry = sugar
    }
    if (typeof json.exports === 'string') entry = json.exports
    else if (Array.isArray(json.exports)) { for (const item of json.exports) { const v = pick(item); if (typeof v === 'string') { entry = v; break } } }
    else if (dot !== undefined) entry = pick(dot) ?? entry
    if (ESM_OVERRIDES[name] !== undefined) entry = ESM_OVERRIDES[name]
    if (typeof entry !== 'string') entry = 'lib/index.js'
    const relativeEntry = entry.replace(/^\.\//, '')
    if (!existsSync(join(found.dir, relativeEntry))) continue
    imports[name] = 'file:///data/local/tmp/node_modules/' + name + '/' + relativeEntry
  }
}

// CommonJS packages and txiki's ESM loader.
//
// Upstream imports several dependencies whose npm entry is CommonJS. The engine has no
// CommonJS loader, so each one is pre-bundled into a real ESM module and receives an
// import-map entry. Node builtins stay external: the bundled host wrappers provide them
// at runtime, so the bundle references them instead of trying to inline them.
// Node core modules the mobile closure implements, keyed by the specifier a CommonJS
// dependency uses. These are bundled into each interop module instead of staying external.
// Host package specifiers resolve to their sources so the CJS interop bundles inline the
// same implementation the app graph uses, rather than an unresolved bare import.
// CommonJS packages require('events') and extend the result, so that specifier needs the
// CommonJS shape (a class). Other core modules are ESM-safe and alias to host sources.
const CJS_CORE_OVERRIDES = { events: 'build/stubs/events-cjs.cjs' }

const HOST_SOURCES = Object.fromEntries([...hostMapping.packages].map(([name, entry]) => [name, entry.relative]))
const CORE_SOURCES = Object.fromEntries([...hostMapping.modules].filter(([name]) => !name.startsWith('node:')).map(([name, entry]) => [name, entry.relative]))
// CJS globals need object-shaped runtime adapters, while semantic builtin mappings remain manifest-derived.
CORE_SOURCES.process = 'build/stubs/process-cjs.cjs'
CORE_SOURCES.global = 'build/stubs/global-cjs.cjs'

const CJS_PACKAGES = [
  'ws', 'rrule', 'turndown', 'compression', 'mime-types', 'path-key', 'negotiator',
  'ipaddr.js', 'semver', 'jsbi', '@opentelemetry/api-logs', '@babel/code-frame',
  '@joplin/turndown-plugin-gfm', 'human-signals', 'picomatch', 'yaml', 'cross-spawn',
  'which', 'path-key', 'shebang-command', 'shebang-regex', 'signal-exit', 'get-stream',
  'is-stream', 'npm-run-path', 'strip-final-newline', 'onetime', 'mimic-fn', 'is-unicode-supported',
  'hosted-git-info', 'execa', 'merge-stream', 'figures', 'pretty-ms', 'parse-ms',
  'http2-wrapper', 'got', 'cacheable-request', 'quick-lru', 'resolve-alpn',
  'lowercase-keys', 'mimic-response', 'responselike', 'clone-response', 'defer-to-connect',
  'http-cache-semantics', 'keyv', 'rc9', 'destr', 'node-fetch-native',
  '@sindresorhus/merge-streams', 'is-plain-obj', 'is-path-inside', 'default-browser',
]
const interopDir = join(STAGE, 'cjs')
mkdirSync(interopDir, { recursive: true })
const esbuild = await import('esbuild')
for (const name of CJS_PACKAGES) {
  const found = manifestOf(name)
  if (found === undefined) continue
  const json = found.json
  const pick = (value) => {
    if (typeof value === 'string') return value
    if (Array.isArray(value)) { for (const item of value) { const nested = pick(item); if (nested !== undefined) return nested } return undefined }
    if (!value || typeof value !== 'object') return undefined
    for (const key of ['import', 'module', 'default', 'require', 'node']) {
      const nested = pick(value[key])
      if (nested !== undefined) return nested
    }
    return undefined
  }
  // Bundle the CJS source, not the ESM entry, so the package's own module.exports shape
  // is what the wrapper mirrors.
  const entry = (typeof json.main === 'string' ? json.main : undefined) ?? pick(json.exports?.['.']) ?? 'index.js'
  const entryPath = join(found.dir, entry)
  if (!existsSync(entryPath)) continue
  const outfile = join(interopDir, name.replaceAll('/', '-') + '-bundle.mjs')
  try {
    await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      outfile,
      logLevel: 'silent',
      // CommonJS dependencies read the `Buffer` global instead of importing it. The
      // bundle is evaluated as one module, so binding the global here — ahead of any
      // package body — is what makes those reads resolve.
      banner: { js: "import { Buffer as __dshmBuffer } from '@dshm/host-buffer'; globalThis.Buffer = globalThis.Buffer ?? __dshmBuffer;" },
      mainFields: ['main'],
      conditions: ['node', 'import', 'default'],
      external: ['*.node', '@dshm/shared-capabilities'],
      plugins: [{
        name: 'external-node-builtins',
        setup(build) {
          // Node core specifiers are aliased to our host implementations and bundled in.
          // Marking them external instead would leave esbuild's __require() calls in the
          // output, and this engine has no CommonJS loader at runtime.
          build.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind === 'entry-point') return null
            // `process`, `child_process` and `node:process` are the same capability; normalise
            // before the lookup so every spelling finds its host module.
            const bareSpec = args.path.replace(/^node:/, '')
            const override = CJS_CORE_OVERRIDES[bareSpec]
            if (override !== undefined) return { path: join(ROOT, override) }
            const hostTarget = HOST_SOURCES[args.path]
            if (hostTarget !== undefined) return { path: join(ROOT, hostTarget) }
            const target = CORE_SOURCES[bareSpec] ?? CORE_SOURCES[bareSpec.split('/')[0]]
            if (target === undefined) return null
            return { path: join(ROOT, target) }
          })
        },
      }],
    })
  } catch (error) {
    throw new Error('Required CJS bundle failed: ' + name + ': ' + (error.errors?.[0]?.text ?? error.message), { cause: error })
  }
  // Mirror the CommonJS export object as ESM. The names must be static, because an ESM
  // module's export list is fixed at link time; read them from the real package here,
  // where Node's own loader can evaluate it.
  const wrapper = join(interopDir, name.replaceAll('/', '-') + '.mjs')
  const localRequire = createRequire(join(ROOT, 'package.json'))
  let exported = []
  try {
    const loaded = localRequire(name)
    exported = Object.keys(loaded ?? {}).filter((key) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) && key !== 'default')
  } catch { exported = [] }
  const bundleText = readFileSync(outfile, 'utf8')
  if (!/export\s+default|\bas\s+default\b/.test(bundleText)) {
    // Already ESM but with no default. Some consumers still `import pkg from '<name>'`
    // (Node lets them for a CJS-shaped package), so append a default that collects the
    // module's named exports rather than inventing a different object.
    const exportBlock = (bundleText.match(/export\s*\{([\s\S]*?)\}/) || [])[1] ?? ''
    const named = [...new Set(exportBlock.split(',').map((part) => part.trim().split(/\s+as\s+/)[0]).filter((key) => /^[A-Za-z_$][\w$]*$/.test(key)))]
    if (named.length > 0) {
      // Assign into a fresh object so a name that collides with the bundler's own helpers
      // ("mod", "default") cannot produce a duplicate export.
      const lines = named.map((key) => (key === 'default' ? '' : '  ' + JSON.stringify(key) + ': ' + key + ',')).filter(Boolean)
      writeFileSync(outfile, bundleText + '\nconst __dshmDefault = {\n' + lines.join('\n') + '\n};\nexport default __dshmDefault;\n')
    }
  }
  // The wrapper and bundle are siblings in both the adb and the APK layouts.
  // The APK rebases import-map values, not absolute imports inside a module.
  const bundleSpecifier = JSON.stringify('./' + name.replaceAll('/', '-') + '-bundle.mjs')
  const managedWs = name === 'ws'
  if (managedWs) copyFileSync(join(ROOT, 'build/stubs/ws-native.mjs'), join(interopDir, 'ws-native.mjs'))
  writeFileSync(wrapper, [
    // CommonJS packages read the \`Buffer\` and \`process\` globals directly rather than
    // importing them. The interop module is evaluated on demand, so binding those globals
    // here — before the bundle runs — is what lets such a package initialise at all.
    "import { Buffer as __Buffer } from '@dshm/host-buffer';",
    'globalThis.Buffer ??= __Buffer;',
    'import cjs, * as __ns from ' + bundleSpecifier + ';',
    // Re-export the namespace too: an ESM dependency has no default to forward, and its
    // consumers import its named exports directly.
    'export * from ' + bundleSpecifier + ';',
    'export default cjs;',
    ...(managedWs ? ["import { managedWebSocketServer } from './ws-native.mjs';", 'export const WebSocketServer = managedWebSocketServer(cjs.WebSocketServer);'] : []),
    ...exported.filter((key) => !managedWs || key !== 'WebSocketServer').map((key) => 'export const ' + key + ' = cjs.' + key + ';'),
    '',
  ].join('\n'))
  imports[name] = 'file:///data/local/tmp/dshm/cjs/' + name.replaceAll('/', '-') + '.mjs'
}

// Export patterns (\`./providers/*\`) cannot be expressed in an import map, which has no
// substitution, so the files each pattern covers are enumerated into exact keys.
for (const name of seen) {
  const found = manifestOf(name)
  if (found === undefined) continue
  const exportsField = found.json.exports
  if (!exportsField || typeof exportsField !== 'object') continue
  for (const [key, target] of Object.entries(exportsField)) {
    if (!key.includes('*')) continue
    let selected = target
    if (selected && typeof selected === 'object') selected = selected.import ?? selected.default ?? selected.require
    if (typeof selected !== 'string' || !selected.includes('*')) continue
    const starIndex = key.indexOf('*')
    const prefix = key.slice(0, starIndex)
    const suffix = key.slice(starIndex + 1)
    const dirPart = selected.slice(0, selected.indexOf('*')).replace(/^\.\//, '')
    const tailPart = selected.slice(selected.indexOf('*') + 1)
    const stagedBaseDir = join(STAGE, 'node_modules', name, dirPart)
    if (!existsSync(stagedBaseDir)) continue
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) { walk(full); continue }
        if (!entry.name.endsWith('.js') && !entry.name.endsWith('.mjs')) continue
        const relativeFile = relative(join(STAGE, 'node_modules', name), full).replaceAll('\\', '/')
        if (!relativeFile.startsWith(dirPart)) continue
        const star = relativeFile.slice(dirPart.length, relativeFile.length - tailPart.length)
        imports[name + '/' + prefix.slice(2) + star + suffix] = 'file:///data/local/tmp/node_modules/' + name + '/' + relativeFile
      }
    }
    walk(stagedBaseDir)
  }
}

// Workspace host packages are addressable from the on-device graph too: the CommonJS
// interop wrappers import them by name for the globals those packages expect.
for (const [name, entry] of hostMapping.packages) {
  const source = join(ROOT, 'dist-host', entry.output)
  if (!existsSync(source)) throw new Error('Missing host package artifact: ' + name)
  copyFileSync(source, join(hostWrapperDir, entry.output))
  imports[name] = 'file:///data/local/tmp/dshm/host/' + entry.output
}

// A few dependencies import a literal file path inside a package instead of a declared
// subpath export. Map those exact specifiers so the import resolves to that file.
for (const [specifier, relativeFile] of [
  ['@modelcontextprotocol/core/internal', '@modelcontextprotocol/core/dist/internal.mjs'],
  ['human-signals/build/src/main.js', 'human-signals/build/src/main.js'],
  ['@modelcontextprotocol/client/_shims', '@modelcontextprotocol/client/dist/shimsNode.mjs'],
  ['@modelcontextprotocol/client/stdio', '@modelcontextprotocol/client/dist/stdio.mjs'],
]) {
  if (imports[specifier] !== undefined) continue
  if (!existsSync(join(STAGE, 'node_modules', relativeFile))) continue
  imports[specifier] = 'file:///data/local/tmp/node_modules/' + relativeFile
}

// Deep imports inside ESM packages often omit the extension; Node resolves those through
// its own loader, while this engine needs an exact file. Resolve any unresolved bare
// specifier that names a real file (with .js/.mjs appended) inside the staged tree.
{
  const stagedPackages = []
  for (const scopeOrName of readdirSync(join(STAGE, 'node_modules'))) {
    if (scopeOrName.startsWith('@')) {
      for (const inner of readdirSync(join(STAGE, 'node_modules', scopeOrName))) stagedPackages.push(scopeOrName + '/' + inner)
    } else stagedPackages.push(scopeOrName)
  }
  const candidates = []
  for (const name of stagedPackages) for (const ext of ['.js', '.mjs']) {
    const relativeFile = name + ext
    if (existsSync(join(STAGE, 'node_modules', relativeFile))) candidates.push({ specifier: name, relativeFile })
  }
  // The extension-less specifier is what callers write; map it to the file that exists.
  for (const { specifier, relativeFile } of candidates) {
    if (imports[specifier] !== undefined) continue
    imports[specifier] = 'file:///data/local/tmp/node_modules/' + relativeFile
  }
  // Andriod-visible deep files: any staged .js/.mjs whose specifier is referenced without
  // its extension gets the same treatment, one level of nesting deep.
  for (const name of stagedPackages) {
    const dir = join(STAGE, 'node_modules', name)
    for (const sub of ['build/esm', 'dist', 'lib', 'build/src']) {
      const base = join(dir, sub)
      if (!existsSync(base)) continue
      const walkDeep = (current) => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          const full = join(current, entry.name)
          if (entry.isDirectory()) { walkDeep(full); continue }
          if (!entry.name.endsWith('.js') && !entry.name.endsWith('.mjs')) continue
          const relativeFile = relative(join(STAGE, 'node_modules'), full).replaceAll('\\', '/')
          const specifier = relativeFile.replace(/\.(js|mjs)$/, '')
          if (imports[specifier] !== undefined) continue
          // A CommonJS deep file cannot satisfy named-import linking, and its package may
          // publish an ESM twin. Map the ESM build when one exists beside it.
          const esmTwin = full.replace(/[\\/]build[\\/]src[\\/]/, '/build/esm/')
          if (esmTwin !== full && existsSync(esmTwin)) {
            imports[specifier] = 'file:///data/local/tmp/node_modules/' + relative(join(STAGE, 'node_modules'), esmTwin).replaceAll('\\', '/')
            continue
          }
          if (/[\\/]build[\\/]src[\\/]/.test(relativeFile) && relativeFile.endsWith('.js')) {
            const twin = join(dirname(full), '..', '..', 'esm', relative(join(full.split(/[\\/]build[\\/]src[\\/]/)[0] + '/build/src'), full))
            if (existsSync(twin)) continue
          }
          imports[specifier] = 'file:///data/local/tmp/node_modules/' + relativeFile
        }
      }
      walkDeep(base)
    }
  }
}

// Several dependencies ship ESM written for a bundler: their relative imports omit the
// extension (`from '../constants'`). Node's loader, and this engine, need the real file
// name, so the staged copies get the extension their target already has. This rewrites
// only the layout, never the installed package.
{
  const EXT = ['.js', '.mjs', '.cjs']
  const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*)(["'])(\.{1,2}\/[^"']+)\2/g
  const rewrite = (file) => {
    const text = readFileSync(file, 'utf8')
    if (!SPECIFIER.test(text)) return false
    const updated = text.replace(SPECIFIER, (whole, prefix, quote, spec) => {
      if (/\.(js|mjs|cjs|json|node)$/.test(spec)) return whole
      const target = join(dirname(file), spec)
      for (const ext of EXT) if (existsSync(target + ext)) return prefix + quote + spec + ext + quote
      for (const ext of EXT) if (existsSync(join(target, 'index' + ext))) return prefix + quote + spec + '/index' + ext + quote
      return whole
    })
    if (updated === text) return false
    writeFileSync(file, updated, 'utf8')
    return true
  }
  const walkStage = (dir) => {
    let count = 0
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { count += walkStage(full); continue }
      if (!/\.(m?js)$/.test(entry.name)) continue
      if (rewrite(full)) count += 1
    }
    return count
  }
  const rewritten = walkStage(join(STAGE, 'node_modules'))
  if (rewritten > 0) console.log('rewrote relative imports in ' + rewritten + ' file(s)')
}

// Directory specifiers ('http2-wrapper/source') resolve to their index file, as Node does.
for (const name of [...seen]) {
  const dir = join(STAGE, 'node_modules', name)
  if (!existsSync(dir)) continue
  const walkDirs = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const full = join(current, entry.name)
      for (const ext of ['.js', '.mjs']) {
        const indexFile = join(full, 'index' + ext)
        if (!existsSync(indexFile)) continue
        const relativeFile = relative(join(STAGE, 'node_modules'), indexFile).replaceAll('\\', '/')
        const withoutExt = relativeFile.replace(/\.(js|mjs)$/, '')
        const specifier = withoutExt.endsWith('/index') ? withoutExt.slice(0, -6) : withoutExt
        if (imports[specifier] === undefined) imports[specifier] = 'file:///data/local/tmp/node_modules/' + relativeFile
      }
      walkDirs(full)
    }
  }
  walkDirs(dir)
}

// The engine does not implement import.meta.resolve. Every use in this dependency set is a
// literal specifier, so it is resolved here — against the staged tree, which is the same
// answer Node gives at runtime — and inlined as the on-device file URL.
{
  const META_RESOLVE = /import\.meta\.resolve\(\s*(["'])([^"']+)\1\s*\)/g
  const rewriteMeta = (file) => {
    const text = readFileSync(file, 'utf8')
    if (!META_RESOLVE.test(text)) return false
    const updated = text.replace(META_RESOLVE, (whole, quote, specifier) => {
      const target = imports[specifier]
      if (target !== undefined) return quote + target + quote
      const base = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]
      const fallback = imports[base]
      return fallback !== undefined ? quote + fallback + quote : whole
    })
    if (updated === text) return false
    writeFileSync(file, updated, 'utf8')
    return true
  }
  const walkMeta = (dir) => {
    let count = 0
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { count += walkMeta(full); continue }
      if (!/\.(m?js)$/.test(entry.name)) continue
      if (rewriteMeta(full)) count += 1
    }
    return count
  }
  const rewritten = walkMeta(join(STAGE, 'node_modules'))
  if (rewritten > 0) console.log('inlined import.meta.resolve in ' + rewritten + ' file(s)')
}

// A package that publishes a CommonJS build/src and an ESM build/esm must resolve all of
// its paths to the same face. Any key still pointing at build/src is repointed at the
// matching build/esm file so named exports can link.
for (const [specifier, url] of Object.entries(imports)) {
  if (!specifier.includes('/build/src')) continue
  const relativeFile = url.replace('file:///data/local/tmp/node_modules/', '')
  const esmRelative = relativeFile.replace('/build/src/', '/build/esm/')
  if (!existsSync(join(STAGE, 'node_modules', esmRelative))) continue
  imports[specifier] = 'file:///data/local/tmp/node_modules/' + esmRelative
}

// A package may export no '.' entry at all (asset-only packages such as the frontend dist).
// Such a package is still resolvable by Node for its package.json, which is how consumers
// locate its assets, so map that file and the deep paths under it.
for (const name of [...seen]) {
  if (imports[name] !== undefined) continue
  const dir = join(STAGE, 'node_modules', name)
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath)) continue
  imports[name + '/package.json'] = 'file:///data/local/tmp/node_modules/' + name + '/package.json'
  const walkAssets = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) { walkAssets(full); continue }
      if (!/\.(js|mjs|json|html|css)$/.test(entry.name)) continue
      const relativeFile = relative(join(STAGE, 'node_modules'), full).replaceAll('\\', '/')
      const specifier = name + '/' + relativeFile.slice(name.length + 1)
      if (imports[specifier] === undefined) imports[specifier] = 'file:///data/local/tmp/node_modules/' + relativeFile
    }
  }
  for (const sub of ['dist', 'assets', 'lib']) {
    const base = join(dir, sub)
    if (existsSync(base)) walkAssets(base)
  }
}

adaptJsonlPublication(join(STAGE, 'node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js'))

// JSONL leases must use the same host-fs module record that owns opened descriptors.
// Mapping the addon seam avoids process.report/libc detection and N-API loading on QuickJS.
imports['@deepseek-ai/node-addon-system/flock'] = imports['node:fs']

await stageMobilePackages(ROOT, STAGE, imports, mobileImplementationDirectories)
const release = mobileReleaseComposition({ webAppDir: join(STAGE, 'node_modules/@deepseek-ai/dsh-web-app'), features: process.env.DSHM_FEATURES ?? '' })
const patchDirectory = join(STAGE, 'patches')
mkdirSync(patchDirectory, { recursive: true })
for (const name of readdirSync(join(ROOT, 'packages/profile-mobile/patches'))) copyFileSync(join(ROOT, 'packages/profile-mobile/patches', name), join(patchDirectory, name))
for (const [name, text] of Object.entries(release.generatedPatches)) writeFileSync(join(patchDirectory, name), text)
copyFileSync(join(ROOT, 'packages/profile-mobile/release-layout.mjs'), join(STAGE, 'release-layout.mjs'))
writeFileSync(join(STAGE, 'release-capabilities.json'), JSON.stringify(release, null, 2) + '\n')
writeFileSync(join(STAGE, 'import-map.json'), JSON.stringify({ imports }, null, 2) + '\n')
console.log('import map entries: ' + Object.keys(imports).length)
