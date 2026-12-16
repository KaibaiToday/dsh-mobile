import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as native from 'node:fs/promises'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
import { createNodeFsProvider } from '../smoke/fs-provider-node.mjs'

const api = await bundleFixture(new URL('./fixtures/attachment-host-entry.mjs', import.meta.url), {
  'node:fs/promises': 'packages/host/core-fs/src/promises.ts',
  '@dshm/bridge': 'packages/bridge/src/index.ts',
}, ['@deepseek-ai/*'])
function fixture(t) {
  mkdirSync('.probe-tmp', { recursive: true })
  const directory = resolve(mkdtempSync(join('.probe-tmp', 'attachment-host-')))
  const state = { active: 0, writes: [], fail: false, links: 0 }
  const previousBridge = Object.getOwnPropertyDescriptor(globalThis, '__dshmNative')
  Object.defineProperty(globalThis, '__dshmNative', { configurable: true, value: {} })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: {
    async open(path, flags, mode) {
      const handle = await native.open(path, flags, mode)
      state.active++
      const receiver = {
        async write(bytes, position) {
          assert.equal(this, receiver)
          if (state.fail) throw Object.assign(new Error('injected write fault'), { code: 'EIO' })
          state.writes.push({ bytes: [...bytes], position })
          return (await handle.write(bytes.subarray(0, 3), 0, Math.min(3, bytes.length), position)).bytesWritten
        },
        async read(bytes, position) { return (await handle.read(bytes, 0, Math.min(3, bytes.length), position)).bytesRead || null },
        async sync() { await handle.sync() },
        async close() { try { await handle.close() } finally { state.active-- } },
      }
      return receiver
    },
  } })
  const nodeProvider = createNodeFsProvider()
  api.setFileSystemProvider({ ...nodeProvider, async link(source, target) { state.links++; await nodeProvider.link(source, target) } })
  t.after(() => {
    api.setFileSystemProvider(undefined)
    if (previousBridge) Object.defineProperty(globalThis, '__dshmNative', previousBridge)
    else Reflect.deleteProperty(globalThis, '__dshmNative')
    if (previous) Object.defineProperty(globalThis, 'tjs', previous)
    else Reflect.deleteProperty(globalThis, 'tjs')
    rmSync(directory, { recursive: true, force: true })
  })
  return { directory, state }
}

test('native attachment publication consumes staging and preserves no-replace duplicates', async t => {
  const { directory, state } = fixture(t)
  const root = join(directory, 'native-store'), bytes = Buffer.from('native publication')
  const digest = createHash('sha256').update(bytes).digest('hex')
  const target = value => join(root, value, 'file.bin')
  let calls = 0
  const capability = { async publishNewFile(source, destination) {
    assert.equal(this, capability)
    calls++
    // link+unlink is only this test's no-replace/consume model, not a claim
    // to emulate renameat2 atomic move or Android SELinux acceptance.
    await native.link(source, destination)
    await native.unlink(source)
  } }
  globalThis.__dshmNative.filePublication = capability
  await api.publish(root, api.oneChunk(bytes), target)
  await api.publish(root, api.oneChunk(bytes), target)
  assert.equal(calls, 2)
  assert.equal(state.links, 0, 'bridge capability must bypass global fs.link')
  assert((await native.readFile(target(digest))).equals(bytes))
  assert(!(await native.readdir(root)).some(name => name.startsWith('.pending-')))
  assert.equal(state.active, 0)
  await api.publish(root, api.oneChunk(new Uint8Array()), value => join(root, value, 'empty'))
  assert.equal((await native.stat(join(root, createHash('sha256').digest('hex'), 'empty'))).size, 0)
})

test('native publication failures never fall back and retain primary cause with staging cleanup', async t => {
  const { directory, state } = fixture(t)
  const root = join(directory, 'failed-native'), bytes = Buffer.from('deny')
  const denied = Object.assign(new Error('native publication denied'), { code: 'EACCES' })
  globalThis.__dshmNative.filePublication = { async publishNewFile() { throw denied } }
  await assert.rejects(api.publish(root, api.oneChunk(bytes), digest => join(root, digest, 'file')), error => error.code === 'ATTACHMENT_WRITE_FAILED' && error.cause === denied)
  assert.equal(state.links, 0)
  assert(!(await native.readdir(root)).some(name => name.startsWith('.pending-')))
  globalThis.__dshmNative.filePublication = { publishNewFile: null }
  await assert.rejects(api.publish(root, api.oneChunk(bytes), digest => join(root, digest, 'file')), error => error.code === 'ATTACHMENT_WRITE_FAILED' && error.cause?.code === 'ENOTSUP')
  assert.equal(state.links, 0)
  assert.equal(state.active, 0)
})

