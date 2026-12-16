// Evidence for the current native capability gap, not acceptance of a bounded transport.
// No sockets are opened: only the HttpClient C seam is replaced.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadToolchain } from '../../scripts/toolchain.mjs'

const txiki = loadToolchain().txiki
const fetchRoot = join(txiki, 'src/js/polyfills/fetch')
let serial = 0
async function nativeFetchFixture(t, Client) {
  const key = '__dshmFetchLimitEvidence' + serial++
  globalThis[key] = Client
  t.after(() => Reflect.deleteProperty(globalThis, key))
  let source = readFileSync(join(fetchRoot, 'fetch.js'), 'utf8')
  const anchor = "import { HttpClient } from '../http-client.js';"
  assert.equal(source.split(anchor).length, 2, 'native fetch seam drift')
  source = source.replace(anchor, `const HttpClient = globalThis[${JSON.stringify(key)}];`)
  source = source.replace(/from '(\.\/[^']+)'/g, (_match, relative) => 'from ' + JSON.stringify(pathToFileURL(resolve(fetchRoot, relative)).href))
  return (await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))).fetch
}

test('native fetch lacks a response budget: bytes can queue before headers are delivered', async t => {
  let produced = 0, aborts = 0, client
  class Client {
    constructor() { client = this }
    setRequestHeader() {}
    open() {
      this.onstatus(200)
      this.onurl('https://offline.invalid/')
      this.onheader('content-type', 'text/plain')
      this.onheadersend()
      // The real fetch defers Response delivery to a timer, but ondata enqueues
      // immediately and has no demand or response-budget check.
      for (let count = 0; count < 100; count++) {
        produced += 65536
        this.ondata(new Uint8Array(65536).buffer)
      }
    }
    abort() { aborts++ }
  }
  const fetch = await nativeFetchFixture(t, Client)
  const response = await fetch('https://offline.invalid/', { maxResponseBytes: 5, redirect: 'manual', credentials: 'omit' })
  assert.equal(produced, 6553600)
  assert.equal(client.maxResponseBytes, undefined, 'request extension currently is not forwarded')
  const reader = response.body.getReader()
  assert.equal((await reader.read()).value.byteLength, 65536)
  await reader.cancel()
  assert.equal(aborts, 1, 'eventual cancellation works but does not undo prior allocations')
})

test('native HttpClient wrapper does not propagate an assigned response budget to its C client', async t => {
  let native
  class NativeClient {
    constructor() { native = this }
    setRequestHeader() {}
    open() {}
  }
  const key = '__dshmFetchLimitWrapper' + serial++
  globalThis[key] = { HttpClient: NativeClient }
  t.after(() => Reflect.deleteProperty(globalThis, key))
  const source = readFileSync(join(txiki, 'src/js/polyfills/http-client.js'), 'utf8')
    .replace("import core from 'tjs:internal/core';", `const core = globalThis[${JSON.stringify(key)}];`)
  const { HttpClient } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
  const wrapper = new HttpClient()
  wrapper.maxResponseBytes = 5
  wrapper.open('GET', 'https://offline.invalid/')
  assert.equal(native.maxResponseBytes, undefined)
})
