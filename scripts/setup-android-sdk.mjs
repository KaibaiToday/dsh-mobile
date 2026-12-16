// scripts/setup-android-sdk.mjs - install a self-contained Android SDK for the emulator.
//
//   node scripts/setup-android-sdk.mjs [--system-image <spec>]
//
// Everything lands under <toolchain root>/android-sdk; no global installer, no PATH
// change. sdkmanager needs a JDK, so one is fetched into <root>/tools/jdk first.
//
// The emulator runs x86_64 images, so the binary under test must be built with
// --abi x86_64: an arm64-v8a build cannot run on an x86_64 host emulator.
import { existsSync, mkdirSync, openSync, writeSync, closeSync, renameSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { loadToolchain } from './toolchain.mjs'

const args = process.argv.slice(2)
const tools = loadToolchain(args)
const SDK = join(tools.root, 'android-sdk')
const DOWNLOADS = join(tools.root, 'downloads')
const JDK = join(tools.root, 'tools', 'jdk')
const SYSTEM_IMAGE = args.includes('--system-image')
  ? args[args.indexOf('--system-image') + 1]
  : 'system-images;android-30;google_apis;x86_64'

const CMDLINE_TOOLS = 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip'
const JDK_URL = 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse'

mkdirSync(SDK, { recursive: true })
mkdirSync(DOWNLOADS, { recursive: true })

async function download(url, out) {
  if (existsSync(out)) { console.log('have ' + out); return out }
  console.log('fetching ' + url)
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(1800000) })
  if (!res.ok || !res.body) throw new Error(url + ': HTTP ' + res.status)
  const fd = openSync(out + '.part', 'w')
  let received = 0, tick = Date.now()
  try {
    for await (const chunk of res.body) {
      writeSync(fd, chunk); received += chunk.byteLength
      if (Date.now() - tick > 5000) { tick = Date.now(); console.log('  ' + (received / 1e6).toFixed(1) + ' MB') }
    }
  } finally { closeSync(fd) }
  renameSync(out + '.part', out)
  console.log('  ' + (received / 1e6).toFixed(1) + ' MB')
  return out
}

function unzip(zip, dest) {
  mkdirSync(dest, { recursive: true })
  try { execFileSync('tar', ['-xf', zip, '-C', dest], { stdio: 'inherit' }) } catch { console.log('  tar reported errors; continuing') }
}

// 1. JDK (sdkmanager is a Java program)
if (!existsSync(join(JDK, 'bin', 'java.exe'))) {
  const zip = await download(JDK_URL, join(DOWNLOADS, 'jdk17.zip'))
  console.log('extracting jdk')
  unzip(zip, JDK)
  const entries = readdirSync(JDK)
  if (entries.length === 1) {
    const nested = join(JDK, entries[0])
    for (const child of readdirSync(nested)) execFileSync('cmd', ['/c', 'move', join(nested, child), JDK], { stdio: 'ignore' })
  }
}
const JAVA = join(JDK, 'bin', 'java.exe')
if (!existsSync(JAVA)) throw new Error('JDK extraction failed: ' + JAVA)
console.log('java   ' + JAVA)

// 2. command-line tools
const sdkManagerRoot = join(SDK, 'cmdline-tools', 'latest')
if (!existsSync(join(sdkManagerRoot, 'bin', 'sdkmanager.bat'))) {
  const zip = await download(CMDLINE_TOOLS, join(DOWNLOADS, 'cmdline-tools.zip'))
  console.log('extracting cmdline-tools')
  const stage = join(SDK, 'cmdline-tools', '_stage')
  unzip(zip, stage)
  mkdirSync(sdkManagerRoot, { recursive: true })
  const inner = join(stage, 'cmdline-tools')
  for (const child of readdirSync(inner)) execFileSync('cmd', ['/c', 'move', join(inner, child), sdkManagerRoot], { stdio: 'ignore' })
}
const SDKMANAGER = join(sdkManagerRoot, 'bin', 'sdkmanager.bat')
if (!existsSync(SDKMANAGER)) throw new Error('sdkmanager missing: ' + SDKMANAGER)
console.log('sdkmanager ' + SDKMANAGER)

// 3. packages. JAVA_HOME is passed explicitly rather than through the environment.
const env = { ...process.env, JAVA_HOME: JDK, ANDROID_SDK_ROOT: SDK, ANDROID_HOME: SDK }
const packages = ['platform-tools', 'emulator', SYSTEM_IMAGE, 'platforms;android-30']
console.log('installing: ' + packages.join(', '))
execFileSync('cmd', ['/c', '"' + SDKMANAGER + '" --sdk_root="' + SDK + '" ' + packages.map((p) => '"' + p + '"').join(' ')], { env, stdio: 'inherit' })

// 4. licenses (sdkmanager asks interactively; feed 'y' repeatedly)
execFileSync('cmd', ['/c', 'echo y| "' + SDKMANAGER + '" --sdk_root="' + SDK + '" --licenses'], { env, stdio: 'inherit' })

console.log('\nsdk root: ' + SDK)
console.log('adb     : ' + join(SDK, 'platform-tools', 'adb.exe'))
console.log('emulator: ' + join(SDK, 'emulator', 'emulator.exe'))
