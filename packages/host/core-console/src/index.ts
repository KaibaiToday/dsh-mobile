/** Host implementation of node:console.
 *
 * The harness logs through console; on a phone those lines belong in the native log
 * (logcat / os_log), so the sink is injectable instead of hardcoded to stdout.
 */
import { inspect } from '@dshm/host-util'

export interface ConsoleSink {
  write(line: string): void
}

let sink: ConsoleSink = { write: (line) => { const engineConsole = (globalThis as unknown as { console?: { log?: (s: string) => void } }).console; if (engineConsole?.log) engineConsole.log(line) } }

/**
 * Route console output somewhere platform-specific.
 * @param next - the sink, e.g. one that forwards to logcat.
 */
export function setConsoleSink(next: ConsoleSink): void { sink = next }

function formatArgs(args: unknown[]): string {
  return args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' ')
}

export const console = {
  log: (...args: unknown[]): void => sink.write(formatArgs(args)),
  info: (...args: unknown[]): void => sink.write(formatArgs(args)),
  warn: (...args: unknown[]): void => sink.write(formatArgs(args)),
  error: (...args: unknown[]): void => sink.write(formatArgs(args)),
  debug: (...args: unknown[]): void => sink.write(formatArgs(args)),
  trace: (...args: unknown[]): void => sink.write('Trace: ' + formatArgs(args)),
  dir: (value: unknown): void => sink.write(inspect(value)),
  time: (label: string): void => { timers.set(label, Date.now()) },
  timeEnd: (label: string): void => {
    const started = timers.get(label)
    if (started !== undefined) sink.write(label + ': ' + (Date.now() - started) + 'ms')
    timers.delete(label)
  },
  assert: (condition: unknown, ...args: unknown[]): void => {
    if (!condition) sink.write('Assertion failed' + (args.length ? ': ' + formatArgs(args) : ''))
  },
  group: (): void => {},
  groupEnd: (): void => {},
}

const timers = new Map<string, number>()

export default console
