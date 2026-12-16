// scripts/check-worklog.mjs - keep the work log honest.
//
//   node scripts/check-worklog.mjs           format + INDEX freshness
//   node scripts/check-worklog.mjs --write   rewrite INDEX.md from the files
//   node scripts/check-worklog.mjs --strict  also require a log newer than the code
//
// --strict is the "every task ends with a log" rule: if any source file under the
// tracked dirs is newer than the newest log, someone edited code and did not
// record why.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const LOGS = join(ROOT, 'logs')
const RESERVED = new Set(['README.md', 'INDEX.md'])
const REQUIRED_KEYS = ['task', 'date', 'status']
const ALLOWED_STATUS = new Set(['done', 'partial', 'blocked'])
const REQUIRED_SECTIONS = ['## 目标', '## 做了什么', '## 验证', '## 遗留']
const WATCH = ['packages', 'docs', 'build', 'scripts', 'tests', 'apps', 'upstream/analysis']
const SKIP = new Set(['node_modules', '.git', '.npm-cache', '.tools', 'dist'])

const args = new Set(process.argv.slice(2))
const problems = []

function frontMatter(src) {
  const m = src.match(/^---\n([\s\S]*?)\n---/)
  if (!m) return null
  const out = {}
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':')
    if (i < 0) continue
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}

if (!existsSync(LOGS)) { console.log('no logs/ directory'); process.exit(1) }
const files = readdirSync(LOGS).filter((f) => f.endsWith('.md') && !RESERVED.has(f)).sort()
const entries = []

for (const name of files) {
  if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/.test(name)) { problems.push(name + ': filename must be YYYY-MM-DD-<slug>.md'); continue }
  const src = readFileSync(join(LOGS, name), 'utf8')
  const fm = frontMatter(src)
  if (!fm) { problems.push(name + ': missing front-matter'); continue }
  for (const k of REQUIRED_KEYS) if (!fm[k]) problems.push(name + ': missing `' + k + '`')
  if (fm.status && !ALLOWED_STATUS.has(fm.status)) problems.push(name + ': status must be done|partial|blocked')
  if (fm.date && !name.startsWith(fm.date)) problems.push(name + ': date does not match filename')
  for (const s of REQUIRED_SECTIONS) if (!src.includes(s)) problems.push(name + ': missing section ' + s)
  entries.push({ name, task: fm.task ?? '(no task)', date: fm.date ?? '', status: fm.status ?? '?', scope: fm.scope ?? '' })
}

entries.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name) : b.date.localeCompare(a.date)))

const indexRows = entries.map((e) => '| ' + e.date + ' | [' + e.task + '](' + e.name + ') | ' + e.status + ' | ' + (e.scope || '-') + ' |')
const indexBody = [
  '# 工作日志索引',
  '',
  '> 由 `node scripts/check-worklog.mjs --write` 生成，不要手改。',
  '',
  '| 日期 | 任务 | 状态 | 范围 |',
  '| --- | --- | --- | --- |',
  ...indexRows,
  '',
].join('\n')

if (args.has('--write')) {
  writeFileSync(join(LOGS, 'INDEX.md'), indexBody)
  console.log('wrote logs/INDEX.md (' + entries.length + ' entries)')
} else {
  const current = existsSync(join(LOGS, 'INDEX.md')) ? readFileSync(join(LOGS, 'INDEX.md'), 'utf8').trim() : ''
  if (current !== indexBody.trim()) problems.push('logs/INDEX.md is stale: run `node scripts/check-worklog.mjs --write`')
}

if (args.has('--strict')) {
  const newestLog = Math.max(...files.map((f) => statSync(join(LOGS, f)).mtimeMs), 0)
  const newer = []
  const walk = (d) => {
    let names = []
    try { names = readdirSync(d) } catch { return }
    for (const n of names) {
      if (SKIP.has(n)) continue
      const p = join(d, n)
      const rel = relative(ROOT, p).replace(/\\/g, '/')
      if (rel.startsWith('upstream/dsh') || rel.startsWith('upstream/experiments')) continue
      const st = statSync(p)
      if (st.isDirectory()) { walk(p); continue }
      if (st.mtimeMs > newestLog) newer.push(rel)
    }
  }
  for (const d of WATCH) { const p = join(ROOT, d); if (existsSync(p)) walk(p) }
  if (newer.length) {
    problems.push('code changed after the newest log (' + newer.length + ' files), write a log first:')
    for (const f of newer.slice(0, 10)) problems.push('  ' + f)
  }
}

console.log('work logs: ' + files.length)
if (problems.length) {
  console.log('problems:')
  for (const p of problems) console.log('  ' + p)
  process.exitCode = 1
} else {
  console.log('work logs OK')
}
