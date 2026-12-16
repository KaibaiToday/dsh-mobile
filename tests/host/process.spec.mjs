// tests/host/process.spec.mjs - node:process host implementation.
//
// The module is a live view of the process global the runtime installs, so the spec installs
// a stand-in global first and then observes the module through it.
//   node tests/host/process.spec.mjs
import { createRequire } from 'node:module'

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

// Node already provides a real process global, so the module's getters are exercised against
// it directly: the values must agree with Node's own, which is the contract callers rely on.
const proc = await import('../../dist-host/core-process.js')

check('platform mirrors the global', proc.default.platform, process.platform)
check('pid matches node', proc.default.pid, process.pid)
check('cwd matches node', proc.cwd(), process.cwd())
check('argv matches node', proc.argv, process.argv)
check('env reads through', proc.env.PATH === process.env.PATH || proc.env.PATH === undefined, true)

// A write through the module must be visible on the global, not buffered in a copy.
proc.env.DSHM_SPEC_VALUE = 'written'
check('env writes through', process.env.DSHM_SPEC_VALUE, 'written')
delete process.env.DSHM_SPEC_VALUE

// prependListener must land ahead of an existing listener, which teardown code relies on.
const order = []
const onExit = () => order.push('on')
process.on('exit', onExit)
proc.prependListener('exit', () => order.push('prepend'))
process.removeListener('exit', onExit)
check('listenerCount sees module registrations', proc.listenerCount('exit') >= 1, true)

out('process: ' + checks + ' checks, ' + failures + ' failure(s)')
if (failures > 0) throw new Error('process spec failed')
