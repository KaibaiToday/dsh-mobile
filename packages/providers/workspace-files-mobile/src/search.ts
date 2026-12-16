import type { FileSystem, FsTarget, FsDirEntry } from '@deepseek-ai/dsh-fs'
import type { Config, WorkspaceFileScope, WorkspaceFileSearchRequest, WorkspaceFileSearchResult, WorkspaceFileSearchMatch } from '@deepseek-ai/dsh-api-workspace-files'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

const vcs = new Set(['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'])
type Rule = { base: string; pattern: RegExp; negate: boolean; directory: boolean }
const quote = (value: string): string => value.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')

// Portable worktree ignore rules; native parent/global rules remain explicitly incomplete.
function rule(line: string, base: string): Rule | undefined {
  line = line.replace(/\r$/, '').trimEnd()
  if (!line || line.startsWith('#')) return undefined
  const negate = line.startsWith('!')
  if (negate) line = line.slice(1)
  const directory = line.endsWith('/')
  if (directory) line = line.slice(0, -1)
  const anchored = line.startsWith('/') || line.includes('/')
  if (line.startsWith('/')) line = line.slice(1)
  let source = ''
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!
    if (char === '\\' && i + 1 < line.length) source += quote(line[++i]!)
    else if (char === '*') {
      if (line[i + 1] === '*') { i++; if (line[i + 1] === '/') { i++; source += '(?:.*/)?' } else source += '.*' }
      else source += '[^/]*'
    } else if (char === '?') source += '[^/]'
    else source += quote(char)
  }
  return { base, pattern: new RegExp((anchored ? '^' : '(?:^|/)') + source + '$'), negate, directory }
}

/** Use the composed filesystem to keep mobile discovery independent of subprocess support. */
export async function searchWorkspaceFiles(
  fs: FileSystem, scope: WorkspaceFileScope, request: WorkspaceFileSearchRequest,
  limits: Config['search'], signal: AbortSignal,
): Promise<WorkspaceFileSearchResult> {
  const query = request.query.trim().toLowerCase()
  if (!query) throw new RemoteError('gateway/bad-request', 'query must not be blank', {})
  signal.throwIfAborted()
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(new RemoteError('workspace-file/search-failed', 'Workspace file search timed out; narrow the workspace or increase search.timeoutMs', {})), limits.timeoutMs)
  const combined = AbortSignal.any([signal, timeout.signal])
  let rejectAbort: (reason: unknown) => void = () => {}
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
  const onAbort = (): void => { rejectAbort(combined.reason) }
  combined.addEventListener('abort', onAbort, { once: true })
  const io = async <T>(operation: () => Promise<T>): Promise<T> => {
    combined.throwIfAborted()
    const value = await Promise.race([operation(), aborted])
    combined.throwIfAborted()
    return value
  }
  try {
    const root = await io(() => fs.resolve(scope.workspaceRoot, { signal: combined }))
    const info = await io(() => fs.stat(root, combined))
    if (!info) throw new RemoteError('workspace-file/not-found', 'Workspace root does not exist', { path: scope.workspaceRoot })
    if (info.type !== 'directory') throw new RemoteError('workspace-file/not-directory', 'Workspace root is not a directory', { path: scope.workspaceRoot, kind: info.type })
    const matches = new Map<string, WorkspaceFileSearchMatch>()
    let incomplete = request.respectGitignore
    let visited = 0
    let stopped = false
    const seen = new Set<string>([root.targetKey])
    const admit = (path: string, type: 'file' | 'directory'): void => {
      const name = path.slice(path.lastIndexOf('/') + 1)
      if ((query.includes('/') ? path : name).toLowerCase().includes(query)) matches.set(path, { path, type })
    }
    const visit = async (target: FsTarget, relative: string, inherited: readonly Rule[]): Promise<void> => {
      let children: FsDirEntry[]
      try { children = await io(() => fs.listDir(target, combined)) }
      catch (cause: unknown) { combined.throwIfAborted(); if (!relative) throw new RemoteError('workspace-file/search-failed', 'Could not list workspace root', {}, { cause }); incomplete = true; return }
      const rules = [...inherited]
      if (request.respectGitignore) {
        for (const filename of ['.gitignore', '.ignore']) {
          const child = children.find(entry => entry.name === filename && entry.type === 'file')
          if (!child || !fs.contains(root, child.target)) continue
          try {
            const entry = await io(() => fs.lstat(relative ? relative + '/' + filename : filename, { cwd: scope.workspaceRoot }, combined))
            if (entry?.type !== 'file') { incomplete = true; continue }
            let text = ''
            const chunks = await io(() => fs.streamText(child.target, combined))
            const iterator = chunks[Symbol.asyncIterator]()
            try {
              while (true) {
                const chunk = await io(() => iterator.next())
                if (chunk.done) break
                text += chunk.value
                if (text.length > 65536) throw new Error('Ignore file exceeds mobile budget')
              }
            } finally { void iterator.return?.().catch(() => {}) }
            for (const line of text.split('\n')) { const parsed = rule(line, relative); if (parsed) rules.push(parsed) }
          } catch { combined.throwIfAborted(); incomplete = true }
        }
      }
      children.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
      for (const child of children) {
        combined.throwIfAborted()
        if (visited++ >= limits.maxEntries) { incomplete = true; stopped = true; return }
        const { name } = child
        if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0')) { incomplete = true; continue }
        const path = relative ? relative + '/' + name : name
        if (vcs.has(name) || (!request.includeHidden && name.startsWith('.'))) continue
        if (request.excludedPaths.some(excluded => excluded.includes('/') ? path === excluded || path.startsWith(excluded + '/') : name === excluded)) continue
        if (!fs.contains(root, child.target)) { incomplete = true; continue }
        let ignored = false
        for (const filter of rules) {
          if (filter.base && !path.startsWith(filter.base + '/')) continue
          if (filter.directory && child.type !== 'directory') continue
          const local = filter.base ? path.slice(filter.base.length + 1) : path
          if (filter.pattern.test(local)) ignored = !filter.negate
        }
        if (ignored) continue
        try {
          const entry = await io(() => fs.lstat(path, { cwd: scope.workspaceRoot }, combined))
          if (!entry || entry.type === 'symlink' || entry.type === 'other') continue
          if (entry.type === 'directory') {
            if (seen.has(child.target.targetKey)) { incomplete = true; continue }
            seen.add(child.target.targetKey)
            await visit(child.target, path, rules)
            if (stopped) return
          } else {
            admit(path, 'file')
            const components = path.split('/')
            while (components.length > 1) { components.pop(); admit(components.join('/'), 'directory') }
          }
        } catch { combined.throwIfAborted(); incomplete = true }
      }
    }
    await visit(root, '', [])
    combined.throwIfAborted()
    const ordered = [...matches.values()].sort((a, b) => a.path.split('/').length - b.path.split('/').length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    return { matches: ordered.slice(0, limits.maxResults), truncated: ordered.length > limits.maxResults, incomplete }
  } finally {
    clearTimeout(timer)
    combined.removeEventListener('abort', onAbort)
  }
}
