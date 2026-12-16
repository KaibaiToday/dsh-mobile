import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mkdtemp, rm, readdir, chmod, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import MobileAttachmentStore from '../src/index.ts'
import type { Config } from '../src/index.ts'
import { leafName } from '../src/storage.ts'
import type { ImageFacts, NativeImageCodec } from '../../../bridge/src/image.ts'

// Synthetic codec exercises provider policy only; it never decodes a real image.
const encoder = new TextEncoder(), decoder = new TextDecoder()
const base: ImageFacts = { mediaType: 'image/png', width: 30, height: 20, frames: 1, hasAlpha: false, hasMetadata: false, depth: 'uchar', space: 'srgb' }
function raster(overrides: Partial<ImageFacts> = {}): Uint8Array { return encoder.encode(JSON.stringify({ ...base, ...overrides })) }
const codec: NativeImageCodec = {
  version: 'test-codec-v1',
  async inspect(data) { return JSON.parse(decoder.decode(data)) as ImageFacts },
  async transform(data, options) {
    const source = JSON.parse(decoder.decode(data)) as ImageFacts
    return raster({ ...source, mediaType: options.mediaType, width: options.width, height: options.height, hasMetadata: false, depth: 'uchar', space: 'srgb' })
  },
}
async function fixture(t: TestContext, config: Config = {}) {
  const home = await mkdtemp(join(tmpdir(), 'mobile-attachments-'))
  t.after(async () => { await rm(home, { recursive: true, force: true }) })
  return { store: new MobileAttachmentStore(new Context(), { dshHome: home, ...config }), home }
}
function install(image: object = codec) { Object.assign(globalThis, { __dshmNative: { image } }) }

test('missing native codec rejects images while binary files remain available', async t => {
  install({ normalize() { throw new Error('Legacy normalize must not be called') } })
  const { store } = await fixture(t)
  await assert.rejects(store.saveImage({ data: raster(), mediaType: 'image/png' }), { code: 'ENOTSUP' })
  const data = new Uint8Array([0, 255, 17])
  const ref = await store.saveFile({ data, name: '../a.bin' })
  assert.equal(ref.name, 'a.bin')
  const bytes: number[] = []; for await (const chunk of store.readFileStream(ref)) bytes.push(...chunk)
  assert.deepEqual(bytes, [...data])
})
for (const mediaType of ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const) {
  test('static image history and request variants: ' + mediaType, async t => {
    install()
    const { store, home } = await fixture(t)
    const ref = await store.saveImage({ data: raster({ mediaType }), mediaType })
    const restarted = new MobileAttachmentStore(new Context(), { dshHome: home })
    const stored = await restarted.readImage(ref)
    assert.deepEqual(stored.ref, ref)
    assert.equal(stored.data.byteLength, ref.bytes)
    assert.equal(ref.mediaType, mediaType === 'image/gif' ? 'image/jpeg' : mediaType)
    const target = { width: 15, height: 10, maxBytes: 1 }
    const request = await restarted.readImageRequest(ref, target)
    assert.equal(request.width, 15); assert.equal(request.height, 10)
    assert.equal(request.depth, 'uchar'); assert.equal(request.space, 'srgb')
    assert.equal(request.variantId, (await restarted.readImageRequest(ref, target)).variantId)
    assert.notEqual(request.variantId, (await restarted.readImageRequest(ref, { ...target, maxBytes: 2 })).variantId)
  })
}

test('alpha and original oriented dimensions survive normalization', async t => {
  install()
  const { store } = await fixture(t, { normalizedImageMaxPixels: 100 })
  const ref = await store.saveImage({ data: raster({ hasAlpha: true, hasMetadata: true }), mediaType: 'image/png' })
  assert.equal(ref.mediaType, 'image/png'); assert.ok(ref.width * ref.height <= 100)
  assert.deepEqual(ref.originalDimensions, { width: 30, height: 20 })
  const request = await store.readImageRequest(ref, { width: 100, height: 100, maxBytes: 9999 })
  assert.equal(request.hasAlpha, true); assert.equal(request.width, ref.width)
})

