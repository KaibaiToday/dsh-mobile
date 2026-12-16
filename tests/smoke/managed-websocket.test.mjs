import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { WebSocketServer as Base } from 'ws'
import { managedWebSocketServer } from '../../build/stubs/ws-native.mjs'

const upgrade = Symbol.for('dshm.http.websocketUpgrade')

test('managed WS waits for native open, tracks clients and forwards messages and heartbeat', async () => {
  const Server = managedWebSocketServer(Base)
  const server = new Server({ noServer: true })
  let callbacks
  let ws
  const sent = []
  const native = {
    bufferedAmount: 7,
    sendText: (text) => sent.push(text),
    ping: () => sent.push('ping'),
    close: (...args) => sent.push(args),
  }
  const request = {}
  const token = { [upgrade](handlers) { callbacks = handlers; return true }, destroy: assert.fail }
  server.handleUpgrade(request, token, Buffer.alloc(0), (client, req) => { ws = client; assert.equal(req, request) })
  assert.equal(ws, undefined)
  callbacks.open(native)
  assert.ok(server.clients.has(ws))
  assert.equal(ws.bufferedAmount, 7)
  const message = once(ws, 'message')
  callbacks.message(native, 'hello')
  assert.deepEqual(await message, ['hello', false])
  await new Promise((resolve, reject) => ws.send('world', {}, error => error ? reject(error) : resolve()))
  const pong = once(ws, 'pong')
  ws.ping()
  callbacks.pong(native, new ArrayBuffer(0))
  assert.equal((await pong)[0].byteLength, 0)
  const serverClosed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  ws.close(1001, 'bye')
  callbacks.close(native, 1001, 'bye')
  await serverClosed
  assert.deepEqual(sent, ['world', 'ping', [1001, 'bye']])
  assert.equal(server.clients.size, 0)
  assert.equal(ws.readyState, 3)
})

test('a refused native upgrade does not create a client', () => {
  const Server = managedWebSocketServer(Base)
  const server = new Server({ noServer: true })
  let destroyed = false
  const token = { [upgrade]() { return false }, destroy() { destroyed = true } }
  server.handleUpgrade({}, token, Buffer.alloc(0), assert.fail)
  assert.equal(destroyed, true)
  assert.equal(server.clients.size, 0)
  server.close()
})
