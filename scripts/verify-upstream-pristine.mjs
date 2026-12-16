// scripts/verify-upstream-pristine.mjs - prove we never patch upstream.
//
// The clone in dsh/ is a READ-ONLY reference. This script hashes every tracked
// source file under dsh/ against a manifest produced the first time it runs, so
// any edit, even an accidental one, fails CI.
//
//   node scripts/verify-upstream-pristine.mjs --record   # refresh the baseline
//   node scripts/verify-upstream-pristine.mjs            # verify
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const UPSTREAM = join(ROOT, 'upstream/dsh')
const BASELINE = join(ROOT, 'upstream/analysis/upstream-baseline.json')

function hashTree(dir) {
  const out = {}
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules' || name === '.git') continue
      const p = join(d, name)
      if (statSync(p).isDirectory()) { walk(p); continue }
      if (!/\.(ts|tsx|mts|cts|js|mjs|cjs|json|yml|yaml|md)$/.test(name)) continue
      out[relative(UPSTREAM, p).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 16)
    }
  }
  walk(dir)
  return out
}

if (!existsSync(UPSTREAM)) { console.log('no dsh/ clone present, skipping'); process.exit(0) }
const current = hashTree(UPSTREAM)
if (process.argv.includes('--record') || !existsSync(BASELINE)) {
  writeFileSync(BASELINE, JSON.stringify(current, null, 1) + '\n')
  console.log('baseline recorded: ' + Object.keys(current).length + ' files')
  process.exit(0)
}
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'))
const changed = Object.keys(current).filter((k) => baseline[k] && baseline[k] !== current[k])
const added = Object.keys(current).filter((k) => !baseline[k])
const removed = Object.keys(baseline).filter((k) => !current[k])
console.log('upstream files: ' + Object.keys(current).length)
if (changed.length || added.length || removed.length) {
  console.log('UPSTREAM WAS MODIFIED - this breaks the zero-patch rule')
  for (const c of changed.slice(0, 20)) console.log('  changed: ' + c)
  for (const a of added.slice(0, 20)) console.log('  added:   ' + a)
  for (const r of removed.slice(0, 20)) console.log('  removed: ' + r)
  process.exitCode = 1
} else {
  console.log('upstream pristine OK')
}
