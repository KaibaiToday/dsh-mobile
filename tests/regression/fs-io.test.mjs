import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const fs = await bundleFixture(new URL('../../packages/host/core-fs/src/index.ts', import.meta.url))
const promises = await bundleFixture(new URL('../../packages/host/core-fs/src/promises.ts', import.meta.url))
const { createTjsFsProvider } = await bundleFixture(new URL('../../packages/providers/fs-mobile/src/tjs-fs.ts', import.meta.url))

function globals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key))
  }
}
function runtime(bytes) {
  const state = { closes: 0, written: [], reads: [], flags: [] }
  state.open = async (_path, flags) => {
    state.flags.push(flags)
    let cursor = 0
    return {
      async read(buffer, position) {
        const offset = position ?? cursor
        const size = Math.min(buffer.length, 2, bytes.length - offset)
        state.reads.push([buffer.length, position])
        if (size <= 0) return null
        buffer.set(bytes.subarray(offset, offset + size))
        cursor = offset + size
        return size
      },
      async write(buffer) { const size = Math.min(2, buffer.length); state.written.push(...buffer.subarray(0, size)); return size },
      async close() { state.closes++ },
    }
  }
  return state
}

test('promises exports open and handles complete partial I/O with encoding', async t => {
  const native = runtime(new TextEncoder().encode('中文abc'))
  globals(t, { tjs: native })
  assert.equal(promises.open, promises.default.open)
  assert.equal(fs.open, fs.promises.open)
  const handle = await promises.open('/file', 'r+')
  assert.equal(await handle.readFile('utf8'), '中文abc')
  assert.equal(await handle.readFile('utf8'), '')
  await handle.writeFile('41424344', 'hex')
  assert.deepEqual(native.written, [65, 66, 67, 68])
  await handle.close()
  assert.equal(native.closes, 1)
})

test('closed handles reject empty I/O and close only once, matching Node', async t => {
  const native = runtime(new Uint8Array())
  const original = native.open
  native.open = async (...args) => ({ ...await original(...args), fileno: () => 51, stat: async () => ({ size: 0 }), sync: async () => {} })
  globals(t, { tjs: native })
  const handle = await promises.open('/file', 'r+')
  await Promise.all([handle.close(), handle.close()])
  await handle.close()
  assert.equal(native.closes, 1)
  assert.equal(handle.fd, -1)
  for (const operation of [() => handle.writeFile(''), () => handle.readFile(), () => handle.stat(), () => handle.sync(), () => handle.read(new Uint8Array()), () => handle.truncate()]) {
    await assert.rejects(operation(), { code: 'EBADF' })
  }
})

test('close failure is reported once and later close stays idempotent like Node', async t => {
  let closes = 0
  globals(t, { tjs: { open: async () => ({ close: async () => { closes++; throw Object.assign(new Error('bad fd'), { code: 'EBADF' }) } }) } })
  const handle = await promises.open('/file')
  await assert.rejects(handle.close(), { code: 'EBADF' })
  await handle.close()
  assert.equal(closes, 1)
})

test('close waits for an entire partial write and prevents new descriptor operations', async t => {
  let resume
  const gate = new Promise(resolve => { resume = resolve })
  const order = []
  globals(t, { tjs: { open: async () => ({
    async write(bytes) { order.push('write:' + bytes.length); if (bytes.length === 3) await gate; return 1 },
    async close() { order.push('close') },
  }) } })
  const handle = await promises.open('/file', 'a')
  const write = handle.writeFile('abc')
  const close = handle.close()
  await assert.rejects(handle.writeFile('new'), { code: 'EBADF' })
  assert.deepEqual(order, ['write:3'])
  resume()
  await Promise.all([write, close])
  assert.deepEqual(order, ['write:3', 'write:2', 'write:1', 'close'])
})

test('synchronous write reentry into close waits for the already registered operation', async t => {
  let handle, closing, resume
  const gate = new Promise(resolve => { resume = resolve })
  const order = []
  globals(t, { tjs: { open: async () => ({
    write() { order.push('write-enter'); closing = handle.close(); return gate },
    async close() { order.push('native-close') },
  }) } })
  handle = await promises.open('/file', 'a')
  const write = handle.writeFile('x')
  assert.deepEqual(order, ['write-enter']) // Preserve synchronous native startup.
  assert(closing instanceof Promise)
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(order, ['write-enter'])
  resume(1)
  await Promise.all([write, closing])
  assert.deepEqual(order, ['write-enter', 'native-close'])
})

