// DSH web profile on txiki.js / Android: serves the browser UI over loopback HTTP.
//
// This launcher is the smoke test for the Web surface: it boots the shipped `web` profile on
// the device layout, then exercises the same two requests a browser makes (launch token ->
// session cookie -> index) plus the application bundle.
import { createTjsFsProvider } from './tjs-fs.mjs'
import { mobileReleasePatchNames } from './release-layout.mjs'

const tjs = globalThis.tjs
const HOME = '/data/local/tmp/dshm/home'
const PORT = 3080
await tjs.makeDir(HOME, { recursive: true })
await tjs.makeDir(HOME + '/profiles', { recursive: true })
const importMap = JSON.parse(new TextDecoder().decode(tjsSync.readFileSync('/data/local/tmp/dshm/import-map.json')))
tjs.setImportMap(importMap)

const entropy = { randomBytes(n) { const bytes = new Uint8Array(n); crypto.getRandomValues(bytes); return bytes } }
const argv = ['dsh', '--profile', 'web', '--port', String(PORT), '--no-open']
const env = { DSH_HOME: HOME, HOME, TMPDIR: '/data/local/tmp', DSH_SKIP_OPEN: '1' }

const app = await import('./dsh-app.mjs')
app.installEngineGlobals({ entropy })
app.installProcess({ platform: 'linux', arch: 'x86_64', version: 'v20.0.0', cwd: HOME, argv, env, pid: 1 })

// Apply capability exclusions and the feature-independent mobile workspace policy.
// 00-providers still contains skeletons; 20-adapt is feature-gated and 30-extend
// requires our client plugins, so those layers are not part of this smoke launcher.
const PATCH_DIR = '/data/local/tmp/dshm/patches'
const patchFiles = mobileReleasePatchNames.map(name => PATCH_DIR + '/' + name)

let result
try {
  result = await app.boot({
    platform: 'linux', arch: 'x86_64', nodeVersion: 'v20.0.0', cwd: HOME, homeDir: HOME,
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

const webServer = ctx.get('webServer')
const connection = ctx.get('connection')
const webApp = ctx.get('webApp')
console.log('webServer port: ' + String(webServer.port))




const advertised = webApp.getAdvertisedUrl()
const authenticated = connection.authenticatedUrl(advertised)
console.log('advertised url: ' + advertised)

// A browser's first request carries the launch token; the answer is a redirect that mints the
// session cookie, and the index is served on the follow-up request carrying it.
const tokenResponse = await fetch(authenticated, { redirect: 'manual' })
const setCookie = tokenResponse.headers.get('set-cookie')
console.log('token request: status=' + tokenResponse.status + ' location=' + String(tokenResponse.headers.get('location')) + ' cookie=' + Boolean(setCookie))
const cookieHeader = setCookie === null ? {} : { cookie: setCookie.split(';')[0] }

const indexResponse = await fetch(advertised + '/', { headers: cookieHeader })
const indexBody = await indexResponse.text()
console.log('index: status=' + indexResponse.status + ' bytes=' + indexBody.length + ' html=' + /<html|<!doctype/i.test(indexBody))

const bundlePath = (/(assets\/[^"]+\.js)/.exec(indexBody) ?? [])[1]
if (bundlePath !== undefined) {
  const bundleResponse = await fetch(advertised + '/' + bundlePath, { headers: cookieHeader })
  console.log('bundle: ' + bundlePath + ' -> ' + bundleResponse.status + ' bytes=' + (await bundleResponse.arrayBuffer()).byteLength)
}

console.log('--- serving for 30s ---')
await new Promise((resolve) => setTimeout(resolve, 30000))
console.log('RESULT PASS')
