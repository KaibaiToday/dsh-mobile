// tests/host/stream.spec.mjs - node:stream under Node and QuickJS.
// Bare QuickJS has no TextDecoder/AbortController: install the runtime globals
// exactly as the mobile entry does before anything else runs.
import { installEngineGlobals } from '../../dist-runtime/index.js'
let __n = 0
installEngineGlobals({ entropy: { randomBytes: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (__n++ * 37 + 11) & 0xff; return b } } })
import { Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished } from '../../dist-host/core-stream.js'
import { pipelineAsync } from '../../dist-host/core-stream.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = async (name, fn) => {
  checks++
  try { if ((await fn()) !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}
const decoder = new TextDecoder()

await check('readable-from-array', async () => {
  const collected = []
  for await (const item of Readable.from([1, 2, 3])) collected.push(item)
  return collected.length === 3 && collected[2] === 3
})

await check('readable-from-async-generator', async () => {
  async function* source() { yield 'a'; yield 'b'; yield 'c' }
  const collected = []
  for await (const item of Readable.from(source())) collected.push(item)
  return collected.join('') === 'abc'
})

await check('pass-through', async () => {
  const stream = new PassThrough()
  const chunks = []
  stream.on('data', (chunk) => chunks.push(decoder.decode(chunk)))
  stream.write('hello ')
  stream.write('world')
  stream.end()
  await new Promise((resolve) => stream.on('end', resolve))
  return chunks.join('') === 'hello world'
})

await check('pipe-into-writable', async () => {
  const written = []
  const sink = new Writable({ write: (chunk) => { written.push(decoder.decode(chunk)) } })
  const source = Readable.from(['x', 'y', 'z'])
  source.pipe(sink)
  await new Promise((resolve) => sink.on('finish', resolve))
  return written.join('') === 'xyz'
})

await check('pipeline-callback', async () => {
  const written = []
  const sink = new Writable({ write: (chunk) => { written.push(decoder.decode(chunk)) } })
  await new Promise((resolve, reject) => {
    pipeline(Readable.from(['p', 'q']), sink, (err) => (err ? reject(err) : resolve()))
  })
  return written.join('') === 'pq'
})

await check('pipeline-promise', async () => {
  const written = []
  const sink = new Writable({ write: (chunk) => { written.push(decoder.decode(chunk)) } })
  await pipelineAsync(Readable.from(['m', 'n']), sink)
  return written.join('') === 'mn'
})

await check('transform-maps', async () => {
  const upper = new Transform({
    transform: (chunk, push) => { push(decoder.decode(chunk).toUpperCase()) },
  })
  const chunks = []
  upper.on('data', (chunk) => chunks.push(decoder.decode(chunk)))
  upper.write('abc')
  upper.end()
  await new Promise((resolve) => upper.on('end', resolve))
  return chunks.join('') === 'ABC'
})

await check('backpressure-signal', async () => {
  const stream = new Readable({ highWaterMark: 2 })
  const first = stream.push('a')
  const second = stream.push('b')
  // Reaching highWaterMark makes push report false so producers pause.
  return first === true && second === false
})

await check('readable-buffers-and-reads', async () => {
  const stream = new Readable({ objectMode: true })
  stream.push({ id: 1 })
  stream.push({ id: 2 })
  const first = stream.read()
  const second = stream.read()
  const third = stream.read()
  return first.id === 1 && second.id === 2 && third === null
})

await check('destroy-emits-close', async () => {
  const stream = new Readable()
  let closed = false
  stream.on('close', () => { closed = true })
  stream.destroy()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  return closed === true
})

await check('writable-backpressure-flag', async () => {
  const sink = new Writable({ highWaterMark: 1, write: () => new Promise((r) => queueMicrotask(r)) })
  const accepted = sink.write('x')
  return accepted === false
})

await check('finished-resolves-on-end', async () => {
  const stream = new Readable()
  const done = new Promise((resolve) => finished(stream, () => resolve(true)))
  stream.push(null)
  stream.resume()
  return await done
})

await check('duplex-has-both-faces', async () => {
  const duplex = new Duplex({ write: () => {} })
  return typeof duplex.write === 'function' && typeof duplex.pipe === 'function' && duplex instanceof Readable
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
