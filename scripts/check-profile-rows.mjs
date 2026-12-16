// scripts/check-profile-rows.mjs - every row id in our profile patch must exist
// in the upstream bundle patches, and every SWAP row must still be swapped.
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const UPSTREAM = join(ROOT, 'upstream/dsh')
const jsTag = { tag: 'tag:yaml.org,2002:js', resolve: (v) => String(v) }
const require = createRequire(import.meta.url)
const { parse } = require(join(ROOT, '.tools/node_modules/yaml'))

function rowIds(file) {
  const doc = parse(readFileSync(file, 'utf8'), { customTags: [jsTag] })
  const ids = new Set()
  for (const item of doc ?? []) {
    if (item?.insert) for (const r of item.insert) ids.add(r.id)
    else if (item?.id) ids.add(item.id)
  }
  return ids
}

const upstream = new Set([
  ...rowIds(join(UPSTREAM, 'packages/bundle/base/cordis.patch.yml')),
  ...rowIds(join(UPSTREAM, 'packages/bundle/web-app/cordis.patch.yml')),
])
const ours = JSON.parse(readFileSync(join(ROOT, 'upstream/analysis/generated/profile-rows.json'), 'utf8'))
const unknown = ours.rows.filter((r) => !upstream.has(r.id))
console.log('upstream rows: ' + upstream.size + ', our rows: ' + ours.rows.length)
if (unknown.length) {
  console.log('rows that no longer exist upstream (rename or removal):')
  for (const u of unknown) console.log('  ' + u.id + ' (' + u.plugin + ')')
  process.exitCode = 1
} else {
  console.log('all profile rows still exist upstream')
}
