// Local-only consumer evidence: native txiki fetch on Android, Node fetch as oracle.
// Provider byte retention checks do not claim a hard native allocation budget.
import { MobileWebFetchProvider } from '../../packages/providers/mobile-web-fetch/src/provider.ts'

let checks = 0
const equal = (actual, expected, label) => {
  checks++
  if (actual !== expected) throw new Error(label + ': ' + String(actual) + ' !== ' + String(expected))
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function rejects(operation, code) {
  try { await operation() } catch (error) { equal(error.code, code, 'provider rejection'); return }
  throw new Error('expected ' + code)
}
const native = typeof globalThis.tjs?.serve === 'function'
const records = []
let base, forbidden = 0, cancelled = 0, aborted = 0
const encoded = value => new TextEncoder().encode(value)
function stream(parts, stalled = false) {
  return new ReadableStream({
    start(controller) { for (const part of parts) controller.enqueue(encoded(part)); if (!stalled) controller.close() },
    cancel() { cancelled++ },
  })
}
async function respond(request) {
  const path = new URL(request.url).pathname
  records.push({ path, cookie: request.headers.get('cookie'), authorization: request.headers.get('authorization') })
  request.signal?.addEventListener('abort', () => { aborted++ }, { once: true })
  if (path === '/manual' || path === '/start') return new Response('redirect', { status: 302, headers: { location: '/utf8', 'set-cookie': 'fetch-evidence=secret; Path=/' } })
  if (path === '/cross') return new Response(null, { status: 302, headers: { location: base.replace('127.0.0.1', 'localhost') + '/forbidden' } })
  if (path === '/forbidden') { forbidden++; return new Response('should not be contacted') }
  if (path === '/latin') return new Response(new Uint8Array([0xe9]), { headers: { 'content-type': 'text/plain; charset=windows-1252' } })
  if (path === '/bad-charset') return new Response('x', { headers: { 'content-type': 'text/plain; charset=no-such-charset' } })
  if (path === '/declared') return new Response('123456', { headers: { 'content-type': 'text/plain', 'content-length': '6' } })
  if (path === '/exact') return new Response(stream(['12', '345']), { headers: { 'content-type': 'text/plain' } })
  if (path === '/excess') return new Response(stream(['123', '45678']), { headers: { 'content-type': 'text/plain' } })
  if (path === '/stall') return new Response(stream(['first'], true), { headers: { 'content-type': 'text/plain' } })
  return new Response(stream(['中', '文✓']), { headers: { 'content-type': 'text/plain; charset=utf-8' } })
}

async function start() {
  if (native) {
    const server = tjs.serve({ port: 0, listenIp: '127.0.0.1', fetch: respond })
    base = 'http://127.0.0.1:' + server.port
    return () => server.close()
  }
  // This literal dynamic import is eliminated by the Android native branch at
  // runtime; release aliases still resolve the module when bundling this spec.
  const { createServer } = await import('node:http')
  const server = createServer(async (req, res) => {
    const controller = new AbortController()
    res.on('close', () => { if (!res.writableFinished) controller.abort() })
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value)
    try {
      const response = await respond(new Request(base + req.url, { headers, signal: controller.signal }))
      res.writeHead(response.status, Object.fromEntries(response.headers))
      if (!response.body) { res.end(); return }
      const reader = response.body.getReader()
      res.on('close', () => { if (!res.writableFinished) void reader.cancel().catch(() => {}) })
      for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(value) }
      res.end()
    } catch (error) { if (!res.destroyed) res.destroy(error) }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = 'http://127.0.0.1:' + server.address().port
  return async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
}

const close = await start()
try {
  const raw = await fetch(base + '/manual', { redirect: 'manual', credentials: 'omit' })
  equal(raw.status, 302, 'native manual exposes redirect')
  equal(raw.headers.get('location'), '/utf8', 'native Location exposed')
  equal(records.some(record => record.path === '/utf8'), false, 'manual fetch did not contact redirect target')
  await raw.body?.cancel()
  const provider = new MobileWebFetchProvider({ timeoutMs: 3000 })
  const result = await provider.fetch({ url: base + '/start' })
  equal(result.body.content, '中文✓', 'UTF8 consumer text')
  equal(result.url, base + '/utf8', 'same-origin redirect final URL')
  equal(result.truncated, false, 'UTF8 complete')
  equal(records.every(record => record.cookie === null && record.authorization === null), true, 'anonymous hops omit credentials and Set-Cookie state')
  await rejects(() => provider.fetch({ url: base + '/cross' }), 'WEB_REDIRECT_BLOCKED')
  equal(forbidden, 0, 'cross-origin target never contacted')
  await rejects(() => provider.fetch({ url: base + '/bad-charset' }), 'WEB_UNSUPPORTED_CONTENT_TYPE')
  if (native) {
    await rejects(() => provider.fetch({ url: base + '/latin' }), 'WEB_UNSUPPORTED_CONTENT_TYPE')
    console.log('mobile fetch charset policy: txiki UTF8-only; windows-1252 explicitly rejected')
  } else {
    equal((await provider.fetch({ url: base + '/latin' })).body.content, 'é', 'Node oracle windows-1252 support')
    console.log('mobile fetch charset policy: Node oracle supports windows-1252; Android expectation differs explicitly')
  }
  const bounded = new MobileWebFetchProvider({ maxResponseBytes: 5, timeoutMs: 3000 })
  await rejects(() => bounded.fetch({ url: base + '/declared' }), 'WEB_FETCH_TOO_LARGE')
  const exact = await bounded.fetch({ url: base + '/exact' })
  equal(exact.body.content, '12345', 'exact byte cap content')
  equal(exact.truncated, false, 'exact byte cap EOF')
  const excess = await bounded.fetch({ url: base + '/excess' })
  equal(excess.body.content, '12345', 'unknown size retained bytes bounded')
  equal(excess.truncated, true, 'unknown size truncation explicit')
  const before = records.length
  const pre = new AbortController(); pre.abort('pre-abort')
  await rejects(() => provider.fetch({ url: base + '/utf8' }, pre.signal), 'WEB_ABORTED')
  equal(records.length, before, 'pre-abort avoids native request')
  const live = new AbortController()
  const pending = provider.fetch({ url: base + '/stall' }, live.signal)
  for (let retry = 0; retry < 100 && !records.some(record => record.path === '/stall'); retry++) await wait(10)
  equal(records.some(record => record.path === '/stall'), true, 'live cancellation request reached local server')
  live.abort('consumer stopped')
  await rejects(() => pending, 'WEB_ABORTED')
  await rejects(() => new MobileWebFetchProvider({ timeoutMs: 100 }).fetch({ url: base + '/stall' }), 'WEB_FETCH_TIMEOUT')
  for (let retry = 0; retry < 100 && (cancelled < 2 || aborted < 2); retry++) await wait(10)
  equal(cancelled >= 2, true, 'native cancellation releases both stalled response bodies')
  equal(aborted >= 2, true, 'peer cancellation reaches server request signals')
} finally { await close() }
console.log('mobile web fetch checks: ' + checks + ', failures: 0; runtime: ' + (native ? 'txiki-native' : 'node-oracle'))
console.log('RESULT PASS')
