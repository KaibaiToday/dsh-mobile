/** Engine-level globals the QuickJS host must supply.
 *
 * This file deliberately has **no imports**: it runs before any module loader,
 * bundler, or Node compatibility layer exists. Everything here is pure JS so the
 * same file executes on bare QuickJS, on txiki.js, and on desktop Node (the
 * differential tests rely on that).
 *
 * Rule: install only what is missing. txiki.js already provides fetch, timers,
 * WebSocket, Crypto and Streams; overwriting them would silently change behaviour
 * between the two hosts.
 */

/** Timer source; the engine either has one or the host injects one. */
export interface TimerSource {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** Entropy source the host must provide; there is no safe fallback. */
export interface EntropySource {
  /** Fill the buffer with cryptographically strong random bytes. */
  readonly randomBytes: (length: number) => Uint8Array
}

export interface InstallOptions {
  /** Required for crypto.getRandomValues and crypto.randomUUID. */
  readonly entropy?: EntropySource
  /** Timer source. Bare QuickJS has no setTimeout; txiki.js and Node do. */
  readonly timers?: TimerSource
  /**
   * Buffer implementation to expose as the global. Over a hundred staged plugin
   * files reference bare `Buffer` at module scope, so any boot path that skips
   * this crashes while the bundle evaluates. The runtime cannot import a host
   * package (layering), so the caller passes the implementation in.
   */
  readonly buffer?: unknown
  /** Overwrite globals even when the engine already has them (tests only). */
  readonly force?: boolean
}

export interface GlobalsReport {
  readonly installed: string[]
  readonly kept: string[]
  readonly missingEntropy: boolean
}

type AnyGlobal = Record<string, unknown>

// Resolved at install time: the engine's own timers, or the injected ones.
let timerSource: TimerSource | undefined

function requireTimers(): TimerSource {
  if (!timerSource) {
    throw new Error('this global needs a timer source: pass installEngineGlobals({ timers })')
  }
  return timerSource
}

const g = globalThis as unknown as AnyGlobal

function has(name: string): boolean {
  return typeof g[name] !== 'undefined'
}

/** Define a global even when the engine exposes it as a getter (Node's `crypto`). */
function defineGlobal(name: string, value: unknown): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(g, name)
  if (descriptor && descriptor.configurable === false) return false
  Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false })
  return true
}

/* ------------------------------------------------------------------ EventTarget */

