import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { mobilePresetsPatch } from './mobile-presets.mjs'
import { mobileReleasePatchNames } from './release-layout.mjs'
import { mobileImplementationRows } from './release-implementations.mjs'

const { parse, stringify } = createRequire(import.meta.url)('../../.tools/node_modules/yaml')
const options = { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: value => value }] }

/** Resolve feature gates before boot so no runtime __features global is needed. */
export function mobileReleaseComposition({ webAppDir, features = [], extraPlugins = [] }) {
  const flags = parse(readFileSync(new URL('./features.yml', import.meta.url), 'utf8')).flags
  const selected = typeof features === 'string' ? features.split(',').filter(Boolean) : [...features]
  for (const flag of selected) {
    if (!Object.hasOwn(flags, flag)) throw new Error(`Unknown mobile feature: ${flag}`)
    if (flag === 'schedule') throw new Error('Mobile schedule requires a background delivery provider; stored tasks are preserved but delivery is unavailable')
  }
  const values = Object.fromEntries(Object.entries(flags).map(([name, flag]) => [name, selected.includes(name) || flag.default === true]))
  const rows = parse(readFileSync(new URL('./patches/20-adapt.patch.yml', import.meta.url), 'utf8'), options)
  for (const row of rows) {
    if (typeof row.disabled !== 'string') continue
    const match = /^!__features\.has\('([^']+)'\)$/.exec(row.disabled)
    if (!match || !Object.hasOwn(values, match[1])) throw new Error(`Unsupported mobile feature expression: ${row.disabled}`)
    row.disabled = !values[match[1]]
  }
  // Fetch works independently of a search API key. Gate search providers, never the whole tool suite.
  const webTool = rows.find(row => row.id === 'tool-web')
  webTool.disabled = false
  for (const id of ['schedule', 'ui-schedule']) rows.find(row => row.id === id).disabled = true
  rows.push(...mobileImplementationRows)
  if (extraPlugins.length) rows.push({ insert: extraPlugins })
  return {
    profile: 'web',
    baseBundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'],
    patchNames: [...mobileReleasePatchNames],
    generatedPatches: {
      '35-mobile-capabilities.patch.yml': stringify(rows),
      '40-mobile-presets.patch.yml': mobilePresetsPatch(webAppDir),
    },
    features: values,
    capabilities: { office: 'unsupported-by-user-decision', backgroundSchedule: 'unavailable', packageInstall: 'provider-required', mcpStdio: 'provider-required', mcpHttp: 'retained', builtInPluginConfiguration: 'retained', webFetch: 'retained', mobileSearch: 'enabled', nativeProviders: [] },
  }
}
