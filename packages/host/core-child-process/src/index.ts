import { Emitter } from '@dshm/host-events'
import { Buffer } from '@dshm/host-buffer'

/** Unavailable process execution must settle asynchronously so callers never retain a pending operation. */
export class ChildProcess extends Emitter {
  readonly pid = undefined
  readonly exitCode = null
  readonly signalCode = null
  readonly killed = false
  readonly stdin = null
  readonly stdout = null
  readonly stderr = null
  readonly spawnfile = ''
  readonly spawnargs: string[] = []
  readonly connected = false
  kill(): boolean { return false }
  ref(): this { return this }
  unref(): this { return this }
  disconnect(): void {}
  send(): boolean { return false }

  override emit(name: string, ...args: unknown[]): boolean {
    const handled = super.emit(name, ...args)
    // The shared lightweight Emitter does not implement Node's unhandled-error rule.
    if (name === 'error' && !handled) throw args[0]
    return handled
  }
}

type Output = string | Buffer
type Callback = (error: Error & { code: string }, stdout: Output, stderr: Output) => void

function failure(operation: string): Error & { code: string } {
  return Object.assign(new Error('node:child_process.' + operation + ' is not available on this host: process execution requires a platform provider'), { code: 'ENOTSUP' })
}

function aborted(signal: AbortSignal): Error & { code: string } {
  return Object.assign(new Error('The operation was aborted', { cause: signal.reason }), { name: 'AbortError', code: 'ABORT_ERR' })
}

function optionsOf(args: unknown[]): { signal?: AbortSignal; encoding?: unknown } {
  for (const value of args) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return value as { signal?: AbortSignal; encoding?: unknown }
    }
  }
  return {}
}

function unavailable(operation: string, args: unknown[], acceptsCallback: boolean): ChildProcess {
  const child = new ChildProcess()
  const options = optionsOf(args)
  const last = args[args.length - 1]
  const callback = acceptsCallback && typeof last === 'function' ? last as Callback : undefined
  const empty = options.encoding === 'buffer' || options.encoding === null ? Buffer.alloc(0) : ''
  // execFile/exec callbacks consume the process error just as Node's internal listener does.
  if (callback !== undefined) child.once('error', (error) => callback(error as Error & { code: string }, empty, empty))
  // No native process exists: settle in the next microtask, inspecting the signal then.
  // This covers an already-aborted signal and immediate cancellation without installing a
  // listener that can outlive the failed operation or report a second error later.
  queueMicrotask(() => {
    child.emit('error', options.signal?.aborted ? aborted(options.signal) : failure(operation))
    child.emit('close', -1, null)
  })
  return child
}

/** Report unsupported spawning after consumers have attached their error and close listeners. */
export function spawn(_command?: unknown, ...args: unknown[]): ChildProcess { return unavailable('spawn', args, false) }

/** Settle callback-based native integrations instead of leaving their promises pending forever. */
export function execFile(_file?: unknown, ...args: unknown[]): ChildProcess { return unavailable('execFile', args, true) }

/** Settle unsupported shell execution with the same asynchronous failure contract as execFile. */
export function exec(_command?: unknown, ...args: unknown[]): ChildProcess { return unavailable('exec', args, true) }

/** Synchronous execution cannot defer its capability failure. */
export function spawnSync(): never { throw failure('spawnSync') }
/** Synchronous file execution cannot defer its capability failure. */
export function execFileSync(): never { throw failure('execFileSync') }
/** Synchronous shell execution cannot defer its capability failure. */
export function execSync(): never { throw failure('execSync') }

export default { spawn, execFile, exec, spawnSync, execFileSync, execSync, ChildProcess }
