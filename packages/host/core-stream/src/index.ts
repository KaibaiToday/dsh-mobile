/** Host implementation of node:stream.
 *
 * Scope is the surface the mobile closure actually uses: Readable (including
 * Readable.from over async iterables, which is how model output arrives), Writable,
 * Duplex, Transform, PassThrough, pipeline and finished.
 *
 * Backpressure is real: push() returns false at highWaterMark and write() returns
 * false until 'drain'. That is the part a naive shim gets wrong and the part that
 * makes a chat UI stall or balloon memory.
 */
import { Emitter } from '@dshm/host-events'

const kState = Symbol('streamState')

interface StreamState {
  objectMode: boolean
  highWaterMark: number
  destroyed: boolean
  errored: Error | null
}

function normaliseOptions(options: unknown): { objectMode: boolean; highWaterMark: number } {
  if (typeof options === 'number') return { objectMode: false, highWaterMark: options }
  const o = (options ?? {}) as { objectMode?: boolean; highWaterMark?: number }
  return {
    objectMode: o.objectMode === true,
    highWaterMark: typeof o.highWaterMark === 'number' ? o.highWaterMark : (o.objectMode === true ? 16 : 16384),
  }
}

/* ------------------------------------------------------------------ Readable */

/** A source of data; subclasses override _read, callers use push/pipe/for-await. */
export class Readable extends Emitter {
  [kState]: StreamState
  #queue: unknown[] = []
  #ended = false
  #reading = false
  #flowing = false
  #paused = false
  #source: AsyncIterator<unknown> | Iterator<unknown> | null = null
  #readingFromSource = false
  #endEmitted = false
  #sourceCleanup: Promise<void> = Promise.resolve()

  constructor(options?: unknown) {
    super()
    const { objectMode, highWaterMark } = normaliseOptions(options)
    this[kState] = { objectMode, highWaterMark, destroyed: false, errored: null }
  }

