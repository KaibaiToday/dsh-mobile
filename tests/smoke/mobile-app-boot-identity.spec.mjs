// Run against the generated device layout after build/bundle-dsh.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')

test('the mobile launcher and config editor use the same staged app-boot module', () => {
  const packageName = '@deepseek-ai/dsh-app-boot'
  const bundle = read('dist-dsh/dsh-app.mjs')
  const { imports } = JSON.parse(read('.stage/import-map.json'))
  const importer = /from\s+["']@deepseek-ai\/dsh-app-boot["']/
  assert.match(bundle, importer, 'launcher must leave app-boot external')
  assert.doesNotMatch(bundle, /bootstrapIncludes/, 'launcher must not duplicate the root Include registry')
  assert.match(read('.stage/node_modules/@deepseek-ai/dsh-config-editor/lib/index.js'), importer)
  const target = new URL(imports[packageName])
  assert.equal(target.protocol, 'file:')
  assert.match(target.pathname, /\/node_modules\/@deepseek-ai\/dsh-app-boot\/lib\/index\.js$/)
  assert.match(read(`.stage/${target.pathname.slice(target.pathname.indexOf('/node_modules/') + 1)}`), /bootstrapIncludes/)
})
