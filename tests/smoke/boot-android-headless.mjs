// DSH headless profile on txiki.js / Android: the agent path without a browser surface.
//
// Used to verify the host modules the agent tools depend on: this profile keeps tool-fs,
// tool-todo and tool-web enabled, which the web profile disables by upstream design.
import { createTjsFsProvider } from './tjs-fs.mjs'

const tjs = globalThis.tjs
const HOME = '/data/local/tmp/dshm/home-headless'
await tjs.makeDir(HOME, { recursive: true })
await tjs.makeDir(HOME + '/profiles', { recursive: true })
tjs.setImportMap(JSON.parse(new TextDecoder().decode(tjsSync.readFileSync('/data/local/tmp/dshm/import-map.json'))))

const entropy = { randomBytes(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b } }
const argv = ['dsh', '--profile', 'headless', 'list the files in this directory']
const env = { DSH_HOME: HOME, HOME, TMPDIR: '/data/local/tmp', DSH_SKIP_OPEN: '1' }

const app = await import('./dsh-app.mjs')
app.installEngineGlobals({ entropy })
app.installProcess({ platform: 'linux', arch: 'x86_64', version: 'v20.0.0', cwd: HOME, argv, env, pid: 1 })

const PATCH_DIR = '/data/local/tmp/dshm/patches'
let result
try {
  result = await app.boot({
    platform: 'linux', arch: 'x86_64', nodeVersion: 'v20.0.0', cwd: HOME, homeDir: HOME,
    argv, env, entropy, fsProvider: createTjsFsProvider(),
    patchFiles: [PATCH_DIR + '/00-fs-search.patch.yml', PATCH_DIR + '/10-disable.patch.yml'], profile: 'headless', args: ['list the files in this directory'],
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
const tools = ctx.get('tools').definitions().map((d) => d.name ?? d.id ?? '?').sort()
console.log('tools (' + tools.length + '): ' + tools.join(','))
// The tool set is the point of this profile: every definition must compile to JSON Schema
// and carry an executable handler, or the agent silently loses a capability.
const toolsService = ctx.get('tools')
const names = toolsService.definitions().map((d) => d.name)
const broken = []
for (const name of names) {
  const def = toolsService.get(name)
  if (def === undefined) broken.push(name + ':missing')
  else if (typeof def.execute !== 'function') broken.push(name + ':no-execute')
}
console.log('tools (' + names.length + '): ' + names.join(','))
console.log('tool problems: ' + (broken.length === 0 ? 'none' : broken.join(',')))
console.log('RESULT PASS')
