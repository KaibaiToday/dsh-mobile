// build/bundle-spec.mjs - turn a test spec into one self-contained file.
//
// The emulator has no node_modules and no module resolution beyond the bundler, so
// each spec is flattened into a single ESM file with its fixtures and host
// implementation inlined. Then one file is one push.
//
//   node build/bundle-spec.mjs tests/host/path.spec.mjs
//   node build/bundle-spec.mjs --all
import * as esbuild from 'esbuild'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const OUT = join(ROOT, 'dist-android')

// Specs that must run identically on Node, bare QuickJS and Android.
const SPECS = [
  'tests/engine/globals.spec.mjs',
  'tests/host/path.spec.mjs',
  'tests/host/os.spec.mjs',
  'tests/host/util.spec.mjs',
  'tests/host/events.spec.mjs',
  'tests/host/timers.spec.mjs',
  'tests/host/buffer.spec.mjs',
  'tests/host/stream.spec.mjs',
  'tests/host/fs.spec.mjs',
  'tests/host/crypto.spec.mjs',
  'tests/host/url.spec.mjs',
  'tests/host/zlib.spec.mjs',
  'tests/host/async-hooks.spec.mjs',
  'tests/engine/async-context.spec.mjs',
  'tests/host/module.spec.mjs',
  'tests/host/perf.spec.mjs',
]

const args = process.argv.slice(2)
const targets = args.includes('--all') || args.length === 0 ? SPECS : args.filter((a) => !a.startsWith('--'))

mkdirSync(OUT, { recursive: true })

for (const spec of targets) {
  const entry = join(ROOT, spec)
  if (!existsSync(entry)) throw new Error('required spec entry missing: ' + spec)
  const name = basename(spec).replace(/\.spec\.mjs$/, '')
  // .mjs, not .js: without a package.json a bare .js is CommonJS, and the specs use
  // top-level await, which fails silently as CJS.
  const outfile = join(OUT, name + '.mjs')
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    outfile,
    logLevel: 'warning',
    // The specs import dist-runtime / dist-host, which are already plain JS.
    // The async-context oracle imports Node only on its Node branch; txiki takes the
    // bundled host branch. Keep the inactive builtin resolvable by the Node oracle.
    external: ['node:async_hooks'],
  })
  console.log('  ' + name + '.mjs  ' + (statSync(outfile).size / 1024).toFixed(0) + ' KB')
}
console.log('bundled ' + targets.length + ' spec(s) into dist-android/')
