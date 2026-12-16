/** Mobile prompt adaptation: the one place the phone changes what the model is told.
 *
 * Shape mirrors upstream's smallest prompt plugin (deliverable-file-references):
 * export name + inject + apply, and register a section on ctx.systemPrompt.
 * We never edit upstream prompts; we either add a section or disable the upstream
 * row in 20-adapt.patch.yml.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Stable Loader identity. */
export const name = 'mobile-prompt'

/** Prompt registry shared by every agent this profile mounts. */
export const inject = ['systemPrompt']

const MOBILE_GUIDANCE = 'The device is a phone: the screen is small and the keyboard is on-screen. '
  + 'Keep replies short, put the answer first, and avoid multi-column output or wide tables. '
  + 'File paths may live behind a document provider, not a POSIX filesystem: when a tool reports '
  + 'a content:// or file:// URI, use it verbatim rather than rewriting it to a path. '
  + 'Long-running work should be split into steps you can report between, because the app can be '
  + 'backgrounded at any time and the user may not see progress until they return.'

/**
 * Register the mobile guidance section.
 * @param ctx - context carrying the prompt registry.
 */
export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: 'mobile:device-guidance',
    order: ctx.systemPrompt.getSectionOrder('DEVELOPER_INSTRUCTIONS') + 1,
    text: MOBILE_GUIDANCE,
  })
}
