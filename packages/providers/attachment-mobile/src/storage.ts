import { createHash, randomUUID } from 'node:crypto'
import { open, mkdir, link, unlink, chmod } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { AttachmentError, AttachmentId } from '@deepseek-ai/dsh-attachment'
import { bridge } from '@dshm/bridge'

/** Keep names portable and prevent references from escaping their digest directory. */
export function leafName(value = 'file'): string {
  let name = value.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[<>:"|?*]/g, '_').trim().replace(/[. ]+$/g, '')
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = '_' + name
  let result = ''
  for (const char of name) {
    if (new TextEncoder().encode(result + char).byteLength > 255) break
    result += char
  }
  return result.replace(/[. ]+$/g, '') || 'file'
}

/** Digest syntax is checked before using a durable reference in a local path. */
export function referenceDigest(id: string): string {
  const digest = /^sha256:([a-f0-9]{64})$/.exec(id)?.[1]
  if (!digest) throw new AttachmentError('Invalid attachment identifier.', 'INVALID_ATTACHMENT_REF')
  return digest
}

/** Content identities are over the exact bytes exposed to callers. */
export function digestBytes(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function coded(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

async function publishNewFile(source: string, target: string): Promise<void> {
  let native
  // Desktop tests and non-native hosts can use Node's atomic hard-link publication.
  // Only bridge absence permits that fallback; a native publication failure must survive.
  try { native = bridge() } catch { /* no bridge installed */ }
  const publication = native?.filePublication
  if (publication === undefined) { await link(source, target); return }
  if (!publication || typeof publication.publishNewFile !== 'function') {
    throw Object.assign(new Error('Native atomic file publication is invalid.'), { code: 'ENOTSUP' })
  }
  await publication.publishNewFile(source, target)
}

async function syncDirectory(path: string): Promise<void> {
  let handle
  try {
    handle = await open(path, 'r')
    await handle.sync()
  } catch (error) {
    // Windows cannot open a directory handle through Node. Android must support fsync.
    if (process.platform !== 'win32' || (!coded(error, 'EISDIR') && !coded(error, 'EPERM') && !coded(error, 'EINVAL'))) throw error
  } finally { await handle?.close() }
}

/** Two-pass reads verify the whole object before exposing bounded chunks to a consumer. */
export async function* verifiedChunks(path: string, digest: string, bytes: number, signal?: AbortSignal): AsyncIterable<Uint8Array> {
  signal?.throwIfAborted()
  let handle
  try { handle = await open(path, 'r') } catch (error) {
    throw new AttachmentError('Unable to open attachment.', coded(error, 'ENOENT') ? 'ATTACHMENT_NOT_FOUND' : 'ATTACHMENT_READ_FAILED', { cause: error })
  }
  try {
    const hash = createHash('sha256')
    let size = 0
    for (;;) {
      signal?.throwIfAborted()
      const buffer = new Uint8Array(64 * 1024)
      const read = await handle.read(buffer, 0, buffer.length, size)
      if (!read.bytesRead) break
      hash.update(buffer.subarray(0, read.bytesRead))
      size += read.bytesRead
    }
    if (size !== bytes || hash.digest('hex') !== digest) throw new AttachmentError('Attachment integrity verification failed.', 'ATTACHMENT_CORRUPT')
    let position = 0
    while (position < size) {
      signal?.throwIfAborted()
      const buffer = new Uint8Array(Math.min(64 * 1024, size - position))
      const read = await handle.read(buffer, 0, buffer.length, position)
      if (!read.bytesRead) throw new AttachmentError('Attachment changed while reading.', 'ATTACHMENT_CORRUPT')
      position += read.bytesRead
      yield buffer.subarray(0, read.bytesRead)
    }
  } finally { await handle.close() }
}

/** Stage bounded chunks, flush them, then publish without replacing an existing object. */
export async function publish(root: string, chunks: AsyncIterable<Uint8Array>, target: (digest: string) => string, signal?: AbortSignal): Promise<{ attachmentId: ReturnType<typeof AttachmentId>; bytes: number }> {
  signal?.throwIfAborted()
  await mkdir(root, { recursive: true, mode: 0o700 })
  const staging = join(root, '.pending-' + randomUUID())
  let handle
  try {
    handle = await open(staging, 'wx', 0o600)
    const hash = createHash('sha256')
    let size = 0
    for await (const chunk of chunks) {
      signal?.throwIfAborted()
      let offset = 0
      while (offset < chunk.byteLength) {
        signal?.throwIfAborted()
        const written = await handle.write(chunk, offset, chunk.byteLength - offset, size + offset)
        if (!written.bytesWritten) throw new Error('Attachment storage made no write progress.')
        offset += written.bytesWritten
      }
      hash.update(chunk)
      size += chunk.byteLength
    }
    signal?.throwIfAborted()
    await handle.sync()
    await handle.close()
    handle = undefined
    const digest = hash.digest('hex')
    const path = target(digest)
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await chmod(staging, 0o400)
    signal?.throwIfAborted()
    try { await publishNewFile(staging, path) } catch (error) {
      if (!coded(error, 'EEXIST')) throw error
      for await (const chunk of verifiedChunks(path, digest, size, signal)) void chunk
    }
    // Flush every created directory entry up to the versioned store root.
    for (let dir = dirname(path); ; dir = dirname(dir)) {
      await syncDirectory(dir)
      if (dir === root) break
      if (dirname(dir) === dir) throw new Error('Attachment publication escaped its root.')
    }
    await syncDirectory(dirname(root))
    await syncDirectory(dirname(dirname(root)))
    return { attachmentId: AttachmentId('sha256:' + digest), bytes: size }
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    if (error instanceof AttachmentError) throw error
    throw new AttachmentError('Unable to publish attachment.', 'ATTACHMENT_WRITE_FAILED', { cause: error })
  } finally {
    await handle?.close()
    try { await unlink(staging) } catch (error) { if (!coded(error, 'ENOENT')) throw error }
  }
}

/** Adapt one already bounded image to the same atomic writer as ordinary files. */
export async function* oneChunk(data: Uint8Array): AsyncIterable<Uint8Array> { yield data }
