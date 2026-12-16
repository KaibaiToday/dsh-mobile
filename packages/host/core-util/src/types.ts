/** node:util/types - the predicates upstream actually branches on. */

export function isPromise(value: unknown): boolean {
  return value instanceof Promise || (typeof value === 'object' && value !== null
    && typeof (value as { then?: unknown }).then === 'function'
    && typeof (value as { catch?: unknown }).catch === 'function')
}

export const isUint8Array = (v: unknown): boolean => v instanceof Uint8Array
export const isArrayBuffer = (v: unknown): boolean => v instanceof ArrayBuffer
export const isDate = (v: unknown): boolean => v instanceof Date
export const isRegExp = (v: unknown): boolean => v instanceof RegExp
export const isMap = (v: unknown): boolean => v instanceof Map
export const isSet = (v: unknown): boolean => v instanceof Set
export const isNativeError = (v: unknown): boolean => v instanceof Error
export const isAsyncFunction = (v: unknown): boolean =>
  typeof v === 'function' && Object.prototype.toString.call(v) === '[object AsyncFunction]'
