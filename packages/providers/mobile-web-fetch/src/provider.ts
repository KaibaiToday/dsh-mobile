import { WebError } from '@deepseek-ai/dsh-web'
import type { WebFetchProvider, WebFetchRequest, WebFetchResult } from '@deepseek-ai/dsh-web'

/** Keep existing configured fetch selections valid when replacing the desktop transport. */
export const LOCAL_FETCH_PROVIDER_ID = 'http'
/** Identify anonymous product requests without impersonating a browser. */
export const DEFAULT_USER_AGENT = 'deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)'
/** Bound bytes retained by this provider and decoded text; native transport buffering is a separate capability. */
export interface FetchLimits {
  maxResponseBytes: number
  maxBodyChars: number
  timeoutMs: number
  maxRedirects: number
  userAgent: string
}
/** Supply defaults even for direct construction outside the Cordis config loader. */
export function resolveLimits(config: Partial<FetchLimits> = {}): FetchLimits {
  const limits = { maxResponseBytes: 5_000_000, maxBodyChars: 100_000, timeoutMs: 30_000, maxRedirects: 5, userAgent: DEFAULT_USER_AGENT, ...config }
  for (const key of ['maxResponseBytes', 'maxBodyChars', 'timeoutMs'] as const) {
    if (!Number.isFinite(limits[key]) || limits[key] <= 0) throw new Error('mobile-web-fetch: invalid ' + key)
  }
  if (limits.timeoutMs > 2_147_483_647) throw new Error('mobile-web-fetch: timeoutMs exceeds timer range')
  if (!Number.isInteger(limits.maxRedirects) || limits.maxRedirects < 0) throw new Error('mobile-web-fetch: invalid maxRedirects')
  return limits
}

function checkedUrl(input: string): URL {
  if (input.length > 2048) throw new WebError('URL exceeds 2048 characters', 'WEB_INVALID_URL')
  let url: URL
  try { url = new URL(input) } catch (cause) { throw new WebError('invalid URL: ' + input, 'WEB_INVALID_URL', { cause }) }
  if (!['http:', 'https:'].includes(url.protocol)) throw new WebError('only HTTP(S) URLs are supported', 'WEB_INVALID_URL')
  if (url.username || url.password) throw new WebError('credentials in URLs are not allowed', 'WEB_BLOCKED_URL')
  return url
}

function textFormat(header: string | null): { kind: 'html' | 'text'; decoder: TextDecoder } {
  const mime = (header ?? '').split(';', 1)[0].trim().toLowerCase()
  let kind: 'html' | 'text'
  if (['text/html', 'application/xhtml+xml'].includes(mime)) kind = 'html'
  else if (mime.startsWith('text/') || ['application/json', 'application/xml'].includes(mime) || /\+(json|xml)$/.test(mime)) kind = 'text'
  else throw new WebError('unsupported content type: ' + (header ?? 'unknown'), 'WEB_UNSUPPORTED_CONTENT_TYPE')
  const label = /;\s*charset\s*=\s*"?([^";]+)"?/i.exec(header ?? '')?.[1].trim().toLowerCase() ?? 'utf-8'
  try { return { kind, decoder: new TextDecoder(label) } } catch (cause) {
    const hasUtf8 = label.split(/[\s,]+/).some(part => {
      try { return new TextDecoder(part).encoding === 'utf-8' } catch { return false }
    })
    if (hasUtf8) return { kind, decoder: new TextDecoder('utf-8', { fatal: true }) }
    throw new WebError('unsupported charset: ' + label, 'WEB_UNSUPPORTED_CONTENT_TYPE', { cause })
  }
}

function discard(body: ReadableStream<Uint8Array> | null): void {
  void body?.cancel().catch(() => {})
}

// Racing also bounds a stalled platform operation; the signal still cancels native I/O.
function cancellable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => { signal.removeEventListener('abort', stop); reject(signal.reason) }
    if (signal.aborted) { reject(signal.reason); return }
    signal.addEventListener('abort', stop, { once: true })
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/** Implement the public web seam using the host's native Fetch API. */
export class MobileWebFetchProvider implements WebFetchProvider {
  readonly id = LOCAL_FETCH_PROVIDER_ID
  readonly description = {
    en: 'Free anonymous HTTP(S), including local and intranet addresses. No JavaScript pages, sign-in, or PDFs.',
    zh: '免费匿名 HTTP(S)，可访问本机和内网；不支持 JavaScript 页面、登录或 PDF。',
  }
  private readonly limits: FetchLimits
  private readonly transport: typeof fetch
  constructor(config: Partial<FetchLimits> = {}, transport: typeof fetch = globalThis.fetch) {
    this.limits = resolveLimits(config)
    this.transport = transport
  }
  /** Availability is a local capability check and never sends a probe request. */
  available(): boolean { return typeof this.transport === 'function' }

