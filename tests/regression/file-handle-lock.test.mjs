import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const api = await bundleFixture(new URL('../../packages/host/core-fs/src/index.ts', import.meta.url), {}, ['@dshm/shared-capabilities'])
const promisesEntry = await bundleFixture(new URL('../../packages/host/core-fs/src/promises.ts', import.meta.url), {}, ['@dshm/shared-capabilities'])

test('FileHandle preserves native fd, stat identity and lock receiver until close', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  const native = { fileno() { return 42 }, async stat() { return { dev: 7, ino: 99, size: 0, mode: 0o100600 } },
    async read(buffer, position) { assert.equal(position, 2); buffer.set([65, 66]); return 2 },
    tryLockExclusive() { assert.equal(this, native) }, async close() {} }
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { open: async () => native } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  const handle = await api.open('/virtual/lock', 'w')
  assert.equal(handle.fd, 42)
  assert.equal((await handle.stat({ bigint: true })).ino, 99n)
  assert.equal((await handle.stat({ bigint: true })).dev, 7n)
  const buffer = new Uint8Array(4)
  const read = await handle.read(buffer, 1, 2, 2)
  assert.equal(read.bytesRead, 2)
  assert.equal(read.buffer, buffer)
  assert.deepEqual([...buffer], [0, 65, 66, 0])
  await api.tryLockExclusive(handle.fd)
  await handle.close()
  await assert.rejects(api.tryLockExclusive(42), { code: 'EBADF' })
})

test('separate promises and fs artifacts share descriptor lock ownership', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  let locks = 0
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { open: async () => ({ fileno: () => 84, tryLockExclusive() { locks++ }, close: async () => {} }) } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  const handle = await promisesEntry.open('/virtual/cross-entry', 'r')
  await api.tryLockExclusive(handle.fd)
  assert.equal(locks, 1)
  await handle.close()
  await assert.rejects(api.tryLockExclusive(84), { code: 'EBADF' })
})

test('reclosing an old handle cannot unregister a recycled descriptor owner', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  let closes = 0, locks = 0
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { open: async () => ({
    fileno: () => 85, tryLockExclusive() { locks++ }, close: async () => { closes++ },
  }) } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  const first = await api.open('/old', 'w')
  await first.close()
  const second = await api.open('/new', 'w')
  await first.close()
  await api.tryLockExclusive(second.fd)
  assert.equal(locks, 1)
  assert.equal(closes, 1)
  await second.close()
  assert.equal(closes, 2)
})

test('missing engine lock capability fails explicitly instead of pretending success', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { open: async () => ({ fileno: () => 43, close: async () => {} }) } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  const handle = await api.open('/virtual/lock', 'w')
  await assert.rejects(api.tryLockExclusive(handle.fd), { code: 'ENOTSUP' })
  await handle.close()
})
