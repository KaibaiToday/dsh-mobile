// Run only against a disposable Android fixture; the launch URL from that fixture
// enters via stdin and the cookie/token are never echoed. The forwarded port can
// differ from the Android listener; Host and Origin must represent that listener.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import http from 'node:http'

const require = createRequire(new URL('../../package.json', import.meta.url))
const WebSocket = require('ws')
const timeout = 12_000

const forwardedPort = Number(process.argv[2])
const listenerPort = Number(process.argv[3])
const validPort = value => Number.isInteger(value) && value > 0 && value <= 65535 && value !== 3080
assert(validPort(forwardedPort) && validPort(listenerPort),
  'usage: <isolated fixture launch URL on stdin> | node tests/smoke/android-web-protocol.mjs FORWARDED_PORT FIXTURE_PORT (never 3080)')
const authority = `127.0.0.1:${listenerPort}`
const origin = `http://${authority}`
const connect = { hostname: '127.0.0.1', port: forwardedPort }

function request(path, { cookie, data } = {}) {
  return new Promise((resolve, reject) => {
    const body = data === undefined ? undefined : JSON.stringify(data)
    const headers = { host: authority, origin, ...(cookie === undefined ? {} : { cookie }) }
    if (body !== undefined) Object.assign(headers, {
      'content-type': 'application/json', 'content-length': Buffer.byteLength(body),
    })
    const req = http.request({ ...connect, path, headers, method: body === undefined ? 'GET' : 'POST',
      signal: AbortSignal.timeout(timeout) }, res => {
      const chunks = []
      let bytes = 0
      res.on('data', chunk => {
        bytes += chunk.length
        if (bytes > 4 * 1024 * 1024) res.destroy(new Error('response larger than 4 MiB'))
        else chunks.push(chunk)
      })
      res.once('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      res.once('error', reject)
    })
    req.once('error', reject)
    req.end(body)
  })
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

async function rejectUnauthenticatedUpgrade() {
  const socket = new WebSocket(`ws://127.0.0.1:${forwardedPort}/api/remote.mux`, {
    headers: { host: authority }, origin, handshakeTimeout: timeout,
    perMessageDeflate: false,
  })
  socket.on('error', () => {})
  try {
    const result = await new Promise((resolve) => {
      socket.once('open', () => resolve(101))
      socket.once('unexpected-response', (request, response) => {
        response.resume()
        request.destroy()
        resolve(response.statusCode)
      })
      socket.once('error', error => resolve(error.code === 'ECONNRESET' ? 'EOF' : 'error'))
    })
    assert([401, 403, 'EOF'].includes(result), `unauthenticated mux did not reject as expected (${result})`)
    console.log(`unauthenticated mux: rejected (${result})`)
  } finally {
    socket.terminate()
  }
}

async function generation(cookie, label) {
  const socket = new WebSocket(`ws://127.0.0.1:${forwardedPort}/api/remote.mux`, {
    headers: { host: authority, cookie }, origin, handshakeTimeout: timeout,
    perMessageDeflate: false, maxPayload: 4 * 1024 * 1024,
  })
  let status
  socket.once('upgrade', res => { status = res.statusCode })
  socket.on('error', () => {}) // 'close' may follow a failed assertion/terminate.
  const close = once(socket, 'close').catch(() => {})
  const streamItem = (streamId, endpoint) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error(`${endpoint}: timed out waiting for first item`)), timeout)
    function done(error, value) {
      clearTimeout(timer)
      socket.off('message', receive).off('close', closed).off('error', done)
      if (error) reject(error)
      else resolve(value)
    }
    function receive(bytes, binary) {
      try {
        assert(!binary, `${endpoint}: unexpected binary message`)
        const frame = JSON.parse(bytes.toString())
        if (frame.streamId !== streamId) return
        if (frame.type !== 'item') throw new Error(`${endpoint}: did not receive an item (host code: ${frame.error?.code ?? frame.type})`)
        done(undefined, frame.value)
      } catch (error) { done(error) }
    }
    const closed = () => done(new Error(`${endpoint}: socket closed`))
    socket.on('message', receive).once('close', closed).once('error', done)
    socket.send(JSON.stringify({ type: 'open', streamId, endpoint, payload: { args: {} } }), error => {
      if (error) done(error)
    })
  })
  try {
    await once(socket, 'open')
    assert.equal(status, 101, `${label}: expected 101`)
    const ready = await streamItem('1', '$events')
    assert(ready?.type === 'ready' && typeof ready.clientId === 'string' && ready.clientId.length > 0
      && typeof ready.host?.home === 'string', `${label}: bad ready item`)
    const baseline = await streamItem('2', 'session/control')
    assert(baseline?.type === 'baseline' && record(baseline.value?.projections), `${label}: bad session baseline`)
    const sent = randomUUID()
    const pong = once(socket, 'pong', { signal: AbortSignal.timeout(timeout) })
    socket.ping(sent)
    const [payload] = await pong
    assert.equal(payload.toString(), sent, `${label}: unexpected pong payload`)
    // ws automatically replies to control Ping; keep this connection alive beyond
    // the server's missed-heartbeat threshold to verify the server sees those Pongs.
    for (let i = 0; i < 4; i++) {
      const [heartbeat] = await once(socket, 'ping', { signal: AbortSignal.timeout(timeout) })
      assert(heartbeat.length > 0, `${label}: heartbeat must have a nonempty payload`)
    }
    console.log(`${label}: 101 + events ready + session/control baseline (${Object.keys(baseline.value.projections).length} sessions) + bidirectional heartbeat`)
    return ready.clientId
  } finally {
    socket.terminate()
    await close
  }
}