  /** Keep timeout and caller cancellation active through every hop and body read. */
  async fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
    if (signal?.aborted) throw new WebError('web fetch aborted', 'WEB_ABORTED')
    const controller = new AbortController()
    let timedOut = false
    const cancel = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, this.limits.timeoutMs)
    try {
      return await this.retrieve(checkedUrl(request.url), controller.signal)
    } catch (cause) {
      if (controller.signal.aborted) throw new WebError(timedOut ? 'web fetch timed out' : 'web fetch aborted', timedOut ? 'WEB_FETCH_TIMEOUT' : 'WEB_ABORTED', { cause })
      if (cause instanceof WebError) throw cause
      throw new WebError('web fetch failed: ' + String(cause), 'WEB_PROVIDER_ERROR', { cause })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }

  private async retrieve(initial: URL, signal: AbortSignal): Promise<WebFetchResult> {
    let target = initial
    for (let hop = 0; ; hop++) {
      // txiki's fetch accepts strings; a URL object is not a portable Fetch input there.
      const pending = this.transport(target.href, {
        method: 'GET', redirect: 'manual', credentials: 'omit', signal,
        headers: { 'user-agent': this.limits.userAgent, accept: 'text/html,application/xhtml+xml,text/*;q=0.9,application/json;q=0.8' },
      })
      void pending.then(response => { if (signal.aborted) discard(response.body) }, () => {})
      const response = await cancellable(pending, signal)
      if (response.type === 'opaqueredirect' || response.redirected || (response.url && new URL(response.url).href.replace(/#.*$/, '') !== target.href.replace(/#.*$/, ''))) {
        discard(response.body)
        throw new WebError('transport did not expose a manual response; native manual-redirect transport is required', 'WEB_REDIRECT_BLOCKED')
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        discard(response.body)
        if (hop >= this.limits.maxRedirects) throw new WebError('redirect limit exceeded', 'WEB_REDIRECT_BLOCKED')
        const location = response.headers.get('location')
        if (location === null) throw new WebError('redirect has no Location header', 'WEB_PROVIDER_ERROR')
        let next: URL
        try { next = new URL(location, target) } catch (cause) { throw new WebError('invalid redirect Location', 'WEB_PROVIDER_ERROR', { cause }) }
        const validated = checkedUrl(next.href)
        if (validated.origin !== target.origin) throw new WebError('cross-origin redirect requires a direct request', 'WEB_REDIRECT_BLOCKED')
        target = validated
        continue
      }
      return await this.decode(response, target, signal)
    }
  }

  private async decode(response: Response, target: URL, signal: AbortSignal): Promise<WebFetchResult> {
    let format: ReturnType<typeof textFormat>
    try {
      format = textFormat(response.headers.get('content-type'))
      const length = Number(response.headers.get('content-length'))
      if (Number.isFinite(length) && length > this.limits.maxResponseBytes) throw new WebError('response exceeds byte limit', 'WEB_FETCH_TOO_LARGE')
    } catch (error) { discard(response.body); throw error }
    const parts: Uint8Array[] = []
    let size = 0
    let truncated = false
    const reader = response.body?.getReader()
    try {
      if (reader) for (;;) {
        const chunk = await cancellable(reader.read(), signal)
        if (chunk.done) break
        const keep = Math.min(chunk.value.byteLength, Math.max(0, Math.floor(this.limits.maxResponseBytes - size)))
        parts.push(chunk.value.slice(0, keep))
        size += keep
        if (keep < chunk.value.byteLength) { truncated = true; break }
      }
    } finally {
      if (reader) void reader.cancel().catch(() => {})
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const part of parts) { bytes.set(part, offset); offset += part.length }
    let content: string
    try { content = format.decoder.decode(bytes, { stream: truncated && format.decoder.fatal }) } catch (cause) {
      throw new WebError('response encoding cannot be decoded', 'WEB_UNSUPPORTED_CONTENT_TYPE', { cause })
    }
    if (content.length > this.limits.maxBodyChars) { content = content.slice(0, this.limits.maxBodyChars); truncated = true }
    return { url: target.href, statusCode: response.status, body: { kind: format.kind, content }, truncated }
  }
}
