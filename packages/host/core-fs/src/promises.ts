/** node:fs/promises over the installed provider.
 *
 * Node's semantics live here: encoding handling, the Stats/Dirent shapes, recursive
 * mkdir, rm with force/recursive, and the `code` on every error.
 */
import { Buffer } from '@dshm/host-buffer'
import { fileSystem, type DirentLike, type FileSystemProvider } from './provider.ts'
import { constants, fsError, normalizeError, statsWithOptions, type FsError } from './types.ts'

import { open, truncateLength } from './file-handle.ts'
export { open }

export { constants }
export type { FsError }

const provider = (): FileSystemProvider => fileSystem()

/** Resolve Node's overloaded (data, options) pair into bytes + a flags bag. */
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

/** Read a whole file; returns a Buffer, or a string when an encoding is given. */
export async function readFile(path: string | URL, options?: unknown): Promise<Buffer | string> {
  const target = String(path)
  const encoding = encodingOf(options)
  try {
    const bytes = await provider().readFile(target)
    const buffer = Buffer.from(bytes)
    return encoding ? buffer.toString(encoding) : buffer
  } catch (err) { normalizeError(err, 'open', target) }
}

/** Write or append a file. */
export async function writeFile(path: string | URL, data: unknown, options?: unknown): Promise<void> {
  const target = String(path)
  const append = !!(options && typeof options === 'object' && (options as { flag?: string }).flag === 'a')
  const mode = options && typeof options === 'object' ? (options as { mode?: number }).mode : undefined
  try { await provider().writeFile(target, toBytes(data), { append, mode }) }
  catch (err) { normalizeError(err, append ? 'appendFile' : 'open', target) }
}

/** Append to a file, creating it when absent. */
export async function appendFile(path: string | URL, data: unknown, options?: unknown): Promise<void> {
  const target = String(path)
  try { await provider().writeFile(target, toBytes(data), { append: true, mode: (options as { mode?: number })?.mode }) }
  catch (err) { normalizeError(err, 'appendFile', target) }
}

/** Create a directory; recursive makes intermediate levels. */
export async function mkdir(path: string | URL, options?: unknown): Promise<string | undefined> {
  const target = String(path)
  const recursive = !!(options && typeof options === 'object' && (options as { recursive?: boolean }).recursive)
  try {
    await provider().mkdir(target, recursive)
    return recursive ? target : undefined
  } catch (err) { normalizeError(err, 'mkdir', target) }
}

/** Remove a directory. */
export async function rmdir(path: string | URL, options?: unknown): Promise<void> {
  const target = String(path)
  const recursive = !!(options && typeof options === 'object' && (options as { recursive?: boolean }).recursive)
  try { await (recursive ? rm(target, { recursive: true }) : provider().rmdir(target)) }
  catch (err) { normalizeError(err, 'rmdir', target) }
}

/** Remove a file or, with recursive, a whole tree. */
export async function rm(path: string | URL, options?: unknown): Promise<void> {
  const target = String(path)
  const opts = (options ?? {}) as { recursive?: boolean; force?: boolean }
  const api = provider()
  const removeTree = async (current: string): Promise<void> => {
    const info = await api.lstat(current)
    if (!info.isDirectory()) { await api.unlink(current); return }
    for (const entry of await api.readdir(current)) {
      const child = current.endsWith('/') ? current + entry.name : current + '/' + entry.name
      await removeTree(child)
    }
    await api.rmdir(current)
  }
  try {
    if (opts.recursive) { await removeTree(target); return }
    await api.unlink(target)
  } catch (err) {
    if (opts.force && (err as { code?: string }).code === 'ENOENT') return
    normalizeError(err, 'unlink', target)
  }
}

/** Remove a file. */
export async function unlink(path: string | URL): Promise<void> {
  const target = String(path)
  try { await provider().unlink(target) } catch (err) { normalizeError(err, 'unlink', target) }
}

/** List a directory; withFileTypes yields Dirent objects instead of names. */
export async function readdir(path: string | URL, options?: unknown): Promise<string[] | DirentLike[]> {
  const target = String(path)
  const withFileTypes = !!(options && typeof options === 'object' && (options as { withFileTypes?: boolean }).withFileTypes)
  try {
    const entries = await provider().readdir(target)
    return withFileTypes ? entries : entries.map((entry) => entry.name)
  } catch (err) { normalizeError(err, 'scandir', target) }
}

/** Stat a path, following symlinks. */
export async function stat(path: string | URL, options?: { bigint?: boolean }): Promise<unknown> {
  const target = String(path)
  try { return statsWithOptions(await provider().stat(target), options) } catch (err) { normalizeError(err, 'stat', target) }
}

/** Stat a path without following symlinks. */
export async function lstat(path: string | URL, options?: { bigint?: boolean }): Promise<unknown> {
  const target = String(path)
  try { return statsWithOptions(await provider().lstat(target), options) } catch (err) { normalizeError(err, 'lstat', target) }
}

/** Rename or move. */
export async function rename(oldPath: string | URL, newPath: string | URL): Promise<void> {
  try { await provider().rename(String(oldPath), String(newPath)) }
  catch (err) { normalizeError(err, 'rename', String(oldPath)) }
}

