import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash as nodeHash, createHmac as nodeHmac, randomBytes } from 'node:crypto'
import { mkdtemp, rm, chmod, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const api = await bundleFixture(new URL('./fixtures/crypto-stream-entry.mjs', import.meta.url), {
  'node:crypto': 'packages/host/core-crypto/src/index.ts',
  '@dshm/bridge': 'packages/bridge/src/index.ts',
}, ['@deepseek-ai/*'])

for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 129, 65539]) {
  test('SHA-256 Node oracle with mutable subarrays at length ' + length, () => {
    const input = randomBytes(length)
    const expected = nodeHash('sha256').update(input).digest('hex')
    for (const size of [1, 7, 55, 64, 65, 1023]) {
      const hash = api.createHash('sha256'), scratch = new Uint8Array(size + 6)
      for (let offset = 0; offset < input.length; offset += size) {
        const count = Math.min(size, input.length - offset)
        scratch.set(input.subarray(offset, offset + count), 3)
        hash.update(scratch.subarray(3, 3 + count)); scratch.fill(0)
      }
      assert.equal(hash.digest('hex'), expected)
    }
  })
}

test('hash copy preserves partial state and SHA-1/HMAC outputs retain Node parity', () => {
  const hash = api.createHash('sha256').update('prefix')
  assert.equal(hash.copy().update('a').digest('hex'), nodeHash('sha256').update('prefixa').digest('hex'))
  assert.equal(hash.update('b').digest('hex'), nodeHash('sha256').update('prefixb').digest('hex'))
  assert.equal(api.createHash('sha1').update('abc').digest('hex'), nodeHash('sha1').update('abc').digest('hex'))
  assert.equal(api.createHmac('sha256', 'key').update('abc').digest('hex'), nodeHmac('sha256', 'key').update('abc').digest('hex'))
})

test('SHA-256 consumes a 64 MiB stream without retaining chunks', () => {
  const hash = api.createHash('sha256'), oracle = nodeHash('sha256')
  const chunk = new Uint8Array(65536)
  for (let i = 0; i < 1024; i++) { chunk.fill(i % 251); hash.update(chunk); oracle.update(chunk) }
  chunk.fill(0)
  assert.equal(hash.digest('hex'), oracle.digest('hex'))
})

test('actual attachment publication hashes reused source buffers at yield time', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-hash-stream-'))
  const root = join(home, 'attachments', 'v1'), object = join(root, 'object')
  api.setEntropySource({ randomBytes: size => new Uint8Array(size).fill(7) })
  async function* input() { const buffer = new Uint8Array(1); buffer[0] = 1; yield buffer; buffer[0] = 2; yield buffer }
  try {
    const result = await api.publish(root, input(), () => object)
    const expected = new Uint8Array([1, 2])
    assert.deepEqual(new Uint8Array(await readFile(object)), expected)
    const digest = nodeHash('sha256').update(expected).digest('hex')
    assert.equal(result.attachmentId, 'sha256:' + digest)
    const chunks = []
    for await (const chunk of api.verifiedChunks(object, digest, 2)) chunks.push(...chunk)
    assert.deepEqual(chunks, [1, 2])
  } finally { api.setEntropySource(undefined); await chmod(object, 0o600).catch(() => {}); await rm(home, { recursive: true, force: true }) }
})
