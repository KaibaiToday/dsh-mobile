/** Preload the staged builtins so `process.getBuiltinModule` can answer synchronously.
 *
 * Node 22.3+ resolves `process.getBuiltinModule(id)` without awaiting anything, and DSH's
 * shipped profile patches rely on exactly that: the agent presets compute their
 * `customSkillDirs` with
 *
 *     process.getBuiltinModule('node:path').join(…,
 *       process.getBuiltinModule('node:module').createRequire(baseUrl).resolve(…), 'skills')
 *
 * This engine's module loader is asynchronous, so the member can only be honest about a
 * module that was already evaluated. The imports therefore happen here, once, during boot,
 * and the namespaces are published for the synchronous lookup. Without them the expression
 * throws `TypeError: not a function`, the `skill-filesystem` row of every preset fails to
 * activate, and an agent silently loses its skill catalog.
 *
 * The list is the `node:` half of the device import map (`packages/host/manifest.json` is the
 * source of truth). A module the layout does not ship is skipped rather than fatal: booting
 * must not depend on the shape of the package tree.
 */
import { registerBuiltinModule } from '@dshm/runtime-txiki'

/** Specifiers the staged layout maps onto `host/*.js`. */
const STAGED_BUILTINS: readonly string[] = [
  'node:assert',
  'node:assert/strict',
  'node:async_hooks',
  'node:buffer',
  'node:child_process',
  'node:console',
  'node:crypto',
  'node:diagnostics_channel',
  'node:dns',
  'node:events',
  'node:fs',
  'node:fs/promises',
  'node:http',
  'node:http2',
  'node:https',
  'node:module',
  'node:net',
  'node:os',
  'node:path',
  'node:path/posix',
  'node:path/win32',
  'node:perf_hooks',
  'node:process',
  'node:querystring',
  'node:readline',
  'node:repl',
  'node:sqlite',
  'node:stream',
  'node:stream/promises',
  'node:stream/web',
  'node:string_decoder',
  'node:timers',
  'node:timers/promises',
  'node:tls',
  'node:tty',
  'node:url',
  'node:util',
  'node:util/types',
  'node:v8',
  'node:vm',
  'node:worker_threads',
  'node:zlib',
]

/**
 * Load one specifier through the device import map.
 *
 * The argument is a variable on purpose: it keeps the bundler from inlining the module, so
 * the namespace is the same instance a staged plugin gets from its own `import`.
 */
function loadBuiltin(specifier: string): Promise<Record<string, unknown>> {
  return import(specifier) as Promise<Record<string, unknown>>
}

/** What the preload managed to publish. */
export interface BuiltinPreloadReport {
  /** Specifiers whose namespace is now reachable through `process.getBuiltinModule`. */
  readonly registered: readonly string[]
  /** Specifiers this layout does not ship, or that failed to evaluate. */
  readonly skipped: readonly string[]
}

/**
 * Evaluate every staged builtin and publish it to `process.getBuiltinModule`.
 * @returns which specifiers were published and which were skipped.
 */
export async function installBuiltinModules(): Promise<BuiltinPreloadReport> {
  const registered: string[] = []
  const skipped: string[] = []
  for (const specifier of STAGED_BUILTINS) {
    try {
      registerBuiltinModule(specifier, await loadBuiltin(specifier))
      registered.push(specifier)
    } catch {
      // A host module that is absent or throws on evaluation stays absent from the
      // registry; its getBuiltinModule call then reports ERR_UNKNOWN_BUILTIN_MODULE,
      // which is the truthful answer.
      skipped.push(specifier)
    }
  }
  return { registered, skipped }
}
