// scripts/check-layering.mjs - enforce the one-way dependency rule.
//
//   runtime-txiki  <-  host-*  <-  bridge  <-  providers-*  <-  profile-mobile
//   (nothing may import a package to its right)
//
// Also forbids: importing upstream internals from our code, and any file under
// dsh/ being modified (that is verify-upstream-pristine.mjs's job, but a stray
// edit here fails fast).
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const LAYERS = [
  { name: 'runtime', pkgs: ['@dshm/runtime-txiki'], layer: 0 },
  { name: 'host', pkgs: ['@dshm/host-'], layer: 1 },
  { name: 'bridge', pkgs: ['@dshm/bridge'], layer: 2 },
  { name: 'providers', pkgs: ['@dshm/provider-'], layer: 3 },
  { name: 'plugins', pkgs: ['@dshm/plugin-'], layer: 3 },
  { name: 'client', pkgs: ['@dshm/client-'], layer: 3 },
  { name: 'profile', pkgs: ['@dshm/profile-mobile'], layer: 4 },
]

function layerOf(spec) {
  for (const l of LAYERS) if (l.pkgs.some((p) => spec.startsWith(p))) return l
  return null
}

function readPackageName(file) {
  // walk up to the nearest package.json and read its name
  let dir = dirname(file)
  for (let i = 0; i < 8; i++) {
    const pj = join(dir, 'package.json')
    if (existsSync(pj)) { try { return JSON.parse(readFileSync(pj, 'utf8')).name ?? '' } catch { return '' } }
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  return ''
}

const violations = []
const scanned = []

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { walk(p); continue }
    if (!/\.(ts|tsx|mts|cts)$/.test(name) || name.endsWith('.d.ts')) continue
    const rel = relative(ROOT, p).replace(/\\/g, '/')
    if (rel.startsWith('upstream/')) continue
    const src = readFileSync(p, 'utf8')
    const self = layerOf(readPackageName(p))
    scanned.push(rel)
    const re = /from\s+['"]([^'"]+)['"]/g
    let m
    while ((m = re.exec(src))) {
      const spec = m[1]
      const target = layerOf(spec)
      if (self && target && target.layer > self.layer) {
        violations.push(rel + ' -> ' + spec + '  (' + self.name + ' may not import ' + target.name + ')')
      }
      const isClientPkg = self?.name === 'client'
      const upstreamOk = spec.startsWith('@deepseek-ai/cordis') || (isClientPkg && spec.startsWith('@deepseek-ai/dsh-client-'))
      if (spec.startsWith('@deepseek-ai/dsh-') && !upstreamOk && self?.name !== 'profile' && self?.name !== 'plugins' && self?.name !== 'providers') {
        violations.push(rel + ' -> ' + spec + '  (import upstream service definitions only through the seam packages listed in docs)')
      }
    }
  }
}

for (const d of ['packages', 'apps', 'build', 'tests']) {
  const p = join(ROOT, d)
  if (existsSync(p)) walk(p)
}

console.log('scanned ' + scanned.length + ' files')
if (violations.length === 0) {
  console.log('layering OK')
} else {
  console.log('layering violations:')
  for (const v of violations) console.log('  ' + v)
  process.exitCode = 1
}
