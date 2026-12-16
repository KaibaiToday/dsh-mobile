/** Host implementation of node:fs: the synchronous face plus the promises namespace.
 *
 * Node exposes fs and fs/promises over the same syscalls; here they are two faces of
 * one provider. The async face is mandatory, the sync face optional - a bridge that
 * cannot do synchronous I/O should make those calls fail loudly instead of silently
 * degrading to something with different semantics.
 */
import { Buffer } from '@dshm/host-buffer'
import { Readable, Writable } from '@dshm/host-stream'
import { constants, fsError, normalizeError, statsWithOptions } from './types.ts'
import { fileSystemSync, hasSyncProvider, setFileSystemProvider } from './provider.ts'
import * as promiseApi from './promises.ts'
export { tryLockExclusive } from './locks.ts'

export { constants } from './types.ts'
export { setFileSystemProvider, setFileSystemProvider as setProvider, hasSyncProvider } from './provider.ts'
export type { FsError } from './types.ts'
export type { DirentLike, FileSystemProvider, StatsLike, SyncFileSystemProvider } from './provider.ts'

/** Synchronous descriptor closing is unavailable; fail explicitly instead of faking it. */
export function closeSync(): never { throw fsError('ENOTSUP', 'close') }

/** Read bounded byte windows without loading the entire file into memory. */
export function createReadStream(path: string | URL, options?: unknown): Readable {
  const target = String(path)
  const opts = (options && typeof options === 'object' ? options : {}) as { start?: number; end?: number; highWaterMark?: number; signal?: AbortSignal }
  const start = opts.start ?? 0
  const end = opts.end ?? Infinity
  const chunkSize = opts.highWaterMark ?? 64 * 1024
  if (!Number.isSafeInteger(start) || start < 0 || (end !== Infinity && (!Number.isSafeInteger(end) || end < start)) || !Number.isSafeInteger(chunkSize) || chunkSize <= 0) throw new RangeError('invalid read stream range or highWaterMark')
  const encoding = encodingOf(options)
  const decoder = encoding ? new TextDecoder(encoding) : undefined
  async function* chunks() {
    opts.signal?.throwIfAborted()
    const handle = await open(target, 'r')
    try {
      for (let position = start; position <= end;) {
        opts.signal?.throwIfAborted()
        const buffer = Buffer.alloc(Math.min(chunkSize, end - position + 1))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
        opts.signal?.throwIfAborted()
        if (bytesRead === 0) break
        position += bytesRead
        const bytes = buffer.subarray(0, bytesRead)
        yield decoder ? decoder.decode(bytes, { stream: true }) : bytes
      }
      if (decoder) { const rest = decoder.decode(); if (rest) yield rest }
    } finally { await handle.close() }
  }
  const iterator = chunks()
  const stream = Readable.from(iterator, { objectMode: !!decoder })
  // Direct iteration preserves backpressure and runs finally on an early break.
  stream[Symbol.asyncIterator] = () => iterator
  stream.on('close', () => { void iterator.return(undefined).catch(() => {}) })
  return stream
}

/** Synchronous open is unavailable in the txiki host; report the capability boundary. */
export function openSync(): never { throw fsError('ENOTSUP', 'open') }

/** Flush collected bytes before the stream reports completion. */
export function createWriteStream(path: string | URL, options?: unknown): Writable {
  const target = String(path)
  const encoding = encodingOf(options)
  const opts = (options ?? {}) as { flags?: string; mode?: number }
  const chunks: Uint8Array[] = []
  class FileWriteStream extends Writable {
    constructor() {
      super({ objectMode: false, write(chunk: unknown) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : toBytes(chunk))
      } })
    }
    override end(chunk?: unknown, encodingOrCallback?: string | (() => void), callback?: () => void): this {
      if (chunk !== undefined && chunk !== null) this.write(chunk, encodingOrCallback as string)
      try {
        fileSystemSync().writeFileSync(target, Buffer.concat(chunks), { append: opts.flags === 'a', mode: opts.mode })
      } catch (error) { this.destroy(error as Error); return this }
      return super.end(undefined, encodingOrCallback, callback)
    }
  }
  return new FileWriteStream()
}

export { open } from './file-handle.ts'
import { open } from './file-handle.ts'

/** The node:fs/promises face, also reachable as `fs.promises`. */
export const promises = promiseApi

function toBytes(data: unknown): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data)
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
  throw new TypeError('data must be a string, Buffer, or Uint8Array')
}

function encodingOf(options: unknown): string | undefined {
  if (typeof options === 'string') return options
  if (options && typeof options === 'object') return (options as { encoding?: string }).encoding
  return undefined
}

/** Read a file synchronously; a string when an encoding is given. */
export function readFileSync(path: string | URL, options?: unknown): Buffer | string {
  const target = String(path)
  const encoding = encodingOf(options)
  try {
    const buffer = Buffer.from(fileSystemSync().readFileSync(target))
    return encoding ? buffer.toString(encoding) : buffer
  } catch (err) { normalizeError(err, 'open', target) }
}

