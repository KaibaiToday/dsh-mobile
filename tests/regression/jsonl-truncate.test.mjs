import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as native from 'node:fs/promises'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
import { createNodeFsProvider } from '../smoke/fs-provider-node.mjs'

const api = await bundleFixture(new URL('./fixtures/jsonl-truncate-entry.mjs', import.meta.url), {
  'node:fs/promises': 'packages/host/core-fs/src/promises.ts',
}, ['@deepseek-ai/*', 'p-limit', 'koffi'])

function install(t, runtime) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: runtime })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  api.setFileSystemProvider({ ...createNodeFsProvider(), truncate: api.createTjsFsProvider().truncate })
  t.after(() => api.setFileSystemProvider(undefined))
}
function temporary(t) {
  mkdirSync('.probe-tmp', { recursive: true })
  const dir = resolve(mkdtempSync(join('.probe-tmp', 'jsonl-truncate-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function runtime() {
  const state = { active: 0, fault: undefined, truncates: [], flags: [] }
  state.open = async (path, flags, mode) => {
    state.flags.push(flags)
    const handle = await native.open(path, flags, mode)
    state.active++
    let partial = false
    return {
      fileno() { return handle.fd },
      async stat() { return handle.stat() },
      async read(bytes, position) { return (await handle.read(bytes, 0, bytes.length, position)).bytesRead || null },
      async write(bytes) {
        if (flags === 'a' && state.fault === 'partial') {
          if (partial) { state.fault = undefined; throw Object.assign(new Error('partial write fault'), { code: 'EIO' }) }
          partial = true
          return (await handle.write(bytes.subarray(0, 7))).bytesWritten
        }
        return (await handle.write(bytes)).bytesWritten
      },
      async truncate(length) {
        state.truncates.push(length)
        if (state.rollbackFault) { state.rollbackFault = false; throw Object.assign(new Error('rollback denied'), { code: 'EACCES' }) }
        await handle.truncate(length)
      },
      async sync() {
        if (flags === 'a' && state.fault === 'sync') { state.fault = undefined; throw Object.assign(new Error('fsync fault'), { code: 'EIO' }) }
        await handle.sync()
      },
      async close() { try { await handle.close() } finally { state.active-- } },
    }
  }
  return state
}

test('path and handle truncate preserve prefixes, extend with zeros, and default to zero', async t => {
  const dir = temporary(t), state = runtime(); install(t, state)
  for (const handleMode of [false, true]) {
    const path = join(dir, String(handleMode))
    await native.writeFile(path, 'abcdef')
    const handle = handleMode ? await api.promises.open(path, 'r+') : undefined
    const truncate = handle ? length => handle.truncate(length) : length => api.promises.truncate(path, length)
    await truncate(3)
    assert.equal(await native.readFile(path, 'utf8'), 'abc')
    await truncate(6)
    assert.deepEqual([...await native.readFile(path)], [97, 98, 99, 0, 0, 0])
    for (const value of [1.5, -1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(truncate(value), { code: 'ERR_OUT_OF_RANGE', name: 'RangeError' })
    for (const value of [null, '1', {}, 1n]) await assert.rejects(truncate(value), { code: 'ERR_INVALID_ARG_TYPE', name: 'TypeError' })
    await truncate(-1)
    assert.equal((await native.stat(path)).size, 0)
    await native.writeFile(path, 'abc')
    await truncate()
    assert.equal((await native.stat(path)).size, 0)
    if (handle) { await handle.close(); await assert.rejects(handle.truncate(), { code: 'EBADF' }) }
  }
  await assert.rejects(api.promises.truncate(join(dir, 'absent'), 1), { code: 'ENOENT' })
  assert.equal(state.active, 0)
  assert(state.flags.every(flag => flag === 'r+'))
})

test('truncate binds prototype receivers, closes on failure, and preserves primary error codes', async t => {
  let closes = 0
  const failure = Object.assign(new Error('denied'), { code: 'EACCES' })
  const closeFailure = Object.assign(new Error('close failed'), { code: 'EIO' })
  class Handle {
    async truncate() { assert.equal(this, handle); throw failure }
    async close() { assert.equal(this, handle); closes++; throw closeFailure }
    async sync() { assert.equal(this, handle); throw failure }
  }
  const handle = new Handle(); install(t, { open: async () => handle })
  await assert.rejects(api.promises.truncate('/fixture', 0), e => e === failure)
  assert.equal(closes, 1)
  const adapted = await api.promises.open('/fixture', 'r+')
  await assert.rejects(adapted.truncate(), e => e === failure)
  await assert.rejects(adapted.sync(), e => e === failure)
  await assert.rejects(adapted.close(), e => e === closeFailure)
  handle.truncate = async function () { assert.equal(this, handle) }
  await assert.rejects(api.promises.truncate('/fixture', 0), e => e === closeFailure)
})

test('missing native truncate is ENOTSUP and failed open retains permission codes', async t => {
  let closes = 0
  const state = { open: async () => ({ close: async () => { closes++ } }) }
  install(t, state)
  await assert.rejects(api.promises.truncate('/fixture'), { code: 'ENOTSUP' })
  assert.equal(closes, 1)
  const handle = await api.promises.open('/fixture', 'r+')
  await assert.rejects(handle.truncate(), { code: 'ENOTSUP' })
  await handle.close()
  state.open = async () => { throw Object.assign(new Error('permission denied'), { code: 'EACCES' }) }
  await assert.rejects(api.promises.truncate('/fixture'), { code: 'EACCES' })
})

const event = seq => ({ seq, time: seq + 1, type: 'test/recovery', ignorable: true, data: { text: 'event-' + seq } })
async function backend(t, root) {
  const ctx = new Context()
  const fiber = ctx.plugin(api.jsonl, { root, compression: 'none' })
  await fiber.await()
  t.after(() => fiber.dispose())
  return ctx.sessionPersistence
}

test('real npm JSONL repairs a torn tail, appends once, and reopens repeatedly', async t => {
  const dir = temporary(t), state = runtime(); install(t, state)
  const storage = await backend(t, dir)
  const id = 'torn-tail'
  let handle = await storage.create({ id, version: SESSION_FORMAT_VERSION, createdAt: 1, isSeeded: false })
  await handle.append([event(0), event(1)])
  await handle.close()
  const path = (await storage.stat(id)).location.path
  const prefix = await native.readFile(path)
  await native.writeFile(path + '.original', prefix)
  await native.appendFile(path, '{"seq":2,"data":"半行')
  const torn = await native.readFile(path)
  await native.writeFile(path + '.torn-original', torn)
  handle = await storage.open(id, 'write')
  assert.deepEqual((await handle.read()).events.map(e => e.seq), [0, 1])
  await handle.append([event(2)])
  await handle.close()
  assert((await native.readFile(path)).subarray(0, prefix.length).equals(prefix))
  assert(state.truncates.includes(prefix.length))
  for (let round = 0; round < 2; round++) {
    handle = await storage.open(id, 'write')
    assert.deepEqual((await handle.read()).events.map(e => e.seq), [0, 1, 2])
    await handle.close()
  }
  assert.equal(state.active, 0)
  assert((await native.readFile(path + '.original')).equals(prefix))
  assert((await native.readFile(path + '.torn-original')).equals(torn))
})

test('real npm JSONL exposes rollback failure, preserves torn evidence, and repairs on reopen', async t => {
  const dir = temporary(t), state = runtime(); install(t, state)
  const storage = await backend(t, dir)
  const id = 'rollback-denied'
  let handle = await storage.create({ id, version: SESSION_FORMAT_VERSION, createdAt: 1, isSeeded: false })
  await handle.append([event(0)])
  const path = (await storage.stat(id)).location.path
  const prefix = await native.readFile(path)
  state.fault = 'partial'
  state.rollbackFault = true
  await assert.rejects(handle.append([event(1)]), error => {
    assert(error instanceof AggregateError)
    assert.deepEqual(error.errors.map(e => e.code), ['EIO', 'EACCES'])
    return true
  })
  const torn = await native.readFile(path)
  assert(torn.length > prefix.length)
  assert(torn.subarray(0, prefix.length).equals(prefix))
  await native.writeFile(path + '.failed-rollback', torn)
  await handle.close()
  assert.equal(state.active, 0)
  handle = await storage.open(id, 'write')
  assert.deepEqual((await handle.read()).events.map(e => e.seq), [0])
  await handle.append([event(1), event(2)])
  await handle.close()
  handle = await storage.open(id, 'write')
  assert.deepEqual((await handle.read()).events.map(e => e.seq), [0, 1, 2])
  await handle.close()
  assert.equal(state.active, 0)
  assert((await native.readFile(path + '.failed-rollback')).equals(torn))
})

for (const fault of ['partial', 'sync']) test('real npm JSONL rolls back ' + fault + ' failure and retries contiguous seq', async t => {
  const dir = temporary(t), state = runtime(); install(t, state)
  const storage = await backend(t, dir)
  const id = 'rollback-' + fault
  let handle = await storage.create({ id, version: SESSION_FORMAT_VERSION, createdAt: 1, isSeeded: false })
  await handle.append([event(0)])
  const path = (await storage.stat(id)).location.path
  const prefix = await native.readFile(path)
  await native.writeFile(path + '.original', prefix)
  state.fault = fault
  await assert.rejects(handle.append([event(1)]), { code: 'EIO' })
  assert((await native.readFile(path)).equals(prefix))
  assert(state.truncates.includes(prefix.length))
  await handle.close()
  handle = await storage.open(id, 'write')
  await handle.append([event(1), event(2)])
  assert.deepEqual((await handle.read()).events.map(e => e.seq), [0, 1, 2])
  await handle.close()
  handle = await storage.open(id, 'write')
  assert.deepEqual((await handle.read()).events.map(e => e.seq), [0, 1, 2])
  await handle.close()
  assert.equal(state.active, 0)
  assert((await native.readFile(path + '.original')).equals(prefix))
})
