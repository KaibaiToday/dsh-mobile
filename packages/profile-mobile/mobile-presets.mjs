// Derive Android presets from the npm release without changing its files or evaluating !!js.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { isMap, isSeq, parseDocument } = require('../../.tools/node_modules/yaml')
const jsTag = { tag: 'tag:yaml.org,2002:js', resolve: (value) => value }
const unsupported = ['tool-bash', 'tool-pwsh', 'workflow-ptc', 'tool-workflow']
const unavailable = new Set(['office-kit', 'tool-office', 'skill-office', 'tool-schedule'])
const capabilityNotice = 'Mobile capabilities: Office rendering, conversion and recalculation are temporarily unsupported by user decision. Ordinary Office files can still be uploaded, stored and downloaded. Scheduled background delivery is unavailable; do not promise execution after the application closes. Plugin package installation/updates and MCP stdio require an unavailable process provider; use built-in plugin configuration and HTTP MCP instead.'

/** Generate a late web-profile overlay using the same preset definitions as the APK. */
export function mobilePresetsPatch(webAppDir) {
  const parse = (text) => {
    const doc = parseDocument(text, { customTags: [jsTag] })
    if (doc.errors.length) throw doc.errors[0]
    return doc
  }
  const overlay = parse('- insert: []\n- id: agent-preset-registry\n  config:\n    default: standard-mobile\n')
  const insert = overlay.getIn([0, 'insert'], true)
  insert.flow = false
  for (const [base, name] of [['standard', 'Standard Mobile'], ['cordis', 'Cordis Mobile']]) {
    const source = parse(readFileSync(join(webAppDir, 'presets', `${base}.patch.yml`), 'utf8'))
    const row = source.getIn([0, 'insert', 0], true)
    if (!isMap(row) || row.get('id') !== `preset-${base}` || row.getIn(['config', 'id']) !== base) {
      throw new Error(`Unexpected upstream preset declaration: ${base}`)
    }
    row.set('id', `preset-${base}-mobile`)
    row.setIn(['config', 'id'], `${base}-mobile`)
    row.setIn(['config', 'name'], name)
    const disabled = new Set(base === 'cordis' ? [...unsupported, 'tool-cordis'] : unsupported)
    const found = new Set()
    const visit = (rows) => {
      if (!isSeq(rows)) throw new Error(`Invalid plugin list in preset ${base}`)
      for (const plugin of rows.items) {
        if (!isMap(plugin)) throw new Error(`Invalid plugin row in preset ${base}`)
        const id = plugin.get('id')
        if (id === 'tool-fs-search') {
          plugin.set('name', '@dshm/plugin-mobile-fs-search')
          plugin.set('config', overlay.createNode({}))
          plugin.set('disabled', overlay.createNode(false))
          found.add(id)
        }
        if (id === 'persona') {
          const prefix = plugin.getIn(['config', 'prefix'])
          plugin.setIn(['config', 'prefix'], `${prefix ?? ''}\n${capabilityNotice}`)
        }
        if (disabled.has(id) || unavailable.has(id)) {
          // Replace the node: mutating its value would keep the upstream !!js tag.
          plugin.set('disabled', overlay.createNode(true))
          found.add(id)
        }
        if (plugin.get('group') === true) visit(plugin.get('config', true))
      }
    }
    visit(row.getIn(['config', 'plugins'], true))
    for (const id of [...disabled, 'tool-fs-search', 'tool-schedule']) {
      if (!found.has(id)) throw new Error(`Upstream preset ${base} no longer contains ${id}; recheck Android compatibility`)
    }
    insert.add(row)
  }
  return overlay.toString({ lineWidth: 0 })
}
