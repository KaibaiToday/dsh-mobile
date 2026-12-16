/** Shared node:fs error helpers. */

/** An Error carrying Node's `code`, so `err.code === 'ENOENT'` keeps working. */
export interface FsError extends Error {
  code: string
  errno: number
  syscall: string
  path?: string
  dest?: string
}

const MESSAGES: Record<string, string> = {
  ENOENT: 'no such file or directory',
  EEXIST: 'file already exists',
  ENOTDIR: 'not a directory',
  EISDIR: 'illegal operation on a directory',
  EACCES: 'permission denied',
  EPERM: 'operation not permitted',
  ENOTEMPTY: 'directory not empty',
  EINVAL: 'invalid argument',
  ELOOP: 'too many symbolic links encountered',
  ENOSPC: 'no space left on device',
  EBUSY: 'resource busy or locked',
  ENOTSUP: 'operation not supported',
}

/**
 * Build an Error shaped like Node's fs errors.
 * @param code - Node error code, e.g. ENOENT.
 * @param syscall - operation name Node would report.
 * @param target - offending path.
 */
export function fsError(code: string, syscall: string, target?: string): FsError {
  const reason = MESSAGES[code] ?? 'unknown error'
  const suffix = target === undefined ? '' : ', ' + syscall + " '" + target + "'"
  const err = new Error(code + ': ' + reason + suffix) as FsError
  err.code = code
  err.errno = 0
  err.syscall = syscall
  if (target !== undefined) err.path = target
  return err
}

/** Re-throw anything that is not already an fs error, tagging it with a code. */
export function normalizeError(error: unknown, syscall: string, target?: string): never {
  if (error && typeof error === 'object' && typeof (error as FsError).code === 'string') throw error
  throw fsError('EINVAL', syscall, target)
}

/** Project provider metadata to Node's requested numeric face for filesystem consumers. */
export function statsWithOptions(info: unknown, options?: { bigint?: boolean }): unknown {
  if (!options?.bigint || info === null || typeof info !== 'object') return info
  const source = info as Record<string, unknown>
  const result: Record<string, unknown> = { ...source }
  for (const key of ['dev', 'ino', 'mode', 'nlink', 'uid', 'gid', 'rdev', 'size', 'blksize', 'blocks', 'atimeMs', 'mtimeMs', 'ctimeMs', 'birthtimeMs']) {
    const value = source[key]
    result[key] = typeof value === 'bigint' ? value : BigInt(Math.trunc(typeof value === 'number' ? value : 0))
  }
  for (const name of ['atime', 'mtime', 'ctime', 'birthtime']) {
    const value = source[name + 'Ns']
    result[name + 'Ns'] = typeof value === 'bigint' ? value : BigInt(Math.trunc(Number(source[name + 'Ms'] ?? 0) * 1e6))
  }
  for (const method of ['isFile', 'isDirectory', 'isSymbolicLink']) {
    const value = source[method]
    if (typeof value === 'function') result[method] = value.bind(info)
  }
  return result
}

/** Node's fs.constants, limited to the flags this port honours. */
export const constants = {
  F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1,
  O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024,
} as const
