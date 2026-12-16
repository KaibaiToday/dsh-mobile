import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundleFixture } from '../../../../tests/helpers/bundle-fixture.mjs'

const api = await bundleFixture(new URL('../src/index.ts', import.meta.url))
const timeout = { timeout: 1000 }
const closed = child => new Promise(resolve => child.once('close', (...args) => resolve(args)))

for (const method of ['execFile', 'exec']) {
  test(`${method} callbacks settle asynchronously and close exactly once`, timeout, async () => {
    const order = []
    let calls = 0
    const child = api[method]('unavailable', ...(method === 'execFile' ? [['arg']] : []), { encoding: 'utf8' }, (error, stdout, stderr) => {
      calls++
      assert.equal(error.code, 'ENOTSUP')
      assert.equal(stdout, '')
      assert.equal(stderr, '')
      order.push('callback')
    })
    assert.equal(calls, 0)
    child.on('error', () => order.push('error'))
    const completion = closed(child)
    assert.deepEqual(await completion, [-1, null])
    order.push('close')
    assert.equal(calls, 1)
    assert.deepEqual(order, ['callback', 'error', 'close'])
  })
}

test('execFile overloads with omitted args/options all call back', timeout, async () => {
  for (const argumentsBeforeCallback of [[], [[]], [{}], [[], {}]]) {
    await new Promise((resolve, reject) => api.execFile('file', ...argumentsBeforeCallback, (error) => {
      try { assert.equal(error.code, 'ENOTSUP'); resolve() } catch (failure) { reject(failure) }
    }))
  }
})

test('buffer encoding returns empty host Buffer output', timeout, async () => {
  for (const encoding of ['buffer', null]) {
    await new Promise((resolve, reject) => api.execFile('file', { encoding }, (error, stdout, stderr) => {
      try {
        assert.equal(error.code, 'ENOTSUP')
        assert(stdout instanceof Uint8Array)
        assert.equal(stdout.constructor.isBuffer(stdout), true)
        assert.equal(stdout.length, 0)
        assert.equal(stderr.length, 0)
        resolve()
      } catch (failure) { reject(failure) }
    }))
  }
})

test('spawn and callback-free exec report error before close', timeout, async () => {
  for (const method of ['spawn', 'execFile', 'exec']) {
    const order = []
    const child = api[method]('file')
    child.on('error', error => { assert.equal(error.code, 'ENOTSUP'); order.push('error') })
    assert.deepEqual(await closed(child), [-1, null])
    assert.deepEqual(order, ['error'])
  }
})

test('pre-abort and immediate abort settle once; late abort cannot resettle', timeout, async () => {
  for (const preAbort of [true, false]) {
    const controller = new AbortController()
    const reason = new Error('cancelled')
    if (preAbort) controller.abort(reason)
    let calls = 0
    const child = api.execFile('file', [], { signal: controller.signal }, error => {
      calls++
      assert.equal(error.name, 'AbortError')
      assert.equal(error.code, 'ABORT_ERR')
      assert.equal(error.cause, reason)
    })
    const completion = closed(child)
    if (!preAbort) controller.abort(reason)
    await completion
    assert.equal(calls, 1)
  }
  const controller = new AbortController()
  let calls = 0
  const child = api.execFile('file', { signal: controller.signal }, error => { calls++; assert.equal(error.code, 'ENOTSUP') })
  await closed(child)
  controller.abort()
  await Promise.resolve()
  assert.equal(calls, 1)
})

test('independent operations do not share errors or pending state', timeout, async () => {
  const errors = await Promise.all(Array.from({ length: 5 }, () => new Promise(resolve => api.execFile('file', error => resolve(error)))))
  assert.equal(new Set(errors).size, 5)
  assert(errors.every(error => error.code === 'ENOTSUP'))
})

test('unhandled process error follows Node semantics and sync APIs fail explicitly', () => {
  const child = new api.ChildProcess()
  const error = new Error('unhandled')
  assert.throws(() => child.emit('error', error), failure => failure === error)
  for (const method of ['spawnSync', 'execFileSync', 'execSync']) assert.throws(() => api[method](), { code: 'ENOTSUP' })
})
