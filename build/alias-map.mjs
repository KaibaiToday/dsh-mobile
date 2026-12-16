// build/alias-map.mjs - the ONLY place node:* is mapped to a host package.
// Reads packages/host/manifest.json and produces the esbuild alias table plus a
// coverage report against the real upstream source tree.
//
// Usage: node build/alias-map.mjs [--json]
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
export const MANIFEST = join(ROOT, 'packages/host/manifest.json')
export const UPSTREAM = join(ROOT, 'upstream/dsh')

export function loadManifest() {
  return JSON.parse(readFileSync(MANIFEST, 'utf8'))
}

/** node module specifier -> replacement module specifier */
export function aliasTable(manifest = loadManifest()) {
  const alias = {}
  for (const [spec, entry] of Object.entries(manifest.modules)) {
    alias[spec] = entry.package
    alias[spec.replace(/^node:/, '')] = entry.package
  }
  return alias
}

/** Every node:* specifier actually imported under dir. */
export function usedSpecifiers(dir = UPSTREAM, opts = {}) {
  const found = new Map()
  const only = opts.closure ? (opts.manifest ?? loadManifest()).upstream.closureDirs : null
  const wanted = only ? new Set(only.map((d) => join(dir, d))) : null
  // a path is relevant when it is inside a wanted dir, or an ancestor of one
  const allowed = (p) => !wanted || [...wanted].some((w) => p === w || p.startsWith(w + sep) || w.startsWith(p + sep))
  const walk = (d) => {
    let names
    try { names = readdirSync(d) } catch { return }
    for (const name of names) {
      // shipped runtime only: tests and fixtures are not part of the mobile bundle
      if (name === 'node_modules' || name === '.git' || name === 'tests' || name === 'test' || name === '__tests__') continue
      const p = join(d, name)
      let st
      try { st = statSync(p) } catch { continue }
      if (st.isDirectory()) { if (allowed(p)) walk(p); continue }
      if (wanted && !allowed(p)) continue
      if (!/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(name) || name.endsWith('.d.ts')) continue
      if (/\.(spec|test)\./.test(name)) continue
      const src = readFileSync(p, 'utf8')
      const re = /(?:from\s*|import\(\s*|require\(\s*)['"](node:[a-z0-9_\/-]+)['"]/g
      let m
      while ((m = re.exec(src))) {
        if (!found.has(m[1])) found.set(m[1], new Set())
        found.get(m[1]).add(relative(ROOT, p))
      }
    }
  }
  walk(dir)
  return found
}

function main() {
  const manifest = loadManifest()
  const all = process.argv.includes('--all')
  const used = usedSpecifiers(UPSTREAM, { closure: !all, manifest })
  const rows = []
  let missing = 0
  for (const [spec, files] of [...used].sort()) {
    const entry = manifest.modules[spec]
    rows.push({ spec, pkg: entry ? entry.package : '(unmapped)', status: entry ? entry.status : 'MISSING', tier: entry ? entry.tier : '-', imports: files.size })
    if (!entry) missing++
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ rows, missing }, null, 2))
  } else {
    const pad = (s, n) => String(s).padEnd(n)
    console.log(pad('node module', 22) + pad('host package', 24) + pad('tier', 6) + pad('status', 8) + 'import sites')
    console.log('-'.repeat(76))
    for (const r of rows) console.log(pad(r.spec, 22) + pad(r.pkg, 24) + pad(r.tier, 6) + pad(r.status, 8) + r.imports)
    console.log('-'.repeat(76))
    console.log(rows.length + ' modules used by ' + (all ? 'the whole upstream tree' : 'the mobile closure') + ', ' + missing + ' unmapped')
    const done = rows.filter((r) => r.status === 'done').length
    const wip = rows.filter((r) => r.status === 'wip').length
    console.log('coverage: ' + (done + wip) + '/' + rows.length + ' modules implemented (' + done + ' done, ' + wip + ' wip, ' + (rows.length - done - wip) + ' todo)')
  }
  if (missing > 0) process.exitCode = 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
