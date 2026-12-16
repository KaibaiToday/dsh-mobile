import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const source = path => fileURLToPath(new URL('../../' + path, import.meta.url))
const aliases = Object.fromEntries(['buffer', 'events', 'stream'].map(name => [
  '@dshm/host-' + name, source('packages/host/core-' + name + '/src/index.ts'),
]))
const npmConnection = readFileSync(source('node_modules/@deepseek-ai/dsh-client-connection/lib/index.js'), 'utf8')
// Execute the installed npm bridge verbatim, without copying or rewriting its implementation.
const bridgeStart = npmConnection.indexOf('async function bridge(req, res,')
const bridgeEnd = npmConnection.indexOf('//#endregion', bridgeStart)
assert(bridgeStart > 0 && bridgeEnd > bridgeStart, 'installed connection bridge contract changed')
const { outputFiles: [bundle] } = await build({
  stdin: { contents: [
    'import { Readable } from "@dshm/host-stream";',
    'export { Readable };',
    'export { IncomingMessage, ServerResponse } from ' + JSON.stringify(source('packages/host/core-http/src/index.ts').replaceAll('\\', '/')) + ';',
    npmConnection.slice(bridgeStart, bridgeEnd),
    'export { bridge };',
  ].join(String.fromCharCode(10)),
    resolveDir: source('.'), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'neutral', write: false, alias: aliases,
})
const { IncomingMessage, ServerResponse, Readable, bridge } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'))
test('native txiki Request without a peer signal can be answered and cancelled', async () => {
  const native = new Request('http://localhost/')
  Object.defineProperty(native, 'signal', { value: null })
  const req = new IncomingMessage(native)
  const res = new ServerResponse(req)
  res.writeHead(303, { location: '/', 'set-cookie': 'fixture=value' })
  res.end()
  const response = res.toResponse('GET')
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
  assert.equal(await response.text(), '')
  req.destroy()
  assert.equal(req.signal.aborted, true)
})

test('toWeb accepts a request constructed by a separately bundled host module', async () => {
  const second = await build({ stdin: { contents: 'export { Readable } from "@dshm/host-stream";', resolveDir: source('.'), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'neutral', write: false, alias: aliases })
  const isolated = await import('data:text/javascript;base64,' + Buffer.from(second.outputFiles[0].contents).toString('base64'))
  assert.notEqual(isolated.Readable, Readable, 'fixture must retain two independent class identities')
  const req = new IncomingMessage(new Request('http://localhost/upload', { method: 'POST', body: 'cross-bundle bytes' }))
  const web = isolated.Readable.toWeb(req)
  assert.equal(await new Response(web).text(), 'cross-bundle bytes')
  const pending = new IncomingMessage(new Request('http://localhost/upload', { method: 'POST', body: 'cancel' }))
  await isolated.Readable.toWeb(pending).cancel()
  assert.equal(pending.destroyed, true)
  let finish, cleaned = false, settled = false
  const gate = new Promise(resolve => { finish = resolve })
  async function* sourceBytes() { try { yield new Uint8Array([1]); yield new Uint8Array([2]) } finally { await gate; cleaned = true } }
  const reader = isolated.Readable.toWeb(Readable.from(sourceBytes())).getReader()
  await reader.read()
  const cancellation = reader.cancel().then(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false, 'foreign cancellation must join originating iterator cleanup')
  finish()
  await cancellation
  assert.equal(cleaned, true)
  const cleanupFailure = new Error('foreign iterator cleanup failed')
  async function* broken() { try { yield new Uint8Array([1]); yield new Uint8Array([2]); yield new Uint8Array([3]) } finally { throw cleanupFailure } }
  const brokenReader = isolated.Readable.toWeb(Readable.from(broken())).getReader()
  await brokenReader.read()
  await assert.rejects(brokenReader.cancel(), error => error === cleanupFailure)
})

const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture({ chunks = 8, headers, signal, pending = false } = {}) {
  let pulls = 0, cancelled = 0
  const body = new ReadableStream({
    pull(controller) {
      pulls++
      if (pending) return
      if (pulls <= chunks) controller.enqueue(new Uint8Array([pulls % 256]))
      else controller.close()
    },
    cancel() { cancelled++ },
  }, { highWaterMark: 0 })
  const native = new Request('http://localhost/api/upload', { method: 'POST', body, duplex: 'half', headers, signal })
  const req = new IncomingMessage(native)
  const res = new ServerResponse(req)
  const events = []
  for (const name of ['end', 'error', 'close', 'aborted']) req.on(name, () => events.push(name))
  return { req, res, body, events, get pulls() { return pulls }, get cancelled() { return cancelled } }
}
function handler(fetch, mode = 'streaming') { return { requestBodyMode: () => mode, fetch } }

for (const chunks of [0, 1, 1000]) test('real npm streaming upload completes ' + chunks + ' chunks', { timeout: 2000 }, async () => {
  const f = fixture({ chunks })
  let count = 0
  await bridge(f.req, f.res, handler(async request => {
    for await (const chunk of request.body) { assert.equal(chunk.byteLength, 1); count++ }
    return new Response(null, { status: 204 })
  }), {}, 1024)
  await tick()
  assert.equal(count, chunks)
  assert.equal(f.req.complete, true)
  assert.equal(f.req.readableEnded, true)
  assert.equal(f.req.aborted, false)
  assert.equal(f.body.locked, false)
  assert.equal(f.events.filter(x => x === 'end').length, 1)
  assert.equal(f.res.getHeader('connection'), undefined)
})

test('await Web cancellation waits for an async generator finally', { timeout: 2000 }, async () => {
  let cleaned = false
  let finishCleanup
  const cleanupGate = new Promise(resolve => { finishCleanup = resolve })
  async function* chunks() {
    try { yield new Uint8Array([1]); yield new Uint8Array([2]) }
    finally { await cleanupGate; cleaned = true }
  }
  const stream = Readable.from(chunks())
  const reader = Readable.toWeb(stream).getReader()
  await reader.read()
  let cancelled = false
  const cancellation = reader.cancel().then(() => { cancelled = true })
  await tick()
  assert.equal(cancelled, false, 'cancel resolved before source cleanup')
  finishCleanup()
  await cancellation
  assert.equal(cleaned, true)
  assert.equal(stream.destroyed, true)
})

test('Web cancellation rejects when iterator cleanup fails', { timeout: 2000 }, async () => {
  const failure = new Error('iterator cleanup failed')
  async function* chunks() {
    try { yield 1; yield 2 }
    finally { await tick(); throw failure }
  }
  const reader = Readable.toWeb(Readable.from(chunks())).getReader()
  await reader.read()
  await assert.rejects(reader.cancel(), error => error === failure)
})

test('slow Web reader grants a bounded chunk budget and cancellation releases ownership', { timeout: 2000 }, async () => {
  const f = fixture({ chunks: 1000000 })
  const reader = Readable.toWeb(f.req).getReader()
  await tick()
  assert(f.pulls <= 1, 'idle adapter drained upload: ' + f.pulls)
  await reader.read()
  await tick()
  assert(f.pulls <= 2)
  await reader.cancel('user cancelled')
  await tick()
  assert.equal(f.cancelled, 1)
  assert.equal(f.body.locked, false)
  assert.equal(f.req.destroyed, true)
  assert.equal(f.req.complete, false)
  assert.equal(f.req.readableEnded, false)
  assert.equal(f.req.signal.aborted, true)
})

for (const mode of ['streaming', 'buffered']) test('real npm 413 stops native reads: ' + mode, { timeout: 2000 }, async () => {
  const f = fixture({ chunks: 1000000 })
  await bridge(f.req, f.res, handler(async request => {
    const reader = request.body.getReader()
    await reader.read()
    return new Response('too large', { status: 413 })
  }, mode), {}, 3)
  await tick()
  assert.equal(f.res.statusCode, 413)
  assert.equal(f.res.getHeader('connection'), 'close')
  assert.equal(f.req.complete, false)
  assert.equal(f.req.readableEnded, false)
  assert.equal(f.req.destroyed, true)
  assert.equal(f.cancelled, 1)
  assert.equal(f.body.locked, false)
  assert(f.pulls <= 5, '413 drained body: ' + f.pulls)
  assert.equal(f.events.filter(x => x === 'close').length, 1)
})

test('real npm declared 413 cancels an unread body without acquiring a reader', async () => {
  const f = fixture({ headers: { 'content-length': '100' } })
  await bridge(f.req, f.res, handler(() => assert.fail('must not dispatch'), 'buffered'), {}, 3)
  await tick()
  assert.equal(f.pulls, 0)
  assert.equal(f.cancelled, 1)
  assert.equal(f.req.complete, false)
})

test('real npm early service rejection closes and cancels streaming body', async () => {
  const f = fixture({ chunks: 1000000 })
  await bridge(f.req, f.res, handler(async () => new Response(null, { status: 403 })), {}, 3)
  await tick()
  assert.equal(f.res.statusCode, 403)
  assert.equal(f.res.getHeader('connection'), 'close')
  assert.equal(f.cancelled, 1)
  assert(f.pulls <= 1)
})

test('peer disconnect errors a pending Web read exactly once', { timeout: 2000 }, async () => {
  const abort = new AbortController()
  const f = fixture({ signal: abort.signal, pending: true })
  const reader = Readable.toWeb(f.req).getReader()
  const read = reader.read()
  abort.abort()
  await assert.rejects(read, { code: 'ECONNRESET' })
  f.req.destroy()
  await tick()
  assert.deepEqual(f.events.sort(), ['aborted', 'close', 'error'])
  assert.equal(f.cancelled, 1)
  assert.equal(f.body.locked, false)
  assert.equal(f.req.complete, false)
})

test('real npm bridge propagates peer disconnect to the fetch consumer signal', { timeout: 2000 }, async () => {
  const abort = new AbortController()
  const f = fixture({ signal: abort.signal, pending: true })
  let responseClosed = 0
  f.res.on('close', () => responseClosed++)
  const result = bridge(f.req, f.res, handler(async request => {
    assert.equal(request.signal.aborted, false)
    const disconnected = new Promise(resolve => request.signal.addEventListener('abort', resolve, { once: true }))
    abort.abort()
    await disconnected
    return new Response(null, { status: 499 })
  }), {}, 1024)
  await result
  await tick()
  assert.equal(responseClosed, 1)
  assert.equal(f.res.destroyed, true)
  assert.equal(f.req.complete, false)
  assert.equal(f.cancelled, 1)
})

test('buffered JSON RPC consumer retains byte identity', async () => {
  const f = fixture({ chunks: 3 })
  await bridge(f.req, f.res, handler(async request => {
    assert.deepEqual([...new Uint8Array(await request.arrayBuffer())], [1, 2, 3])
    return new Response('{}', { headers: { 'content-type': 'application/json' } })
  }, 'buffered'), {}, 1024)
  assert.equal(f.req.complete, true)
  assert.equal(f.req.readableEnded, true)
})

test('readable event consumption shares the native reader and reaches EOF once', { timeout: 2000 }, async () => {
  const f = fixture({ chunks: 3 })
  const bytes = []
  await new Promise((resolve, reject) => {
    f.req.on('end', resolve).on('error', reject)
    f.req.on('readable', () => { let chunk; while ((chunk = f.req.read()) !== null) bytes.push(...chunk) })
  })
  assert.deepEqual(bytes, [1, 2, 3])
  assert.equal(f.body.locked, false)
  assert.equal(f.req.readableEnded, true)
})

test('Web cancellation wakes a pending iterator using the shared request reader', { timeout: 2000 }, async () => {
  const f = fixture({ pending: true })
  const iterator = f.req[Symbol.asyncIterator]()
  const next = iterator.next()
  const reader = Readable.toWeb(f.req).getReader()
  await reader.cancel()
  await assert.rejects(next, { code: 'ERR_STREAM_PREMATURE_CLOSE' })
  await tick()
  assert.equal(f.cancelled, 1)
  assert.equal(f.body.locked, false)
})

test('stream web and promises subentries expose npm import names', async () => {
  for (const [entry, names] of [
    ['web', ['ReadableStream', 'WritableStream', 'TransformStream', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy']],
    ['promises', ['pipeline', 'finished']],
  ]) {
    const { outputFiles: [result] } = await build({
      entryPoints: [source('packages/host/core-stream/src/' + entry + '.ts')],
      bundle: true, format: 'esm', platform: 'neutral', write: false, alias: aliases,
    })
    const module = await import('data:text/javascript;base64,' + Buffer.from(result.contents).toString('base64'))
    for (const name of names) assert.equal(typeof module[name], 'function', entry + ':' + name)
  }
})

test('iteration early return cancels same native reader and never marks EOF', async () => {
  const f = fixture({ chunks: 1000000 })
  for await (const chunk of f.req) { assert.equal(chunk[0], 1); break }
  await tick()
  assert.equal(f.cancelled, 1)
  assert.equal(f.req.readableEnded, false)
  assert(f.pulls <= 1)
})
