# Mobile attachment provider

Independent implementation of the public AttachmentStore service from npm @deepseek-ai/dsh-attachment 0.2.2-rc.5. Inspection found no public image-processor injection point. This package does not import or copy the Sharp consumer.

Implements image validation, batch admission, normalized storage, digest-verified reads, request projections, verbatim files, streaming files and host paths; inherits prompt/base64 admission. Source and normalization limits retain upstream configuration field names and defaults. Native work is serialized per service instance. Image reads and projections reject immediately with the exact signal reason when cancelled while queued or active; an active native operation retains its slot until actual settlement. Cancellation listeners are removed on success, failure or abort, and checkpoints prevent later transform stages from starting after cancellation. Request projections have deterministic identities including native encoder revision but are regenerated rather than cached.

Publication streams to an exclusive private staging file, checks cancellation between chunks and partial writes, fsyncs, publishes by a no-replacement hard link, and flushes directory entries before returning. Existing destinations must pass digest verification. File reads verify the whole object before yielding bounded chunks. Object paths match the current upstream v1 layout. Storage must be private immutable app storage.

## Native implementation still required

The bridge image module defines NativeImageCodec. inspect must fully decode under pre-allocation pixel/dimension limits, report all eight EXIF orientations as viewer dimensions, frame count, alpha, metadata, depth and color space. transform must orient, scale without enlargement, strip metadata and write 8-bit sRGB PNG/JPEG. Provider independently decodes output before publication. Optional capability resolves only through bridge(); legacy image.normalize is insufficient and returns ENOTSUP. A real Android PNG/JPEG codec now lives in apps/android/image; launcher installation is owned by integration. Other formats and EXIF currently reject explicitly.

The Android helper calls public native API30 AImageDecoder plus AndroidBitmap_compress without a JVM or FFI. It performs bounded full PNG/JPEG decode, scale, encode and metadata stripping; PNG CRC/end and JPEG marker/end checks reject damaged containers. API29, EXIF/XMP APP1, APNG, GIF and WebP return ENOTSUP. API30 x86_64 native and txiki adapter tests pass on real encoded fixtures; this is a partial format subset, not full GAP-05 acceptance.

Static PNG/JPEG/WebP pass through only after full decode proves clean 8-bit sRGB with no metadata and within normalization budgets. Static GIF is normalized. Animation rejects with UNSUPPORTED_IMAGE_TYPE; no silent first-frame conversion. Alpha output uses PNG; opaque output uses JPEG quality ladder 85/70/55/40. Byte budgets are targets; the smallest encoding is returned if none fits, per the public service API. This differs from upstream WebP encoding and uses separate request variant identities.

## Validation and outstanding acceptance

Commands from workspace root:

    node packages/providers/attachment-mobile/tests/run.mjs
    node node_modules/typescript/bin/tsc -p packages/providers/attachment-mobile/tsconfig.json

Tests use a synthetic JSON codec for provider policy, output verification, history reload, variant identity, limits, binary storage, cancellation and corruption rejection. These tests do not prove image decoding. The runner bundles only owned source, leaving npm dependencies external.

GAP-05 remains partial until a real native codec is connected and PNG/JPEG/WebP/GIF, EXIF 1–8, transparency, large images, corrupt/truncated input, animation rejection and peak memory are tested on Android, followed by WP-07/08 upload/history/render verification. Profile replacement, bridge exports, stage/build/manifest integration remain with the integration owner. Office conversion is excluded; ordinary Office files retain verbatim upload/storage/download.
