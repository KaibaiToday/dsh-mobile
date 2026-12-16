export * from './setTimeout.ts'
export { setTimeout, scheduler, setTimerSource, type TimerSource, type TimerOptions } from './promises.ts'

/** Node's setImmediate runs after the current macrotask; a microtask is the closest fit. */
export function setImmediate(callback: (...args: unknown[]) => void, ...args: unknown[]): { unref(): void } {
  queueMicrotask(() => callback(...args))
  return { unref() {} }
}

export function clearImmediate(): void {}
