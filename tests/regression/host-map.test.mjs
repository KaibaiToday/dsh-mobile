import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hostModuleMap, hostSourceAliases } from '../../build/host-map.mjs'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'

const { modules, packages } = hostModuleMap()
test('builtin spellings and exported subpaths use one manifest-derived source', () => {
  for (const [name, entry] of modules) {
    assert.equal(modules.get(name.startsWith('node:') ? name.slice(5) : 'node:' + name).source, entry.source)
    assert.equal(packages.get(entry.package).source, entry.source)
  }
  for (const [name, file] of [['fs/promises', 'promises.ts'], ['stream/promises', 'promises.ts'], ['stream/web', 'web.ts'], ['path/win32', 'win32.ts']]) {
    assert.ok(modules.get(name).source.endsWith(file), name)
    assert.notEqual(modules.get(name).output, modules.get(name.split('/')[0]).output)
  }
  assert.ok(modules.get('https').source.includes('core-https'))
})
const tls = await bundleFixture(new URL('../../packages/host/core-https/src/index.ts', import.meta.url), hostSourceAliases())
test('HTTPS material reaches native serve as PEM, HTTP is not used silently', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  const calls = []
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { serve(options) { calls.push(options); return { port: 443, async close() {} } } } })
  t.after(() => previous ? Object.defineProperty(globalThis, 'tjs', previous) : Reflect.deleteProperty(globalThis, 'tjs'))
  const cert = new TextEncoder().encode('certificate')
  const server = tls.createServer({ cert, key: 'private-key' })
  server.listen(443)
  assert.deepEqual(calls[0].tls, { cert: 'certificate', key: 'private-key' })
  await new Promise(resolve => server.close(resolve))
  assert.throws(() => tls.createServer(), { code: 'ENOTSUP' })
  assert.throws(() => tls.createServer({ cert: '', key: 'key' }), { code: 'ERR_INVALID_ARG_VALUE' })
  assert.equal(calls.length, 1)
})
