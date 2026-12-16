// tests/host/url.spec.mjs - node:url conversions under Node and QuickJS.
import { installEngineGlobals } from '../../dist-runtime/index.js'
import { fileURLToPath, pathToFileURL } from '../../dist-host/core-url.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
installEngineGlobals({ entropy: { randomBytes: (n) => new Uint8Array(n) } })

let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

check('fileURLToPath-plain', () => fileURLToPath('file:///home/user/a.txt') === '/home/user/a.txt')
check('fileURLToPath-decodes-escapes', () => fileURLToPath('file:///a%20b/c.txt') === '/a b/c.txt')
check('fileURLToPath-non-ascii', () => fileURLToPath('file:///' + encodeURIComponent('\u4e16\u754c')) === '/\u4e16\u754c')
check('fileURLToPath-accepts-URL', () => fileURLToPath(new URL('file:///x/y')) === '/x/y')
check('fileURLToPath-rejects-http', () => {
  try { fileURLToPath('https://example.com/a'); return false } catch (e) { return e instanceof TypeError }
})

check('pathToFileURL-plain', () => pathToFileURL('/tmp/a.txt').href === 'file:///tmp/a.txt')
check('pathToFileURL-encodes-space', () => pathToFileURL('/tmp/a b.txt').href === 'file:///tmp/a%20b.txt')
check('roundtrip', () => {
  const original = '/data/user/0/app/files/session.jsonl'
  return fileURLToPath(pathToFileURL(original)) === original
})
check('roundtrip-with-space', () => {
  const original = '/data/a b/c.txt'
  return fileURLToPath(pathToFileURL(original)) === original
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
