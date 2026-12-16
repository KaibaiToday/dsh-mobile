import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { adaptJsonlPublication } from '../../packages/profile-mobile/jsonl-publication.mjs'

test('publication adaptation covers create and migration without changing global fs.link', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jsonl-publish-'))
  try {
    const file = join(dir, 'index.js')
    const original = readFileSync(new URL('../../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/lib/index.js', import.meta.url), 'utf8')
    writeFileSync(file, original)
    adaptJsonlPublication(file)
    const result = readFileSync(file, 'utf8')
    assert(result.includes('await publishNewFile(tmp, finalPath);'))
    assert(result.includes('await publishNewFile(staged, currentPath);'))
    assert(!result.includes('await internals.fs.link('))
    assert(result.includes('link: publishNewFile,'))
    assert(result.includes("code: 'ENOTSUP'"))
    assert.throws(() => adaptJsonlPublication(file), /contract changed/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
