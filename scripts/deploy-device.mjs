// scripts/deploy-device.mjs - push the staged layout and the engine to a real device.
//
//   node scripts/deploy-device.mjs [--abi arm64-v8a] [--run web|headless]
//
// This is the fastest way to exercise the harness on hardware: no APK, no packaging. It pushes
// the same staging output the emulator smoke tests use, plus the ARM engine build, into
// /data/local/tmp/dshm and optionally starts a profile there.
import { existsSync, readdirSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'arm64-v8a'
const runProfile = args.includes('--run') ? args[args.indexOf('--run') + 1] : undefined
const DEVICE = '/data/local/tmp'
const APP = DEVICE + '/dshm'

const toolchain = loadToolchain()
const adb = join(toolchain.root, 'android-sdk', 'platform-tools', 'adb.exe')
const engine = join(toolchain.root, 'build', 'txiki-android-' + abi, 'tjs')

const fail = (message) => { console.error('deploy: ' + message); process.exit(1) }
const run = (argv, options = {}) => {
  const result = spawnSync(adb, argv, { stdio: 'inherit', ...options })
  if (result.status !== 0) fail('adb ' + argv[0] + ' failed')
}

if (!existsSync(engine)) fail('engine binary not found: ' + engine + ' (run npm run build:android -- --abi ' + abi + ')')
if (!existsSync(join(ROOT, '.stage', 'import-map.json'))) fail('.stage is missing (run node scripts/stage-device-layout.mjs)')

// adb pushes a directory INTO an existing remote directory (host/host/...), which would
// leave stale files at the import-map paths. The remote copy is disposable device state,
// so remove-then-push is what keeps the layout exactly what .stage describes.
const pushTree = (from, to) => {
  run(['shell', 'rm -rf ' + to])
  run(['push', from, to])
}
const pushFiles = (dir, to) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isFile()) run(['push', full, to + '/' + entry])
  }
}

console.log('deploy: target ' + abi + ' -> ' + APP)
run(['shell', 'mkdir -p ' + APP + '/host ' + APP + '/cjs ' + APP + '/patches ' + DEVICE + '/node_modules'])

// The engine keeps its published name; the harness reaches it through this fixed path.
pushTree(engine, APP + '/tjs')
run(['shell', 'chmod 755 ' + APP + '/tjs'])

pushTree(join(ROOT, '.stage', 'node_modules'), DEVICE + '/node_modules')
pushTree(join(ROOT, '.stage', 'host'), APP + '/host')
pushTree(join(ROOT, '.stage', 'cjs'), APP + '/cjs')
run(['push', join(ROOT, '.stage', 'import-map.json'), APP + '/import-map.json'])
run(['push', join(ROOT, '.stage', 'package.json'), DEVICE + '/package.json'])
if (existsSync(join(ROOT, '.stage', 'shared-capabilities.mjs'))) {
  run(['push', join(ROOT, '.stage', 'shared-capabilities.mjs'), APP + '/shared-capabilities.mjs'])
}
pushTree(join(ROOT, '.stage/patches'), APP + '/patches')
run(['push', join(ROOT, '.stage/release-layout.mjs'), APP + '/release-layout.mjs'])
for (const file of ['dsh-app.mjs', 'tjs-fs.mjs', 'boot-android.mjs', 'boot-android-web.mjs']) {
  const full = join(ROOT, 'dist-dsh', file)
  if (existsSync(full)) run(['push', full, APP + '/' + file])
}

console.log('deploy: done')
if (runProfile !== undefined) {
  const launcher = runProfile === 'web' ? 'boot-android-web.mjs' : 'boot-android.mjs'
  console.log('deploy: starting ' + launcher)
  run(['shell', 'cd ' + APP + ' && ./tjs run ' + launcher])
}
