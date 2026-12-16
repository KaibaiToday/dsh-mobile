import type { Context } from '@deepseek-ai/cordis'
import { AttachmentStore, AttachmentId, ImageVariantId, AttachmentError, requestImageDimensions } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentLimits, ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment, SaveFileAttachment, SaveFileStreamAttachment, FileAttachmentRef, ImageRequestTarget, RequestImageAttachment } from '@deepseek-ai/dsh-attachment'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { imageCodec } from '@dshm/bridge/image'
import type { NativeImageCodec, ImageFacts } from '@dshm/bridge/image'
import { join, resolve } from 'node:path'
import { digestBytes, referenceDigest, leafName, publish, oneChunk, verifiedChunks } from './storage.ts'

/** Configuration preserves deployment image limits while bounding native memory work to one operation. */
export interface Config {
  dshHome?: string
  maxImageBytes?: number
  maxImagesPerMessage?: number
  maxMessageImageBytes?: number
  maxImagePixels?: number
  maxImageDimension?: number
  normalizedImageMaxPixels?: number
  normalizedImageMaxDimension?: number
  normalizedImageMaxBytes?: number
}

const mediaTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
const qualities = [85, 70, 55, 40] as const
function positive(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Attachment limits must be positive safe integers.')
  return value
}
function validFacts(facts: ImageFacts): void {
  if (!mediaTypes.includes(facts.mediaType) || !Number.isSafeInteger(facts.width) || facts.width < 1
    || !Number.isSafeInteger(facts.height) || facts.height < 1 || !Number.isSafeInteger(facts.frames) || facts.frames < 1) {
    throw new AttachmentError('Native decoder returned invalid raster facts.', 'INVALID_IMAGE')
  }
}

