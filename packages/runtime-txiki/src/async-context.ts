/** Engine context slot; only the native scheduler can propagate it across await. */
export interface AsyncContextSlot {
  readonly version: number
  get(): unknown
  set(value: unknown): void
}

/** Detect the patched engine without guessing support from Promise.then. */
export function engineAsyncContext(): AsyncContextSlot | undefined {
  const slot = (globalThis as unknown as { __dshmAsyncContext?: AsyncContextSlot }).__dshmAsyncContext
  return slot?.version === 1 && typeof slot.get === 'function' && typeof slot.set === 'function' ? slot : undefined
}
