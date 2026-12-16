// tests/host/fs.spec.mjs - node:fs semantics over an in-memory provider.
//
// The provider is the seam a phone plugs its storage into, so testing the layer above
// it is testing the part we own: Node error codes, recursive mkdir/rm, encodings,
// withFileTypes, and the sync face behaving exactly like the async one.
import { installEngineGlobals } from '../../dist-runtime/index.js'
let __n = 0
installEngineGlobals({ entropy: { randomBytes: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (__n++ * 37 + 11) & 0xff; return b } } })

import fsSync, { promises as fsp, setFileSystemProvider } from '../../dist-host/core-fs.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = async (name, fn) => {
  checks++
  try { if ((await fn()) !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

/* ------------------------------------------------- in-memory provider */

const enc = new TextEncoder()
const dec = new TextDecoder()
const join = (base, name) => (base.endsWith('/') ? base : base + '/') + name
const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/'
const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1)

function makeStats(size, isDir, mtime = 1700000000000) {
  return {
    size, mode: isDir ? 0o40755 : 0o100644, mtimeMs: mtime, atimeMs: mtime, ctimeMs: mtime, birthtimeMs: mtime,
    isFile: () => !isDir, isDirectory: () => isDir, isSymbolicLink: () => false,
  }
}

function createMemoryProvider() {
  const files = new Map() // path -> Uint8Array
  const dirs = new Set(['/'])
  let tempCounter = 0
  const noent = () => Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })
  const ensureDir = (p) => { if (!dirs.has(p)) throw noent() }
  const ensureParent = (p) => ensureDir(parentOf(p))

  // The operations are written synchronously; the async face just wraps them, which
  // keeps both faces provably identical instead of two implementations to diverge.
  const ops = {
    stat(p) {
      if (files.has(p)) return makeStats(files.get(p).length, false)
      if (dirs.has(p)) return makeStats(0, true)
      throw noent()
    },
    lstat(p) { return ops.stat(p) },
    readFile(p) {
      if (!files.has(p)) throw noent()
      return Uint8Array.from(files.get(p))
    },
    writeFile(p, data, options) {
      ensureParent(p)
      if (options && options.append && files.has(p)) {
        const existing = files.get(p)
        const merged = new Uint8Array(existing.length + data.length)
        merged.set(existing, 0); merged.set(data, existing.length)
        files.set(p, merged)
        return
      }
      files.set(p, Uint8Array.from(data))
    },
    readdir(p) {
      if (!dirs.has(p)) throw Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' })
      const prefix = p === '/' ? '/' : p + '/'
      const names = new Set()
      for (const key of [...files.keys(), ...dirs]) {
        if (key === p || !key.startsWith(prefix)) continue
        const name = key.slice(prefix.length).split('/')[0]
        if (name) names.add(name)
      }
      return [...names].sort().map((name) => {
        const isDir = dirs.has(join(p, name))
        return { name, isFile: () => !isDir, isDirectory: () => isDir, isSymbolicLink: () => false }
      })
    },
    mkdir(p, recursive) {
      if (files.has(p) || dirs.has(p)) { if (recursive) return; throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' }) }
      if (recursive) {
        let current = ''
        for (const part of p.split('/').filter(Boolean)) { current += '/' + part; dirs.add(current) }
        return
      }
      ensureParent(p); dirs.add(p)
    },
    rmdir(p) {
      if (!dirs.has(p)) throw noent()
      const prefix = p === '/' ? '/' : p + '/'
      for (const key of [...files.keys(), ...dirs]) {
        if (key !== p && key.startsWith(prefix)) throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' })
      }
      dirs.delete(p)
    },
    unlink(p) { if (!files.has(p)) throw noent(); files.delete(p) },
    rename(a, b) {
      if (files.has(a)) { ensureParent(b); files.set(b, files.get(a)); files.delete(a); return }
      if (dirs.has(a)) { dirs.delete(a); dirs.add(b); return }
      throw noent()
    },
    copyFile(a, b) { if (!files.has(a)) throw noent(); ensureParent(b); files.set(b, Uint8Array.from(files.get(a))) },
    realpath(p) { if (!files.has(p) && !dirs.has(p)) throw noent(); return p },
    readlink() { throw Object.assign(new Error('EINVAL'), { code: 'EINVAL' }) },
    symlink() { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }) },
    link() { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }) },
    chmod(p) { ops.stat(p) },
    truncate(p, length) {
      if (!files.has(p)) throw noent()
      const next = new Uint8Array(length)
      next.set(files.get(p).subarray(0, length))
      files.set(p, next)
    },
    utimes(p) { ops.stat(p) },
    mkdtemp(prefix) { const p = prefix + 'tmp' + (++tempCounter); dirs.add(p); return p },
    access(p) { ops.stat(p) },
  }

  const asyncFace = {}
  for (const [name, fn] of Object.entries(ops)) asyncFace[name] = async (...args) => fn(...args)
  const syncFace = {}
  for (const [name, fn] of Object.entries(ops)) syncFace[name + 'Sync'] = (...args) => fn(...args)
  return { ...asyncFace, ...syncFace, files, dirs }
}
const memory = createMemoryProvider()
setFileSystemProvider(memory)

