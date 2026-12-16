import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mobilePresetsPatch } from '../../packages/profile-mobile/mobile-presets.mjs'

const { parse } = createRequire(import.meta.url)('../../.tools/node_modules/yaml')
const options = { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value) => value }] }
const webApp = new URL('../../node_modules/@deepseek-ai/dsh-web-app/', import.meta.url)

test('mobile overlay preserves upstream rows while replacing search and limiting unsupported capabilities', () => {
  const patch = mobilePresetsPatch(fileURLToPath(webApp))
  const [declarations, registry] = parse(patch, options)
  assert.deepEqual(registry, { id: 'agent-preset-registry', config: { default: 'standard-mobile' } })
  assert.equal(declarations.insert.length, 2)
  for (const [i, id] of ['standard', 'cordis'].entries()) {
    const source = readFileSync(new URL(`presets/${id}.patch.yml`, webApp), 'utf8')
    const expected = parse(source, options)[0].insert[0]
    const disabled = new Set(['tool-bash', 'tool-pwsh', 'workflow-ptc', 'tool-workflow'])
    if (id === 'cordis') disabled.add('tool-cordis')
    const visit = (rows) => {
      for (const row of rows) {
        if (disabled.has(row.id) || ['office-kit', 'tool-office', 'skill-office', 'tool-schedule'].includes(row.id)) row.disabled = true
        if (row.id === 'tool-fs-search') Object.assign(row, { name: '@dshm/plugin-mobile-fs-search', config: {}, disabled: false })
        if (row.id === 'persona') row.config.prefix = declarations.insert[i].config.plugins.find(plugin => plugin.id === 'persona').config.prefix
        if (row.group) visit(row.config)
      }
    }
    visit(expected.config.plugins)
    expected.id += '-mobile'
    expected.config.id += '-mobile'
    expected.config.name = i === 0 ? 'Standard Mobile' : 'Cordis Mobile'
    assert.deepEqual(declarations.insert[i], expected)
  }
  assert.match(patch, /!!js process\.getBuiltinModule/)
})
