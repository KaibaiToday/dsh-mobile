// scripts/dev-web.mjs - rebuild, deploy and serve the Web UI from the emulator, then print
// the host-side URL that reaches it through adb forward.
//
//   node scripts/dev-web.mjs [--abi x86_64] [--port 3080]
//
// The script stays in the foreground because the engine is its child process: exiting would
// tear the server down. Ctrl+C stops the engine and removes the port forward.
//
// This is the fast local loop: build packages, bundle the app, restage, push, start the web
// profile on the emulator, and forward the port so a desktop browser can drive the real UI.
import { existsSync } from 'node:fs'
import { spawnSync, spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'x86_64'
const port = args.includes('--port') ? args[args.indexOf('--port') + 1] : '3080'

const toolchain = loadToolchain(args)
const ADB = join(toolchain.root, 'android-sdk', 'platform-tools', 'adb.exe')
const APP = '/data/local/tmp/dshm'

const step = (label, argv, options = {}) => {
  console.log('\n=== ' + label + ' ===')
  const result = spawnSync(argv[0] === 'node' ? process.execPath : argv[0], argv.slice(argv[0] === 'node' ? 1 : 0), {
    stdio: 'inherit', cwd: ROOT, ...options,
  })
  if (result.status !== 0) { console.error('failed: ' + label); process.exit(1) }
}
const adb = (argv, options = {}) => spawnSync(ADB, argv, { encoding: 'utf8', ...options })

if (!adb(['devices']).stdout.includes('emulator-')) {
  console.error('no emulator connected; start one with  npm run test:android -- --keep')
  process.exit(1)
}

step('build host packages', ['node', 'build/build-packages.mjs'])
step('bundle the app', ['node', 'build/bundle-dsh.mjs'])
step('stage the device layout', ['node', 'scripts/stage-device-layout.mjs'])
step('push to the emulator', ['node', 'scripts/deploy-device.mjs', '--abi', abi])

adb(['shell', 'pkill -9 -f tjs 2>/dev/null; sleep 1; rm -rf ' + APP + '/home'])
console.log('\n=== starting the web profile on device ===')
// Tee the engine output on the device: the launcher announces the authenticated URL there.
const child = spawn(ADB, ['shell', 'cd ' + APP + ' && ./tjs run boot-android-web.mjs > dev-web.log 2>&1'], { stdio: 'ignore' })
child.unref()

// Wait for the loader tree to settle and the surface to announce itself.
let token
for (let attempt = 0; attempt < 60; attempt++) {
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const log = adb(['shell', 'cat ' + APP + '/dev-web.log 2>/dev/null']).stdout ?? ''
  const found = /token=([A-Za-z0-9_-]+)/.exec(log)
  if (found) { token = found[1]; break }
}
if (token === undefined) {
  console.error('the engine did not announce its surface in 60s')
  process.exit(1)
}

adb(['forward', 'tcp:' + port, 'tcp:' + port])
const url = 'http://127.0.0.1:' + port + '/?token=' + token
console.log('\n=== ready ===')
console.log('open this in your browser:\n  ' + url)
console.log('(the first request mints the session cookie and redirects; the page then loads)\n')
console.log('logs:  adb shell cat ' + APP + '/dev-web.log')
console.log('stop:  Ctrl+C\n')

// Stay in the foreground: the engine runs as this process's child, so letting the script exit
// would tear it down. Ctrl+C stops both.
const shutdown = () => {
  try { adb(['shell', 'pkill -9 -f tjs']) } catch { /* already gone */ }
  try { adb(['forward', '--remove', 'tcp:' + port]) } catch { /* not forwarded */ }
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
// A bare never-resolving promise lets Node report an unsettled top-level await and exit; a
// long interval keeps the loop alive without doing work.
setInterval(() => {}, 1 << 30)
