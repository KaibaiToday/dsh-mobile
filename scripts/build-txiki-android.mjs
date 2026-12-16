// scripts/build-txiki-android.mjs - cross-compile txiki.js (libtjs_core.a) for Android.
//
//   node scripts/build-txiki-android.mjs [--abi arm64-v8a] [--api 28] [--clean]
//   node scripts/build-txiki-android.mjs --toolchain path/to/toolchain.json
//   node scripts/build-txiki-android.mjs --abi arm64-v8a --ws-bootstrap-device emulator-5554
// On a new or changed source tree, regenerate the WebSocket bootstrap with the just-built
// Android tjsc on that device, or use --ws-bootstrap-tjsc <path to matching host tjsc>.
// esbuild resolves @jridgewell/trace-mapping from the txiki checkout or the configured
// toolchain root's txiki-ws-js/node_modules; use the version pinned in txiki package.json.
//
// Every tool path comes from the toolchain config (scripts/toolchain.mjs); this
// script never reads PATH and never writes outside the configured root.
import { existsSync, mkdirSync, rmSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { loadToolchain, assertToolchain } from './toolchain.mjs'
import { patchTxikiWsPing } from './patch-txiki-ws-ping.mjs'
import { patchTxikiFlock } from './patch-txiki-flock.mjs'
import { patchTxikiPublish } from './patch-txiki-publish.mjs'
import { patchTxikiAsyncContext } from './patch-txiki-async-context.mjs'
import { patchTxikiRequestAbort } from './patch-txiki-request-abort.mjs'
import { rebuildTxikiWsBootstrap } from './rebuild-txiki-ws-bootstrap.mjs'

const args = process.argv.slice(2)
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'arm64-v8a'
// libuv's process layer needs posix_spawn* (Android API 28+), so 28 is the floor.
// Every device running Android 9 or newer qualifies.
const api = args.includes('--api') ? args[args.indexOf('--api') + 1] : '28'

const tools = assertToolchain(loadToolchain(args))
const build = join(tools.build, 'txiki-android-' + abi)
const out = join(tools.out, 'android-' + abi)

if (args.includes('--clean') && existsSync(build)) rmSync(build, { recursive: true, force: true })
mkdirSync(build, { recursive: true })
mkdirSync(out, { recursive: true })

const toolchainFile = join(tools.ndk, 'build/cmake/android.toolchain.cmake')
if (!existsSync(toolchainFile)) throw new Error('NDK toolchain file missing: ' + toolchainFile)

console.log('cmake  ' + tools.cmake)
console.log('ninja  ' + tools.ninja)
console.log('python ' + tools.python)
console.log('ndk    ' + tools.ndk)
console.log('config ' + (tools.configPath ?? '(defaults)'))

const configure = [
  '-S', tools.txiki,
  '-B', build,
  '-G', 'Ninja',
  '-DCMAKE_MAKE_PROGRAM=' + tools.ninja,
  '-DCMAKE_TOOLCHAIN_FILE=' + toolchainFile,
  '-DANDROID_ABI=' + abi,
  '-DANDROID_PLATFORM=android-' + api,
  '-DCMAKE_BUILD_TYPE=Release',
  '-DCMAKE_INSTALL_PREFIX=' + out,
  // wamr and libffi need extra cross-built deps the phone build does not use.
  '-DBUILD_WITH_WASM=OFF',
  '-DBUILD_WITH_FFI=OFF',
  '-DBUILD_WITH_MIMALLOC=OFF',
  '-DBUILD_WITH_GC_SECTIONS=ON',
  '-DPython3_EXECUTABLE=' + tools.python,
]
console.log('configuring ' + abi + ' (android-' + api + ')')
execFileSync(tools.cmake, configure, { stdio: 'inherit' })

console.log('patching native WebSocket ping/pong')
patchTxikiWsPing(tools.txiki)
patchTxikiFlock(tools.txiki)
patchTxikiPublish(tools.txiki)
patchTxikiAsyncContext(tools.txiki)
patchTxikiRequestAbort(tools.txiki)

console.log('building tjsc (bytecode compiler)')
execFileSync(tools.cmake, ['--build', build, '--target', 'tjsc', '--parallel'], { stdio: 'inherit' })
await rebuildTxikiWsBootstrap(tools, build, args)

console.log('building tjs (static)')
execFileSync(tools.cmake, ['--build', build, '--target', 'tjs', '--parallel'], { stdio: 'inherit' })

console.log('\nartifacts:')
const walk = (dir, depth = 0) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) { if (depth < 2) walk(p, depth + 1); continue }
    if (/\.(a|so|exe)$/.test(entry.name)) console.log('  ' + p)
  }
}
walk(build)