test('handle I/O cancellation uses Node AbortError and stops between native requests', async t => {
  let reads = 0, writes = 0
  let controller = new AbortController()
  globals(t, { tjs: { open: async () => ({
    async read(bytes) { reads++; bytes[0] = 65; controller.abort('read-stop'); return 1 },
    async write() { writes++; controller.abort('write-stop'); return 1 },
    async close() {},
  }) } })
  const handle = await promises.open('/file', 'r+')
  controller.abort('pre-abort')
  for (const operation of [() => handle.readFile({ signal: controller.signal }), () => handle.writeFile('abc', { signal: controller.signal })]) {
    await assert.rejects(operation(), { name: 'AbortError', code: 'ABORT_ERR', cause: 'pre-abort' })
  }
  assert.equal(reads + writes, 0)
  controller = new AbortController()
  await assert.rejects(handle.readFile({ signal: controller.signal }), { name: 'AbortError', code: 'ABORT_ERR', cause: 'read-stop' })
  assert.equal(reads, 1)
  controller = new AbortController()
  await assert.rejects(handle.writeFile('abc', { signal: controller.signal }), { name: 'AbortError', code: 'ABORT_ERR', cause: 'write-stop' })
  assert.equal(writes, 1)
  await handle.close()
})

test('invalid native read counts fail as EIO instead of silently accepting corrupt bytes', async t => {
  let count = -1
  globals(t, { tjs: { open: async () => ({ read: async () => count, close: async () => {} }) } })
  const handle = await promises.open('/file')
  for (count of [-1, 0.5, NaN, Infinity, 65537]) await assert.rejects(handle.readFile(), { code: 'EIO' })
  await handle.close()
})

test('atomic-write chmod retains the native prototype receiver', async t => {
  const modes = []
  class NativeHandle {
    async chmod(mode) { assert.equal(this, native); modes.push(mode) }
    async close() { assert.equal(this, native) }
  }
  const native = new NativeHandle()
  globals(t, { tjs: { open: async () => native } })
  const handle = await promises.open('/temp', 'wx', 0o600)
  await handle.chmod(0o600)
  await handle.close()
  assert.deepEqual(modes, [0o600])
})

test('read stream honors inclusive byte window with partial reads and closes', async t => {
  const native = runtime(Uint8Array.from([0, 1, 2, 3, 4, 5, 6]))
  globals(t, { tjs: native })
  const chunks = []
  for await (const chunk of fs.createReadStream('/file', { start: 2, end: 4, highWaterMark: 2 })) chunks.push(...chunk)
  assert.deepEqual(chunks, [2, 3, 4])
  assert.deepEqual(native.reads, [[2, 2], [1, 4]])
  assert.equal(native.closes, 1)
})

test('stream propagates open errors asynchronously and pre-abort avoids opening', async t => {
  const failure = Object.assign(new Error('missing'), { code: 'ENOENT' })
  let opens = 0
  globals(t, { tjs: { open: async () => { opens++; throw failure } } })
  await assert.rejects(async () => { for await (const chunk of fs.createReadStream('/missing')) void chunk }, { code: 'ENOENT' })
  const controller = new AbortController(); controller.abort()
  await assert.rejects(async () => { for await (const chunk of fs.createReadStream('/file', { signal: controller.signal })) void chunk }, { name: 'AbortError' })
  assert.equal(opens, 1)
})

test('mobile recursive mkdir creates inside an app-private path without probing inaccessible ancestors', async t => {
  const home = '/data/user/0/example.app/files/home'
  const directories = new Set([home])
  const calls = []
  const deniedAncestor = () => Object.assign(new Error('permission denied on app-data ancestor'), { code: 'EACCES' })
  const native = {
    async makeDir(path, options) {
      calls.push(['mkdir', path, options])
      if (path === '/data' || path === '/data/user' || path === '/data/user/0') throw deniedAncestor()
      if (directories.has(path)) throw Object.assign(new Error('already exists'), { code: 'EEXIST' })
      const parent = path.slice(0, path.lastIndexOf('/')) || '/'
      if (!directories.has(parent)) throw Object.assign(new Error('parent missing'), { code: 'ENOENT' })
      directories.add(path)
    },
    async stat(path) {
      calls.push(['stat', path])
      if (path.startsWith('/data/') && !path.startsWith(home + '/')) throw deniedAncestor()
      return { isDirectory: directories.has(path) }
    },
  }
  globals(t, { tjs: native })
  const provider = createTjsFsProvider()
  await provider.mkdir(home + '/attachments/v1/objects/ab', true)
  assert(directories.has(home + '/attachments/v1/objects/ab'))
  assert(calls.some(call => call[0] === 'mkdir' && call[1] === home + '/attachments/v1/objects/ab'))
  assert(calls.every(call => !['/data', '/data/user', '/data/user/0'].includes(call[1])))
})