/* ------------------------------------------------------------- tests */

await check('write-then-read-string', async () => {
  await fsp.writeFile('/a.txt', 'hello \u4e16\u754c')
  const text = await fsp.readFile('/a.txt', 'utf8')
  return text === 'hello \u4e16\u754c'
})

await check('read-returns-buffer', async () => {
  const buffer = await fsp.readFile('/a.txt')
  return buffer instanceof Uint8Array && buffer.toString('utf8') === 'hello \u4e16\u754c'
})

await check('append-file', async () => {
  await fsp.writeFile('/log.txt', 'line1\n')
  await fsp.appendFile('/log.txt', 'line2\n')
  return (await fsp.readFile('/log.txt', 'utf8')) === 'line1\nline2\n'
})

await check('mkdir-recursive', async () => {
  await fsp.mkdir('/x/y/z', { recursive: true })
  const stats = await fsp.stat('/x/y/z')
  return stats.isDirectory() === true
})

await check('readdir-with-file-types', async () => {
  await fsp.writeFile('/x/y/z/deep.txt', 'd')
  const entries = await fsp.readdir('/x/y/z', { withFileTypes: true })
  return entries.length === 1 && entries[0].name === 'deep.txt' && entries[0].isFile() === true
})

await check('readdir-plain-names', async () => {
  const names = await fsp.readdir('/x/y/z')
  return names.length === 1 && names[0] === 'deep.txt'
})

await check('missing-file-has-ENOENT-code', async () => {
  try { await fsp.readFile('/nope.txt'); return false }
  catch (e) { return e.code === 'ENOENT' }
})

await check('missing-dir-has-ENOENT-code', async () => {
  try { await fsp.stat('/no/such/dir'); return false }
  catch (e) { return e.code === 'ENOENT' }
})

await check('rm-recursive-removes-tree', async () => {
  await fsp.mkdir('/tree/a/b', { recursive: true })
  await fsp.writeFile('/tree/a/b/file.txt', 'x')
  await fsp.rm('/tree', { recursive: true })
  try { await fsp.stat('/tree'); return false } catch (e) { return e.code === 'ENOENT' }
})

await check('rm-force-ignores-missing', async () => {
  await fsp.rm('/definitely-not-there', { force: true })
  return true
})

await check('rename-moves', async () => {
  await fsp.writeFile('/r1.txt', 'x')
  await fsp.rename('/r1.txt', '/r2.txt')
  return (await fsp.readFile('/r2.txt', 'utf8')) === 'x'
})

await check('copy-file', async () => {
  await fsp.writeFile('/c1.txt', 'copy me')
  await fsp.copyFile('/c1.txt', '/c2.txt')
  return (await fsp.readFile('/c2.txt', 'utf8')) === 'copy me'
})

await check('sync-face-matches-async', async () => {
  fsSync.writeFileSync('/s1.txt', 'sync data')
  const text = fsSync.readFileSync('/s1.txt', 'utf8')
  return text === 'sync data' && fsSync.existsSync('/s1.txt') === true
})

await check('sync-mkdir-and-readdir', async () => {
  fsSync.mkdirSync('/sd', { recursive: true })
  fsSync.writeFileSync('/sd/f.txt', 'y')
  const names = fsSync.readdirSync('/sd')
  return names.length === 1 && names[0] === 'f.txt'
})

