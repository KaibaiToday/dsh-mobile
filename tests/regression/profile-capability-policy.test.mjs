import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { PluginManager } from '@deepseek-ai/dsh-plugin-manager'
import McpServerManager from '@deepseek-ai/dsh-mcp-manager'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as TypertLoader from '@deepseek-ai/dsh-typert-loader'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { bundleFixture } from '../helpers/bundle-fixture.mjs'
const api = await bundleFixture(new URL('./fixtures/profile-policy-entry.mjs', import.meta.url), {}, ['@deepseek-ai/*'])
const peer = { principal: { kind: 'owner' }, signal: new AbortController().signal }
async function setupGateway(ctx) {
  if (!ctx.get('loader')) await ctx.plugin(Loader, { baseUrl: import.meta.url }).await()
  ctx.baseUrl = import.meta.url
  await ctx.plugin(TypertRegistry).await()
  await ctx.plugin(TypertLoader, { packages: ['@deepseek-ai/dsh-plugin-manager', '@deepseek-ai/dsh-mcp-manager', '@deepseek-ai/dsh-office-kit'] }).await()
  for (const endpoint of ['pluginManager/installBundle', 'mcpManager/probe', 'officeKit/render']) {
    assert.ok(ctx.typert.local.get(endpoint), `production Typert loader must register ${endpoint}`)
  }
  ctx.typert.lookups.register('workspaceFileScope', { parameter: 'workspaceFileScope', wire: 'workspaceFileScopeId', hostTypeSymbol: '@deepseek-ai/dsh-api-workspace-files/types#WorkspaceFileScope', wireTypeSymbol: '@deepseek-ai/dsh-session/types#SessionId', resolve: id => ({ id }) })
  ctx.reflect.provide('remoteAccess', { decide: () => { throw new Error('owner does not require policy decision') } })
  await ctx.plugin(Gateway).await()
}
async function setup(t) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(SystemPrompt).await()
  await ctx.plugin(Tools).await()
  return ctx
}
test('real tools registry applies root guard to unsupported calls and preserves built-in management actions', async t => {
  const ctx = await setup(t)
  await ctx.plugin(api.policy).await()
  const signal = new AbortController().signal
  await ctx.plugin(NativeExecutor).await()
  let executed = false
  ctx.tools.register(defineTool({ name: 'office_render', description: 'legacy exposed fixture', parameters: {}, output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: () => { executed = true; return 'must not execute' } }))
  const result = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: 'legacy-office', name: 'office_render', arguments: '{}' }], signal })
  assert.equal(result.results[0].result.isError, true)
  assert.equal(executed, false)
  for (const name of ['office_render', 'office_convert', 'office_recalculate', 'schedule_create', 'schedule_edit']) {
    assert.equal(ctx.tools.checkGuards({ name, arguments: {}, signal }).info.code, 'ENOTSUP')
  }
  for (const action of ['install_bundle', 'remove_bundle', 'update_bundle']) {
    assert.equal(ctx.tools.checkGuards({ name: 'plugin_manager', arguments: { action }, signal }).info.code, 'ENOTSUP')
  }
  for (const action of ['list_plugins', 'list_bundles', 'set_plugin', 'set_bundle']) {
    assert.equal(ctx.tools.checkGuards({ name: 'plugin_manager', arguments: { action }, signal }), undefined)
  }
})
test('package subclass refuses direct dangerous calls before upstream implementation and inherits inventory/configuration', () => {
  const manager = Object.create(api.MobilePluginManager.prototype)
  for (const method of ['installBundle', 'updateBundle', 'removeBundle', 'inspect', 'listVersions', 'registries']) {
    assert.throws(() => manager[method]('fixture'), { code: 'ENOTSUP' })
  }
  for (const method of ['listPlugins', 'listBundles', 'setPluginEnabled', 'setBundleEnabled']) {
    assert.equal(manager[method], PluginManager.prototype[method])
  }
})
test('package service rejects generated RPC installation without a process or profile write', async t => {
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  await ctx.plugin(Loader, { baseUrl: import.meta.url }).await()
  ctx.reflect.provide('profileContext', { startedBundles: [], dir: process.cwd() })
  await ctx.plugin(api.MobilePluginManager).await()
  await setupGateway(ctx)
  for (const [method, args] of [['installBundle', { spec: 'must-not-install', options: undefined }], ['updateBundle', { name: 'fixture', version: '1.0.0', options: undefined }], ['removeBundle', { name: 'fixture' }]]) {
    await assert.rejects(ctx.typertGateway.invoke({ namespace: 'pluginManager', method, args, peer }), { code: 'ENOTSUP' })
  }
})
test('MCP rejects enabled stdio before activation and preserves disabled stdio and HTTP configuration', async t => {
  const ctx = await setup(t)
  const servers = { old: { transport: 'stdio', command: 'must-not-spawn', enabled: false }, http: { transport: 'streamable-http', url: 'http://127.0.0.1:1/mcp', enabled: false } }
  const fiber = ctx.plugin(api.MobileMcpServerManager, { servers })
  await fiber.await()
  const manager = ctx.mcpManager
  assert.deepEqual(manager.list().map(entry => entry.name), ['old', 'http'])
  assert.throws(() => manager.register('unsafe', { transport: 'stdio', command: 'must-not-spawn' }), { code: 'ENOTSUP' })
  assert.throws(() => manager.restart('old'), { code: 'ENOTSUP' })
  assert.throws(() => manager.probe('old'), { code: 'ENOTSUP' })
  assert.throws(() => manager.probeFromClient('old', new AbortController().signal), { code: 'ENOTSUP' })
  const config = McpServerManager.Config({ servers: { unsafe: { transport: 'stdio', command: 'must-not-spawn' } } })
  assert.throws(() => new api.MobileMcpServerManager(ctx, config), { code: 'ENOTSUP' })
  const before = manager.config.servers.get()
  await assert.rejects(async () => fiber.update({ servers: { ...servers, unsafe: { transport: 'stdio', command: 'must-not-spawn' } } }), { code: 'ENOTSUP' })
  assert.deepEqual(manager.config.servers.get(), before)
  assert.deepEqual(manager.list().map(entry => entry.name), ['old', 'http'])
  assert.ok(remoteMethods(manager).some(marker => marker.method === 'restart'))
  assert.ok(remoteMethods(manager).some(marker => marker.method === 'watch'))
  await setupGateway(ctx)
  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'mcpManager', method: 'restart', args: { name: 'old' }, peer }), { code: 'ENOTSUP' })
  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'mcpManager', method: 'probe', args: { name: 'old' }, peer }), { code: 'ENOTSUP' })
})
test('HTTP MCP probe really initializes and lists tools after rejected stdio configuration update', async t => {
  const ctx = await setup(t)
  const requests = []
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') { response.writeHead(405).end(); return }
    const chunks = []; for await (const chunk of request) chunks.push(chunk)
    const message = JSON.parse(Buffer.concat(chunks).toString())
    requests.push(message.method)
    if (message.id === undefined) { response.writeHead(202).end(); return }
    const result = message.method === 'initialize'
      ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'mobile-http-fixture', version: '1.0.0' } }
      : { tools: [{ name: 'fixture_tool', description: 'fixture', inputSchema: { type: 'object' } }] }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}/mcp`
  const fiber = ctx.plugin(api.MobileMcpServerManager, { servers: { http: { transport: 'streamable-http', url, enabled: false } } })
  await fiber.await()
  await assert.rejects(async () => fiber.update({ servers: { http: { transport: 'streamable-http', url, enabled: false }, unsafe: { transport: 'stdio', command: 'must-not-spawn' } } }), { code: 'ENOTSUP' })
  const result = await ctx.mcpManager.probe('http', { timeoutMs: 2000 })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.toolNames, ['fixture_tool'])
  assert.ok(requests.includes('initialize')); assert.ok(requests.includes('tools/list'))
})
test('Office compatibility service exposes explicit unsupported Remote methods without Office import', async t => {
  const ctx = new Context(); t.after(() => ctx.fiber.dispose())
  await ctx.plugin(api.UnsupportedMobileOffice).await()
  const office = ctx.officeKit
  assert.deepEqual(remoteMethods(office).map(marker => marker.exportName ?? marker.method), ['render', 'generation'])
  assert.throws(() => office.render('scope', 'test.docx', 'foreground', new AbortController().signal), { code: 'mobile/unsupported' })
  assert.throws(() => office.getGeneration(new AbortController().signal), { code: 'mobile/unsupported' })
  for (const method of ['convert', 'renderImages', 'convertTo', 'recalculate']) assert.throws(() => office[method]({}), { code: 'ENOTSUP' })
  await setupGateway(ctx)
  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'officeKit', method: 'render', args: { workspaceFileScopeId: 'scope', path: 'test.docx', priority: 'foreground' }, peer }), { code: 'mobile/unsupported' })
  await assert.rejects(ctx.typertGateway.invoke({ namespace: 'officeKit', method: 'generation', args: {}, peer }), { code: 'mobile/unsupported' })
})
