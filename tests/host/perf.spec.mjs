// tests/host/perf.spec.mjs - node:perf_hooks clock and marks.
import { installEngineGlobals } from '../../dist-runtime/index.js'
installEngineGlobals({ entropy: { randomBytes: (n) => new Uint8Array(n) } })

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

const { performance, setMonotonicClock } = await import('../../dist-host/core-perf.js')

check('now-returns-a-number', () => typeof performance.now() === 'number')

check('now-is-monotonic-with-injected-clock', () => {
  let ticks = 0
  setMonotonicClock(() => (ticks += 5))
  const first = performance.now()
  const second = performance.now()
  return second === first + 5
})

check('mark-and-measure', () => {
  let ticks = 0
  setMonotonicClock(() => (ticks += 10))
  performance.mark('start')
  const entry = performance.measure('elapsed', 'start')
  return entry.entryType === 'measure' && entry.duration === 10
})

check('get-entries-filters-by-type', () => {
  const marks = performance.getEntries('mark')
  const measures = performance.getEntries('measure')
  return marks.length >= 1 && measures.length >= 1
})

check('time-origin-is-a-number', () => typeof performance.timeOrigin === 'number')

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
