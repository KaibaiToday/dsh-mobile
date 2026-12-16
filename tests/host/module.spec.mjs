// tests/host/module.spec.mjs - node:module reflection helpers.
import { installEngineGlobals } from '../../dist-runtime/index.js'
installEngineGlobals({ entropy: { randomBytes: (n) => new Uint8Array(n) } })

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0
const fail = (name, detail) => { failures++; out('FAIL ' + name + (detail ? ' :: ' + detail : '')) }
const check = async (name, fn) => {
  checks++
  try { if ((await fn()) !== true) fail(name) } catch (e) { fail(name, e && e.stack ? e.stack : String(e)) }
}

import { isBuiltin, createRequire, builtinModules, syncBuiltinESMExports, registerHooks, resolveSpecifier } from '../../dist-host/core-module.js'

/* Fixture tree for resolution semantics: a package whose exports map does NOT expose
 * ./icon — the exact shape dsh-app-boot probes when reading plugin metadata. */
const FIXTURES = {
  '/app/index.js': '',
  '/app/node_modules/fixture-pkg/package.json': JSON.stringify({ name: 'fixture-pkg', exports: { '.': './index.js' } }),
  '/app/node_modules/fixture-pkg/index.js': 'export default 1\n',
}
{
  const enc = new TextEncoder()
  const { setFileSystemProvider } = await import('../../dist-host/core-fs.js')
  const noent = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  const files = new Map(Object.entries(FIXTURES).map(([path, text]) => [path, enc.encode(text)]))
  const dirs = new Set(['/', '/app', '/app/node_modules', '/app/node_modules/fixture-pkg'])
  const stats = (isDir, size) => ({
    size, mode: isDir ? 0o40755 : 0o100644, mtimeMs: 0, atimeMs: 0, ctimeMs: 0, birthtimeMs: 0,
    isFile: () => !isDir, isDirectory: () => isDir, isSymbolicLink: () => false,
  })
  const sync = {
    statSync: (p) => { if (files.has(p)) return stats(false, files.get(p).length); if (dirs.has(p)) return stats(true, 0); throw noent() },
    readFileSync: (p) => { if (!files.has(p)) throw noent(); return files.get(p) },
    accessSync: (p) => { if (!files.has(p) && !dirs.has(p)) throw noent() },
  }
  setFileSystemProvider({
    async stat(p) { return sync.statSync(p) },
    async readFile(p) { return sync.readFileSync(p) },
    async access(p) { return sync.accessSync(p) },
    ...sync,
  })
}

await check('resolve-returns-the-exported-entry', async () => {
  const url = resolveSpecifier('fixture-pkg', new URL('file:///app/index.js'))
  return url !== undefined && url.href === 'file:///app/node_modules/fixture-pkg/index.js'
})

await check('isBuiltin-positive', async () => isBuiltin('fs') === true && isBuiltin('node:fs') === true)
await check('isBuiltin-negative', async () => isBuiltin('left-pad') === false && isBuiltin('node:not-a-builtin') === false)
await check('isBuiltin-covers-closure-modules', async () => {
  for (const name of ['path', 'fs', 'fs/promises', 'crypto', 'stream', 'buffer', 'util', 'zlib', 'module', 'async_hooks', 'vm', 'worker_threads']) {
    if (!isBuiltin(name)) { fail('isBuiltin ' + name); return false }
  }
  return true
})
await check('builtinModules-is-an-array', async () => Array.isArray(builtinModules) && builtinModules.length > 20)
await check('createRequire-reports-a-missing-package', async () => {
  // A package that does not exist is a resolution failure, which Node reports as
  // MODULE_NOT_FOUND. ERR_REQUIRE_UNAVAILABLE is reserved for a package that *does* resolve
  // but whose body this engine cannot execute (no CommonJS loader).
  const require = createRequire('/app/index.js')
  try { require('some-package'); return false } catch (e) { return e.code === 'MODULE_NOT_FOUND' }
})
await check('unexported-subpath-throws-node-code', async () => {
  // The vendored algorithm throws WHATWG-style codes (no ERR_ prefix); upstream's
  // missingResource() only recognizes Node's spelling, so the shim must rename.
  try {
    resolveSpecifier('fixture-pkg/icon', new URL('file:///app/index.js'))
    return false
  } catch (e) {
    return e.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED'
  }
})

await check('noop-hooks-do-not-throw', async () => {
  syncBuiltinESMExports()
  registerHooks()
  return true
})

out('')
out('checks: ' + checks + ', failures: ' + failures)
out(failures === 0 ? 'RESULT PASS' : 'RESULT FAIL')
