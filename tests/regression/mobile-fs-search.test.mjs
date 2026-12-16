import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
import { createNodeFsProvider } from '../smoke/fs-provider-node.mjs'

const api = await bundleFixture(new URL('./fixtures/mobile-search-entry.mjs', import.meta.url), {
  'node:fs/promises': 'packages/host/core-fs/src/promises.ts',
  '@deepseek-ai/dsh-tools': 'node_modules/@deepseek-ai/dsh-tools/src/schema.ts',
  '@deepseek-ai/dsh-llm': 'node_modules/@deepseek-ai/dsh-llm/src/error.ts',
})
async function fixture(t) {
  const base = path.resolve('.probe-tmp')
  fs.mkdirSync(base, { recursive: true })
  const root = fs.mkdtempSync(path.join(base, 'mobile-search-中文-'))
  const write = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file }
  write('a.ts', 'needle\r\n中文 needle\r\n')
  write('src/deep/b.ts', 'needle\n')
  write('src/c.js', 'other\n')
  write('.hidden.ts', 'needle\n')
  write('.gitignore', 'ignored/\n')
  write('ignored/中文.ts', 'needle\n')
  write('.git/private.ts', 'needle\n')
  write('binary.ts', Buffer.from([110, 0, 101]))
  write('image.ts', Buffer.from([255, 254, 253]))
  const provider = createNodeFsProvider()
  api.hostFs.setFileSystemProvider(provider)
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }) })
  return { root, write, provider }
}

test('glob discovers hidden/ignored Chinese paths, skips VCS, anchors depth and sorts modification ascending', async t => {
  const { root } = await fixture(t)
  fs.utimesSync(path.join(root, 'a.ts'), new Date(1000), new Date(1000))
  const result = await api.searchGlob({ pattern: '*.ts' }, root)
  assert.equal(result.root, '.')
  assert.equal(result.paths[0], 'a.ts')
  for (const name of ['.hidden.ts', 'ignored/中文.ts', 'src/deep/b.ts']) assert.ok(result.paths.includes(name), name)
  assert.ok(!result.paths.includes('.git/private.ts'))
  assert.deepEqual((await api.searchGlob({ pattern: 'src/*.{js,ts}' }, root)).paths, ['src/c.js'])
  assert.deepEqual((await api.searchGlob({ pattern: '**/b.ts', path: 'src' }, root)).paths, ['src/deep/b.ts'])
  assert.ok((await api.searchGlob({ pattern: 'a.?s' }, root)).paths.includes('a.ts'))
  assert.ok((await api.searchGlob({ pattern: '[ab].ts' }, root)).paths.includes('a.ts'))
  assert.equal(api.compileGlob('a.ts').test('aXts'), false)
})

test('grep keeps npm output keys, CRLF line numbers, include braces, explicit file and JS Unicode syntax', async t => {
  const { root } = await fixture(t)
  const result = await api.searchGrep({ pattern: 'needle', include: '*.{ts,js}' }, root)
  assert.deepEqual(result.matches.filter(match => match.path === 'a.ts'), [
    { path: 'a.ts', lineNumber: 1, line: 'needle' },
    { path: 'a.ts', lineNumber: 2, line: '中文 needle' },
  ])
  assert.ok(result.matches.some(match => match.path === '.hidden.ts'))
  assert.ok(result.matches.some(match => match.path === 'ignored/中文.ts'))
  assert.ok(!result.matches.some(match => match.path === 'binary.ts' || match.path === 'image.ts' || match.path.startsWith('.git/')))
  assert.deepEqual(await api.searchGrep({ pattern: '\\p{Script=Han}+', path: 'a.ts', include: '' }, root), { matches: [{ path: 'a.ts', lineNumber: 2, line: '中文 needle' }] })
  assert.deepEqual(await api.searchGrep({ pattern: 'absent', path: 'a.ts' }, root), { matches: [] })
})

test('unsupported regex and glob syntax rejects explicitly, missing and inaccessible roots keep fs codes', async t => {
  const { root, provider } = await fixture(t)
  for (const pattern of ['(?i)needle', '\\Aneedle', '[[:alpha:]]', '[']) {
    await assert.rejects(api.searchGrep({ pattern }, root), { code: 'SEARCH_INVALID_PATTERN' })
  }
  for (const pattern of ['!*.ts', '*.{ts', '*(ts)', '*.ts,*.js', '[z-a]']) {
    await assert.rejects(api.searchGlob({ pattern }, root), { code: 'SEARCH_INVALID_PATTERN' })
  }
  await assert.rejects(api.searchGrep({ pattern: 'x', include: ' ' }, root), { code: 'SEARCH_INVALID_PATTERN' })
  await assert.rejects(api.searchGlob({ pattern: '*', path: 'missing' }, root), { code: 'ENOENT' })
  api.hostFs.setFileSystemProvider({ ...provider, async stat() { const error = new Error('denied'); error.code = 'EACCES'; throw error } })
  await assert.rejects(api.searchGlob({ pattern: '*' }, root), { code: 'EACCES' })
})