test('native EEXIST validates existing content and never replaces a corrupt target', async t => {
  const { directory, state } = fixture(t)
  const root = join(directory, 'native-existing'), bytes = Buffer.from('expected')
  const digest = createHash('sha256').update(bytes).digest('hex'), destination = join(root, digest, 'file')
  await native.mkdir(join(root, digest), { recursive: true })
  await native.writeFile(destination, 'corrupt')
  globalThis.__dshmNative.filePublication = { async publishNewFile() { throw Object.assign(new Error('exists'), { code: 'EEXIST' }) } }
  await assert.rejects(api.publish(root, api.oneChunk(bytes), () => destination), { code: 'ATTACHMENT_CORRUPT' })
  assert.equal(await native.readFile(destination, 'utf8'), 'corrupt')
  assert.equal(state.links, 0)
  assert(!(await native.readdir(root)).some(name => name.startsWith('.pending-')))
})

test('FileHandle.write preserves buffer identity, partial count, positions, and string encoding', async t => {
  const { directory, state } = fixture(t)
  const path = join(directory, 'writes')
  const handle = await api.open(path, 'w+')
  const input = Uint8Array.from([9, 65, 66, 67, 68, 9])
  const result = await handle.write(input, 1, 4, 2)
  assert.equal(result.buffer, input)
  assert.equal(result.bytesWritten, 3)
  assert.equal(state.writes.length, 1)
  assert.deepEqual([...await native.readFile(path)], [0, 0, 65, 66, 67])
  const text = '64656667'
  assert.deepEqual(await handle.write(text, 0, 'hex'), { bytesWritten: 3, buffer: text })
  assert.equal(await native.readFile(path, 'utf8'), 'defBC')
  await handle.write('XY')
  assert.equal(await native.readFile(path, 'utf8'), 'XYfBC')
  const calls = state.writes.length
  assert.deepEqual(await handle.write(input, 0, 0), { bytesWritten: 0, buffer: input })
  assert.equal(state.writes.length, calls)
  await assert.rejects(handle.write(input, 5, 2), { code: 'ERR_OUT_OF_RANGE' })
  state.fail = true
  await assert.rejects(handle.write(input), { code: 'EIO' })
  await handle.close()
  await assert.rejects(handle.write(input), { code: 'EBADF' })
  assert.equal(state.active, 0)
})

test('attachment publication and verified reads use host aliases with native partial writes', async t => {
  const { directory, state } = fixture(t)
  const root = join(directory, 'store')
  const bytes = Buffer.from('attachment 中文 content across chunks')
  const digest = createHash('sha256').update(bytes).digest('hex')
  const target = value => join(root, value, 'sample.bin')
  const chunks = async function* () { yield bytes.subarray(0, 5); yield bytes.subarray(5, 17); yield bytes.subarray(17) }
  const result = await api.publish(root, chunks(), target)
  assert.equal(result.bytes, bytes.length)
  assert.equal(result.attachmentId, 'sha256:' + digest)
  assert((await native.readFile(target(digest))).equals(bytes))
  const restored = []
  for await (const chunk of api.verifiedChunks(target(digest), digest, bytes.length)) restored.push(chunk)
  assert(Buffer.concat(restored).equals(bytes))
  assert(state.writes.length > 3, 'consumer must retry partial native writes')
  assert.equal(state.writes[0].position, 0)
  assert.equal(state.writes[1].position, 3)
  assert.equal(state.active, 0)
  assert(!(await native.readdir(root)).some(name => name.startsWith('.pending-')))
  await api.publish(root, chunks(), target)
  assert((await native.readFile(target(digest))).equals(bytes))
  assert.equal(state.links, 2, 'image-only/absent publication capability retains Node link behavior')
  state.fail = true
  await assert.rejects(api.publish(root, chunks(), target), { code: 'ATTACHMENT_WRITE_FAILED' })
  assert.equal(state.active, 0)
  assert(!(await native.readdir(root)).some(name => name.startsWith('.pending-')))
  assert((await native.readFile(target(digest))).equals(bytes))
})
