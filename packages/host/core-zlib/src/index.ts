/** Host implementation of node:zlib over an injected compression provider.
 *
 * Deflate/zstd are not reasonable to implement in JS on a phone: they belong to the
 * platform (Android has zlib and libzstd; iOS has Compression and libzstd). So this
 * module is a thin, honest adapter - like node:fs, it refuses to run without a
 * provider rather than pretending to work.
 */
import { Buffer } from '@dshm/host-buffer'

/** The compression backend the platform supplies. */
export interface ZlibProvider {
  gzip(data: Uint8Array, level: number): Promise<Uint8Array>
  gunzip(data: Uint8Array): Promise<Uint8Array>
  zstdCompress(data: Uint8Array, level: number): Promise<Uint8Array>
  zstdDecompress(data: Uint8Array): Promise<Uint8Array>
}

let provider: ZlibProvider | undefined

/**
 * Install the compression backend.
 * @param next - platform implementation, or undefined to uninstall.
 */
export function setZlibProvider(next: ZlibProvider | undefined): void { provider = next }

function backend(): ZlibProvider {
  if (!provider) {
    const err = new Error('node:zlib has no provider: call setZlibProvider() during boot') as Error & { code: string }
    err.code = 'ERR_ZLIB_NO_PROVIDER'
    throw err
  }
  return provider
}

function toBytes(data: unknown): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data)
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
  throw new TypeError('data must be a string, Buffer, or Uint8Array')
}

/** gzip a buffer. */
export async function gzip(data: unknown, options?: { level?: number }): Promise<Buffer> {
  return Buffer.from(await backend().gzip(toBytes(data), options?.level ?? 6))
}

/** gunzip a buffer. */
export async function gunzip(data: unknown): Promise<Buffer> {
  return Buffer.from(await backend().gunzip(toBytes(data)))
}

/** zstd compress a buffer; the session log uses this. */
export async function zstdCompress(data: unknown, options?: { level?: number }): Promise<Buffer> {
  return Buffer.from(await backend().zstdCompress(toBytes(data), options?.level ?? 3))
}

/** zstd decompress a buffer. */
export async function zstdDecompress(data: unknown): Promise<Buffer> {
  return Buffer.from(await backend().zstdDecompress(toBytes(data)))
}

/** Sync variants are not offered: the bridge does I/O on a worker, so they would lie. */
export function gzipSync(): never {
  const err = new Error('node:zlib sync API is not available on this host') as Error & { code: string }
  err.code = 'ERR_ZLIB_NO_SYNC'
  throw err
}
export const zstdDecompressSync = gzipSync
export const zstdCompressSync = gzipSync

/** Node's zlib.constants, limited to the levels this host passes through. */
export const constants = { Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_DEFAULT_COMPRESSION: -1, Z_BEST_COMPRESSION: 9 } as const

export default { gzip, gunzip, zstdCompress, zstdDecompress, constants, setZlibProvider }


/**
 * zstd is not available in this engine build (the engine links zlib without zstd). Session
 * persistence probes for it to decide whether to compress a transcript, so its absence has
 * to be a resolvable no-op rather than a missing export.
 */
export function createZstdCompress(): null { return null }
export function createZstdDecompress(): null { return null }