test('animation and MIME mismatch reject before batch writes', async t => {
  install()
  const { store, home } = await fixture(t)
  await assert.rejects(store.saveImage({ data: raster({ frames: 2 }), mediaType: 'image/png' }), { code: 'UNSUPPORTED_IMAGE_TYPE' })
  await assert.rejects(store.saveImages([{ data: raster(), mediaType: 'image/png' }, { data: raster(), mediaType: 'image/jpeg' }]), { code: 'IMAGE_TYPE_MISMATCH' })
  assert.deepEqual(await readdir(home), [])
})

test('source byte, pixel, dimension and batch limits reject before publication', async t => {
  install()
  for (const [config, code] of [[{ maxImageBytes: 1 }, 'IMAGE_TOO_LARGE'], [{ maxImagePixels: 1 }, 'IMAGE_TOO_MANY_PIXELS'], [{ maxImageDimension: 1 }, 'IMAGE_DIMENSION_TOO_LARGE']] as const) {
    const { store } = await fixture(t, config)
    await assert.rejects(store.saveImage({ data: raster(), mediaType: 'image/png' }), { code })
  }
  const { store } = await fixture(t, { maxImagesPerMessage: 1 })
  await assert.rejects(store.saveImages([{ data: raster(), mediaType: 'image/png' }, { data: raster(), mediaType: 'image/png' }]), { code: 'TOO_MANY_IMAGES' })
})

test('output verification refuses dropped transparency', async t => {
  install({ ...codec, async transform() { return raster({ hasAlpha: false }) } })
  const { store, home } = await fixture(t)
  await assert.rejects(store.saveImage({ data: raster({ hasAlpha: true, hasMetadata: true }), mediaType: 'image/png' }), { code: 'ATTACHMENT_WRITE_FAILED' })
  assert.deepEqual(await readdir(home), [])
})

test('stream cancellation removes staging data', async t => {
  install()
  const { store, home } = await fixture(t)
  const controller = new AbortController()
  async function* input() { yield new Uint8Array(100); controller.abort(new Error('stop')); yield new Uint8Array(100) }
  await assert.rejects(store.saveFileStream({ data: input(), signal: controller.signal }), /stop/)
  assert.deepEqual(await readdir(join(home, 'attachments', 'v1')), [])
})

test('corruption rejects before any bytes are yielded and traversal references reject', async t => {
  install()
  const { store } = await fixture(t)
  const ref = await store.saveFile({ data: new Uint8Array([1, 2, 3]), name: 'file.bin' })
  await chmod(store.fileHostPath(ref), 0o600)
  await writeFile(store.fileHostPath(ref), new Uint8Array([3, 2, 1]))
  let yielded = false
  await assert.rejects(async () => { for await (const chunk of store.readFileStream(ref)) { void chunk; yielded = true } }, { code: 'ATTACHMENT_CORRUPT' })
  assert.equal(yielded, false)
  assert.throws(() => store.fileHostPath({ ...ref, name: '../escape' }), { code: 'INVALID_ATTACHMENT_REF' })
})

test('damaged input, invalid native facts and missing objects expose stable errors', async t => {
  install()
  const { store } = await fixture(t)
  await assert.rejects(store.saveImage({ data: new Uint8Array([0, 1, 2]), mediaType: 'image/png' }), { code: 'INVALID_IMAGE' })
  await assert.rejects(store.saveImage({ data: raster({ width: -1 }), mediaType: 'image/png' }), { code: 'INVALID_IMAGE' })
  const ref = await store.saveImage({ data: raster(), mediaType: 'image/png' })
  await assert.rejects(store.readImage({ ...ref, width: 99 }), { code: 'ATTACHMENT_CORRUPT' })
  await chmod(store.imageHostPath(ref), 0o600)
  await rm(store.imageHostPath(ref))
  await assert.rejects(store.readImage(ref), { code: 'ATTACHMENT_NOT_FOUND' })
})

