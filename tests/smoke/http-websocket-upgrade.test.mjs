import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const source = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))
const upgrade = Symbol.for('dshm.http.websocketUpgrade')

// Bundle the source with the same host aliases as the runtime, without writing dist files.
const { outputFiles: [bundle] } = await build({
  entryPoints: [source('packages/host/core-http/src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
  alias: Object.fromEntries(['buffer', 'events', 'stream'].map(name => [
    `@dshm/host-${name}`, source(`packages/host/core-${name}/src/index.ts`),
  ])),
})
const { createServer } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'))

const wsRequest = (path) => new Request(`http://127.0.0.1${path}`, { headers: { Upgrade: 'websocket' } })

function fixture(t) {
  let options
  const original = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  Object.defineProperty(globalThis, 'tjs', {
    configurable: true,
    value: { serve(value) { options = value; return { port: 4321, close: async () => {} } } },
  })
  t.after(() => {
    if (original !== undefined) Object.defineProperty(globalThis, 'tjs', original)
    else Reflect.deleteProperty(globalThis, 'tjs')
  })
  const server = createServer((req, res) => res.end(`HTTP ${req.url}`))
  server.listen(0)
  return { server, options }
}

const callbacks = { open() {}, message() {}, close() {} }

test('managed upgrade accepts only a synchronous claim and delegates socket events', async (t) => {
  const { server, options } = fixture(t)
  const request = wsRequest('/accepted?x=1')
  const headers = { 'x-test': 'present' }
  const events = []
  const message = new Uint8Array([1, 2]).buffer
  const pong = new Uint8Array([3]).buffer
  const error = new Error('native error')
  let token
  let accepted
  let tokenClosed
  const closed = new Promise(resolve => { tokenClosed = resolve })
  const fake = { upgrade(req, opts) { accepted = { req, opts }; return true } }
  server.on('upgrade', (req, socket, head) => {
    assert.equal(req.url, '/accepted?x=1')
    assert.equal(socket.remoteAddress, '127.0.0.1')
    assert.equal(head.length, 0)
    socket.once('close', () => { events.push(['token-close']); tokenClosed() })
    token = socket
    assert.equal(socket[upgrade]({
      open: (...args) => events.push(['open', ...args]),
      message: (...args) => events.push(['message', ...args]),
      error: (...args) => events.push(['error', ...args]),
      pong: (...args) => events.push(['pong', ...args]),
      close: (...args) => events.push(['ws-close', ...args]),
    }, headers), true)
    assert.equal(socket[upgrade](callbacks), false)
  })
  await options.fetch(request, { server: fake, remoteAddress: '127.0.0.1' })
  assert.equal(accepted.req, request)
  assert.equal(accepted.opts.data, token)
  assert.equal(accepted.opts.headers, headers)
  const native = { data: token, close() { assert.fail('unexpected native close on peer close') } }
  options.websocket.open(native)
  options.websocket.message(native, 'hello')
  options.websocket.message(native, message)
  options.websocket.error(native, error)
  options.websocket.pong(native, pong)
  options.websocket.close(native, 1000, 'done')
  assert.deepEqual(events, [], 'callbacks must not execute inside the native event')
  await closed
  assert.deepEqual(events, [
    ['open', native], ['message', native, 'hello'], ['message', native, message],
    ['error', native, error], ['pong', native, pong], ['ws-close', native, 1000, 'done'], ['token-close'],
  ])
  assert.equal(token.destroyed, true)
  const ordinary = await options.fetch(new Request('http://127.0.0.1/ordinary'))
  assert.equal(await ordinary.text(), 'HTTP /ordinary')
})

test('refusal, an unresolved claim and native rejection do not grant an upgrade', async (t) => {
  const { server, options } = fixture(t)
  const attempts = []
  const claims = []
  const context = { server: { upgrade(req) { attempts.push(req.url); return false } } }
  server.on('upgrade', (req, socket) => {
    if (req.url === '/end') socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    else if (req.url === '/destroy') socket.destroy()
    else if (req.url === '/late') { queueMicrotask(() => claims.push(socket[upgrade](callbacks))); return }
    claims.push(socket[upgrade](callbacks))
  })
  for (const path of ['/end', '/destroy', '/late', '/native-no']) {
    const response = await options.fetch(wsRequest(path), context)
    assert.equal(response.status, 426)
  }
  assert.deepEqual(claims, [false, false, false, false])
  assert.deepEqual(attempts, ['http://127.0.0.1/native-no'])
})
