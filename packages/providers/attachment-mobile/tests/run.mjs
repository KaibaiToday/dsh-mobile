import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const output = fileURLToPath(new URL('./.provider-test.mjs', import.meta.url))
try {
  await build({ entryPoints: [fileURLToPath(new URL('./provider.test.ts', import.meta.url))], outfile: output, bundle: true, platform: 'node', format: 'esm', packages: 'external', alias: {
    '@dshm/bridge': fileURLToPath(new URL('../../../bridge/src/index.ts', import.meta.url)),
    '@dshm/bridge/image': fileURLToPath(new URL('../../../bridge/src/image.ts', import.meta.url)),
  } })
  const result = spawnSync(process.execPath, ['--test', output], { stdio: 'inherit' })
  process.exitCode = result.status ?? 1
} finally { await rm(output, { force: true }) }
