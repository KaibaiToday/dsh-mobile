// tests/engine/android-smoke.js - runs inside the Android emulator under tjs.
//
// This is the first evidence that the runtime works on the target OS: it exercises
// what the QuickJS host depends on (libuv event loop, timers, fs, crypto,
// TextEncoder, structuredClone) and prints a machine-readable verdict.

let checks = 0
let failures = 0

function check(name, fn) {
  checks++
  try {
    const value = fn()
    if (value === false) { failures++; console.log('FAIL ' + name) }
    else console.log('ok   ' + name)
  } catch (err) {
    failures++
    console.log('FAIL ' + name + ' :: ' + (err && err.message ? err.message : String(err)))
  }
}

console.log('# tjs ' + tjs.version)
console.log('# arch ' + (tjs.env.HOSTTYPE || tjs.env.HOST_ARCH || 'unknown'))

// tjs exposes the engine version through its own object, not a bare `version()`.
check('engine-version-reachable', () => {
  const v = tjs.version
  return typeof v === 'string' && /^\d+\.\d+/.test(v)
})
check('engine-versions-object', () => {
  const versions = tjs.engine && tjs.engine.versions
  return typeof versions === 'object' && typeof versions.quickjs === 'string'
})
check('console', () => typeof console === 'object')

check('text-encoder-roundtrip', () => {
  const bytes = new TextEncoder().encode('h\u00e9llo \u4e16\u754c')
  return new TextDecoder().decode(bytes) === 'h\u00e9llo \u4e16\u754c'
})

check('structured-clone', () => {
  const copy = structuredClone({ a: [1, { b: 2 }] })
  return copy.a[1].b === 2
})

check('crypto-random-uuid', () => /^[0-9a-f]{8}-[0-9a-f]{4}-4/.test(crypto.randomUUID()))

check('json-large', () => {
  const events = []
  for (let i = 0; i < 5000; i++) events.push({ i, role: 'user', text: 'payload ' + i })
  const round = JSON.parse(JSON.stringify(events))
  return round.length === 5000 && round[4999].text === 'payload 4999'
})

// The event loop is the reason txiki.js is the base: if a timer fires across an
// await, libuv is working on this OS.
const timerValue = await new Promise((resolve) => setTimeout(() => resolve('fired'), 10))
checks++
if (timerValue !== 'fired') { failures++; console.log('FAIL libuv-timer-await') } else console.log('ok   libuv-timer-await')

// Real file I/O through the platform layer.
const path = '/data/local/tmp/dshm/' + crypto.randomUUID() + '.txt'
await tjs.writeFile(path, 'roundtrip \u4e16\u754c')
const bytes = await tjs.readFile(path)
const text = new TextDecoder().decode(bytes)
await tjs.remove(path)
checks++
if (text !== 'roundtrip \u4e16\u754c') { failures++; console.log('FAIL fs-roundtrip :: got ' + JSON.stringify(text)) } else console.log('ok   fs-roundtrip')

console.log('')
console.log('checks: ' + checks + ', failures: ' + failures)
console.log(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
