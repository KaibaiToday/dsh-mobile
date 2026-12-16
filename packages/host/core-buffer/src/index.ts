/** Host implementation of node:buffer.
 *
 * Buffer is a Uint8Array subclass, exactly as in Node, so `instanceof` checks and
 * structural use by streams keep working. The encodings live in ./encodings.ts;
 * this file is the class, its statics, and the numeric accessors.
 *
 * Deliberate deviation: allocUnsafe() returns zeroed memory. Node trades safety for
 * speed there; a phone host has no uninitialised-pool to hand out, and leaking old
 * heap bytes into a Buffer would be a real vulnerability.
 */
import {
  base64Decode, base64Encode, decodeWith, encodeWith, hexDecode, hexEncode,
  normalizeEncoding, utf8Encode,
} from './encodings.ts'

/** Node's buffer.constants. */
export const constants = {
  MAX_LENGTH: 4294967296,
  MAX_STRING_LENGTH: 536870888,
}

const poolSize = 8192

function assertNumber(value: unknown, name: string): number {
  if (typeof value !== 'number') throw new TypeError('The "' + name + '" argument must be of type number')
  return value
}

function checkRange(value: number, min: number, max: number, name: string): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError('The value of "' + name + '" is out of range. It must be >= ' + min + ' and <= ' + max + '. Received ' + value)
  }
  return value
}

type Encoding = string

/**
 * A Node-compatible Buffer backed by Uint8Array storage.
 */
export class Buffer extends Uint8Array {
  /** Marks real Buffers; the dock test for `Buffer.isBuffer`. */
  static readonly poolSize = poolSize

