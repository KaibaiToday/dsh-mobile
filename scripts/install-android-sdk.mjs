// scripts/install-android-sdk.mjs - Java-free Android SDK for the emulator.
//
// sdkmanager needs a JDK; parsing Google's repository XML and unzipping directly does
// not. Everything lands under <toolchain root>/android-sdk, nothing is installed
// machine-wide and PATH is untouched.
//
//   node scripts/install-android-sdk.mjs                       # x86_64 (default)
//   node scripts/install-android-sdk.mjs --abi arm64-v8a        # arm64 guest
//   node scripts/install-android-sdk.mjs --abi arm64-v8a --avd-only
//
// NOTE: on an x86_64 host QEMU2 refuses arm64 guests at API >= 28, and tjs
// requires API 28+, so the arm64 AVD below is only bootable on an arm64 host.
// To execute an arm64 binary on this machine use run-android-vm.mjs --abi arm64-v8a
// (x86_64 guest + its built-in ARM64 translation layer).
//
// The arm64 image/AVD is still installed so it can be used if this toolchain
// is moved to an arm64 host; it cannot boot on the current x86_64 machine.
import { existsSync, mkdirSync, openSync, writeSync, closeSync, renameSync, readdirSync, statSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { loadToolchain } from './toolchain.mjs'

const args = process.argv.slice(2)
const tools = loadToolchain(args)
const SDK = join(tools.root, 'android-sdk')
const DOWN = join(tools.root, 'downloads')
const API = '30'
const ABI = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'x86_64'
if (!['x86_64', 'arm64-v8a'].includes(ABI)) throw new Error('unsupported --abi: ' + ABI + ' (use x86_64 or arm64-v8a)')
const AVD_NAME = args.includes('--avd') ? args[args.indexOf('--avd') + 1]
  : ABI === 'arm64-v8a' ? 'dshm-test-arm64' : 'dshm-test'

// Resolved from repository2-3.xml / sys-img2-3.xml. dl.google.com is throttled hard
// from some networks (measured 0.12 MB/s vs 10 MB/s on the Tencent mirror), so each
// package lists mirrors in preference order and falls back to Google.
const MIRROR = 'https://mirrors.cloud.tencent.com/AndroidSDK/'
const GOOGLE = 'https://dl.google.com/android/repository/'
const PACKAGES = [
  { name: 'platform-tools', dest: 'platform-tools', strip: 'platform-tools',
    urls: [MIRROR + 'platform-tools_r37.0.3-win.zip', GOOGLE + 'platform-tools_r37.0.3-win.zip'] },
  { name: 'emulator', dest: 'emulator', strip: 'emulator',
    urls: [MIRROR + 'emulator-windows_x64-16916650.zip', GOOGLE + 'emulator-windows_x64-16916650.zip'] },
  { name: 'platform-30', dest: join('platforms', 'android-' + API), strip: 'android-30',
    urls: [MIRROR + 'platform-30_r03.zip', GOOGLE + 'platform-30_r03.zip'] },
  // keep the top-level ABI folder: the marker expects google_apis/<abi>/system.img
  { name: 'sysimg-' + ABI, dest: join('system-images', 'android-' + API, 'google_apis'), strip: null,
    urls: [MIRROR + 'sys-img/google_apis/' + ABI + '-' + API + '_r16.zip', GOOGLE + 'sys-img/google_apis/' + ABI + '-' + API + '_r16.zip'] },
]

function log(line) { console.log(line) }

// Large downloads over a flaky link: retry with backoff and resume from the .part
// file using an HTTP Range request, so a dropped connection costs nothing.
async function download(url, out, attempts = 6) {
  if (existsSync(out)) { log('have ' + out.split(/[\\/]/).pop()); return out }
  const part = out + '.part'
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const start = existsSync(part) ? statSync(part).size : 0
    try {
      log('fetching ' + url + (start ? ' (resume at ' + (start / 1e6).toFixed(0) + ' MB)' : ''))
      const headers = start > 0 ? { Range: 'bytes=' + start + '-' } : {}
      const res = await fetch(url, { redirect: 'follow', headers, signal: AbortSignal.timeout(1800000) })
      if (res.status === 416) { log('  already complete'); renameSync(part, out); return out }
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status)
      const fd = openSync(part, start > 0 ? 'a' : 'w')
      let received = start
      let tick = Date.now()
      try {
        for await (const chunk of res.body) {
          writeSync(fd, chunk)
          received += chunk.byteLength
          if (Date.now() - tick > 10000) { tick = Date.now(); log('  ' + (received / 1e6).toFixed(0) + ' MB') }
        }
      } finally { closeSync(fd) }
      renameSync(part, out)
      log('  ' + (received / 1e6).toFixed(0) + ' MB')
      return out
    } catch (err) {
      const waited = 2000 * attempt
      log('  attempt ' + attempt + ' failed: ' + (err.message || err).toString().split('\n')[0] + ' (retry in ' + waited / 1000 + 's)')
      if (attempt === attempts) throw err
      await new Promise((r) => setTimeout(r, waited))
    }
  }
  return out
}
/** Try each mirror in order; a mirror that answers with 404 is skipped, not fatal. */
async function downloadFirst(urls, out) {
  let lastError
  for (const url of urls) {
    try { return await download(url, out) }
    catch (err) { lastError = err; log('  source failed: ' + url) }
  }
  throw lastError
}

