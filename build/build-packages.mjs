// build/build-packages.mjs - bundle every host package into plain ESM.
//
// The engine loads dist-runtime/index.js and dist-host/<pkg>.js directly: no
// module resolution, no node_modules, no TypeScript parser on device.
// esbuild also collapses relative imports, which matters because qjs resolves
// relative specifiers against the process cwd rather than the importing module.
import * as esbuild from 'esbuild'
import { hostSourceAliases, hostPackageEntries } from './host-map.mjs'
import { readdirSync, existsSync, rmSync, statSync, readFileSync, copyFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DIST_RUNTIME = join(ROOT, 'dist-runtime')
const DIST_HOST = join(ROOT, 'dist-host')
const hostRoot = join(ROOT, 'packages/host')

for (const dir of [DIST_RUNTIME, DIST_HOST]) rmSync(dir, { recursive: true, force: true })

// Host packages import each other by package name; nothing is installed in
// node_modules, so the bundler resolves @dshm/host-* to the package source.
function hostAliases() { return hostSourceAliases(ROOT) }

// Pure-JS packages taken into vendor/ instead of npm, shared with bundle-dsh.mjs.
// They are CommonJS with no native parts, so the bundler inlines them as-is.
function vendoredAliases() {
  const map = {}
  for (const [specifier, relative] of [
    ['bare-module-resolve', 'vendor/bare-module-resolve/index.js'],
    ['bare-semver', 'vendor/bare-semver/index.js'],
  ]) {
    const file = join(ROOT, relative)
    if (existsSync(file)) map[specifier] = file
  }
  return map
}

const base = {
  alias: { ...hostAliases(), ...vendoredAliases() },
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  logLevel: 'warning',
  external: ['*.node', '@dshm/shared-capabilities'],
}

async function buildOne(entry, outfile) {
  await esbuild.build({ ...base, entryPoints: [entry], outfile })
  const size = statSync(outfile).size
  console.log('  ' + outfile.slice(ROOT.length + 1) + '  ' + (size / 1024).toFixed(1) + ' KB')
}

console.log('runtime:')
await buildOne(join(ROOT, 'packages/runtime-txiki/src/index.ts'), join(DIST_RUNTIME, 'index.js'))
await buildOne(join(ROOT, 'packages/runtime-txiki/src/shared-capabilities.ts'), join(DIST_RUNTIME, 'shared-capabilities.js'))

// Host bundles keep @dshm/shared-capabilities external (it is the cross-realm registry, not
// code to inline). The host specs run under Node, so emit one copy where both the dist tree and
// Node's resolver can find it.
await buildOne(join(ROOT, 'packages/runtime-txiki/src/shared-capabilities.ts'), join(DIST_RUNTIME, 'shared-capabilities.js'))
mkdirSync(join(ROOT, 'dist-host'), { recursive: true })
copyFileSync(join(DIST_RUNTIME, 'shared-capabilities.js'), join(ROOT, 'dist-host/shared-capabilities.js'))
const sharedPackageDir = join(ROOT, 'node_modules/@dshm/shared-capabilities')
mkdirSync(sharedPackageDir, { recursive: true })
writeFileSync(join(sharedPackageDir, 'package.json'), JSON.stringify({
  name: '@dshm/shared-capabilities', version: '0.0.0', private: true, type: 'module',
  exports: { '.': './shared-capabilities.js' },
}, null, 2) + '\n')
copyFileSync(join(DIST_RUNTIME, 'shared-capabilities.js'), join(sharedPackageDir, 'shared-capabilities.js'))

console.log('host:')
const outputs = new Map([...hostPackageEntries(ROOT).values()].map(entry => [entry.output, entry.source]))
for (const [output, source] of outputs) await buildOne(source, join(DIST_HOST, output))
console.log('built ' + outputs.size + ' host entrypoint(s)')
