/** Host implementation of node:string_decoder.
 *
 * Node's decoder buffers partial multi-byte sequences across writes; plugins use it for
 * line-based framing, so a correct implementation matters more than a fast one.
 */
import { Buffer } from '@dshm/host-buffer'

/** Decoder for one encoding, buffering incomplete trailing bytes between calls. */
export class StringDecoder {
  #encoding: string
  #pending: Uint8Array

  constructor(encoding = 'utf8') {
    this.#encoding = String(encoding).toLowerCase()
    this.#pending = new Uint8Array(0)
  }

  /** Decode whole characters and keep the incomplete tail for the next write. */
  write(chunk: Uint8Array): string {
    const bytes = new Uint8Array(this.#pending.length + chunk.length)
    bytes.set(this.#pending, 0)
    bytes.set(chunk, this.#pending.length)
    const complete = this.#encoding === 'utf8' ? trimIncompleteUtf8(bytes) : bytes
    this.#pending = bytes.subarray(complete.length)
    return Buffer.from(complete).toString(this.#encoding)
  }

  /** Decode whatever is buffered at end of stream. */
  end(chunk?: Uint8Array): string {
    const tail = chunk === undefined ? this.write(new Uint8Array(0)) : this.write(chunk)
    const rest = this.#pending
    this.#pending = new Uint8Array(0)
    return tail + Buffer.from(rest).toString(this.#encoding)
  }
}

/** Length of the prefix that ends on a character boundary. */
function trimIncompleteUtf8(bytes: Uint8Array): Uint8Array {
  let end = bytes.length
  let continuation = 0
  while (end > 0 && continuation < 4 && (bytes[end - 1] & 0xc0) === 0x80) { end -= 1; continuation += 1 }
  if (end === 0) return bytes
  const lead = bytes[end - 1]
  const expected = lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1
  const available = bytes.length - (end - 1)
  return available >= expected ? bytes : bytes.subarray(0, end - 1)
}

export default { StringDecoder }
