// Real Android TCP disconnects; no installed app or user data participates.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { request } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { loadToolchain } from '../../scripts/toolchain.mjs'
const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = loadToolchain()
const serial = process.argv[2] ?? 'emulator-5554'
assert(/^emulator-\d+$/.test(serial))
const adbPath = join(tools.root, 'android-sdk/platform-tools/adb.exe')
const adb = (...args) => execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 20000 })
const remote = '/data/local/tmp/dshm-abort-' + randomUUID()
let processHandle, forward, pid
const tail = []
try {
  adb('shell', 'mkdir', remote)
  adb('push', join(tools.build, 'txiki-android-x86_64/tjs'), remote + '/tjs')
  adb('push', join(root, 'tests/smoke/native-request-abort-server.mjs'), remote + '/server.mjs')
  adb('shell', 'chmod', '700', remote + '/tjs')
  processHandle = spawn(adbPath, ['-s', serial, 'shell', `echo fixture-pid=$$; exec ${remote}/tjs run ${remote}/server.mjs`], { stdio: ['ignore', 'pipe', 'pipe'] })
  const lines = createInterface({ input: processHandle.stdout })
  processHandle.stderr.on('data', bytes => tail.push(bytes.toString().slice(-2000)))
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('native server startup timed out')), 20000)
    processHandle.once('exit', code => { clearTimeout(timeout); reject(new Error('server exited: ' + code + ' ' + tail.join(''))) })
    lines.on('line', line => {
      tail.push(line); if (tail.length > 10) tail.shift()
      if (line.startsWith('fixture-pid=')) pid = line.slice(12)
      const match = /^NATIVE ABORT READY (\d+)$/.exec(line)
      if (match) { clearTimeout(timeout); resolve(Number(match[1])) }
    })
  })
  forward = adb('forward', 'tcp:0', 'tcp:' + port).trim()
  assert(/^\d+$/.test(forward))
  const base = 'http://127.0.0.1:' + forward
  const state = () => fetch(base + '/state', { signal: AbortSignal.timeout(3000) }).then(response => response.json())
  async function until(check) {
    const deadline = Date.now() + 7000
    while (Date.now() < deadline) { const value = await state(); if (check(value)) return value; await delay(25) }
    throw new Error('native abort state did not settle: ' + JSON.stringify(await state()))
  }
  for (const kind of ['wait', 'post', 'stream']) {
    const req = request(base + '/' + kind + '?id=' + kind, { method: kind === 'post' ? 'POST' : 'GET' })
    req.on('error', () => {})
    req.on('response', response => { response.on('error', () => {}); response.resume() })
    req.end(kind === 'post' ? 'complete-body' : undefined)
    await until(value => value[kind]?.entered && (kind !== 'post' || value[kind].bodyRead))
    req.destroy()
    await until(value => value[kind]?.aborted && (kind !== 'stream' || value[kind].cancelled))
    console.log('native TCP ' + kind + ': peer abort propagated' + (kind === 'stream' ? ' and response cancelled' : ''))
  }
  const normal = await fetch(base + '/normal?id=normal')
  assert.equal(await normal.text(), 'normal')
  await delay(50)
  assert.equal((await state()).normal.aborted, false)
  console.log('normal request: completed without abort')
  const pending = request(base + '/wait?id=server-close')
  pending.on('error', () => {})
  pending.end()
  await until(value => value['server-close']?.entered)
  const closed = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('native close did not finish')), 7000)
    lines.on('line', line => { if (line === 'NATIVE ABORT SERVER CLOSED') { clearTimeout(timeout); resolve() } })
  })
  await fetch(base + '/quit').then(response => response.text())
  await closed
  pending.destroy()
  console.log('native server.close: pending handler released')
  console.log('RESULT PASS (5 real Android socket/lifecycle scenarios)')
} finally {
  if (forward) adb('forward', '--remove', 'tcp:' + forward)
  if (processHandle && processHandle.exitCode === null) {
    if (/^[1-9]\d*$/.test(pid ?? '')) adb('shell', `if [ -r /proc/${pid}/cmdline ]; then current=$(tr '\\000' '\\n' < /proc/${pid}/cmdline | head -n 1); if [ "$current" = "${remote}/tjs" ]; then kill -TERM ${pid}; fi; fi`)
    processHandle.kill()
  }
  assert(/^\/data\/local\/tmp\/dshm-abort-[a-f0-9-]+$/.test(remote))
  assert.equal(adb('shell', 'realpath', remote).trim(), remote)
  adb('shell', 'rm', '-rf', remote)
}
