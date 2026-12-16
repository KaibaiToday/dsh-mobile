// scripts/download-toolchain.mjs - fetch the Android NDK without a package manager.
//
// The NDK is a plain zip with its own clang; no JDK or Android Studio is needed to
// build a native static library. Kept outside the repo (LOCALAPPDATA) so the
// checkout stays small.
//
//   node scripts/download-toolchain.mjs [--ndk] [--txiki]
import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { loadToolchain } from './toolchain.mjs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

// The root comes from the toolchain config; PATH is never consulted.
const ROOT = loadToolchain(process.argv.slice(2)).root
const NDK_URL = 'https://dl.google.com/android/repository/android-ndk-r27c-windows.zip'
const TXIKI_URL = 'https://codeload.github.com/saghul/txiki.js/tar.gz/refs/heads/master'

mkdirSync(ROOT, { recursive: true })

async function download(url, out) {
  if (existsSync(out) && statSync(out).size > 1024 * 1024) {
    console.log('already have ' + out + ' (' + (statSync(out).size / 1e6).toFixed(0) + ' MB)')
    return out
  }
  console.log('downloading ' + url)
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(1800000) })
  if (!res.ok || !res.body) throw new Error('HTTP ' + res.status)
  const total = Number(res.headers.get('content-length') ?? 0)
  let received = 0
  let lastTick = 0
  const counter = new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength
      const now = Date.now()
      if (now - lastTick > 5000) {
        lastTick = now
        const pct = total ? ((received / total) * 100).toFixed(1) + '%' : '?'
        console.log('  ' + (received / 1e6).toFixed(0) + ' MB / ' + (total / 1e6).toFixed(0) + ' MB (' + pct + ')')
      }
      controller.enqueue(chunk)
    },
  })
  await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(out))
  console.log('saved ' + out + ' (' + (statSync(out).size / 1e6).toFixed(0) + ' MB)')
  return out
}

const args = new Set(process.argv.slice(2))
const wantNdk = args.has('--ndk') || args.size === 0
const wantTxiki = args.has('--txiki') || args.size === 0

if (wantNdk) await download(NDK_URL, join(ROOT, 'android-ndk-r27c-windows.zip'))
if (wantTxiki) await download(TXIKI_URL, join(ROOT, 'txiki-js.tar.gz'))
console.log('toolchain dir: ' + ROOT)
