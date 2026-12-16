// Temporary Android APK probe. Keep only fixed diagnostic labels and numeric facts.
(() => {
  const g = globalThis
  if (g.__dshWelcomeSummary || g.location.hostname !== '127.0.0.1') return
  const fetch = g.fetch
  const ns = 'ui-settings-general'
  const field = 'welcomeNoticeVersion'
  const expected = '2026-09-28.1'
  let mutate = null
  let describe = null
  const codes = new Set(['settings/rejected', 'settings/conflict', 'gateway/internal', 'gateway/cancelled', 'gateway/bad-request', 'gateway/not-found', 'remote-access/denied'])
  const revision = n => Number.isSafeInteger(n) ? n : null
  function project(row) {
    const value = row?.value?.[field]
    return { revision: revision(row?.revision), version: value === expected ? 'expected' : value == null ? 'missing' : 'other' }
  }
  function reason(message) {
    if (typeof message !== 'string') return 'unknown'
    if (/overridden by a home patch or command-line overlay/.test(message)) return 'patch-overridden'
    if (/not volatile|has no volatile fields/.test(message)) return 'not-volatile'
    if (/Configuration entry changed during reload/.test(message)) return 'entry-changed-during-reload'
    if (/entry is no longer available|plugin is no longer active|No configurable plugin entry|no longer configurable/.test(message)) return 'entry-unavailable'
    if (/disposed after the mutate/.test(message)) return 'namespace-disposed-after-mutate'
    if (/requires the root Include entry/.test(message)) return 'missing-root-include'
    if (/timed out waiting for the writer lock/.test(message)) return 'lock-timeout'
    const errno = /\b(EACCES|EPERM|EROFS|ENOSPC|ENOENT|EISDIR|ENOTDIR|EINVAL|EXDEV|ENOTSUP|EBUSY|EEXIST|EMFILE|ENFILE|EIO)\b/.exec(message)
    if (errno) {
      const stage = /package\.json\.lock/.test(message) ? 'lock' : /\.tmp\b/.test(message) ? 'temp' : 'fs'
      const op = /\b(rename|mkdir|open|writeFile|unlink|readFile|stat)\(/.exec(message)
      return [stage, op?.[1], errno[1]].filter(Boolean).join('/')
    }
    if (/Profile patch must be a YAML sequence|YAML(Parse|Syntax|Exception)|YAML|bad indentation|mapping values/.test(message)) return 'patch-yaml'
    if (/entropy source|ERR_CRYPTO_NO_ENTROPY/.test(message)) return 'entropy'
    if (/failed to activate|activation failed|failed to start|could not activate|inactive entr/i.test(message)) return 'activation'
    if (/changed since it was read/.test(message)) return 'revision-changed'
    return 'unclassified (raw message omitted)'
  }
  function classify(input, init) {
    const method = init?.method ?? input?.method
    if (method?.toUpperCase() !== 'POST') return null
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, document.baseURI)
    if (url.origin !== g.location.origin) return null
    if (url.pathname === '/api/settings/describe') return { kind: 'describe' }
    if (url.pathname !== '/api/settings/mutate' || typeof init?.body !== 'string' || init.body.length > 8192) return null
    const request = JSON.parse(init.body)
    const args = request?.payload?.args
    const namespace = Array.isArray(args) ? args[0] : args?.ns
    const ops = Array.isArray(args) ? args[1] : args?.ops
    if (namespace !== ns || !Array.isArray(ops) || !ops.some(op => op?.op === 'set' && op.path?.length === 1 && op.path[0] === field)) return null
    return { kind: 'mutate', rpcId: request.rpcId, expectedRevision: revision(Array.isArray(args) ? args[2] : args.expectedRevision) }
  }
  function observe(r, meta, snapshot) {
    snapshot.http = r.status
    if (!r.ok) { snapshot.state = 'http-error'; return }
    r.clone().json().then(envelope => {
      const result = envelope?.result
      if (envelope?.type !== 'server-response' || typeof envelope.rpcId !== 'string' || (meta.kind === 'mutate' && envelope.rpcId !== meta.rpcId) || typeof result?.ok !== 'boolean') {
        snapshot.state = 'invalid-envelope'
      } else if (!result.ok) {
        snapshot.state = 'rpc-error'
        snapshot.code = codes.has(result.error?.code) ? result.error.code : 'other'
        snapshot.reason = reason(result.error?.message)
        if (snapshot.code === 'settings/conflict') snapshot.actualRevision = revision(result.error?.details?.actual)
      } else if (meta.kind === 'describe') {
        const rows = result.value?.namespaces
        if (!Array.isArray(rows)) { snapshot.state = 'invalid-describe'; return }
        const row = rows.find(r => r?.ns === ns)
        snapshot.state = row ? 'namespace-present' : 'namespace-absent'
        if (row) Object.assign(snapshot, project(row))
      } else {
        snapshot.state = result.value?.ns === ns ? 'ok' : 'unexpected-namespace'
        if (snapshot.state === 'ok') Object.assign(snapshot, project(result.value))
      }
    }).catch(() => { snapshot.state = 'invalid-json' })
  }
  g.fetch = function (input, init) {
    let meta
    try { meta = classify(input, init) } catch { /* Diagnostics never block the actual fetch. */ }
    const original = fetch.apply(this, arguments)
    if (!meta) return original
    const snapshot = { state: 'pending' }
    if (meta.kind === 'mutate') {
      snapshot.expectedRevision = meta.expectedRevision
      mutate = snapshot
    } else describe = snapshot
    // Observe a clone; return the original response promise and never delay or retry the write.
    void original.then(r => observe(r, meta, snapshot), e => {
      snapshot.state = e?.name === 'AbortError' ? 'aborted' : 'transport-error'
    }).catch(() => { snapshot.state = 'observer-error' })
    return original
  }
  g.__dshWelcomeSummary = () => JSON.stringify({ diagnostic: 'dsh-mobile-welcome-ack-v1', mutate: mutate ?? { state: 'not-observed' }, describe: describe ?? { state: 'not-observed' } }, null, 2)
})()
