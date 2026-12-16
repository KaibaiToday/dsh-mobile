import assert from 'node:assert/strict'
import { existsSync, rmSync } from 'node:fs'
import { join, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import {
  ROOT, RUNTIME_LOG_ROOT, TMP_ROOT, createTempDir, runtimeLogMonth, runtimeLogPath,
} from '../../scripts/workspace-paths.mjs'

test('workspace helpers keep scratch under .tmp and raw logs under logs/runtime/YYYY-MM', () => {
  assert.equal(TMP_ROOT, join(ROOT, '.tmp'))
  assert.equal(RUNTIME_LOG_ROOT, join(ROOT, 'logs', 'runtime'))
  assert.equal(runtimeLogMonth(new Date(2026, 10, 19, 12)), '2026-11')

  const directory = createTempDir('workspace-layout-')
  try {
    assert.ok(directory.startsWith(TMP_ROOT + sep))
    assert.equal(existsSync(directory), true)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }

  const log = runtimeLogPath('workspace-layout-test.log', new Date(2026, 10, 19, 12))
  assert.equal(log, join(RUNTIME_LOG_ROOT, '2026-11', 'workspace-layout-test.log'))
})

test('repository root passes the workspace layout gate', () => {
  const result = spawnSync(process.execPath, ['scripts/check-workspace-layout.mjs'], {
    cwd: ROOT, encoding: 'utf8', timeout: 10000,
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /workspace layout OK/)
})
