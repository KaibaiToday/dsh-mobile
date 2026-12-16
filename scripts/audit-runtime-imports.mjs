// Verify that every bare specifier the staged plugins import has an import-map
// entry. QuickJS reports link failures without a message, so the map is audited
// statically instead of by trial import.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

const STAGE = process.argv[2] ?? '.stage'
const map = JSON.parse(readFileSync(join(STAGE, 'import-map.json'), 'utf8')).imports
const NODE_MODULES = join(STAGE, 'node_modules')

const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([A-Za-z0-9@][A-Za-z0-9@/._-]*)['"]/g
const BARE = (s) => !s.startsWith('.') && !s.startsWith('/') && !s.startsWith('node:') && !s.startsWith('data:')

function jsFiles(dir, depth = 0) {
  const out = []
  if (depth > 3) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'test' || entry.name === 'src') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...jsFiles(full, depth + 1))
    else if (/\.(?:m?js|cjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

function packages() {
  const out = []
  for (const entry of readdirSync(NODE_MODULES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('@')) {
      for (const inner of readdirSync(join(NODE_MODULES, entry.name), { withFileTypes: true })) {
        if (inner.isDirectory()) out.push({ name: entry.name + '/' + inner.name, dir: join(NODE_MODULES, entry.name, inner.name) })
      }
    } else out.push({ name: entry.name, dir: join(NODE_MODULES, entry.name) })
  }
  return out
}

const missing = new Map()
for (const pkg of packages()) {
  if (!pkg.name.startsWith('@deepseek-ai/')) continue
  for (const file of jsFiles(pkg.dir)) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(SPEC)) {
      const spec = match[1]
      if (!BARE(spec)) continue
      if (map[spec] !== undefined) continue
      if (spec.startsWith(pkg.name + '/') && map[spec] === undefined) { /* subpath checked below */ }
      const base = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
      if (map[spec] !== undefined || map[base] !== undefined) continue
      if (!missing.has(spec)) missing.set(spec, new Set())
      missing.get(spec).add(pkg.name)
    }
  }
}

const rows = [...missing.entries()].sort((a, b) => a[0].localeCompare(b[0]))
for (const [spec, users] of rows) console.log(spec + '  <- ' + [...users].slice(0, 3).join(', '))
console.log('missing specifiers: ' + rows.length)
