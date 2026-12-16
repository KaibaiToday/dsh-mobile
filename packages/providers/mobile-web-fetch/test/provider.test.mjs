import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { WebError, WebRuntime } from '@deepseek-ai/dsh-web'
import { Context } from '@deepseek-ai/cordis'
import { MobileWebFetchProvider } from '../src/provider.ts'
import { apply } from '../src/index.ts'

const url = 'https://example.test/'
const request = { url }
const provider = (response, limits = {}) => new MobileWebFetchProvider(limits, async () => response())
const text = (body = 'hello', headers = {}) => new Response(body, { headers: { 'content-type': 'text/plain', ...headers } })
const code = expected => error => error instanceof WebError && error.code === expected

test('public plugin registers the stable id in the real npm registry', async () => {
  const ctx = new Context()
  let selected = 'http'
  const registry = new WebRuntime(ctx, { fetchProvider: { get: () => selected }, searchProvider: { get: () => undefined } })
  apply(ctx, {})
  assert.equal(registry.listProviders().fetch[0].id, 'http')
  assert.equal(await registry.fetchReady(), true)
  assert.throws(() => apply(ctx, {}), code('WEB_DUPLICATE_PROVIDER'))
  const ctx2 = new Context()
  const executable = new WebRuntime(ctx2, { fetchProvider: { get: () => undefined }, searchProvider: { get: () => undefined } })
  executable.registerFetchProvider(provider(() => text('selected')))
  assert.equal((await executable.fetch(request)).body.content, 'selected')
  selected = 'missing'
  await assert.rejects(registry.fetch(request), code('WEB_PROVIDER_CONFIGURED_MISSING'))
})

test('URL restrictions run before transport, including normalized credentials', async () => {
  let calls = 0
  const p = new MobileWebFetchProvider({}, async () => { calls++; return text() })
  for (const [input, expected] of [ ['garbage', 'WEB_INVALID_URL'], ['file:///etc/passwd', 'WEB_INVALID_URL'], ['data:text/plain,x', 'WEB_INVALID_URL'], ['https://u:p@example.test/', 'WEB_BLOCKED_URL'], [url + 'x'.repeat(2048), 'WEB_INVALID_URL'] ]) {
    await assert.rejects(p.fetch({ url: input }), code(expected))
  }
  assert.equal(calls, 0)
})

test('GET is anonymous, manual and uses strings for txiki compatibility', async () => {
  const p = new MobileWebFetchProvider({}, async (input, init) => {
    assert.equal(typeof input, 'string')
    assert.equal(init.redirect, 'manual')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.method, 'GET')
    assert.equal(init.headers.authorization, undefined)
    assert.equal(init.headers.cookie, undefined)
    assert.match(init.headers['user-agent'], /^deepseek-harness/)
    return text()
  })
  assert.deepEqual(await p.fetch(request), { url, statusCode: 200, body: { kind: 'text', content: 'hello' }, truncated: false })
})

test('each redirect target is checked before issuing a second request', async () => {
  for (const [location, expected] of [ ['https://other.test/', 'WEB_REDIRECT_BLOCKED'], ['http://example.test/', 'WEB_REDIRECT_BLOCKED'], ['https://user@example.test/', 'WEB_BLOCKED_URL'], ['file:///x', 'WEB_INVALID_URL'], ['/' + 'x'.repeat(2050), 'WEB_INVALID_URL'], ['http://[', 'WEB_PROVIDER_ERROR'] ]) {
    let calls = 0, cancelled = 0
    const p = new MobileWebFetchProvider({}, async () => {
      calls++
      return new Response(new ReadableStream({ cancel() { cancelled++ } }), { status: 302, headers: { location } })
    })
    await assert.rejects(p.fetch(request), code(expected))
    assert.equal(calls, 1)
    assert.equal(cancelled, 1)
  }
})

test('redirect budget, missing Location and opaque/auto-follow fail explicitly', async () => {
  await assert.rejects(provider(() => new Response(null, { status: 302, headers: { location: '/' } }), { maxRedirects: 0 }).fetch(request), code('WEB_REDIRECT_BLOCKED'))
  await assert.rejects(provider(() => new Response(null, { status: 307 })).fetch(request), code('WEB_PROVIDER_ERROR'))
  for (const extra of [{ type: 'opaqueredirect' }, { redirected: true }, { url: 'https://other.test/' }]) {
    await assert.rejects(provider(() => Object.assign({ body: null }, extra)).fetch(request), code('WEB_REDIRECT_BLOCKED'))
  }
})

test('classifies HTML, structured text and non-success HTTP responses', async () => {
  for (const [mime, kind] of [['text/html', 'html'], ['application/xhtml+xml', 'html'], ['application/json', 'text'], ['application/problem+json', 'text'], ['application/xml', 'text'], ['text/csv', 'text']]) {
    const result = await provider(() => new Response('gone', { status: 404, headers: { 'content-type': mime } })).fetch(request)
    assert.equal(result.statusCode, 404)
    assert.equal(result.body.kind, kind)
  }
  for (const mime of ['application/pdf', 'image/png', '']) {
    await assert.rejects(provider(() => text('x', { 'content-type': mime })).fetch(request), code('WEB_UNSUPPORTED_CONTENT_TYPE'))
  }
})

