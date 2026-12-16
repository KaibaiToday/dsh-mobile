/** Replaces upstream file actions on the mobile profile. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { MobileFileActions } from './service.ts'
import { registerMobileFileMenus } from './menus.ts'
import { dictionaries } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'mobileFileActions': import('./locales.ts').MobileFileActionKey }
}

declare module '@deepseek-ai/cordis' {
  interface Context { /** Native Android file saving exposed to client menus. */ fileActions: import('@deepseek-ai/dsh-client-ui-file-actions/client').FileActions }
}

/** Services used by the mobile file menu. */
export const inject = ['contextMenus', 'locale'] as const

/** @param ctx - client context owning menus and the service. */
export function apply(ctx: Context): void {
  const actions = new MobileFileActions()
  ctx.provide('fileActions', actions)
  ctx.effect(() => () => actions.dispose(), 'mobile-file-actions: lifetime')
  ctx.effect(() => ctx.locale.register('mobileFileActions', dictionaries), 'mobile-file-actions: locale')
  ctx.inject(['contextMenus', 'locale'], child => registerMobileFileMenus(child, actions, child.locale.bind('mobileFileActions')))
}
