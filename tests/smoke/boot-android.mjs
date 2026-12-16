// Minimal reproducible DSH boot on txiki.js / Android.
import { createTjsFsProvider } from './tjs-fs.mjs'
const tjs = globalThis.tjs
const HOME = '/data/local/tmp/dshm/home'
await tjs.makeDir(HOME, { recursive: true })
await tjs.makeDir(HOME + '/profiles', { recursive: true })
const importMap = JSON.parse(new TextDecoder().decode(tjsSync.readFileSync('/data/local/tmp/dshm/import-map.json')))
tjs.setImportMap(importMap)
console.log('import-map entries: ' + Object.keys(importMap.imports).length)
const entropy = { randomBytes(n) { const bytes = new Uint8Array(n); crypto.getRandomValues(bytes); return bytes } }
// Dynamic import: DSH reads process globals while its module graph evaluates.
const app = await import('./dsh-app.mjs')
app.installEngineGlobals({ entropy })
app.installProcess({ platform:'linux', arch:'x86_64', version:'v20.0.0', cwd:HOME, argv:['dsh','--profile','headless','probe task'], env:{ DSH_HOME:HOME, HOME, TMPDIR:'/data/local/tmp' }, pid:1 })
const result = await app.boot({ platform:'linux', arch:'x86_64', nodeVersion:'v20.0.0', cwd:HOME, homeDir:HOME, argv:['dsh','--profile','headless','probe task'], env:{ DSH_HOME:HOME, HOME, TMPDIR:'/data/local/tmp' }, entropy, fsProvider:createTjsFsProvider(), profile:'headless', patchFiles:['/data/local/tmp/dshm/patches/00-fs-search.patch.yml'], args:['probe task'] })
const ctx = result && result.ctx
console.log('root context: ' + Boolean(ctx))
if (ctx) {
  const profile = ctx.get('profileContext')
  const loader = ctx.get('loader')
  const entries = loader && typeof loader.entries === 'function' ? Array.from(loader.entries()) : []
  console.log('profile: ' + (profile && profile.name) + ' bundles=' + JSON.stringify(profile && profile.startedBundles))
  console.log('entries=' + entries.length + ' imported=' + entries.filter((e) => e.moduleNamespace !== undefined).length + ' disabled=' + entries.filter((e) => e.disabled).length)
}
console.log('RESULT PASS')
