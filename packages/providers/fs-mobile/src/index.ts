/** Mobile ctx.fs provider: Android SAF / iOS document-scoped storage.
 *
 * Implements the @deepseek-ai/dsh-fs Service Definition and nothing else.
 * Consumers (tool-fs, tool-fs-search, the session log) are untouched.
 */
import { bridge } from '@dshm/bridge'

export interface FsProviderConfig {
  /** SAF tree or iOS bookmark granted at first launch. */
  readonly roots: readonly string[]
  /** Directory inside the app sandbox used for $DSH_HOME. */
  readonly homeDir: string
}

export const name = 'fs-mobile'

/** The provider is a plain object; registration happens in the profile patch. */
export function createFsProvider(config: FsProviderConfig) {
  const native = bridge()
  return {
    roots: () => native.fs.listRoots(),
    stat: (uri: string) => native.fs.stat(uri),
    readFile: (uri: string) => native.fs.readFile(uri),
    writeFile: (uri: string, bytes: Uint8Array) => native.fs.writeFile(uri, bytes),
    readdir: (uri: string) => native.fs.readdir(uri),
    mkdir: (uri: string, recursive: boolean) => native.fs.mkdir(uri, recursive),
    remove: (uri: string, recursive: boolean) => native.fs.remove(uri, recursive),
    rename: (from: string, to: string) => native.fs.rename(from, to),
    watch: (uri: string, cb: (e: { kind: 'change' | 'rename'; uri: string }) => void) => native.fs.watch(uri, cb),
    readonly homeDir: config.homeDir,
  }
}

export type FsProvider = ReturnType<typeof createFsProvider>
