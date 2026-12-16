// tests/smoke/boot-dsh.mjs - start the harness through the app bundle.
//
// The bundle contains our host modules AND DSH in one module graph, so the provider
// setters configure the very instances DSH imports. Wiring them from outside the
// bundle would target a second copy and silently do nothing.
//
//   node tests/smoke/boot-dsh.mjs
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNodeFsProvider } from './fs-provider-node.mjs'

const home = mkdtempSync(join(tmpdir(), 'dshm-boot-'))
console.log('harness home: ' + home)

const app = await import('../../dist-dsh/dsh-app.mjs')
console.log('app bundle exports: ' + Object.keys(app).join(', '))

const zlibProvider = {
  async gzip(data) {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  },
  async gunzip(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  },
  async zstdCompress() { const e = new Error('zstd unavailable in this desktop smoke'); e.code = 'ENOTSUP'; throw e },
  async zstdDecompress() { const e = new Error('zstd unavailable in this desktop smoke'); e.code = 'ENOTSUP'; throw e },
}

let stage = 'boot'
try {
  const result = await app.boot({
    platform: 'linux',
    arch: 'x64',
    nodeVersion: process.version,
    cwd: process.cwd(),
    homeDir: home,
    argv: [process.execPath, 'dsh', 'headless'],
    env: { ...process.env },
    entropy: { randomBytes: (n) => new Uint8Array(globalThis.crypto.getRandomValues(new Uint8Array(n))) },
    fsProvider: createNodeFsProvider(),
    zlibProvider,
    log: (line) => console.log('[dsh] ' + line),
    profile: 'headless',
    args: [],
  })
  stage = 'shutdown'
  console.log('boot resolved: ' + (result && typeof result))
  if (result && typeof result.shutdown === 'function') await result.shutdown()
  console.log('BOOT OK')
} catch (error) {
  console.log('FAILED at ' + stage + ': ' + (error && error.message ? error.message : String(error)))
  const stack = String(error && error.stack ? error.stack : '').split('\n').slice(0, 10)
  console.log(stack.join('\n'))
  process.exitCode = 1
} finally {
  rmSync(home, { recursive: true, force: true })
}
