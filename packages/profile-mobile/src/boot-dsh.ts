/** Boot the real DSH bundle under QuickJS.
 *
 * Order matters: engine globals, then process, then the bundle. The bundle captures
 * these at module-evaluation time, so installing them after the import is too late.
 */
import { installEngineGlobals } from '@dshm/runtime-txiki'
import { installProcess } from '@dshm/runtime-txiki'
import { Buffer } from '@dshm/host-buffer'
import { installBuiltinModules } from './builtin-modules.ts'

/** What the native shell must supply to start the harness. */
export interface BootOptions {
  readonly platform: 'android' | 'ios'
  readonly arch: string
  readonly version: string
  readonly cwd: string
  readonly argv: string[]
  readonly env: Record<string, string>
  readonly entropy: { randomBytes(length: number): Uint8Array }
}

/**
 * Install everything a Node-targeting bundle expects, then load it.
 * @param options - platform description from the shell.
 */
export async function bootDsh(options: BootOptions): Promise<unknown> {
  // Buffer must land with the engine globals: the raw DSH bundle references it at
  // module scope, so installing it after the import below would be too late.
  installEngineGlobals({ entropy: { randomBytes: (n) => options.entropy.randomBytes(n) }, buffer: Buffer })
  installProcess({
    platform: options.platform,
    arch: options.arch,
    version: options.version,
    cwd: options.cwd,
    argv: options.argv,
    env: options.env,
    pid: 1,
  })
  // Presets evaluate `!!js process.getBuiltinModule('node:path')…` while the bundle
  // boots, so the namespaces must exist before the import below.
  await installBuiltinModules()
  return import('../../dist-dsh/dsh.mjs')
}
