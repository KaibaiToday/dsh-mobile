/** node:stream/web - the WHATWG stream classes, taken from the runtime globals.
 *
 * txiki.js provides ReadableStream/WritableStream/TransformStream; a host that does
 * not simply has them undefined, which is honest: importing this module then fails
 * at first use rather than pretending.
 */

const scope = globalThis as unknown as Record<string, unknown>

/** Standard names let npm consumers import the runtime Web stream constructors. */
export const ReadableStream = globalThis.ReadableStream
export const WritableStream = globalThis.WritableStream
export const TransformStream = globalThis.TransformStream
export const ByteLengthQueuingStrategy = globalThis.ByteLengthQueuingStrategy
export const CountQueuingStrategy = globalThis.CountQueuingStrategy

export const ReadableStream_ = scope.ReadableStream
export const WritableStream_ = scope.WritableStream
export const TransformStream_ = scope.TransformStream
export const ByteLengthQueuingStrategy_ = scope.ByteLengthQueuingStrategy
export const CountQueuingStrategy_ = scope.CountQueuingStrategy

export default {
  ReadableStream: scope.ReadableStream,
  WritableStream: scope.WritableStream,
  TransformStream: scope.TransformStream,
}
