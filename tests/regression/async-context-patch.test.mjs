import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { patchTxikiAsyncContext } from '../../scripts/patch-txiki-async-context.mjs'
import { loadToolchain } from '../../scripts/toolchain.mjs'

test('patch replays pristine anchors, rejects drift before writes and is idempotent', () => {
  const root = mkdtempSync(join(tmpdir(), 'dshm-async-patch-'))
  const sourceRoot = loadToolchain().txiki
  const files = ['deps/quickjs/quickjs.h', 'deps/quickjs/quickjs.c', 'src/timers.c', 'src/vm.c']
  try {
    const script = readFileSync(new URL('../../scripts/patch-txiki-async-context.mjs', import.meta.url), 'utf8')
    const batches = [...script.matchAll(/  patch\('([^']+)', ([\s\S]*?)\n  \]\]?[)]/g)]
    assert.equal(batches.length, 4)
    for (const [index, file] of files.entries()) {
      let source = readFileSync(join(sourceRoot, file), 'utf8').replace('/* DSHM_ASYNC_CONTEXT_V1 */\n', '')
      const pairs = Function('return ' + batches[index][2] + (index === 0 ? '\n  ]]' : '\n  ]'))()
      for (const [before, after] of pairs.reverse()) {
        assert.ok(source.includes(after), file + ': missing applied replacement')
        source = source.replace(after, before)
      }
      mkdirSync(join(root, file, '..'), { recursive: true })
      writeFileSync(join(root, file), source)
    }
    const first = join(root, files[0])
    const firstSource = readFileSync(first, 'utf8')
    const last = join(root, files.at(-1))
    const lastSource = readFileSync(last, 'utf8')
    writeFileSync(last, lastSource.replace('TJSRuntime *TJS_NewRuntime(void) {', 'shape drift'))
    assert.throws(() => patchTxikiAsyncContext(root), /anchor drift/)
    assert.equal(readFileSync(first, 'utf8'), firstSource)
    writeFileSync(last, lastSource)
    assert.equal(patchTxikiAsyncContext(root).length, 4)
    assert.equal(patchTxikiAsyncContext(root).length, 0)
    // A valid marker cannot hide damaged C or trigger writes to earlier files.
    const patchedLast = readFileSync(last, 'utf8')
    const snapshots = files.map(file => readFileSync(join(root, file), 'utf8'))
    writeFileSync(last, patchedLast.replace('return JS_GetAsyncContext(ctx);', 'return JS_UNDEFINED;'))
    assert.throws(() => patchTxikiAsyncContext(root), /applied drift/)
    for (let index = 0; index < files.length - 1; index++) assert.equal(readFileSync(join(root, files[index]), 'utf8'), snapshots[index])
    assert.equal(readFileSync(last, 'utf8'), patchedLast.replace('return JS_GetAsyncContext(ctx);', 'return JS_UNDEFINED;'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})
