/** Browser half: the mobile layout adjustments that CSS alone cannot do.
 *
 * Mirrors upstream's client-plugin contract (see packages/client/ui-goal/src/client/index.ts):
 *   export const inject = [...]
 *   export function apply(ctx) { ctx.slots.inject('<slot>', () => ctx.slots.register({...})) }
 *
 * Slots used here are upstream's own; we occupy them instead of editing the
 * components that render them. TODO(slot-props): the exact registration payload
 * must be checked against @deepseek-ai/dsh-client-ui-slots before this is wired.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Services this plugin reads; all are upstream client services. */
export const inject = ['slots'] as const

/**
 * Register the mobile-only dock seat.
 * @param ctx - client context carrying the slot registry.
 */
export function apply(ctx: ClientContext): void {
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({
      name: 'mobile-shell:dock-note',
      // Rendered only when the app reports a compact viewport; the component is
      // a placeholder until the mobile designs land.
      render: () => null,
    } as never))
}
