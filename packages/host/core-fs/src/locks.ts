interface LockHandle { tryLockExclusive?(): void | Promise<void> }
import { getSharedCapability, setSharedCapability } from '@dshm/shared-capabilities'
const key = 'host-fs/lock-handles'
const existing = getSharedCapability(key) as Map<number, LockHandle> | undefined
const handles = existing ?? new Map<number, LockHandle>()
if (!existing) setSharedCapability(key, handles)

/** Keep descriptor ownership tied to the opened native handle, never a path-based fake lock. */
export function registerLockHandle(fd: number, handle: LockHandle): void { handles.set(fd, handle) }

/** Forget closed descriptors so an fd recycled by the OS cannot reach an old handle. */
export function unregisterLockHandle(fd: number): void { handles.delete(fd) }

/** Acquire the kernel lock used by JSONL write leases without loading Node native addons. */
export async function tryLockExclusive(fd: number): Promise<void> {
  const handle = handles.get(fd)
  if (!handle) throw Object.assign(new Error('flock: unknown or closed descriptor'), { code: 'EBADF', syscall: 'flock' })
  if (!handle.tryLockExclusive) throw Object.assign(new Error('flock: rebuild the mobile engine with descriptor locking support'), { code: 'ENOTSUP', syscall: 'flock' })
  await handle.tryLockExclusive()
}
