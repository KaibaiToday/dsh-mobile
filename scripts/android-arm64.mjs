// Build the same ARM64 APK for emulator debugging and local distribution.
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadToolchain } from './toolchain.mjs'
import { runtimeLogPath } from './workspace-paths.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const ABI = 'arm64-v8a'
const AVD = 'dshm-test'
const APP_ID = 'com.dshm.harness'
const WEB_PORT = 3080
const HANDOFF = 'no_backup/dsh-web-launch-url'
const COMPONENT = `${APP_ID}/.MainActivity`
const ports = { window: 5562, headless: 5564 }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, { cwd: ROOT, stdio: 'inherit', ...options })
  if (result.error || result.status !== 0) {
    throw new Error(`${exe} ${args.join(' ')}: ${result.error?.message ?? `exit ${result.status}`}`)
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' },
    'no-build': { type: 'boolean' },
    webui: { type: 'boolean' },
    toolchain: { type: 'string' },
  } })
  const [mode] = positionals
  if (values.help) {
    console.log('Usage: node scripts/android-arm64.mjs <window|headless|release> [--toolchain FILE] [--no-build] [--webui] (last two: debug only)')
    return
  }
  if (positionals.length !== 1 || !['window', 'headless', 'release'].includes(mode)) throw new Error('choose window, headless or release; use --help')
  if (mode === 'release' && values['no-build']) throw new Error('release cannot skip the build')
  if (mode === 'release' && values.webui) throw new Error('--webui is only supported in debug modes')
  if (values.webui && (process.env.ADB_SERVER_SOCKET || process.env.ANDROID_ADB_SERVER_ADDRESS || process.env.ANDROID_ADB_SERVER_PORT)) {
    throw new Error('--webui requires the default local adb server')
  }
  const APK = join(ROOT, 'apps', 'android', 'out', `dshm-harness-${ABI}${values.webui ? '-web-debug' : ''}.apk`)

  const toolchainArgs = values.toolchain === undefined ? [] : ['--toolchain', values.toolchain]
  const tools = loadToolchain(toolchainArgs)
  const sdk = join(tools.root, 'android-sdk')
  if (!values['no-build']) {
    const engine = join(tools.root, 'build', 'txiki-android-' + ABI, 'tjs')
    if (!existsSync(engine)) throw new Error('ARM64 engine missing; run npm run build:android -- --abi arm64-v8a first')
    for (const file of ['build/build-packages.mjs', 'build/bundle-dsh.mjs', 'build/bundle-android-boot.mjs', 'scripts/stage-device-layout.mjs']) {
      console.log(`\n=== ${file} ===`)
      run(process.execPath, [file])
    }
    run(process.execPath, ['scripts/build-apk.mjs', '--abi', ABI, ...toolchainArgs, ...(values.webui ? ['--web-debug'] : [])])
  }
  if (!existsSync(APK)) throw new Error(`APK missing: ${APK}; omit --no-build`)
  if (mode === 'release') {
    const buildTools = readdirSync(join(sdk, 'build-tools')).sort().at(-1)
    run(join(tools.root, 'jdk', 'bin', 'java.exe'), ['-jar', join(sdk, 'build-tools', buildTools, 'lib', 'apksigner.jar'), 'verify', APK])
    console.log(`Verified local-distribution APK (repository debug key): ${APK}`)
    return
  }

  const adb = join(sdk, 'platform-tools', 'adb.exe')
  const emulator = join(sdk, 'emulator', 'emulator.exe')
  const port = ports[mode]
  const serial = `emulator-${port}`
  const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk,
    ANDROID_AVD_HOME: join(sdk, 'avd'), ANDROID_EMULATOR_HOME: join(sdk, 'dshm-apk-debug') }
  const capture = (exe, args) => spawnSync(exe, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 10_000 })
  const query = (...args) => capture(adb, ['-s', serial, ...args]).stdout?.trim()
  const devices = () => {
    const result = capture(adb, ['devices'])
    if (result.error || result.status !== 0) throw new Error(`adb devices: ${result.error?.message ?? result.stderr?.trim()}`)
    return result.stdout.split(/\r?\n/).some(line => line.split(/\s+/)[0] === serial)
  }
  let launch
  const log = runtimeLogPath('emulator-' + mode + '.log')
  if (!devices()) {
    mkdirSync(env.ANDROID_EMULATOR_HOME, { recursive: true })
    const fd = openSync(log, 'a')
    try {
      launch = spawn(emulator, ['-avd', AVD, '-port', String(port), '-read-only', '-no-snapshot',
        '-no-audio', '-no-boot-anim', '-no-metrics', '-gpu', 'swiftshader_indirect',
        ...(mode === 'headless' ? ['-no-window'] : [])], { cwd: ROOT, env, detached: true, stdio: ['ignore', fd, fd] })
      await new Promise((resolve, reject) => launch.once('spawn', resolve).once('error', reject))
      launch.unref()
    } finally { closeSync(fd) }
    console.log(`Started ${AVD} (${mode}, ${serial}); emulator log: ${log}`)
  } else {
    console.log(`Reusing ${serial}`)
  }
  const limit = Date.now() + 300_000
  while (query('shell', 'getprop', 'sys.boot_completed') !== '1') {
    if (launch && (launch.exitCode !== null || launch.signalCode !== null)) throw new Error(`emulator exited; see ${log}`)
    if (Date.now() >= limit) throw new Error(`${serial} did not boot in 300 seconds; see ${log}`)
    await sleep(2_000)
  }
  if (query('emu', 'avd', 'name')?.split(/\s+/)[0] !== AVD) throw new Error(`${serial} is not ${AVD}; refusing to deploy`)
  if (!query('shell', 'getprop', 'ro.product.cpu.abilist')?.split(',').includes(ABI)) throw new Error(`${AVD} has no ARM64 support`)
  const target = `tcp:${WEB_PORT}`
  let reuseForward = false
  if (values.webui) {
    const current = capture(adb, ['forward', '--list'])
    if (current.error || current.status !== 0) throw new Error('cannot list adb forwards')
    for (const line of current.stdout.trim().split(/\r?\n/)) {
      const [owner, local, remote] = line.split(/\s+/)
      if (local !== target) continue
      if (owner !== serial || remote !== target) throw new Error(`${target} already forwarded to ${owner}; remove that mapping first`)
      reuseForward = true
    }
  }
  run(adb, ['-s', serial, 'install', '-r', '--abi', ABI, APK], { env })
  const privateFile = (...args) => ['-s', serial, 'shell', 'run-as', APP_ID, ...args, HANDOFF]
  if (values.webui) {
    run(adb, ['-s', serial, 'shell', 'am', 'force-stop', APP_ID], { env })
    run(adb, privateFile('rm', '-f'), { env })
  }
  run(adb, ['-s', serial, 'shell', 'am', 'start', '-W', '-n', COMPONENT], { env })
  console.log(`App deployed to ${serial} (left running). Logs: "${adb}" -s ${serial} logcat -v time -s DSH:I`)
  if (values.webui) {
    const deadline = Date.now() + 180_000
    let url
    while (Date.now() < deadline) {
      const response = capture(adb, privateFile('cat'))
      const candidate = response.stdout?.trim()
      if (response.status === 0 && candidate) {
        if (!/^http:\/\/127\.0\.0\.1:3080\/\?token=[A-Za-z0-9_-]+$/.test(candidate)) throw new Error('unexpected Web UI launch URL')
        url = candidate
        break
      }
      await sleep(2_000)
    }
    if (!url) throw new Error('Web UI did not report a launch URL in 180 seconds; check the app log above')
    run(adb, privateFile('rm', '-f'), { env })
    if (!reuseForward) run(adb, ['-s', serial, 'forward', '--no-rebind', target, target], { env })
    // ADB normally binds to loopback; refuse a server configured to listen on all interfaces.
    const sockets = capture(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'netstat.exe'), ['-an'])
    const listeners = (sockets.stdout ?? '').split(/\r?\n/).flatMap(line => {
      const [, local, peer] = /^\s*TCP\s+(\S+)\s+(\S+)/i.exec(line) ?? []
      return local?.endsWith(`:${WEB_PORT}`) && peer?.endsWith(':0') ? [local] : []
    })
    if (sockets.status !== 0 || !listeners.includes(`127.0.0.1:${WEB_PORT}`)
        || listeners.some(address => ![`127.0.0.1:${WEB_PORT}`, `[::1]:${WEB_PORT}`].includes(address))) {
      if (!reuseForward) run(adb, ['-s', serial, 'forward', '--remove', target], { env })
      throw new Error('host Web UI forward does not listen exclusively on loopback')
    }
    console.log(`Open in the host browser (private launch URL; do not share):\n  ${url}`)
    console.log(`Remove the forward: "${adb}" -s ${serial} forward --remove ${target}`)
  }
  const webView = query('shell', 'dumpsys', 'webviewupdate')?.match(/Current WebView package.*?,\s*(\d+)\./)
  if (webView && Number(webView[1]) < 85) console.warn(`System WebView ${webView[1]} < 85: the host can start, but the app UI requires a WebView update.`)
}

main().catch(error => {
  console.error(`android-arm64: ${error.message}`)
  process.exitCode = 1
})
