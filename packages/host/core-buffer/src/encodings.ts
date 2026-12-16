/** Byte/string codecs for Buffer. Pure functions, no engine dependency.
 *
 * Everything here is implemented in JS because the phone has no Node crypto/buffer
 * internals: UTF-8 uses TextEncoder when present, the rest are direct table walks.
 */

/** Encodings Node accepts, normalised to their canonical name. */
const ALIASES: Record<string, string> = {
  utf8: 'utf8',
  'utf-8': 'utf8',
  utf16le: 'utf16le',
  'utf-16le': 'utf16le',
  ucs2: 'utf16le',
  'ucs-2': 'utf16le',
  latin1: 'latin1',
  binary: 'latin1',
  ascii: 'ascii',
  base64: 'base64',
  base64url: 'base64url',
  hex: 'hex',
}

/**
 * Canonicalise an encoding label.
 * @param label - user-supplied encoding, case insensitive.
 * @returns the canonical name, or undefined when unknown.
 */
export function normalizeEncoding(label: string): string | undefined {
  return ALIASES[String(label).toLowerCase()]
}

const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : undefined
const decoder = typeof TextDecoder === 'function' ? new TextDecoder() : undefined

/** Encode a string to UTF-8 bytes. */
export function utf8Encode(text: string): Uint8Array {
  if (encoder) return encoder.encode(text)
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1)
      if (low >= 0xdc00 && low <= 0xdfff) { code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00); i++ }
    }
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
  }
  return Uint8Array.from(out)
}

/** Decode UTF-8 bytes to a string, replacing invalid sequences like Node. */
export function utf8Decode(bytes: Uint8Array): string {
  if (decoder) return decoder.decode(bytes)
  let out = ''
  for (let i = 0; i < bytes.length; ) {
    const byte = bytes[i]
    let code = 0
    let size = 0
    if (byte < 0x80) { code = byte; size = 1 }
    else if ((byte & 0xe0) === 0xc0) { code = byte & 0x1f; size = 2 }
    else if ((byte & 0xf0) === 0xe0) { code = byte & 0x0f; size = 3 }
    else if ((byte & 0xf8) === 0xf0) { code = byte & 0x07; size = 4 }
    else { out += '\ufffd'; i++; continue }
    if (i + size > bytes.length) { out += '\ufffd'; break }
    let valid = true
    for (let k = 1; k < size; k++) {
      const next = bytes[i + k]
      if ((next & 0xc0) !== 0x80) { valid = false; break }
      code = (code << 6) | (next & 0x3f)
    }
    if (!valid) { out += '\ufffd'; i++; continue }
    if (code > 0xffff) {
      code -= 0x10000
      out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff))
    } else out += String.fromCharCode(code)
    i += size
  }
  return out
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** Base64 encode; `url` selects the URL-safe alphabet and drops padding like Node. */
export function base64Encode(bytes: Uint8Array, url = false): string {
  const table = url ? B64URL : B64
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0
    out += table[a >> 2]
    out += table[((a & 3) << 4) | (b >> 4)]
    out += i + 1 < bytes.length ? table[((b & 15) << 2) | (c >> 6)] : (url ? '' : '=')
    out += i + 2 < bytes.length ? table[c & 63] : (url ? '' : '=')
  }
  return out
}

const B64_LOOKUP = (() => {
  const map = new Int16Array(256).fill(-1)
  for (let i = 0; i < B64.length; i++) map[B64.charCodeAt(i)] = i
  map['-'.charCodeAt(0)] = 62
  map['_'.charCodeAt(0)] = 63
  return map
})()

/** Base64 decode; unknown characters are skipped, as Node does. */
export function base64Decode(text: string): Uint8Array {
  const out: number[] = []
  let acc = 0
  let bits = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 61) break // '=' terminates
    const value = B64_LOOKUP[code & 0xff]
    if (value < 0) continue
    acc = (acc << 6) | value
    bits += 6
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff) }
  }
  return Uint8Array.from(out)
}

const HEX = '0123456789abcdef'

/** Lower-case hex encode. */
export function hexEncode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += HEX[bytes[i] >> 4] + HEX[bytes[i] & 15]
  return out
}

/** Hex decode; stops at the first invalid pair, as Node does. */
export function hexDecode(text: string): Uint8Array {
  const out: number[] = []
  for (let i = 0; i + 1 < text.length; i += 2) {
    const hi = parseInt(text[i], 16)
    const lo = parseInt(text[i + 1], 16)
    if (Number.isNaN(hi) || Number.isNaN(lo)) break
    out.push((hi << 4) | lo)
  }
  return Uint8Array.from(out)
}

/** latin1: one byte per char, low 8 bits. */
export function latin1Encode(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}

/** latin1 decode: one char per byte. */
export function latin1Decode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i])
  return out
}

/** ascii encode is byte-for-byte identical to latin1 in Node: no masking happens. */
export function asciiEncode(text: string): Uint8Array {
  return latin1Encode(text)
}

/** ascii decode *does* mask: every byte is reduced to 7 bits. */
export function asciiDecode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] & 0x7f)
  return out
}

/** UTF-16LE: two bytes per code unit, little endian. */
export function utf16leEncode(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2)
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    out[i * 2] = code & 0xff
    out[i * 2 + 1] = code >> 8
  }
  return out
}

/** UTF-16LE decode; an odd trailing byte is dropped. */
export function utf16leDecode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8))
  return out
}

/** Dispatch an encode by canonical encoding name. */
export function encodeWith(encoding: string, text: string): Uint8Array {
  switch (encoding) {
    case 'utf8': return utf8Encode(text)
    case 'utf16le': return utf16leEncode(text)
    case 'latin1': return latin1Encode(text)
    case 'ascii': return asciiEncode(text)
    case 'hex': return hexDecode(text)
    case 'base64': return base64Decode(text)
    case 'base64url': return base64Decode(text)
    default: throw new TypeError('Unknown encoding: ' + encoding)
  }
}

/** Dispatch a decode by canonical encoding name. */
export function decodeWith(encoding: string, bytes: Uint8Array): string {
  switch (encoding) {
    case 'utf8': return utf8Decode(bytes)
    case 'utf16le': return utf16leDecode(bytes)
    case 'latin1': return latin1Decode(bytes)
    case 'ascii': return asciiDecode(bytes)
    case 'hex': return hexEncode(bytes)
    case 'base64': return base64Encode(bytes, false)
    case 'base64url': return base64Encode(bytes, true)
    default: throw new TypeError('Unknown encoding: ' + encoding)
  }
}
