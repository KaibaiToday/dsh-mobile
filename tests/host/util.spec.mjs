// tests/host/util.spec.mjs - node:util under Node and QuickJS.
import * as util from '../../dist-host/core-util.js'
import { inspect as inspectCases, env, deep } from '../contract/fixtures/util.cases.mjs'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = (name, fn) => {
  checks++
  try { if (fn() !== true) fail(name) } catch (e) { fail(name, e && e.message ? e.message : String(e)) }
}

// inspect: compared against strings frozen from Node.
const inspectInputs = [
  'hello', '', 0, -0, 1.5, true, null, undefined, 10n,
  [1, 2, 3], [], [[1], [2]], { a: 1 }, {}, { 'a-b': 1, c: [1, { d: 2 }] },
  new Date(0), /ab+c/gi, new Map([['k', 1]]), new Set([1, 2]), new Error('boom'),
  { nested: { deeper: { deepest: 1 } } },
]
check('inspect-matches-node', () => {
  for (let i = 0; i < inspectInputs.length; i++) {
    const actual = util.inspect(inspectInputs[i])
    const expected = inspectCases.expected[i]
    // Errors are compared on their header line only: Node appends a stack and the
    // frames differ per engine by construction.
    const a = inspectInputs[i] instanceof Error ? String(actual).split('\n')[0] : actual
    const e = inspectInputs[i] instanceof Error ? String(expected).split('\n')[0] : expected
    if (a !== e) { fail('inspect case ' + i, 'expected ' + JSON.stringify(e) + ' got ' + JSON.stringify(a)); return false }
  }
  return true
})

check('inspect-depth-limits-recursion', () => util.inspect({ a: { b: { c: 1 } } }, { depth: 0 }).includes('[Object]'))
check('inspect-marks-circular', () => { const o = { }; o.self = o; return util.inspect(o).includes('[Circular') })

check('parseEnv-matches-node', () => {
  const docs = [
    'A=1\nB=two\n',
    'export C=3\n# comment\nD="quoted value"\n',
    'E=fake # trailing comment\nF=\'single\'\n',
    'G="line\\nbreak"\n',
    'H=\nI=\n',
  ]
  for (let i = 0; i < docs.length; i++) {
    const actual = util.parseEnv(docs[i])
    const expected = env[i]
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      fail('parseEnv case ' + i, 'expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual))
      return false
    }
  }
  return true
})

check('isDeepStrictEqual-matches-node', () => {
  for (const c of deep) {
    const a = c.a === null ? null : c.a
    const b = c.b === null ? null : c.b
    const actual = util.isDeepStrictEqual(a, b)
    if (actual !== c.expected) { fail('isDeepStrictEqual', JSON.stringify(c) ); return false }
  }
  return true
})
check('deep-equal-distinguishes-negative-zero', () => util.isDeepStrictEqual(0, -0) === false && util.isDeepStrictEqual(0, 0) === true)
check('deep-equal-detects-extra-key', () => util.isDeepStrictEqual({ a: 1 }, { a: 1, b: 2 }) === false)
check('deep-equal-compares-bytes', () => util.isDeepStrictEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])) === false)

await (async () => {
  checks++
  const readFile = (path, cb) => cb(null, 'content:' + path)
  const promisified = util.promisify(readFile)
  const value = await promisified('/x')
  if (value !== 'content:/x') fail('promisify-resolves-single-value', 'got ' + JSON.stringify(value))

  checks++
  const failing = (cb) => cb(new Error('nope'))
  try { await util.promisify(failing)(); fail('promisify-rejects') } catch (e) { if (e.message !== 'nope') fail('promisify-rejects', e.message) }

  checks++
  const custom = (cb) => cb(null, 'ignored')
  custom[Symbol.for('nodejs.util.promisify.custom')] = () => Promise.resolve('custom')
  const customValue = await util.promisify(custom)()
  if (customValue !== 'custom') fail('promisify-honours-custom-symbol', 'got ' + JSON.stringify(customValue))
})()

check('types-isPromise', () => util.types.isPromise(Promise.resolve()) === true && util.types.isPromise({}) === false)
check('getSystemErrorName-known', () => util.getSystemErrorName(2) === 'ENOENT')
check('getSystemErrorName-accepts-negative', () => util.getSystemErrorName(-13) === 'EACCES')
check('getSystemErrorMessage-known', () => util.getSystemErrorMessage(2) === 'no such file or directory')
check('getSystemErrorMap-has-entries', () => util.getSystemErrorMap().get(2)[0] === 'ENOENT')

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