function unzipInto(zip, destDir) {
  try { execFileSync('unzip', ['-o', '-q', zip, '-d', destDir], { stdio: 'ignore' }); return true }
  catch { return false } // GNU tar is a last resort on hosts without unzip
}

function extractInto(zip, destDir, stripDir) {
  mkdirSync(destDir, { recursive: true })
  // System images carry a top-level <abi>/ folder that the emulator expects;
  // tool zips instead wrap their payload in a single folder we must strip off.
  if (!stripDir) {
    if (!unzipInto(zip, destDir)) { try { execFileSync('tar', ['-xf', zip, '-C', destDir], { stdio: 'ignore' }) } catch { log('  extraction failed: ' + zip) } }
    return
  }
  const stage = destDir + '.__stage'
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  if (!unzipInto(zip, stage)) { try { execFileSync('tar', ['-xf', zip, '-C', stage], { stdio: 'ignore' }) } catch { log('  extraction reported errors; continuing') } }
  const source = existsSync(join(stage, stripDir)) ? join(stage, stripDir) : stage
  for (const entry of readdirSync(source)) {
    execFileSync('cmd', ['/c', 'move', join(source, entry), destDir], { stdio: 'ignore' })
  }
  rmSync(stage, { recursive: true, force: true })
}

mkdirSync(SDK, { recursive: true })
mkdirSync(DOWN, { recursive: true })

if (!args.includes('--avd-only')) {
  for (const pkg of PACKAGES) {
    const dest = join(SDK, pkg.dest)
    // platform-tools and emulator are directories; check a marker binary instead of the dir
    const marker = pkg.name === 'platform-tools' ? join(dest, 'adb.exe')
      : pkg.name === 'emulator' ? join(dest, 'emulator.exe')
      : pkg.name === 'platform-30' ? join(dest, 'android.jar')
      : join(dest, ABI, 'system.img')
    if (existsSync(marker)) { log('have ' + pkg.name); continue }
    log('installing ' + pkg.name)
    const zip = await downloadFirst(pkg.urls, join(DOWN, pkg.name + '.zip'))
    extractInto(zip, dest, pkg.strip)
  }
}

// AVD by hand: avdmanager is Java, but an AVD is only two ini files plus a data dir.
const avdHome = join(SDK, 'avd')
const avdDir = join(avdHome, AVD_NAME + '.avd')
mkdirSync(avdDir, { recursive: true })
writeFileSync(join(avdHome, AVD_NAME + '.ini'), [
  'avd.ini.encoding=UTF-8',
  'path=' + avdDir,
  'path.rel=avd/' + AVD_NAME + '.avd',
  'target=android-' + API,
].join('\n') + '\n')
writeFileSync(join(avdDir, 'config.ini'), [
  'avd.ini.encoding=UTF-8',
  'AvdId=' + AVD_NAME,
  'avd.ini.displayname=' + AVD_NAME,
  'hw.cpu.arch=' + (ABI === 'arm64-v8a' ? 'arm64' : 'x86_64'),
  'abi.type=' + ABI,
  'hw.cpu.ncore=4',
  'hw.ramSize=2048',
  'hw.lcd.width=1080',
  'hw.lcd.height=1920',
  'hw.lcd.density=440',
  'hw.keyboard=yes',
  'hw.gpu.enabled=yes',
  'hw.gpu.mode=swiftshader_indirect',
  'image.sysdir.1=system-images/android-' + API + '/google_apis/' + ABI + '/',
  'tag.id=google_apis',
  'tag.display=Google APIs',
  'disk.dataPartition.size=2048M',
  'vm.heapSize=256',
].join('\n') + '\n')
log('avd ' + AVD_NAME + ' (' + ABI + ') -> ' + avdDir)

log('')
log('sdk     ' + SDK)
log('adb     ' + join(SDK, 'platform-tools', 'adb.exe'))
log('emulator ' + join(SDK, 'emulator', 'emulator.exe'))
