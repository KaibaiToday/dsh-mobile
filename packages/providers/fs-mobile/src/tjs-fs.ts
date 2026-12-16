/** The txiki.js-backed filesystem provider.
 *
 * Two API surfaces have to be used, and the difference is not cosmetic:
 *
 *  - `globalThis.tjs` is the published, FROZEN object. Its names are txiki's own
 *    (makeDir, remove, readDir, realPath), not Node's, and it is async only.
 *  - `globalThis.tjsSync` is added by our vm.c patch: the synchronous face, which
 *    Node's startup path needs because initProfile calls mkdirSync before anything
 *    awaits. The published `tjs` binding is read-only and frozen, so it cannot carry
 *    these; a separate global is the honest place for them.
 *
 * Anything absent from both is reported as ENOTSUP rather than emulated badly.
 */

interface TjsStats {
  size: number
  mode: number
  dev: number
  ino: number
  mtim: Date
  atim: Date
  ctim: Date
  birthtim: Date
  isFile: boolean
  isDirectory: boolean
  isSymbolicLink: boolean
}

interface TjsAsync {
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array | string): Promise<void>
  readDir(path: string): Promise<AsyncIterable<{ name: string; isDirectory: boolean; isSymbolicLink: boolean }> & { close?(): Promise<void> }>
  makeDir(path: string, options?: { recursive?: boolean }): Promise<void>
  remove(path: string, options?: { recursive?: boolean }): Promise<void>
  rename(oldPath: string, newPath: string): Promise<void>
  copyFile(source: string, destination: string): Promise<void>
  stat(path: string): Promise<TjsStats>
  lstat(path: string): Promise<TjsStats>
  realPath(path: string): Promise<string>
  readLink(path: string): Promise<string>
  link(source: string, destination: string): Promise<void>
  chmod(path: string, mode: number): Promise<void>
  utime(path: string, atime: number, mtime: number): Promise<void>
}

interface TjsSync {
  readFileSync(path: string): Uint8Array
  writeFileSync(path: string, data: Uint8Array): void
  readDirSync(path: string): string[]
  mkdirSync(path: string, options?: { recursive?: boolean }): void
  rmdirSync(path: string): void
  unlinkSync(path: string): void
  renameSync(oldPath: string, newPath: string): void
  copyFileSync(source: string, destination: string): void
  realPathSync(path: string): string
  chmodSync(path: string, mode: number): void
  accessSync(path: string): void
  statSync(path: string): TjsStats
}


/** Adapt txiki's async open to Node's fs.open promise-face shape. */
async function open(path: string, flags: number | string = 'r', mode = 0o666) {
  const scope = globalThis as unknown as { tjs: TjsAsync & { open(path: string, flags: string, mode?: number): Promise<{
    path: string
    read(buffer: Uint8Array, offset?: number): Promise<number | null>
    write(buffer: Uint8Array, offset?: number): Promise<number>
    close(): Promise<void>
    stat(): Promise<TjsStats>
    truncate(length?: number): Promise<void>
    sync(): Promise<void>
    datasync(): Promise<void>
    chmod(mode: number): Promise<void>
    readable: ReadableStream<Uint8Array>
    writable: WritableStream<Uint8Array>
  }> } }
  const flagMap: Record<number, string> = { 0: 'r', 1: 'w', 9: 'a', 577: 'w', 1089: 'a', 2: 'r+' }
  const nativeFlags = typeof flags === 'number' ? flagMap[flags] : flags
  if (!nativeFlags) unsupported('fs.open flags=' + String(flags))
  return scope.tjs.open(path, nativeFlags, mode)
}

function statsOf(stat: TjsStats) {
  return {
    size: stat.size,
    mode: stat.mode,
    dev: stat.dev,
    ino: stat.ino,
    mtimeMs: stat.mtim.getTime(),
    atimeMs: stat.atim.getTime(),
    ctimeMs: stat.ctim.getTime(),
    birthtimeMs: stat.birthtim.getTime(),
    isFile: () => stat.isFile,
    isDirectory: () => stat.isDirectory,
    isSymbolicLink: () => stat.isSymbolicLink,
  }
}

function dirent(name: string, isDirectory: boolean, isSymbolicLink = false) {
  return { name, isFile: () => !isDirectory && !isSymbolicLink, isDirectory: () => isDirectory, isSymbolicLink: () => isSymbolicLink }
}

/** Re-throw a runtime failure with the path attached, keeping the original code. */
function withPath<T>(path: string, operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    const err = error as Error & { code?: string }
    const wrapped = new Error(operation.name + '(' + path + '): ' + (err.message ?? String(error))) as Error & {
      code?: string
      path?: string
    }
    wrapped.code = err.code
    wrapped.path = path
    throw wrapped
  }
}

