import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const api = await bundleFixture(new URL('./fixtures/workspace-files-mobile-entry.mjs', import.meta.url), {}, ['@deepseek-ai/*'])
const scope = { sessionId: 'poll-session', workspaceRoot: '/workspace' }
const caps = { intervalMs: 1, timeoutMs: 100, maxEntries: 20 }
function setup() {
  const children = new Map([['a.txt', 'v1']])
  let present = true
  let count = 0
  const target = path => ({ targetKey: path, displayPath: path })
  const fs = {
    async resolve(path) { return target(path) },
    contains(root, child) { return child.targetKey === root.targetKey || child.targetKey.startsWith(root.targetKey + '/') },
    processPath(item) { return item.targetKey },
    async stat(item) { count++; return item.targetKey === '/workspace' ? present ? { type: 'directory', version: 'parent-stable' } : undefined : { type: 'file', version: children.get(item.targetKey.split('/').pop()) } },
    async listDir() { return [...children].map(([name, version]) => ({ name, version, type: 'file', target: target('/workspace/' + name) })) },
  }
  const service = { async list() { return { entries: [...children].map(([name]) => ({ name, type: 'file' })), truncated: false } }, async stat() { throw Error('unexpected file') } }
  const cancel = new AbortController()
  return { children, fs, service, cancel, remove: () => { present = false }, count: () => count, stream: (options = caps, path = '/workspace') => api.pollWorkspaceChanges(fs, service, scope, path, options, cancel.signal)[Symbol.asyncIterator]() }
}

test('poll feed emits ready then add/edit/rename/delete invalidations even with stable directory version', async () => {
  const fixture = setup()
  const { children, cancel } = fixture
  const stream = fixture.stream()
  assert.deepEqual(await stream.next(), { value: { kind: 'ready' }, done: false })
  for (const mutate of [() => children.set('b.txt', 'v1'), () => children.set('b.txt', 'v2'), () => { children.delete('b.txt'); children.set('c.txt', 'v2') }, () => children.delete('c.txt')]) {
    mutate()
    assert.deepEqual((await stream.next()).value, { kind: 'change', change: { absolutePath: '/workspace', version: 'parent-stable' } })
  }
  fixture.remove()
  assert.deepEqual((await stream.next()).value, { kind: 'change', change: { absolutePath: '/workspace', absent: true } })
  const pending = stream.next()
  cancel.abort()
  assert.equal((await pending).done, true)
})

test('outside directories, inherited authorization failures, entry caps and hung snapshots fail explicitly', async () => {
  const outside = setup()
  outside.fs.stat = async () => ({ type: 'directory', version: 'v1' })
  await assert.rejects(outside.stream(caps, '/outside').next(), { code: 'workspace-file/outside-workspace' })
  const denied = setup()
  const reason = Error('permission denied')
  denied.service.list = async () => { throw reason }
  await assert.rejects(denied.stream().next(), error => error === reason)
  const capped = setup()
  await assert.rejects(capped.stream({ ...caps, maxEntries: 0 }).next(), { code: 'workspace-file/watch-unsupported' })
  const hanging = setup()
  hanging.fs.stat = async () => new Promise(() => {})
  await assert.rejects(hanging.stream({ ...caps, timeoutMs: 5 }).next(), { code: 'workspace-file/watch-unsupported' })
})

test('cancel and iterator return release pending polling timers without additional IO', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fixture = setup()
  const stream = fixture.stream({ ...caps, intervalMs: 1000 })
  assert.equal((await stream.next()).value.kind, 'ready')
  const baseline = fixture.count()
  const pending = stream.next()
  fixture.cancel.abort()
  assert.equal((await pending).done, true)
  t.mock.timers.tick(10000)
  assert.equal(fixture.count(), baseline)
  const returned = setup()
  const iterator = returned.stream()
  await iterator.next()
  await iterator.return()
  const last = returned.count()
  t.mock.timers.tick(10000)
  assert.equal(returned.count(), last)
})
