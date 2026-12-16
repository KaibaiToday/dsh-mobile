// scripts/run-engine-tests.mjs - run the engine specs on Node and on QuickJS.
//
//   node scripts/run-engine-tests.mjs
//
// The QuickJS binary defaults to upstream/experiments/engines/bin/qjs-*.exe and
// can be overridden with DSHM_QJS. Two quirks are worth knowing:
//   1. qjs resolves relative imports against the *process* cwd, not the module,
//      so it is spawned with cwd set to the spec's directory.
//   2. the runner compares the two outputs; a difference is a portability bug.
import { spawnSync } from 'node:child_process'
import { readdirSync, existsSync, openSync, closeSync, readFileSync, rmSync, mkdirSync, mkdtempSync } from 'node:fs'
import { build } from 'esbuild'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SUITES = [
  { name: 'globals', dir: 'tests/engine', file: 'globals.spec.mjs' },
  { name: 'path', dir: 'tests/host', file: 'path.spec.mjs' },
  { name: 'os', dir: 'tests/host', file: 'os.spec.mjs' },
  { name: 'util', dir: 'tests/host', file: 'util.spec.mjs' },
  { name: 'events', dir: 'tests/host', file: 'events.spec.mjs' },
  { name: 'timers', dir: 'tests/host', file: 'timers.spec.mjs' },
  { name: 'buffer', dir: 'tests/host', file: 'buffer.spec.mjs' },
  { name: 'stream', dir: 'tests/host', file: 'stream.spec.mjs' },
  { name: 'fs', dir: 'tests/host', file: 'fs.spec.mjs' },
  { name: 'crypto', dir: 'tests/host', file: 'crypto.spec.mjs' },
  { name: 'url', dir: 'tests/host', file: 'url.spec.mjs' },
  { name: 'zlib', dir: 'tests/host', file: 'zlib.spec.mjs' },
  { name: 'async-hooks', dir: 'tests/host', file: 'async-hooks.spec.mjs' },
  { name: 'module', dir: 'tests/host', file: 'module.spec.mjs' },
  { name: 'perf', dir: 'tests/host', file: 'perf.spec.mjs' },
]

function findQjs() {
  if (process.env.DSHM_QJS) return process.env.DSHM_QJS
  const dir = join(ROOT, 'upstream/experiments/engines/bin')
  if (!existsSync(dir)) return null
  const hit = readdirSync(dir).find((f) => /^qjs.*\.exe$/.test(f))
  return hit ? join(dir, hit) : null
}

const summary = (out) => {
  const result = /RESULT (PASS|FAIL)/.exec(out)
  const counts = /checks: (\d+), failures: (\d+)/.exec(out)
  return { pass: result?.[1] === 'PASS', checks: counts?.[1], failures: counts?.[2] }
}

// This host's sandbox denies piped stdio (EPERM on named pipes), so each run
// writes to a file and we read it back. Redirecting to a real fd is file I/O.
function run(label, file, args, cwd) {
  const logFile = join(ROOT, '.engine-test-' + label + '.log')
  const fd = openSync(logFile, 'w')
  let status = 0
  try {
    const result = spawnSync(file, args, { cwd, stdio: ['ignore', fd, fd], timeout: 300000 })
    status = result.status ?? 1
  } finally {
    closeSync(fd)
  }
  const out = existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''
  rmSync(logFile, { force: true })
  const parsed = summary(out)
  const pass = status === 0 && parsed.pass
  return { label, out, pass, checks: parsed.checks, failures: parsed.failures }
}

const qjs = findQjs()

let allPass = true
let quickjsSeen = false

mkdirSync(join(ROOT, '.probe-tmp'), { recursive: true })
const temporary = mkdtempSync(join(ROOT, '.probe-tmp/engine-specs-'))
try {
for (const suite of SUITES) {
  console.log('### ' + suite.name)
  // Bare QuickJS has no npm resolver. Bundle the same current artifacts for both
  // oracles so shared-capability imports do not fail before a check can execute.
  const bundled = join(temporary, suite.name + '.mjs')
  await build({ entryPoints: [join(ROOT, suite.dir, suite.file)], outfile: bundled,
    bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', logLevel: 'warning' })
  const nodeRun = run(suite.name + '-node', process.execPath, [bundled], ROOT)
  const qjsRun = qjs
    ? run(suite.name + '-quickjs', qjs, [bundled], temporary)
    : { label: 'quickjs', out: '', pass: null, checks: '-', failures: '-', error: 'qjs binary not found (set DSHM_QJS)' }
  for (const r of [nodeRun, qjsRun]) {
    console.log('  ' + r.label.replace(suite.name + '-', '').padEnd(8) + ' checks: ' + r.checks + ', failures: ' + r.failures + ', pass: ' + r.pass)
    if (r.error) console.log('    error: ' + r.error)
    for (const line of r.out.split('\n')) if (line.startsWith('FAIL ')) console.log('    ' + line)
    if (r.checks === undefined && r.out) {
      for (const line of r.out.split('\n').slice(0, 4)) if (line.trim()) console.log('    | ' + line)
    }
  }
  if (qjsRun.pass !== null) quickjsSeen = true
  if (nodeRun.pass !== true || qjsRun.pass === false) allPass = false
}

} finally {
  // This path is the exact directory just created by mkdtempSync above.
  rmSync(temporary, { recursive: true, force: true })
}

const bothPass = allPass && quickjsSeen
console.log(bothPass ? '\nRESULT PASS (node + quickjs)' : '\nRESULT FAIL')
process.exit(bothPass ? 0 : 1)
