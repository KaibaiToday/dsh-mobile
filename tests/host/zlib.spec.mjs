// tests/host/zlib.spec.mjs - node:zlib adapter behaviour.
import { installEngineGlobals } from '../../dist-runtime/index.js'
installEngineGlobals({ entropy: { randomBytes: (n) => new Uint8Array(n) } })

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = async (name, fn) => {
  checks++
  try { if ((await fn()) !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

import { gzip, gunzip, zstdCompress, zstdDecompress, setZlibProvider, constants } from '../../dist-host/core-zlib.js'

// A trivial fake backend: the adapter's job is dispatch and Buffer shaping, which is
// what can be verified without a real compressor.
setZlibProvider({
  async gzip(data) { return Uint8Array.from([0x1f, 0x8b, ...data]) },
  async gunzip(data) { return data.subarray(2) },
  async zstdCompress(data) { return Uint8Array.from([0x28, 0xb5, ...data]) },
  async zstdDecompress(data) { return data.subarray(2) },
})

await check('gzip-returns-buffer-through-provider', async () => {
  const result = await gzip('abc')
  return result instanceof Uint8Array && result[0] === 0x1f && result[1] === 0x8b && result.length === 5
})

await check('gunzip-roundtrip', async () => {
  const round = await gunzip(await gzip('payload'))
  return round.toString('utf8') === 'payload'
})

await check('zstd-roundtrip', async () => {
  const round = await zstdDecompress(await zstdCompress('log line'))
  return round.toString('utf8') === 'log line'
})

await check('accepts-string-and-buffer', async () => {
  const fromString = await gzip('x')
  const fromBuffer = await gzip(Uint8Array.of(0x78))
  return fromString.length === 3 && fromBuffer.length === 3
})

await check('sync-api-fails-loudly', async () => {
  const { gzipSync } = await import('../../dist-host/core-zlib.js')
  try { gzipSync(); return false } catch (e) { return e.code === 'ERR_ZLIB_NO_SYNC' }
})

await check('missing-provider-fails-loudly', async () => {
  setZlibProvider(undefined)
  try { await gzip('x'); return false }
  catch (e) { return e.code === 'ERR_ZLIB_NO_PROVIDER' }
})

await check('constants-exposed', async () => constants.Z_BEST_SPEED === 1)

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