test('mobile recursive mkdir follows Node for existing directory/file and preserves permission errors', async t => {
  const existing = Object.assign(new Error('already exists'), { code: 'EEXIST' })
  const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' })
  const notDirectory = Object.assign(new Error('not a directory'), { code: 'ENOTDIR' })
  const directories = new Set(['/existing-directory'])
  const files = new Set(['/existing-file'])
  const native = {
    async makeDir(path) {
      if (directories.has(path) || files.has(path)) throw existing
      if (path === '/denied') throw denied
      if (path === '/not-directory/child') throw notDirectory
      const parent = path.slice(0, path.lastIndexOf('/')) || '/'
      if (!directories.has(parent)) throw Object.assign(new Error('missing parent'), { code: 'ENOENT' })
      directories.add(path)
    },
    async stat(path) { return { isDirectory: directories.has(path) } },
  }
  globals(t, { tjs: native })
  const provider = createTjsFsProvider()
  await provider.mkdir('/existing-directory', true)
  await assert.rejects(provider.mkdir('/existing-file', true), { code: 'EEXIST' })
  await assert.rejects(provider.mkdir('/denied', true), error => error === denied)
  await assert.rejects(provider.mkdir('/not-directory/child', true), error => error === notDirectory)
})

test('mobile mkdir recursively creates missing parents but propagates non-ENOENT errors', async t => {
  const directories = new Set(['/'])
  const native = {
    async makeDir(path) {
      if (directories.has(path)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      const parent = path.slice(0, path.lastIndexOf('/')) || '/'
      if (!directories.has(parent)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      directories.add(path)
    },
    async stat(path) { return { isDirectory: directories.has(path) } },
  }
  globals(t, { tjs: native })
  await createTjsFsProvider().mkdir('/one/two/three', true)
  assert.deepEqual([...directories], ['/', '/one', '/one/two', '/one/two/three'])
})

test('provider appends through native append and completes partial writes', async t => {
  const native = runtime(new Uint8Array())
  globals(t, { tjs: native })
  await createTjsFsProvider().writeFile('/file', Uint8Array.from([1, 2, 3, 4, 5]), { append: true, mode: 0o600 })
  assert.deepEqual(native.flags, ['a'])
  assert.deepEqual(native.written, [1, 2, 3, 4, 5])
  assert.equal(native.closes, 1)
})

test('breaking byte iteration closes without reading the rest of the file', async t => {
  const native = runtime(Uint8Array.from([1, 2, 3, 4, 5]))
  globals(t, { tjs: native })
  for await (const chunk of fs.createReadStream('/file', { highWaterMark: 2 })) { assert.deepEqual([...chunk], [1, 2]); break }
  assert.equal(native.reads.length, 1)
  assert.equal(native.closes, 1)
})

test('provider sync append retains data and propagates permission errors', t => {
  let bytes = Uint8Array.from([1, 2])
  globals(t, { tjs: {}, tjsSync: {
    readFileSync() { return bytes }, writeFileSync(_path, data) { bytes = data },
  } })
  const provider = createTjsFsProvider()
  provider.writeFileSync('/file', Uint8Array.from([3]), { append: true })
  assert.deepEqual([...bytes], [1, 2, 3])
  globalThis.tjsSync.readFileSync = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }) }
  assert.throws(() => provider.writeFileSync('/file', Uint8Array.from([4]), { append: true }), { code: 'EACCES' })
  assert.deepEqual([...bytes], [1, 2, 3])
})

test('recursive rm removes regular files and force only suppresses missing paths', async t => {
  let removed = 0
  const provider = {
    lstat: async () => ({ isDirectory: () => false }), lstatSync: () => ({ isDirectory: () => false }),
    readFileSync() {}, unlink: async () => { removed++ }, unlinkSync() { removed++ },
  }
  fs.setFileSystemProvider(provider)
  t.after(() => fs.setFileSystemProvider(undefined))
  await fs.promises.rm('/file', { recursive: true })
  fs.rmSync('/file', { recursive: true })
  assert.equal(removed, 2)
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' })
  provider.lstat = async () => { throw denied }
  provider.lstatSync = () => { throw denied }
  await assert.rejects(fs.promises.rm('/file', { recursive: true, force: true }), { code: 'EACCES' })
  assert.throws(() => fs.rmSync('/file', { recursive: true, force: true }), { code: 'EACCES' })
})

test('write stream persists chunks before finish and emits write failure', async t => {
  const writes = []
  fs.setFileSystemProvider({ readFileSync() {}, writeFileSync(path, data, options) { writes.push({ path, data: [...data], options }) } })
  t.after(() => fs.setFileSystemProvider(undefined))
  const stream = fs.createWriteStream('/file', { flags: 'a' })
  stream.write(Uint8Array.from([1, 2]))
  await new Promise((resolve, reject) => { stream.on('error', reject); stream.on('finish', () => { assert.deepEqual(writes[0].data, [1, 2, 3]); resolve() }); stream.end(Uint8Array.from([3])) })
  fs.setFileSystemProvider({ readFileSync() {}, writeFileSync() { throw Object.assign(new Error('denied'), { code: 'EACCES' }) } })
  const failed = fs.createWriteStream('/denied')
  await new Promise(resolve => { failed.on('finish', () => assert.fail('must not finish')); failed.on('error', error => { assert.equal(error.code, 'EACCES'); resolve() }); failed.end('x') })
})
