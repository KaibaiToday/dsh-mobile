import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { patchTxikiRequestAbort, requestAbortEdits } from '../../scripts/patch-txiki-request-abort.mjs'
import { loadToolchain } from '../../scripts/toolchain.mjs'

const txiki = loadToolchain().txiki
const { Request: NativeRequest } = await import(pathToFileURL(join(txiki, 'src/js/polyfills/fetch/request.js')))
const { Response: NativeResponse } = await import(pathToFileURL(join(txiki, 'src/js/polyfills/fetch/response.js')))
const { Headers: NativeHeaders } = await import(pathToFileURL(join(txiki, 'src/js/polyfills/fetch/headers.js')))
const marker = '// DSHM_REQUEST_ABORT_V1\n'
let source = readFileSync(join(txiki, 'src/js/core/httpserver.js'), 'utf8').replaceAll('\r\n', '\n')
if (source.startsWith(marker)) {
  source = source.slice(marker.length)
  for (const [before, after] of [...requestAbortEdits].reverse()) {
    assert.equal(source.split(after).length, 2, 'installed patch must retain its exact anchors')
    source = source.replace(after, before)
  }
}

function fixture(t, text = source) {
  const root = mkdtempSync(join(tmpdir(), 'dshm-request-abort-'))
  const path = join(root, 'src/js/core/httpserver.js')
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, path }
}

const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const deferred = () => Promise.withResolvers()
let moduleId = 0
async function harness(t, handler) {
  const { root, path } = fixture(t)
  patchTxikiRequestAbort(root)
  const state = { timers: [], responses: [], headers: [], bodies: [], closed: false, callbacks: undefined }
  const key = '__dshmRequestAbortTest' + moduleId++
  const injection = {
    Request: NativeRequest, Response: NativeResponse, Headers: NativeHeaders,
    setTimeout(fn) { state.timers.push(fn) },
    core: { HttpServer: class {
      constructor(callbacks) { state.callbacks = callbacks }
      get port() { return 0 }
      sendResponse(id, status, headers, body) { state.responses.push({ id, status, headers, body }); return !state.closed }
      sendHeaders(id, status, headers) { state.headers.push({ id, status, headers }); return !state.closed }
      sendBody(id, body, final) { state.bodies.push({ id, body, final }); return !state.closed }
      close() { state.closed = true; state.callbacks.onClose() }
    } },
  }
  globalThis[key] = injection
  t.after(() => Reflect.deleteProperty(globalThis, key))
  const executable = readFileSync(path, 'utf8').replace("import core from 'tjs:internal/core';", `const {core, Request, Response, Headers, setTimeout} = globalThis[${JSON.stringify(key)}];`)
  const { serve } = await import('data:text/javascript;base64,' + Buffer.from(executable).toString('base64'))
  const server = serve({ fetch: handler })
  state.server = server
  state.begin = (id = 1, method = 'GET', streaming = false) => state.callbacks.onRequest(id, method, '/pending', ['host', 'localhost'], null, '127.0.0.1', false, streaming, 11)
  state.runTimers = async () => { for (const fn of state.timers.splice(0)) fn(); await turn() }
  state.disconnect = id => { state.closed = true; state.callbacks.onRequestClose(id) }
  return state
}

test('request abort patch replays LF/CRLF, rejects drift atomically and validates its applied marker', t => {
  for (const crlf of [false, true]) {
    const original = crlf ? source.replaceAll('\n', '\r\n') : source
    const { root, path } = fixture(t, original)
    assert.equal(patchTxikiRequestAbort(root).length, 1)
    const patched = readFileSync(path, 'utf8')
    assert.equal(patchTxikiRequestAbort(root).length, 0)
    assert.equal(readFileSync(path, 'utf8'), patched)
    assert.equal(patched.includes('\r\n'), crlf)
    const damaged = patched.replace('signal: requestController.signal', 'signal: null')
    writeFileSync(path, damaged)
    assert.throws(() => patchTxikiRequestAbort(root), /applied drift/)
    assert.equal(readFileSync(path, 'utf8'), damaged)
    writeFileSync(path, original.replace('const requestInit = { method, headers };', 'const requestInit = drift;'))
    const drift = readFileSync(path, 'utf8')
    assert.throws(() => patchTxikiRequestAbort(root), /anchor drift/)
    assert.equal(readFileSync(path, 'utf8'), drift)
  }
})

test('pending GET gets a real txiki Request signal; peer close aborts once outside native callback', async t => {
  let request, aborts = 0
  const stopped = deferred()
  const state = await harness(t, async req => {
    request = req
    req.signal.addEventListener('abort', () => { aborts++; stopped.resolve() })
    await stopped.promise
    return new NativeResponse('late')
  })
  state.begin()
  assert(request instanceof NativeRequest)
  assert.equal(request.body, null)
  assert.equal(request.signal.aborted, false)
  state.disconnect(1)
  state.callbacks.onRequestClose(1)
  assert.equal(aborts, 0)
  await state.runTimers()
  assert.equal(aborts, 1)
  assert.equal(request.signal.aborted, true)
  assert.deepEqual(state.responses, [])
  assert.deepEqual(state.headers, [])
})

