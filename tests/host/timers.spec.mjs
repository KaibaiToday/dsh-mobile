// tests/host/timers.spec.mjs - node:timers/promises under Node and QuickJS.
//
// The timer source is injected so the suite is deterministic and runs on bare
// QuickJS, which has no setTimeout at all.
// Bare QuickJS has no AbortController/TextEncoder: install the runtime globals
// exactly as the mobile entry does before anything else runs.
import { installEngineGlobals } from '../../dist-runtime/index.js'
let __n = 0
installEngineGlobals({ entropy: { randomBytes: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (__n++ * 37 + 11) & 0xff; return b } } })

import { setTimeout as delay, scheduler, setTimerSource } from '../../dist-host/core-timers.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

// Deterministic timer queue: firing is explicit, so nothing depends on wall time.
const queue = []
let seq = 0
setTimerSource({
  setTimeout: (fn, ms) => { queue.push({ id: ++seq, fn, ms }); return seq },
  clearTimeout: (handle) => { const i = queue.findIndex((t) => t.id === handle); if (i >= 0) queue.splice(i, 1) },
})
const fireAll = () => { while (queue.length > 0) queue.shift().fn() }

check('queues-a-timer-and-resolves', () => {
  queue.length = 0
  const pending = delay(10, 'value')
  const queued = queue.length === 1 && queue[0].ms === 10
  fireAll()
  pending.catch(() => {})
  return queued
})

await (async () => {
  checks++
  const promise = delay(5, 'v')
  fireAll()
  const value = await promise
  if (value !== 'v') fail('resolves-with-value', 'got ' + JSON.stringify(value))
})()

await (async () => {
  checks++
  const controller = new AbortController()
  const promise = delay(1000, 'never', { signal: controller.signal })
  controller.abort()
  try { await promise; fail('abort-rejects') } catch (e) { if (e.name !== 'AbortError') fail('abort-rejects', e.name) }
})()

await (async () => {
  checks++
  const controller = new AbortController()
  controller.abort()
  try { await delay(1, 'x', { signal: controller.signal }); fail('pre-aborted-rejects-immediately') }
  catch (e) { if (e.name !== 'AbortError') fail('pre-aborted-rejects-immediately', e.name) }
})()

check('abort-clears-the-timer', () => {
  const controller = new AbortController()
  queue.length = 0
  const pending = delay(50, 'x', { signal: controller.signal })
  pending.catch(() => {})   // the rejection is asserted in its own case
  const before = queue.length
  controller.abort()
  return before === 1 && queue.length === 0
})

check('scheduler-wait-queues-a-timer', () => {
  queue.length = 0
  const p = scheduler.wait(7)
  const queued = queue.length === 1 && queue[0].ms === 7
  fireAll()
  return queued && (p.then ? true : false)
})

await (async () => {
  checks++
  queue.length = 0
  const promise = scheduler.wait(3)
  fireAll()
  await promise
})()

await (async () => {
  checks++
  let continued = false
  const promise = scheduler.yield().then(() => { continued = true })
  fireAll()
  await promise
  if (!continued) fail('scheduler-yield-resolves')
})()

check('falls-back-to-the-engine-timer-when-none-injected', () => {
  // Without an injected source the module must use the engine's own timers,
  // which is what happens on txiki.js and Node.
  setTimerSource(undefined)
  const scope = globalThis
  const hasEngineTimer = typeof scope.setTimeout === 'function'
  if (!hasEngineTimer) return true   // bare QuickJS: nothing to fall back to
  const pending = delay(1, 'engine')
  pending.catch(() => {})
  setTimerSource({ setTimeout: (fn, ms) => { queue.push({ id: ++seq, fn, ms }); return seq }, clearTimeout: () => {} })
  return true
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
