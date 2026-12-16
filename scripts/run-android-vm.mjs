// scripts/run-android-vm.mjs - boot the emulator and run the Android smoke test.
//
//   node scripts/run-android-vm.mjs [--abi x86_64|arm64-v8a] [--avd NAME] [--keep]
//
// The host here is x86_64. QEMU2 refuses arm64 guests at API >= 28
// ("Avd's CPU Architecture 'arm64' is not supported by the QEMU2 emulator on
// x86_64 host"), and tjs itself needs API 28+ (posix_spawn), so a true arm64
// guest is not an option on this machine. Instead, --abi arm64-v8a boots the
// x86_64 google_apis image and runs the arm64 binary through its built-in
// ARM64 translation layer. The guest kernel is x86_64, but the executable under
// test really is the arm64-v8a build. Use a physical arm64 device to test the
// untranslated path.
//
// Everything (SDK, AVD, build) comes from the toolchain config: no PATH lookups.
import { existsSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

const REPO = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const tools = loadToolchain(args)
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'x86_64'
if (!['x86_64', 'arm64-v8a'].includes(abi)) throw new Error('unsupported --abi: ' + abi)
const IS_ARM = abi === 'arm64-v8a'
const GUEST_ABI = 'x86_64' // emulator image we actually boot
const SDK = join(tools.root, 'android-sdk')
const ADB = join(SDK, 'platform-tools', 'adb.exe')
const EMULATOR = join(SDK, 'emulator', 'emulator.exe')
const BUILD = join(tools.build, 'txiki-android-' + abi)
const AVD = args.includes('--avd') ? args[args.indexOf('--avd') + 1] : 'dshm-test'
const DEVICE_DIR = '/data/local/tmp/dshm'
const REMOTE_TJS = IS_ARM ? 'tjs-arm64' : 'tjs'

for (const [label, p] of [['adb', ADB], ['emulator', EMULATOR], ['tjs', join(BUILD, 'tjs')]]) {
  if (!existsSync(p)) throw new Error(label + ' missing: ' + p + ' (run install-android-sdk.mjs / build-txiki-android.mjs)')
}

const env = { ...process.env, ANDROID_SDK_ROOT: SDK, ANDROID_HOME: SDK, ANDROID_AVD_HOME: join(SDK, 'avd') }
const adb = (argv) => execFileSync(ADB, argv, { env, encoding: 'utf8' })
const adbQuiet = (argv) => { try { return adb(argv) } catch { return '' } }

let connected = adbQuiet(['devices']).includes('emulator-')
if (connected) {
  const currentAbi = adbQuiet(['shell', 'getprop', 'ro.product.cpu.abi']).trim()
  if (currentAbi && currentAbi !== GUEST_ABI) {
    console.log('emulator is ' + currentAbi + ', killing it to switch to ' + GUEST_ABI)
    adbQuiet(['emu', 'kill'])
    for (let i = 0; i < 20; i++) {
      if (!adbQuiet(['devices']).includes('emulator-')) break
      await new Promise((r) => setTimeout(r, 1000))
    }
    connected = false
  }
}
if (!connected) {
  console.log('starting emulator ' + AVD + ' (' + GUEST_ABI +
    (IS_ARM ? ', running ' + abi + ' via ARM64 translation' : '') + ')')
  const emu = spawn(EMULATOR, ['-avd', AVD, '-no-window', '-no-audio', '-no-boot-anim',
    '-gpu', 'swiftshader_indirect', '-no-snapshot', '-accel', 'on'], { env, detached: true, stdio: 'ignore' })
  emu.unref()
} else {
  console.log('emulator already running (' + GUEST_ABI + ')')
}

const started = Date.now()
let booted = false
for (let i = 0; i < 100; i++) {
  if (adbQuiet(['shell', 'getprop', 'sys.boot_completed']).trim() === '1') { booted = true; break }
  await new Promise((r) => setTimeout(r, 3000))
}
if (!booted) throw new Error('emulator ' + AVD + ' did not boot within 300s')
const api = adbQuiet(['shell', 'getprop', 'ro.build.version.release']).trim()
const deviceAbi = adbQuiet(['shell', 'getprop', 'ro.product.cpu.abi']).trim()
if (deviceAbi !== GUEST_ABI) throw new Error('unexpected guest ABI: ' + deviceAbi)
console.log('booted: android ' + api + ' (' + deviceAbi + ') in ' + Math.round((Date.now() - started) / 1000) + ' s')
if (IS_ARM) {
  const supported = adbQuiet(['shell', 'getprop', 'ro.product.cpu.abilist'])
  if (!supported.includes('arm64-v8a')) throw new Error('guest has no arm64-v8a translation; need google_apis image')
  console.log('ARM64 translation available (' + supported.trim() + ')')
}

adb(['shell', 'mkdir', '-p', DEVICE_DIR])
adb(['push', join(BUILD, 'tjs'), DEVICE_DIR + '/' + REMOTE_TJS])
adb(['push', join(REPO, 'tests/engine/android-smoke.js'), DEVICE_DIR + '/smoke.js'])
adb(['shell', 'chmod', '755', DEVICE_DIR + '/' + REMOTE_TJS])

console.log('--- running ' + abi + ' binary on device ---')
const output = adbQuiet(['shell', 'cd ' + DEVICE_DIR + ' && ./' + REMOTE_TJS + ' run smoke.js'])
console.log(output)

const passed = output.includes('RESULT PASS')
console.log(passed ? 'RESULT PASS (' + abi + (IS_ARM ? ' via ARM64 translation' : '') + ')' : 'RESULT FAIL (' + abi + ')')
if (args.includes('--keep')) {
  const serial = (adbQuiet(['devices']).match(/^(emulator-\d+)\s+device$/m) || [])[1] || 'emulator-5554'
  console.log('emulator left running; debug with:')
  console.log('  ' + ADB + ' -s ' + serial + ' shell')
  console.log('  ' + ADB + ' -s ' + serial + ' logcat')
} else adbQuiet(['emu', 'kill'])
process.exit(passed ? 0 : 1)
