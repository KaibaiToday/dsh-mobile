/** Host implementation of node:tty.
 *
 * A phone app has no controlling terminal, so `isatty` is always false and the stream
 * constructors report that they are not TTYs. Plugins branch on exactly that value to
 * choose plain output instead of cursor control.
 */

/** No file descriptor on this host is a terminal. */
export function isatty(): boolean { return false }

/** The subset of a write stream that non-TTY callers touch. */
export class WriteStream {
  isTTY = false
  columns = 80
  rows = 24
  write(chunk: string | Uint8Array): boolean {
    const text = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk)
    const sink = (globalThis as unknown as { process?: { stdout?: { write(chunk: string): boolean } } }).process?.stdout
    return sink === undefined ? true : sink.write(text)
  }
  end(): void {}
  on(): this { return this }
  once(): this { return this }
  off(): this { return this }
}

/** The subset of a read stream that non-TTY callers touch. */
export class ReadStream {
  isTTY = false
  setRawMode(): this { return this }
  on(): this { return this }
  once(): this { return this }
  off(): this { return this }
  resume(): this { return this }
  pause(): this { return this }
}

export default { isatty, WriteStream, ReadStream }
