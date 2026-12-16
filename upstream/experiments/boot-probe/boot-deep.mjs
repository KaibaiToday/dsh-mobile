// Depth probe: win32 path flavor + DSH_HOME redirected inside the workspace so the
// host file sandbox permits the profile bootstrap writes.
import { mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createNodeFsProvider } from '../../../tests/smoke/fs-provider-node.mjs'

const base = dirname(fileURLToPath(import.meta.url))
const home = mkdtempSync(join(base, 'home-'))
console.log('DSH home: ' + home)

const app = await import('./dsh-app-win32.mjs')

const zlibProvider = {
  async gzip(data) {
    const s = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))
    return new Uint8Array(await new Response(s).arrayBuffer())
  },
  async gunzip(data) {
    const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(s).arrayBuffer())
  },
  async zstdCompress() { const e = new Error('zstd unavailable'); e.code = 'ENOTSUP'; throw e },
  async zstdDecompress() { const e = new Error('zstd unavailable'); e.code = 'ENOTSUP'; throw e },
}

let stage = 'boot'
try {
  const result = await app.boot({
    platform: 'win32', arch: 'x64', nodeVersion: process.version,
    cwd: process.cwd(), homeDir: home,
    argv: [process.execPath, 'dsh', 'headless'],
    env: { ...process.env, DSH_HOME: home, HOME: home, USERPROFILE: home },
    entropy: { randomBytes: (n) => new Uint8Array(globalThis.crypto.getRandomValues(new Uint8Array(n))) },
    fsProvider: createNodeFsProvider(),
    zlibProvider,
    log: (l) => console.log('[dsh] ' + l),
    profile: 'headless',
    args: [],
  })
  stage = 'shutdown'
  console.log('boot resolved: ' + (result && typeof result) + ' keys=' + (result ? Object.keys(result).join(',') : ''))
  if (result && typeof result.shutdown === 'function') await result.shutdown()
  console.log('BOOT OK')
} catch (error) {
  console.log('FAILED at ' + stage + ': ' + (error && error.message ? error.message : String(error)))
  console.log('code=' + (error && error.code))
  console.log(String(error && error.stack ? error.stack : '').split('\n').slice(0, 16).join('\n'))
  process.exitCode = 1
}
