// scripts/check-workspace-layout.mjs - reject temporary output left in repository root or logs/ root.
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const RULES = [
  [/\.(?:log|out)$/i, 'move raw logs to logs/runtime/YYYY-MM/'],
  [/^\.probe-tmp/i, 'put probe and test scratch under .tmp/'],
  [/^\.engine-test-/i, 'put temporary captures under .tmp/'],
  [/^probe-.*\.mjs$/i, 'put one-off probe scripts under .tmp/'],
  [/\.(?:tmp|bak|orig|swp)$/i, 'put disposable files under .tmp/'],
]
const problems = []

function check(directory, label) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (directory === ROOT && entry.name === '.tmp') continue
    const matched = RULES.find(([pattern]) => pattern.test(entry.name))
    if (matched) problems.push(label + entry.name + ' (' + matched[1] + ')')
  }
}

check(ROOT, '')
check(join(ROOT, 'logs'), 'logs/')

if (problems.length) {
  console.error('workspace layout violations:')
  for (const problem of problems) console.error('  ' + problem)
  console.error('Keep disposable files under .tmp/ and raw logs under logs/runtime/YYYY-MM/.')
  process.exitCode = 1
} else {
  console.log('workspace layout OK')
}
