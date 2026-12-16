// Validate the actual npm web release, generated feature overlay, and nested Agent presets.
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { mobileReleaseComposition } from '../packages/profile-mobile/release-composition.mjs'
import { mobileImplementationDirectories } from '../packages/profile-mobile/release-implementations.mjs'
import { hostModuleMap } from '../build/host-map.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)
const { parse } = require(join(root, '.tools/node_modules/yaml'))
const options = { customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: value => value }] }
const read = file => parse(readFileSync(file, 'utf8'), options)
const release = mobileReleaseComposition({ webAppDir: join(root, 'node_modules/@deepseek-ai/dsh-web-app'), features: process.env.DSHM_FEATURES ?? '' })
const rows = new Map()
const errors = []
let composed = []
function apply(patch, label) {
  composed = applyEntryPatches(composed, patch, (...warning) => errors.push(label + ': ' + warning.map(String).join(' ')))
  rows.clear()
  const index = list => {
    for (const row of list) {
      if (rows.has(row.id)) errors.push(label + ': duplicate row id ' + row.id)
      rows.set(row.id, row)
      if (row.group && Array.isArray(row.config)) index(row.config)
    }
  }
  index(composed)
}
for (const name of ['dsh-base', 'dsh-web-app']) apply(read(join(root, 'node_modules/@deepseek-ai', name, 'cordis.patch.yml')), name)
const webManifest = JSON.parse(readFileSync(join(root, 'node_modules/@deepseek-ai/dsh-web-app/package.json'), 'utf8'))
for (const patch of webManifest.dsh.bundle.patch.filter(file => file !== './cordis.patch.yml')) apply(read(join(root, 'node_modules/@deepseek-ai/dsh-web-app', patch)), patch)
for (const name of release.patchNames) apply(release.generatedPatches[name] ? parse(release.generatedPatches[name], options) : read(join(root, 'packages/profile-mobile/patches', name)), name)
const owned = new Set(mobileImplementationDirectories.map(directory => JSON.parse(readFileSync(join(root, directory, 'package.json'), 'utf8')).name))
function check(list, parent) {
  for (const row of list) {
    const where = parent + '/' + row.id
    if (row.disabled === true) continue
    if (row.name?.startsWith('@dshm/') && !owned.has(row.name.split('/').slice(0, 2).join('/'))) errors.push(where + ': owned implementation not staged: ' + row.name)
    if (row.name?.startsWith('@deepseek-ai/')) {
      const name = row.name.split('/').slice(0, 2).join('/')
      if (!existsSync(join(root, 'node_modules', name, 'package.json'))) errors.push(where + ': unavailable npm plugin ' + row.name)
    }
    if (row.group === true && Array.isArray(row.config)) check(row.config, where)
  }
}
check([...rows.values()], 'root')
for (const name of ['standard', 'cordis']) {
  const declaration = rows.get('preset-' + name + '-mobile')
  if (!declaration) { errors.push('missing mobile preset ' + name); continue }
  check(declaration.config.plugins, name + '-mobile')
  const search = declaration.config.plugins.find(row => row.id === 'tool-fs-search')
  if (search?.name !== '@dshm/plugin-mobile-fs-search' || search.disabled !== false) errors.push('desktop search still selected by ' + name)
}
const { modules } = hostModuleMap(root)
console.log('actual npm release: ' + release.patchNames.length + ' overlays, ' + rows.size + ' root declarations, ' + modules.size / 2 + ' builtin mappings')
if (errors.length) { for (const error of errors) console.error(error); process.exitCode = 1 }
else console.log('composition OK (APK overlays and both Agent presets)')
