// One isolated native + txiki adapter acceptance entry; no product app data is used.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join, dirname, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { hostSourceAliases } from '../../../build/host-map.mjs'
import assert from 'node:assert/strict'
import { loadToolchain } from '../../../scripts/toolchain.mjs'
const root = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))))
const args = process.argv.slice(2)
const keep = args.includes('--keep'), prepareOnly = args.includes('--prepare-only')
const positional = args.filter(value => !value.startsWith('--'))
const [serial, abi, python] = positional
assert.equal(positional.length, 3, 'usage: node apps/android/image/test-device.mjs emulator-N x86_64|arm64-v8a <absolute Pillow python.exe> [--keep] [--prepare-only]')
assert(args.every(value => !value.startsWith('--') || ['--keep', '--prepare-only'].includes(value)), 'unknown option')
assert(/^emulator-\d+$/.test(serial), 'only emulator serials are supported')
assert(['arm64-v8a', 'x86_64'].includes(abi), 'unsupported ABI')
assert(isAbsolute(python) && existsSync(python), 'Pillow Python must be an explicit existing absolute path')
const tools = loadToolchain()
const parent = join(tools.build, 'android-image-fixtures')
mkdirSync(parent, { recursive: true })
const fixture = mkdtempSync(join(parent, 'evidence-'))
const remote = '/data/local/tmp/dshm-image-test-' + randomUUID()
const adb = join(tools.root, 'android-sdk/platform-tools/adb.exe')
const run = values => execFileSync(adb, ['-s', serial, ...values], { encoding: 'utf8', timeout: 120000 })
let created = false
try {
  execFileSync(python, [join(root, 'apps/android/image/fixtures.py'), fixture], { stdio: 'inherit', timeout: 60000 })
  assert(readdirSync(fixture).includes('alpha.png'), 'fixture generation incomplete')
  const adapterBundle = join(fixture, 'test-txiki.mjs')
  const esbuild = createRequire(import.meta.url).resolve('@esbuild/win32-x64/esbuild.exe')
  execFileSync(esbuild, [join(root, 'apps/android/image/test-txiki.mjs'), '--bundle', '--platform=neutral', '--format=esm', '--target=es2022', '--outfile=' + adapterBundle,
    ...Object.entries(hostSourceAliases(root)).map(([name, path]) => '--alias:' + name + '=' + path)], { stdio: 'inherit', timeout: 60000 })
  if (prepareOnly) {
    console.log('RESULT PASS (image fixtures prepared; no device acceptance claimed)')
  } else {
    run(['shell', 'mkdir', remote]); created = true
    run(['push', join(tools.out, 'android-' + abi, 'libdshm_image.so'), remote + '/helper'])
    for (const name of readdirSync(fixture)) run(['push', join(fixture, name), remote + '/' + name])
    run(['push', join(tools.build, 'txiki-android-' + abi, 'tjs'), remote + '/tjs'])
    run(['shell', 'chmod', '700', remote + '/helper', remote + '/tjs'])
    function invoke(values, expected) {
      let text
      try { text = run(['shell', remote + '/helper', ...values]) } catch (error) { text = error.stdout }
      const result = JSON.parse(String(text).trim())
      assert.equal(result.error, expected)
      return result
    }
    const inspect = (name, expected, pixels = '64000000', dimension = '65535') => invoke(['inspect', remote + '/' + name, pixels, dimension], expected)
    for (const name of ['opaque.png', 'opaque.jpg', 'alpha.png']) {
      const facts = inspect(name); assert.equal(facts.width, 40); assert.equal(facts.height, 24); assert.equal(facts.hasAlpha, name === 'alpha.png')
    }
    for (const name of ['truncated-opaque.png', 'truncated-opaque.jpg', 'trailing-opaque.png', 'trailing-opaque.jpg', 'bad-crc.png']) inspect(name, 'INVALID_IMAGE')
    for (const name of ['exif.jpg', 'animated.png', 'static.webp', 'static.gif']) inspect(name, 'ENOTSUP')
    inspect('huge.png', 'IMAGE_DIMENSION_TOO_LARGE')
    inspect('opaque.png', 'IMAGE_TOO_MANY_PIXELS', '1')
    inspect('opaque.jpg', 'IMAGE_DIMENSION_TOO_LARGE', '64000000', '10')
    for (const [source, mime, output] of [['opaque.jpg', 'image/jpeg', 'scaled.jpg'], ['alpha.png', 'image/png', 'scaled.png']]) {
      invoke(['transform', remote + '/' + source, '64000000', '65535', remote + '/' + output, '20', '12', mime, '85'])
      const facts = inspect(output)
      assert.equal(facts.width, 20); assert.equal(facts.height, 12); assert.equal(facts.hasMetadata, false); assert.equal(facts.hasAlpha, source === 'alpha.png')
      run(['pull', remote + '/' + output, join(fixture, output)])
    }
    const adapter = run(['shell', remote + '/tjs', 'run', remote + '/test-txiki.mjs', remote])
    process.stdout.write(adapter)
    assert(adapter.includes('txiki native image adapter real PNG/JPEG transform/inspect/cleanup passed'))
    console.log('RESULT PASS (Android native helper + txiki image adapter: PNG/JPEG/alpha/scale/corruption/budgets/unsupported inputs)')
  }
} finally {
  if (keep) console.log('image evidence retained: host=' + fixture + (created ? ' remote=' + remote : ''))
  else {
    try {
      if (created) {
        assert(/^\/data\/local\/tmp\/dshm-image-test-[a-f0-9-]+$/.test(remote))
        assert.equal(run(['shell', 'realpath', remote]).trim(), remote)
        run(['shell', 'rm', '-rf', remote])
      }
    } finally {
      const actual = resolve(fixture), base = resolve(parent)
      assert(actual.startsWith(base + '\\') || actual.startsWith(base + '/'))
      rmSync(actual, { recursive: true, force: true })
    }
  }
}
