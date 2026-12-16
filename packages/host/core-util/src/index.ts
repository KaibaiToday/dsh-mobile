/** Host implementation of node:util.
 *
 * The closure uses seven names: promisify, isDeepStrictEqual, inspect, parseEnv,
 * getSystemErrorName, getSystemErrorMessage and types. inspect() is the only one
 * with real formatting rules; it is checked against a frozen Node fixture.
 */
import * as typePredicates from './types.ts'
export { isPromise } from './types.ts'

/** Node exposes the predicates as a `types` namespace object. */
export const types = {
  isPromise: typePredicates.isPromise,
  isUint8Array: typePredicates.isUint8Array,
  isArrayBuffer: typePredicates.isArrayBuffer,
  isDate: typePredicates.isDate,
  isRegExp: typePredicates.isRegExp,
  isMap: typePredicates.isMap,
  isSet: typePredicates.isSet,
  isNativeError: typePredicates.isNativeError,
  isAsyncFunction: typePredicates.isAsyncFunction,
}
export { inspect, format, inspect as default } from './inspect.ts'
export { promisify, callbackify } from './promisify.ts'
export { isDeepStrictEqual } from './deep-equal.ts'
export { parseEnv } from './parse-env.ts'
export { getSystemErrorName, getSystemErrorMap, getSystemErrorMessage } from './errors.ts'
export const debuglog = (): ((...args: unknown[]) => void) => () => {}
/** Remove ANSI/VT control sequences as Node's util helper does. */
export function stripVTControlCharacters(value: string): string {
  return String(value).replace(/[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g, '')
}

export const deprecate = <T>(fn: T): T => fn
export const inherits = (ctor: { prototype: object }, superCtor: { prototype: object }): void => {
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype)
}

// Node re-exports the WHATWG codecs from node:util; the engine already has them as
// globals, so the module face is a straight alias.
export const TextDecoder = globalThis.TextDecoder
export const TextEncoder = globalThis.TextEncoder

/** Wait for an AbortSignal to abort, rejecting with its reason (Node's util.aborted). */
export function aborted(signal: AbortSignal, resource: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}
