import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../../', import.meta.url))

// Negative fixtures must never become release evidence simply because no tests ran.
for (const args of [[], ['packages/core/session'], ['../../packages/host/core-fs']]) {
  test('upstream contract entry rejects unexecuted or invalid targets: ' + JSON.stringify(args), () => {
    const result = spawnSync(process.execPath, ['tests/contract/run.mjs', ...args], { cwd: root, encoding: 'utf8', timeout: 10000 })
    assert.equal(result.error, undefined)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /contract: (?:NOT EXECUTED|missing or invalid)/)
    assert.doesNotMatch(result.stdout + result.stderr, /RESULT PASS/)
  })
}
test('required Android spec bundling rejects a nonexistent requested entry', () => {
  const result = spawnSync(process.execPath, ['build/bundle-spec.mjs', 'tests/engine/nonexistent-required-spec.mjs'], { cwd: root, encoding: 'utf8', timeout: 10000 })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /required spec entry missing/)
  assert.doesNotMatch(result.stdout, /bundled 1 spec/)
})
