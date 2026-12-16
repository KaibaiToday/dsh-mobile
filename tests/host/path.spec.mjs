// tests/host/path.spec.mjs - node:path host implementation vs frozen Node behaviour.
//
// Runs unchanged on Node and on QuickJS: expectations come from the generated
// fixture, so neither engine needs a reference implementation at runtime.
//   node tests/host/path.spec.mjs
//   qjs  tests/host/path.spec.mjs        (cwd must be this directory)
import pathDefault, { posix, win32, setCwdProvider } from '../../dist-host/core-path.js'
import { cases, cwd } from '../contract/fixtures/path.cases.mjs'

// win32 resolve()/toNamespacedPath() read a cwd; the fixture records the one its
// expectations came from, so both engines agree without a real Windows filesystem.
setCwdProvider(() => cwd)

const out = (typeof print === 'function') ? print : (s) => console.log(s)
const show = (v) => JSON.stringify(v)

let checks = 0
let failures = 0
const failuresByFn = new Map()

function compare(impl, name, fn, args, expected) {
  checks++
  let actual
  const method = fn === 'basename-with-ext' ? 'basename' : fn
  try { actual = impl[method](...args) } catch (err) { actual = 'THREW: ' + err.message }
  const same = show(actual) === show(expected)
  if (!same) {
    failures++
    failuresByFn.set(fn, (failuresByFn.get(fn) || 0) + 1)
    if (failures <= 40) out('FAIL ' + name + '.' + fn + '(' + args.map(show).join(', ') + ') expected ' + show(expected) + ' got ' + show(actual))
  }
}

for (const c of cases) {
  compare(posix, 'posix', c.fn, c.args, c.posix)
  if (c.win32 !== undefined) compare(win32, 'win32', c.fn, c.args, c.win32)
}

// The default export must behave like posix on a phone, and expose both faces.
checks++
if (pathDefault.sep !== '/' || pathDefault.delimiter !== ':') { failures++; out('FAIL default.sep/delimiter') }
checks++
if (pathDefault.posix !== posix || pathDefault.win32 !== win32) { failures++; out('FAIL default.posix/win32 identity') }
checks++
if (pathDefault.join('/a', 'b') !== posix.join('/a', 'b')) { failures++; out('FAIL default.join') }

out('')
out('cases: ' + cases.length + ', checks: ' + checks + ', failures: ' + failures)
if (failures > 0) {
  for (const [fn, count] of [...failuresByFn.entries()].sort((a, b) => b[1] - a[1])) out('  ' + fn + ': ' + count)
}
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
