// Bundle npm consumer checks against the exact same host aliases as the release.
import { build } from 'esbuild'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hostSourceAliases } from './host-map.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const output = join(root, 'dist-android')
mkdirSync(output, { recursive: true })
for (const name of ['goal-authority', 'agent-goal-loop', 'mobile-web-fetch']) {
await build({
  entryPoints: [join(root, `tests/engine/${name}-android.mjs`)],
  outfile: join(output, name + '.mjs'),
  bundle: true,
  platform: 'neutral',
  format: 'esm',
  target: 'es2022',
  alias: {
    ...hostSourceAliases(root),
    'bare-module-resolve': join(root, 'vendor/bare-module-resolve/index.js'),
    'bare-semver': join(root, 'vendor/bare-semver/index.js'),
  },
  plugins: [{
    name: 'snapshot-npm-attribution-version',
    setup(bundler) {
      // A flattened test has no package-relative metadata directory. Embed only
      // this consumer's pinned metadata; npm files remain unchanged.
      bundler.onLoad({ filter: /dsh-llm[\\/]lib[\\/]index\.js$/ }, ({ path }) => {
        const source = readFileSync(path, 'utf8')
        const anchor = 'const { version } = createRequire(import.meta.url)("../package.json");'
        if (source.split(anchor).length !== 2) throw new Error('npm attribution metadata anchor changed')
        const { version } = JSON.parse(readFileSync(join(root, 'node_modules/@deepseek-ai/dsh-llm/package.json'), 'utf8'))
        return { contents: source.replace(anchor, `const version = ${JSON.stringify(version)};`), loader: 'js' }
      })
    },
  }],
  logLevel: 'warning',
})
console.log('bundled ' + name + '.mjs (npm consumers with release host aliases)')
}
