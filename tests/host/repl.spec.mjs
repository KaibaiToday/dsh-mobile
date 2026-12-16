// tests/host/repl.spec.mjs - node:repl host implementation.
//
// The module exists so imports resolve; every entry point must report the platform fact
// (no controlling terminal) rather than return a session that cannot work.
//   node tests/host/repl.spec.mjs
import { start, REPLServer } from '../../dist-host/core-repl.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0

function check(label, actual, expected) {
  checks++
  const same = JSON.stringify(actual) === JSON.stringify(expected)
  if (!same) {
    failures++
    out('FAIL ' + label + ' expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual))
  }
}

function codeOf(fn) {
  try { fn(); return 'did not throw' } catch (error) { return error.code }
}

check('start reports ENOTSUP', codeOf(() => start()), 'ENOTSUP')
check('REPLServer reports ENOTSUP', codeOf(() => new REPLServer()), 'ENOTSUP')

out('repl: ' + checks + ' checks, ' + failures + ' failure(s)')
if (failures > 0) throw new Error('repl spec failed')