function unsupported(what: string): never {
  const err = new Error(what + ' is not supported by the txiki.js file API') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

/** Build the provider over the txiki.js runtime. */
export function createTjsFsProvider() {
  const scope = globalThis as unknown as { tjs?: TjsAsync; tjsSync?: TjsSync }
  const asyncApi = scope.tjs
  const syncApi = scope.tjsSync
  if (!asyncApi) {
    const err = new Error('createTjsFsProvider requires the txiki.js runtime (global tjs)') as Error & { code: string }
    err.code = 'ENOTSUP'
    throw err
  }

  // txiki returns a *directory handle* (async iterator of DirEnt), not an array of
  // names; iterating it is what closes the directory again.
  const entriesOf = async (p: string) => {
    const handle = await asyncApi.readDir(p)
    const out = []
    try {
      for await (const entry of handle) {
        out.push(dirent(entry.name, entry.isDirectory, entry.isSymbolicLink))
      }
    } finally {
      await handle.close?.()
    }
    return out
  }

  // Trying the leaf first avoids stat/mkdir on Android's inaccessible app-data
  // ancestors when the caller already owns a reachable private directory.
  const mkdirRecursive = async (path: string, createParent = true): Promise<void> => {
    try { await asyncApi.makeDir(path, { recursive: false }); return }
    catch (error) {
      const code = (error as { code?: string })?.code
      if (code === 'EEXIST') {
        if ((await asyncApi.stat(path)).isDirectory) return
        throw error
      }
      if (code !== 'ENOENT' || !createParent) throw error
      const trimmed = path.replace(/\/+$/, '')
      const slash = trimmed.lastIndexOf('/')
      const parent = slash < 0 ? '.' : slash === 0 ? '/' : trimmed.slice(0, slash)
      if (parent === path || trimmed === '') throw error
      await mkdirRecursive(parent)
      // Re-run the same checks in case another caller created the leaf meanwhile.
      await mkdirRecursive(path, false)
    }
  }

  const provider: Record<string, unknown> = {
    open,
    async stat(p: string) { return statsOf(await asyncApi.stat(p)) },
    async lstat(p: string) { return statsOf(await asyncApi.lstat(p)) },
    async readFile(p: string) { return await asyncApi.readFile(p) },
    async writeFile(p: string, data: Uint8Array, options: { append: boolean; mode?: number }) {
      // O_APPEND avoids the read/merge/write race and never suppresses a read error.
      const handle = await open(p, options?.append ? 'a' : 'w', options?.mode ?? 0o666)
      try {
        for (let offset = 0; offset < data.length;) {
          const count = await handle.write(data.subarray(offset))
          if (!Number.isInteger(count) || count <= 0 || count > data.length - offset) {
            throw Object.assign(new Error('write made no progress'), { code: 'EIO' })
          }
          offset += count
        }
      } finally { await handle.close() }
    },
    async readdir(p: string) { return await entriesOf(p) },
    async mkdir(p: string, recursive: boolean) {
      if (recursive) await mkdirRecursive(p)
      else await asyncApi.makeDir(p, { recursive: false })
    },
    async rmdir(p: string) { await asyncApi.remove(p) },
    async unlink(p: string) { await asyncApi.remove(p) },
    async rename(a: string, b: string) {
      // Atomic replacement: the source's mode travels with the move in Node, but the engine
      // creates the destination with the umask, so copy the source's mode across explicitly.
      let mode: number | undefined
      try { mode = ((await asyncApi.stat(a)) as { mode: number }).mode & 0o777 } catch { /* vanished */ }
      await asyncApi.rename(a, b)
      if (mode !== undefined && mode !== 0) { try { await asyncApi.chmod(b, mode) } catch { /* modes unsupported */ } }
    },
    async copyFile(a: string, b: string) { await asyncApi.copyFile(a, b) },
    async realpath(p: string) { return await asyncApi.realPath(p) },
    async readlink(p: string) { return await asyncApi.readLink(p) },
    async symlink() { unsupported('symlink') },
    async link(source: string, destination: string) { await asyncApi.link(source, destination) },
    async chmod(p: string, mode: number) { await asyncApi.chmod(p, mode) },
    async truncate(p: string, length = 0) {
      // r+ must neither create an absent log nor discard its complete prefix.
      const handle = await open(p, 'r+')
      let failed = false
      try {
        if (typeof handle.truncate !== 'function') unsupported('truncate')
        await handle.truncate(Math.max(0, length))
      } catch (error) {
        failed = true
        throw error
      } finally {
        // Like Node's path truncate, a close failure must not mask ftruncate's error.
        try { await handle.close() } catch (error) { if (!failed) throw error }
      }
    },
    async utimes(p: string, atime: number, mtime: number) { await asyncApi.utime(p, atime / 1000, mtime / 1000) },
    async mkdtemp(prefix: string) { const p = prefix + Math.random().toString(36).slice(2); await asyncApi.makeDir(p, { recursive: true }); return p },
    async access(p: string) { await asyncApi.stat(p) },
  }

  // The synchronous face comes from our vm.c patch. Node's startup calls it before
  // anything awaits, so it is load-bearing rather than a convenience.
  if (syncApi) {
    Object.assign(provider, {
      statSync: (p: string) => statsOf(syncApi.statSync(p)),
      lstatSync: (p: string) => statsOf(syncApi.statSync(p)),
      // The provider contract is bytes-in/bytes-out: node:fs applies the encoding on
      // top. Returning a string here made host-fs call Buffer.from(text), which
      // re-encodes the *decoded* text and produces different bytes.
      readFileSync: (p: string) => syncApi.readFileSync(p),
      writeFileSync: (p: string, data: Uint8Array, options?: { append?: boolean; mode?: number }) => withPath(p, () => {
        let bytes = data
        if (options?.append) {
          let existing = new Uint8Array(0)
          try { existing = syncApi.readFileSync(p) } catch (error) {
            if ((error as { code?: string }).code !== 'ENOENT') throw error
          }
          bytes = new Uint8Array(existing.length + data.length)
          bytes.set(existing)
          bytes.set(data, existing.length)
        }
        syncApi.writeFileSync(p, bytes)
        if (options?.mode !== undefined) syncApi.chmodSync(p, options.mode)
      }),
      readdirSync: (p: string) => syncApi.readDirSync(p).map((name) => {
        let isDir = false
        try { isDir = syncApi.statSync(p.endsWith('/') ? p + name : p + '/' + name).isDirectory } catch { /* vanished */ }
        return dirent(name, isDir)
      }),
      mkdirSync: (p: string, recursive: boolean) => withPath(p, () => syncApi.mkdirSync(p, { recursive })),
      rmdirSync: (p: string) => syncApi.rmdirSync(p),
      unlinkSync: (p: string) => syncApi.unlinkSync(p),
      renameSync: (a: string, b: string) => syncApi.renameSync(a, b),
      copyFileSync: (a: string, b: string) => syncApi.copyFileSync(a, b),
      realpathSync: (p: string) => syncApi.realPathSync(p),
      readlinkSync: (p: string) => unsupported('readlinkSync'),
      chmodSync: (p: string, mode: number) => syncApi.chmodSync(p, mode),
      truncateSync: () => unsupported('truncateSync'),
      mkdtempSync: (prefix: string) => { const dir = prefix + Math.random().toString(36).slice(2); syncApi.mkdirSync(dir, { recursive: true }); return dir },
      accessSync: (p: string) => syncApi.accessSync(p),
    })
  } else {
    const missing = () => { const err = new Error('the runtime has no tjsSync global: apply scripts/patch-txiki-sync-fs.mjs and rebuild') as Error & { code: string }; err.code = 'ENOTSUP'; throw err }
    for (const name of ['statSync', 'readFileSync', 'writeFileSync', 'readdirSync', 'mkdirSync', 'rmdirSync', 'unlinkSync', 'renameSync', 'copyFileSync', 'realpathSync', 'chmodSync', 'accessSync']) provider[name] = missing
  }

  annotateOperations(provider)
  return provider
}

/**
 * Tag every failing operation with the syscall name and path it acted on.
 *
 * The engine reports a bare errno, so \`EACCES: permission denied\` reaches callers with no
 * indication of which file was refused — enough to report a failure, not enough to fix it.
 */
function annotateOperations(provider: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(provider)) {
    if (typeof value !== 'function') continue
    const original = value as (...args: unknown[]) => unknown
    provider[name] = function annotated(this: unknown, ...args: unknown[]) {
      const target = typeof args[0] === 'string' ? args[0] : undefined
      try {
        const result = original.apply(this, args)
        if (result instanceof Promise) {
          return result.catch((error: { message?: string; code?: string; path?: string; syscall?: string }) => {
            if (error && typeof error === 'object' && error.path === undefined && target !== undefined) {
              error.path = target
              error.syscall = name
              error.message = (error.message ?? String(error)) + ' (' + name + " '" + target + "')"
            }
            throw error
          })
        }
        return result
      } catch (error) {
        const failure = error as { message?: string; path?: string; syscall?: string }
        if (failure && typeof failure === 'object' && failure.path === undefined && target !== undefined) {
          failure.path = target
          failure.syscall = name
          failure.message = (failure.message ?? String(error)) + ' (' + name + " '" + target + "')"
        }
        throw error
      }
    }
  }
}
