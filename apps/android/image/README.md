# Android image helper

A standalone PIE executable uses public API 30 AImageDecoder and AndroidBitmap_compress from libjnigraphics. Both APIs operate on native memory; no JVM, JNIEnv, FFI, private libjpeg/libpng ABI or change to QuickJS/vm is required. The binary is built for API 29 and dlopen/dlsym resolves API 30 symbols only after android_get_device_api_level. API 29 returns ENOTSUP. Package the executable as lib/<abi>/libdshm_image.so, as with the txiki executable.

The Android launcher installs createAndroidImageCodec({ tjs, executable, tempDir, revision }) as the image field of the public bridge. revision must include Android build identity so request variants cannot collide across platform encoder revisions. Never log input paths or image bytes. The adapter serializes operations, uses mkdtemp private directories and 0600 exclusive input files, handles partial writes, and removes input/output/directories after success or failure. Children have a 30 second deadline and 25 CPU second limit. JSON stdout is limited to 2048 bytes; pixels travel through private files. A source is capped at 50 MiB, a decoded RGBA raster at 96 MiB and encoded output at 64 MiB, independently of provider limits. Android allocators reserve very large virtual arenas, so RLIMIT_AS cannot serve as a raster budget: testing it caused allocator abort before decoding. Actual raster allocations use checked stride times height and the configured dimension/pixel budget before allocation; platform internal temporary allocations still require measured device peak-RSS acceptance.

Implemented minimum: static PNG and baseline/progressive JPEG, real full decode, sRGB RGBA conversion, non-enlarging resize, PNG/JPEG encode, alpha preservation, metadata stripping. PNG chunk lengths, CRC, IDAT ordering, IEND and exact end-of-file are checked; JPEG marker lengths, SOF, scan escaping/restart boundaries and EOI/end-of-file are checked. Decode must return ANDROID_IMAGE_DECODER_SUCCESS; incomplete/error results are rejected. Generated PNG ancillary chunks and JPEG APP1..15/COM are removed because platform encoders add ICC metadata even for explicitly sRGB pixels. The provider independently inspects encoded output before publication.

Explicit ENOTSUP: WebP/GIF, APNG, PNG eXIf, JPEG APP1 including EXIF/XMP, CMYK JPEG and unsupported JPEG coding modes. This avoids promising orientation support that has not been verified. The first version does not implement all eight EXIF orientations. Alpha JPEG conversion rejects rather than dropping alpha. Input color/depth facts describe the encoded source; transformed pixels are 8-bit sRGB. Full strict JPEG entropy validation beyond the platform decoder's own success status remains a compatibility limit; additional adversarial corpus coverage is required before full GAP-05 acceptance.

Build from workspace root:

    node scripts/build-android-image.mjs --abi arm64-v8a
    node scripts/build-android-image.mjs --abi x86_64

Outputs are .toolchain/out/android-<abi>/libdshm_image.so. No generated binaries are committed. Tool paths resolve exclusively through the existing toolchain configuration.

Unified real device regression (requires an explicit absolute Pillow-enabled Python path; accepts only emulator serials and x86_64/arm64-v8a):

    node apps/android/image/test-device.mjs emulator-5554 x86_64 <python.exe>

This generates real PNG/JPEG/alpha/APNG/EXIF/WebP/GIF and damaged inputs on the host, uses a unique /data/local/tmp/dshm-image-test-UUID directory, verifies native source facts, 20x12 encoded output, metadata removal, alpha preservation, CRC/truncation/trailing-data rejection, dimension/pixel limits and unsupported inputs. It then bundles test-txiki.mjs with the release aliases, installs createAndroidImageCodec through the public bridge, and automatically runs actual native image round trips through bridge().image using the matching configured tjs executable. The integration checks no codec temporary directory leaks. Source production files remain unchanged.

Host fixture/output and remote directories are cleaned in finally by default; remote realpath is verified before deletion. Add --keep to retain both directories and print their paths for independent inspection. Add --prepare-only to generate fixtures and bundle the bridge test without adb/device access; this is not device acceptance. Both modes require the explicit Python argument. Example verified host path: C:/Users/user/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe (Pillow 12.3).

Acceptance recorded: API30 x86_64 emulator-5554 native tests and txiki adapter passed. arm64 cross-compilation passed. Pending: API29 runtime ENOTSUP on a real API29 image, arm64 device execution, full provider/preset/RPC upload and restart-history integration, cancellation from provider AbortSignal, broader corrupt entropy corpus, measured peak memory, EXIF1-8 and other formats. WP09/GAP05 remains partial.
