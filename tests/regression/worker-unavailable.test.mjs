import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const hostEntry = fileURLToPath(new URL('../../packages/host/core-worker/src/index.ts', import.meta.url))
const verifierEntry = fileURLToPath(new URL('../../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/migration-verifier.ts', import.meta.url))

async function bundled(entry) {
  const result = await build({
    entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node',
    alias: {
      'node:worker_threads': hostEntry,
      '@dshm/host-events': fileURLToPath(new URL('../../packages/host/core-events/src/index.ts', import.meta.url)),
    },
    // The shipped npm graph uses the .js branch and resolves its sibling worker.cjs.
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(verifierEntry.replace(/src[\\/]migration-verifier\.ts$/, 'lib/index.js')).href) },
  })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))
}

const host = await bundled(hostEntry)
const verifier = await bundled(verifierEntry)
const isUnsupported = error => error.code === 'ENOTSUP' && error.syscall === 'Worker'

test('worker creation rejects synchronously without loading entry or fabricating success', () => {
  globalThis.__workerMustNotRun = false
  try {
    for (const entry of ['missing.cjs', new URL('file:///missing.mjs'), new URL('data:text/javascript,globalThis.__workerMustNotRun=true')]) {
      assert.throws(() => new host.Worker(entry, { workerData: { request: 1 }, eval: false }), isUnsupported)
    }
    assert.equal(globalThis.__workerMustNotRun, false)
    assert.equal(host.isMainThread, true)
    assert.equal(host.parentPort, null)
    assert.equal(host.workerData, undefined)
    assert.equal(host.threadId, 0)
  } finally { delete globalThis.__workerMustNotRun }
})

test('native Web Worker presence does not claim Node worker compatibility', () => {
  const previous = globalThis.Worker
  let constructed = false
  globalThis.Worker = class { constructor() { constructed = true } }
  try {
    assert.throws(() => new host.Worker('worker.cjs'), isUnsupported)
    assert.equal(constructed, false)
  } finally {
    if (previous === undefined) delete globalThis.Worker
    else globalThis.Worker = previous
  }
})

test('npm migration verifier rejects in bounded time, releases scheduler permits and preserves bytes', { timeout: 3000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-worker-'))
  const file = join(dir, 'legacy.jsonl')
  const original = Buffer.from('{"version":3,"id":"legacy"}\n')
  try {
    await writeFile(file, original)
    // More than two calls exercises the actual npm scheduler's waiting queue.
    const results = await Promise.allSettled(Array.from({ length: 8 }, () =>
      verifier.verifyCurrentGenerationInWorker(file, 'none', 'legacy', 0)))
    for (const result of results) {
      assert.equal(result.status, 'rejected')
      assert.ok(isUnsupported(result.reason))
    }
    await assert.rejects(verifier.verifyCurrentGenerationInWorker(file, 'none', 'legacy', 0), isUnsupported)
    assert.deepEqual(await readFile(file), original)
    const controller = new AbortController()
    const reason = new Error('cancelled verifier')
    controller.abort(reason)
    await assert.rejects(verifier.verifyCurrentGenerationInWorker(file, 'none', 'legacy', 0, undefined, controller.signal), error => error === reason)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('main-thread environment data supports set/get/delete', () => {
  host.setEnvironmentData('key', 42)
  assert.equal(host.getEnvironmentData('key'), 42)
  host.setEnvironmentData('key')
  assert.equal(host.getEnvironmentData('key'), undefined)
})