/** Copy a file. */
export async function copyFile(source: string | URL, destination: string | URL): Promise<void> {
  try { await provider().copyFile(String(source), String(destination)) }
  catch (err) { normalizeError(err, 'copyfile', String(source)) }
}

/** Recursive copy; directories are recreated and files copied. */
export async function cp(source: string | URL, destination: string | URL, options?: { recursive?: boolean }): Promise<void> {
  const from = String(source)
  const to = String(destination)
  const api = provider()
  const copyTree = async (current: string, target: string): Promise<void> => {
    const stats = await api.stat(current)
    if (stats.isDirectory()) {
      await api.mkdir(target, true)
      for (const entry of await api.readdir(current)) {
        const childSource = current + '/' + entry.name
        const childTarget = target + '/' + entry.name
        if (entry.isDirectory()) await copyTree(childSource, childTarget)
        else await api.copyFile(childSource, childTarget)
      }
      return
    }
    await api.copyFile(current, target)
  }
  try { await copyTree(from, to) } catch (err) { normalizeError(err, 'copyfile', from) }
}

/** Node's access check. */
export async function access(path: string | URL, mode: number = constants.F_OK): Promise<void> {
  const target = String(path)
  try { await provider().access(target, mode) } catch (err) { normalizeError(err, 'access', target) }
}

/** Resolve symlinks. */
export async function realpath(path: string | URL): Promise<string> {
  const target = String(path)
  try { return await provider().realpath(target) } catch (err) { normalizeError(err, 'realpath', target) }
}

/** Read a symlink target. */
export async function readlink(path: string | URL): Promise<string> {
  const target = String(path)
  try { return await provider().readlink(target) } catch (err) { normalizeError(err, 'readlink', target) }
}

/** Create a symlink. */
export async function symlink(target: string | URL, path: string | URL): Promise<void> {
  try { await provider().symlink(String(target), String(path)) }
  catch (err) { normalizeError(err, 'symlink', String(path)) }
}

/** Hard link. */
export async function link(existingPath: string | URL, newPath: string | URL): Promise<void> {
  try { await provider().link(String(existingPath), String(newPath)) }
  catch (err) { normalizeError(err, 'link', String(existingPath)) }
}

/** Change permissions. */
export async function chmod(path: string | URL, mode: number): Promise<void> {
  const target = String(path)
  try { await provider().chmod(target, mode) } catch (err) { normalizeError(err, 'chmod', target) }
}

/** Truncate or extend a file. */
export async function truncate(path: string | URL, length = 0): Promise<void> {
  const target = String(path)
  const size = truncateLength(length)
  try { await provider().truncate(target, size) } catch (err) { normalizeError(err, 'open', target) }
}

/** Set access and modification times (seconds, as Node takes them). */
export async function utimes(path: string | URL, atime: number, mtime: number): Promise<void> {
  const target = String(path)
  try { await provider().utimes(target, atime * 1000, mtime * 1000) }
  catch (err) { normalizeError(err, 'utime', target) }
}

/** Create a uniquely named temporary directory. */
export async function mkdtemp(prefix: string): Promise<string> {
  try { return await provider().mkdtemp(String(prefix)) }
  catch (err) { normalizeError(err, 'mkdtemp', String(prefix)) }
}

/** Opendir: an async iterator over directory entries, as Node returns. */
export async function opendir(path: string | URL): Promise<{ path: string; read(): Promise<DirentLike | null>; close(): Promise<void>; [Symbol.asyncIterator](): AsyncIterator<DirentLike> }> {
  const target = String(path)
  let entries: DirentLike[]
  try { entries = await provider().readdir(target) } catch (err) { normalizeError(err, 'opendir', target) }
  let index = 0
  const dir = {
    path: target,
    async read(): Promise<DirentLike | null> { return index < entries.length ? entries[index++] : null },
    async close(): Promise<void> {},
    [Symbol.asyncIterator](): AsyncIterator<DirentLike> {
      return {
        async next() { return index < entries.length ? { value: entries[index++], done: false } : { value: undefined, done: true } },
      }
    },
  }
  return dir
}

export default {
  readFile, writeFile, appendFile, mkdir, rmdir, rm, unlink, readdir, stat, lstat,
  rename, copyFile, cp, access, realpath, readlink, symlink, link, chmod, truncate,
  utimes, mkdtemp, opendir, open, constants,
}

/**
 * Node's \`fs.realpath.native\` is a callback-style function even on the promises surface.
 * Upstream promisifies it, so expose that shape rather than a promise-returning one.
 */
function realpathNative(path: string | URL, optionsOrCallback: unknown, maybeCallback?: unknown): void {
  const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback) as (err: Error | null, resolved?: string) => void
  void realpath(path).then((resolved) => callback(null, resolved), (error: Error) => callback(error))
}

// The function object carries .native the way Node's does.
;(realpath as unknown as { native: typeof realpathNative }).native = realpathNative
export { realpathNative as realpathNativeImpl }
