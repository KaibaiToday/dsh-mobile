import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const { createTjsFsProvider } = await bundleFixture(new URL('../../packages/providers/fs-mobile/src/tjs-fs.ts', import.meta.url))

test('directory browsing preserves SharedStorage symlink and lstat does not follow it', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  const info = symbolic => ({ size: 0, mode: 0o777, dev: 1, ino: 2, mtim: new Date(0), atim: new Date(0), ctim: new Date(0), birthtim: new Date(0), isDirectory: !symbolic, isFile: false, isSymbolicLink: symbolic })
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: {
    async readDir() { return { async *[Symbol.asyncIterator]() { yield { name: 'SharedStorage', isDirectory: false, isSymbolicLink: true } }, async close() {} } },
    stat: async () => info(false), lstat: async () => info(true),
  } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  const fs = createTjsFsProvider()
  const [entry] = await fs.readdir('/home')
  assert.equal(entry.isSymbolicLink(), true)
  assert.equal(entry.isFile(), false)
  assert.equal((await fs.stat('/home/SharedStorage')).isDirectory(), true)
  assert.equal((await fs.lstat('/home/SharedStorage')).isSymbolicLink(), true)
})
