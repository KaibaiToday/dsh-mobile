/** The `process` global a Node-targeting bundle expects to find.
 *
 * Upstream code reads process.env, process.platform, process.cwd(), process.argv and a
 * few stream members. On a phone none of those exist, so they are installed from the
 * platform description rather than invented: the shell tells us the home directory,
 * the platform name and the argv it was launched with.
 */

export interface ProcessInfo {
  readonly platform: 'android' | 'ios' | 'linux' | 'darwin' | 'win32'
  readonly arch: string
  readonly version: string
  readonly cwd: string
  /** The initial working directory; process.cwd() reports it. */
  readonly argv: string[]
  readonly env: Record<string, string>
  readonly pid: number
}

/** Where stdout/stderr writes land; the launcher replaces this. */
let outputSink: ((channel: 'stdout' | 'stderr', text: string) => void) | undefined

/**
 * Route process.stdout / process.stderr writes to a host reporter.
 * @param sink - receives the channel and the written text.
 */
export function setProcessOutputSink(sink: ((channel: 'stdout' | 'stderr', text: string) => void) | undefined): void {
  outputSink = sink
}

function emitOutput(channel: 'stdout' | 'stderr', text: string): void {
  if (outputSink !== undefined) outputSink(channel, text)
}

/**
 * Builtin namespaces already evaluated, keyed by their id without the `node:` prefix.
 *
 * Node answers `process.getBuiltinModule` synchronously, but this engine's module loader is
 * asynchronous, so the only way to answer is to have loaded the module earlier. The launcher
 * does that during boot and publishes the namespaces here.
 */
const builtinNamespaces = new Map<string, unknown>()

/** Strip the `node:` scheme: Node accepts both spellings and they name the same module. */
function builtinId(specifier: string): string {
  return specifier.startsWith('node:') ? specifier.slice(5) : specifier
}

/**
 * Publish an evaluated builtin namespace for `process.getBuiltinModule`.
 * @param specifier - the specifier it is reachable as ('fs' or 'node:fs').
 * @param namespace - the module namespace object.
 */
export function registerBuiltinModule(specifier: string, namespace: unknown): void {
  builtinNamespaces.set(builtinId(specifier), namespace)
}

/** Whether a builtin has been published yet; used by the loader's preload step. */
export function hasBuiltinModule(specifier: string): boolean {
  return builtinNamespaces.has(builtinId(specifier))
}

export interface ProcessShim extends Omit<ProcessInfo, 'cwd'> {
  /** Node's process.cwd(): a function, not a string. */
  cwd(): string
  nextTick(fn: (...args: unknown[]) => void, ...args: unknown[]): void
  exit(code?: number): void
  on(event: string, fn: (...args: unknown[]) => void): ProcessShim
  once(event: string, fn: (...args: unknown[]) => void): ProcessShim
  prependListener(event: string, fn: (...args: unknown[]) => void): ProcessShim
  prependOnceListener(event: string, fn: (...args: unknown[]) => void): ProcessShim
  off(event: string, fn: (...args: unknown[]) => void): ProcessShim
  removeListener(event: string, fn: (...args: unknown[]) => void): ProcessShim
  removeAllListeners(event?: string): ProcessShim
  listeners(event: string): ((...args: unknown[]) => void)[]
  listenerCount(event: string): number
  hrtime: { (): [number, number]; bigint?: () => bigint }
  /** Node's process.execArgv; Cordis reads it to look for --expose-internals. */
  readonly execArgv: string[]
  /**
   * Node 22.3+'s process.getBuiltinModule: the namespace of an already-loaded builtin.
   * Profile patches evaluate `!!js` expressions such as
   * `process.getBuiltinModule('node:path').join(...)` while building entry configs.
   */
  getBuiltinModule(specifier: string): unknown
  /** Node's process.versions; Cordis compares against it. */
  readonly versions: Record<string, string>
  /** Node's process.title; some libraries write it. */
  title: string
  stdout: { write(chunk: string): boolean; isTTY: boolean }
  stderr: { write(chunk: string): boolean; isTTY: boolean }
  /** Commander checks this before deciding whether missing task input is an error. */
  stdin: { isTTY: boolean }
}

/**
 * Build the process object from the platform description.
 * @param info - what the native shell knows about this launch.
 */
