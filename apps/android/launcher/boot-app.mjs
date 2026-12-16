// DSH web profile inside the Android harness app.
//
// The shell unpacks the staged layout into the app's files directory and starts this script
// with DSHM_BASE pointing at it. Everything the device layout expresses as an absolute
// /data/local/tmp path is rebased onto that directory before the import map is installed, so
// one staging output serves both the adb-driven smoke tests and the packaged app.
import { createTjsFsProvider } from './tjs-fs.mjs'
import { mobileReleasePatchNames } from './release-layout.mjs'
import { createAndroidImageCodec } from './image-codec.mjs'

const tjs = globalThis.tjs
// The engine exposes the environment as tjs.env; there is no global `process` until
// installProcess runs below, so process.env is only reachable on a Node-hosted run.
const ENV = globalThis.process?.env ?? tjs.env ?? {}
const BASE = ENV.DSHM_BASE ?? '/data/local/tmp/dshm'
// MainActivity injects the device ABI; map it to Node's arch spelling. arm64 is the shipping
// target and stays the fallback so a missing env still describes a real device.
const ARCH_NAMES = { 'arm64-v8a': 'arm64', 'armeabi-v7a': 'arm', 'x86_64': 'x64', 'x86': 'ia32' }
const ARCH = ARCH_NAMES[ENV.DSHM_ARCH] ?? 'arm64'
const HOME = BASE + '/home'
const PORT = 3080

await tjs.makeDir(HOME, { recursive: true })
await tjs.makeDir(HOME + '/profiles', { recursive: true })

const decode = (bytes) => new TextDecoder().decode(bytes)
const rawMap = JSON.parse(decode(tjsSync.readFileSync(BASE + '/import-map.json')))
const imports = {}
for (const [specifier, url] of Object.entries(rawMap.imports)) {
  imports[specifier] = String(url)
    .replace('file:///data/local/tmp/dshm/', 'file://' + BASE + '/')
    .replace('file:///data/local/tmp/', 'file://' + BASE + '/')
}
tjs.setImportMap({ imports })
console.log('import-map entries: ' + Object.keys(imports).length + ' base=' + BASE)

const entropy = { randomBytes(n) { const bytes = new Uint8Array(n); crypto.getRandomValues(bytes); return bytes } }
const argv = ['dsh', '--profile', 'web', '--port', String(PORT), '--no-open']
const tmp = BASE + '/tmp'
await tjs.makeDir(tmp, { recursive: true })
const env = { DSH_HOME: HOME, HOME, TMPDIR: tmp, DSH_SKIP_OPEN: '1', DSHM_BASE: BASE, TZ: ENV.TZ || 'UTC' }

const app = await import('./dsh-app.mjs')
app.installEngineGlobals({ entropy })
app.installProcess({ platform: 'linux', arch: ARCH, version: 'v20.0.0', cwd: HOME, argv, env, pid: 1 })
const { installBridge } = await import('@dshm/bridge')
installBridge({
  image: createAndroidImageCodec({ tjs, executable: ENV.DSHM_IMAGE_HELPER ?? '/data/local/tmp/dshm/libdshm_image.so', tempDir: tmp }),
  filePublication: {
    async publishNewFile(source, target) {
      if (typeof tjs.publishNewFile !== 'function') throw Object.assign(new Error('Atomic attachment publication requires a rebuilt mobile engine'), { code: 'ENOTSUP' })
      await tjs.publishNewFile(source, target)
    },
  },
})

const patchFiles = mobileReleasePatchNames.map(name => BASE + '/patches/' + name)
let result
try {
  result = await app.boot({
    platform: 'linux', arch: ARCH, nodeVersion: 'v20.0.0', cwd: HOME, homeDir: HOME,
    argv, env, entropy, fsProvider: createTjsFsProvider(), patchFiles, profile: 'web',
    args: ['--port', String(PORT), '--no-open'],
  })
} catch (bootError) {
  console.log('BOOT FAILED: ' + (bootError && bootError.message))
  process.exit(1)
}

const ctx = result && result.ctx
console.log('root context: ' + Boolean(ctx))
if (!ctx) process.exit(1)
const entries = Array.from(ctx.get('loader').entries())
console.log('entries=' + entries.length + ' imported=' + entries.filter((e) => e.moduleNamespace !== undefined).length + ' disabled=' + entries.filter((e) => e.disabled).length)

// Stay alive: the shell's WebView keeps talking to this server.
await new Promise(() => {})
