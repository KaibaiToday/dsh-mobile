/** Host implementation of node:perf_hooks.
 *
 * Only `performance` is used by the closure. The clock comes from the engine when it
 * has one (tjs and Node do); otherwise a host-injected monotonic source is required,
 * because Date.now() alone cannot measure durations reliably across clock changes.
 */

/** A monotonic clock returning milliseconds since an arbitrary origin. */
export type MonotonicClock = () => number

let injected: MonotonicClock | undefined

/**
 * Install the monotonic clock.
 * @param clock - returns milliseconds; must never go backwards.
 */
export function setMonotonicClock(clock: MonotonicClock | undefined): void { injected = clock }

const enginePerformance = (globalThis as unknown as { performance?: { now?: () => number; timeOrigin?: number } }).performance

function now(): number {
  if (injected) return injected()
  if (enginePerformance && typeof enginePerformance.now === 'function') return enginePerformance.now()
  return Date.now()
}

/** Node's PerformanceEntry, in the subset this host produces. */
export interface PerformanceEntry {
  readonly name: string
  readonly entryType: 'mark' | 'measure'
  readonly startTime: number
  readonly duration: number
}

const marks = new Map<string, number>()
const entries: PerformanceEntry[] = []

const timeOrigin = enginePerformance && typeof enginePerformance.timeOrigin === 'number' ? enginePerformance.timeOrigin : Date.now()

/** The global performance object the harness reads. */
export const performance = {
  now,
  timeOrigin,
  /** Record a timestamp under a name. */
  mark(name: string): PerformanceEntry {
    const at = now()
    marks.set(name, at)
    const entry: PerformanceEntry = { name, entryType: 'mark', startTime: at, duration: 0 }
    entries.push(entry)
    return entry
  },
  /** Measure between two marks (or from timeOrigin) and record the result. */
  measure(name: string, startMark?: string, endMark?: string): PerformanceEntry {
    const start = startMark === undefined ? 0 : (marks.get(startMark) ?? 0)
    const end = endMark === undefined ? now() : (marks.get(endMark) ?? now())
    const entry: PerformanceEntry = { name, entryType: 'measure', startTime: start, duration: end - start }
    entries.push(entry)
    return entry
  },
  /** Entries recorded so far, optionally filtered by type. */
  getEntries(entryType?: string): PerformanceEntry[] {
    return entryType === undefined ? [...entries] : entries.filter((entry) => entry.entryType === entryType)
  },
  getEntriesByName(name: string): PerformanceEntry[] {
    return entries.filter((entry) => entry.name === name)
  },
  clearMarks(name?: string): void { if (name === undefined) marks.clear(); else marks.delete(name) },
  clearMeasures(name?: string): void {
    if (name === undefined) entries.length = 0
    else for (let i = entries.length - 1; i >= 0; i--) if (entries[i].name === name) entries.splice(i, 1)
  },
}

/** Node's perf_hooks.performance === the global performance. */
export const performance_ = performance

/** A no-op observer: the closure never subscribes, so this only has to exist. */
export class PerformanceObserver {
  observe(): void {}
  disconnect(): void {}
  static supportedEntryTypes: string[] = ['mark', 'measure']
}

export default { performance, PerformanceObserver }
