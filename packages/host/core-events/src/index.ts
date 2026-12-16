/** Host implementation of node:events - only the surface the harness uses. */

import type { EventEmitter } from 'node:events'
export type { EventEmitter, EventEmitterOptions } from 'node:events'

/** Mirror of node:events.once, including the rejection path for 'error'. */
export function once(emitter: unknown, name: string): Promise<unknown[]> {
  const e = emitter as { once?: (n: string, f: (...a: unknown[]) => void) => void; removeListener?: (n: string, f: (...a: unknown[]) => void) => void }
  if (typeof e.once !== 'function') throw new TypeError('emitter.once is not a function')
  return new Promise((resolve, reject) => {
    const onEvent = (...args: unknown[]) => { cleanup(); resolve(args) }
    const onError = (err: unknown) => { cleanup(); reject(err) }
    const cleanup = () => {
      if (typeof e.removeListener !== 'function') return
      e.removeListener(name, onEvent)
      e.removeListener('error', onError)
    }
    e.once(name, onEvent)
    if (name !== 'error') e.once('error', onError)
  })
}

/** Mirror of node:events.addAbortListener. */
export function addAbortListener(signal: AbortSignal, listener: (event: Event) => void): { [Symbol.dispose](): void } {
  if (signal.aborted) {
    queueMicrotask(() => listener(new Event('abort')))
    return { [Symbol.dispose]() {} }
  }
  const wrapped = () => listener(new Event('abort'))
  signal.addEventListener('abort', wrapped, { once: true })
  return { [Symbol.dispose]: () => signal.removeEventListener('abort', wrapped) }
}

/** Minimal EventEmitter used by host packages that construct their own emitters. */
export class Emitter {
  #listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  on(name: string, fn: (...args: unknown[]) => void): this {
    let set = this.#listeners.get(name)
    if (!set) { set = new Set(); this.#listeners.set(name, set) }
    set.add(fn)
    return this
  }
  once(name: string, fn: (...args: unknown[]) => void): this {
    const wrap = (...args: unknown[]) => { this.off(name, wrap); fn(...args) }
    return this.on(name, wrap)
  }
  off(name: string, fn: (...args: unknown[]) => void): this {
    this.#listeners.get(name)?.delete(fn)
    return this
  }
  removeListener(name: string, fn: (...args: unknown[]) => void): this { return this.off(name, fn) }
  emit(name: string, ...args: unknown[]): boolean {
    const set = this.#listeners.get(name)
    if (!set || set.size === 0) return false
    for (const fn of [...set]) fn(...args)
    return true
  }
}

/** Node-compatible constructor name for packages that instantiate EventEmitter. */
export { Emitter as EventEmitter }

/** Node's events.on: an async iterator over the named events. */
export function on(emitter: unknown, name: string): AsyncIterableIterator<unknown[]> {
  const target = emitter as { on: (n: string, f: (...a: unknown[]) => void) => void; off?: (n: string, f: (...a: unknown[]) => void) => void; removeListener?: (n: string, f: (...a: unknown[]) => void) => void }
  const queue: unknown[][] = []
  let resolveNext: ((value: IteratorResult<unknown[]>) => void) | null = null
  let finished = false
  const push = (args: unknown[]) => {
    if (resolveNext !== null) { const resume = resolveNext; resolveNext = null; resume({ value: args, done: false }) }
    else queue.push(args)
  }
  const stop = () => { finished = true; if (resolveNext !== null) { const resume = resolveNext; resolveNext = null; resume({ value: undefined, done: true }) } }
  target.on(name, (...args: unknown[]) => push(args))
  if (name !== 'error') target.on('error', stop)
  const detach = () => (target.off ?? target.removeListener)?.call(target, name, push)
  return {
    [Symbol.asyncIterator]() { return this },
    next(): Promise<IteratorResult<unknown[]>> {
      if (queue.length > 0) return Promise.resolve({ value: queue.shift() as unknown[], done: false })
      if (finished) return Promise.resolve({ value: undefined, done: true })
      return new Promise((resolve) => { resolveNext = resolve })
    },
    return(): Promise<IteratorResult<unknown[]>> { detach(); stop(); return Promise.resolve({ value: undefined, done: true }) },
  }
}

/** node:events' default export is the EventEmitter constructor itself. */
export default Emitter

/** Symbol Node exposes for observing 'error' events without consuming them. */
export const errorMonitor = Symbol.for('nodejs.errorMonitor')

/** Symbol Node uses to mark rejection handlers. */
export const captureRejectionSymbol = Symbol.for('nodejs.rejection')
