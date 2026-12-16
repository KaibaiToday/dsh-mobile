/** Node-shaped local storage backed by engine job/reaction contexts when available.
 * Unpatched engines retain synchronous scope only; they never retain a global store
 * until a Promise settles or patch Promise.prototype.then.
 */
interface Slot { readonly version: number; get(): unknown; set(value: unknown): void }
interface Frame { readonly key: object; readonly store: unknown; readonly parent: Frame | undefined }
const native = (globalThis as unknown as { __dshmAsyncContext?: Slot }).__dshmAsyncContext
const slot = native?.version === 1 ? native : undefined
let synchronous: Frame | undefined
function current(): Frame | undefined { return (slot ? slot.get() : synchronous) as Frame | undefined }
function set(frame: Frame | undefined): void { if (slot) slot.set(frame); else synchronous = frame }

/** Preserve independent instance stores while the engine captures immutable frames. */
export class AsyncLocalStorage<T = unknown> {
  #key: object = {}
  /** Restore the caller immediately while descendants retain their own captured scope. */
  run<R, A extends unknown[]>(store: T, callback: (...args: A) => R, ...args: A): R {
    const previous = this.getStore()
    if (Object.is(previous, store)) return callback(...args)
    this.enterWith(store)
    try { return callback(...args) } finally { this.enterWith(previous as T) }
  }
  /** Read this instance's nearest active frame without leaking another instance. */
  getStore(): T | undefined {
    for (let frame = current(); frame; frame = frame.parent) {
      if (frame.key === this.#key) return frame.store as T | undefined
    }
    return undefined
  }
  /** Temporarily hide this instance while keeping other instances visible. */
  exit<R, A extends unknown[]>(callback: (...args: A) => R, ...args: A): R {
    return this.run(undefined as T, callback, ...args)
  }
  /** Attach a store to the current synchronous execution and its future resources. */
  enterWith(store: T): void {
    const frames: Frame[] = []
    for (let frame = current(); frame; frame = frame.parent) if (frame.key !== this.#key) frames.push(frame)
    let parent: Frame | undefined
    for (let index = frames.length - 1; index >= 0; index--) parent = { ...frames[index]!, parent }
    set({ key: this.#key, store, parent })
  }
  /** Detach this execution; already captured jobs keep their Node 24 context snapshot. */
  disable(): void {
    const frames: Frame[] = []
    for (let frame = current(); frame; frame = frame.parent) if (frame.key !== this.#key) frames.push(frame)
    let parent: Frame | undefined
    for (let index = frames.length - 1; index >= 0; index--) parent = { ...frames[index]!, parent }
    set(parent)
  }
}

export interface AsyncLocalStorageStatic { readonly AsyncLocalStorage: typeof AsyncLocalStorage }
/** Hook events are outside the supported harness surface. */
export function createHook(): { enable(): void; disable(): void } { return { enable() {}, disable() {} } }
/** Async resource numeric IDs are outside the supported harness surface. */
export const executionAsyncId = (): number => 0
/** Async resource numeric IDs are outside the supported harness surface. */
export const triggerAsyncId = (): number => 0
export default { AsyncLocalStorage, createHook, executionAsyncId, triggerAsyncId }
