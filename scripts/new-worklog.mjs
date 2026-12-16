// scripts/new-worklog.mjs - scaffold a dated work-log entry.
//
//   node scripts/new-worklog.mjs <slug> [--date YYYY-MM-DD] [--task "..."]
import { writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const LOGS = join(ROOT, 'logs')

const args = process.argv.slice(2)
const slug = args.find((a) => !a.startsWith('--'))
if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
  console.log('usage: node scripts/new-worklog.mjs <slug>   (lowercase letters, digits, dashes)')
  process.exit(1)
}
const dateIdx = args.indexOf('--date')
const date = dateIdx >= 0 ? args[dateIdx + 1] : new Date().toISOString().slice(0, 10)
const taskIdx = args.indexOf('--task')
const task = taskIdx >= 0 ? args[taskIdx + 1] : slug.replace(/-/g, ' ')

mkdirSync(LOGS, { recursive: true })
let file = join(LOGS, date + '-' + slug + '.md')
if (existsSync(file)) {
  let n = 2
  while (existsSync(file)) { file = join(LOGS, date + '-' + slug + '-' + n + '.md'); n++ }
}

const body = [
  '---',
  'task: ' + task,
  'date: ' + date,
  'status: partial',
  'scope: ',
  '---',
  '',
  '## 目标',
  '',
  '## 做了什么',
  '- ',
  '',
  '## 验证',
  '- ',
  '',
  '## 遗留',
  '- ',
  '',
].join('\n')
writeFileSync(file, body)
console.log('created ' + file.slice(ROOT.length + 1))
console.log('remember: node scripts/check-worklog.mjs --write   (refresh INDEX)')
