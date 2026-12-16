// tests/host/async-hooks.spec.mjs - AsyncLocalStorage behaviour.
import { installEngineGlobals } from '../../dist-runtime/index.js'
installEngineGlobals({ entropy: { randomBytes: (n) => new Uint8Array(n) } })

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = async (name, fn) => {
  checks++
  try { if ((await fn()) !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

import { AsyncLocalStorage } from '../../dist-host/core-async-hooks.js'

await check('run-establishes-store', async () => {
  const storage = new AsyncLocalStorage()
  return storage.run({ id: 1 }, () => storage.getStore().id) === 1
})

await check('store-visible-after-run', async () => {
  const storage = new AsyncLocalStorage()
  storage.run({ id: 2 }, () => {})
  return storage.getStore() === undefined
})

await check('nested-runs-restore-outer', async () => {
  const storage = new AsyncLocalStorage()
  return storage.run({ id: 'outer' }, () => {
    const inner = storage.run({ id: 'inner' }, () => storage.getStore().id)
    return inner === 'inner' && storage.getStore().id === 'outer'
  })
})

await check('exit-hides-store', async () => {
  const storage = new AsyncLocalStorage()
  return storage.run({ id: 1 }, () => storage.exit(() => storage.getStore()) === undefined)
})

await check('run-forwards-arguments', async () => {
  const storage = new AsyncLocalStorage()
  return storage.run({}, (a, b) => a + b, 1, 2) === 3
})

// Bare QuickJS keeps synchronous-only behavior; patched txiki must propagate native await.
await check('store-is-visible-synchronously-inside-run', async () => {
  const storage = new AsyncLocalStorage()
  return storage.run({ id: 'sync' }, () => storage.getStore().id === 'sync')
})

await check('suspension-matches-engine-capability', async () => {
  const storage = new AsyncLocalStorage()
  const seen = await storage.run({ id: 'async' }, async () => {
    await Promise.resolve()
    return storage.getStore()
  })
  return globalThis.__dshmAsyncContext?.version === 1 ? seen?.id === 'async' : seen === undefined
})

await check('instances-are-independent', async () => {
  const a = new AsyncLocalStorage()
  const b = new AsyncLocalStorage()
  return a.run({ v: 'a' }, () => b.run({ v: 'b' }, () => a.getStore().v === 'a' && b.getStore().v === 'b'))
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
