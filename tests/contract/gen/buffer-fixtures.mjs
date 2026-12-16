// tests/contract/gen/buffer-fixtures.mjs - freeze Node's Buffer behaviour.
//
// Every expectation is produced by real Node, then stored as JSON-safe values
// (bytes become hex) so the same fixture can be replayed on QuickJS and Android.
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Buffer } from 'node:buffer'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(dirname(dirname(HERE)))
const OUT = join(ROOT, 'tests/contract/fixtures/buffer.cases.mjs')

const hex = (b) => b.toString('hex')

const STRINGS = [
  'hello',
  '',
  'h\u00e9llo',
  '\u4e16\u754c',
  '\ud83d\ude00 emoji',
  'line1\nline2\r\ntab\there',
  '\u0000null',
  'a'.repeat(100),
]
const ENCODINGS = ['utf8', 'hex', 'base64', 'base64url', 'latin1', 'ascii', 'utf16le', 'ucs2']

const encodeCases = []
for (const text of STRINGS) {
  for (const encoding of ENCODINGS) {
    // hex/base64 take a *text representation*, so feed them something valid
    const input = encoding === 'hex' ? 'deadbeef' : encoding === 'base64' || encoding === 'base64url' ? 'aGVsbG8=' : text
    const buffer = Buffer.from(input, encoding)
    encodeCases.push({ input, encoding, hex: hex(buffer), length: buffer.length, roundtrip: buffer.toString(encoding) })
  }
}

// Decoding arbitrary bytes back to strings, including invalid UTF-8.
const decodeCases = []
const BYTE_SETS = [
  [0x68, 0x65, 0x6c, 0x6c, 0x6f],
  [0xe4, 0xb8, 0x96, 0xe7, 0x95, 0x8c],
  [0xf0, 0x9f, 0x98, 0x80],
  [0xff, 0xfe, 0x41],
  [0x00, 0x01, 0x7f, 0x80, 0xff],
]
for (const bytes of BYTE_SETS) {
  const buffer = Buffer.from(bytes)
  const row = { hex: hex(buffer) }
  for (const encoding of ['utf8', 'latin1', 'ascii', 'hex', 'base64', 'base64url', 'utf16le']) {
    row[encoding] = buffer.toString(encoding)
  }
  decodeCases.push(row)
}

const numericCases = []
for (const [value, kind] of [
  [0, 'UInt8'], [255, 'UInt8'], [-1, 'Int8'], [-128, 'Int8'],
  [0x1234, 'UInt16LE'], [0x1234, 'UInt16BE'], [-2, 'Int16LE'],
  [0xdeadbeef, 'UInt32LE'], [0xdeadbeef, 'UInt32BE'], [-123456, 'Int32LE'],
  [1.5, 'FloatLE'], [-0.25, 'FloatBE'], [3.141592653589793, 'DoubleLE'],
]) {
  const size = kind.includes('32') ? 4 : kind.includes('16') ? 2 : kind.includes('Float') ? 4 : kind.includes('Double') ? 8 : 1
  const buffer = Buffer.alloc(size)
  const method = 'write' + kind
  const written = buffer[method](value, 0)
  const read = buffer['read' + kind](0)
  numericCases.push({ kind, value, size, written, hex: hex(buffer), read })
}
for (const [value, kind] of [[1234567890123n, 'BigUInt64LE'], [18446744073709551615n, 'BigUInt64BE'], [-42n, 'BigInt64LE']]) {
  const buffer = Buffer.alloc(8)
  buffer['write' + kind](value, 0)
  numericCases.push({ kind, value: value.toString(), size: 8, hex: hex(buffer), read: buffer['read' + kind](0).toString() })
}

const ops = {
  byteLength: STRINGS.map((text) => ({ text, utf8: Buffer.byteLength(text), latin1: Buffer.byteLength(text, 'latin1'), utf16le: Buffer.byteLength(text, 'utf16le'), hex: Buffer.byteLength('deadbeef', 'hex') })),
  concat: [
    { parts: ['hello', ' ', 'world'], hex: hex(Buffer.concat([Buffer.from('hello'), Buffer.from(' '), Buffer.from('world')])), total: 11 },
    { parts: ['abc', 'def'], total: 4, hex: hex(Buffer.concat([Buffer.from('abc'), Buffer.from('def')], 4)) },
  ],
  compare: [
    { a: 'abc', b: 'abd', result: Buffer.compare(Buffer.from('abc'), Buffer.from('abd')) },
    { a: 'abc', b: 'abc', result: Buffer.compare(Buffer.from('abc'), Buffer.from('abc')) },
    { a: 'abc', b: 'ab', result: Buffer.compare(Buffer.from('abc'), Buffer.from('ab')) },
    { a: 'ab', b: 'abc', result: Buffer.compare(Buffer.from('ab'), Buffer.from('abc')) },
  ],
  fill: [
    { value: 'ab', offset: 0, end: 5, hex: hex(Buffer.alloc(5).fill('ab')) },
    { value: 0x61, offset: 1, end: 3, hex: hex(Buffer.alloc(4).fill(0x61, 1, 3)) },
  ],
  indexOf: [
    { haystack: 'hello world', needle: 'world', result: Buffer.from('hello world').indexOf('world') },
    { haystack: 'hello world', needle: 'o', from: 5, result: Buffer.from('hello world').indexOf('o', 5) },
    { haystack: 'aaaa', needle: 'a', last: true, result: Buffer.from('aaaa').lastIndexOf('a') },
    { haystack: 'hello', needle: 'z', result: Buffer.from('hello').indexOf('z') },
  ],
  equals: [
    { a: 'abc', b: 'abc', result: Buffer.from('abc').equals(Buffer.from('abc')) },
    { a: 'abc', b: 'abd', result: Buffer.from('abc').equals(Buffer.from('abd')) },
    { a: 'abc', b: 'ab', result: Buffer.from('abc').equals(Buffer.from('ab')) },
  ],
  swap: [
    { kind: 16, hex: hex(Buffer.from([1, 2, 3, 4]).swap16()) },
    { kind: 32, hex: hex(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).swap32()) },
    { kind: 64, hex: hex(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]).swap64()) },
  ],
  isEncoding: ['utf8', 'utf-8', 'ucs2', 'binary', 'base64url', 'nope', 'UTF8'].map((label) => ({ label, result: Buffer.isEncoding(label) })),
  toJSON: { type: Buffer.from([1, 2, 3]).toJSON().type, data: Buffer.from([1, 2, 3]).toJSON().data },
}

const body = '// GENERATED by tests/contract/gen/buffer-fixtures.mjs - do not edit.\n'
  + 'export const encode = ' + JSON.stringify(encodeCases, null, 2) + '\n'
  + 'export const decode = ' + JSON.stringify(decodeCases, null, 2) + '\n'
  + 'export const numeric = ' + JSON.stringify(numericCases, null, 2) + '\n'
  + 'export const ops = ' + JSON.stringify(ops, null, 2) + '\n'
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, body)
console.log('wrote buffer.cases.mjs:', encodeCases.length, 'encode,', decodeCases.length, 'decode,', numericCases.length, 'numeric')