export function createProcessShim(info: ProcessInfo): ProcessShim {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const emit = (event: string, ...args: unknown[]) => { for (const fn of [...(listeners.get(event) ?? [])]) fn(...args) }
  const origin = Date.now()

  const shim: ProcessShim = {
    ...info,
    cwd: () => info.cwd,
    nextTick(fn, ...args) { queueMicrotask(() => fn(...args)) },
    exit(code = 0) { emit('exit', code) },
    on(event, fn) {
      let set = listeners.get(event)
      if (!set) { set = new Set(); listeners.set(event, set) }
      set.add(fn)
      return shim
    },
    once(event, fn) { const wrap = (...args: unknown[]) => { listeners.get(event)?.delete(wrap); fn(...args) }; return shim.on(event, wrap) },
    // Node's prepend* variants matter to teardown code that must observe 'exit' before
    // anything else runs; ordering is preserved by inserting at the front.
    prependListener(event, fn) { let set = listeners.get(event); if (!set) { set = new Set(); listeners.set(event, set) } const next = new Set([fn, ...set]); listeners.set(event, next); return shim },
    prependOnceListener(event, fn) { const wrap = (...args: unknown[]) => { listeners.get(event)?.delete(wrap); fn(...args) }; return shim.prependListener(event, wrap) },
    removeListener(event, fn) { listeners.get(event)?.delete(fn); return shim },
    removeAllListeners(event) { if (event === undefined) listeners.clear(); else listeners.delete(event); return shim },
    listeners(event) { return [...(listeners.get(event) ?? [])] },
    listenerCount(event) { return (listeners.get(event) ?? new Set()).size },
    off(event, fn) { listeners.get(event)?.delete(fn); return shim },
    hrtime(previous?: [number, number]): [number, number] {
      const elapsed = Date.now() - origin
      const seconds = Math.floor(elapsed / 1000)
      const nanos = (elapsed % 1000) * 1e6
      const next: [number, number] = [seconds, nanos]
      if (!previous) return next
      let diffSeconds = next[0] - previous[0]
      let diffNanos = next[1] - previous[1]
      if (diffNanos < 0) { diffSeconds -= 1; diffNanos += 1e9 }
      return [diffSeconds, diffNanos]
    },
    // Diagnostics matter: the harness reports disabled plugins through stderr, and a
    // sink that discards writes turns a explained failure into a silent one. Writes
    // go to the host's error reporter, which the launcher wires up.
    stdout: { write: (chunk: string) => { emitOutput('stdout', String(chunk)); return true }, isTTY: Boolean((globalThis as unknown as { tjs?: { stdout?: { isTerminal?: boolean } } }).tjs?.stdout?.isTerminal) },
    stderr: { write: (chunk: string) => { emitOutput('stderr', String(chunk)); return true }, isTTY: Boolean((globalThis as unknown as { tjs?: { stderr?: { isTerminal?: boolean } } }).tjs?.stderr?.isTerminal) },
    stdin: { isTTY: Boolean((globalThis as unknown as { tjs?: { stdin?: { isTerminal?: boolean } } }).tjs?.stdin?.isTerminal) },
    // Cordis calls process.execArgv.includes(...) unconditionally, so an undefined
    // array is not survivable; an empty one is also the truthful answer here.
    execArgv: [],
    // Node's own wording and code, so callers that branch on them keep working; a builtin
    // the launcher did not preload is genuinely absent, not merely unreadable right now.
    getBuiltinModule(specifier: string): unknown {
      const id = builtinId(specifier)
      if (builtinNamespaces.has(id)) return builtinNamespaces.get(id)
      const error = new Error('No such built-in module: ' + specifier) as Error & { code: string }
      error.code = 'ERR_UNKNOWN_BUILTIN_MODULE'
      throw error
    },
    versions: { node: info.version },
    title: 'dsh',
  }
  return shim
}

/**
 * Install the process global (idempotent: an engine that already has one keeps it).
 * @param info - platform description.
 */
export function installProcess(info: ProcessInfo): ProcessShim {
  const scope = globalThis as unknown as { process?: ProcessShim }
  if (scope.process) return scope.process
  const shim = createProcessShim(info)
  scope.process = shim
  return shim
}
