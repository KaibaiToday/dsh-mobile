// tests/host/buffer.spec.mjs - node:buffer against expectations frozen from Node.
import { Buffer, constants, isUtf8 } from '../../dist-host/core-buffer.js'
import { encode, decode, numeric, ops } from '../contract/fixtures/buffer.cases.mjs'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}
const hex = (b) => {
  let s = ''
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16)
  return s
}

// --- construction and encodings -------------------------------------------
check('from-encode-matches-node', () => {
  for (const c of encode) {
    const buffer = Buffer.from(c.input, c.encoding)
    if (hex(buffer) !== c.hex) { fail('encode ' + c.encoding + ' ' + JSON.stringify(c.input), 'expected ' + c.hex + ' got ' + hex(buffer)); return false }
    if (buffer.length !== c.length) { fail('length ' + c.encoding, 'expected ' + c.length + ' got ' + buffer.length); return false }
    if (buffer.toString(c.encoding) !== c.roundtrip) { fail('roundtrip ' + c.encoding, 'expected ' + JSON.stringify(c.roundtrip) + ' got ' + JSON.stringify(buffer.toString(c.encoding))); return false }
  }
  return true
})

check('toString-matches-node', () => {
  for (const row of decode) {
    const buffer = Buffer.from(row.hex, 'hex')
    for (const encoding of ['utf8', 'latin1', 'ascii', 'hex', 'base64', 'base64url', 'utf16le']) {
      const actual = buffer.toString(encoding)
      if (actual !== row[encoding]) { fail('decode ' + encoding + ' ' + row.hex, 'expected ' + JSON.stringify(row[encoding]) + ' got ' + JSON.stringify(actual)); return false }
    }
  }
  return true
})

check('instanceof-uint8array', () => Buffer.from('abc') instanceof Uint8Array)
check('isBuffer', () => Buffer.isBuffer(Buffer.alloc(1)) === true && Buffer.isBuffer(new Uint8Array(1)) === false)
check('alloc-zero-filled', () => { const b = Buffer.alloc(4); return b[0] === 0 && b[3] === 0 && b.length === 4 })
check('from-arraybuffer-shares-memory', () => {
  const ab = new ArrayBuffer(4)
  const view = Buffer.from(ab)
  view[0] = 7
  return new Uint8Array(ab)[0] === 7
})
check('from-buffer-copies', () => {
  const source = Buffer.from('abc')
  const copy = Buffer.from(source)
  copy[0] = 0x7a
  return source[0] === 0x61
})
check('subarray-is-a-view', () => {
  const buffer = Buffer.from('abcd')
  const view = buffer.subarray(1, 3)
  view[0] = 0x7a
  return buffer[1] === 0x7a && view instanceof Buffer
})

// --- numeric accessors -----------------------------------------------------
check('numeric-matches-node', () => {
  for (const c of numeric) {
    const buffer = Buffer.alloc(c.size)
    if (c.size === 8 && /Big/.test(c.kind)) buffer['write' + c.kind](BigInt(c.value), 0)
    else buffer['write' + c.kind](c.value, 0)
    if (hex(buffer) !== c.hex) { fail('numeric ' + c.kind, 'expected ' + c.hex + ' got ' + hex(buffer)); return false }
    const read = buffer['read' + c.kind](0)
    const expected = /Big/.test(c.kind) ? BigInt(c.read) : c.read
    const actual = /Big/.test(c.kind) ? read : (typeof expected === 'number' ? Number(read) : read)
    if (String(actual) !== String(expected) && actual !== expected) { fail('numeric read ' + c.kind, 'expected ' + expected + ' got ' + actual); return false }
  }
  return true
})

check('read-out-of-range-throws', () => {
  try { Buffer.alloc(2).readUInt32LE(0); return false } catch (e) { return e instanceof RangeError }
})

// --- operations ------------------------------------------------------------
check('byteLength-matches-node', () => {
  for (const row of ops.byteLength) {
    if (Buffer.byteLength(row.text) !== row.utf8) { fail('byteLength utf8 ' + row.text); return false }
    if (Buffer.byteLength(row.text, 'latin1') !== row.latin1) { fail('byteLength latin1 ' + row.text); return false }
    if (Buffer.byteLength(row.text, 'utf16le') !== row.utf16le) { fail('byteLength utf16le ' + row.text); return false }
  }
  return true
})

check('concat-matches-node', () => {
  for (const c of ops.concat) {
    const parts = c.parts.map((p) => Buffer.from(p))
    const joined = c.total === undefined ? Buffer.concat(parts) : Buffer.concat(parts, c.total)
    if (hex(joined) !== c.hex) { fail('concat', 'expected ' + c.hex + ' got ' + hex(joined)); return false }
  }
  return true
})

check('compare-matches-node', () => {
  for (const c of ops.compare) {
    const actual = Buffer.compare(Buffer.from(c.a), Buffer.from(c.b))
    if (Math.sign(actual) !== Math.sign(c.result)) { fail('compare ' + c.a + '/' + c.b, 'expected ' + c.result + ' got ' + actual); return false }
  }
  return true
})

check('fill-matches-node', () => {
  const a = Buffer.alloc(5).fill('ab')
  if (hex(a) !== ops.fill[0].hex) { fail('fill string', 'expected ' + ops.fill[0].hex + ' got ' + hex(a)); return false }
  const b = Buffer.alloc(4).fill(0x61, 1, 3)
  if (hex(b) !== ops.fill[1].hex) { fail('fill number', 'expected ' + ops.fill[1].hex + ' got ' + hex(b)); return false }
  return true
})

check('indexOf-matches-node', () => {
  for (const c of ops.indexOf) {
    const haystack = Buffer.from(c.haystack)
    const actual = c.last ? haystack.lastIndexOf(c.needle) : haystack.indexOf(c.needle, c.from)
    if (actual !== c.result) { fail('indexOf ' + c.haystack + '/' + c.needle, 'expected ' + c.result + ' got ' + actual); return false }
  }
  return true
})

check('equals-matches-node', () => {
  for (const c of ops.equals) {
    const actual = Buffer.from(c.a).equals(Buffer.from(c.b))
    if (actual !== c.result) { fail('equals ' + c.a + '/' + c.b); return false }
  }
  return true
})

check('swap-matches-node', () => {
  const a = Buffer.from([1, 2, 3, 4]).swap16()
  if (hex(a) !== ops.swap[0].hex) { fail('swap16', 'expected ' + ops.swap[0].hex + ' got ' + hex(a)); return false }
  const b = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).swap32()
  if (hex(b) !== ops.swap[1].hex) { fail('swap32'); return false }
  const c = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).swap64()
  if (hex(c) !== ops.swap[2].hex) { fail('swap64'); return false }
  return true
})

check('isEncoding-matches-node', () => {
  for (const row of ops.isEncoding) {
    if (Buffer.isEncoding(row.label) !== row.result) { fail('isEncoding ' + row.label); return false }
  }
  return true
})

check('toJSON-matches-node', () => {
  const json = Buffer.from([1, 2, 3]).toJSON()
  return json.type === ops.toJSON.type && JSON.stringify(json.data) === JSON.stringify(ops.toJSON.data)
})

check('write-returns-byte-count', () => {
  const buffer = Buffer.alloc(4)
  const written = buffer.write('abcdef')
  return written === 4 && buffer.toString() === 'abcd'
})
check('constants-exist', () => constants.MAX_LENGTH > 0)
check('isUtf8-detects-valid', () => isUtf8(Buffer.from('\u4e16\u754c')) === true)

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
