import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/** Resolve declared package exports so every build uses the same builtin subpath. */
export function hostPackageEntries(root = ROOT) {
  const entries = new Map()
  for (const directory of readdirSync(join(root, 'packages/host'))) {
    const manifest = join(root, 'packages/host', directory, 'package.json')
    if (!existsSync(manifest)) continue
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    for (const [key, target] of Object.entries(pkg.exports ?? {})) {
      if (typeof target !== 'string' || !key.startsWith('.')) throw new Error('Unsupported host export: ' + pkg.name + ':' + key)
      const source = resolve(dirname(manifest), target)
      if (!existsSync(source)) throw new Error('Missing host export: ' + source)
      const specifier = pkg.name + (key === '.' ? '' : key.slice(1))
      entries.set(specifier, { source, relative: relative(root, source).replaceAll('\\', '/'),
        output: directory + (key === '.' ? '' : '-' + key.slice(2).replaceAll('/', '-')) + '.js' })
    }
  }
  return entries
}

/** Derive source and output aliases from the sole node:* manifest. */
export function hostModuleMap(root = ROOT) {
  const manifest = JSON.parse(readFileSync(join(root, 'packages/host/manifest.json'), 'utf8'))
  const packages = hostPackageEntries(root)
  const modules = new Map()
  for (const [specifier, declaration] of Object.entries(manifest.modules)) {
    const entry = packages.get(declaration.package)
    if (!entry) throw new Error('Unresolved host mapping: ' + specifier + ' -> ' + declaration.package)
    modules.set(specifier, { ...entry, package: declaration.package, status: declaration.status })
    modules.set(specifier.slice(5), { ...entry, package: declaration.package, status: declaration.status })
  }
  return { manifest, packages, modules }
}

/** Bundle aliases include package exports and both builtin spellings. */
export function hostSourceAliases(root = ROOT) {
  const { packages, modules } = hostModuleMap(root)
  return Object.fromEntries([...packages, ...modules].map(([specifier, entry]) => [specifier, entry.source]))
}
