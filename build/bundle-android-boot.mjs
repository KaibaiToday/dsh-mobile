// build/bundle-android-boot.mjs - flatten the provider, then copy the boot entry.
import * as esbuild from 'esbuild'
import { copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
// The provider is plain TS; transpiling it keeps it a separate file so the already
// bundled dsh-app.mjs does not have to be re-bundled (it has no node:* left).
await esbuild.build({
  entryPoints: [join(ROOT, 'packages/providers/fs-mobile/src/tjs-fs.ts')],
  bundle: true, format: 'esm', platform: 'neutral', target: 'es2022',
  outfile: join(ROOT, 'dist-dsh/tjs-fs.mjs'),
  logLevel: 'error',
})
for (const name of ['boot-android', 'boot-android-web', 'boot-android-headless']) {
  copyFileSync(join(ROOT, 'tests/smoke/' + name + '.mjs'), join(ROOT, 'dist-dsh/' + name + '.mjs'))
}
copyFileSync(join(ROOT, 'packages/profile-mobile/release-layout.mjs'), join(ROOT, 'dist-dsh/release-layout.mjs'))
console.log('ready: dist-dsh/{dsh-app,tjs-fs,boot-android,release-layout}.mjs')