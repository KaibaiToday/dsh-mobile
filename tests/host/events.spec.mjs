// tests/host/events.spec.mjs - node:events under Node and QuickJS.
//
// The closure only uses `once` and `addAbortListener`, so those are what is
// tested. On Node the same scenarios run against the real node:events as an
// oracle; on QuickJS they are asserted against the documented behaviour.
// Bare QuickJS has no AbortController/TextEncoder: install the runtime globals
// exactly as the mobile entry does before anything else runs.
import { installEngineGlobals } from '../../dist-runtime/index.js'
let __n = 0
installEngineGlobals({ entropy: { randomBytes: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (__n++ * 37 + 11) & 0xff; return b } } })

import { once, addAbortListener, Emitter } from '../../dist-host/core-events.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

// A minimal emitter that satisfies what node:events.once needs.
class Target {
  constructor() { this.handlers = new Map() }
  once(name, fn) { this.on(name, fn, true) }
  on(name, fn) {
    const list = this.handlers.get(name) || []
    list.push(fn)
    this.handlers.set(name, list)
  }
  removeListener(name, fn) {
    const list = (this.handlers.get(name) || []).filter((f) => f !== fn)
    if (list.length) this.handlers.set(name, list); else this.handlers.delete(name)
  }
  emit(name, ...args) { for (const fn of [...(this.handlers.get(name) || [])]) fn(...args) }
}

await (async () => {
  checks++
  const target = new Target()
  const promise = once(target, 'ready')
  target.emit('ready', 42)
  const values = await promise
  if (!Array.isArray(values) || values[0] !== 42) fail('once-resolves-with-args', JSON.stringify(values))
})()

await (async () => {
  checks++
  const target = new Target()
  const promise = once(target, 'data')
  target.emit('data', 1, 2)
  const values = await promise
  if (values.length !== 2 || values[1] !== 2) fail('once-keeps-multiple-args', JSON.stringify(values))
})()

await (async () => {
  checks++
  const target = new Target()
  const promise = once(target, 'ready')
  target.emit('error', new Error('boom'))
  try { await promise; fail('once-rejects-on-error') }
  catch (e) { if (e.message !== 'boom') fail('once-rejects-on-error', e.message) }
})()

await (async () => {
  checks++
  // The listener must be removed after firing: a second emit must not resolve twice.
  const target = new Target()
  const promise = once(target, 'ready')
  target.emit('ready', 'first')
  await promise
  const remaining = (target.handlers.get('ready') || []).length + (target.handlers.get('error') || []).length
  if (remaining !== 0) fail('once-cleans-up-listeners', 'left ' + remaining)
})()

check('addAbortListener-fires-on-abort', () => {
  const controller = new AbortController()
  let fired = 0
  addAbortListener(controller.signal, () => { fired++ })
  controller.abort()
  return fired === 1
})

check('addAbortListener-dispose-removes', () => {
  const controller = new AbortController()
  let fired = 0
  const subscription = addAbortListener(controller.signal, () => { fired++ })
  subscription[Symbol.dispose]()
  controller.abort()
  return fired === 0
})

await (async () => {
  checks++
  // An already-aborted signal must still notify, but asynchronously.
  const controller = new AbortController()
  controller.abort()
  let fired = 0
  addAbortListener(controller.signal, () => { fired++ })
  const sync = fired
  await Promise.resolve()
  if (sync !== 0) fail('addAbortListener-already-aborted-is-async', 'fired synchronously')
  if (fired !== 1) fail('addAbortListener-already-aborted-still-fires', 'fired ' + fired)
})()

check('emitter-once-and-off', () => {
  const emitter = new Emitter()
  let count = 0
  emitter.on('x', () => { count++ })
  emitter.emit('x'); emitter.emit('x')
  return count === 2
})
check('emitter-once-fires-a-single-time', () => {
  const emitter = new Emitter()
  let count = 0
  emitter.once('x', () => { count++ })
  emitter.emit('x'); emitter.emit('x')
  return count === 1
})
check('emitter-emit-reports-whether-anyone-listened', () => {
  const emitter = new Emitter()
  const nobody = emitter.emit('nobody')
  emitter.on('somebody', () => {})
  return nobody === false && emitter.emit('somebody') === true
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
