// This entry must never report an unexecuted upstream contract as a pass.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const upstream = join(root, 'upstream/dsh')
const requested = process.argv.slice(2)
const targets = requested.length ? requested : ['packages/core/session', 'packages/core/agent-loop']
let failures = 0
for (const target of targets) {
  const directory = resolve(upstream, target)
  if (!directory.startsWith(upstream + sep) || !existsSync(join(directory, 'package.json'))) {
    console.error('contract: missing or invalid upstream package: ' + target)
    failures++
    continue
  }
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  const tests = join(directory, 'tests')
  const specs = existsSync(tests) ? readdirSync(tests).filter(name => /\.(?:spec|test)\.[cm]?[jt]s$/.test(name)) : []
  console.error(`contract: ${manifest.name}@${manifest.version}: ${specs.length} upstream specs discovered in ${relative(root, directory)}`)
  // Upstream uses Vitest, not node --test. Until the same suites run through
  // Node and QuickJS, a Node-only discovery or missing runner is not evidence.
  console.error('contract: NOT EXECUTED: a dual-engine upstream Vitest adapter is not implemented')
  failures++
}
console.error('contract: FAIL (' + failures + ' package(s) without executed dual-engine evidence)')
console.error('Available independent checks: node scripts/run-engine-tests.mjs; node tests/smoke/run.mjs')
process.exitCode = 1
