// scripts/check-links.mjs - every relative markdown link must resolve.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
// .toolchain holds third-party sources (NDK, txiki deps) whose docs have their own links.
const SKIP = new Set(['node_modules', '.git', '.npm-cache', '.tools', '.toolchain', 'upstream/dsh', 'upstream/experiments'])
const broken = []
let checked = 0

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const rel = relative(ROOT, p).replace(/\\/g, '/')
    if (SKIP.has(rel)) continue
    if (statSync(p).isDirectory()) { walk(p); continue }
    if (!name.endsWith('.md')) continue
    const src = readFileSync(p, 'utf8')
    const re = /\]\(([^)]+)\)/g
    let m
    while ((m = re.exec(src))) {
      let target = m[1].split('#')[0].trim()
      if (!target || target.startsWith('http') || target.startsWith('mailto:')) continue
      checked++
      const abs = resolve(dirname(p), target)
      if (!existsSync(abs)) broken.push(rel + ' -> ' + target)
    }
  }
}
walk(ROOT)
console.log('checked ' + checked + ' links')
if (broken.length) { console.log('broken links:'); for (const b of broken) console.log('  ' + b); process.exitCode = 1 } else console.log('links OK')
