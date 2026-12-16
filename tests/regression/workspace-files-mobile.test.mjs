import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalFileSystem } from '@deepseek-ai/dsh-fs-local'
import { Context } from '@deepseek-ai/cordis'
import { WorkspaceFiles } from '@deepseek-ai/dsh-api-workspace-files'
import { apply as loadTypert, validateTypertManifest } from '@deepseek-ai/dsh-typert-loader'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { TYPERT as upstreamTypert } from '@deepseek-ai/dsh-api-workspace-files/typert'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'

const api = await bundleFixture(new URL('./fixtures/workspace-files-mobile-entry.mjs', import.meta.url), {}, ['@deepseek-ai/*'])
const scope = { sessionId: 'sidebar-session', workspaceRoot: '/workspace' }
const signal = () => new AbortController().signal
const request = (query, extra = {}) => ({ query, excludedPaths: [], includeHidden: false, respectGitignore: false, ...extra })
const limits = { maxResults: 512, maxEntries: 100000, timeoutMs: 1000, graceMs: 30, stderrMaxBytes: 65536 }
function filesystem(files = {}) {
  const values = new Map([['', 'directory']])
  for (const [name, value] of Object.entries(files)) {
    values.set(name, value)
    const segments = name.split('/')
    while (segments.length > 1) { segments.pop(); values.set(segments.join('/'), 'directory') }
  }
  const target = path => ({ targetKey: path, displayPath: path })
  const relative = item => item.targetKey.replace(/^\/workspace\/?/, '')
  const fs = {
    async resolve(path) { return target(path) },
    contains(root, child) { return child.targetKey === root.targetKey || child.targetKey.startsWith(root.targetKey + '/') },
    async stat(item) { const value = values.get(relative(item)); return value === undefined ? undefined : { type: value === 'directory' ? 'directory' : 'file', version: 'v1' } },
    async lstat(path) { const value = values.get(path); return value === undefined ? undefined : { type: value === 'directory' ? 'directory' : value === 'symlink' ? 'symlink' : 'file', version: 'v1' } },
    async listDir(item) {
      const prefix = relative(item) ? relative(item) + '/' : ''
      return [...values].filter(([name]) => name.startsWith(prefix) && name !== prefix.slice(0, -1) && !name.slice(prefix.length).includes('/') && name !== '').map(([name, value]) => ({
        name: name.slice(prefix.length), type: value === 'directory' ? 'directory' : 'file', target: target('/workspace/' + name),
      }))
    },
    async *streamText(item) { yield values.get(relative(item)) },
  }
  return fs
}
const search = (fs, query, options = {}, caps = limits, cancellation = signal()) => api.searchWorkspaceFiles(fs, scope, request(query, options), caps, cancellation)

test('public subclass preserves service registration, RPC markers and exact upstream Typert bindings', async () => {
  const ctx = new Context()
  const service = new api.MobileWorkspaceFiles(ctx, WorkspaceFiles.Config({}))
  assert(service instanceof WorkspaceFiles)
  assert.equal(service.typertRemote.namespace, 'workspaceFiles')
  assert.throws(() => validateTypertManifest('@dshm/provider-workspace-files-mobile', upstreamTypert), /manifest must be owned/)
  assert.equal(validateTypertManifest('@deepseek-ai/dsh-api-workspace-files', upstreamTypert), upstreamTypert)
  const manifest = JSON.parse(await readFile(new URL('../../packages/providers/workspace-files-mobile/package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.exports['./typert'], undefined)
  assert.equal(upstreamTypert.invocations.find(invocation => invocation.method === 'search').parameters[0].lookup, 'workspaceFileScope')
  assert.deepEqual(remoteMethods(service).map(marker => marker.method).sort(), ['changes', 'list', 'read', 'readBytes', 'search', 'stat'])
  assert.equal(service.read, WorkspaceFiles.prototype.read)
  assert.equal(service.list, WorkspaceFiles.prototype.list)
  assert.notEqual(service.search, WorkspaceFiles.prototype.search)
  assert.equal(api.MobileWorkspaceFiles.Config, WorkspaceFiles.Config)
  assert.equal(service.name, 'workspaceFiles')
})

test('real Typert loader explicitly imports original npm descriptor as the single endpoint owner', async () => {
  const registered = []
  const ctx = {
    baseUrl: new URL('../../package.json', import.meta.url),
    loader: { entries: () => [] },
    get() { return undefined },
    effect() {}, on() {}, logger: { error(error) { throw error } },
    typert: { register(manifest) { registered.push(manifest); return async () => {} } },
  }
  await loadTypert(ctx, { packages: ['@deepseek-ai/dsh-api-workspace-files'] })
  assert.deepEqual(registered, [upstreamTypert])
  const descriptor = registered[0].invocations.find(item => item.method === 'search')
  assert.equal(descriptor.service, 'workspaceFiles')
  const service = new api.MobileWorkspaceFiles(new Context(), WorkspaceFiles.Config({}))
  service.search = async (...args) => args
  const cancellation = signal()
  const args = { workspaceFileScopeId: 'session-id', request: request('中文') }
  assert.deepEqual(await descriptor.invoke({ workspaceFiles: service }, args, cancellation), ['session-id', args.request, cancellation])
})

test('real npm filesystem searches worktree ignores without subprocess', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sidebar-mobile-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'src'))
  await writeFile(join(root, '.gitignore'), '*.tmp\n')
  await writeFile(join(root, 'src', '中文.txt'), 'real filesystem')
  await writeFile(join(root, 'src', 'skip.tmp'), '')
  const fs = new LocalFileSystem(new Context(), LocalFileSystem.Config({ cwd: root }))
  const result = await api.searchWorkspaceFiles(fs, { ...scope, workspaceRoot: root }, request('.', { respectGitignore: true }), limits, signal())
  assert.deepEqual(result.matches, [{ path: 'src/中文.txt', type: 'file' }])
  assert.equal(result.incomplete, true)
})

