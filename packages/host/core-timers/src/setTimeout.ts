/** Host implementation of node:timers.setTimeout with a Node-shaped Timeout handle. */

export interface TimeoutHandle {
  ref(): TimeoutHandle
  unref(): TimeoutHandle
  hasRef(): boolean
  refresh(): TimeoutHandle
  [Symbol.toPrimitive](): number
}

/** Wrap the platform timer so callers can call .unref() as upstream does. */
export function setTimeout(fn: (...args: unknown[]) => void, delay = 1, ...args: unknown[]): TimeoutHandle {
  const id = globalThis.setTimeout(fn, delay, ...args)
  let ref = true
  const handle: TimeoutHandle = {
    ref() { ref = true; return handle },
    unref() { ref = false; return handle },
    hasRef() { return ref },
    refresh() { return handle },
    [Symbol.toPrimitive]() { return Number(id) },
  }
  return handle
}
