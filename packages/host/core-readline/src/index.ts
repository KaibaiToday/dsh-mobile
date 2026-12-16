/** Host implementation of node:readline.
 *
 * Callers here are non-interactive: they feed a byte stream and consume lines through the
 * async iterator (SSE and CLI output readers do this). Terminal features — prompt redraw,
 * history, raw mode — have no consumer on a phone, so they report that honestly rather than
 * pretending a TTY exists.
 */
import { Emitter } from '@dshm/host-events'

/** Options a caller may pass; only `input` and `crlfDelay` change behaviour here. */
export type InterfaceOptions = {
  input?: AsyncIterable<Uint8Array> & { on?: unknown; off?: unknown; resume?: () => void; pause?: () => void }
  output?: unknown
  terminal?: boolean
  historySize?: number
  crlfDelay?: number
  removeHistoryDuplicates?: boolean
  prompt?: string
}

/**
 * A line reader over an input stream.
 *
 * Lines are split on \n, with a trailing \r removed; an incomplete final line is emitted at
 * end of input. Iteration and the 'line' event are both supported because different callers
 * use one or the other.
 */
export class Interface implements AsyncIterable<string> {
  readonly terminal: boolean
  #emitter = new Emitter()
  #input: InterfaceOptions['input']
  #closed = false
  #decoder = new TextDecoder()
  #pending = ''
  #iterating = false

  constructor(options: InterfaceOptions) {
    this.#input = options.input
    this.terminal = options.terminal === true
  }

  /** Whether the reader has finished. */
  get closed(): boolean { return this.#closed }

  /** Subscribe, replaying 'close' when reading already finished before the listener attached. */
  on(event: string, listener: (...args: unknown[]) => void): this {
    this.#emitter.on(event, listener)
    if (event === 'close' && this.#closed) queueMicrotask(() => listener())
    // Reading starts when somebody first asks for lines, which covers both faces: the async
    // iterator subscribes here before awaiting, and an event-only caller subscribes directly.
    if (event === 'line') void this.#read()
    return this
  }

  /** The one-shot form of the same replay. */
  once(event: string, listener: (...args: unknown[]) => void): this {
    if (event === 'close' && this.#closed) { queueMicrotask(() => listener()); return this }
    this.#emitter.once(event, listener)
    return this
  }

  /** Detach a listener registered through this reader. */
  off(event: string, listener: (...args: unknown[]) => void): this { this.#emitter.off(event, listener); return this }

  /** Report one event to subscribers. */
  #emit(event: string, ...args: unknown[]): void { this.#emitter.emit(event, ...args) }

  /** Decode the stream, emitting complete lines; resolves when the input ends. */
  async #read(): Promise<void> {
    if (this.#iterating) return
    this.#iterating = true
    try {
      if (this.#input !== undefined) {
        for await (const chunk of this.#input) {
          this.#pending += typeof chunk === 'string' ? chunk : this.#decoder.decode(chunk, { stream: true })
          let index = this.#pending.indexOf('\n')
          while (index >= 0) {
            const line = this.#pending.slice(0, index).replace(/\r$/, '')
            this.#pending = this.#pending.slice(index + 1)
            this.#emit('line', line)
            index = this.#pending.indexOf('\n')
          }
        }
      }
      const tail = this.#pending.replace(/\r$/, '')
      this.#pending = ''
      if (tail !== '') this.#emit('line', tail)
    } finally {
      this.#closed = true
      this.#emit('close')
    }
  }

  /** Iterate the lines as they arrive. */
  async *[Symbol.asyncIterator](): AsyncIterator<string> {
    const queue: string[] = []
    let resume: (() => void) | null = null
    let finished = false
    this.on('line', (line) => {
      const value = String(line)
      if (resume !== null) { const wake = resume; resume = null; queue.push(value); wake() }
      else queue.push(value)
    })
    this.on('close', () => { finished = true; if (resume !== null) { const wake = resume; resume = null; wake() } })
    void this.#read()
    for (;;) {
      if (queue.length > 0) { yield queue.shift() as string; continue }
      if (finished) return
      await new Promise<void>((resolve) => { resume = resolve })
    }
  }

  /** Reading is driven by the for-await loop and by question(); resume is a no-op. */
  resume(): this { void this.#read(); return this }
  pause(): this { return this }

  /** Ask one question and resolve with the next line; a terminal prompt is not drawn. */
  async question(query: string): Promise<string> {
    this.#emit('prompt', query)
    const iterator = this[Symbol.asyncIterator]()
    const next = await iterator.next()
    await iterator.return?.(undefined)
    return next.done === true ? '' : next.value
  }

  /** Write to the output stream; without one the text is dropped, as Node does. */
  write(): void {}

  /** Stop reading and emit 'close'. */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#emit('close')
  }

  setPrompt(): void {}
  prompt(): void {}
  getPrompt(): string { return '' }
}

/** Create a line reader over the given input. */
export function createInterface(options: InterfaceOptions | InterfaceOptions['input'], output?: unknown): Interface {
  const resolved: InterfaceOptions = options !== null && typeof options === 'object' && 'input' in (options as InterfaceOptions)
    ? options as InterfaceOptions
    : { input: options as InterfaceOptions['input'], output }
  return new Interface(resolved)
}

/** Reading a whole file line by line is what the CLI helpers reach for. */
export function clearLine(): boolean { return false }
export function cursorTo(): boolean { return false }
export function moveCursor(): boolean { return false }
export function clearScreenDown(): boolean { return false }
export const promises = { createInterface: async (options: InterfaceOptions) => new Interface(options) }

export default { Interface, createInterface, clearLine, cursorTo, moveCursor, clearScreenDown, promises }
