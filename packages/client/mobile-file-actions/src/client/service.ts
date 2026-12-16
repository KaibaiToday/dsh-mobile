/** Native file actions that report only completed SAF writes. */
import type { FileActionSource, FileActions, FileSaveResult } from '@deepseek-ai/dsh-client-ui-file-actions/client'
import { DownloadBridge } from './transfer.ts'

/** File action provider for mobile; copy requires a native clipboard implementation. */
export class MobileFileActions implements FileActions {
  readonly canSaveAs = true
  private readonly bridge = new DownloadBridge()
  private readonly lifetime = new AbortController()

  /** Save original file bytes through the native system destination picker. */
  async save(source: FileActionSource, _mode: 'download' | 'saveAs', signal: AbortSignal = this.lifetime.signal): Promise<FileSaveResult> {
    this.lifetime.signal.throwIfAborted()
    const controller = new AbortController()
    const abort = (): void => controller.abort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    this.lifetime.signal.addEventListener('abort', abort, { once: true })
    const url = source.read === undefined ? source.url : URL.createObjectURL(await source.read(controller.signal))
    try {
      const result = await this.bridge.save({ url, name: source.name, mediaType: source.mediaType, mode: _mode }, controller.signal)
      return result.status === 'cancelled' ? result : { status: 'saved', path: result.path }
    } finally {
      signal.removeEventListener('abort', abort)
      this.lifetime.signal.removeEventListener('abort', abort)
      if (source.read !== undefined) URL.revokeObjectURL(url)
    }
  }

  /** Reject rather than claim clipboard success without a native image clipboard API. */
  async copyImage(_source: FileActionSource): Promise<void> {
    throw new Error('Image clipboard is not supported on this Android client')
  }

  /** Abort pending writes when the owning plugin unloads. */
  dispose(): void { this.lifetime.abort(); this.bridge.dispose() }
}