  /**
   * Create a Buffer from a string, array, ArrayBuffer view, or another Buffer.
   * @param value - source value.
   * @param encodingOrOffset - encoding for strings, byte offset for ArrayBuffers.
   * @param length - byte length when the first argument is an ArrayBuffer.
   */
  static from(value: unknown, encodingOrOffset?: Encoding | number, length?: number): Buffer {
    if (typeof value === 'string') {
      const encoding = normalizeEncoding(String(encodingOrOffset ?? 'utf8'))
      if (!encoding) throw new TypeError('Unknown encoding: ' + encodingOrOffset)
      return Buffer.#wrap(encodeWith(encoding, value))
    }
    if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer)) {
      const offset = encodingOrOffset === undefined ? 0 : assertNumber(encodingOrOffset, 'byteOffset')
      const size = length === undefined ? value.byteLength - offset : assertNumber(length, 'length')
      return Buffer.#wrap(new Uint8Array(value as ArrayBuffer, offset, size))
    }
    if (ArrayBuffer.isView(value)) {
      const view = value as ArrayBufferView
      const bytes = new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength)
      return Buffer.#wrap(Uint8Array.from(bytes))
    }
    if (value && typeof (value as Iterable<number>)[Symbol.iterator] === 'function') {
      return Buffer.#wrap(Uint8Array.from(value as Iterable<number>))
    }
    if (value && typeof value === 'object' && typeof (value as { length?: number }).length === 'number') {
      return Buffer.#wrap(Uint8Array.from(value as ArrayLike<number>))
    }
    throw new TypeError('The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array')
  }

  /** Allocate a zero-filled Buffer. */
  static alloc(size: number, fill?: string | number | Uint8Array, encoding?: Encoding): Buffer {
    const length = checkRange(assertNumber(size, 'size'), 0, constants.MAX_LENGTH, 'size')
    const buffer = Buffer.#wrap(new Uint8Array(length))
    if (fill !== undefined && fill !== 0) buffer.fill(fill, 0, length, encoding)
    return buffer
  }

  /** Allocate without initialising; zeroed here on purpose (see the file header). */
  static allocUnsafe(size: number): Buffer {
    return Buffer.alloc(size)
  }

  /** Alias Node keeps for API compatibility. */
  static allocUnsafeSlow(size: number): Buffer {
    return Buffer.alloc(size)
  }

  /** Concatenate Buffers into one. */
  static concat(list: readonly Uint8Array[], totalLength?: number): Buffer {
    const items = Array.from(list)
    for (const item of items) {
      if (!(item instanceof Uint8Array)) throw new TypeError('The "list" argument must be an instance of Array')
    }
    let total = totalLength === undefined ? items.reduce((sum, item) => sum + item.length, 0) : assertNumber(totalLength, 'totalLength')
    total = checkRange(total, 0, constants.MAX_LENGTH, 'totalLength')
    const out = Buffer.#wrap(new Uint8Array(total))
    let offset = 0
    for (const item of items) {
      if (offset >= total) break
      const slice = item.subarray(0, Math.min(item.length, total - offset))
      out.set(slice, offset)
      offset += slice.length
    }
    return out
  }

  /** True for real Buffers (not plain Uint8Arrays). */
  static isBuffer(value: unknown): value is Buffer {
    return value instanceof Buffer
  }

  /** Byte length of a string under an encoding. */
  static byteLength(value: string | Uint8Array | ArrayBuffer, encoding?: Encoding): number {
    if (typeof value === 'string') {
      const canonical = normalizeEncoding(String(encoding ?? 'utf8'))
      if (!canonical) throw new TypeError('Unknown encoding: ' + encoding)
      return encodeWith(canonical, value).length
    }
    if (value instanceof ArrayBuffer) return value.byteLength
    if (ArrayBuffer.isView(value)) return value.byteLength
    throw new TypeError('The "string" argument must be of type string or an instance of Buffer')
  }

  /** Lexicographic compare of two Buffers; the sort comparator. */
  static compare(a: Uint8Array, b: Uint8Array): number {
    return compareBytes(a, b)
  }

  /** Node 18+: true when the label names a known encoding. */
  static isEncoding(encoding: string): boolean {
    return normalizeEncoding(encoding) !== undefined
  }

  /** Wrap raw bytes as a Buffer view without copying. */
  static #wrap(bytes: Uint8Array): Buffer {
    return new Buffer(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)
  }

  /** Decode a slice of this Buffer. */
  toString(encoding?: Encoding, start?: number, end?: number): string {
    const canonical = normalizeEncoding(String(encoding ?? 'utf8'))
    if (!canonical) throw new TypeError('Unknown encoding: ' + encoding)
    const from = start === undefined ? 0 : checkRange(start, 0, this.length, 'start')
    const to = end === undefined ? this.length : checkRange(end, from, this.length, 'end')
    return decodeWith(canonical, this.subarray(from, to))
  }

  /** JSON form: `{ type: 'Buffer', data: [...] }`. */
  toJSON(): { type: 'Buffer'; data: number[] } {
    return { type: 'Buffer', data: Array.from(this) }
  }

  /** Byte equality. */
  equals(other: Uint8Array): boolean {
    if (this === other) return true
    if (!(other instanceof Uint8Array) || this.length !== other.length) return false
    for (let i = 0; i < this.length; i++) if (this[i] !== other[i]) return false
    return true
  }

  /** Three-way compare against another Buffer. */
  compare(other: Uint8Array, targetStart = 0, targetEnd = other.length, sourceStart = 0, sourceEnd = this.length): number {
    return compareBytes(
      this.subarray(sourceStart, sourceEnd),
      other.subarray(targetStart, targetEnd),
    )
  }

  /** Copy a slice into another Buffer. */
  copy(target: Uint8Array, targetStart = 0, sourceStart = 0, sourceEnd = this.length): number {
    const from = Math.min(sourceStart, this.length)
    const to = Math.min(sourceEnd, this.length)
    const count = Math.max(0, Math.min(to - from, target.length - targetStart))
    target.set(this.subarray(from, from + count), targetStart)
    return count
  }

  /** Fill a range with a value, returning this Buffer. */
  fill(value: string | number | Uint8Array, offset?: number, end?: number, encoding?: Encoding): this {
    const from = offset === undefined ? 0 : checkRange(offset, 0, this.length, 'offset')
    const to = end === undefined ? this.length : checkRange(end, from, this.length, 'end')
    let pattern: Uint8Array
    if (typeof value === 'string') {
      const canonical = normalizeEncoding(String(encoding ?? 'utf8'))
      if (!canonical) throw new TypeError('Unknown encoding: ' + encoding)
      pattern = encodeWith(canonical, value)
    } else if (typeof value === 'number') {
      pattern = Uint8Array.of(value & 0xff)
    } else {
      pattern = value instanceof Buffer ? value : Uint8Array.from(value)
    }
    if (pattern.length === 0) return this
    for (let i = from; i < to; i++) this[i] = pattern[(i - from) % pattern.length]
    return this
  }

  /** First index of a value, or -1. */
  indexOf(value: string | number | Uint8Array, byteOffset?: number, encoding?: Encoding): number {
    const needle = toBytes(value, encoding)
    const start = byteOffset === undefined ? 0 : Math.max(0, byteOffset)
    return indexOfBytes(this, needle, start, 1)
  }

  /** True when the value appears at or after byteOffset. */
  includes(value: string | number | Uint8Array, byteOffset?: number, encoding?: Encoding): boolean {
    return this.indexOf(value, byteOffset, encoding) !== -1
  }

  /** Last index of a value, or -1. */
  lastIndexOf(value: string | number | Uint8Array, byteOffset?: number, encoding?: Encoding): number {
    const needle = toBytes(value, encoding)
    const start = byteOffset === undefined ? this.length : byteOffset
    return indexOfBytes(this, needle, start, -1)
  }

  /** Write a string into this Buffer, returning the byte count written. */
  write(string: string, offset?: number, length?: number, encoding?: Encoding): number {
    let off = offset === undefined ? 0 : assertNumber(offset, 'offset')
    let len = length
    let enc = encoding
    if (typeof length === 'string') { enc = length; len = undefined }
    const bytes = (() => {
      const canonical = normalizeEncoding(String(enc ?? 'utf8'))
      if (!canonical) throw new TypeError('Unknown encoding: ' + enc)
      return encodeWith(canonical, String(string))
    })()
    const max = len === undefined ? this.length - off : Math.min(len, this.length - off)
    const count = Math.min(bytes.length, max)
    if (count <= 0) return 0
    this.set(bytes.subarray(0, count), off)
    return count
  }

  /** Non-copying view, typed as Buffer. */
  subarray(start?: number, end?: number): Buffer {
    const view = Uint8Array.prototype.subarray.call(this, start, end) as Uint8Array
    return Buffer.#wrap(view)
  }

  /** Deprecated alias of subarray, kept because upstream still calls it. */
  slice(start?: number, end?: number): Buffer {
    return this.subarray(start, end)
  }

  /* ---------------------------------------------------------- numeric reads */

  readUInt8(offset = 0): number { return this.#checked(offset, 1)[0] }
  readInt8(offset = 0): number { const v = this.#checked(offset, 1)[0]; return v & 0x80 ? v - 0x100 : v }
  readUInt16LE(offset = 0): number { const b = this.#checked(offset, 2); return b[0] | (b[1] << 8) }
  readUInt16BE(offset = 0): number { const b = this.#checked(offset, 2); return (b[0] << 8) | b[1] }
  readUInt32LE(offset = 0): number { const b = this.#checked(offset, 4); return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0 }
  readUInt32BE(offset = 0): number { const b = this.#checked(offset, 4); return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0 }
  readInt16LE(offset = 0): number { const v = this.readUInt16LE(offset); return v & 0x8000 ? v - 0x10000 : v }
  readInt16BE(offset = 0): number { const v = this.readUInt16BE(offset); return v & 0x8000 ? v - 0x10000 : v }
  readInt32LE(offset = 0): number { return this.readUInt32LE(offset) | 0 }
  readInt32BE(offset = 0): number { return this.readUInt32BE(offset) | 0 }
  readBigUInt64LE(offset = 0): bigint { return toBigInt(this.#checked(offset, 8), true) }
  readBigUInt64BE(offset = 0): bigint { return toBigInt(this.#checked(offset, 8), false) }
  readBigInt64LE(offset = 0): bigint { return BigInt.asIntN(64, toBigInt(this.#checked(offset, 8), true)) }
  readBigInt64BE(offset = 0): bigint { return BigInt.asIntN(64, toBigInt(this.#checked(offset, 8), false)) }
  readFloatLE(offset = 0): number { return fromFloat32(this.#checked(offset, 4), true) }
  readFloatBE(offset = 0): number { return fromFloat32(this.#checked(offset, 4), false) }
  readDoubleLE(offset = 0): number { return fromFloat64(this.#checked(offset, 8), true) }
  readDoubleBE(offset = 0): number { return fromFloat64(this.#checked(offset, 8), false) }

  /* --------------------------------------------------------- numeric writes */

  writeUInt8(value: number, offset = 0): number { this.#checked(offset, 1)[0] = value & 0xff; return offset + 1 }
  writeInt8(value: number, offset = 0): number { this.#checked(offset, 1)[0] = value & 0xff; return offset + 1 }
  writeUInt16LE(value: number, offset = 0): number { const b = this.#checked(offset, 2); b[0] = value & 0xff; b[1] = (value >> 8) & 0xff; return offset + 2 }
  writeUInt16BE(value: number, offset = 0): number { const b = this.#checked(offset, 2); b[0] = (value >> 8) & 0xff; b[1] = value & 0xff; return offset + 2 }
  writeUInt32LE(value: number, offset = 0): number { const b = this.#checked(offset, 4); for (let i = 0; i < 4; i++) b[i] = (value >>> (i * 8)) & 0xff; return offset + 4 }
  writeUInt32BE(value: number, offset = 0): number { const b = this.#checked(offset, 4); for (let i = 0; i < 4; i++) b[i] = (value >>> ((3 - i) * 8)) & 0xff; return offset + 4 }
  writeInt16LE(value: number, offset = 0): number { return this.writeUInt16LE(value & 0xffff, offset) }
  writeInt16BE(value: number, offset = 0): number { return this.writeUInt16BE(value & 0xffff, offset) }
  writeInt32LE(value: number, offset = 0): number { return this.writeUInt32LE(value >>> 0, offset) }
  writeInt32BE(value: number, offset = 0): number { return this.writeUInt32BE(value >>> 0, offset) }
  writeBigUInt64LE(value: bigint, offset = 0): number { return writeBigInt(this.#checked(offset, 8), value, true) }
  writeBigUInt64BE(value: bigint, offset = 0): number { return writeBigInt(this.#checked(offset, 8), value, false) }
  writeBigInt64LE(value: bigint, offset = 0): number { return writeBigInt(this.#checked(offset, 8), BigInt.asUintN(64, value), true) }
  writeBigInt64BE(value: bigint, offset = 0): number { return writeBigInt(this.#checked(offset, 8), BigInt.asUintN(64, value), false) }
  writeFloatLE(value: number, offset = 0): number { this.#checked(offset, 4).set(float32Bytes(value, true)); return offset + 4 }
  writeFloatBE(value: number, offset = 0): number { this.#checked(offset, 4).set(float32Bytes(value, false)); return offset + 4 }
  writeDoubleLE(value: number, offset = 0): number { this.#checked(offset, 8).set(float64Bytes(value, true)); return offset + 8 }
  writeDoubleBE(value: number, offset = 0): number { this.#checked(offset, 8).set(float64Bytes(value, false)); return offset + 8 }

  /* ------------------------------------------------------------- byte order */

  /** Swap byte order in place for 16-bit words. */
  swap16(): this { for (let i = 0; i + 1 < this.length; i += 2) { const t = this[i]; this[i] = this[i + 1]; this[i + 1] = t } return this }
  /** Swap byte order in place for 32-bit words. */
  swap32(): this { for (let i = 0; i + 3 < this.length; i += 4) { let t = this[i]; this[i] = this[i + 3]; this[i + 3] = t; t = this[i + 1]; this[i + 1] = this[i + 2]; this[i + 2] = t } return this }
  /** Swap byte order in place for 64-bit words. */
  swap64(): this { for (let i = 0; i + 7 < this.length; i += 8) { for (let k = 0; k < 4; k++) { const t = this[i + k]; this[i + k] = this[i + 7 - k]; this[i + 7 - k] = t } } return this }

  /** Bounds-checked view used by every numeric accessor. */
  #checked(offset: number, size: number): Uint8Array {
    const start = assertNumber(offset, 'offset')
    if (start < 0 || start + size > this.length) {
      throw new RangeError('The value of "offset" is out of range. It must be >= 0 and <= ' + (this.length - size) + '. Received ' + start)
    }
    return this.subarray(start, start + size) as Uint8Array
  }
}

/* ------------------------------------------------------------------ helpers */

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  if (a.length === b.length) return 0
  return a.length < b.length ? -1 : 1
}

function toBytes(value: string | number | Uint8Array, encoding?: Encoding): Uint8Array {
  if (typeof value === 'number') {
    if (value < 0 || value > 255) throw new RangeError('The value of "value" is out of range')
    return Uint8Array.of(value)
  }
  if (typeof value === 'string') {
    const canonical = normalizeEncoding(String(encoding ?? 'utf8'))
    if (!canonical) throw new TypeError('Unknown encoding: ' + encoding)
    return encodeWith(canonical, value)
  }
  return value instanceof Buffer ? value : Uint8Array.from(value)
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, start: number, direction: 1 | -1): number {
  if (needle.length === 0) return direction === 1 ? Math.min(start, haystack.length) : Math.min(start, haystack.length)
  if (direction === 1) {
    const limit = haystack.length - needle.length
    for (let i = Math.max(0, start); i <= limit; i++) {
      let match = true
      for (let k = 0; k < needle.length; k++) if (haystack[i + k] !== needle[k]) { match = false; break }
      if (match) return i
    }
    return -1
  }
  const limit = Math.min(start, haystack.length - needle.length)
  for (let i = limit; i >= 0; i--) {
    let match = true
    for (let k = 0; k < needle.length; k++) if (haystack[i + k] !== needle[k]) { match = false; break }
    if (match) return i
  }
  return -1
}

function toBigInt(bytes: Uint8Array, littleEndian: boolean): bigint {
  let value = 0n
  if (littleEndian) for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i])
  else for (let i = 0; i < bytes.length; i++) value = (value << 8n) | BigInt(bytes[i])
  return value
}

function writeBigInt(bytes: Uint8Array, value: bigint, littleEndian: boolean): number {
  let remaining = BigInt.asUintN(64, value)
  if (littleEndian) for (let i = 0; i < bytes.length; i++) { bytes[i] = Number(remaining & 0xffn); remaining >>= 8n }
  else for (let i = bytes.length - 1; i >= 0; i--) { bytes[i] = Number(remaining & 0xffn); remaining >>= 8n }
  return bytes.length
}

function float32Bytes(value: number, littleEndian: boolean): Uint8Array {
  const buffer = new ArrayBuffer(4)
  new DataView(buffer).setFloat32(0, value, littleEndian)
  return new Uint8Array(buffer)
}

function float64Bytes(value: number, littleEndian: boolean): Uint8Array {
  const buffer = new ArrayBuffer(8)
  new DataView(buffer).setFloat64(0, value, littleEndian)
  return new Uint8Array(buffer)
}

function fromFloat32(bytes: Uint8Array, littleEndian: boolean): number {
  return new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, 4).getFloat32(0, littleEndian)
}

function fromFloat64(bytes: Uint8Array, littleEndian: boolean): number {
  return new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, 8).getFloat64(0, littleEndian)
}

/* ---------------------------------------------------------------- module API */

export default Buffer
export { Buffer as BufferConstructor }
export const isUtf8 = (bytes: Uint8Array): boolean => {
  try { const text = decodeWith('utf8', bytes); return !text.includes('\ufffd') } catch { return false }
}
export const transcode = (source: Uint8Array, from: Encoding, to: Encoding): Buffer =>
  Buffer.from(decodeWith(normalizeEncoding(from) ?? 'utf8', source), normalizeEncoding(to) ?? 'utf8')
export { base64Decode, base64Encode, hexDecode, hexEncode, normalizeEncoding, utf8Encode }
