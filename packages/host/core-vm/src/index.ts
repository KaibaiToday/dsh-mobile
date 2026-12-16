/** Host implementation of node:vm.
 *
 * The engine runs one JavaScript realm, so a separate `vm.Context` cannot exist: there is
 * no second global object to execute against and no way to confine the code. What upstream
 * actually needs is `runInNewContext`/`runInThisContext` for trusted, self-contained
 * snippets (workflow modules and Cordis host runners), so those run through the same realm
 * with an explicit globals overlay, and anything that depends on real isolation reports
 * ENOTSUP instead of pretending to be sandboxed.
 */

/** Options accepted by the run functions, limited to what the closure passes. */
export interface RunningScriptOptions {
  filename?: string
  lineOffset?: number
  columnOffset?: number
  displayErrors?: boolean
  timeout?: number
  breakOnSigint?: boolean
  contextName?: string
  contextOrigin?: string
  contextCodeGeneration?: unknown
  importModuleDynamically?: unknown
}

/** A compiled script: source plus the filename used in stack traces. */
export class Script {
  readonly #source: string
  readonly filename: string
  constructor(code: string, options?: RunningScriptOptions | string) {
    this.#source = String(code)
    this.filename = typeof options === 'string' ? options : (options?.filename ?? 'evalmachine.<anonymous>')
  }
  /** Execute against the current realm; `context` is accepted for signature compatibility. */
  runInThisContext(_options?: RunningScriptOptions): unknown {
    return evaluate(this.#source, this.filename)
  }
  runInNewContext(contextObject?: Record<string, unknown>, options?: RunningScriptOptions): unknown {
    return evaluate(this.#source, this.filename, contextObject)
  }
  runInContext(contextified?: Record<string, unknown>, options?: RunningScriptOptions): unknown {
    return evaluate(this.#source, this.filename, contextified)
  }
  createCachedData(): Uint8Array {
    return new Uint8Array(0)
  }
}

/**
 * Evaluate source in the current realm.
 *
 * `contextObject` entries become globals for the duration of the call and are restored
 * afterwards, which matches what a caller observes for a synchronous snippet without
 * implying isolation.
 */
function evaluate(source: string, filename: string, contextObject?: Record<string, unknown>): unknown {
  const scope = globalThis as unknown as Record<string, unknown>
  const saved = new Map<string, { value: unknown; existed: boolean }>()
  if (contextObject !== undefined) {
    for (const [key, value] of Object.entries(contextObject)) {
      saved.set(key, { value: scope[key], existed: key in scope })
      scope[key] = value
    }
  }
  try {
    // The source is trusted upstream code (a workflow module or a host runner), so
    // indirect eval with an explicit filename is the honest execution model here.
    const runner = new Function('source', 'filename', 'return (0, eval)(source + "\\n//# sourceURL=" + filename)')
    return runner(source, filename)
  } finally {
    for (const [key, entry] of saved) {
      if (entry.existed) scope[key] = entry.value
      else delete scope[key]
    }
  }
}

/** Run source in the current realm. */
export function runInThisContext(code: string, options?: RunningScriptOptions | string): unknown {
  return evaluate(String(code), typeof options === 'string' ? options : (options?.filename ?? 'evalmachine.<anonymous>'))
}

/** Run source with an explicit globals overlay. */
export function runInNewContext(code: string, contextObject?: Record<string, unknown>, options?: RunningScriptOptions | string): unknown {
  return evaluate(String(code), typeof options === 'string' ? options : (options?.filename ?? 'evalmachine.<anonymous>'), contextObject)
}

/** Run source against an already contextified object. */
export function runInContext(code: string, contextified?: Record<string, unknown>, options?: RunningScriptOptions | string): unknown {
  return runInNewContext(code, contextified, options)
}

/**
 * A separate realm cannot be created here: the engine has one global object, so a script
 * that must not see host state has nowhere to run.
 */
export function createContext(): never {
  const err = new Error('node:vm.createContext is not available on this host: the engine runs a single realm, so isolated contexts cannot be created') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

export function isContext(): boolean { return false }

/** A compiled-function wrapper, matching the shape but executing in this realm. */
export function compileFunction(code: string, _params?: string[], options?: RunningScriptOptions): (...args: unknown[]) => unknown {
  const filename = options?.filename ?? 'evalmachine.<anonymous>'
  const fn = new Function('return (' + String(code) + ')') as () => (...args: unknown[]) => unknown
  const result = fn()
  Object.defineProperty(result, 'name', { value: 'evalmachine', configurable: true })
  Object.defineProperty(result, 'toString', { value: () => 'function evalmachine() { [source: ' + filename + '] }', configurable: true })
  return result
}

export const constants = { USE_MAIN_CONTEXT_DEFAULT_LOADER: 1 }

export default {
  Script, createContext, isContext, runInContext, runInNewContext, runInThisContext,
  compileFunction, constants,
}
