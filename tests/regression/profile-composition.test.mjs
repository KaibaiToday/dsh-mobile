import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { mobileReleaseComposition } from '../../packages/profile-mobile/release-composition.mjs'
import { mobileReleasePatchNames } from '../../packages/profile-mobile/release-layout.mjs'
const { parse } = createRequire(import.meta.url)('../../.tools/node_modules/yaml')
const webAppDir = fileURLToPath(new URL('../../node_modules/@deepseek-ai/dsh-web-app/', import.meta.url))

test('release resolves feature flags and preserves fetch, HTTP MCP and built-in configuration', () => {
  const release = mobileReleaseComposition({ webAppDir })
  assert.deepEqual(release.patchNames, [...mobileReleasePatchNames])
  assert.equal(release.profile, 'web')
  assert.deepEqual(release.baseBundles, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'])
  const off = parse(release.generatedPatches['35-mobile-capabilities.patch.yml'])
  const on = parse(mobileReleaseComposition({ webAppDir, features: ['web-search', 'trajectory'] }).generatedPatches['35-mobile-capabilities.patch.yml'])
  for (const id of ['web-search-deepseek', 'web-deepseek-api', 'ui-trajectory']) {
    assert.equal(off.find(row => row.id === id).disabled, true)
    assert.equal(on.find(row => row.id === id).disabled, false)
  }
  assert.equal(off.find(row => row.id === 'tool-web').disabled, false)
  for (const id of ['mcp-manager', 'plugin-manager']) {
    assert.equal(off.find(row => row.id === id).disabled, true)
    const inserted = off.flatMap(row => row.insert ?? []).find(row => row.id === 'mobile-' + id)
    assert.equal(inserted.name, `@dshm/plugin-mobile-capability-policy/${id}`)
    assert.notEqual(inserted.disabled, true)
  }
  assert.equal(release.capabilities.mcpHttp, 'retained')
  assert.equal(release.capabilities.builtInPluginConfiguration, 'retained')
  assert.doesNotMatch(release.generatedPatches['35-mobile-capabilities.patch.yml'], /__features|!!js/)
  assert.throws(() => mobileReleaseComposition({ webAppDir, features: ['unknown'] }), /Unknown mobile feature/)
  assert.throws(() => mobileReleaseComposition({ webAppDir, features: ['schedule'] }), /background delivery provider/)
})

test('release can insert explicitly supplied implementation plugins without enabling provider skeletons', () => {
  const plugin = { id: 'fixture-plugin', name: '@dshm/fixture-implementation' }
  const release = mobileReleaseComposition({ webAppDir, extraPlugins: [plugin] })
  const rows = parse(release.generatedPatches['35-mobile-capabilities.patch.yml'])
  assert.deepEqual(rows.at(-1), { insert: [plugin] })
  assert.ok(!release.patchNames.includes('00-providers.patch.yml'))
})