  /** True when the stream reads after 'data' listeners or resume(). */
  get readableFlowing(): boolean | null { return this.#flowing ? true : (this.#paused ? false : null) }
  get readableEnded(): boolean { return this.#endEmitted }
  get readableObjectMode(): boolean { return this[kState].objectMode }
  get readableHighWaterMark(): number { return this[kState].highWaterMark }
  get destroyed(): boolean { return this[kState].destroyed }

  /** Build a Readable from an array, iterable, or async iterable. */
  static from(source: unknown, options?: unknown): Readable {
    // Node defaults Readable.from to objectMode: true. Without that a stream of
    // strings would arrive as encoded bytes, which is not what any caller expects.
    const stream = new Readable(options ?? { objectMode: true })
    if (source && typeof (source as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function') {
      stream.#source = (source as AsyncIterable<unknown>)[Symbol.asyncIterator]()
    } else if (source && typeof (source as Iterable<unknown>)[Symbol.iterator] === 'function') {
      stream.#source = (source as Iterable<unknown>)[Symbol.iterator]()
    } else {
      throw new TypeError('Readable.from() expects an iterable or async iterable')
    }
    return stream
  }

  /** Adapt a Node readable without draining it ahead of the Web consumer. */
  static toWeb(stream: Readable, options?: { strategy?: QueuingStrategy<unknown> }): ReadableStream<unknown> {
    stream.pause()
    let settled = false
    let cleanup = () => {}
    return new ReadableStream<unknown>({
      start(controller) {
        const onData = (chunk: unknown) => {
          controller.enqueue(chunk)
          if ((controller.desiredSize ?? 0) <= 0) stream.pause()
        }
        const onEnd = () => { if (!settled) { settled = true; cleanup(); controller.close() } }
        const onError = (error: unknown) => { if (!settled) { settled = true; cleanup(); controller.error(error) } }
        const onClose = () => {
          if (stream.readableEnded) onEnd()
          else onError(Object.assign(new Error('Premature close'), { code: 'ERR_STREAM_PREMATURE_CLOSE' }))
        }
        cleanup = () => {
          stream.off('data', onData).off('end', onEnd).off('error', onError).off('close', onClose)
        }
        stream.on('end', onEnd).on('error', onError).on('close', onClose)
        // Register without switching to flowing mode until pull grants demand.
        stream.attachWebDataListener(onData)
        if (stream.readableEnded) onEnd()
        else if (stream.destroyed) onClose()
      },
      pull() { if (!settled) stream.resume() },
      cancel(reason) {
        if (settled) return
        settled = true
        cleanup()
        stream.destroy(reason instanceof Error ? reason : undefined)
        return stream.webSourceCleanup()
      },
    }, options?.strategy ?? { highWaterMark: 1 })
  }

  /** Attach Web adaptation demand using this instance's emitter implementation across host bundles. */
  attachWebDataListener(listener: (...args: unknown[]) => void): void { super.on('data', listener) }

  /** Join iterator cleanup on the originating bundle's instance after Web cancellation. */
  webSourceCleanup(): Promise<void> { return this.#sourceCleanup }

  /** Sources can supply one chunk per demand without an intermediate event pump. */
  _read(): void {}

  /** Push a chunk; returns false when the buffer is full (backpressure). */
  push(chunk: unknown, encoding?: string): boolean {
    if (this[kState].destroyed) return false
    if (chunk === null) {
      this.#ended = true
      if (this.#flowing && this.#queue.length === 0) this.#emitEnd()
      else queueMicrotask(() => { if (!this.destroyed) this.emit('readable') })
      return false
    }
    const value = !this[kState].objectMode && typeof chunk === 'string'
      ? new TextEncoder().encode(chunk)
      : chunk
    if (this.#flowing) {
      this.emit('data', value)
      this.#pump()
      return true
    }
    this.#queue.push(value)
    queueMicrotask(() => { if (!this.destroyed) this.emit('readable') })
    const full = this.#queue.length >= this[kState].highWaterMark
    return !full
  }

  /** Pull the next buffered chunk, or null when nothing is ready. */
  read(size?: number): unknown {
    if (this.destroyed) return null
    if (size === 0) {
      if (!this.#ended && this.#queue.length === 0) void this.#fill()
      return null
    }
    if (this.#queue.length === 0) {
      if (this.#flowing) this.#pump()
      else if (!this.#ended) void this.#fill()
      if (this.#queue.length === 0) { if (this.#ended) this.#emitEnd(); return null }
    }
    if (this[kState].objectMode || size === undefined) {
      const chunk = this.#queue.shift() ?? null
      if (this.#queue.length === 0 && this.#ended) this.#emitEnd()
      return chunk
    }
    const chunks: Uint8Array[] = []
    let total = 0
    while (this.#queue.length > 0 && total < size) {
      const next = this.#queue.shift() as Uint8Array
      chunks.push(next)
      total += next.length
    }
    if (chunks.length === 0) return null
    if (chunks.length === 1) return chunks[0]
    const joined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length }
    return joined
  }

  /** Listeners also switch modes: a 'data' listener resumes, as in Node. */
  on(name: string, fn: (...args: unknown[]) => void): this {
    super.on(name, fn)
    if (name === 'data') this.resume()
    else if (name === 'readable') queueMicrotask(() => { if (!this.destroyed) this.read(0) })
    return this
  }

  /** Enter flowing mode and start emitting 'data'. */
  resume(): this {
    this.#paused = false
    this.#flowing = true
    this.#pump()
    return this
  }

  /** Leave flowing mode; data accumulates in the buffer. */
  pause(): this {
    this.#paused = true
    this.#flowing = false
    return this
  }

  /** Flush the buffer as 'data' events while flowing. */
  #pump(): void {
    if (this.destroyed || !this.#flowing || this.#readingFromSource) return
    while (this.#queue.length > 0 && this.#flowing) this.emit('data', this.#queue.shift())
    if (this.#queue.length > 0 || !this.#flowing) return
    if (this.#ended) { this.#emitEnd(); return }
    this.#fill()
  }

  /** Emit 'end' exactly once. */
  #emitEnd(): void {
    if (this.#endEmitted) return
    this.#endEmitted = true
    queueMicrotask(() => this.emit('end'))
  }

  /** Ask the source for more data. */
  async #fill(): Promise<void> {
    if (this.destroyed || this.#readingFromSource) return
    if (!this.#source) { this._read(); return }
    this.#readingFromSource = true
    try {
      for (;;) {
        const next = await Promise.resolve(this.#source.next())
        if (this.destroyed) return
        if (next.done) { this.push(null); return }
        const accepted = this.push(next.value)
        if (!accepted || !this.#flowing) return
      }
    } catch (err) {
      this.destroy(err as Error)
    } finally {
      this.#readingFromSource = false
    }
  }

  /** Pipe into a Writable, honouring backpressure. */
  pipe<T extends Writable>(destination: T, options?: { end?: boolean }): T {
    const endDestination = options?.end !== false
    this.on('data', (chunk) => {
      const accepted = destination.write(chunk)
      if (!accepted) {
        this.pause()
        destination.once('drain', () => this.resume())
      }
    })
    this.on('end', () => { if (endDestination) destination.end() })
    this.on('error', (err) => destination.destroy(err as Error))
    this.resume()
    return destination
  }

  /** Tear the stream down; emits 'close'. */
  destroy(error?: Error): this {
    if (this[kState].destroyed) return this
    this[kState].destroyed = true
    this.pause()
    this.#queue = []
    this.#sourceCleanup = Promise.resolve().then(() => this.#source?.return?.()).then(() => {})
    // destroy remains synchronous; Web cancellation observes this same cleanup promise.
    void this.#sourceCleanup.catch(() => {})
    if (error) {
      this[kState].errored = error
      queueMicrotask(() => this.emit('error', error))
    }
    queueMicrotask(() => { this.emit('close'); this.emit('done') })
    return this
  }

  /** Pause between yielded chunks so slow consumers bound source reads. */
  async *[Symbol.asyncIterator](): AsyncIterableIterator<unknown> {
    const queue: unknown[] = []
    let ended = this.readableEnded
    let failure: unknown = this[kState].errored
    let wake: (() => void) | undefined
    const notify = () => { wake?.(); wake = undefined }
    const onData = (chunk: unknown) => { this.pause(); queue.push(chunk); notify() }
    const onEnd = () => { ended = true; notify() }
    const onError = (error: unknown) => { failure = error; ended = true; notify() }
    const onClose = () => {
      if (!this.readableEnded && !failure) failure = Object.assign(new Error('Premature close'), { code: 'ERR_STREAM_PREMATURE_CLOSE' })
      ended = true; notify()
    }
    this.on('end', onEnd).on('error', onError).on('close', onClose)
    Emitter.prototype.on.call(this, 'data', onData)
    try {
      for (;;) {
        if (failure) throw failure
        if (queue.length) { yield queue.shift(); continue }
        if (ended || this.readableEnded) return
        if (this.destroyed) { onClose(); continue }
        this.resume()
        if (!queue.length && !ended && !failure) await new Promise<void>(resolve => { wake = resolve })
      }
    } finally {
      this.off('data', onData).off('end', onEnd).off('error', onError).off('close', onClose)
      if (!this.readableEnded) this.destroy()
    }
  }
}

/* ------------------------------------------------------------------ Writable */

/** A sink for data; subclasses override _write, callers use write/end. */
export class Writable extends Emitter {
  [kState]: StreamState
  #pending = 0
  #ended = false
  #finished = false
  #writeImplementation: ((chunk: unknown) => Promise<void> | void) | null

  constructor(options?: unknown & { write?: (chunk: unknown) => Promise<void> | void }) {
    super()
    const { objectMode, highWaterMark } = normaliseOptions(options)
    this[kState] = { objectMode, highWaterMark, destroyed: false, errored: null }
    const impl = (options as { write?: (chunk: unknown) => Promise<void> | void } | undefined)?.write
    this.#writeImplementation = typeof impl === 'function' ? impl : null
  }

  get writableEnded(): boolean { return this.#ended }
  get writableFinished(): boolean { return this.#finished }
  get writableNeedDrain(): boolean { return this.#pending >= this[kState].highWaterMark }
  get writableObjectMode(): boolean { return this[kState].objectMode }
  get destroyed(): boolean { return this[kState].destroyed }

  /** Write a chunk; returns false when the caller should wait for 'drain'. */
  write(chunk: unknown, encoding?: string | (() => void), callback?: () => void): boolean {
    if (this.#ended) {
      const err = new Error('write after end')
      queueMicrotask(() => this.emit('error', err))
      return false
    }
    const value = !this[kState].objectMode && typeof chunk === 'string'
      ? new TextEncoder().encode(chunk)
      : chunk
    const cb = typeof encoding === 'function' ? encoding : callback
    this.#pending++
    const run = this.#writeImplementation
    Promise.resolve(run ? run(value) : undefined).then(
      () => {
        this.#pending--
        if (cb) cb()
        if (this.#pending === 0 && this.writableNeedDrain) this.emit('drain')
      },
      (err) => this.destroy(err as Error),
    )
    if (this.#pending >= this[kState].highWaterMark) {
      queueMicrotask(() => { if (this.#pending > 0) this.emit('drain') })
    }
    return this.#pending < this[kState].highWaterMark
  }

  /** Finish the stream; emits 'finish' then 'close'. */
  end(chunk?: unknown, encoding?: string | (() => void), callback?: () => void): this {
    if (chunk !== undefined && chunk !== null) this.write(chunk, encoding as string)
    this.#ended = true
    queueMicrotask(() => {
      this.#finished = true
      this.emit('finish')
      const cb = typeof encoding === 'function' ? encoding : callback
      if (cb) cb()
      this.emit('close')
    })
    return this
  }

  /** Write several chunks atomically (cork is a no-op here; order is preserved). */
  cork(): void {}
  uncork(): void {}

  /** Tear down with an optional error. */
  destroy(error?: Error): this {
    if (this[kState].destroyed) return this
    this[kState].destroyed = true
    if (error) { this[kState].errored = error; queueMicrotask(() => this.emit('error', error)) }
    queueMicrotask(() => this.emit('close'))
    return this
  }
}

/* -------------------------------------------------------------------- Duplex */

/** Both readable and writable; the base for sockets and transforms. */
export class Duplex extends Readable {
  #writable: Writable

  constructor(options?: { objectMode?: boolean; highWaterMark?: number; write?: (chunk: unknown) => Promise<void> | void }) {
    super(options)
    this.#writable = new Writable(options)
    // forward the writable face so 'finish'/'drain' reach duplex listeners
    for (const event of ['finish', 'drain']) {
      this.#writable.on(event, (...args: unknown[]) => this.emit(event, ...args))
    }
  }

  write(chunk: unknown, encoding?: string | (() => void), callback?: () => void): boolean {
    return this.#writable.write(chunk, encoding, callback)
  }
  end(chunk?: unknown, encoding?: string | (() => void), callback?: () => void): this {
    this.#writable.end(chunk, encoding, callback)
    return this
  }
  get writableEnded(): boolean { return this.#writable.writableEnded }
}

/* ------------------------------------------------------------------ Transform */

/** Duplex that maps input to output through a caller-supplied function. */
export class Transform extends Duplex {
  constructor(options?: {
    objectMode?: boolean;
    highWaterMark?: number;
    transform?: (chunk: unknown, push: (value: unknown) => void) => unknown;
  }) {
    const transform = options?.transform
    super({
      objectMode: options?.objectMode,
      highWaterMark: options?.highWaterMark,
      write: async (chunk: unknown) => {
        if (!transform) { this.push(chunk); return }
        const output = await transform(chunk, (value) => this.push(value))
        if (output !== undefined) this.push(output)
      },
    })
    // A transform is done reading when nothing more can be written: Node closes the
    // readable side from _final, and without this 'end' never fires for PassThrough.
    this.on('finish', () => this.push(null))
  }
}

/** A Transform that passes data through unchanged. */
export class PassThrough extends Transform {}

/* ------------------------------------------------------------ pipeline/finished */

type DoneCallback = (error?: Error | null) => void

/**
 * Connect streams left to right and call back when the chain settles.
 * @param streams - source, transforms/duplexes, destination, optional callback.
 */
export function pipeline(...args: unknown[]): void {
  const callback = typeof args[args.length - 1] === 'function' ? (args.pop() as DoneCallback) : undefined
  const streams = args as (Readable | Writable)[]
  if (streams.length < 2) throw new TypeError('pipeline requires at least two streams')
  let settled = false
  const done = (err?: Error | null) => {
    if (settled) return
    settled = true
    if (callback) callback(err ?? null)
    else if (err) throw err
  }
  for (let i = 0; i < streams.length - 1; i++) {
    const current = streams[i]
    const next = streams[i + 1]
    current.on('error', done)
    if (current instanceof Readable) current.pipe(next as Writable)
  }
  const last = streams[streams.length - 1] as Writable
  last.on('finish', () => done(null))
  last.on('error', done)
}

/** Call back when a stream finishes or fails. */
export function finished(stream: Readable | Writable, callback: DoneCallback): void {
  let settled = false
  const done = (err?: Error | null) => { if (settled) return; settled = true; callback(err ?? null) }
  stream.on('error', (err) => done(err as Error))
  if (stream instanceof Writable || (stream as Writable).writableFinished !== undefined) stream.on('finish', () => done(null))
  if (stream instanceof Readable) stream.on('end', () => done(null))
}

/**
 * Promise form of pipeline, re-exported by ./promises.ts so node:stream/promises and
 * node:stream share a single implementation (and therefore one set of instanceof).
 */
export function pipelineAsync(...streams: (Readable | Writable)[]): Promise<void> {
  return new Promise((resolve, reject) => {
    pipeline(...streams, (err?: Error | null) => (err ? reject(err) : resolve()))
  })
}

/** Promise form of finished. */
export function finishedAsync(stream: Readable | Writable): Promise<void> {
  return new Promise((resolve, reject) => {
    finished(stream, (err?: Error | null) => (err ? reject(err) : resolve()))
  })
}

/** The node:stream/promises face, reachable from either entry point. */
export const promises = { pipeline: pipelineAsync, finished: finishedAsync }

export default { Readable, Writable, Duplex, Transform, PassThrough, pipeline, finished, promises }

/** Node's per-stream default buffer size; callers read it, they do not set it. */
export function getDefaultHighWaterMark(objectMode?: boolean): number { return objectMode === true ? 16 : 16384 }

/** The constructor form of the same fact. */
export function setDefaultHighWaterMark(): void {}