/** Write a file synchronously. */
export function writeFileSync(path: string | URL, data: unknown, options?: unknown): void {
  const target = String(path)
  const append = !!(options && typeof options === 'object' && (options as { flag?: string }).flag === 'a')
  const mode = options && typeof options === 'object' ? (options as { mode?: number }).mode : undefined
  try { fileSystemSync().writeFileSync(target, toBytes(data), { append, mode }) }
  catch (err) { normalizeError(err, append ? 'appendFile' : 'open', target) }
}

/** Append synchronously. */
export function appendFileSync(path: string | URL, data: unknown, options?: unknown): void {
  const target = String(path)
  try { fileSystemSync().writeFileSync(target, toBytes(data), { append: true, mode: (options as { mode?: number })?.mode }) }
  catch (err) { normalizeError(err, 'appendFile', target) }
}

/** Node's existsSync: never throws, returns false on any failure. */
export function existsSync(path: string | URL): boolean {
  try { fileSystemSync().accessSync(String(path), constants.F_OK); return true } catch { return false }
}

/** Create a directory synchronously. */
export function mkdirSync(path: string | URL, options?: unknown): string | undefined {
  const target = String(path)
  const recursive = !!(options && typeof options === 'object' && (options as { recursive?: boolean }).recursive)
  try { fileSystemSync().mkdirSync(target, recursive); return recursive ? target : undefined }
  catch (err) { normalizeError(err, 'mkdir', target) }
}

/** Remove a file or, recursively, a tree, synchronously. */
export function rmSync(path: string | URL, options?: unknown): void {
  const target = String(path)
  const opts = (options ?? {}) as { recursive?: boolean; force?: boolean }
  const api = fileSystemSync()
  const removeTree = (current: string): void => {
    if (!api.lstatSync(current).isDirectory()) { api.unlinkSync(current); return }
    for (const entry of api.readdirSync(current)) {
      const child = current + '/' + entry.name
      removeTree(child)
    }
    api.rmdirSync(current)
  }
  try {
    if (opts.recursive) { removeTree(target); return }
    api.unlinkSync(target)
  } catch (err) {
    if (opts.force && (err as { code?: string }).code === 'ENOENT') return
    normalizeError(err, 'unlink', target)
  }
}

/** Remove a file synchronously. */
export function unlinkSync(path: string | URL): void {
  const target = String(path)
  try { fileSystemSync().unlinkSync(target) } catch (err) { normalizeError(err, 'unlink', target) }
}

/** Remove a directory synchronously. */
export function rmdirSync(path: string | URL): void {
  const target = String(path)
  try { fileSystemSync().rmdirSync(target) } catch (err) { normalizeError(err, 'rmdir', target) }
}

/** List a directory synchronously. */
export function readdirSync(path: string | URL, options?: unknown): unknown[] {
  const target = String(path)
  const withFileTypes = !!(options && typeof options === 'object' && (options as { withFileTypes?: boolean }).withFileTypes)
  try {
    const entries = fileSystemSync().readdirSync(target)
    return withFileTypes ? entries : entries.map((entry) => entry.name)
  } catch (err) { normalizeError(err, 'scandir', target) }
}

/** Stat synchronously, with Node's throwIfNoEntry option used by package resolution. */
export function statSync(path: string | URL, options?: { throwIfNoEntry?: boolean; bigint?: boolean }): unknown {
  const target = String(path)
  try { return statsWithOptions(fileSystemSync().statSync(target), options) } catch (err) {
    const error = err as { code?: string }
    if (options?.throwIfNoEntry === false && error.code === 'ENOENT') return undefined
    normalizeError(err, 'stat', target)
  }
}

/** Lstat synchronously. */
export function lstatSync(path: string | URL, options?: { bigint?: boolean }): unknown {
  const target = String(path)
  try { return statsWithOptions(fileSystemSync().lstatSync(target), options) } catch (err) { normalizeError(err, 'lstat', target) }
}

/** Rename synchronously. */
export function renameSync(oldPath: string | URL, newPath: string | URL): void {
  try { fileSystemSync().renameSync(String(oldPath), String(newPath)) }
  catch (err) { normalizeError(err, 'rename', String(oldPath)) }
}

/** Copy synchronously. */
export function copyFileSync(source: string | URL, destination: string | URL): void {
  try { fileSystemSync().copyFileSync(String(source), String(destination)) }
  catch (err) { normalizeError(err, 'copyfile', String(source)) }
}

/** realpath synchronously. */
export function realpathSync(path: string | URL): string {
  const target = String(path)
  try { return fileSystemSync().realpathSync(target) } catch (err) { normalizeError(err, 'realpath', target) }
}

