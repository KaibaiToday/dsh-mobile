import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_USER_AGENT, MobileWebFetchProvider } from './provider.ts'
import type { FetchLimits } from './provider.ts'

export { DEFAULT_USER_AGENT, LOCAL_FETCH_PROVIDER_ID, MobileWebFetchProvider } from './provider.ts'
export type { FetchLimits } from './provider.ts'
/** Expose mobile provenance to Cordis diagnostics. */
export const name = 'mobile-web-fetch'
/** Register against the existing web service rather than replacing its selection rules. */
export const inject = ['web']
/** Retain the desktop provider's configuration surface for row replacement. */
export type Config = Partial<FetchLimits>
/** Apply matching defaults through the public Cordis configuration boundary. */
export const Config: z<Config> = z.object({
  maxResponseBytes: z.number().default(5_000_000),
  maxBodyChars: z.number().default(100_000),
  timeoutMs: z.number().default(30_000),
  maxRedirects: z.number().default(5),
  userAgent: z.string().default(DEFAULT_USER_AGENT),
})
/** Contribute the stable http id while preserving the upstream registry lifecycle. */
export function apply(ctx: Context, config: Config = {}): void {
  ctx.web.registerFetchProvider(new MobileWebFetchProvider(config))
}
