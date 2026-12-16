import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
import { createNodeFsProvider } from '../smoke/fs-provider-node.mjs'

const require = createRequire(import.meta.url)
const { parse } = require('../../.tools/node_modules/yaml')
const patchUrl = new URL('../../packages/profile-mobile/patches/20-workspace.patch.yml', import.meta.url)
const [patch] = parse(fs.readFileSync(patchUrl, 'utf8'), { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: value => value }] })
function documentsDirectory(home, pathApi = path) {
  return Function('process', `return (${patch.config.documentsDirectory})`)({ getBuiltinModule(name) {
    if (name === 'node:os') return { homedir: () => home }
    if (name === 'node:path') return pathApi
    throw new Error('unexpected builtin ' + name)
  } })
}
const api = await bundleFixture(new URL('./fixtures/workspace-entry.mjs', import.meta.url), {
  'node:fs/promises': 'packages/host/core-fs/src/index.ts',
  'node:child_process': 'packages/host/core-child-process/src/index.ts',
})

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'dshm-workspace-regression-'))
  const store = path.join(root, 'storages')
  const folder = path.join(root, 'manual')
  fs.mkdirSync(folder)
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'tjs')
  Object.defineProperty(globalThis, 'tjs', { configurable: true, value: { async open(file, flags, mode) {
    const handle = await fs.promises.open(file, flags, mode)
    return { write: async bytes => (await handle.write(bytes)).bytesWritten, sync: () => handle.sync(), close: () => handle.close() }
  } } })
  api.hostFs.setFileSystemProvider(createNodeFsProvider())
  const headers = []
  const backend = new api.JsonStorageBackend(store)
  const ctx = {
    reflect: { provide(name, value) { ctx[name] = value } },
    storage: { backend: { get: () => backend } },
    logger: { warn() {}, error() {} }, effect() {}, emit() {},
    get(name) { return name === 'sessions' ? { list: () => [], get: () => undefined } : undefined },
    sessionPersistence: { list: async () => headers.map(header => ({ header })) },
  }
  const facility = new api.DomainFacility(ctx, { backend: 'json' })
  ctx.storageDomain = facility
  const registry = new api.WorkspaceRegistry(ctx)
  t.after(async () => {
    await facility.closeAll()
    await backend.close()
    if (previous) Object.defineProperty(globalThis, 'tjs', previous)
    else Reflect.deleteProperty(globalThis, 'tjs')
    // root is the absolute directory returned by mkdtemp above, never a user path.
    fs.rmSync(root, { recursive: true, force: true })
  })
  await registry[api.Service.init]()
  return { root, folder, registry, headers, commands: new api.WorkspaceCommands(ctx) }
}

test('mobile workspace policy uses injected home and is included by profile and Android launchers', () => {
  assert.equal(patch.id, 'workspace-controller')
  assert.equal(documentsDirectory('/app/private/home', path.posix), '/app/private/home/Documents')
  assert.equal(documentsDirectory('C:\\app home', path.win32), 'C:\\app home\\Documents')
  const profile = JSON.parse(fs.readFileSync(new URL('../../packages/profile-mobile/package.json', import.meta.url), 'utf8'))
  assert(profile.dsh.bundle.patch.includes('./patches/20-workspace.patch.yml'))
  assert(fs.readFileSync(new URL('../../packages/profile-mobile/release-layout.mjs', import.meta.url), 'utf8').includes('20-workspace.patch.yml'))
  for (const file of ['apps/android/launcher/boot-app.mjs', 'tests/smoke/boot-android-web.mjs']) {
    assert(fs.readFileSync(new URL('../../' + file, import.meta.url), 'utf8').includes('mobileReleasePatchNames'), file)
  }
})

test('first-use initialization, manual create and session cwd membership support file read/write', { timeout: 3000 }, async t => {
  const { root, folder, registry, headers, commands } = await fixture(t)
  const signal = new AbortController().signal
  const automatic = await registry.initializeDefault(() => api.defaultWorkspaceDirectory(documentsDirectory(root), signal))
  assert.equal(automatic.path, fs.realpathSync(path.join(root, 'Documents', 'deepseek-harness', 'default-workspace')))
  const manual = await commands.create({ path: folder })
  assert.equal(manual.created, true)
  assert.equal((await commands.create({ path: folder })).created, false)
  const workspace = registry.get(manual.workspace.workspaceId)
  headers.push({ id: 'regression-session', cwd: workspace.path })
  await workspace.attachSession('regression-session')
  assert.deepEqual(workspace.sessionIds, ['regression-session'])
  for (const info of [await api.hostFs.stat(workspace.path, { bigint: true }), await api.hostFs.lstat(workspace.path, { bigint: true }), api.hostFs.statSync(workspace.path, { bigint: true })]) {
    assert.equal(typeof info.mode, 'bigint')
    assert.equal(typeof info.size, 'bigint')
    assert.equal(typeof info.mtimeNs, 'bigint')
    assert.equal(Number(info.mode & 0o777n), fs.statSync(workspace.path).mode & 0o777)
    assert.equal(info.isDirectory(), true)
  }
  const file = path.join(workspace.path, 'workspace-check.txt')
  await api.hostFs.writeFile(file, 'first', 'utf8')
  assert.equal(await api.hostFs.readFile(file, 'utf8'), 'first')
  await api.hostFs.writeFile(file, 'updated', 'utf8')
  assert.equal(await api.hostFs.readFile(file, 'utf8'), 'updated')
  const stored = JSON.parse(fs.readFileSync(path.join(root, 'storages', 'workspace.json'), 'utf8'))
  assert(stored)
})

test('unconfigured Linux Documents lookup rejects ENOTSUP and releases queue for manual create', { timeout: 3000 }, async t => {
  const { folder, registry, commands } = await fixture(t)
  const initialization = registry.initializeDefault(() => api.defaultWorkspaceDirectory(undefined, new AbortController().signal, {
    platform: 'linux', home: '/virtual',
  }))
  const manual = commands.create({ path: folder })
  await assert.rejects(initialization, { code: 'ENOTSUP' })
  assert.equal((await manual).created, true)
  assert.equal(registry.list().length, 1)
})
