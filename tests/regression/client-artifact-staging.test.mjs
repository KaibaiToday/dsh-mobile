import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { stageMobilePackages } from '../../build/stage-mobile-packages.mjs'
import { Context } from '@deepseek-ai/cordis'
import { Loader } from '@deepseek-ai/cordis-plugin-loader'
import ClientModuleRegistry from '@deepseek-ai/dsh-client-modules'

test('owned client artifact registers a lazy factory and retains external module identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dshm-client-factory-'))
  try {
    await mkdir(join(root, 'plugin'), { recursive: true })
    await writeFile(join(root, 'plugin/package.json'), JSON.stringify({ name: '@dshm/test-client', exports: { './client': './client.ts' } }))
    await writeFile(join(root, 'plugin/client.ts'), "import { token } from 'shared-client'; globalThis.materialized = true; export const value = token")
    await stageMobilePackages(root, join(root, 'stage'), {}, ['plugin'])
    const registrations = []
    const scope = { window: { __ModuleLoader__: { load: value => registrations.push(value) } } }
    vm.runInNewContext(await readFile(join(root, 'stage/node_modules/@dshm/test-client/client.js'), 'utf8'), scope)
    assert.equal(scope.materialized, undefined)
    assert.equal(registrations[0].id, '@dshm/test-client')
    const token = {}
    const exports = registrations[0].factory(name => { assert.equal(name, 'shared-client'); return { token } })
    assert.equal(exports.value, token)
    assert.equal(scope.materialized, true)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('dependency-gated original workspace row retains upstream client graph identity without activating its host', async () => {
  const ctx = new Context()
  try {
    const loader = ctx.plugin(Loader, { baseUrl: new URL('../../package.json', import.meta.url).href })
    await loader.await()
    await ctx.loader.root.create({ id: 'workspace-client-artifact', name: '@deepseek-ai/dsh-api-workspace-files', inject: ['mobileDesktopWorkspaceHost'] })
    const entry = [...ctx.loader.entries()].find(item => item.options.id === 'workspace-client-artifact')
    assert.ok(entry.fiber)
    assert.equal(entry.disabled, false)
    assert.equal(ctx.get('workspaceFiles'), undefined)
    ctx.plugin(ClientModuleRegistry)
    await ctx.fiber.await()
    const row = ctx.clientModules.graph().entries.find(item => item.id === '@deepseek-ai/dsh-api-workspace-files')
    assert.ok(row, 'the published workspace client must remain in the browser graph')
    assert.ok(row.inject.includes('@deepseek-ai/dsh-client-resources'))
    assert.equal(ctx.get('workspaceFiles'), undefined)
  } finally { await ctx.fiber.dispose() }
})
