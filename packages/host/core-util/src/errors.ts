/** util.getSystemErrorName / getSystemErrorMessage over a POSIX errno table. */

import { constants } from '../../core-os/src/constants.ts'

const MESSAGES: Record<string, string> = {
  EPERM: 'operation not permitted',
  ENOENT: 'no such file or directory',
  ESRCH: 'no such process',
  EINTR: 'interrupted system call',
  EIO: 'i/o error',
  EAGAIN: 'resource temporarily unavailable',
  ENOMEM: 'not enough memory',
  EACCES: 'permission denied',
  EBUSY: 'resource busy or locked',
  EEXIST: 'file already exists',
  EXDEV: 'cross-device link not permitted',
  ENOTDIR: 'not a directory',
  EISDIR: 'illegal operation on a directory',
  EINVAL: 'invalid argument',
  ENFILE: 'file table overflow',
  EMFILE: 'too many open files',
  ENOSPC: 'no space left on device',
  EPIPE: 'broken pipe',
  ENAMETOOLONG: 'name too long',
  ENOSYS: 'function not implemented',
  ENOTEMPTY: 'directory not empty',
  ELOOP: 'too many symbolic links encountered',
}

/**
 * Map an errno number to its symbolic name.
 * @param err - negative or positive errno, as Node accepts both.
 */
export function getSystemErrorName(err: number): string {
  const code = Math.abs(err)
  for (const [name, value] of Object.entries(constants.errno)) if (value === code) return name
  return 'Unknown system error ' + code
}

/** Node's human message for an errno, e.g. 'no such file or directory'. */
export function getSystemErrorMessage(err: number): string {
  const name = getSystemErrorName(err)
  return MESSAGES[name] ?? (name.startsWith('Unknown') ? name : 'unknown error')
}

/** Node exposes the raw map as [name, message] pairs. */
export function getSystemErrorMap(): Map<number, [string, string]> {
  const map = new Map<number, [string, string]>()
  for (const [name, value] of Object.entries(constants.errno)) {
    map.set(value, [name, MESSAGES[name] ?? 'unknown error'])
  }
  return map
}
