import type { Context } from '@deepseek-ai/cordis'
import { WorkspaceFiles } from '@deepseek-ai/dsh-api-workspace-files'
import type { Config, WorkspaceFileScope, WorkspaceFileSearchRequest, WorkspaceFileSearchResult, WorkspaceFileWatchFrame } from '@deepseek-ai/dsh-api-workspace-files'
import { searchWorkspaceFiles } from './search.ts'
import { pollWorkspaceChanges } from './changes.ts'

/** Preserve the public workspaceFiles service, scopes and reads while replacing process-backed discovery. */
export class MobileWorkspaceFiles extends WorkspaceFiles {
  private readonly mobileLimits: Config['search']
  private readonly pollEntries: number
  private readonly lifecycle = new AbortController()

  constructor(ctx: Context, config: Config) {
    super(ctx, config)
    this.mobileLimits = config.search
    this.pollEntries = config.maxEntries
    ctx.effect(() => () => { this.lifecycle.abort() }, 'workspace-files.mobile-polling')
  }

  /** Keep the wire signature so upstream Typert authentication and session lookups remain authoritative. */
  override search(scope: WorkspaceFileScope, request: WorkspaceFileSearchRequest, signal: AbortSignal): Promise<WorkspaceFileSearchResult> {
    return searchWorkspaceFiles(this.ctx.fs, scope, request, this.mobileLimits, AbortSignal.any([signal, this.lifecycle.signal]))
  }

  /** Replace unsupported native watches with bounded snapshots owned by the Remote stream lifetime. */
  override changes(scope: WorkspaceFileScope, path: string, signal: AbortSignal): AsyncIterable<WorkspaceFileWatchFrame> {
    return pollWorkspaceChanges(this.ctx.fs, this, scope, path, { intervalMs: 1000, timeoutMs: this.mobileLimits.timeoutMs, maxEntries: this.pollEntries }, AbortSignal.any([signal, this.lifecycle.signal]))
  }
}

export default MobileWorkspaceFiles
