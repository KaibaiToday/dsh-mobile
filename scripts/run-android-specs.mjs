// scripts/run-android-specs.mjs - run the real host-layer specs on Android.
//
// The smoke test proves tjs works; this proves OUR compatibility layer works on the
// target: the same specs that pass on Node and on desktop QuickJS are pushed to the
// emulator and must produce identical verdicts.
//
//   node scripts/run-android-specs.mjs [--keep] [--filter path]
import { existsSync, readdirSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const tools = loadToolchain(args)
const SDK = join(tools.root, 'android-sdk')
const ADB = join(SDK, 'platform-tools', 'adb.exe')
const EMULATOR = join(SDK, 'emulator', 'emulator.exe')
const DIST = join(REPO, 'dist-android')
const DEVICE_DIR = '/data/local/tmp/dshm/specs'
const AVD = 'dshm-test'
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'x86_64'
if (!['x86_64', 'arm64-v8a'].includes(abi)) throw new Error('unsupported host spec ABI: ' + abi)
const BUILD = join(tools.build, 'txiki-android-' + abi)
const filter = args.includes('--filter') ? args[args.indexOf('--filter') + 1] : ''
const serial = args.includes('--serial') ? args[args.indexOf('--serial') + 1] : 'emulator-5554'
if (!/^emulator-\d+$/.test(serial)) throw new Error('host specs require an explicit emulator serial')

if (!existsSync(DIST)) throw new Error('no dist-android; run: node build/bundle-spec.mjs --all')
const specs = readdirSync(DIST).filter((f) => f.endsWith('.mjs') && f.includes(filter))
if (specs.length === 0) throw new Error('no specs matched ' + JSON.stringify(filter))

const env = { ...process.env, ANDROID_SDK_ROOT: SDK, ANDROID_HOME: SDK, ANDROID_AVD_HOME: join(SDK, 'avd') }
const adb = (argv, { probe = false } = {}) => {
  try { return execFileSync(ADB, ['-s', serial, ...argv], { env, encoding: 'utf8', timeout: 120000 }) }
  catch (error) {
    if (probe) return ''
    throw new Error('Android command failed: ' + argv[0] + '\n' + String(error.stdout ?? '') + String(error.stderr ?? ''), { cause: error })
  }
}

const startedEmulator = adb(['get-state'], { probe: true }).trim() !== 'device'
if (startedEmulator) {
  console.log('starting emulator')
  spawn(EMULATOR, ['-avd', AVD, '-port', serial.slice('emulator-'.length), '-no-window', '-no-audio', '-no-boot-anim',
    '-gpu', 'swiftshader_indirect', '-no-snapshot', '-accel', 'on'], { env, detached: true, stdio: 'ignore' }).unref()
}

let booted = false
for (let i = 0; i < 100; i++) {
  if (adb(['shell', 'getprop', 'sys.boot_completed'], { probe: true }).trim() === '1') { booted = true; break }
  await new Promise((r) => setTimeout(r, 3000))
}
if (!booted) throw new Error('emulator did not boot')
const supportedAbis = adb(['shell', 'getprop', 'ro.product.cpu.abilist']).trim().split(',')
if (!supportedAbis.includes(abi)) throw new Error('emulator does not support selected ABI: ' + abi)

adb(['shell', 'mkdir', '-p', DEVICE_DIR])
adb(['push', join(BUILD, 'tjs'), DEVICE_DIR + '/tjs'])
adb(['shell', 'chmod', '755', DEVICE_DIR + '/tjs'])
for (const spec of specs) adb(['push', join(DIST, spec), DEVICE_DIR + '/' + spec])

const results = []
for (const spec of specs) {
  let output
  let exited = true
  try { output = adb(['shell', 'cd ' + DEVICE_DIR + ' && ./tjs run ' + spec]) }
  catch (error) { exited = false; output = error.message }
  const counts = /checks: (\d+), failures: (\d+)/.exec(output)
  const pass = exited && output.includes('RESULT PASS') && counts !== null && Number(counts[2]) === 0
  results.push({ spec, pass, checks: counts ? counts[1] : '?', failures: counts ? counts[2] : '?' })
  if (!pass) {
    console.log('--- ' + spec + ' FAILED ---')
    console.log(output.slice(-12000))
  }
}

console.log('')
console.log('spec'.padEnd(16) + 'checks'.padStart(8) + 'fail'.padStart(6) + '  verdict')
console.log('-'.repeat(46))
for (const r of results) console.log(r.spec.padEnd(16) + String(r.checks).padStart(8) + String(r.failures).padStart(6) + '  ' + (r.pass ? 'PASS' : 'FAIL'))

const allPass = results.every((r) => r.pass)
console.log('')
console.log((allPass ? 'RESULT PASS' : 'RESULT FAIL') + ' (android ' + abi + ')')
if (startedEmulator && !args.includes('--keep')) adb(['emu', 'kill'])
process.exit(allPass ? 0 : 1)
