import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import Loader, { EntryTree } from '@deepseek-ai/cordis-plugin-loader'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import * as Group from '@deepseek-ai/cordis-plugin-group'
import { mobilePresetsPatch } from '../../packages/profile-mobile/mobile-presets.mjs'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const { parse } = createRequire(import.meta.url)('../../.tools/node_modules/yaml')
const options = { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: value => value }] }
const search = await bundleFixture(new URL('./fixtures/profile-search-entry.mjs', import.meta.url), {}, ['@deepseek-ai/*'])
const declarations = parse(mobilePresetsPatch(fileURLToPath(new URL('../../node_modules/@deepseek-ai/dsh-web-app/', import.meta.url))), options)[0].insert

for (const declaration of declarations) test(`${declaration.config.id} mounts actual search module and executes registered tools`, async t => {
  mkdirSync(resolve('.probe-tmp'), { recursive: true })
  const root = mkdtempSync(resolve('.probe-tmp/profile-mount-'))
  writeFileSync(join(root, '.中文.txt'), 'needle 中文\n')
  mkdirSync(join(root, 'SharedStorage')); writeFileSync(join(root, 'SharedStorage', 'item.txt'), 'needle\n')
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); rmSync(root, { recursive: true, force: true }) })
  await ctx.plugin(Loader, { baseUrl: import.meta.url }).await()
  ctx.loader.builtins.group = Group
  await ctx.plugin(SystemPrompt).await()
  await ctx.plugin(Tools).await()
  ctx.reflect.provide('workingDirectory', { ensure: async () => root })
  ctx.reflect.provide('sessionProjections', { register: async () => ({ stateOf: () => null }) })
  ctx.reflect.provide('agents', {})
  await ctx.plugin(AgentPresets, { default: declaration.config.id }).await()
  await ctx.fiber.await()
  // The loader resolves the real portable implementation; unrelated Host services
  // are deliberately absent, so their consumer rows remain pending.
  const nativeImport = EntryTree.prototype.import
  const imported = []
  EntryTree.prototype.import = async function(name, stack) {
    imported.push(name)
    if (name === '@dshm/plugin-mobile-fs-search') return search
    return nativeImport.call(this, name, stack)
  }
  t.after(() => { EntryTree.prototype.import = nativeImport })
  const unregister = await ctx.agentPresets.register(declaration.config)
  t.after(unregister)
  await ctx.loader.await()
  const record = ctx.agentPresets.definitions.get(declaration.config.id)
  assert.equal(record.broken, undefined)
  assert.ok(record.generation, 'real preset registry must produce a mounted generation')
  const inventory = ctx.agentPresets.inspectCompositions().find(item => item.id === declaration.config.id)
  assert.ok(inventory.modules.some(item => item.moduleName === '@dshm/plugin-mobile-fs-search'))
  assert.ok(!imported.includes('@deepseek-ai/dsh-tool-fs-search'))
  assert.ok(!imported.some(name => /dsh-(?:tool-office|skill-office|office-kit|tool-schedule)$/.test(name)))
  const key = record.generation.key
  const glob = ctx.tools.get('glob', key), grep = ctx.tools.get('grep', key)
  assert.match(grep.description, /JavaScript Unicode/)
  const exec = { agent: { ctx: record.generation.scope.ctx }, signal: new AbortController().signal }
  assert.ok((await glob.execute({ pattern: '*.txt' }, exec)).paths.includes('.中文.txt'))
  assert.ok((await grep.execute({ pattern: '中文' }, exec)).matches.some(item => item.path === '.中文.txt'))
  assert.equal((await grep.execute({ pattern: 'absent' }, exec)).matches.length, 0)
  assert.ok((await glob.execute({ pattern: '*.txt', path: 'SharedStorage' }, exec)).paths.includes('SharedStorage/item.txt'))
  const abort = new AbortController(); abort.abort()
  await assert.rejects(glob.execute({ pattern: '*' }, { ...exec, signal: abort.signal }), { code: 'SEARCH_ABORTED' })
  writeFileSync(join(root, 'oversize.txt'), 'x'.repeat(4 * 1024 * 1024 + 1))
  await assert.rejects(grep.execute({ pattern: 'x', path: 'oversize.txt' }, exec), { code: 'SEARCH_RAW_OUTPUT_OVERFLOW' })
  assert.match(declaration.config.plugins.find(row => row.id === 'persona').config.prefix, /Office.*unsupported/)
})
