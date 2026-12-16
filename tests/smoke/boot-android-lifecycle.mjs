// Minimal read-only lifecycle trace for the Android DSH profile boot.
import { createTjsFsProvider } from './tjs-fs.mjs'
const tjs = globalThis.tjs
const HOME = '/data/local/tmp/dshm/home'
await tjs.makeDir(HOME, { recursive: true })
await tjs.makeDir(HOME + '/profiles', { recursive: true })
tjs.setImportMap(JSON.parse(new TextDecoder().decode(tjsSync.readFileSync('/data/local/tmp/dshm/import-map.json'))))
const entropy = { randomBytes: (n) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return b } }
const app = await import('./dsh-app.mjs')
app.installEngineGlobals({ entropy })
app.installProcess({ platform: 'linux', arch: 'x86_64', version: 'v20.0.0', cwd: HOME, argv: ['dsh','headless'], env: { DSH_HOME: HOME, HOME, TMPDIR: '/data/local/tmp' }, pid: 1 })
const cordis = await import('@deepseek-ai/cordis')
const appProbe = await import('./dsh-app.mjs')
try {
  const req = appProbe.createRequire('file:///data/local/tmp/dshm/dsh-app.mjs')
  const paths = req.resolve.paths('@deepseek-ai/cordis-plugin-timer')
  console.log('# preflight-like paths ' + JSON.stringify(paths))
  for (const root of paths) {
    const candidate = root + '/@deepseek-ai/cordis-plugin-timer/package.json'
    console.log('# candidate ' + candidate + ' exists=' + appProbe.hostExistsSync(candidate))
  }
} catch (error) { console.log('# require path probe failed: ' + error.message) }
const originalOn = cordis.EventsService.prototype.on
const events = []
cordis.EventsService.prototype.on = function (name, listener, options) {
  if (name === 'loader/entry-init') {
    const wrapped = function (entry) {
      const id = entry && entry.options && entry.options.id
      if (['timer', 'llm', 'session', 'plugin-manager', 'hmr'].includes(id)) console.log('# lifecycle entry-init ' + id + ' disabled=' + entry.disabled + ' raw=' + String(entry.options.disabled))
      return listener.call(this, entry)
    }
    return originalOn.call(this, name, wrapped, options)
  }
  if (name === 'loader/partial-dispose') {
    const wrapped = function (entry, legacy, active) {
      const id = entry && entry.options && entry.options.id
      if (['timer', 'llm', 'session', 'plugin-manager', 'hmr'].includes(id)) console.log('# lifecycle partial-dispose ' + id + ' active=' + active + ' legacyDisabled=' + String(legacy && legacy.disabled) + ' newDisabled=' + String(entry.options.disabled))
      return listener.call(this, entry, legacy, active)
    }
    return originalOn.call(this, name, wrapped, options)
  }
  if (name === 'internal/status') {
    const wrapped = function (fiber, oldState) {
      const entry = fiber && fiber.ctx && fiber.ctx[Symbol.for('cordis.entry')]
      const id = entry && entry.options && entry.options.id
      if (['timer', 'llm', 'session', 'plugin-manager', 'hmr'].includes(id)) console.log('# lifecycle status ' + id + ' ' + oldState + '->' + fiber.state)
      return listener.call(this, fiber, oldState)
    }
    return originalOn.call(this, name, wrapped, options)
  }
  return originalOn.call(this, name, listener, options)
}
const result = await app.boot({ platform: 'linux', arch: 'x86_64', nodeVersion: 'v20.0.0', cwd: HOME, homeDir: HOME, argv: ['dsh','headless'], env: { DSH_HOME: HOME, HOME, TMPDIR: '/data/local/tmp' }, entropy, fsProvider: createTjsFsProvider(), profile: 'headless', args: [] })
const loader = result.ctx.get('loader')
const timer = Array.from(loader.entries()).find((entry) => entry.options.id === 'timer')
console.log('# timer after boot ' + JSON.stringify({ disabled: timer.disabled, option: timer.options.disabled, module: !!timer.moduleNamespace, fiber: !!timer.fiber, events: events.length }))
console.log('# shutdown type ' + typeof result.shutdown + ' keys=' + Object.keys(result.shutdown || {}).join(','))
console.log('# done')
tjs.exit(0)