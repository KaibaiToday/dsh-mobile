// scripts/fetch-upstream.mjs - download the read-only upstream clone.
//
// We fetch through Node's fetch (OpenSSL) rather than git: on some Windows hosts
// git/curl fail with 'schannel: AcquireCredentialsHandle failed', while Node works.
//
//   node scripts/fetch-upstream.mjs [--ref master] [--force]
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEST = join(ROOT, 'upstream/dsh')
const ARCHIVE = join(ROOT, 'upstream/archive')
const REPO = 'deepseek-ai/deepseek-harness'
const ref = process.argv.includes('--ref') ? process.argv[process.argv.indexOf('--ref') + 1] : 'master'

if (existsSync(DEST) && !process.argv.includes('--force')) {
  console.log('upstream/dsh already exists (use --force to replace)')
  process.exit(0)
}

const url = 'https://codeload.github.com/' + REPO + '/tar.gz/refs/heads/' + ref
console.log('fetching ' + url)
const res = await fetch(url, { headers: { 'user-agent': 'dshm-fetch' }, signal: AbortSignal.timeout(600000) })
if (!res.ok) { console.log('download failed: HTTP ' + res.status); process.exit(1) }
const bytes = Buffer.from(await res.arrayBuffer())
mkdirSync(ARCHIVE, { recursive: true })
const tgz = join(ARCHIVE, 'dsh-src.tar.gz')
writeFileSync(tgz, bytes)
console.log('downloaded ' + (bytes.length / 1024 / 1024).toFixed(1) + ' MB')

if (existsSync(DEST)) rmSync(DEST, { recursive: true, force: true })
mkdirSync(dirname(DEST), { recursive: true })
execFileSync('tar', ['-xzf', tgz, '-C', join(ROOT, 'upstream')], { stdio: 'inherit' })
const extracted = join(ROOT, 'upstream', 'deepseek-harness-' + ref)
execFileSync('cmd', ['/c', 'ren', extracted, 'dsh'], { stdio: 'inherit' })
console.log('extracted to upstream/dsh')
console.log('next: node scripts/verify-upstream-pristine.mjs --record')
