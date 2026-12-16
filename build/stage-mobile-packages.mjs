import * as esbuild from 'esbuild'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** Stage only explicitly selected owned implementations, retaining public service identities. */
export async function stageMobilePackages(root, stage, imports, directories) {
  for (const directory of directories) {
    const pkgDir = join(root, directory)
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    const target = join(stage, 'node_modules', pkg.name)
    mkdirSync(target, { recursive: true })
    const exported = {}
    for (const [key, source] of Object.entries(pkg.exports ?? { '.': './src/index.ts' })) {
      if (typeof source !== 'string') throw new Error('Unsupported owned export: ' + pkg.name + ':' + key)
      if (!existsSync(join(pkgDir, source))) throw new Error('Missing selected mobile implementation: ' + pkg.name + ':' + key)
      const output = key === '.' ? 'index.js' : key.slice(2).replaceAll('/', '-') + '.js'
      if (key === './client') {
        // DSH serves client artifacts as classic scripts and materializes their CJS
        // factories lazily. Plain ESM cannot register in the browser module table.
        const result = await esbuild.build({ entryPoints: [join(pkgDir, source)],
          bundle: true, format: 'cjs', platform: 'browser', write: false,
          target: 'es2022', packages: 'external', logLevel: 'error' })
        writeFileSync(join(target, output),
          'window.__ModuleLoader__.load({id:' + JSON.stringify(pkg.name) + ',factory:function(require){\n'
          + 'var module={exports:{}};var exports=module.exports;\n'
          + result.outputFiles[0].text + '\nreturn module.exports;\n}});\n')
      } else {
        await esbuild.build({ entryPoints: [join(pkgDir, source)], outfile: join(target, output),
          bundle: true, format: 'esm', platform: 'neutral',
          target: 'es2022', packages: 'external', logLevel: 'error' })
      }
      exported[key] = './' + output
      imports[pkg.name + (key === '.' ? '' : key.slice(1))] = 'file:///data/local/tmp/node_modules/' + pkg.name + '/' + output
    }
    writeFileSync(join(target, 'package.json'), JSON.stringify({ ...pkg, main: exported['.'], exports: exported }, null, 2) + '\n')
  }
}
