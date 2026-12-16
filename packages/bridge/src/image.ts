import { bridge } from './index.ts'

/** Raster facts must come from a bounded full decode, never header sniffing alone. */
export interface ImageFacts {
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  /** Viewer dimensions after applying all eight EXIF orientations. */
  width: number
  height: number
  frames: number
  hasAlpha: boolean
  hasMetadata: boolean
  depth: 'uchar' | 'other'
  space: 'srgb' | 'other'
}

/** Native decoders must enforce these limits before allocating the decoded raster. */
export interface ImageDecodeBudget {
  maxPixels: number
  maxDimension: number
}

/** Explicit transform settings prevent platform encoder defaults from changing stored facts. */
export interface ImageTransform extends ImageDecodeBudget {
  width: number
  height: number
  mediaType: 'image/png' | 'image/jpeg'
  quality: number
  autoOrient: true
  stripMetadata: true
  colorSpace: 'srgb'
  depth: 'uchar'
  /** Animation is rejected; silently returning its first frame is forbidden. */
  animation: 'reject'
}

/** Minimal native image implementation required by the mobile attachment provider. */
export interface NativeImageCodec {
  /** Stable platform/encoder revision participates in request variant identities. */
  readonly version: string
  /** Decode the complete raster and reject corruption/truncation and budgets before allocation. */
  inspect(bytes: Uint8Array, budget: ImageDecodeBudget): Promise<ImageFacts>
  /** Return a single-frame encoded raster; caller independently inspects the returned bytes. */
  transform(bytes: Uint8Array, options: ImageTransform): Promise<Uint8Array>
}

/** Resolve the optional codec through the existing bridge without impersonating Sharp. */
export function imageCodec(): NativeImageCodec {
  let image
  try { image = bridge().image } catch (cause) {
    throw Object.assign(new Error('Native image bridge is not installed.', { cause }), { code: 'ENOTSUP' })
  }
  if (image && typeof image === 'object' && 'inspect' in image && typeof image.inspect === 'function'
    && 'transform' in image && typeof image.transform === 'function'
    && 'version' in image && typeof image.version === 'string' && image.version.length > 0) {
    return image as typeof image & NativeImageCodec
  }
  throw Object.assign(new Error('Native image inspection and transformation are not installed.'), { code: 'ENOTSUP' })
}
