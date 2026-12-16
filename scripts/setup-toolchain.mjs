// scripts/setup-toolchain.mjs - put every build tool under the toolchain root.
//
//   node scripts/setup-toolchain.mjs           # fetch what is missing
//   node scripts/setup-toolchain.mjs --print   # show planned paths only
//
// Nothing is installed machine-wide and PATH is never read or written: the tools
// live in <root>/tools and toolchain.json records where. Consequences that matter:
//   * a second checkout on the same machine reuses the same root for free;
//   * uninstalling is `rm -rf <root>`;
//   * the machine's PATH stays exactly as its owner left it.
import {
  existsSync, mkdirSync, rmSync, openSync, writeSync, closeSync, renameSync, readdirSync, writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { loadToolchain, findConfigPath } from './toolchain.mjs'

const args = process.argv.slice(2)
const tools = loadToolchain(args)
const TOOLS = join(tools.root, 'tools')

const SOURCES = {
  cmake: 'https://github.com/Kitware/CMake/releases/download/v4.4.4/cmake-4.4.4-windows-x86_64.zip',
  ninja: 'https://github.com/ninja-build/ninja/releases/download/v1.13.2/ninja-win.zip',
  python: 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip',
  ndk: 'https://dl.google.com/android/repository/android-ndk-r27c-windows.zip',
}
const DEST = {
  cmake: join(TOOLS, 'cmake'),
  ninja: join(TOOLS, 'ninja'),
  python: join(TOOLS, 'python'),
  ndk: join(tools.root, 'android-ndk-r27c'),
}

if (args.includes('--print')) {
  for (const key of Object.keys(SOURCES)) console.log(key.padEnd(8) + DEST[key])
  console.log('config   ' + (findConfigPath(args) ?? join(tools.root, 'toolchain.json') + ' (will be written)'))
  process.exit(0)
}

async function download(url, out) {
  if (existsSync(out)) return out
  console.log('fetching ' + url)
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(1800000) })
  if (!res.ok || !res.body) throw new Error(url + ': HTTP ' + res.status)
  mkdirSync(join(out, '..'), { recursive: true })
  const fd = openSync(out + '.part', 'w')
  let received = 0
  let tick = Date.now()
  try {
    for await (const chunk of res.body) {
      writeSync(fd, chunk)
      received += chunk.byteLength
      if (Date.now() - tick > 5000) { tick = Date.now(); console.log('  ' + (received / 1e6).toFixed(1) + ' MB') }
    }
  } finally { closeSync(fd) }
  renameSync(out + '.part', out)
  console.log('  ' + (received / 1e6).toFixed(1) + ' MB')
  return out
}

mkdirSync(TOOLS, { recursive: true })
const cache = join(tools.root, 'downloads')
mkdirSync(cache, { recursive: true })

for (const key of Object.keys(SOURCES)) {
  if (existsSync(DEST[key])) { console.log('have ' + key); continue }
  const zip = await download(SOURCES[key], join(cache, key + '.zip'))
  console.log('extracting ' + key)
  mkdirSync(DEST[key], { recursive: true })
  // tar on Windows 10+ reads zips, so no extra unzip dependency.
  try { execFileSync('tar', ['-xf', zip, '-C', DEST[key]], { stdio: 'inherit' }) } catch { console.log('  tar reported errors; continuing') }
  // GitHub archives often wrap everything in one directory; flatten it.
  const entries = readdirSync(DEST[key])
  if (entries.length === 1 && !entries[0].includes('.')) {
    const nested = join(DEST[key], entries[0])
    for (const child of readdirSync(nested)) {
      execFileSync('cmd', ['/c', 'move', join(nested, child), DEST[key]], { stdio: 'ignore' })
    }
    rmSync(nested, { recursive: true, force: true })
  }
}

const configPath = findConfigPath(args) ?? join(tools.root, 'toolchain.json')
if (!existsSync(configPath)) {
  writeFileSync(configPath, JSON.stringify({
    $comment: 'Toolchain paths for dshm. Relative to `root`. Nothing here needs PATH.',
    root: tools.root,
    tools: { cmake: 'tools/cmake/bin/cmake.exe', ninja: 'tools/ninja/ninja.exe', python: 'tools/python/python.exe' },
    ndk: 'android-ndk-r27c', txiki: 'txiki.js', build: 'build', out: 'out',
  }, null, 2) + '\n')
  console.log('wrote ' + configPath)
}
console.log('\nnext: node scripts/toolchain.mjs')
