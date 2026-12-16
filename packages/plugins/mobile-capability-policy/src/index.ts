import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { toolCapabilityDenial } from './policy.ts'

/** Stop unsupported tools even when old sessions or custom presets expose their schemas. */
export const name = 'mobile-capability-policy'
/** A root guard also applies to descendant Agent and preset scopes. */
export const inject = ['tools']
/** Register at the final monotonic execution boundary so other policy cannot re-allow a denial. */
export function apply(ctx: Context): void {
  ctx.tools.guard(exec => toolCapabilityDenial(exec.name, exec.arguments))
}
