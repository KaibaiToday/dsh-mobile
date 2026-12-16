/** The single bundle entry: host globals, providers, then DSH itself.
 *
 * Everything must live in ONE module graph. Providers are module-level singletons
 * (setFileSystemProvider and friends), so wiring them from outside the bundle would
 * set a different copy of the module than the one DSH imports - the setter would be
 * called on an instance nobody reads. Bundling this file together with DSH is what
 * makes the instances identical.
 *
 * Order matters too: the bundle's modules capture `process`, `Buffer` and timers at
 * evaluation time, so globals go in before the DSH import.
 */
import { installEngineGlobals, installIntl, installNodeGlobals, installProcess } from '@dshm/runtime-txiki'
import { Buffer } from '@dshm/host-buffer'
import { installBuiltinModules } from './builtin-modules.ts'

// Re-exported so a launcher can install the globals BEFORE this module's DSH import
// is evaluated: the bundle reads process/platform during module evaluation.
export { installEngineGlobals, installIntl, installNodeGlobals, installProcess }
export { installBuiltinModules } from './builtin-modules.ts'
import { setFileSystemProvider, hasSyncProvider } from '@dshm/host-fs'
export { setFileSystemProvider } from '@dshm/host-fs'
// Re-exported for launchers that must diagnose resolution failures themselves.
export { createRequire, resolveSpecifier, nodeModulePaths, traceSpecifier } from '@dshm/host-module'
export { resolvePaths } from '@dshm/host-module'
export { statSync as hostStatSync, existsSync as hostExistsSync, accessSync as hostAccessSync, readFileSync as hostReadFileSync } from '@dshm/host-fs'
import { setEntropySource } from '@dshm/host-crypto'
import { setZlibProvider } from '@dshm/host-zlib'
import { setSqliteProvider } from '@dshm/host-sqlite'
import { setSystemInfoProvider } from '@dshm/host-os'
import { setMonotonicClock } from '@dshm/host-perf'
import { setConsoleSink } from '@dshm/host-console'

/** Optional read-only lifecycle reporter installed during host preparation. */
let lifecycleObserver: ((event: string, payload: unknown, previous?: unknown) => void) | undefined

/** Install a temporary lifecycle observer before runProfile mounts profile entries. */
export function setLifecycleObserver(observer: typeof lifecycleObserver): void {
  lifecycleObserver = observer
}

/** Everything the native shell must hand over to start the harness. */
export interface MobileBootOptions {
  /**
   * The Node platform name to report. Android must be 'linux': DSH validates
   * process.platform against Node's own four names, and Android is Linux at the
   * syscall level - 'android' is rejected as an unsupported bundle platform.
   */
  readonly platform: 'android' | 'ios' | 'linux' | 'darwin' | 'win32'
  readonly arch: string
  readonly nodeVersion: string
  readonly cwd: string
  readonly homeDir: string
  readonly argv: readonly string[]
  readonly env: Record<string, string>
  /** Platform randomness; required - there is no fallback by design. */
  readonly entropy: { randomBytes(length: number): Uint8Array }
  /** Platform filesystem (SAF / document storage), or a desktop adapter for tests. */
  readonly fsProvider: unknown
  /** Platform compression (zlib + zstd). */
  readonly zlibProvider?: unknown
  /** Platform SQLite binding, when the build includes full-text session search. */
  readonly sqliteProvider?: unknown
  /** Where console output goes on this platform (logcat / os_log). */
  readonly log?: (line: string) => void
  /** Profile to boot; defaults to the mobile composition. */
  readonly profile?: string
  /** Extra --patch overlay paths, applied after the profile's own layers. */
  readonly patchFiles?: readonly string[]
  /** Arguments handed to the mounted application. */
  readonly args?: readonly string[]
  /**
   * Directory holding the shipped `node_modules` layout. DSH resolves profile
   * bundles with Node's CommonJS search, so the directory structure has to exist
   * on disk rather than only inside the bundle.
   */
  readonly installRoot?: string
}

/**
 * Wire every provider, install the Node-shaped globals, then boot DSH.
 * @param options - platform description and the capabilities it provides.
 * @returns whatever runProfile settles with (root context plus shutdown).
 */
export async function boot(options: MobileBootOptions): Promise<unknown> {
  // 0. Intl before anything else: @js-temporal/polyfill reads it while its module evaluates.
  // The device time zone arrives through the shell's environment; without it the polyfill
  // falls back to UTC so resolvedOptions().timeZone is never undefined.
  await installIntl({ timeZone: options.env.TZ || undefined })

  // 1. globals first: the bundle captures them during module evaluation. Buffer
  // goes in at the engine stage: staged plugin packages touch it at module scope,
  // before anything else gets a chance to run.
  installEngineGlobals({ entropy: { randomBytes: (length) => options.entropy.randomBytes(length) }, buffer: Buffer })
  // setImmediate is a Node-shaped global the harness assumes; without it,
  // deferred work in Cordis never runs.
  installNodeGlobals()
  installProcess({
    platform: options.platform as 'linux',
    arch: options.arch,
    version: options.nodeVersion,
    cwd: options.cwd,
    argv: [...options.argv],
    env: { ...options.env, DSH_HOME: options.homeDir },
    pid: 1,
  })
  // process.getBuiltinModule answers synchronously, so its modules have to be evaluated
  // before any profile patch is parsed - the shipped presets compute config values with it.
  await installBuiltinModules()

  // 2. providers, all in the same module graph as DSH below.
  setFileSystemProvider(options.fsProvider as never)
  setEntropySource({ randomBytes: (length) => options.entropy.randomBytes(length) })
  if (options.zlibProvider) setZlibProvider(options.zlibProvider as never)
  if (options.sqliteProvider) setSqliteProvider(options.sqliteProvider as never)
  setSystemInfoProvider(() => ({
    platform: options.platform,
    arch: options.arch,
    release: options.nodeVersion,
    hostname: 'mobile',
    homedir: options.homeDir,
    tmpdir: options.homeDir,
    totalmem: 0,
    cpus: 4,
  }))
  setMonotonicClock(() => Date.now())
  if (options.log) setConsoleSink({ write: options.log })

  // 3. DSH itself, in the same graph - so it sees exactly what we just configured.
  const { runProfile } = await import('@deepseek-ai/dsh/profile-boot')
  const { createLaunchEnvironmentSnapshot } = await import('@deepseek-ai/dsh-launch-environment')
  const environment = createLaunchEnvironmentSnapshot([
    { source: 'process', values: { ...options.env, DSH_HOME: options.homeDir } },
  ])

  return runProfile({
    environment,
    profile: options.profile ?? 'headless',
    patchFiles: [...(options.patchFiles ?? [])],
    args: [...(options.args ?? [])],
  })
}