let stage = 'fixture input'
try {
  let input = ''
  for await (const chunk of process.stdin) {
    input += chunk
    assert(input.length <= 8192, 'excess input; expected one launch URL')
  }
  let launch
  try { launch = new URL(input.trim()) } catch { throw new Error('expected one fixture launch URL') }
  assert(launch.origin === origin && launch.pathname === '/' && !launch.username && !launch.password
    && launch.searchParams.getAll('token').length === 1 && launch.searchParams.get('token'), 'fixture URL must match its loopback authority and contain one launch token')
  stage = 'browser auth'
  const auth = await request('/' + launch.search)
  if (auth.status !== 303) {
    const diagnostic = auth.body.toString().replaceAll(launch.searchParams.get('token'), '[redacted]')
      .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/g, '$1?[redacted]').slice(0, 1800)
    console.error('browser authentication response: ' + diagnostic)
  }
  assert.equal(auth.status, 303, 'expected browser redirect')
  const cookie = auth.headers['set-cookie']?.[0]?.split(';', 1)[0]
  assert(cookie, 'browser redirect did not mint a cookie')
  console.log('browser authentication: 303 + cookie')

  stage = 'welcome acknowledgement RPC'
  async function settings(method, args) {
    const rpcId = randomUUID()
    const endpoint = 'settings/' + method
    const reply = await request('/api/' + endpoint, { cookie, data: {
      type: 'client-request', rpcId, method: endpoint, payload: { args },
    } })
    assert.equal(reply.status, 200, `${endpoint}: expected 200`)
    const envelope = JSON.parse(reply.body.toString())
    assert(envelope.type === 'server-response' && envelope.rpcId === rpcId, `${endpoint}: bad envelope`)
    if (!envelope.result?.ok) throw new Error(`${endpoint}: ${envelope.result?.error?.code} ${envelope.result?.error?.message ?? ''}`)
    return envelope.result.value
  }
  const ns = 'ui-settings-general'
  const field = 'welcomeNoticeVersion'
  const version = '2026-09-28.1'
  const readWelcome = async () => (await settings('describe', {})).namespaces.find(row => row.ns === ns)
  const before = await readWelcome()
  assert(before && before.value?.[field] !== version, 'fixture must start unacknowledged')
  const after = await settings('mutate', { ns, ops: [{ op: 'set', path: [field], value: version }], expectedRevision: before.revision })
  assert.equal(after.value?.[field], version)
  assert.equal((await readWelcome())?.value?.[field], version)
  console.log('welcome acknowledgement: mutate accepted; describe reads back version')

  stage = 'modelCatalog unary RPC'
  const rpcId = randomUUID(), method = 'session/modelCatalog'
  const catalog = await request('/api/' + method, { cookie, data: {
    type: 'client-request', rpcId, method, payload: { args: {} },
  } })
  assert.equal(catalog.status, 200, 'modelCatalog: expected 200')
  const response = JSON.parse(catalog.body.toString())
  assert(response.type === 'server-response' && response.rpcId === rpcId, 'modelCatalog: bad RPC envelope')
  assert(response.result?.ok === true, `modelCatalog: RPC failure (${response.result?.error?.code ?? 'no code'})`)
  const value = response.result.value
  assert(Array.isArray(value?.groups) && Array.isArray(value?.failures), 'modelCatalog: bad catalog shape')
  console.log(`modelCatalog: 200 + validated result (${value.groups.length} groups, ${value.failures.length} provider failures)`)

  stage = 'workspace initialization and session binding'
  async function rpc(endpoint, args) {
    const rpcId = randomUUID()
    const reply = await request('/api/' + endpoint, { cookie, data: {
      type: 'client-request', rpcId, method: endpoint, payload: { args },
    } })
    assert.equal(reply.status, 200, `${endpoint}: expected 200`)
    const envelope = JSON.parse(reply.body.toString())
    assert.equal(envelope.type, 'server-response')
    assert.equal(envelope.rpcId, rpcId)
    assert(envelope.result?.ok, `${endpoint}: ${envelope.result?.error?.code}: ${envelope.result?.error?.message}`)
    return envelope.result.value
  }
  const prepared = await rpc('workspace/initializeDefault', {})
  assert(prepared?.workspace?.path?.endsWith('/home/Documents/deepseek-harness/default-workspace'), 'default workspace is not inside the injected application home')
  const reused = await rpc('workspace/create', { request: { path: prepared.workspace.path } })
  assert.equal(reused.created, false)
  assert.equal(reused.workspace.workspaceId, prepared.workspace.workspaceId)
  const privateHome = prepared.workspace.path.slice(0, -'/Documents/deepseek-harness/default-workspace'.length)
  const manual = await rpc('workspace/create', { request: { path: privateHome + '/storages' } })
  assert.equal(manual.created, true)
  const session = await rpc('session/create', { request: { workspaceId: manual.workspace.workspaceId } })
  assert.equal(typeof session.sessionId, 'string')
  const listing = await rpc('workspaceFiles/list', { workspaceFileScopeId: session.sessionId, path: '.' })
  assert(Array.isArray(listing.entries), 'session workspace directory listing failed')
  const document = await rpc('workspaceFiles/read', { workspaceFileScopeId: session.sessionId, path: 'workspace.json', range: { offset: 1, limit: 5000 } })
  assert.equal(typeof document.text, 'string')
  assert(document.text.includes(manual.workspace.workspaceId), 'session-relative read did not reach persisted workspace data')
  console.log('workspace: default initialized + manual create + session bound + directory listing + relative file read')
  stage = 'authenticated raw file upload'
  for (const size of [0, 196613]) {
    const bytes = Buffer.alloc(size)
    for (let index = 0; index < size; index++) bytes[index] = (index * 37 + 11) & 255
    const name = '上传-' + size + '.bin'
    const path = '/api/session/uploadFileBinary?sessionId=' + encodeURIComponent(session.sessionId) + '&name=' + encodeURIComponent(name)
    const uploaded = await new Promise((resolveUpload, reject) => {
      const req = http.request({ ...connect, path, method: 'POST', signal: AbortSignal.timeout(timeout), headers: {
        host: authority, origin, cookie, 'content-type': 'application/octet-stream', 'content-length': bytes.length,
      } }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.once('error', reject)
        res.once('end', () => {
          try { assert.equal(res.statusCode, 200, 'raw upload HTTP ' + res.statusCode + ': ' + Buffer.concat(chunks).toString().slice(0, 1500)); resolveUpload(JSON.parse(Buffer.concat(chunks).toString())) }
          catch (error) { reject(error) }
        })
      })
      req.once('error', reject)
      for (let index = 0; index < bytes.length; index += 32768) req.write(bytes.subarray(index, index + 32768))
      req.end()
    })
    assert(uploaded.ok, 'raw upload failed: ' + uploaded.error?.code + ' ' + uploaded.error?.message)
    assert.equal(typeof uploaded.value.receiptId, 'string')
    assert.equal(uploaded.value.file.bytes, size)
    assert.equal(uploaded.value.file.name, name)
    assert.equal(uploaded.value.file.attachmentId, 'sha256:' + createHash('sha256').update(bytes).digest('hex'))
  }
  console.log('file upload: zero-byte and multi-chunk binary stored with exact SHA-256 and staged receipt')
  if (process.env.DSHM_EXTERNAL_TEST_PATH) {
    stage = 'shared storage workspace'
    const external = await rpc('workspace/create', { request: { path: process.env.DSHM_EXTERNAL_TEST_PATH } })
    const externalSession = await rpc('session/create', { request: { workspaceId: external.workspace.workspaceId } })
    const externalFile = await rpc('workspaceFiles/read', { workspaceFileScopeId: externalSession.sessionId, path: 'external-check.txt', range: {} })
    assert.equal(externalFile.text, 'DSH_EXTERNAL_UPDATED')
    console.log('shared storage: workspace registered + session bound + relative file read')
  }
  const verifyDeepSeek = process.env.DSHM_VERIFY_DEEPSEEK === '1'
  if (verifyDeepSeek) {
    stage = 'DeepSeek model selection'
    console.log('discovered models: ' + JSON.stringify(value.groups.map(group => ({ id: group.id, models: group.models.map(model => model.id) }))))
    const route = value.groups.find(group => /deepseek/i.test(group.id))
    assert(route?.models.length, 'DeepSeek route missing from catalog')
    const model = route.models.find(model => /chat|v4.*flash/i.test(model.id)) ?? route.models[0]
    const selected = await rpc('session/selectModel', { request: { sessionId: session.sessionId, provider: route.id, model: model.id } })
    console.log('selected model: ' + JSON.stringify(selected.selected))
  }
  stage = 'first session prompt persistence'
  const accepted = await rpc('session/prompt', { request: { requestId: randomUUID(), sessionId: session.sessionId, mode: 'queue', content: [{ type: 'text', text: verifyDeepSeek ? 'Reply with exactly: DSH_ANDROID_DEEPSEEK_OK. Do not call any tools.' : 'isolated persistence regression' }] } })
  assert.equal(accepted.accepted, true)
  console.log('session prompt: accepted after first durable write')
  if (verifyDeepSeek) {
    stage = 'DeepSeek reply'
    const deadline = Date.now() + 150_000
    let received = false
    while (Date.now() < deadline) {
      const settled = await rpc('session/wait', { request: { sessionId: session.sessionId, timeoutMs: 5000, maxMessages: 5 } })
      const text = JSON.stringify(settled.output.records)
      if (text.includes('DSH_ANDROID_DEEPSEEK_OK')) {
        console.log('DeepSeek assistant reply: DSH_ANDROID_DEEPSEEK_OK')
        received = true
        break
      }
      if (settled.reason === 'idle') {
        const page = await rpc('session/page', { request: { address: { kind: 'session', sessionId: session.sessionId }, maxMessages: 20 } })
        const diagnostics = page.records.map(record => ({ type: record.event.type, data: record.event.type === 'turn/end' || /error|failure/.test(record.event.type) ? record.event.data : undefined }))
        throw new Error('session became idle without expected assistant response: ' + JSON.stringify(diagnostics).slice(0, 6000))
      }
    }
    assert(received, 'DeepSeek reply deadline exceeded')
  }

  stage = 'unauthenticated WebSocket rejection'
  await rejectUnauthenticatedUpgrade()
  stage = 'WebSocket connection'
  const first = await generation(cookie, 'initial connection')
  stage = 'WebSocket reconnection'
  assert(first !== await generation(cookie, 'fresh connection'), 'new socket did not get a fresh client generation')
} catch (error) {
  // Never dump error objects/request headers, which may hold fixture authentication.
  console.error(`${stage}: ${error instanceof Error ? error.message : 'unknown failure'}`)
  process.exitCode = 1
}
