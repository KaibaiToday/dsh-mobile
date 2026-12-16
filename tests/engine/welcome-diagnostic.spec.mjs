import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const source = readFileSync(new URL('../../apps/android/launcher/welcome-diagnostic.js', import.meta.url), 'utf8')
const origin = 'http://127.0.0.1:3080'
const ns = 'ui-settings-general'
const field = 'welcomeNoticeVersion'
const options = { method: 'POST', body: JSON.stringify({ rpcId: 'probe', payload: { args: { ns, ops: [{ op: 'set', path: [field] }], expectedRevision: 3 } } }) }
const response = result => new Response(JSON.stringify({ type: 'server-response', rpcId: 'probe', result }))
async function probe(path, make, init = options) {
  const pending = Promise.resolve().then(make)
  const g = { fetch: () => pending, URL, document: { baseURI: `${origin}/` }, location: { hostname: '127.0.0.1', origin } }
  runInNewContext(source, g)
  assert.strictEqual(g.fetch(path, init), pending)
  await pending.catch(() => {})
  for (let i = 0; i < 15; i++) {
    const summary = JSON.parse(g.__dshWelcomeSummary())
    if (summary.mutate.state !== 'pending' && summary.describe.state !== 'pending') return summary
    await new Promise(resolve => setImmediate(resolve))
  }
  throw new Error('diagnostic did not settle')
}

test('projects only approved settings failure facts with no raw path', async () => {
  const x = await probe('api/settings/mutate', () => response({ ok: false, error: { code: 'settings/rejected', message: 'rename(/private/secret/cordis.patch.yml.a.tmp): EACCES' } }))
  assert.deepEqual(x.mutate, { state: 'rpc-error', http: 200, code: 'settings/rejected', reason: 'temp/rename/EACCES', expectedRevision: 3 })
  assert.doesNotMatch(JSON.stringify(x), /private|secret/)
})

test('distinguishes transport, HTTP, and invalid JSON; never copies a body or thrown message', async () => {
  const path = 'api/settings/mutate'
  assert.equal((await probe(path, () => { throw new Error('private') })).mutate.state, 'transport-error')
  assert.equal((await probe(path, () => new Response('private', { status: 503 }))).mutate.state, 'http-error')
  const result = await probe(path, () => new Response('private'))
  assert.equal(result.mutate.state, 'invalid-json')
  assert.doesNotMatch(JSON.stringify(result), /private/)
})

test('describes only the welcome namespace; ignores off-origin and unrelated writes', async () => {
  const rows = [{ ns: 'private', value: 'secret' }, { ns, revision: 4, value: { [field]: '2026-09-28.1' } }]
  const x = await probe('api/settings/describe', () => response({ ok: true, value: { namespaces: rows } }))
  assert.deepEqual(x.describe, { state: 'namespace-present', http: 200, revision: 4, version: 'expected' })
  assert.equal((await probe('api/settings/describe', () => response({ ok: true, value: { namespaces: [] } }))).describe.state, 'namespace-absent')
  assert.equal((await probe('https://example.invalid/api/settings/mutate', () => response({ ok: true }))).mutate.state, 'not-observed')
  assert.equal((await probe('api/settings/mutate', () => response({ ok: true }), { method: 'POST', body: '{}' })).mutate.state, 'not-observed')
})
