// Real TLS listener evidence using checked-in txiki test certificates only.
// --prepare-only builds and validates fixtures without touching adb or a device.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID, X509Certificate, createPrivateKey } from 'node:crypto'
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { request as httpsRequest } from 'node:https'
import { request as httpRequest } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { loadToolchain } from '../../scripts/toolchain.mjs'
import { hostSourceAliases } from '../../build/host-map.mjs'
const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = loadToolchain()
const prepareOnly = process.argv.includes('--prepare-only')
const serial = process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'emulator-5554'
assert(/^emulator-\d+$/.test(serial))
const fixtures = join(tools.txiki, 'tests/fixtures')
const ca = readFileSync(join(fixtures, 'ca.pem'), 'utf8')
const cert = readFileSync(join(fixtures, 'server-cert.pem'), 'utf8')
const key = readFileSync(join(fixtures, 'server-key.pem'), 'utf8')
const x509 = new X509Certificate(cert)
assert(x509.checkPrivateKey(createPrivateKey(key)))
assert(x509.verify(new X509Certificate(ca).publicKey))
assert.equal(x509.checkIP('127.0.0.1'), '127.0.0.1')
assert(Date.now() > Date.parse(x509.validFrom) && Date.now() < Date.parse(x509.validTo), 'test fixture certificate is not currently valid')
mkdirSync(join(root, '.probe-tmp'), { recursive: true })
const temporary = mkdtempSync(join(root, '.probe-tmp/native-https-'))
const remote = '/data/local/tmp/dshm-https-' + randomUUID()
const adbPath = join(tools.root, 'android-sdk/platform-tools/adb.exe')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 })
let processHandle, forward, pid, createdRemote = false, lines
const tail = []
try {
  const bundle = join(temporary, 'server.mjs')
  // Execute esbuild directly: child-process pipes are not needed for compilation.
  const executable = createRequire(import.meta.url).resolve('@esbuild/win32-x64/esbuild.exe')
  const define = { __DSHM_TLS_CERT__: JSON.stringify(cert), __DSHM_TLS_KEY__: JSON.stringify(key) }
  const args = [join(root, 'tests/smoke/native-https-server.mjs'), '--bundle', '--format=esm', '--platform=neutral', '--target=es2022', '--outfile=' + bundle,
    ...Object.entries(hostSourceAliases(root)).map(([name, path]) => '--alias:' + name + '=' + path),
    ...Object.entries(define).map(([name, value]) => '--define:' + name + '=' + value)]
  // Keep literal JSON defines in argv, never interpolate PEM content into a shell.
  execFileSync(executable, args, { stdio: 'inherit' })
  console.log('TLS fixture: CA verified, key matches, SAN 127.0.0.1, valid through ' + x509.validTo)
  if (prepareOnly) {
    console.log('RESULT PASS (prepare only; no Android TLS acceptance claimed)')
  } else {
    adb('shell', 'mkdir', remote); createdRemote = true
    adb('push', join(tools.build, 'txiki-android-x86_64/tjs'), remote + '/tjs')
    adb('push', bundle, remote + '/server.mjs')
    adb('shell', 'chmod', '700', remote + '/tjs')
    processHandle = spawn(adbPath, ['-s', serial, 'shell', `echo fixture-pid=$$; exec ${remote}/tjs run ${remote}/server.mjs`], { stdio: ['ignore', 'pipe', 'pipe'] })
    lines = createInterface({ input: processHandle.stdout })
    processHandle.stderr.on('data', bytes => { tail.push(bytes.toString().slice(-2000)); if (tail.length > 20) tail.shift() })
    const port = await new Promise((resolvePort, reject) => {
      const timer = setTimeout(() => reject(new Error('TLS listener startup timed out: ' + tail.join('\n'))), 20000)
      processHandle.once('error', error => { clearTimeout(timer); reject(error) })
      processHandle.once('exit', code => { clearTimeout(timer); reject(new Error('TLS server exited: ' + code + ' ' + tail.join('\n'))) })
      lines.on('line', line => {
        tail.push(line); if (tail.length > 20) tail.shift()
        if (line.startsWith('fixture-pid=')) pid = line.slice(12)
        const match = /^NATIVE HTTPS READY (\d+)$/.exec(line)
        if (match) { clearTimeout(timer); resolvePort(Number(match[1])) }
      })
    })
    forward = adb('forward', 'tcp:0', 'tcp:' + port).trim()
    assert(/^\d+$/.test(forward))
    const get = (tls, options = {}, path = '/') => new Promise((resolveResponse, reject) => {
      const request = (tls ? httpsRequest : httpRequest)({ hostname: '127.0.0.1', port: Number(forward), path, agent: false, ...options }, response => {
        let body = ''; response.setEncoding('utf8'); response.on('data', chunk => { body += chunk })
        response.once('error', reject)
        response.once('end', () => resolveResponse({ status: response.statusCode, body, authorized: response.socket?.authorized }))
      })
      request.setTimeout(5000, () => request.destroy(Object.assign(new Error('TLS evidence request timed out'), { code: 'ETIMEDOUT' })))
      request.once('error', reject); request.end()
    })
    const trusted = await get(true, { ca })
    assert.equal(trusted.status, 200); assert.equal(trusted.body, 'native core-https ✓'); assert.equal(trusted.authorized, true)
    console.log('trusted test CA: TLS handshake and UTF8 HTTP response verified')
    await assert.rejects(get(true), error => ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error.code))
    console.log('untrusted certificate: rejected by Node TLS verification')
    await assert.rejects(get(true, { ca, servername: 'wrong-host.invalid' }), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    console.log('wrong hostname: rejected by certificate SAN verification')
    try {
      const plaintext = await get(false)
      assert.notEqual(plaintext.status, 200, 'TLS listener accepted a plaintext request')
      assert.notEqual(plaintext.body, 'native core-https ✓')
    } catch (error) { assert(['ECONNRESET', 'EPROTO', 'HPE_INVALID_CONSTANT'].includes(error.code), String(error)) }
    console.log('plaintext request: no successful TLS application response')
    const closed = new Promise((resolveClose, reject) => {
      const timer = setTimeout(() => reject(new Error('TLS listener close timed out')), 7000)
      lines.on('line', line => { if (line === 'NATIVE HTTPS CLOSED') { clearTimeout(timer); resolveClose() } })
    })
    assert.equal((await get(true, { ca }, '/quit')).body, 'closing')
    await closed
    console.log('RESULT PASS (real Android core-https listener; trust, SAN, plaintext rejection and close)')
  }
} finally {
  lines?.close()
  if (forward) adb('forward', '--remove', 'tcp:' + forward)
  if (processHandle && processHandle.exitCode === null) {
    if (/^[1-9]\d*$/.test(pid ?? '')) adb('shell', `if [ -r /proc/${pid}/cmdline ]; then current=$(tr '\\000' '\\n' < /proc/${pid}/cmdline | head -n 1); if [ "$current" = "${remote}/tjs" ]; then kill -TERM ${pid}; fi; fi`)
    processHandle.kill()
  }
  if (createdRemote) {
    assert(/^\/data\/local\/tmp\/dshm-https-[a-f0-9-]+$/.test(remote))
    assert.equal(adb('shell', 'realpath', remote).trim(), remote)
    adb('shell', 'rm', '-rf', remote)
  }
  assert(resolve(temporary).startsWith(resolve(root, '.probe-tmp') + '\\'))
  rmSync(temporary, { recursive: true, force: true })
}
