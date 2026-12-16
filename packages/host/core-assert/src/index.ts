/** Host implementation of node:assert and node:assert/strict.
 *
 * 33 modules in the real graph import assert, so it is load-bearing infrastructure
 * rather than a testing convenience. The strict face is the default export here,
 * matching node:assert/strict, because that is what upstream imports.
 */
import { isDeepStrictEqual } from '@dshm/host-util'

function inspectValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (value === undefined) return 'undefined'
  if (value === null) return 'null'
  if (typeof value === 'object') {
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  return String(value)
}

/** The error node:assert throws; `code` lets callers distinguish it from I/O errors. */
export class AssertionError extends Error {
  readonly code = 'ERR_ASSERTION'
  readonly actual: unknown
  readonly expected: unknown
  readonly operator: string
  constructor(options: { actual?: unknown; expected?: unknown; operator?: string; message?: string }) {
    super(options.message ?? 'Assertion failed')
    this.name = 'AssertionError'
    this.actual = options.actual
    this.expected = options.expected
    this.operator = options.operator ?? 'strictEqual'
  }
}

function fail(message?: string, actual?: unknown, expected?: unknown, operator?: string): never {
  throw new AssertionError({ message, actual, expected, operator })
}

/** Throws when the value is falsy. */
export function ok(value: unknown, message?: string): void {
  if (!value) fail(message ?? 'The expression evaluated to a falsy value: ' + inspectValue(value), value, true, 'ok')
}

export const assert = ok

/** Non-strict equality (==), as node:assert's own assert.equal does. */
export function equal(actual: unknown, expected: unknown, message?: string): void {
  // eslint-disable-next-line eqeqeq
  if (actual != expected) fail(message ?? inspectValue(actual) + ' != ' + inspectValue(expected), actual, expected, 'equal')
}

export function notEqual(actual: unknown, expected: unknown, message?: string): void {
  // eslint-disable-next-line eqeqeq
  if (actual == expected) fail(message ?? inspectValue(actual) + ' == ' + inspectValue(expected), actual, expected, 'notEqual')
}

/** Strict equality (Object.is), matching node:assert/strict's equal. */
export function strictEqual(actual: unknown, expected: unknown, message?: string): void {
  if (!Object.is(actual, expected)) {
    fail(message ?? inspectValue(actual) + ' !== ' + inspectValue(expected), actual, expected, 'strictEqual')
  }
}

export function notStrictEqual(actual: unknown, expected: unknown, message?: string): void {
  if (Object.is(actual, expected)) fail(message ?? 'Values are strictly equal', actual, expected, 'notStrictEqual')
}

/** Structural equality; the strict variant is what most callers mean. */
export function deepStrictEqual(actual: unknown, expected: unknown, message?: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(message ?? 'Expected values to be deep-strict-equal', actual, expected, 'deepStrictEqual')
  }
}

export const deepEqual = deepStrictEqual
export const notDeepEqual = (actual: unknown, expected: unknown, message?: string): void => {
  if (isDeepStrictEqual(actual, expected)) fail(message ?? 'Expected values to differ', actual, expected, 'notDeepEqual')
}
export const notDeepStrictEqual = notDeepEqual

/** Call fn and return the thrown error, failing when it does not throw. */
export function throws(fn: () => unknown, expected?: unknown, message?: string): Error {
  let thrown: unknown
  let didThrow = false
  try { fn() } catch (error) { thrown = error; didThrow = true }
  if (!didThrow) fail(message ?? 'Missing expected exception', undefined, expected, 'throws')
  if (expected instanceof RegExp) {
    const text = String((thrown as Error)?.message ?? thrown)
    if (!expected.test(text)) fail(message ?? 'Error message did not match ' + expected, text, expected, 'throws')
  } else if (typeof expected === 'function' && thrown instanceof (expected as new () => Error) === false) {
    fail(message ?? 'Error was not an instance of the expected class', thrown, expected, 'throws')
  }
  return thrown as Error
}

export function doesNotThrow(fn: () => unknown, message?: string): void {
  try { fn() } catch (error) { fail(message ?? 'Got unwanted exception: ' + String((error as Error)?.message ?? error)) }
}

/** Async rejection assertion. */
export async function rejects(promise: unknown, expected?: unknown, message?: string): Promise<Error> {
  let thrown: unknown
  let didReject = false
  try { await promise } catch (error) { thrown = error; didReject = true }
  if (!didReject) fail(message ?? 'Missing expected rejection', undefined, expected, 'rejects')
  if (expected instanceof RegExp) {
    const text = String((thrown as Error)?.message ?? thrown)
    if (!expected.test(text)) fail(message ?? 'Rejection message did not match', text, expected, 'rejects')
  }
  return thrown as Error
}

export async function doesNotReject(promise: unknown, message?: string): Promise<void> {
  try { await promise } catch (error) { fail(message ?? 'Got unwanted rejection: ' + String((error as Error)?.message ?? error)) }
}

/** Re-throw an error passed as a callback argument. */
export function ifError(value: unknown): void {
  if (value !== null && value !== undefined) throw value
}

/** Regexp match on a string. */
export function match(value: string, pattern: RegExp, message?: string): void {
  if (!pattern.test(String(value))) fail(message ?? inspectValue(value) + ' does not match ' + pattern, value, pattern, 'match')
}

export function doesNotMatch(value: string, pattern: RegExp, message?: string): void {
  if (pattern.test(String(value))) fail(message ?? inspectValue(value) + ' matches ' + pattern, value, pattern, 'doesNotMatch')
}

/** node:assert's callable default with the named helpers hanging off it. */
const assertModule = Object.assign(ok, {
  ok, equal, notEqual, strictEqual, notStrictEqual, deepStrictEqual, deepEqual,
  notDeepEqual, notDeepStrictEqual, throws, doesNotThrow, rejects, doesNotReject,
  ifError, match, doesNotMatch, fail, AssertionError,
})

export { fail }
export const strict = assertModule
export default assertModule
