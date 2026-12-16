// Diagnose why CJS packages cannot be bundled into ESM wrappers: report the exact
// reason per package so the fix targets the real cause instead of a guess.
import * as esbuild from 'esbuild'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const targets = ['ws', 'rrule', 'turndown', 'compression', 'mime-types', 'path-key', 'negotiator', 'ipaddr.js']
for (const name of targets) {
  const pkgPath = join(ROOT, 'node_modules', name, 'package.json')
  if (!existsSync(pkgPath)) { console.log(name + ': NOT INSTALLED'); continue }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  let entry = pkg.module ?? pkg.main ?? 'index.js'
  const dot = pkg.exports && (typeof pkg.exports === 'string' ? pkg.exports : pkg.exports['.'])
  const pick = (v) => typeof v === 'string' ? v : v && typeof v === 'object' ? (v.import ?? v.default ?? v.require) : undefined
  const fromDot = pick(dot)
  if (typeof fromDot === 'string') entry = fromDot
  const entryPath = join(ROOT, 'node_modules', name, entry)
  if (!existsSync(entryPath)) { console.log(name + ': entry missing ' + entry); continue }
  try {
    const result = await esbuild.build({
      entryPoints: [entryPath], bundle: true, format: 'esm', platform: 'neutral', target: 'es2022',
      write: false, logLevel: 'silent', mainFields: ['module', 'main'], conditions: ['import', 'default'],
    })
    const out = result.outputFiles[0].text
    console.log(name + ': OK ' + Math.round(out.length / 1024) + 'KB named=' + (out.match(/export \{/g) || []).length)
  } catch (error) {
    const msgs = (error.errors || []).slice(0, 3).map((e) => e.text + ' @ ' + (e.location?.file || '?'))
    console.log(name + ': FAIL ' + msgs.join(' | '))
  }
}
