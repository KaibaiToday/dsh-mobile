/** util.promisify - with the custom symbol hook Node supports. */

export const promisifyCustom = Symbol.for('nodejs.util.promisify.custom')
export const callbackifyCustom = Symbol.for('nodejs.util.callbackify.custom')

/**
 * Wrap a Node-style callback function in a promise-returning one.
 * @param fn - function whose last argument is an (err, ...values) callback.
 * @returns the promisified function, or the function's own custom implementation.
 */
export function promisify<T extends (...args: never[]) => unknown>(fn: T): (...args: unknown[]) => Promise<unknown> {
  const custom = (fn as unknown as Record<symbol, unknown>)[promisifyCustom]
  if (typeof custom === 'function') return custom as (...args: unknown[]) => Promise<unknown>
  return function promisified(this: unknown, ...args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      args.push((err: unknown, ...values: unknown[]) => {
        if (err) { reject(err); return }
        if (values.length <= 1) resolve(values[0])
        else resolve(values)
      })
      ;(fn as unknown as (...a: unknown[]) => void).apply(this, args)
    })
  }
}

/**
 * Wrap a promise-returning function in a Node-style callback one.
 * @param fn - asynchronous function to adapt.
 */
export function callbackify<T extends (...args: never[]) => Promise<unknown>>(fn: T): (...args: unknown[]) => void {
  return function callbackified(this: unknown, ...args: unknown[]): void {
    const callback = args.pop() as (err: unknown, ...values: unknown[]) => void
    if (typeof callback !== 'function') throw new TypeError('The last argument must be a function')
    ;(fn as unknown as (...a: unknown[]) => Promise<unknown>).apply(this, args).then(
      (value) => queueMicrotask(() => callback(null, value)),
      (err) => queueMicrotask(() => callback(err)),
    )
  }
}
