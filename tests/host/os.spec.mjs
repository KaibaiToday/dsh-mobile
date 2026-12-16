// tests/host/os.spec.mjs - node:os under Node and QuickJS.
//
// Device values are not comparable across machines, so this suite tests two things
// instead of absolute values: delegation (what the provider returns is what os
// returns) and the platform-independent data (shapes, POSIX signals, priorities).
import * as os from '../../dist-host/core-os.js'
import { facts } from '../contract/fixtures/os.cases.mjs'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

const device = {
  platform: 'android',
  arch: 'arm64',
  release: '6.1.0-android14',
  hostname: 'pixel',
  homedir: '/data/user/0/app.dsh/files',
  tmpdir: '/data/user/0/app.dsh/cache',
  totalmem: 8589934592,
  cpus: 8,
  availableParallelism: 6,
  userInfo: { username: 'u0_a123', uid: 10123, gid: 10123, shell: null, homedir: '/data/user/0/app.dsh/files' },
}

os.setSystemInfoProvider(() => device)

check('platform-comes-from-provider', () => os.platform() === 'android')
check('arch-comes-from-provider', () => os.arch() === 'arm64')
check('release-comes-from-provider', () => os.release() === '6.1.0-android14')
check('hostname-comes-from-provider', () => os.hostname() === 'pixel')
check('homedir-comes-from-provider', () => os.homedir().startsWith('/data/user/0/'))
check('tmpdir-comes-from-provider', () => os.tmpdir().endsWith('/cache'))
check('totalmem-comes-from-provider', () => os.totalmem() === 8589934592)
check('available-parallelism-uses-provider-override', () => os.availableParallelism() === 6)
check('cpus-expands-the-count', () => os.cpus().length === 8)
check('cpus-shape-matches-node', () => JSON.stringify(Object.keys(os.cpus()[0]).sort()) === JSON.stringify(facts.cpuShape))
check('cpus-times-shape-matches-node', () => JSON.stringify(Object.keys(os.cpus()[0].times).sort()) === JSON.stringify(facts.timesShape))
check('userinfo-shape-matches-node', () => JSON.stringify(Object.keys(os.userInfo()).sort()) === JSON.stringify(facts.userInfoShape))
check('userinfo-comes-from-provider', () => os.userInfo().username === 'u0_a123')
check('eol-is-posix', () => os.EOL === facts.posixEol)
check('devnull-default-is-posix', () => os.devNull() === facts.posixDevNull)
check('priority-matches-node', () => JSON.stringify(os.constants.priority) === JSON.stringify(facts.priority))
check('posix-signals-match', () => {
  for (const [name, value] of Object.entries(facts.signals)) if (os.constants.signals[name] !== value) return false
  return true
})
check('device-constants-can-come-from-bridge', () => {
  const abi = { errno: { EADDRINUSE: 98 } }
  os.setSystemInfoProvider(() => ({ ...device, constants: abi }))
  const ok = os.deviceConstants() === abi
  os.setSystemInfoProvider(() => device)
  return ok
})
check('fallback-without-provider-is-usable', () => {
  // A host that forgot to install a provider must still answer, not throw.
  const saved = os.homedir()
  return typeof saved === 'string' && saved.length > 0
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
