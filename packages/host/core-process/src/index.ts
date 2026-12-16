/** Host implementation of node:process.
 *
 * The engine installs the process global before any plugin module evaluates (see
 * @dshm/runtime-txiki), so this module is the *specifier* face of that same object: reading
 * a member here observes the installed values rather than a second, divergent copy.
 *
 * Members are exported as getters because the global is installed after this module is
 * linked — a snapshot at module scope would freeze pre-install values.
 */

interface ProcessGlobal {
  readonly env: Record<string, string>
  readonly argv: string[]
  readonly execArgv: string[]
  readonly versions: Record<string, string>
  readonly platform: string
  readonly arch: string
  readonly pid: number
  title: string
  cwd(): string
  nextTick(fn: (...args: unknown[]) => void, ...args: unknown[]): void
  hrtime: { (previous?: [number, number]): [number, number]; bigint?: () => bigint }
  exit(code?: number): void
  on(event: string, fn: (...args: unknown[]) => void): unknown
  off(event: string, fn: (...args: unknown[]) => void): unknown
  once(event: string, fn: (...args: unknown[]) => void): unknown
  prependListener(event: string, fn: (...args: unknown[]) => void): unknown
  removeListener(event: string, fn: (...args: unknown[]) => void): unknown
  removeAllListeners(event?: string): unknown
  listeners(event: string): ((...args: unknown[]) => void)[]
  listenerCount(event: string): number
  getBuiltinModule(id: string): unknown
  stdout: { write(chunk: string): boolean; isTTY: boolean }
  stderr: { write(chunk: string): boolean; isTTY: boolean }
  stdin: { isTTY: boolean }
}

function global(): ProcessGlobal {
  const scope = globalThis as unknown as { process?: ProcessGlobal }
  if (scope.process === undefined) {
    const err = new Error('node:process was imported before the runtime installed the process global') as Error & { code: string }
    err.code = 'ERR_PROCESS_NOT_INSTALLED'
    throw err
  }
  return scope.process
}

export const env = new Proxy({} as Record<string, string>, {
  get: (_target, key) => global().env[key as string],
  set: (_target, key, value) => { global().env[key as string] = String(value); return true },
  has: (_target, key) => key in global().env,
  ownKeys: () => Reflect.ownKeys(global().env),
  getOwnPropertyDescriptor: (_target, key) => Object.getOwnPropertyDescriptor(global().env, key),
})

export const argv = new Proxy([] as string[], {
  get: (_target, key) => Reflect.get(global().argv, key),
  has: (_target, key) => Reflect.has(global().argv, key),
  ownKeys: () => Reflect.ownKeys(global().argv),
  getOwnPropertyDescriptor: (_target, key) => Object.getOwnPropertyDescriptor(global().argv, key),
})

/** The v8-shaped process facts callers read. */
export const execArgv: string[] = []
export const versions: Record<string, string> = {}
export const platform = 'linux'
export const arch = 'x86_64'
export const pid = 1

/** Working directory: the runtime's cwd, not the engine process's. */
export function cwd(): string { return global().cwd() }

/** Node 22.3+: the namespace of an already-evaluated builtin (see the runtime's preload). */
export function getBuiltinModule(id: string): unknown { return global().getBuiltinModule(id) }

export function nextTick(fn: (...args: unknown[]) => void, ...args: unknown[]): void { global().nextTick(fn, ...args) }

export function hrtime(previous?: [number, number]): [number, number] { return global().hrtime(previous) }
hrtime.bigint = (): bigint => (global().hrtime.bigint ?? (() => 0n))()

export function exit(code?: number): void { global().exit(code) }
export function on(event: string, fn: (...args: unknown[]) => void): unknown { return global().on(event, fn) }
export function off(event: string, fn: (...args: unknown[]) => void): unknown { return global().off(event, fn) }
export function once(event: string, fn: (...args: unknown[]) => void): unknown { return global().once(event, fn) }
export function prependListener(event: string, fn: (...args: unknown[]) => void): unknown { return global().prependListener(event, fn) }
export function removeListener(event: string, fn: (...args: unknown[]) => void): unknown { return global().removeListener(event, fn) }
export function removeAllListeners(event?: string): unknown { return global().removeAllListeners(event) }
export function listeners(event: string): ((...args: unknown[]) => void)[] { return global().listeners(event) }
export function listenerCount(event: string): number { return global().listenerCount(event) }

export const stdout = { write: (chunk: string): boolean => global().stdout.write(chunk), get isTTY(): boolean { return global().stdout.isTTY } }
export const stderr = { write: (chunk: string): boolean => global().stderr.write(chunk), get isTTY(): boolean { return global().stderr.isTTY } }
export const stdin = { get isTTY(): boolean { return global().stdin.isTTY } }

/** The default export is the live process object itself. */
export default new Proxy({} as ProcessGlobal, {
  get: (_target, key) => Reflect.get(global() as object, key),
  has: (_target, key) => Reflect.has(global() as object, key),
  ownKeys: () => Reflect.ownKeys(global() as object),
  getOwnPropertyDescriptor: (_target, key) => Object.getOwnPropertyDescriptor(global() as object, key),
  set: (_target, key, value) => Reflect.set(global() as object, key, value),
})