test('explicit linked root works for SharedStorage while internal links are omitted', async t => {
  const { root, provider } = await fixture(t)
  const target = path.join(root, 'src')
  const linked = path.join(root, 'SharedStorage')
  fs.symlinkSync(target, linked, process.platform === 'win32' ? 'junction' : 'dir')
  // Windows sandbox can expose junction lstat as a directory; model the mobile
  // provider's symbolic-link metadata while retaining real linked-root reads.
  api.hostFs.setFileSystemProvider({ ...provider, async lstat(file) {
    const info = await provider.lstat(file)
    return path.resolve(file) === linked ? { ...info, isSymbolicLink: () => true } : info
  } })
  const result = await api.searchGlob({ pattern: '*.ts', path: 'SharedStorage' }, root)
  assert.deepEqual(result.paths, ['SharedStorage/deep/b.ts'])
  assert.ok((await api.searchGrep({ pattern: 'needle', path: 'SharedStorage' }, root)).matches.some(match => match.path === 'SharedStorage/deep/b.ts'))
  assert.ok(!(await api.searchGlob({ pattern: '*.ts' }, root)).paths.some(value => value.startsWith('SharedStorage/')))
  assert.deepEqual(await api.searchGlob({ pattern: '*', path: '.git' }, root), { root: '.git', paths: [] })
})

test('pre-aborted and live cancelled searches reject, and large files fail with honest limits', async t => {
  const { root, write } = await fixture(t)
  const pre = new AbortController(); pre.abort()
  await assert.rejects(api.searchGlob({ pattern: '*' }, root, pre.signal), { code: 'SEARCH_ABORTED' })
  const live = new AbortController()
  const pending = api.searchGrep({ pattern: 'needle' }, root, live.signal)
  setTimeout(() => live.abort(), 0)
  await assert.rejects(pending, { code: 'SEARCH_ABORTED' })
  write('huge.txt', Buffer.alloc(4 * 1024 * 1024 + 1, 120))
  await assert.rejects(api.searchGrep({ pattern: 'x', include: '*.txt' }, root), { code: 'SEARCH_RAW_OUTPUT_OVERFLOW' })
})

test('registered tools use agent working directory, validate parameters and render caps without promising spill', async t => {
  const { root } = await fixture(t)
  const tools = new Map(); const sections = []
  let ensured = 0
  const ctx = { tools: { register(tool) { tools.set(tool.name, tool) }, get(name) { return tools.get(name) } }, systemPrompt: { section(value) { sections.push(value) }, getSectionOrder() { return 10 } }, workingDirectory: { async ensure() { ensured++; return root } } }
  api.apply(ctx)
  const glob = tools.get('glob'); const grep = tools.get('grep')
  assert.deepEqual(api.inject, ['tools', 'systemPrompt', 'workingDirectory'])
  assert.deepEqual(Object.keys(glob.parameters.properties), ['pattern', 'path'])
  assert.deepEqual(Object.keys(grep.parameters.properties), ['pattern', 'path', 'include'])
  const exec = { agent: {}, signal: new AbortController().signal }
  const value = await glob.execute({ pattern: '*.ts' }, exec)
  assert.ok(value.paths.includes('a.ts')); assert.equal(ensured, 1)
  await assert.rejects(glob.execute({ pattern: 42 }, exec), { code: 'INVALID_ARGS' })
  assert.match(glob.output.render({}, { root: '.', paths: Array.from({ length: 101 }, (_, i) => String(i)) })[0].text, /Showing 100 of 101.*No complete result file/s)
  const long = grep.output.render({}, { matches: Array.from({ length: 251 }, (_, i) => ({ path: '中文.ts', lineNumber: i + 1, line: '中'.repeat(1000) })) })[0].text
  assert.match(long, /line truncated/); assert.match(long, /Showing 250 of 251/)
  assert.ok(!long.includes('�'))
  assert.match(sections[0].text({ scope: {} }), /JavaScript Unicode/)
})

test('profile disables unused root search while mobile preset implementation is staged by every Android launcher', () => {
  const read = file => fs.readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
  const require = createRequire(import.meta.url)
  const { parse } = require('../../.tools/node_modules/yaml')
  assert.deepEqual(parse(read('packages/profile-mobile/patches/00-fs-search.patch.yml')), [{ id: 'tool-fs-search', disabled: true }])
  const profile = JSON.parse(read('packages/profile-mobile/package.json'))
  assert.ok(profile.dsh.bundle.patch.includes('./patches/00-fs-search.patch.yml'))
  assert.ok(profile.dependencies['@dshm/plugin-mobile-fs-search'])
  const layout = read('packages/profile-mobile/release-layout.mjs')
  assert.ok(layout.includes('00-fs-search.patch.yml'))
  for (const name of ['apps/android/launcher/boot-app.mjs', 'tests/smoke/boot-android-web.mjs']) assert.ok(read(name).includes('mobileReleasePatchNames'), name)
  assert.ok(read('packages/profile-mobile/release-implementations.mjs').includes('packages/plugins/mobile-fs-search'))
  assert.ok(read('scripts/stage-device-layout.mjs').includes('stageMobilePackages'))
  assert.ok(read('scripts/build-apk.mjs').includes("cpSync(join(ROOT, 'packages', 'profile-mobile', 'patches')"))
})
