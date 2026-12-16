// Build a patched COPY of the app bundle in which core-path picks the win32 flavor
// on win32 hosts. Repo artifacts are not touched; this only measures how far boot
// gets past the known path-flavor bug.
import { readFileSync, writeFileSync } from 'node:fs'

const src = readFileSync('../../../dist-dsh/dsh-app.mjs', 'utf8')

const fromModule = `    pathModule = {
      ...posix,
      posix,
      win32
    };`
const toModule = `    pathModule = {
      ...(globalThis.process && globalThis.process.platform === "win32" ? win32 : posix),
      posix,
      win32
    };`

const aliases = ['sep', 'delimiter', 'isAbsolute', 'normalize', 'join', 'resolve', 'relative', 'dirname', 'basename', 'extname', 'parse', 'format', 'toNamespacedPath']
let out = src
if (!out.includes(fromModule)) throw new Error('module literal not found')
out = out.replace(fromModule, toModule)
for (const a of aliases) {
  const from = '    ' + a + ' = posix.' + a + ';'
  const to = '    ' + a + ' = pathModule.' + a + ';'
  if (!out.includes(from)) throw new Error('alias not found: ' + a)
  out = out.replace(from, to)
}
writeFileSync('dsh-app-win32.mjs', out)
console.log('patched copy written, bytes=' + out.length)
