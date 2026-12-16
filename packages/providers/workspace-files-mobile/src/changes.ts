import type { FileSystem, FsInfo } from '@deepseek-ai/dsh-fs'
import type { WorkspaceFiles, WorkspaceFileScope, WorkspaceFileWatchFrame } from '@deepseek-ai/dsh-api-workspace-files'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

/** Keep polling explicit and bounded for each visible subscription on a battery-powered host. */
export interface PollLimits { readonly intervalMs: number; readonly timeoutMs: number; readonly maxEntries: number }

function wait(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, delay)
    signal.addEventListener('abort', done, { once: true })
    if (signal.aborted) done()
  })
}

/** Poll authorized targets while reusing the public service's file and directory access checks. */
export async function* pollWorkspaceChanges(
  fs: FileSystem, service: Pick<WorkspaceFiles, 'stat' | 'list'>, scope: WorkspaceFileScope,
  path: string, limits: PollLimits, signal: AbortSignal,
): AsyncIterable<WorkspaceFileWatchFrame> {
  const snapshot = async (): Promise<{ key: string; absolutePath: string; info?: FsInfo }> => {
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(new RemoteError('workspace-file/watch-unsupported', 'Workspace file polling exceeded its deadline', { path })), limits.timeoutMs)
    const combined = AbortSignal.any([signal, deadline.signal])
    let rejectAbort: (reason: unknown) => void = () => {}
    const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
    const cancel = (): void => rejectAbort(combined.reason)
    combined.addEventListener('abort', cancel, { once: true })
    const io = async <T>(operation: () => Promise<T>): Promise<T> => {
      combined.throwIfAborted()
      const value = await Promise.race([operation(), aborted])
      combined.throwIfAborted()
      return value
    }
    try {
      const target = await io(() => fs.resolve(path, { cwd: scope.workspaceRoot, signal: combined }))
      const root = await io(() => fs.resolve(scope.workspaceRoot, { signal: combined }))
      const info = await io(() => fs.stat(target, combined))
      const absolutePath = fs.processPath(target)
      // Absent targets are confined too, so a later external directory cannot escape the workspace.
      if ((info === undefined || info.type === 'directory') && !fs.contains(root, target)) {
        throw new RemoteError('workspace-file/outside-workspace', 'Directory is outside the workspace', { path })
      }
      if (!info) return { key: 'absent', absolutePath }
      if (info.type !== 'directory') {
        const stat = await io(() => service.stat(scope, path, combined))
        return { key: JSON.stringify(stat), absolutePath, info }
      }
      // Inherited list validates final symlinks and canonical containment on every snapshot.
      const listing = await io(() => service.list(scope, path, combined))
      if (listing.truncated || listing.entries.length > limits.maxEntries) {
        throw new RemoteError('workspace-file/watch-unsupported', 'Workspace directory exceeds the mobile polling entry budget', { path })
      }
      const entries = await io(() => fs.listDir(target, combined))
      if (entries.length > limits.maxEntries) throw new RemoteError('workspace-file/watch-unsupported', 'Workspace directory exceeds the mobile polling entry budget', { path })
      // Include child versions: editing a file need not change the parent directory version.
      const children: unknown[] = []
      for (const child of entries) {
        combined.throwIfAborted()
        if (!fs.contains(root, child.target)) { children.push([child.name, child.type]); continue }
        const childInfo = await io(() => fs.stat(child.target, combined))
        children.push([child.name, child.type, childInfo?.version, childInfo?.size])
      }
      children.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      return { key: JSON.stringify([info.version, children]), absolutePath, info }
    } finally {
      clearTimeout(timer)
      combined.removeEventListener('abort', cancel)
    }
  }
  try {
    signal.throwIfAborted()
    let previous = await snapshot()
    if (signal.aborted) return
    yield { kind: 'ready' }
    while (!signal.aborted) {
      await wait(limits.intervalMs, signal)
      if (signal.aborted) return
      const current = await snapshot()
      if (signal.aborted) return
      if (current.key !== previous.key || current.absolutePath !== previous.absolutePath) {
        previous = current
        yield { kind: 'change', change: current.info ? { absolutePath: current.absolutePath, version: current.info.version } : { absolutePath: current.absolutePath, absent: true } }
      }
    }
  } catch (cause: unknown) {
    if (signal.aborted) return
    throw cause
  }
}
