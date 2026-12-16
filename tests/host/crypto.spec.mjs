// tests/host/crypto.spec.mjs - node:crypto under Node and QuickJS.
import { installEngineGlobals } from '../../dist-runtime/index.js'
import * as crypto from '../../dist-host/core-crypto.js'
import { sha256 as shaCases, hmac as hmacCases } from '../contract/fixtures/crypto.cases.mjs'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
installEngineGlobals({ entropy: { randomBytes: (n) => crypto.randomBytes(n) } })

// Deterministic entropy so the spec asserts shape, not luck.
let counter = 0
crypto.setEntropySource({ randomBytes: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (counter++ * 37 + 11) & 0xff; return b } })

let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

check('sha256-matches-node', () => {
  for (const c of shaCases) {
    const actual = crypto.createHash('sha256').update(c.input, 'utf8').digest('hex')
    if (actual !== c.hex) { fail('sha256 ' + JSON.stringify(c.input.slice(0, 12)), 'expected ' + c.hex + ' got ' + actual); return false }
  }
  return true
})

check('hmac-matches-node', () => {
  for (const c of hmacCases) {
    const actual = crypto.createHmac('sha256', c.key).update(c.input, 'utf8').digest('hex')
    if (actual !== c.hex) { fail('hmac ' + JSON.stringify(c.key.slice(0, 8)), 'expected ' + c.hex + ' got ' + actual); return false }
  }
  return true
})

check('digest-without-encoding-is-buffer', () => {
  const digest = crypto.createHash('sha256').update('abc').digest()
  return digest instanceof Uint8Array && digest.length === 32
})

check('hash-chains-updates', () => {
  const chained = crypto.createHash('sha256').update('ab').update('c').digest('hex')
  const single = crypto.createHash('sha256').update('abc').digest('hex')
  return chained === single
})

check('random-bytes-length', () => crypto.randomBytes(32).length === 32)

check('random-uuid-shape', () => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(crypto.randomUUID()))

check('timing-safe-equal', () => {
  const a = crypto.randomBytes(16)
  const b = Uint8Array.from(a)
  const c = Uint8Array.from(a); c[0] ^= 1
  return crypto.timingSafeEqual(a, b) === true && crypto.timingSafeEqual(a, c) === false
})

check('timing-safe-equal-rejects-length-mismatch', () => {
  try { crypto.timingSafeEqual(new Uint8Array(2), new Uint8Array(3)); return false }
  catch (e) { return e instanceof RangeError }
})

check('no-entropy-fails-loudly', () => {
  crypto.setEntropySource(undefined)
  try { crypto.randomBytes(4); return false }
  catch (e) { return e.code === 'ERR_CRYPTO_NO_ENTROPY' }
  finally { crypto.setEntropySource({ randomBytes: (n) => new Uint8Array(n) }) }
})

check('unknown-algorithm-throws', () => {
  try { crypto.createHash('md5'); return false } catch (e) { return String(e.message).includes('unsupported') }
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
