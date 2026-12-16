// Run with the patched Android txiki engine. A raw client asserts wire opcodes and payloads.
const completed = Promise.withResolvers()
const received = []
const server = tjs.serve({
  port: 0,
  listenIp: '127.0.0.1',
  fetch(request, { server }) {
    if (!server.upgrade(request)) return new Response('upgrade failed', { status: 400 })
  },
  websocket: {
    message() {},
    open(ws) {
      try {
        let rejected = false
        try { ws.ping('x'.repeat(126)) } catch (error) { rejected = error instanceof RangeError }
        if (!rejected) throw new Error('oversized control frame was not rejected')
        ws.ping()
        ws.ping(new Uint8Array([5, 7, 9, 11]).subarray(1, 3))
        ws.ping('✓')
      } catch (error) {
        completed.reject(error)
      }
    },
    pong(ws, data) {
      if (!(data instanceof ArrayBuffer)) {
        completed.reject(new Error('PONG payload is not an ArrayBuffer'))
        return
      }
      received.push([...new Uint8Array(data)])
      if (received.length === 2) completed.resolve()
    },
  },
})
const client = new TCPSocket('127.0.0.1', server.port)
const { readable, writable } = await client.opened
const reader = readable.getReader()
const writer = writable.getWriter()
const timeout = setTimeout(() => completed.reject(new Error('timed out waiting for PONG')), 6000)
let buffer = []
async function more() {
  const part = await reader.read()
  if (part.done) throw new Error('unexpected EOF')
  buffer.push(...part.value)
}
async function exchange() {
  const authority = `127.0.0.1:${server.port}`
  await writer.write(new TextEncoder().encode(`GET / HTTP/1.1\r\nHost: ${authority}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`))
  let end
  while ((end = buffer.findIndex((n, i) => n === 13 && buffer[i + 1] === 10 && buffer[i + 2] === 13 && buffer[i + 3] === 10)) < 0) await more()
  const headers = new TextDecoder().decode(new Uint8Array(buffer.splice(0, end + 4)))
  if (!headers.startsWith('HTTP/1.1 101 ')) throw new Error('unexpected handshake: ' + headers)
  for (let i = 0; i < 3; i++) {
    while (buffer.length < 2) await more()
    const [opcode, length] = buffer.splice(0, 2)
    if (opcode !== 0x89 || length > 125) throw new Error('unexpected ping frame header')
    while (buffer.length < length) await more()
    const data = buffer.splice(0, length)
    const expected = [[], [7, 9], [226, 156, 147]][i]
    if (JSON.stringify(data) !== JSON.stringify(expected)) throw new Error('wrong PING payload')
    const mask = [5, 7, 9, 11]
    await writer.write(new Uint8Array([0x8a, 0x80 | length, ...mask, ...data.map((byte, j) => byte ^ mask[j % 4])]))
  }
  await completed.promise
}
try {
  await Promise.race([exchange(), completed.promise.then(() => undefined)])
  if (JSON.stringify(received) !== '[[7,9],[226,156,147]]') {
    throw new Error('PONG payload and ordering mismatch: ' + JSON.stringify(received))
  }
  console.log('native WebSocket ping/pong: empty, sliced binary, UTF-8, ordering, and size limit OK')
} finally {
  clearTimeout(timeout)
  client.close()
  await server.close()
}
