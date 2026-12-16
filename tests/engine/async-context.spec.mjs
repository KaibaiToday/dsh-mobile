// Node is the oracle; txiki loads the host implementation against native job contexts.
const { AsyncLocalStorage } = typeof tjs === 'undefined'
  ? await import('node:async_hooks') : await import('../../dist-host/core-async-hooks.js')
const then = Promise.prototype.then
const a = new AsyncLocalStorage()
const b = new AsyncLocalStorage()
let checks = 0
function equal(actual, expected, label) { checks++; if (actual !== expected) throw new Error(label + ': ' + actual + ' !== ' + expected) }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
let release
const shared = new Promise(resolve => { release = resolve })
const tasks = ['agent-a', 'agent-b'].map((id, index) => a.run(id, async () => {
  equal(a.getStore(), id, 'entry')
  await Promise.resolve()
  equal(a.getStore(), id, 'fulfilled await')
  await shared
  equal(a.getStore(), id, 'shared pending await')
  await wait(index ? 1 : 5)
  equal(a.getStore(), id, 'timer await')
  await new Promise(resolve => setTimeout(() => { equal(a.getStore(), id, 'timer callback'); resolve() }, 1))
  await b.run('second', async () => {
    await wait(1)
    equal(a.getStore(), id, 'independent instance')
    equal(b.getStore(), 'second', 'second instance')
    await a.run('nested', async () => { await 0; equal(a.getStore(), 'nested', 'nested') })
    equal(a.getStore(), id, 'nested restoration')
  })
  await a.exit(async () => { await 0; equal(a.getStore(), undefined, 'exit') })
  equal(a.getStore(), id, 'exit restoration')
  try { await Promise.reject(new Error('expected')) } catch { equal(a.getStore(), id, 'rejection') }
  await Promise.resolve({ then(resolve) { equal(a.getStore(), id, 'thenable'); resolve() } })
  await new Promise(resolve => queueMicrotask(() => { equal(a.getStore(), id, 'microtask'); resolve() }))
  const controller = new AbortController()
  const cancelled = new Promise(resolve => {
    controller.signal.addEventListener('abort', () => { equal(a.getStore(), id, 'abort'); resolve() }, { once: true })
    setTimeout(() => controller.abort(), 1)
  })
  await cancelled
  equal(a.getStore(), id, 'after cancellation')
}))
equal(a.getStore(), undefined, 'outside run returns immediately')
if (typeof tjs !== 'undefined') tjs.engine.gc.run()
a.run('resolver', () => release())
await Promise.all(tasks)
equal(a.getStore(), undefined, 'outside completed')
let detached
const disabled = a.run('disposed', async () => { await new Promise(resolve => { detached = resolve }); equal(a.getStore(), 'disposed', 'Node 24 captured context after disable') })
a.disable()
equal(a.getStore(), undefined, 'disabled outside scope')
detached()
await disabled
a.run('reused', () => equal(a.getStore(), 'reused', 'reuse after disable'))
equal(Promise.prototype.then, then, 'then remains intrinsic')
a.run('outer', () => {
  b.run('other', () => {
    for (let index = 0; index < 10000; index++) a.enterWith(index)
    equal(a.getStore(), 9999, 'repeated enterWith replaces store')
    equal(b.getStore(), 'other', 'enterWith preserves other instance')
    a.run('inner', () => { a.enterWith('changed'); equal(a.getStore(), 'changed', 'nested enterWith') })
    equal(a.getStore(), 9999, 'run restores before enterWith')
    if (typeof tjs !== 'undefined') {
      let count = 0
      for (let frame = globalThis.__dshmAsyncContext.get(); frame; frame = frame.parent) if (++count > 3) throw new Error('enterWith retained old scopes')
    }
  })
  equal(a.getStore(), 9999, 'other instance run preserves enterWith change')
})
a.run('same', () => {
  a.run('same', () => a.enterWith('same-changed'))
  equal(a.getStore(), 'same-changed', 'same-store run fast path matches Node')
})
a.exit(() => { a.exit(() => a.enterWith('exit-changed')); equal(a.getStore(), 'exit-changed', 'empty exit fast path matches Node') })
// Context stores may form a cycle through pending reactions; force a cycle collection.
for (let i = 0; i < 50; i++) {
  const store = {}
  a.run(store, () => { store.pending = new Promise(() => {}); store.pending.then(() => store) })
}
if (typeof tjs !== 'undefined') tjs.engine.gc.run()
console.log('async context checks: ' + checks + ', failures: 0')
console.log('RESULT PASS')