class HostEvent {
  readonly type: string
  readonly target: unknown = null
  readonly currentTarget: unknown = null
  defaultPrevented = false
  readonly isTrusted = false
  #cancelable: boolean
  constructor(type: string, init: { cancelable?: boolean } = {}) {
    this.type = type
    this.#cancelable = init.cancelable === true
  }
  get cancelable(): boolean { return this.#cancelable }
  preventDefault(): void { if (this.#cancelable) this.defaultPrevented = true }
  stopPropagation(): void {}
  stopImmediatePropagation(): void {}
}

interface ListenerRecord { fn: (event: HostEvent) => void; once: boolean }

class HostEventTarget {
  #listeners = new Map<string, ListenerRecord[]>()
  addEventListener(type: string, fn: unknown, options?: { once?: boolean } | boolean): void {
    if (typeof fn !== 'function' && (typeof fn !== 'object' || fn === null)) return
    const call = (typeof fn === 'function' ? fn : (fn as { handleEvent: (e: HostEvent) => void }).handleEvent) as (e: HostEvent) => void
    const once = typeof options === 'object' && options !== null && options.once === true
    const list = this.#listeners.get(type) ?? []
    if (list.some((r) => r.fn === call)) return
    list.push({ fn: call, once })
    this.#listeners.set(type, list)
  }
  removeEventListener(type: string, fn: unknown): void {
    const list = this.#listeners.get(type)
    if (!list) return
    const keep = list.filter((r) => r.fn !== fn)
    if (keep.length === 0) this.#listeners.delete(type)
    else this.#listeners.set(type, keep)
  }
  dispatchEvent(event: HostEvent): boolean {
    const list = this.#listeners.get(event.type)
    if (!list || list.length === 0) return true
    for (const record of [...list]) {
      if (record.once) this.removeEventListener(event.type, record.fn)
      record.fn.call(this, event)
    }
    return !event.defaultPrevented
  }
}

/* --------------------------------------------------------------------- Abort */

function abortError(message = 'This operation was aborted'): Error {
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

const ABORT = Symbol('abort')

class HostAbortSignal extends HostEventTarget {
  #aborted = false
  #reason: unknown = undefined
  #onabort: ((event: HostEvent) => void) | null = null
  static abort(reason?: unknown): HostAbortSignal {
    const signal = new HostAbortSignal()
    signal[ABORT](reason ?? abortError())
    return signal
  }
  static timeout(ms: number): HostAbortSignal {
    const signal = new HostAbortSignal()
    const timers = requireTimers()
    const timer = timers.setTimeout(() => {
      const err = new Error('The operation timed out.')
      err.name = 'TimeoutError'
      signal[ABORT](err)
    }, ms)
    const unref = (timer as unknown as { unref?: () => void }).unref
    if (typeof unref === 'function') unref.call(timer)
    signal.addEventListener('abort', () => timers.clearTimeout(timer))
    return signal
  }
  static any(signals: HostAbortSignal[]): HostAbortSignal {
    const composite = new HostAbortSignal()
    for (const signal of signals) {
      if (signal.aborted) { composite[ABORT](signal.reason); break }
      signal.addEventListener('abort', () => composite[ABORT](signal.reason), { once: true })
    }
    return composite
  }
  get aborted(): boolean { return this.#aborted }
  get reason(): unknown { return this.#reason }
  get onabort(): ((event: HostEvent) => void) | null { return this.#onabort }
  set onabort(fn: ((event: HostEvent) => void) | null) { this.#onabort = fn }
  throwIfAborted(): void { if (this.#aborted) throw this.#reason }
  [ABORT](reason: unknown): void {
    if (this.#aborted) return
    this.#aborted = true
    this.#reason = reason
    const event = new HostEvent('abort')
    if (this.#onabort) this.#onabort.call(this, event)
    this.dispatchEvent(event)
  }
}

class HostAbortController {
  readonly signal: HostAbortSignal = new HostAbortSignal()
  abort(reason?: unknown): void {
    (this.signal as unknown as { [ABORT](r: unknown): void })[ABORT](reason ?? abortError())
  }
}

/* ------------------------------------------------------------------ TextCodec */

class HostTextEncoder {
  readonly encoding = 'utf-8'
  encode(input = ''): Uint8Array {
    const text = String(input)
    const out: number[] = []
    for (let i = 0; i < text.length; i++) {
      let code = text.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        const low = text.charCodeAt(i + 1)
        if (low >= 0xdc00 && low <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00)
          i++
        }
      }
      if (code < 0x80) out.push(code)
      else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
      else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
    return Uint8Array.from(out)
  }
}

class HostTextDecoder {
  readonly encoding: string
  #fatal: boolean
  constructor(label = 'utf-8', options: { fatal?: boolean } = {}) {
    const normalized = String(label).toLowerCase()
    if (normalized !== 'utf-8' && normalized !== 'utf8') throw new RangeError('only utf-8 is supported')
    this.encoding = 'utf-8'
    this.#fatal = options.fatal === true
  }
  decode(input?: ArrayBufferView | ArrayBuffer | null): string {
    if (input === undefined || input === null) return ''
    const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer as ArrayBuffer, input.byteOffset, input.byteLength)
    let out = ''
    for (let i = 0; i < bytes.length; ) {
      const byte = bytes[i]
      let code = 0
      let size = 0
      if (byte < 0x80) { code = byte; size = 1 }
      else if ((byte & 0xe0) === 0xc0) { code = byte & 0x1f; size = 2 }
      else if ((byte & 0xf0) === 0xe0) { code = byte & 0x0f; size = 3 }
      else if ((byte & 0xf8) === 0xf0) { code = byte & 0x07; size = 4 }
      else { if (this.#fatal) throw new TypeError('invalid utf-8'); out += '\ufffd'; i++; continue }
      if (i + size > bytes.length) { if (this.#fatal) throw new TypeError('truncated utf-8'); out += '\ufffd'; break }
      for (let k = 1; k < size; k++) {
        const next = bytes[i + k]
        if ((next & 0xc0) !== 0x80) { code = -1; break }
        code = (code << 6) | (next & 0x3f)
      }
      if (code < 0) { if (this.#fatal) throw new TypeError('invalid utf-8'); out += '\ufffd'; i++; continue }
      if (code > 0xffff) {
        code -= 0x10000
        out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff))
      } else out += String.fromCharCode(code)
      i += size
    }
    return out
  }
}

/* ----------------------------------------------------------------------- URL */

class HostURLSearchParams {
  #entries: [string, string][] = []
  constructor(init?: string | Record<string, string> | Iterable<[string, string]>) {
    if (typeof init === 'string') {
      const text = init.startsWith('?') ? init.slice(1) : init
      if (text.length > 0) for (const pair of text.split('&')) {
        if (pair === '') continue
        const eq = pair.indexOf('=')
        const rawKey = eq < 0 ? pair : pair.slice(0, eq)
        const rawValue = eq < 0 ? '' : pair.slice(eq + 1)
        this.#entries.push([decodeURIComponent(rawKey.replace(/\+/g, ' ')), decodeURIComponent(rawValue.replace(/\+/g, ' '))])
      }
    } else if (init && typeof (init as Iterable<[string, string]>)[Symbol.iterator] === 'function') {
      for (const [key, value] of init as Iterable<[string, string]>) this.#entries.push([String(key), String(value)])
    } else if (init) {
      for (const key of Object.keys(init as Record<string, string>)) this.#entries.push([key, String((init as Record<string, string>)[key])])
    }
  }
  get size(): number { return this.#entries.length }
  append(key: string, value: string): void { this.#entries.push([String(key), String(value)]) }
  delete(key: string): void { this.#entries = this.#entries.filter(([k]) => k !== key) }
  get(key: string): string | null { const found = this.#entries.find(([k]) => k === key); return found ? found[1] : null }
  getAll(key: string): string[] { return this.#entries.filter(([k]) => k === key).map(([, v]) => v) }
  has(key: string): boolean { return this.#entries.some(([k]) => k === key) }
  set(key: string, value: string): void {
    const index = this.#entries.findIndex(([k]) => k === key)
    if (index < 0) this.#entries.push([String(key), String(value)])
    else this.#entries[index] = [String(key), String(value)]
  }
  sort(): void { this.#entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) }
  forEach(fn: (value: string, key: string, params: HostURLSearchParams) => void, thisArg?: unknown): void {
    for (const [key, value] of this.#entries) fn.call(thisArg, value, key, this)
  }
  *keys(): IterableIterator<string> { for (const [k] of this.#entries) yield k }
  *values(): IterableIterator<string> { for (const [, v] of this.#entries) yield v }
  *entries(): IterableIterator<[string, string]> { for (const entry of this.#entries) yield [entry[0], entry[1]] }
  [Symbol.iterator](): IterableIterator<[string, string]> { return this.entries() }
  toString(): string {
    return this.#entries
      .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
      .join('&')
  }
}

const URL_PATTERN = /^([a-zA-Z][a-zA-Z0-9+.-]*:)(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/

class HostURL {
  /** Module resolution probes absolute targets without throwing on relative paths. */
  static canParse(input: string, base?: string): boolean {
    try { new HostURL(input, base); return true } catch { return false }
  }
  #protocol = ':'
  #host = ''
  #pathname = '/'
  #search = ''
  #hash = ''
  #params: HostURLSearchParams | null = null
  constructor(input: string, base?: string) {
    let text = String(input)
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) {
      if (base === undefined) throw new TypeError('Invalid URL: ' + text)
      text = new HostURL(base).resolve(text)
    }
    const match = URL_PATTERN.exec(text)
    if (!match) throw new TypeError('Invalid URL: ' + text)
    this.#protocol = match[1].toLowerCase()
    this.#host = match[2] ?? ''
    const path = match[3] ?? ''
    this.#pathname = path === '' ? (this.#host ? '/' : '') : normalizePath(path)
    this.#search = match[4] === undefined ? '' : '?' + match[4]
    this.#hash = match[5] === undefined ? '' : '#' + match[5]
  }
  resolve(relative: string): string {
    if (relative.startsWith('/')) return this.#protocol + '//' + this.#host + normalizePath(relative)
    const basePath = this.#pathname.slice(0, this.#pathname.lastIndexOf('/') + 1)
    return this.#protocol + '//' + this.#host + normalizePath(basePath + relative)
  }
  get protocol(): string { return this.#protocol }
  get host(): string { return this.#host }
  get hostname(): string { return this.#host.replace(/:\d+$/, '') }
  get port(): string { const m = /:(\d+)$/.exec(this.#host); return m ? m[1] : '' }
  get pathname(): string { return this.#pathname }
  set pathname(value: string) {
    // The npm resolver walks package scopes by mutating a file URL's pathname.
    // Preserve existing escapes while encoding characters that would start a query
    // or fragment; those fields belong to the original URL and must stay intact.
    const encoded = encodeURI(String(value)).replace(/%25([0-9a-f]{2})/gi, '%$1').replace(/\?/g, '%3F').replace(/#/g, '%23')
    this.#pathname = normalizePath(encoded)
  }
  get search(): string { return this.#search }
  get hash(): string { return this.#hash }
  get origin(): string { return this.#protocol + '//' + this.#host }
  get searchParams(): HostURLSearchParams {
    if (!this.#params) this.#params = new HostURLSearchParams(this.#search)
    return this.#params
  }
  get href(): string {
    const query = this.#params && this.#params.toString().length > 0 ? '?' + this.#params.toString() : this.#search
    return this.#protocol + '//' + this.#host + this.#pathname + query + this.#hash
  }
  toString(): string { return this.href }
  toJSON(): string { return this.href }
}

function normalizePath(input: string): string {
  const segments = input.split('/')
  const out: string[] = []
  for (const segment of segments) {
    if (segment === '.' || segment === '') continue
    if (segment === '..') { if (out.length > 0) out.pop(); continue }
    out.push(segment)
  }
  const trailing = input.endsWith('/') || input.endsWith('/.') || input.endsWith('/..')
  return '/' + out.join('/') + (trailing && out.length > 0 ? '/' : '')
}

/* ------------------------------------------------------------ structuredClone */

function hostStructuredClone<T>(value: T): T {
  const seen = new Map<unknown, unknown>()
  const clone = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') {
      if (typeof input === 'function') throw new Error('function is not cloneable')
      return input
    }
    if (seen.has(input)) return seen.get(input)
    if (input instanceof Date) return new Date(input.getTime())
    if (input instanceof RegExp) return new RegExp(input.source, input.flags)
    if (input instanceof ArrayBuffer) return input.slice(0)
    if (ArrayBuffer.isView(input)) {
      const view = input as ArrayBufferView
      const buffer = (view.buffer as ArrayBuffer).slice(view.byteOffset, view.byteOffset + view.byteLength)
      return new (view.constructor as new (b: ArrayBuffer) => unknown)(buffer)
    }
    if (input instanceof Map) {
      const out = new Map()
      seen.set(input, out)
      for (const [k, v] of input) out.set(clone(k), clone(v))
      return out
    }
    if (input instanceof Set) {
      const out = new Set()
      seen.set(input, out)
      for (const v of input) out.add(clone(v))
      return out
    }
    if (Array.isArray(input)) {
      const out: unknown[] = []
      seen.set(input, out)
      for (const v of input) out.push(clone(v))
      return out
    }
    const out: Record<string, unknown> = {}
    seen.set(input, out)
    for (const key of Object.keys(input as Record<string, unknown>)) out[key] = clone((input as Record<string, unknown>)[key])
    return out
  }
  return clone(value) as T
}

/* -------------------------------------------------------------------- crypto */

function makeCrypto(entropy: EntropySource | undefined): { getRandomValues: (a: ArrayBufferView) => ArrayBufferView; randomUUID: () => string } {
  const fill = (view: ArrayBufferView): void => {
    if (!entropy) throw new Error('crypto: no entropy source installed (pass installEngineGlobals({ entropy }))')
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
    const random = entropy.randomBytes(bytes.length)
    bytes.set(random.subarray(0, bytes.length))
  }
  return {
    getRandomValues(view: ArrayBufferView): ArrayBufferView { fill(view); return view },
    randomUUID(): string {
      const bytes = new Uint8Array(16)
      fill(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
      return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
    },
  }
}

/* --------------------------------------------------------------------- install */

const REGISTRY: [string, () => unknown][] = [
  ['Event', () => HostEvent],
  ['EventTarget', () => HostEventTarget],
  ['AbortController', () => HostAbortController],
  ['AbortSignal', () => HostAbortSignal],
  ['TextEncoder', () => HostTextEncoder],
  ['TextDecoder', () => HostTextDecoder],
  ['URL', () => HostURL],
  ['URLSearchParams', () => HostURLSearchParams],
  ['structuredClone', () => hostStructuredClone],
]

/**
 * Install missing engine globals without touching ones the host already has.
 * @param options - entropy source for crypto, and a test-only force flag.
 * @returns which globals were installed, kept, and whether entropy was absent.
 */
export function installEngineGlobals(options: InstallOptions = {}): GlobalsReport {
  // Upstream identifies realm intrinsics by comparing Function.prototype.toString exactly
  // ('function Object() { [native code] }'); QuickJS-ng formats native functions across three
  // lines, so every plain object looks exotic and tool schema compilation is rejected. This
  // has to be installed by whichever entry installs globals, not only by installNodeGlobals.
  installNativeFunctionFormat()
  const engineTimer = (globalThis as unknown as { setTimeout?: unknown }).setTimeout
  timerSource = options.timers
    ?? (typeof engineTimer === 'function'
      ? {
          setTimeout: (fn: () => void, ms: number) => (engineTimer as (f: () => void, m: number) => unknown).call(globalThis, fn, ms),
          clearTimeout: (handle: unknown) => (globalThis as unknown as { clearTimeout(h: unknown): void }).clearTimeout(handle),
        }
      : undefined)
  const installed: string[] = []
  const kept: string[] = []
  for (const [name, factory] of REGISTRY) {
    if (has(name) && options.force !== true) { kept.push(name); continue }
    defineGlobal(name, factory())
    installed.push(name)
  }
  // Buffer is caller-supplied rather than factory-built: the implementation lives
  // in @dshm/host-buffer, a layer above this package, so it arrives as an option.
  if (options.buffer !== undefined) {
    if (has('Buffer') && options.force !== true) kept.push('Buffer')
    else { defineGlobal('Buffer', options.buffer); installed.push('Buffer') }
  }
  const existing = g.crypto as { getRandomValues?: unknown } | undefined
  if (!existing || typeof existing.getRandomValues !== 'function' || options.force === true) {
    if (defineGlobal('crypto', makeCrypto(options.entropy))) installed.push('crypto')
    else kept.push('crypto') // engines that expose crypto as a non-configurable accessor
  } else kept.push('crypto')
  return { installed, kept, missingEntropy: options.entropy === undefined }
}

/** Names this module can provide; used by the smoke test and by feature reports. */
export const PROVIDED_GLOBALS = [
  'Event', 'EventTarget', 'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder',
  'URL', 'URLSearchParams', 'structuredClone', 'crypto',
  'setImmediate', 'clearImmediate', 'queueMicrotask', 'Buffer',
] as const

/**
 * Install the remaining Node-shaped globals the engine does not provide.
 *
 * Two of these are load-bearing rather than cosmetic: Cordis defers work with
 * setImmediate (a missing one leaves promises that never settle), and a lot of Node
 * code reaches for the global Buffer rather than importing it.
 *
 * @param options - host capabilities; Buffer needs no capability of its own.
 */
/**
 * Node formats native functions on one line: `function Object() { [native code] }`.
 * QuickJS-ng emits the same body across three lines, and upstream code compares the
 * string exactly to decide whether a value has a realm-intrinsic prototype (the
 * plain-JSON-record test used by tool schema compilation). Without this, every plain
 * object looks exotic and tool definitions are rejected.
 */
function installNativeFunctionFormat(): void {
  const current = Function.prototype.toString as (() => string) & { __dshmNodeFormat?: true }
  // installNodeGlobals may run more than once (engine bootstrap plus a host reload);
  // wrapping repeatedly would nest the call chain and overflow on deep stacks.
  if (current.__dshmNodeFormat === true) return
  const original = current
  const NATIVE = /\{\s*\[native code\]\s*\}/
  const patched = function toString(this: Function): string {
    const text = original.call(this)
    return NATIVE.test(text) ? text.replace(NATIVE, '{ [native code] }') : text
  }
  Object.defineProperty(patched, 'name', { value: 'toString', configurable: true })
  ;(patched as unknown as { __dshmNodeFormat?: true }).__dshmNodeFormat = true
  Object.defineProperty(Function.prototype, 'toString', {
    value: patched,
    writable: true,
    configurable: true,
    enumerable: false,
  })
}

/**
 * QuickJS-ng ships without ICU, so \`Intl\` does not exist at all while upstream code
 * builds an \`Intl.Segmenter\` at module scope for grapheme-safe truncation. Provide the
 * grapheme granularity the harness actually uses; formatting APIs stay absent so a
 * caller that needs real locale data fails loudly instead of silently misformatting.
 */
function installIntlSegmenter(): void {
  const scope = globalThis as unknown as { Intl?: Record<string, unknown> }
  if (scope.Intl === undefined) scope.Intl = {}
  if (typeof scope.Intl.Segmenter === 'function') return

  const isExtender = (code: number): boolean =>
    (code >= 0x0300 && code <= 0x036f) || (code >= 0x1ab0 && code <= 0x1aff) ||
    (code >= 0x1dc0 && code <= 0x1dff) || (code >= 0x20d0 && code <= 0x20ff) ||
    (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xfe20 && code <= 0xfe2f) ||
    (code >= 0x1f3fb && code <= 0x1f3ff) || (code >= 0x0e31 && code <= 0x0e3a)

  class Segmenter {
    readonly granularity: string
    constructor(_locales?: unknown, options?: { granularity?: string }) {
      this.granularity = options?.granularity ?? 'grapheme'
    }
    segment(input: string): Iterable<{ segment: string; index: number; input: string }> {
      const text = String(input)
      const parts: { segment: string; index: number; input: string }[] = []
      let current = ''
      let start = 0
      let offset = 0
      let previous = 0
      for (const character of text) {
        const code = character.codePointAt(0) ?? 0
        const continues = current !== '' &&
          (isExtender(code) || previous === 0x200d || code === 0x200d || previous === 0x0d && code === 0x0a)
        if (current !== '' && !continues) {
          parts.push({ segment: current, index: start, input: text })
          current = ''
        }
        if (current === '') start = offset
        current += character
        previous = code
        offset += character.length
      }
      if (current !== '') parts.push({ segment: current, index: start, input: text })
      return parts
    }
  }

  scope.Intl.Segmenter = Segmenter
}

/** Add the handle shape used by Node libraries without replacing txiki's timer scheduler. */
function installTimerHandles(): void {
  if (typeof g.tjs !== 'object' || g.tjs === null) return
  for (const name of ['setTimeout', 'setInterval']) {
    if (typeof g[name] !== 'function') continue
    const schedule = g[name] as ((...args: unknown[]) => unknown) & { __dshmTimerHandles?: true }
    if (schedule.__dshmTimerHandles) continue
    const wrapped = (...args: unknown[]): unknown => {
      const id = schedule.apply(globalThis, args)
      if (typeof id !== 'number') return id
      // txiki exposes no libuv ref/unref operation for timer IDs. Keep scheduling
      // unchanged, but let Node callers safely use the advisory handle methods.
      const handle = {
        ref() { return handle },
        unref() { return handle },
        [Symbol.toPrimitive]() { return id },
      }
      return handle
    }
    Object.defineProperty(wrapped, '__dshmTimerHandles', { value: true })
    defineGlobal(name, wrapped)
  }
}

export function installNodeGlobals(options: { buffer?: unknown } = {}): void {
  installTimerHandles()
  installNativeFunctionFormat()
  installIntlSegmenter()
  const scope = globalThis as unknown as Record<string, unknown>
  // Dependencies written for the browser/Node dual build reference a bare `global`.
  // Pointing it at the shared global object is what Node does implicitly.
  scope.global ??= globalThis
  if (typeof scope.setImmediate !== 'function') {
    // Node's setImmediate runs after the current I/O turn; a microtask is the closest
    // equivalent available without a loop hook, and preserves the 'defer, don't block'
    // contract callers rely on.
    scope.setImmediate = (fn: (...args: unknown[]) => void, ...args: unknown[]): number => {
      queueMicrotask(() => fn(...args))
      return 0
    }
    scope.clearImmediate = (): void => {}
  }
  if (typeof scope.queueMicrotask !== 'function') {
    scope.queueMicrotask = (fn: () => void): void => { void Promise.resolve().then(fn) }
  }
  if (scope.Buffer === undefined && options.buffer !== undefined) {
    scope.Buffer = options.buffer
  }
}

/**
 * Install a pure-JS Intl implementation.
 *
 * QuickJS-ng ships without ICU, so \`Intl\` is absent, and \`@js-temporal/polyfill\` — used by
 * the harness for wall-clock scheduling — needs a real \`Intl.DateTimeFormat\` with
 * time-zone support while its module evaluates. The formatjs packages are the reference
 * polyfill and carry their own time-zone data, so no native ICU is required. The
 * grapheme-only \`Intl.Segmenter\` fallback stays available for engines where the full
 * polyfill cannot load.
 *
 * Two things the polyfills alone do not provide, both load-bearing for upstream:
 *  - **locale data**: the `polyfill-force` modules ship with an empty locale table, so
 *    `new Intl.DateTimeFormat('en-US', …)` throws `Missing locale data for` until
 *    `locale-data/en.js` is loaded as well (`dsh-time-context` builds such a formatter
 *    at startup, with `timeZoneName: 'longOffset'`);
 *  - **a default time zone**: without ICU the polyfill cannot guess one, and
 *    `resolvedOptions().timeZone` stays undefined. `__setDefaultTimeZone` fixes that.
 *
 * @param options - the time zone to default to (the native shell passes the device's
 * zone via `TZ`; without one the polyfill defaults to UTC rather than staying undefined).
 */
export async function installIntl(options: { timeZone?: string } = {}): Promise<void> {
  try {
    // Order is a dependency chain, not a list: each formatter's constructor reaches for
    // the ones before it (DateTimeFormat builds NumberFormat internally, NumberFormat
    // calls PluralRules), so a missing predecessor fails the next `new` with
    // QuickJS's bare "not a function".
    await import('@formatjs/intl-getcanonicallocales/polyfill-force.js')
    await import('@formatjs/intl-locale/polyfill-force.js')
    await import('@formatjs/intl-pluralrules/polyfill-force.js')
    await import('@formatjs/intl-pluralrules/locale-data/en.js')
    await import('@formatjs/intl-listformat/polyfill-force.js')
    await import('@formatjs/intl-listformat/locale-data/en.js')
    await import('@formatjs/intl-numberformat/polyfill-force.js')
    await import('@formatjs/intl-numberformat/locale-data/en.js')
    await import('@formatjs/intl-datetimeformat/polyfill-force.js')
    await import('@formatjs/intl-datetimeformat/locale-data/en.js')
    await import('@formatjs/intl-datetimeformat/add-all-tz.js')
    await import('@formatjs/intl-durationformat/polyfill-force.js')
    // The default has to be set after the DateTimeFormat polyfill installs it; the
    // timezone table itself comes from add-all-tz, so this order is not interchangeable.
    const DateTimeFormat = (globalThis as unknown as { Intl?: { DateTimeFormat?: { __setDefaultTimeZone?: (tz: string) => void } } }).Intl?.DateTimeFormat
    if (typeof DateTimeFormat?.__setDefaultTimeZone === 'function') {
      DateTimeFormat.__setDefaultTimeZone(options.timeZone || 'UTC')
    }
  } catch (error) {
    // Without the polyfill the Segmenter fallback still serves grapheme splitting, and a
    // caller needing real locale data fails at its own call site.
    console.log('[intl] polyfill unavailable: ' + (error as Error).message)
    installIntlSegmenter()
  }
}