test('byte declaration rejects, streaming excess truncates, exact cap does not', async () => {
  await assert.rejects(provider(() => text('abc', { 'content-length': '6' }), { maxResponseBytes: 5 }).fetch(request), code('WEB_FETCH_TOO_LARGE'))
  for (const [body, expected, truncated] of [['abcde', 'abcde', false], ['abcdef', 'abcde', true]]) {
    const result = await provider(() => text(body), { maxResponseBytes: 5 }).fetch(request)
    assert.equal(result.body.content, expected)
    assert.equal(result.truncated, truncated)
  }
  const result = await provider(() => text('abcdef'), { maxBodyChars: 3 }).fetch(request)
  assert.equal(result.body.content, 'abc')
  assert.equal(result.truncated, true)
})

test('charset aliases, malformed UTF-8 recovery and fatal EOF semantics', async () => {
  assert.equal((await provider(() => text(new Uint8Array([0xe9]), { 'content-type': 'text/plain; charset=windows-1252' })).fetch(request)).body.content, 'é')
  const malformed = bytes => text(new Uint8Array(bytes), { 'content-type': 'text/plain; charset=utf-8, nonsense' })
  assert.equal((await provider(() => malformed([0x61])).fetch(request)).body.content, 'a')
  await assert.rejects(provider(() => malformed([0xe4])).fetch(request), code('WEB_UNSUPPORTED_CONTENT_TYPE'))
  assert.equal((await provider(() => malformed([0x61, 0xe4, 0xb8, 0xad]), { maxResponseBytes: 2 }).fetch(request)).body.content, 'a')
  await assert.rejects(provider(() => text('x', { 'content-type': 'text/plain; charset=no-such-charset' })).fetch(request), code('WEB_UNSUPPORTED_CONTENT_TYPE'))
})

test('cancellation and timeout bound stalled headers and body, with separate codes', async () => {
  const before = new AbortController(); before.abort()
  let calls = 0
  const never = new MobileWebFetchProvider({ timeoutMs: 15 }, async () => { calls++; return await new Promise(() => {}) })
  await assert.rejects(never.fetch(request, before.signal), code('WEB_ABORTED'))
  assert.equal(calls, 0)
  await assert.rejects(never.fetch(request), code('WEB_FETCH_TIMEOUT'))
  const during = new AbortController()
  const pending = never.fetch(request, during.signal); during.abort('outer timeout')
  await assert.rejects(pending, code('WEB_ABORTED'))
  let cancelled = 0
  const stalled = provider(() => new Response(new ReadableStream({ cancel() { cancelled++ } }), { headers: { 'content-type': 'text/plain' } }), { timeoutMs: 15 })
  await assert.rejects(stalled.fetch(request), code('WEB_FETCH_TIMEOUT'))
  assert.equal(cancelled, 1)
})

test('transport and midstream failures become WebError and invalid limits reject', async () => {
  await assert.rejects(new MobileWebFetchProvider({}, async () => { throw new TypeError('offline') }).fetch(request), code('WEB_PROVIDER_ERROR'))
  await assert.rejects(provider(() => new Response(new ReadableStream({ start(c) { c.error(new Error('dropped')) } }), { headers: { 'content-type': 'text/plain' } })).fetch(request), code('WEB_PROVIDER_ERROR'))
  for (const limits of [{ timeoutMs: NaN }, { timeoutMs: 2147483648 }, { maxRedirects: -1 }, { maxRedirects: 0.1 }, { maxResponseBytes: 0 }, { maxBodyChars: Infinity }]) assert.throws(() => new MobileWebFetchProvider(limits))
})

test('real local HTTP server: same-origin hops, Set-Cookie isolation, cap and blocked cross-origin', async () => {
  const hits = []
  const server = createServer((req, res) => {
    hits.push(req.url)
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, undefined)
    if (req.url === '/start') { res.writeHead(302, { location: '/end', 'set-cookie': 'secret=yes' }); res.end(); return }
    if (req.url === '/cross') { res.writeHead(302, { location: 'http://localhost:' + server.address().port + '/forbidden' }); res.end(); return }
    if (req.url === '/large') { res.writeHead(200, { 'content-type': 'text/plain' }); res.write('abcd'); res.end('efgh'); return }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<p>本地</p>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  try {
    const p = new MobileWebFetchProvider()
    assert.equal((await p.fetch({ url: base + '/start' })).body.content, '<p>本地</p>')
    await assert.rejects(p.fetch({ url: base + '/cross' }), code('WEB_REDIRECT_BLOCKED'))
    assert.equal(hits.includes('/forbidden'), false)
    const large = await new MobileWebFetchProvider({ maxResponseBytes: 5 }).fetch({ url: base + '/large' })
    assert.equal(large.body.content, 'abcde'); assert.equal(large.truncated, true)
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
})
