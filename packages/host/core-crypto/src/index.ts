/** Host implementation of node:crypto, over an injected entropy source.
 *
 * Digests are pure JS (see ./sha256.ts) because content addressing must be real;
 * randomness comes from the platform, and there is deliberately no fallback - a
 * crypto module that silently degrades to Math.random is worse than one that fails.
 */
import { Buffer } from '@dshm/host-buffer'
import { hmacSha256, sha1 } from './sha256.ts'
import { IncrementalSha256 } from './incremental-sha256.ts'

/** Where random bytes come from; the boot code wires this to the native bridge. */
export interface EntropySource {
  randomBytes(length: number): Uint8Array
}

// App bundle and runtime-imported crypto shim are separate ESM instances. Keep the
// platform entropy provider in the shared engine global so randomUUID/randomBytes agree.
const ENTROPY_KEY = '__dshm_host_crypto_entropy__'
type EntropyRegistry = Record<string, EntropySource | undefined>
const entropyRegistry = globalThis as unknown as EntropyRegistry

/**
 * Install the platform randomness source.
 * @param source - provider of cryptographically strong bytes.
 */
export function setEntropySource(source: EntropySource | undefined): void { entropyRegistry[ENTROPY_KEY] = source }

function randomBytes(size: number): Buffer {
  const entropy = entropyRegistry[ENTROPY_KEY]
  if (!entropy) {
    const err = new Error('crypto.randomBytes needs an entropy source: call setEntropySource()') as Error & { code: string }
    err.code = 'ERR_CRYPTO_NO_ENTROPY'
    throw err
  }
  const bytes = entropy.randomBytes(size)
  return Buffer.from(bytes.subarray(0, size))
}

/**
 * SHA-256 consumes streamed bytes synchronously with bounded memory; SHA-1 snapshots input.
 * @param algorithm - 'sha256' or 'sha1'.
 */
export function createHash(algorithm: string): Hash {
  const name = String(algorithm).toLowerCase().replace(/-/g, '')
  if (name !== 'sha256' && name !== 'sha1') {
    throw Object.assign(new Error('createHash: unsupported algorithm ' + algorithm + ' on this host'), { code: 'ERR_CRYPTO_UNSUPPORTED_ALGORITHM' })
  }
  return hashObject(name, name === 'sha256' ? new IncrementalSha256() : undefined)
}

interface Hash {
  update(data: unknown, encoding?: string): Hash
  digest(encoding?: string): Buffer | string
  copy(): Hash
}

function hashObject(name: string, state?: IncrementalSha256, chunks: Uint8Array[] = []): Hash {
  const hash: Hash = {
    update(data: unknown, encoding?: string): Hash {
      const bytes = toBytes(data, encoding)
      if (state) state.update(bytes)
      else chunks.push(bytes.slice())
      return hash
    },
    digest(encoding?: string): Buffer | string {
      let bytes: Uint8Array
      if (state) bytes = state.digest()
      else {
        const merged = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
        let offset = 0
        for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length }
        bytes = sha1(merged)
      }
      const result = Buffer.from(bytes)
      return encoding ? result.toString(encoding) : result
    },
    copy(): Hash { return hashObject(name, state?.copy(), chunks.slice()) },
  }
  return hash
}

/**
 * An HMAC object, mirroring createHash's shape.
 * @param algorithm - 'sha256'.
 * @param key - the secret.
 */
export function createHmac(algorithm: string, key: unknown) {
  const name = String(algorithm).toLowerCase().replace('-', '')
  if (name !== 'sha256') throw new Error('createHmac: unsupported algorithm ' + algorithm)
  const keyBytes = toBytes(key)
  const chunks: Uint8Array[] = []
  const hmac = {
    update(data: unknown, encoding?: string) {
      chunks.push(toBytes(data, encoding))
      return hmac
    },
    digest(encoding?: string) {
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
      const merged = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length }
      const result = Buffer.from(hmacSha256(keyBytes, merged))
      return encoding ? result.toString(encoding) : result
    },
  }
  return hmac
}

function toBytes(data: unknown, encoding?: string): Uint8Array {
  if (typeof data === 'string') return Buffer.from(data, encoding ?? 'utf8')
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
  throw new TypeError('data must be a string, Buffer, or Uint8Array')
}

/** A v4 UUID from the injected entropy, formatted like Node's. */
export function randomUUID(): string {
  const bytes = randomBytes(16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
}

/** Constant-time comparison, so token checks do not leak length-prefix timing. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length')
  let difference = 0
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i]
  return difference === 0
}

export { randomBytes }
export const getRandomValues = (view: ArrayBufferView): ArrayBufferView => {
  const bytes = new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength)
  bytes.set(randomBytes(bytes.length))
  return view
}

export default { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual, getRandomValues, setEntropySource }
