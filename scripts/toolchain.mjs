// scripts/toolchain.mjs - resolve every build tool from a CONFIG FILE, never PATH.
//
// The machine's PATH is left untouched: nothing here reads or writes it. Lookup
// order for the config:
//   1. --toolchain <file>
//   2. $DSHM_TOOLCHAIN_CONFIG
//   3. %LOCALAPPDATA%\dshm-toolchain\toolchain.json
//   4. <repo>/toolchain.json
//
// Every path inside the config is relative to its `root`, so the file stays
// portable; absolute values are accepted for one-off overrides.
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

// The toolchain lives inside the project by default: it keeps builds reproducible
// from one folder and makes removal a single directory delete. The old
// %LOCALAPPDATA% location stays supported so existing checkouts keep working.
const REPO_TOOLCHAIN = join(ROOT, '.toolchain')
const LEGACY_TOOLCHAIN = join(process.env.LOCALAPPDATA ?? ROOT, 'dshm-toolchain')
const DEFAULT_ROOT = existsSync(join(REPO_TOOLCHAIN, 'toolchain.json')) || !existsSync(join(LEGACY_TOOLCHAIN, 'toolchain.json'))
  ? REPO_TOOLCHAIN
  : LEGACY_TOOLCHAIN

const DEFAULTS = {
  root: DEFAULT_ROOT,
  tools: {
    cmake: 'tools/cmake/bin/cmake.exe',
    ninja: 'tools/ninja/ninja.exe',
    python: 'tools/python/python.exe',
  },
  ndk: 'android-ndk-r27c',
  txiki: 'txiki.js',
  build: 'build',
  out: 'out',
}

/** Find the config file without touching PATH or any global state. */
export function findConfigPath(argv = process.argv.slice(2)) {
  const flag = argv.indexOf('--toolchain')
  if (flag >= 0 && argv[flag + 1]) return argv[flag + 1]
  if (process.env.DSHM_TOOLCHAIN_CONFIG) return process.env.DSHM_TOOLCHAIN_CONFIG
  const local = join(DEFAULT_ROOT, 'toolchain.json')
  if (existsSync(local)) return local
  const legacy = join(LEGACY_TOOLCHAIN, 'toolchain.json')
  if (existsSync(legacy)) return legacy
  const inRepo = join(ROOT, 'toolchain.json')
  if (existsSync(inRepo)) return inRepo
  return null
}

function resolvePath(base, value) { return isAbsolute(value) ? value : join(base, value) }

/**
 * Load the toolchain description.
 * @param argv - arguments to look for --toolchain in.
 * @returns absolute paths plus a `missing` list, so callers can fail with context.
 */
export function loadToolchain(argv = process.argv.slice(2)) {
  const configPath = findConfigPath(argv)
  const config = configPath ? { ...DEFAULTS, ...JSON.parse(readFileSync(configPath, 'utf8')) } : DEFAULTS
  const base = config.root
  const tool = (name) => resolvePath(base, config.tools[name] ?? DEFAULTS.tools[name])
  const paths = {
    configPath,
    root: base,
    cmake: tool('cmake'),
    ninja: tool('ninja'),
    python: tool('python'),
    ndk: resolvePath(base, config.ndk),
    txiki: resolvePath(base, config.txiki),
    build: resolvePath(base, config.build),
    out: resolvePath(base, config.out),
  }
  paths.missing = ['cmake', 'ninja', 'python', 'ndk', 'txiki'].filter((key) => {
    const value = paths[key]
    return typeof value === 'string' && !existsSync(value)
  })
  return paths
}

/**
 * Fail early with an actionable message instead of a stack trace deep in a build.
 * @param paths - value returned by loadToolchain().
 */
export function assertToolchain(paths) {
  if (paths.missing.length === 0) return paths
  const detail = paths.missing.map((key) => '  ' + key + ': ' + paths[key]).join('\n')
  throw new Error(
    'toolchain incomplete' + (paths.configPath ? ' (' + paths.configPath + ')' : ' (no config found)') + '\n' +
    'missing:\n' + detail + '\n' +
    'run: node scripts/setup-toolchain.mjs   # or write a toolchain.json',
  )
}

/** Print resolved paths and versions; used by `npm run toolchain:info`. */
export function describeToolchain(paths = loadToolchain()) {
  const line = (label, value) => console.log('  ' + label.padEnd(8) + value)
  line('config', paths.configPath ?? '(defaults, no file)')
  line('root', paths.root)
  for (const key of ['cmake', 'ninja', 'python']) {
    const tool = paths[key]
    if (!existsSync(tool)) { line(key, tool + '  [MISSING]'); continue }
    let version = ''
    try { version = String(execFileSync(tool, key === 'ninja' ? ['--version'] : ['--version'], { encoding: 'utf8' })).split('\n')[0].trim() } catch { version = '(version probe failed)' }
    line(key, tool + '  ' + version)
  }
  line('ndk', paths.ndk + (existsSync(paths.ndk) ? '' : '  [MISSING]'))
  line('txiki', paths.txiki + (existsSync(paths.txiki) ? '' : '  [MISSING]'))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) describeToolchain()