/** Independent mobile service; consumers and inherited admission behavior retain the upstream API. */
export default class MobileAttachmentStore extends AttachmentStore {
  readonly imageLimits: ImageAttachmentLimits
  private readonly root: string
  private readonly policy: { maxPixels: number; maxDimension: number; maxBytes: number }
  private imageTail: Promise<void> = Promise.resolve()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx)
    this.root = resolve(resolveDshHome(config.dshHome), 'attachments', 'v1')
    this.imageLimits = Object.freeze({
      maxImageBytes: positive(config.maxImageBytes ?? 50 * 1024 * 1024),
      maxImagesPerMessage: positive(config.maxImagesPerMessage ?? 20),
      maxMessageImageBytes: positive(config.maxMessageImageBytes ?? 200 * 1024 * 1024),
      maxImagePixels: positive(config.maxImagePixels ?? 64_000_000),
      maxImageDimension: positive(config.maxImageDimension ?? 65_535),
      mediaTypes: Object.freeze([...mediaTypes]),
    })
    this.policy = {
      maxPixels: positive(config.normalizedImageMaxPixels ?? 2048 * 2048),
      maxDimension: positive(config.normalizedImageMaxDimension ?? 8192),
      maxBytes: positive(config.normalizedImageMaxBytes ?? 4 * 1024 * 1024),
    }
  }

  private serial<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const result = this.imageTail.then(async () => {
      signal?.throwIfAborted()
      const value = await work()
      signal?.throwIfAborted()
      return value
    })
    // Caller cancellation must not release the native slot before actual work settles.
    this.imageTail = result.then(() => {}, () => {})
    if (!signal) return result
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        signal.removeEventListener('abort', abort)
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      result.then(value => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      }, error => {
        signal.removeEventListener('abort', abort)
        reject(error)
      })
      if (signal.aborted) abort()
    })
  }

  private budget() {
    return { maxPixels: this.imageLimits.maxImagePixels, maxDimension: this.imageLimits.maxImageDimension }
  }

  private async inspect(codec: NativeImageCodec, data: Uint8Array, signal?: AbortSignal): Promise<ImageFacts> {
    signal?.throwIfAborted()
    let facts: ImageFacts
    try { facts = await codec.inspect(data, this.budget()) } catch (error) {
      if (error instanceof AttachmentError || (error instanceof Error && 'code' in error && error.code === 'ENOTSUP')) throw error
      if (error instanceof Error && 'code' in error && (error.code === 'IMAGE_TOO_MANY_PIXELS' || error.code === 'IMAGE_DIMENSION_TOO_LARGE')) {
        throw new AttachmentError('Native image decode budget exceeded.', error.code, { cause: error })
      }
      throw new AttachmentError('Unsupported or malformed image data.', 'INVALID_IMAGE', { cause: error })
    }
    signal?.throwIfAborted()
    validFacts(facts)
    if (facts.width > this.imageLimits.maxImageDimension || facts.height > this.imageLimits.maxImageDimension) throw new AttachmentError('Image dimensions exceed the configured limit.', 'IMAGE_DIMENSION_TOO_LARGE')
    if (facts.width > Math.floor(this.imageLimits.maxImagePixels / facts.height)) throw new AttachmentError('Image pixels exceed the configured limit.', 'IMAGE_TOO_MANY_PIXELS')
    return facts
  }

  private async encode(codec: NativeImageCodec, data: Uint8Array, source: ImageFacts, width: number, height: number, maxBytes: number, signal?: AbortSignal): Promise<{ data: Uint8Array; facts: ImageFacts }> {
    let smallest: { data: Uint8Array; facts: ImageFacts } | undefined
    for (const quality of source.hasAlpha ? [100] : qualities) {
      signal?.throwIfAborted()
      const encoded = await codec.transform(data, { ...this.budget(), width, height, quality, mediaType: source.hasAlpha ? 'image/png' : 'image/jpeg', autoOrient: true, stripMetadata: true, colorSpace: 'srgb', depth: 'uchar', animation: 'reject' })
      signal?.throwIfAborted()
      const facts = await this.inspect(codec, encoded, signal)
      if (facts.width !== width || facts.height !== height || facts.frames !== 1 || facts.hasMetadata
        || facts.depth !== 'uchar' || facts.space !== 'srgb' || facts.hasAlpha !== source.hasAlpha
        || facts.mediaType !== (source.hasAlpha ? 'image/png' : 'image/jpeg')) {
        throw new AttachmentError('Native image transformation failed output verification.', 'ATTACHMENT_WRITE_FAILED')
      }
      const result = { data: encoded, facts }
      if (!smallest || encoded.byteLength < smallest.data.byteLength) smallest = result
      if (encoded.byteLength <= maxBytes) return result
    }
    if (!smallest) throw new AttachmentError('Native image encoder returned no output.', 'ATTACHMENT_WRITE_FAILED')
    return smallest
  }

  private async prepare(input: SaveImageAttachment): Promise<StoredImageAttachment> {
    if (!input.data.byteLength) throw new AttachmentError('Image is empty.', 'INVALID_IMAGE')
    if (input.data.byteLength > this.imageLimits.maxImageBytes) throw new AttachmentError('Image bytes exceed the configured limit.', 'IMAGE_TOO_LARGE')
    if (!this.imageLimits.mediaTypes.includes(input.mediaType)) throw new AttachmentError('Image type is unsupported.', 'UNSUPPORTED_IMAGE_TYPE')
    const codec = imageCodec()
    const source = await this.inspect(codec, input.data)
    if (source.mediaType !== input.mediaType) throw new AttachmentError('Declared image type differs from decoded bytes.', 'IMAGE_TYPE_MISMATCH')
    if (source.frames > 1) throw new AttachmentError('Animated images are not supported by the mobile codec.', 'UNSUPPORTED_IMAGE_TYPE')
    let { width, height } = requestImageDimensions(source.width, source.height, this.policy.maxPixels)
    const scale = Math.min(1, this.policy.maxDimension / Math.max(width, height))
    width = Math.max(1, Math.floor(width * scale)); height = Math.max(1, Math.floor(height * scale))
    const clean = !source.hasMetadata && source.depth === 'uchar' && source.space === 'srgb' && source.mediaType !== 'image/gif'
      && width === source.width && height === source.height && input.data.byteLength <= this.policy.maxBytes
    const output = clean ? { data: input.data.slice(), facts: source } : await this.encode(codec, input.data, source, width, height, this.policy.maxBytes)
    const ref: ImageAttachmentRef = { attachmentId: AttachmentId('sha256:' + digestBytes(output.data)), mediaType: output.facts.mediaType, bytes: output.data.byteLength, width: output.facts.width, height: output.facts.height }
    if (input.name !== undefined) ref.name = leafName(input.name)
    if (ref.width < source.width || ref.height < source.height) ref.originalDimensions = { width: source.width, height: source.height }
    return { ref, data: output.data }
  }

  async validateImage(input: SaveImageAttachment): Promise<void> {
    await this.serial(async () => { await this.prepare(input) })
  }

  override async saveImages(inputs: readonly SaveImageAttachment[]): Promise<readonly ImageAttachmentRef[]> {
    this.validateImageBatch(inputs)
    // Validation prepares every member without writes. Re-prepare sequentially to bound retained rasters.
    for (const input of inputs) await this.validateImage(input)
    const refs: ImageAttachmentRef[] = []
    for (const input of inputs) refs.push(await this.saveImage(input))
    return refs
  }

  async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    return this.serial(async () => {
      const stored = await this.prepare(input)
      await publish(this.root, oneChunk(stored.data), () => this.imageHostPath(stored.ref))
      return stored.ref
    })
  }

  override imageHostPath(ref: ImageAttachmentRef): string {
    const digest = referenceDigest(ref.attachmentId)
    return join(this.root, 'objects', digest.slice(0, 2), digest)
  }

  async readImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment> {
    return this.serial(async () => {
      if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 1 || ref.bytes > Math.max(this.imageLimits.maxImageBytes, this.policy.maxBytes)) throw new AttachmentError('Invalid image reference size.', 'INVALID_ATTACHMENT_REF')
      const path = this.imageHostPath(ref)
      const chunks: Uint8Array[] = []
      for await (const chunk of verifiedChunks(path, referenceDigest(ref.attachmentId), ref.bytes, signal)) chunks.push(chunk)
      const data = new Uint8Array(ref.bytes)
      let offset = 0
      for (const chunk of chunks) { signal?.throwIfAborted(); data.set(chunk, offset); offset += chunk.length }
      const facts = await this.inspect(imageCodec(), data, signal)
      signal?.throwIfAborted()
      if (facts.mediaType !== ref.mediaType || facts.width !== ref.width || facts.height !== ref.height || facts.frames !== 1) throw new AttachmentError('Stored image differs from its reference.', 'ATTACHMENT_CORRUPT')
      return { ref: { ...ref }, data }
    }, signal)
  }

  override fileHostPath(ref: FileAttachmentRef): string {
    const digest = referenceDigest(ref.attachmentId)
    if (ref.name !== leafName(ref.name) || !Number.isSafeInteger(ref.bytes) || ref.bytes < 0) throw new AttachmentError('Invalid file reference.', 'INVALID_ATTACHMENT_REF')
    return join(this.root, 'files', digest.slice(0, 2), digest, ref.name)
  }

  override saveFile(input: SaveFileAttachment): Promise<FileAttachmentRef> {
    return this.saveFileStream({ data: oneChunk(input.data), name: input.name })
  }

  override async saveFileStream(input: SaveFileStreamAttachment): Promise<FileAttachmentRef> {
    const name = leafName(input.name)
    const result = await publish(this.root, input.data, digest => this.fileHostPath({ attachmentId: AttachmentId('sha256:' + digest), name, bytes: 0 }), input.signal)
    return { ...result, name }
  }

  override readFileStream(ref: FileAttachmentRef, signal?: AbortSignal): AsyncIterable<Uint8Array> {
    return verifiedChunks(this.fileHostPath(ref), referenceDigest(ref.attachmentId), ref.bytes, signal)
  }

  override async readImageRequest(ref: ImageAttachmentRef, target: ImageRequestTarget, signal?: AbortSignal): Promise<RequestImageAttachment> {
    positive(target.width); positive(target.height); positive(target.maxBytes)
    const stored = await this.readImage(ref, signal)
    return this.serial(async () => {
      const codec = imageCodec()
      const source = await this.inspect(codec, stored.data, signal)
      const scale = Math.min(1, target.width / ref.width, target.height / ref.height)
      const width = Math.max(1, Math.floor(ref.width * scale)), height = Math.max(1, Math.floor(ref.height * scale))
      const output = await this.encode(codec, stored.data, source, width, height, target.maxBytes, signal)
      signal?.throwIfAborted()
      const descriptor = new TextEncoder().encode(JSON.stringify({ version: 'mobile-image-v1', codec: codec.version, source: ref.attachmentId, width, height, maxBytes: target.maxBytes, qualities, alpha: 'png', opaque: 'jpeg' }))
      return { variantId: ImageVariantId('sha256:' + digestBytes(descriptor)), attachment: stored.ref, data: output.data, mediaType: output.facts.mediaType, bytes: output.data.length, width, height, depth: 'uchar', space: 'srgb', hasAlpha: output.facts.hasAlpha }
    }, signal)
  }
}