await check('sync-rm-recursive', async () => {
  fsSync.rmSync('/sd', { recursive: true })
  return fsSync.existsSync('/sd') === false
})

await check('existsSync-false-for-missing', async () => fsSync.existsSync('/nothing-here') === false)

await check('missing-provider-fails-loudly', async () => {
  setFileSystemProvider(undefined)
  try { await fsp.readFile('/x'); return false }
  catch (e) { return String(e.message).includes('provider') }
  finally { setFileSystemProvider(memory) }
})

// Exercise the source adapter's descriptor lifecycle with the same runtime-shaped
// handles on Node and QuickJS; no native filesystem is needed for these races.
const previousTjs = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
if (!previousTjs || previousTjs.configurable) {
const handleState = { closes: 0, reads: 0, writes: 0 }
Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { open: async () => ({
  fileno: () => 73,
  read: async () => { handleState.reads++; return null },
  write: async bytes => { handleState.writes++; return Math.min(1, bytes.length) },
  close: async () => { handleState.closes++ },
}) } })

await check('handle-close-is-once-and-invalidates-fd', async () => {
  const handle = await fsp.open('/lifecycle', 'r+')
  await Promise.all([handle.close(), handle.close()])
  await handle.close()
  return handleState.closes === 1 && handle.fd === -1
})
await check('closed-handle-empty-write-and-read-reject', async () => {
  const handle = await fsp.open('/lifecycle', 'r+')
  await handle.close()
  for (const operation of [() => handle.writeFile(''), () => handle.readFile()]) {
    try { await operation(); return false } catch (e) { if (e.code !== 'EBADF') return false }
  }
  return handleState.reads === 0 && handleState.writes === 0
})
await check('handle-write-completes-before-close', async () => {
  const handle = await fsp.open('/lifecycle', 'r+')
  const write = handle.writeFile('abc')
  const close = handle.close()
  await Promise.all([write, close])
  return handleState.writes === 3
})
await check('handle-preabort-is-node-shaped', async () => {
  const handle = await fsp.open('/lifecycle', 'r+')
  const controller = new AbortController()
  controller.abort('cancelled')
  try {
    await handle.readFile({ signal: controller.signal })
    return false
  } catch (e) { return e.name === 'AbortError' && e.code === 'ABORT_ERR' && e.cause === 'cancelled' }
  finally { await handle.close() }
})
if (previousTjs) Object.defineProperty(globalThis, 'tjs', previousTjs)
else Reflect.deleteProperty(globalThis, 'tjs')
} else {
  // Android keeps tjs immutable. Exercise actual libuv descriptors in a unique
  // temporary file rather than replacing the runtime or skipping lifecycle checks.
  const path = tjs.tmpDir + '/dshm-fs-lifecycle-' + crypto.randomUUID()
  try {
    await check('native-handle-close-is-once-and-invalidates-fd', async () => {
      const handle = await fsp.open(path, 'w+')
      await Promise.all([handle.close(), handle.close()])
      await handle.close()
      return handle.fd === -1
    })
    await check('native-closed-handle-empty-write-and-read-reject', async () => {
      const handle = await fsp.open(path, 'r+')
      await handle.close()
      for (const operation of [() => handle.writeFile(''), () => handle.readFile()]) {
        try { await operation(); return false } catch (error) { if (error.code !== 'EBADF') return false }
      }
      return true
    })
    await check('native-handle-write-completes-before-close', async () => {
      const handle = await fsp.open(path, 'w+')
      const write = handle.writeFile('abc'.repeat(100000))
      await Promise.all([write, handle.close()])
      return new TextDecoder().decode(await tjs.readFile(path)) === 'abc'.repeat(100000)
    })
    await check('native-handle-preabort-is-node-shaped', async () => {
      const handle = await fsp.open(path, 'r+')
      const controller = new AbortController()
      controller.abort('cancelled')
      try { await handle.readFile({ signal: controller.signal }); return false }
      catch (error) { return error.name === 'AbortError' && error.code === 'ABORT_ERR' && error.cause === 'cancelled' }
      finally { await handle.close() }
    })
  } finally { await tjs.remove(path) }
}

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