test('concurrent identical publications deduplicate without replacing bytes', async t => {
  install()
  const { store } = await fixture(t)
  const refs = await Promise.all(Array.from({ length: 5 }, () => store.saveFile({ data: new Uint8Array(200000).fill(9), name: 'same.bin' })))
  assert.ok(refs.every(ref => ref.attachmentId === refs[0]!.attachmentId))
  let bytes = 0
  for await (const chunk of store.readFileStream(refs[0]!)) { assert.ok(chunk.length <= 65536); bytes += chunk.length }
  assert.equal(bytes, 200000)
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

async function nextTurn(): Promise<void> { await new Promise<void>(done => setImmediate(done)) }

test('queued image cancellation rejects next turn with the exact reason before native execution', async t => {
  install()
  const { store } = await fixture(t)
  const ref = await store.saveImage({ data: raster(), mediaType: 'image/png' })
  const entered = deferred<void>(), gate = deferred<void>()
  let calls = 0
  install({ ...codec, async inspect(data: Uint8Array, budget: Parameters<NativeImageCodec['inspect']>[1]) {
    calls++
    entered.resolve()
    await gate.promise
    return codec.inspect(data, budget)
  } })
  const occupying = store.validateImage({ data: raster(), mediaType: 'image/png' })
  await entered.promise
  const controller = new AbortController(), reason = { cancelled: 'queued' }
  let rejected = false
  const cancelled = store.readImage(ref, controller.signal).then(() => assert.fail('cancelled read resolved'), error => {
    assert.equal(error, reason); rejected = true
  })
  controller.abort(reason)
  await nextTurn()
  assert.equal(rejected, true)
  assert.equal(calls, 1)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  gate.resolve()
  await occupying
  await cancelled
  await store.readImage(ref)
  assert.equal(calls, 2)
})

test('active cancellation rejects immediately but retains the native slot and stops the encode ladder', async t => {
  install()
  const { store } = await fixture(t)
  const ref = await store.saveImage({ data: raster(), mediaType: 'image/png' })
  const entered = deferred<void>(), gate = deferred<void>()
  let inspections = 0, transforms = 0
  install({ ...codec,
    async inspect(data: Uint8Array, budget: Parameters<NativeImageCodec['inspect']>[1]) {
      inspections++
      return codec.inspect(data, budget)
    },
    async transform(data: Uint8Array, options: Parameters<NativeImageCodec['transform']>[1]) {
      transforms++
      entered.resolve()
      await gate.promise
      return codec.transform(data, options)
    },
  })
  const controller = new AbortController(), reason = new Error('active cancellation')
  let rejected = false
  const cancelled = store.readImageRequest(ref, { width: 15, height: 10, maxBytes: 1 }, controller.signal).then(
    () => assert.fail('cancelled projection resolved'), error => { assert.equal(error, reason); rejected = true },
  )
  await entered.promise
  const queued = store.readImage(ref)
  const beforeAbort = inspections
  controller.abort(reason)
  await nextTurn()
  assert.equal(rejected, true)
  assert.equal(inspections, beforeAbort)
  assert.equal(transforms, 1)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  gate.resolve()
  await cancelled
  await queued
  assert.equal(inspections, beforeAbort + 1)
  assert.equal(transforms, 1)
})

test('successful image operations remove cancellation listeners', async t => {
  install()
  const { store } = await fixture(t)
  const ref = await store.saveImage({ data: raster(), mediaType: 'image/png' })
  const controller = new AbortController()
  await store.readImage(ref, controller.signal)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
  await store.readImageRequest(ref, { width: 15, height: 10, maxBytes: 1000 }, controller.signal)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('portable filename and UTF-8 handling', () => {
  assert.equal(leafName('../CON.txt'), '_CON.txt')
  assert.equal(leafName('..'), 'file')
  assert.ok(encoder.encode(leafName('测'.repeat(100))).length <= 255)
})