test('search finds Chinese names, paths and inferred directories without subprocess or content reads', async () => {
  const fs = filesystem({ 'src/中文报告.TXT': 'text', 'src/deep/other.txt': 'text', 'empty': 'directory' })
  fs.streamText = () => { throw Error('content should not be read') }
  assert.deepEqual(await search(fs, ' 中文报告 '), { matches: [{ path: 'src/中文报告.TXT', type: 'file' }], truncated: false, incomplete: false })
  assert.deepEqual((await search(fs, 'SRC/')).matches.map(x => x.path), ['src/deep', 'src/中文报告.TXT', 'src/deep/other.txt'])
  assert.deepEqual((await search(fs, 'src')).matches, [{ path: 'src', type: 'directory' }])
  assert.deepEqual((await search(fs, 'empty')).matches, [])
  assert.deepEqual((await search(fs, 'absent')).matches, [])
})

test('hidden/VCS/literal exclusions and internal symlinks remain filtered', async () => {
  const fs = filesystem({ '.hidden.txt': '', '.git/private.txt': '', 'skip[x]/a.txt': '', 'src/skip[x]/a.txt': '', 'src/ok.txt': '', 'link.txt': 'symlink' })
  assert.deepEqual((await search(fs, '.txt', { excludedPaths: ['skip[x]'] })).matches.map(x => x.path), ['src/ok.txt'])
  assert.deepEqual((await search(fs, '.txt', { includeHidden: true, excludedPaths: ['skip[x]'] })).matches.map(x => x.path), ['.hidden.txt', 'src/ok.txt'])
  assert.deepEqual((await search(fs, 'a.txt', { excludedPaths: ['src/skip[x]'] })).matches.map(x => x.path), ['skip[x]/a.txt'])
})

test('nested ignores, anchored rules and negation filter names; native ignore limitations are explicit', async () => {
  const fs = filesystem({ '.gitignore': '*.tmp\n!keep.tmp\n/root.txt\n', 'drop.tmp': '', 'keep.tmp': '', 'root.txt': '', 'src/root.txt': '', 'src/.ignore': 'other.txt\n', 'src/other.txt': '' })
  const result = await search(fs, '.', { respectGitignore: true })
  assert.equal(result.incomplete, true)
  assert.deepEqual(result.matches.map(x => x.path), ['keep.tmp', 'src/root.txt'])
  assert((await search(fs, 'drop.tmp')).matches.length > 0)
})

test('result and traversal budgets are independent, inaccessible children mark incomplete and root errors reject', async () => {
  const fs = filesystem({ 'a.txt': '', 'b.txt': '', 'sub/c.txt': '' })
  const result = await search(fs, '.txt', {}, { ...limits, maxResults: 1 })
  assert.equal(result.truncated, true)
  assert.equal(result.incomplete, false)
  assert.equal((await search(fs, '.txt', {}, { ...limits, maxEntries: 1 })).incomplete, true)
  const original = fs.listDir
  fs.listDir = item => item.targetKey.endsWith('/sub') ? Promise.reject(Error('EACCES')) : original(item)
  assert.equal((await search(fs, '.txt')).incomplete, true)
  fs.listDir = () => Promise.reject(Error('EACCES'))
  await assert.rejects(search(fs, '.txt'), { code: 'workspace-file/search-failed' })
  fs.stat = async () => undefined
  await assert.rejects(search(fs, '.txt'), { code: 'workspace-file/not-found' })
})

test('outside targets are never inspected, cancellation preserves exact reason and hung IO times out', async () => {
  const fs = filesystem({ 'ok.txt': '' })
  fs.listDir = async () => [{ name: 'escape', type: 'directory', target: { targetKey: '/outside', displayPath: '/outside' } }]
  fs.lstat = () => { throw Error('must not inspect outside') }
  assert.deepEqual(await search(fs, 'escape'), { matches: [], truncated: false, incomplete: true })
  const cancel = new AbortController()
  const reason = new Error('cancel sidebar search')
  cancel.abort(reason)
  await assert.rejects(search(fs, 'x', {}, limits, cancel.signal), error => error === reason)
  fs.listDir = async () => new Promise(() => {})
  await assert.rejects(search(fs, 'x', {}, { ...limits, timeoutMs: 10 }), { code: 'workspace-file/search-failed' })
  const pendingCancel = new AbortController()
  const pending = search(fs, 'x', {}, limits, pendingCancel.signal)
  pendingCancel.abort(reason)
  await assert.rejects(pending, error => error === reason)
  await assert.rejects(search(fs, '   '), { code: 'gateway/bad-request' })
})
