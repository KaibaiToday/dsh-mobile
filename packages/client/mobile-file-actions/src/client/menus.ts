/** Registers mobile save actions without importing upstream menu implementation. */
import type { Context } from '@deepseek-ai/cordis'
import type { ContextMenuTargetMap } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { MobileFileActions } from './service.ts'

/** Register file and image save entries with the shared context menu registry. */
export function registerMobileFileMenus(ctx: Context, actions: MobileFileActions, t: (key: import('./locales.ts').MobileFileActionKey) => string): void {
  const save = (url: string, name: string | undefined, mediaType: string | undefined, signal: AbortSignal) =>
    actions.save({ url, name, ...(mediaType === undefined ? {} : { mediaType }) }, 'download', signal)
  ctx.effect(() => ctx.contextMenus.register({
    id: 'mobile-file-actions:file', target: 'file', order: 210,
    resolve: (target, signal) => [{
      id: 'download', label: t('download'), failureLabel: t('failed'),
      run: () => save(fileUrl(target), fileName(target.path), undefined, signal),
    }],
  }), 'mobile file actions: file menu')
  ctx.effect(() => ctx.contextMenus.register({
    id: 'mobile-file-actions:image', target: 'image', order: 110,
    resolve: (target, signal) => [{
      id: 'download', label: t('download'), failureLabel: t('failed'),
      run: () => save(target.url, target.name, target.mediaType, signal),
    }],
  }), 'mobile file actions: image menu')
}

function fileUrl(target: ContextMenuTargetMap['file']): string {
  const source = new URL('api/file', document.baseURI)
  source.searchParams.set('path', target.path)
  return source.href
}
function fileName(path: string): string { return path.split(/[\/]/u).pop() || 'download' }
