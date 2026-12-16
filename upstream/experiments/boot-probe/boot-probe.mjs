// Diagnostic only: same as tests/smoke/boot-dsh.mjs but forces POSIX-style
// home/cwd so the POSIX-only core-path does not mangle a Windows absolute path.
// This measures how far boot gets past the known path bug.
import { createNodeFsProvider } from '../../../tests/smoke/fs-provider-node.mjs'

const app = await import('../../../dist-dsh/dsh-app.mjs')
console.log('exports: ' + Object.keys(app).join(','))

const env = { ...process.env }
delete env.USERPROFILE
delete env.HOMEDRIVE
delete env.HOMEPATH
delete env.APPDATA
delete env.LOCALAPPDATA
env.HOME = '/tmp/dshhome'
env.TMPDIR = '/tmp'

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
    platform: 'linux', arch: 'x64', nodeVersion: process.version,
    cwd: '/', homeDir: '/tmp/dshhome',
    argv: [process.execPath, 'dsh', 'headless'],
    env,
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
  console.log(String(error && error.stack ? error.stack : '').split('\n').slice(0, 14).join('\n'))
  process.exitCode = 1
}
