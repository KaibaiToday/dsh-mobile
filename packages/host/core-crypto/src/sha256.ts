/** SHA-256 and HMAC-SHA256 in plain JavaScript.
 *
 * A phone host cannot call into OpenSSL, and session-log content addressing needs a
 * real digest, so the algorithm is implemented here and verified against Node's
 * crypto in tests/contract/fixtures/crypto.cases.mjs.
 */

import { IncrementalSha256 } from './incremental-sha256.ts'

/** Compute a one-shot digest using the same bounded state as streamed files. */
export function sha256(message: Uint8Array): Uint8Array { return new IncrementalSha256().update(message).digest() }

/**
 * HMAC-SHA256.
 * @param key - secret key bytes.
 * @param message - message bytes.
 */
export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const blockSize = 64
  let paddedKey = key.length > blockSize ? sha256(key) : key
  if (paddedKey.length < blockSize) {
    const grown = new Uint8Array(blockSize)
    grown.set(paddedKey)
    paddedKey = grown
  }
  const inner = new Uint8Array(blockSize + message.length)
  const outer = new Uint8Array(blockSize + 32)
  for (let i = 0; i < blockSize; i++) {
    inner[i] = paddedKey[i] ^ 0x36
    outer[i] = paddedKey[i] ^ 0x5c
  }
  inner.set(message, blockSize)
  outer.set(sha256(inner), blockSize)
  return sha256(outer)
}

/**
 * SHA-1 over the message bytes.
 *
 * The extension registry uses SHA-1 as a cache-key digest for module metadata, where the
 * value only has to be stable and cheap — not collision resistant, and never the basis of a
 * security decision. Implemented here because the engine has no crypto hash API.
 */
export function sha1(message: Uint8Array): Uint8Array {
  const bytes = padMessage(message, 64, false)
  let h0 = 0x67452301
  let h1 = 0xefcdab89
  let h2 = 0x98badcfe
  let h3 = 0x10325476
  let h4 = 0xc3d2e1f0
  const w = new Uint32Array(80)
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const p = offset + i * 4
      w[i] = (bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]
    }
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = (x << 1) | (x >>> 31)
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4
    for (let i = 0; i < 80; i++) {
      let f: number
      let k: number
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999 }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1 }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc }
      else { f = b ^ c ^ d; k = 0xca62c1d6 }
      const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[i]) >>> 0
      e = d
      d = c
      c = (b << 30) | (b >>> 2)
      b = a
      a = temp
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
  }
  const out = new Uint8Array(20)
  const words = [h0, h1, h2, h3, h4]
  for (let i = 0; i < 5; i++) {
    out[i * 4] = (words[i] >>> 24) & 0xff
    out[i * 4 + 1] = (words[i] >>> 16) & 0xff
    out[i * 4 + 2] = (words[i] >>> 8) & 0xff
    out[i * 4 + 3] = words[i] & 0xff
  }
  return out
}

/** Append the 0x80 marker, zero padding and the 64-bit length in bits. */
function padMessage(message: Uint8Array, blockSize: number, littleEndian: boolean): Uint8Array {
  const totalLength = Math.ceil((message.length + 9) / blockSize) * blockSize
  const padded = new Uint8Array(totalLength)
  padded.set(message, 0)
  padded[message.length] = 0x80
  const bitLength = message.length * 8
  const view = new DataView(padded.buffer)
  if (littleEndian) view.setUint32(totalLength - 8, bitLength >>> 0, true)
  else {
    view.setUint32(totalLength - 8, Math.floor(bitLength / 0x100000000), false)
    view.setUint32(totalLength - 4, bitLength >>> 0, false)
  }
  return padded
}
