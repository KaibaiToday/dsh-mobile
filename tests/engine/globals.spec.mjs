// tests/engine/globals.spec.mjs - engine globals, verified on Node and on QuickJS.
//
// Plain ESM with no Node-only APIs so the same file runs on both:
//   node tests/engine/globals.spec.mjs
//   qjs  tests/engine/globals.spec.mjs
//
// Every assertion is differential against the engine's own behaviour where the
// engine has one (Node), and self-consistent where it does not (bare QuickJS).
import { installEngineGlobals, PROVIDED_GLOBALS, createProcessShim, registerBuiltinModule } from '../../dist-runtime/index.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let failures = 0
let checks = 0

function check(name, fn) {
  checks++
  try {
    const result = fn()
    if (result === false) { failures++; out('FAIL ' + name) }
    else out('ok   ' + name)
  } catch (err) {
    failures++
    out('FAIL ' + name + ' :: ' + (err && err.message ? err.message : String(err)))
  }
}

// Deterministic timer source: the engine's own timers are irrelevant to the
// contract, and bare QuickJS has none, so the test drives them by hand.
const pendingTimers = []
const timers = {
  setTimeout: (fn) => { pendingTimers.push(fn); return pendingTimers.length },
  clearTimeout: () => {},
}

// Deterministic entropy so randomUUID is reproducible inside the test.
let counter = 0
const entropy = { randomBytes: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (counter++ * 37 + 11) & 0xff; return b } }

// force: true makes Node use OUR implementations too, so both engines run the
// same code paths and the comparison is meaningful.
const originalGlobals = new Map([...PROVIDED_GLOBALS, 'Buffer'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
const report = installEngineGlobals({ entropy, timers, force: true })
out('# installed: ' + report.installed.join(',') + ' | kept: ' + report.kept.join(','))

check('text-encoder-roundtrip', () => {
  const text = 'h\u00e9llo \u4e16\u754c \ud83d\ude00'
  const bytes = new TextEncoder().encode(text)
  return new TextDecoder().decode(bytes) === text
})

check('text-decoder-invalid-is-replacement', () => {
  const decoded = new TextDecoder().decode(Uint8Array.from([0xff, 0xfe]))
  return decoded.includes('\ufffd')
})

check('url-absolute', () => {
  const u = new URL('https://example.com:8443/a/b?x=1#h')
  return u.protocol === 'https:' && u.host === 'example.com:8443' && u.hostname === 'example.com'
    && u.port === '8443' && u.pathname === '/a/b' && u.search === '?x=1' && u.hash === '#h'
})

check('url-relative-with-base', () => {
  const u = new URL('../c', 'https://example.com/a/b/d')
  return u.href === 'https://example.com/a/c'
})

check('url-canParse-distinguishes-absolute-and-relative-targets', () => {
  return URL.canParse('file:///app/index.js') && !URL.canParse('./index.js')
    && URL.canParse('./index.js', 'file:///app/package.json')
})

check('url-pathname-mutation-preserves-other-components', () => {
  const url = new URL('file:///app/child/index.js?x=1#fragment')
  url.pathname = '/app/child/../文件 name%20kept?#'
  return url.pathname === '/app/%E6%96%87%E4%BB%B6%20name%20kept%3F%23'
    && url.search === '?x=1' && url.hash === '#fragment'
})

check('urlsearchparams', () => {
  const p = new URLSearchParams('a=1&b=2&a=3')
  return p.get('a') === '1' && p.getAll('a').length === 2 && p.toString() === 'a=1&b=2&a=3'
})

check('abort-controller', () => {
  const c = new AbortController()
  let fired = 0
  c.signal.addEventListener('abort', () => { fired++ })
  c.abort()
  return c.signal.aborted === true && fired === 1 && c.signal.reason && c.signal.reason.name === 'AbortError'
})

check('abort-signal-timeout', () => {
  const signal = AbortSignal.timeout(5)
  if (signal.aborted) return false
  pendingTimers.shift()()           // fire the injected timer
  return signal.aborted === true && signal.reason.name === 'TimeoutError'
})

check('abort-throw-if-aborted', () => {
  const c = new AbortController()
  c.abort()
  try { c.signal.throwIfAborted(); return false } catch (e) { return e.name === 'AbortError' }
})

check('structured-clone-deep', () => {
  const source = { a: [1, { b: 2 }], d: new Date(0), m: new Map([['k', 1]]) }
  const copy = structuredClone(source)
  return copy.a !== source.a && copy.a[1].b === 2 && copy.d.getTime() === 0 && copy.m.get('k') === 1
})

check('crypto-random-uuid-shape', () => {
  const id = crypto.randomUUID()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
})

check('crypto-requires-entropy', () => {
  // Force a reinstall without entropy. Engines that expose crypto as a
  // non-configurable accessor (Node) keep theirs, so accept either behaviour;
  // the contract under test is "no silent Math.random fallback".
  const before = crypto
  installEngineGlobals({ force: true, timers })
  if (crypto === before) return true
  try { crypto.getRandomValues(new Uint8Array(4)); return false }
  catch (e) { return String(e.message).includes('entropy') }
})

// Buffer arrives through the `buffer` option: the runtime layer cannot import the
// host package that implements it, so the caller hands the implementation in.
check('buffer-installed-from-option', () => {
  const sentinel = { isDshmBuffer: true }
  const report = installEngineGlobals({ entropy, timers, force: true, buffer: sentinel })
  return globalThis.Buffer === sentinel && report.installed.includes('Buffer')
})

// Without force, an existing global Buffer wins and the option is reported as kept.
// Runs after buffer-installed-from-option, so a Buffer exists on both engines.
check('buffer-kept-when-present', () => {
  const current = globalThis.Buffer
  const report = installEngineGlobals({ entropy, timers, buffer: { other: true } })
  return globalThis.Buffer === current && report.kept.includes('Buffer')
})

check('provided-list-is-complete', () => PROVIDED_GLOBALS.length === 14)

// process.getBuiltinModule answers from the preload registry, because this engine has no
// synchronous module loader. Both the 'node:'-prefixed and the bare spelling must hit the
// same entry: Node accepts either, and the shipped presets use the prefixed one.
const processShim = createProcessShim({
  platform: 'linux', arch: 'x64', version: 'v22.0.0', cwd: '/', argv: [], env: {}, pid: 1,
})
const publishedNamespace = { marker: 'published-builtin' }

check('getBuiltinModule-reads-registry', () => {
  registerBuiltinModule('node:fs', publishedNamespace)
  return processShim.getBuiltinModule('node:fs') === publishedNamespace
    && processShim.getBuiltinModule('fs') === publishedNamespace
})

// An unpublished module is an explicit error carrying Node's code, not undefined: a config
// expression that calls a missing member should say which module is missing.
check('getBuiltinModule-unknown-throws', () => {
  try {
    processShim.getBuiltinModule('node:not-staged')
    return false
  } catch (err) {
    return err.code === 'ERR_UNKNOWN_BUILTIN_MODULE' && String(err.message).includes('node:not-staged')
  }
})

// txiki dispatches native lifecycle events when the script ends. Restore the
// matching Event constructor after deliberately forcing the polyfill in this spec.
for (const [name, descriptor] of originalGlobals) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor)
  else Reflect.deleteProperty(globalThis, name)
}

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
