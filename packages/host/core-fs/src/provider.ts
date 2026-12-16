/** The filesystem operations node:fs is built on.
 *
 * Node's fs is a thin layer over syscalls; a phone has no POSIX syscalls to call, so
 * the layer is explicit: the native bridge implements this interface (SAF on Android,
 * document-scoped storage on iOS) and node:fs adds Node's semantics on top - error
 * codes, the Stats shape, encoding rules.
 *
 * The async face is mandatory; the sync face is optional, because some bridges can
 * only do asynchronous I/O and calls that need sync should fail loudly rather than
 * silently change semantics.
 */

import { getSharedCapability, setSharedCapability } from '@dshm/shared-capabilities'

/** Node's Stats, limited to the members callers actually branch on. */
export interface StatsLike {
  readonly size: number
  readonly mode: number
  readonly mtimeMs: number
  readonly atimeMs: number
  readonly ctimeMs: number
  readonly birthtimeMs: number
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

/** A directory entry, as readdir returns it with withFileTypes. */
export interface DirentLike {
  readonly name: string
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

/** The asynchronous provider contract. */
export interface FileSystemProvider {
  stat(path: string): Promise<StatsLike>
  lstat(path: string): Promise<StatsLike>
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, data: Uint8Array, options: { append: boolean; mode?: number }): Promise<void>
  readdir(path: string): Promise<DirentLike[]>
  mkdir(path: string, recursive: boolean): Promise<void>
  rmdir(path: string): Promise<void>
  unlink(path: string): Promise<void>
  rename(oldPath: string, newPath: string): Promise<void>
  copyFile(source: string, destination: string): Promise<void>
  realpath(path: string): Promise<string>
  readlink(path: string): Promise<string>
  symlink(target: string, path: string): Promise<void>
  link(existing: string, path: string): Promise<void>
  chmod(path: string, mode: number): Promise<void>
  truncate(path: string, length: number): Promise<void>
  utimes(path: string, atimeMs: number, mtimeMs: number): Promise<void>
  mkdtemp(prefix: string): Promise<string>
  access(path: string, mode: number): Promise<void>
}

/** The synchronous face; a provider may support it or omit it. */
export interface SyncFileSystemProvider {
  statSync(path: string): StatsLike
  lstatSync(path: string): StatsLike
  readFileSync(path: string): Uint8Array
  writeFileSync(path: string, data: Uint8Array, options: { append: boolean; mode?: number }): void
  readdirSync(path: string): DirentLike[]
  mkdirSync(path: string, recursive: boolean): void
  rmdirSync(path: string): void
  unlinkSync(path: string): void
  renameSync(oldPath: string, newPath: string): void
  copyFileSync(source: string, destination: string): void
  realpathSync(path: string): string
  readlinkSync(path: string): string
  chmodSync(path: string, mode: number): void
  truncateSync(path: string, length: number): void
  mkdtempSync(prefix: string): string
  accessSync(path: string, mode: number): void
}

const PROVIDER_KEY = 'host-fs/provider'
function activeProvider(): FileSystemProvider | undefined { return getSharedCapability(PROVIDER_KEY) as FileSystemProvider | undefined }

/**
 * Install the filesystem this module talks to.
 * @param provider - the platform implementation, or undefined to uninstall.
 */
export function setFileSystemProvider(provider: FileSystemProvider | undefined): void { setSharedCapability(PROVIDER_KEY, provider) }

/** The installed provider; throws early instead of failing deep inside a tool. */
export function fileSystem(): FileSystemProvider {
  const active = activeProvider()
  if (!active) {
    // A missing provider is a wiring bug, not an I/O failure: carry a code so the
    // error normalisers pass it through untouched instead of rewriting it to EINVAL.
    const err = new Error('node:fs has no provider: call setFileSystemProvider() during boot') as Error & { code: string }
    err.code = 'ERR_FS_NO_PROVIDER'
    throw err
  }
  return active
}

/** True when the installed provider also implements the synchronous face. */
export function hasSyncProvider(): boolean {
  const active = activeProvider()
  return active !== undefined && typeof (active as Partial<SyncFileSystemProvider>).readFileSync === 'function'
}

/** The sync face of the installed provider; a clear error when absent. */
export function fileSystemSync(): SyncFileSystemProvider {
  const api = fileSystem() as FileSystemProvider & Partial<SyncFileSystemProvider>
  if (typeof api.readFileSync !== 'function') {
    throw new Error('node:fs sync API needs a provider with sync methods (see SyncFileSystemProvider)')
  }
  return api as SyncFileSystemProvider
}
