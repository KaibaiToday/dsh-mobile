// scripts/fetch-txiki-deps.mjs - fill the empty submodule dirs of the txiki.js copy.
//
// A codeload tarball carries no submodules, so each dependency is fetched here.
//
// Two lessons are baked in:
//  * libwebsockets is pinned to the exact commit txiki.js records, because the
//    carried patches under patches/ only apply to that tree (a release tag is a
//    different tree and the patches fail).
//  * mbedtls uses its *release* archive, not the source tarball: only the release
//    bundles the `framework` submodule that mbedtls refuses to configure without.
import { existsSync, mkdirSync, rmSync, openSync, writeSync, closeSync, renameSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { loadToolchain } from './toolchain.mjs'

// Root and paths come from the toolchain config, not from PATH.
const tools = loadToolchain(process.argv.slice(2))
const ROOT = tools.root
const TXIKI = tools.txiki
const CACHE = join(ROOT, 'deps-cache')
mkdirSync(CACHE, { recursive: true })

const DEPS = [
  { name: 'libuv', url: 'https://codeload.github.com/libuv/libuv/tar.gz/refs/heads/v1.x' },
  { name: 'quickjs', url: 'https://codeload.github.com/quickjs-ng/quickjs/tar.gz/refs/heads/master' },
  { name: 'mimalloc', url: 'https://codeload.github.com/microsoft/mimalloc/tar.gz/refs/heads/main' },
  { name: 'mbedtls', url: 'https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-3.6.7/mbedtls-3.6.7.tar.bz2', tarFlag: '-xjf' },
  { name: 'libwebsockets', url: 'https://codeload.github.com/warmcat/libwebsockets/tar.gz/5f39aa483715b813f4d85a692fcb361b5d8d0c1b' },
]

for (const dep of DEPS) {
  const dest = join(TXIKI, 'deps', dep.name)
  if (existsSync(join(dest, 'CMakeLists.txt')) && process.argv.indexOf('--force-' + dep.name) < 0) {
    console.log('have ' + dep.name)
    continue
  }
  const tgz = join(CACHE, dep.name + '.tar')
  if (!existsSync(tgz)) {
    console.log('fetching ' + dep.name)
    const res = await fetch(dep.url, { redirect: 'follow', signal: AbortSignal.timeout(900000) })
    if (!res.ok || !res.body) throw new Error(dep.name + ': HTTP ' + res.status)
    const handle = openSync(tgz + '.part', 'w')
    let received = 0
    let lastTick = Date.now()
    try {
      for await (const chunk of res.body) {
        writeSync(handle, chunk)
        received += chunk.byteLength
        if (Date.now() - lastTick > 5000) { lastTick = Date.now(); console.log('  ' + (received / 1e6).toFixed(1) + ' MB') }
      }
    } finally { closeSync(handle) }
    renameSync(tgz + '.part', tgz)
    console.log('  ' + (received / 1e6).toFixed(1) + ' MB total')
  }
  const stage = join(CACHE, dep.name + '-x')
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  try {
    // Some deps ship symlinks (libwebsockets does); Windows cannot create them and
    // tar exits non-zero for those entries only. The sources we need are still there.
    execFileSync('tar', [dep.tarFlag ?? '-xzf', tgz, '-C', stage], { stdio: 'inherit' })
  } catch {
    console.log('  tar reported errors (symlinks); continuing')
  }
  const inner = execFileSync('cmd', ['/c', 'dir', '/b', stage], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)[0]
  rmSync(dest, { recursive: true, force: true })
  execFileSync('cmd', ['/c', 'move', join(stage, inner), dest], { stdio: 'inherit' })
  console.log('installed deps/' + dep.name)
}
console.log('deps ready')
