/** Host implementation of node:timers/promises on top of the WinterTC timers. */

/** Timer source; bare QuickJS has none, txiki.js and Node do. */
export interface TimerSource {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

let injected: TimerSource | undefined

/**
 * Point the promise timer API at a timer implementation.
 * @param source - the timer source, or undefined to fall back to the globals.
 */
export function setTimerSource(source: TimerSource | undefined): void { injected = source }

function timers(): TimerSource {
  if (injected) return injected
  const scope = globalThis as unknown as Partial<TimerSource>
  if (typeof scope.setTimeout !== 'function') {
    throw new Error('timers/promises needs a timer source: pass setTimerSource({ setTimeout, clearTimeout })')
  }
  return {
    setTimeout: (fn, ms) => (scope.setTimeout as (f: () => void, m: number) => unknown).call(globalThis, fn, ms),
    clearTimeout: (handle) => (scope.clearTimeout as (h: unknown) => void).call(globalThis, handle),
  }
}

export interface TimerOptions {
  readonly signal?: AbortSignal
  readonly ref?: boolean
}

function abortError(): Error {
  const e = new Error('The operation was aborted')
  e.name = 'AbortError'
  return e
}

/** Mirror of timers/promises.setTimeout, including AbortSignal rejection. */
export function setTimeout(delay = 1, value?: unknown, options: TimerOptions = {}): Promise<unknown> {
  const { signal, ref } = options
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return }
    const source = timers()
    const id = source.setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(value) }, delay)
    // WinterTC timers have no unref(); the host bridge exposes it when it can.
    const maybeUnref = (id as { unref?: () => void }).unref
    if (ref === false && typeof maybeUnref === 'function') maybeUnref.call(id)
    const onAbort = () => { source.clearTimeout(id); reject(abortError()) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Yield one event-loop turn while preserving value, abort, and ref options. */
export function setImmediate(value?: unknown, options: TimerOptions = {}): Promise<unknown> {
  return setTimeout(0, value, options)
}

/** Mirror of timers/promises.scheduler.wait. */
export const scheduler = {
  wait(delay: number, options: TimerOptions = {}): Promise<void> {
    return setTimeout(delay, undefined, options) as Promise<void>
  },
  async yield(): Promise<void> { await setImmediate() },
}