// Node exposes realpathSync.native as an alias of itself. Upstream feature-detects it
// (realModuleDirectory calls realpathSync.native unconditionally on non-packaged
// builds), so the property has to exist or startup dies with "not a function".
;(realpathSync as typeof realpathSync & { native: typeof realpathSync }).native = realpathSync

/** readlink synchronously. */
export function readlinkSync(path: string | URL): string {
  const target = String(path)
  try { return fileSystemSync().readlinkSync(target) } catch (err) { normalizeError(err, 'readlink', target) }
}

/** chmod synchronously. */
export function chmodSync(path: string | URL, mode: number): void {
  const target = String(path)
  try { fileSystemSync().chmodSync(target, mode) } catch (err) { normalizeError(err, 'chmod', target) }
}

/** truncate synchronously. */
export function truncateSync(path: string | URL, length = 0): void {
  const target = String(path)
  try { fileSystemSync().truncateSync(target, length) } catch (err) { normalizeError(err, 'open', target) }
}

/** mkdtemp synchronously. */
export function mkdtempSync(prefix: string): string {
  try { return fileSystemSync().mkdtempSync(String(prefix)) } catch (err) { normalizeError(err, 'mkdtemp', String(prefix)) }
}

/** access synchronously. */
export function accessSync(path: string | URL, mode: number = constants.F_OK): void {
  const target = String(path)
  try { fileSystemSync().accessSync(target, mode) } catch (err) { normalizeError(err, 'access', target) }
}

/** Runtime constructor-shaped compatibility export for packages that import Stats. */
export class Stats {
  size = 0
  mode = 0
  mtimeMs = 0
  atimeMs = 0
  ctimeMs = 0
  birthtimeMs = 0
  isFile(): boolean { return false }
  isDirectory(): boolean { return false }
  isSymbolicLink(): boolean { return false }
}

/** Synchronous descriptor reads are unavailable through the mobile bridge. */
export function readSync(): never { throw fsError('ENOTSUP', 'read') }

/** Synchronous descriptor writes are unavailable through the mobile bridge. */
export function writeSync(): never { throw fsError('ENOTSUP', 'write') }

/** Glob-less enumeration: walk a tree and keep paths whose basename ends with a suffix. */
export function globSync(pattern: string, options?: { cwd?: string }): string[] {
  const cwd = options?.cwd ?? '.'
  const absolutePattern = pattern.startsWith('/')
  const baseDir = absolutePattern ? rootOfPattern(pattern) : cwd
  const suffix = pattern.replace(/^.*[*/]/, '')
  const results: string[] = []
  const walk = (dir: string) => {
    let entries
    try { entries = fileSystemSync().readdirSync(dir) } catch { return }
    for (const entry of entries) {
      const full = dir.replace(/\/+$/, '') + '/' + entry.name
      if (entry.isDirectory) { walk(full); continue }
      if (suffix === '' || entry.name.endsWith(suffix) || containsWildcardFreeMatch(entry.name, suffix)) results.push(full)
    }
  }
  walk(baseDir)
  return results
}

/** The directory portion of an absolute pattern, before the first wildcard. */
function rootOfPattern(pattern: string): string {
  const segments = pattern.split('/')
  const kept: string[] = []
  for (const segment of segments) {
    if (segment === '' ) continue
    if (segment.includes('*')) break
    kept.push(segment)
  }
  return '/' + kept.join('/')
}

/** Whether a name matches a pattern segment that may contain '*'. */
function containsWildcardFreeMatch(name: string, pattern: string): boolean {
  if (!pattern.includes('*')) return name === pattern
  const parts = pattern.split('*')
  let cursor = 0
  for (const part of parts) {
    if (part === '') continue
    const found = name.indexOf(part, cursor)
    if (found < 0) return false
    cursor = found + part.length
  }
  return true
}

/** Watch is not supported on a phone host; failing loudly beats a silent no-op. */
export function watch(): never {
  throw fsError('ENOTSUP', 'watch')
}
export function watchFile(): never { throw fsError('ENOTSUP', 'watchFile') }
export function unwatchFile(): never { throw fsError('ENOTSUP', 'unwatchFile') }

// Node's fs exports the callback/promise API alongside the sync one; upstream relies
// on that (it imports readFile and readFileSync from the same specifier).
export {
  readFile, writeFile, appendFile, mkdir, rmdir, rm, unlink, readdir, stat, lstat,
  rename, copyFile, cp, access, realpath, readlink, symlink, link, chmod, truncate,
  utimes, mkdtemp, opendir,
} from './promises.ts'

export default {
  open, openSync, closeSync, readSync, writeSync, createReadStream, createWriteStream, globSync, Stats, readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, rmSync, unlinkSync,
  rmdirSync, readdirSync, statSync, lstatSync, renameSync, copyFileSync, realpathSync,
  readlinkSync, chmodSync, truncateSync, mkdtempSync, accessSync, promises, constants,
  setFileSystemProvider, hasSyncProvider,
}
