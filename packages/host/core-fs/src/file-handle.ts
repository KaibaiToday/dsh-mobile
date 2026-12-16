import { Buffer } from '@dshm/host-buffer'
import { fsError, normalizeError, statsWithOptions } from './types.ts'
import { registerLockHandle, unregisterLockHandle } from './locks.ts'

/** Node-shaped handles keep native methods bound and complete partial I/O. */
export interface FileHandle {
  readonly fd: number | undefined
  readonly path: string
  stat(options?: { bigint?: boolean }): Promise<unknown>
  write<T extends Uint8Array | string>(buffer: T, offsetOrPosition?: number | null, lengthOrEncoding?: number | string, position?: number | null): Promise<{ bytesWritten: number; buffer: T }>
  writeFile(data: unknown, options?: unknown): Promise<void>
  read(buffer: Uint8Array, offset?: number, length?: number, position?: number | null): Promise<{ bytesRead: number; buffer: Uint8Array }>
  readFile(options?: unknown): Promise<Buffer | string>
  chmod(mode: number): Promise<void>
  truncate(length?: number): Promise<void>
  sync(): Promise<void>
  datasync(): Promise<void>
  close(): Promise<void>
}

/** Validate Node's integer length contract before crossing the native boundary. */
export function truncateLength(length: number = 0): number {
  if (typeof length !== 'number') {
    throw Object.assign(new TypeError('The length argument must be of type number'), { code: 'ERR_INVALID_ARG_TYPE' })
  }
  if (!Number.isSafeInteger(length)) {
    throw Object.assign(new RangeError('The length argument must be a safe integer'), { code: 'ERR_OUT_OF_RANGE' })
  }
  return Math.max(0, length)
}

/**
 * Open a file handle through txiki's async filesystem for streaming consumers.
 *
 * `mode` is optional and only applied (post-creation, to defeat the umask) when the
 * caller names one AND the flags create a file. Read-only opens must never chmod:
 * `writeAtomic`'s durability step opens the *directory* with the default mode, and
 * chmodding that to 0o666 strips the execute bit - after which every path inside the
 * directory fails with EACCES and the workspace stays unwritable forever.
 */
