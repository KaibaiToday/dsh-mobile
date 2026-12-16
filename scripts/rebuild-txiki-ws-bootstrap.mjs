// Rebuild the embedded txiki bootstrap after the Android WebSocket patch.
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

/** Compile the patched bootstrap with a matching host tjsc or the just-built Android tjsc. */
export async function rebuildTxikiWsBootstrap(tools, buildDir, args) {
  const quickjs = join(tools.txiki, 'deps/quickjs/quickjs.c')
  const compilerSource = join(tools.txiki, 'src/qjsc.c')
  const output = join(tools.txiki, 'src/bundles/c/core/core.c')
  const stamp = output + '.dshm-ws-sha256'
  const flag = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const hostTjsc = flag('--ws-bootstrap-tjsc')
  const serial = flag('--ws-bootstrap-device')
  const scratch = join(buildDir, 'dshm-ws-bootstrap')
  const js = join(scratch, 'core.js')
  const c = join(scratch, 'core.c')
  mkdirSync(scratch, { recursive: true })
  const bundled = await build({
    write: false,
    absWorkingDir: tools.txiki,
    entryPoints: ['src/js/core/index.js'],
    outfile: js,
    nodePaths: [join(tools.root, 'txiki-ws-js/node_modules')],
    bundle: true,
    external: ['tjs:*'],
    target: 'esnext',
    platform: 'neutral',
    format: 'esm',
    mainFields: ['main', 'module'],
    minify: true,
    keepNames: true,
  })
  const bytes = bundled.outputFiles[0].contents
  const digest = createHash('sha256').update(bytes).update(readFileSync(quickjs)).update(readFileSync(compilerSource)).digest('hex')
  const stampContents = (compiled) => digest + ' ' + createHash('sha256').update(compiled).digest('hex') + '\n'
  if (existsSync(output) && existsSync(stamp) && readFileSync(stamp, 'utf8') === stampContents(readFileSync(output))) return
  if (!hostTjsc && !serial) {
    throw new Error('Patched txiki bootstrap needs regeneration: pass --ws-bootstrap-tjsc <matching host compiler> or --ws-bootstrap-device <adb serial>')
  }
  writeFileSync(js, bytes)
  const compile = (dst, src) => ['-m', '-s', '-o', dst, '-n', 'tjs:internal/bootstrap', '-p', 'tjs__', src]
  if (hostTjsc) {
    execFileSync(resolve(hostTjsc), compile(c, js), { stdio: 'inherit' })
  } else {
    const adb = join(tools.root, 'android-sdk/platform-tools/adb.exe')
    const run = (...argv) => execFileSync(adb, ['-s', serial, ...argv], { stdio: 'inherit' })
    const remote = '/data/local/tmp/dshm-tjsc-' + randomUUID()
    run('shell', 'mkdir', remote)
    try {
      run('push', join(buildDir, 'tjsc'), remote + '/tjsc')
      run('push', js, remote + '/core.js')
      run('shell', 'chmod', '700', remote + '/tjsc')
      run('shell', remote + '/tjsc', ...compile(remote + '/core.c', remote + '/core.js'))
      run('pull', remote + '/core.c', c)
    } finally {
      const actual = execFileSync(adb, ['-s', serial, 'shell', 'realpath', remote], { encoding: 'utf8' }).trim()
      if (actual !== remote) throw new Error('Unexpected remote bootstrap temporary directory: ' + actual)
      run('shell', 'rm', '-rf', remote)
    }
  }
  const compiled = readFileSync(c)
  writeFileSync(output, compiled)
  writeFileSync(stamp, stampContents(compiled))
}
