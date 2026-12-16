import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as nativeFs from 'node:fs/promises'
import { rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
import { createNodeFsProvider } from '../smoke/fs-provider-node.mjs'
import { createTempDir } from '../../scripts/workspace-paths.mjs'
const api = await bundleFixture(new URL('./fixtures/fs-local-entry.mjs', import.meta.url), {
  'node:fs': 'packages/host/core-fs/src/index.ts',
  'node:fs/promises': 'packages/host/core-fs/src/promises.ts',
}, ['@deepseek-ai/dsh-fs', 'koffi'])

test('upstream atomic write and bounded reads work through mobile host fs', async t => {
  const directory = createTempDir('fs-local-')
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: {
    async open(path, flags, mode) {
      const handle = await nativeFs.open(path, flags, mode)
      return {
        async chmod(mode) { await handle.chmod(mode) },
        async write(bytes) { return (await handle.write(bytes.subarray(0, 3))).bytesWritten },
        async read(bytes, position) { return (await handle.read(bytes, 0, Math.min(bytes.length, 3), position)).bytesRead || null },
        async close() { await handle.close() }, async sync() { await handle.sync() },
      }
    },
  } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  api.setFileSystemProvider(createNodeFsProvider())
  t.after(() => api.setFileSystemProvider(undefined))
  const path = join(directory, '中文.txt')
  await api.writeFileAtomic(path, 'hello 中文', undefined, undefined, { platform: 'linux' })
  assert.equal(await nativeFs.readFile(path, 'utf8'), 'hello 中文')
  assert.deepEqual(readdirSync(directory), ['中文.txt'])
  const target = { targetKey: path, displayPath: path }
  assert.deepEqual([...await api.readByteWindow(target, { offset: 1, length: 3 })], [101, 108, 108])
  await api.writeFileAtomic(path, 'replaced', undefined, undefined, { platform: 'linux' })
  assert.equal(await nativeFs.readFile(path, 'utf8'), 'replaced')
})
