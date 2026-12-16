import { mkdirSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain, assertToolchain } from './toolchain.mjs'
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const abi = args.includes('--abi') ? args[args.indexOf('--abi') + 1] : 'arm64-v8a'
if (!['arm64-v8a', 'x86_64'].includes(abi)) throw new Error('Unsupported image helper ABI')
const tools = assertToolchain(loadToolchain(args))
const build = join(tools.build, 'android-image-' + abi)
const out = join(tools.out, 'android-' + abi)
mkdirSync(out, { recursive: true })
execFileSync(tools.cmake, ['-S', join(root, 'apps/android/image'), '-B', build, '-G', 'Ninja', '-DCMAKE_MAKE_PROGRAM=' + tools.ninja, '-DCMAKE_TOOLCHAIN_FILE=' + join(tools.ndk, 'build/cmake/android.toolchain.cmake'), '-DANDROID_ABI=' + abi, '-DANDROID_PLATFORM=android-29', '-DCMAKE_BUILD_TYPE=Release'], { stdio: 'inherit' })
execFileSync(tools.cmake, ['--build', build], { stdio: 'inherit' })
copyFileSync(join(build, 'libdshm_image.so'), join(out, 'libdshm_image.so'))
console.log('image helper: ' + join(out, 'libdshm_image.so'))
