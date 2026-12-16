import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import Loader, { EntryTree } from '@deepseek-ai/cordis-plugin-loader'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { mobileImplementationRows } from '../../packages/profile-mobile/release-implementations.mjs'

const replacements = [
  ['attachment-local', '@deepseek-ai/dsh-attachment-local', 'mobile-attachments', '@dshm/provider-attachment-mobile'],
  ['web-fetch-http', '@deepseek-ai/dsh-web-fetch-http', 'mobile-web-fetch', '@dshm/provider-mobile-web-fetch'],
  ['plugin-manager', '@deepseek-ai/dsh-plugin-manager', 'mobile-plugin-manager', '@dshm/plugin-mobile-capability-policy/plugin-manager'],
  ['mcp-manager', '@deepseek-ai/dsh-mcp-manager', 'mobile-mcp-manager', '@dshm/plugin-mobile-capability-policy/mcp-manager'],
  ['office-kit', '@deepseek-ai/dsh-office-kit', 'mobile-office-unavailable', '@dshm/plugin-mobile-capability-policy/office'],
  ['ui-file-actions', '@deepseek-ai/dsh-client-ui-file-actions', 'mobile-file-actions', '@dshm/client-mobile-file-actions'],
]
test('real Cordis composition retains disabled desktop identities and mounts owned replacements', async () => {
  const source = replacements.map(([id, name]) => ({ id, name }))
  source.push({ id: 'typert-loader', name: '@deepseek-ai/dsh-typert-loader' }, { id: 'workspace-files', name: '@deepseek-ai/dsh-api-workspace-files' })
  const warnings = []
  const composed = applyEntryPatches(source, mobileImplementationRows, (...warning) => warnings.push(warning))
  assert.deepEqual(warnings, [])
  for (const [id, name, replacementId, replacementName] of replacements) {
    assert.equal(composed.find(row => row.id === id).name, name)
    assert.equal(composed.find(row => row.id === id).disabled, true)
    assert.equal(composed.find(row => row.id === replacementId).name, replacementName)
  }
  // Mount actual composed rows through Loader; stub only plugin bodies to observe
  // which implementation identities the real include dialect admits.
  const ctx = new Context()
  const nativeImport = EntryTree.prototype.import
  const mounted = []
  EntryTree.prototype.import = async function(name, stack) {
    if (source.some(row => row.name === name) || name.startsWith('@dshm/')) return { name, apply() { mounted.push(name) } }
    return nativeImport.call(this, name, stack)
  }
  try {
    await ctx.plugin(Loader, { baseUrl: import.meta.url }).await()
    for (const row of composed) await ctx.loader.create(row)
    await ctx.loader.await()
    for (const [, desktop, , mobile] of replacements) {
      assert(!mounted.includes(desktop), 'desktop provider must not construct: ' + desktop)
      assert(mounted.includes(mobile), 'owned provider must construct: ' + mobile)
    }
  } finally { EntryTree.prototype.import = nativeImport; await ctx.fiber.dispose() }
})
