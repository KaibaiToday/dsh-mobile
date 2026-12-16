// build/bundle-dsh.mjs - bundle the real upstream DSH with node:* redirected to us.
//
//   node build/bundle-dsh.mjs [--entry <specifier>] [--verbose]
//
// This is the integration probe: esbuild reports exactly which node: modules the real
// dependency graph pulls in and which ones are still unimplemented. The missing list
// is the work queue, ordered by reality instead of guesswork.
//
// Aliases point at absolute source paths. Mapping to package names would need those
// packages to be installed, which they deliberately are not.
import * as esbuild from 'esbuild'
import { hostSourceAliases } from './host-map.mjs'
import { loadManifest } from './alias-map.mjs'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const HOST = join(ROOT, 'packages/host')
const OUT = join(ROOT, 'dist-dsh')

const manifest = loadManifest()
const alias = hostSourceAliases(ROOT)
const implemented = new Set(Object.entries(manifest.modules).filter(([, entry]) => entry.status === 'done').map(([spec]) => spec))

// Vendored pure-JS packages (no npm install needed): the Node module resolution
// algorithm, used to satisfy the shape DSH's runtime interception expects.
alias['bare-module-resolve'] = join(ROOT, 'vendor/bare-module-resolve/index.js')
alias['bare-semver'] = join(ROOT, 'vendor/bare-semver/index.js')

// Node's internal-module addon does not exist here. The bundle needs it to resolve,
// and the calling code degrades correctly when it yields nothing (no hot reload).
alias['node-addon-require-builtin'] = join(ROOT, 'build/stubs/node-addon-require-builtin.mjs')

// Workspace packages outside packages/host (the runtime) resolve by name too.
// @dshm/runtime-txiki/shared-capabilities is deliberately left to the external
// list below: it must stay one on-device module that both graphs import.
const WORKSPACE = [
  ['@dshm/runtime-txiki', join(ROOT, 'packages/runtime-txiki/src/index.ts')],
]
for (const [name, target] of WORKSPACE) if (existsSync(target)) alias[name] = target

// node:timers is the same module as node:timers/promises' sibling, and node:stream/web
// is the WHATWG face; both need explicit targets because they are not bare specs.
alias['node:timers'] = alias['node:timers'] ?? join(HOST, 'core-timers/src/index.ts')
alias.timers = alias['node:timers']
alias['node:stream/web'] = join(HOST, 'core-stream/src/web.ts')
alias['stream/web'] = alias['node:stream/web']

const args = process.argv.slice(2)
// The package exports ./profile-boot rather than "."; that is the launcher entry.
// Default to the app entry so providers and DSH share one module graph; the bare
// profile-boot entry is kept for probing the dependency graph without our wiring.
const useAppEntry = !args.includes('--probe')
const entry = args.includes('--entry')
  ? args[args.indexOf('--entry') + 1]
  : (useAppEntry ? join(ROOT, 'packages/profile-mobile/src/entry.ts') : '@deepseek-ai/dsh/profile-boot')
const verbose = args.includes('--verbose')

mkdirSync(OUT, { recursive: true })

// Record every node: import the graph reaches that we have not implemented.
const reached = new Map()
const plugin = {
  name: 'track-node-imports',
  setup(build) {
    build.onResolve({ filter: /^node:/ }, (input) => {
      if (!reached.has(input.path)) reached.set(input.path, new Set())
      reached.get(input.path).add(input.importer)
      return null
    })
  },
}

let result
try {
  result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    outfile: join(OUT, useAppEntry ? 'dsh-app.mjs' : 'dsh.mjs'),
    alias,
    plugins: [plugin],
    metafile: true,
    logLevel: 'silent',
    // Cordis owns Context, Service, Fiber and the registry symbols. It MUST be one module
    // instance shared by the statically bundled app and runtime-imported plugins; otherwise
    // plugins register services into a different Context tree and appear to load but are
    // invisible to DSH. Resolve it from the staged package tree via tjs's import map.
    // app-boot owns the private root Include registry read by ConfigEditor and
    // other runtime-loaded plugins. Both graphs must resolve the same package URL.
    external: ['*.node', '@deepseek-ai/cordis', '@deepseek-ai/cordis/*', '@dshm/shared-capabilities',
      '@deepseek-ai/dsh-app-boot', '@formatjs/*'],
    mainFields: ['module', 'main'],
    conditions: ['import', 'default'],
    define: { 'process.env.NODE_ENV': '"production"' },
  })
} catch (buildError) {
  const errors = buildError.errors ?? []
  if (errors.length === 0) console.error(buildError)
  console.log('bundle failed with ' + errors.length + ' error(s)')
  const shown = new Set()
  for (const err of errors) {
    const key = (err.text ?? '').slice(0, 120)
    if (shown.has(key)) continue
    shown.add(key)
    console.log('  ' + (err.text ?? '').split('\n')[0])
    if (verbose && err.location) console.log('      at ' + err.location.file + ':' + err.location.line)
  }
  report()
  process.exit(1)
}

const outfile = join(OUT, useAppEntry ? 'dsh-app.mjs' : 'dsh.mjs')
const size = statSync(outfile).size
console.log('bundled: ' + outfile.slice(ROOT.length + 1) + '  ' + (size / 1024 / 1024).toFixed(1) + ' MB')
report()

function report() {
  const missing = [...reached.keys()].filter((spec) => !implemented.has(spec))
  console.log('')
  console.log('node: modules the real graph reaches: ' + reached.size)
  console.log('  implemented : ' + (reached.size - missing.length))
  console.log('  missing     : ' + missing.length)
  if (missing.length > 0) {
    console.log('')
    console.log('still unimplemented (the actual work queue):')
    for (const spec of missing.sort()) {
      const importers = reached.get(spec)
      console.log('  ' + spec.padEnd(26) + importers.size + ' importer(s)')
      if (verbose) for (const importer of [...importers].slice(0, 2)) console.log('      ' + importer.replace(ROOT, '.'))
    }
  }
}
