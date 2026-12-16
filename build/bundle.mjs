// build/bundle.mjs - produce the single ESM file the QuickJS host loads.
//
//   node build/bundle.mjs [--profile mobile] [--out dist/dsh-mobile.js]
//
// It never edits upstream. node:* is redirected by the alias table, which comes
// from the same manifest the coverage check uses.
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { aliasTable, loadManifest } from './alias-map.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = loadManifest()
const out = join(ROOT, 'dist', 'dsh-mobile.js')

const todo = Object.entries(manifest.modules).filter(([, m]) => m.status !== 'done').map(([k]) => k)
if (todo.length) {
  console.log('refusing to bundle: ' + todo.length + ' host modules are not done yet')
  for (const t of todo) console.log('  todo: ' + t)
  process.exit(1)
}

let esbuild
try { esbuild = await import('esbuild') } catch {
  console.log('esbuild is not installed. run: npm install --cache .npm-cache')
  process.exit(1)
}

if (!existsSync(join(ROOT, 'packages/profile-mobile/src/entry.ts'))) {
  console.log('missing packages/profile-mobile/src/entry.ts')
  process.exit(1)
}

mkdirSync(dirname(out), { recursive: true })
const result = await esbuild.build({
  entryPoints: [join(ROOT, 'packages/profile-mobile/src/entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  mainFields: ['module', 'main'],
  conditions: ['import', 'default'],
  alias: aliasTable(manifest),
  external: ['*.node'],
  metafile: true,
  outfile: out,
  logLevel: 'info',
})

const bytes = Object.values(result.metafile.outputs)[0].bytes
console.log('wrote ' + out + ' (' + (bytes / 1024 / 1024).toFixed(1) + ' MB)')
