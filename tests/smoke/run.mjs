// Run actual npm preset mounting and file persistence consumers; a missing bundle is never a pass.
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const suites = [
  'tests/regression/profile-preset-mount.test.mjs',
  'tests/regression/fs-local-io.test.mjs',
  'tests/regression/jsonl-truncate.test.mjs',
  'tests/regression/http-upload-stream.test.mjs',
]
console.log('smoke: npm preset/tool/persistence/upload consumers on Node host adapter; Android verification is separate')
const result = spawnSync(process.execPath, ['--test', '--test-isolation=none', ...suites.map(file => join(root, file))], { cwd: root, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