test('POST body EOF is normal, but peer close still aborts a handler waiting after EOF', async t => {
  let request, consumed
  const stopped = deferred()
  const state = await harness(t, async req => {
    request = req
    consumed = await req.text()
    await stopped.promise
    return new NativeResponse(null, { status: 204 })
  })
  state.begin(2, 'POST', true)
  state.callbacks.onBodyChunk(2, new TextEncoder().encode('complete').buffer)
  state.callbacks.onBodyChunk(2, null, false)
  await turn()
  assert.equal(consumed, 'complete')
  assert.equal(request.signal.aborted, false)
  state.disconnect(2)
  await state.runTimers()
  assert.equal(request.signal.aborted, true)
  stopped.resolve()
  await turn()
  assert.equal(state.responses.length, 0)
})

test('native body failure rejects the pending body read and deferred close aborts the request', async t => {
  let request, failure
  const state = await harness(t, async req => {
    request = req
    try { await req.text() } catch (error) { failure = error; throw error }
    return new NativeResponse('unreachable')
  })
  state.begin(3, 'POST', true)
  // C emits body abort before onRequestClose, in the same close callback.
  state.callbacks.onBodyChunk(3, null, true)
  state.disconnect(3)
  await turn()
  assert.equal(state.responses.length + state.headers.length, 0)
  assert.equal(request.signal.aborted, false)
  await state.runTimers()
  assert.equal(failure.message, 'Request body aborted')
  assert.equal(request.signal.aborted, true)
})

test('body cancellation removes its controller so later native chunks cannot enqueue into it', async t => {
  let request
  const gate = deferred()
  const state = await harness(t, async req => {
    request = req
    await req.body.cancel('early rejection')
    await gate.promise
    return new NativeResponse('rejected', { status: 413 })
  })
  state.begin(4, 'POST', true)
  await turn()
  assert.doesNotThrow(() => state.callbacks.onBodyChunk(4, new Uint8Array([1, 2]).buffer))
  assert.doesNotThrow(() => state.callbacks.onBodyChunk(4, null, false))
  assert.equal(request.signal.aborted, false)
  gate.resolve()
  await turn()
  assert.equal(state.responses[0].status, 413)
})

test('disconnect during streaming response aborts its signal and cancels its body once', async t => {
  let request, cancelled = 0
  const state = await harness(t, req => {
    request = req
    return new NativeResponse(new ReadableStream({ cancel() { cancelled++ } }))
  })
  state.begin(5)
  await turn()
  assert.equal(state.headers[0].status, 200)
  state.disconnect(5)
  assert.equal(cancelled, 0)
  await state.runTimers()
  assert.equal(cancelled, 1)
  assert.equal(request.signal.aborted, true)
})

test('late response after disconnect releases its body without sending a forged response', async t => {
  let cancelled = 0
  const gate = deferred()
  const state = await harness(t, async () => {
    await gate.promise
    return new NativeResponse(new ReadableStream({ cancel() { cancelled++ } }))
  })
  state.begin(6)
  state.disconnect(6)
  await state.runTimers()
  gate.resolve()
  await turn()
  assert.equal(cancelled, 1)
  assert.equal(state.responses.length + state.headers.length, 0)
})

test('server close aborts pending GET and POST, errors body reads, and cancels active responses', async t => {
  const requests = [], stops = [], failures = []
  let cancelled = 0
  const state = await harness(t, async req => {
    requests.push(req)
    if (requests.length === 3) return new NativeResponse(new ReadableStream({ cancel() { cancelled++ } }))
    if (req.body) {
      try { await req.text() } catch (error) { failures.push(error); throw error }
    } else {
      const stop = deferred(); stops.push(stop)
      await stop.promise
    }
    return new NativeResponse('late')
  })
  state.begin(7)
  state.begin(8, 'POST', true)
  state.begin(9)
  await turn()
  const closing = state.server.close()
  await state.runTimers()
  await closing
  assert(requests.every(req => req.signal.aborted))
  assert.equal(cancelled, 1)
  assert.equal(failures[0].message, 'Request body aborted')
  stops[0].resolve()
  await turn()
  assert.equal(state.responses.length, 0)
})

test('completed keepalive requests release cancellation state and errors still produce 500', async t => {
  const requests = []
  const state = await harness(t, req => {
    requests.push(req)
    if (requests.length === 2) throw new Error('handler failure')
    return new NativeResponse('ok')
  })
  state.begin(10)
  await turn()
  assert.equal(state.responses[0].status, 200)
  state.callbacks.onRequestClose(10)
  await state.runTimers()
  assert.equal(requests[0].signal.aborted, false)
  state.begin(11)
  await turn()
  assert.equal(state.responses[1].status, 500)
  state.callbacks.onRequestClose(11)
  await state.runTimers()
  assert.equal(requests[1].signal.aborted, false)
})