export async function open(path: string | URL, flags: string | number = 'r', mode?: number): Promise<FileHandle> {
  const target = String(path)
  const api = (globalThis as unknown as { tjs?: { open?: (path: string, flags: string, mode?: number) => Promise<unknown> } }).tjs
  if (!api || typeof api.open !== 'function') throw fsError('ENOTSUP', 'open', target)
  const flagMap: Record<number, string> = { 0: 'r', 2: 'r+', 193: 'wx', 194: 'wx+', 577: 'w', 578: 'w+', 705: 'wx', 706: 'wx+', 1089: 'a', 1090: 'a+', 1217: 'ax', 1218: 'ax+' }
  const flag = typeof flags === 'string' ? flags : flagMap[flags]
  if (flag === undefined) throw fsError('ENOTSUP', 'open flags', target)
  let handle: Record<string, unknown>
  try { handle = await api.open(target, flag, mode ?? 0o666) as Record<string, unknown> } catch (error) { normalizeError(error, 'open', target) }
  // The engine creates files with the process umask, so an explicit owner-only mode passed by
  // the caller (credential stores do this) would otherwise be lost. Apply it after creation,
  // but only for creating flags and a caller-supplied mode: a default-mode chmod here is what
  // bricked workspace directories (a 0o666 directory has no execute bit).
  if (mode !== undefined && mode > 0 && /[wa]/.test(flag)) {
    try { (globalThis as unknown as { tjsSync?: { chmodSync?: (p: string, m: number) => void } }).tjsSync?.chmodSync?.(target, mode) } catch { /* modes unsupported */ }
  }
  // txiki's handle writes bytes, not strings, and has no writeFile(); callers use Node's
  // FileHandle surface (writeFile with an encoding), so adapt it here rather than at each call.
  const fd = typeof handle.fileno === 'function' ? (handle.fileno as () => number).call(handle) : undefined
  if (fd !== undefined) registerLockHandle(fd, {
    ...(typeof handle.tryLockExclusive === 'function' ? { tryLockExclusive: () => (handle.tryLockExclusive as () => void).call(handle) } : {}),
  })
  let closed = false
  let closing: Promise<void> | undefined
  const pending = new Set<Promise<unknown>>()
  // Native close does not wait for outstanding libuv requests. Keep the descriptor
  // alive until an entire multi-request operation (writeFile/readFile) has finished.
  async function operate<T>(syscall: string, operation: () => Promise<T>): Promise<T> {
    if (closed) throw fsError('EBADF', syscall, target)
    let resolveTask!: (value: T | PromiseLike<T>) => void
    let rejectTask!: (reason: unknown) => void
    const task = new Promise<T>((resolve, reject) => { resolveTask = resolve; rejectTask = reject })
    // Options getters or a native adapter can synchronously re-enter close().
    // Register ownership first, while preserving synchronous operation startup.
    pending.add(task)
    try { resolveTask(operation()) } catch (error) { rejectTask(error) }
    try { return await task } catch (error) { normalizeError(error, syscall, target) }
    finally { pending.delete(task) }
  }
  function checkAbort(signal?: AbortSignal): void {
    if (signal?.aborted) {
      throw Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' })
    }
  }
  const adapter = {
    get fd() { return closed && fd !== undefined ? -1 : fd },
    path: target,
    async stat(options?: { bigint?: boolean }): Promise<unknown> {
      const value = await (handle.stat as () => Promise<Record<string, unknown>>).call(handle)
      const nativeDate = value.mtim as Date | undefined
      const info = nativeDate === undefined ? value : {
        ...value, mtimeMs: nativeDate.getTime(), atimeMs: (value.atim as Date).getTime(),
        ctimeMs: (value.ctim as Date).getTime(), birthtimeMs: (value.birthtim as Date).getTime(),
        isFile: () => value.isFile, isDirectory: () => value.isDirectory, isSymbolicLink: () => value.isSymbolicLink,
      }
      return statsWithOptions(info, options)
    },
    async write<T extends Uint8Array | string>(buffer: T, offsetOrPosition?: number | null, lengthOrEncoding?: number | string, position?: number | null): Promise<{ bytesWritten: number; buffer: T }> {
      let bytes: Uint8Array
      let at: number | null | undefined
      if (typeof buffer === 'string') {
        if (lengthOrEncoding !== undefined && typeof lengthOrEncoding !== 'string') throw Object.assign(new TypeError('encoding must be a string'), { code: 'ERR_INVALID_ARG_TYPE' })
        bytes = Buffer.from(buffer, lengthOrEncoding)
        at = offsetOrPosition
      } else {
        if (!(buffer instanceof Uint8Array)) throw Object.assign(new TypeError('buffer must be a Uint8Array'), { code: 'ERR_INVALID_ARG_TYPE' })
        const offset = offsetOrPosition ?? 0
        const length = lengthOrEncoding ?? buffer.byteLength - offset
        if (typeof offset !== 'number' || typeof length !== 'number') throw Object.assign(new TypeError('offset and length must be numbers'), { code: 'ERR_INVALID_ARG_TYPE' })
        if (!Number.isInteger(offset) || offset < 0 || offset > buffer.byteLength || !Number.isInteger(length) || length < 0 || length > buffer.byteLength - offset) throw Object.assign(new RangeError('offset or length is outside the buffer'), { code: 'ERR_OUT_OF_RANGE' })
        bytes = buffer.subarray(offset, offset + length)
        at = position
      }
      if (at !== undefined && at !== null && (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0)) throw Object.assign(new RangeError('position must be a non-negative safe integer'), { code: 'ERR_OUT_OF_RANGE' })
      if (bytes.byteLength === 0) return { bytesWritten: 0, buffer }
      if (typeof handle.write !== 'function') throw fsError('ENOTSUP', 'write', target)
      let count: number
      try { count = await (handle.write as (bytes: Uint8Array, position?: number) => Promise<number>).call(handle, bytes, at ?? undefined) }
      catch (error) { normalizeError(error, 'write', target) }
      if (!Number.isInteger(count) || count < 0 || count > bytes.byteLength) throw fsError('EIO', 'write', target)
      return { bytesWritten: count, buffer }
    },
    async writeFile(data: unknown, encodingOrOptions?: unknown): Promise<void> {
      const options = (typeof encodingOrOptions === 'object' && encodingOrOptions !== null ? encodingOrOptions : {}) as { encoding?: string; signal?: AbortSignal }
      const encoding = typeof encodingOrOptions === 'string' ? encodingOrOptions : options.encoding
      checkAbort(options.signal)
      const bytes = typeof data === 'string' ? Buffer.from(data, encoding) : data instanceof Uint8Array ? data : undefined
      if (!bytes) throw Object.assign(new TypeError('data must be a string, Buffer, or Uint8Array'), { code: 'ERR_INVALID_ARG_TYPE' })
      if (typeof handle.write !== 'function') throw fsError('ENOTSUP', 'write', target)
      const write = handle.write as (buffer: Uint8Array) => Promise<number>
      for (let offset = 0; offset < bytes.length;) {
        checkAbort(options.signal)
        const count = await write.call(handle, bytes.subarray(offset))
        if (!Number.isInteger(count) || count <= 0 || count > bytes.length - offset) throw fsError('EIO', 'write', target)
        offset += count
      }
    },
    async read(buffer: Uint8Array, offset = 0, length = buffer.byteLength - offset, position: number | null = null): Promise<{ bytesRead: number; buffer: Uint8Array }> {
      const read = handle.read as (buffer: Uint8Array, position?: number) => Promise<number | null>
      const count = await read.call(handle, buffer.subarray(offset, offset + length), position ?? undefined)
      return { bytesRead: count ?? 0, buffer }
    },
    async readFile(options?: unknown): Promise<Buffer | string> {
      const opts = (typeof options === 'object' && options !== null ? options : {}) as { encoding?: string; signal?: AbortSignal }
      checkAbort(opts.signal)
      if (typeof handle.read !== 'function') throw fsError('ENOTSUP', 'read', target)
      const chunks: Uint8Array[] = []
      const read = handle.read as (buffer: Uint8Array) => Promise<number | null>
      for (;;) {
        checkAbort(opts.signal)
        const buffer = new Uint8Array(64 * 1024)
        const count = await read.call(handle, buffer)
        if (count === null || count === 0) break
        if (!Number.isInteger(count) || count < 0 || count > buffer.length) throw fsError('EIO', 'read', target)
        chunks.push(buffer.subarray(0, count))
      }
      const bytes = Buffer.concat(chunks)
      const encoding = typeof options === 'string' ? options : opts.encoding
      return encoding ? bytes.toString(encoding) : bytes
    },
    async chmod(mode: number): Promise<void> { await (handle.chmod as (mode: number) => Promise<void>).call(handle, mode) },
    async truncate(length = 0): Promise<void> {
      const size = truncateLength(length)
      if (typeof handle.truncate !== 'function') throw fsError('ENOTSUP', 'ftruncate', target)
      try { await (handle.truncate as (length: number) => Promise<void>).call(handle, size) }
      catch (error) { normalizeError(error, 'ftruncate', target) }
    },
    async sync(): Promise<void> {
      if (typeof handle.sync !== 'function') throw fsError('ENOTSUP', 'fsync', target)
      try { await (handle.sync as () => Promise<void>).call(handle) }
      catch (error) { normalizeError(error, 'fsync', target) }
    },
    async datasync(): Promise<void> { await ((handle.datasync ?? handle.sync) as () => Promise<void>).call(handle) },
    close(): Promise<void> {
      if (closing) return closing
      if (closed) return Promise.resolve()
      closed = true
      closing = (async () => {
        await Promise.allSettled([...pending])
        try { await (handle.close as () => Promise<void>).call(handle) }
        catch (error) { normalizeError(error, 'close', target) }
        finally {
          if (fd !== undefined) unregisterLockHandle(fd)
          closing = undefined
        }
      })()
      return closing
    },
  }
  function guarded<T extends unknown[], R>(syscall: string, method: (...args: T) => Promise<R>): (...args: T) => Promise<R> {
    return (...args) => operate(syscall, () => method(...args))
  }
  return {
    ...adapter,
    get fd() { return adapter.fd },
    stat: guarded('fstat', adapter.stat),
    write: guarded('write', adapter.write),
    writeFile: guarded('write', adapter.writeFile),
    read: guarded('read', adapter.read),
    readFile: guarded('read', adapter.readFile),
    chmod: guarded('fchmod', adapter.chmod),
    truncate: guarded('ftruncate', adapter.truncate),
    sync: guarded('fsync', adapter.sync),
    datasync: guarded('fdatasync', adapter.datasync),
  }
}

