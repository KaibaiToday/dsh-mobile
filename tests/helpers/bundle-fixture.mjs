import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))

/** Build sources with host aliases without the captured pipes forbidden by the Windows sandbox. */
export async function bundleFixture(entry, aliases = {}, external = []) {
  const temporaryRoot = join(root, '.probe-tmp')
  mkdirSync(temporaryRoot, { recursive: true })
  const directory = mkdtempSync(join(temporaryRoot, 'dshm-regression-'))
  const output = join(directory, 'fixture.mjs')
  const executable = require.resolve(`@esbuild/${process.platform}-${process.arch}/${process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'}`)
  const defaults = Object.fromEntries(['events', 'buffer', 'stream'].map(name => [
    `@dshm/host-${name}`, resolve(root, `packages/host/core-${name}/src/index.ts`),
  ]))
  const result = spawnSync(executable, [fileURLToPath(entry), '--bundle', '--platform=node', '--format=esm', '--target=es2022',
    `--outfile=${output}`, ...external.map(name => `--external:${name}`), ...Object.entries({ ...defaults, ...aliases }).map(([name, path]) => `--alias:${name}=${resolve(root, path)}`),
  ], { cwd: root, stdio: 'inherit' })
  if (result.error || result.status !== 0) {
    rmSync(directory, { recursive: true, force: true })
    throw result.error ?? new Error('fixture build failed: ' + result.status)
  }
  try { return await import(pathToFileURL(output).href) }
  finally { rmSync(directory, { recursive: true, force: true }) }
}
