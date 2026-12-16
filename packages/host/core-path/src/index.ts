/** Host implementation of node:path.
 *
 * Two implementations, one module, mirroring Node's shape: `.posix` is the one a
 * phone uses, `.win32` exists because upstream code still reads `path.win32`
 * (Windows-only branches) and must not crash when it is absent.
 *
 * The contract is Node's behaviour, verified differentially against a fixture
 * generated from Node itself (tests/contract/fixtures/path.cases.mjs).
 */

/** Minimal Node-shaped ParsedPath; Node calls the last field `name`, not `base`. */
export interface ParsedPath {
  root: string
  dir: string
  base: string
  ext: string
  name: string
}

export interface PathModule {
  readonly sep: string
  readonly delimiter: string
  isAbsolute(p: string): boolean
  normalize(p: string): string
  join(...parts: string[]): string
  resolve(...parts: string[]): string
  relative(from: string, to: string): string
  dirname(p: string): string
  basename(p: string, ext?: string): string
  extname(p: string): string
  parse(p: string): ParsedPath
  format(parsed: ParsedPath): string
  toNamespacedPath(p: string): string
}

/** The working directory `resolve()` is relative to; injected so the module stays pure. */
let cwdProvider: () => string = () => {
  const proc = (globalThis as unknown as { process?: { cwd?: () => string } }).process
  if (proc && typeof proc.cwd === 'function') return proc.cwd()
  return '/'
}

/**
 * Point resolve() at another working directory.
 * @param provider - returns the directory resolve() treats as the process cwd.
 */
export function setCwdProvider(provider: () => string): void { cwdProvider = provider }

/** Node's extname rule: a dot at index 0 belongs to the name, and all-dot names have none. */
function extensionOf(base: string): string {
  if (base === '' || base === '.') return ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot) : ''
}

function assertString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new TypeError('The "' + name + '" argument must be of type string')
  return value
}

/* ------------------------------------------------------------------- posix */

const POSIX_SEP = '/'

function posixNormalize(input: string): string {
  const p = assertString(input, 'path')
  if (p === '') return '.'
  const absolute = p.charCodeAt(0) === 47
  const segments: string[] = []
  for (const segment of p.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop()
      else if (!absolute) segments.push('..')
      continue
    }
    segments.push(segment)
  }
  let normalized = (absolute ? '/' : '') + segments.join('/')
  if (normalized === '') normalized = '.'
  // Node keeps a trailing separator (except at the root)
  if (p.length > 1 && p.charCodeAt(p.length - 1) === 47 && normalized !== '/' && normalized !== '.' && !normalized.endsWith('/')) {
    normalized += '/'
  }
  return normalized
}

interface ScanResult { startPart: number; startDot: number; end: number; preDotState: number }

/**
 * Node's right-to-left scan over a path. `start` is where the scan begins:
 * parse() skips the root, extname() does not — and that one difference is why
 * parse('/..') reports ext '.' while extname('/..') reports ''. 
 */
function scanFromRight(p: string, start: number, isSep: (code: number) => boolean): ScanResult {
  let startDot = -1
  let startPart = 0
  let end = -1
  let matchedSlash = true
  let preDotState = 0
  for (let i = p.length - 1; i >= start; i--) {
    const code = p.charCodeAt(i)
    if (isSep(code)) {
      if (!matchedSlash) { startPart = i + 1; break }
      continue
    }
    if (end === -1) { matchedSlash = false; end = i + 1 }
    if (code === 46) {
      if (startDot === -1) startDot = i
      else if (preDotState !== 1) preDotState = 1
    } else if (startDot !== -1) {
      preDotState = -1
    }
  }
  return { startPart, startDot, end, preDotState }
}

/** Node's extension predicate, shared by extname() and the parse() decision. */
function hasExtension(scan: ScanResult): boolean {
  if (scan.startDot === -1) return false
  if (scan.preDotState === 0) return false
  // A dot right after a separator introduces a name, not an extension ('.bashrc').
  return !(scan.preDotState === 1 && scan.startDot === scan.end - 1 && scan.startDot === scan.startPart + 1)
}

function posixBasename(input: string, ext?: string): string {
  const p = assertString(input, 'path')
  if (p.length === 0) return ''
  const isAbs = p.charCodeAt(0) === 47
  const scan = scanFromRight(p, isAbs ? 1 : 0, (code) => code === 47)
  if (scan.end === -1) return ''
  const from = scan.startPart === 0 ? (isAbs ? 1 : 0) : scan.startPart
  const end = scan.end
  let base = p.slice(from, end)
  if (ext !== undefined && base !== ext && base.endsWith(ext)) base = base.slice(0, base.length - ext.length)
  return base
}

function posixExtname(input: string): string {
  const p = assertString(input, 'path')
  if (p.length === 0) return ''
  const scan = scanFromRight(p, 0, (code) => code === 47)
  return hasExtension(scan) ? p.slice(scan.startDot, scan.end) : ''
}

function posixDirname(input: string): string {
  const p = assertString(input, 'path')
  if (p.length === 0) return '.'
  const isAbs = p.charCodeAt(0) === 47
  const scan = scanFromRight(p, isAbs ? 1 : 0, (code) => code === 47)
  if (scan.startPart === 0) return isAbs ? '/' : '.'
  return p.slice(0, scan.startPart - 1)
}

function parseWith(p: string, isSep: (code: number) => boolean, root: string, scanStart?: number): ParsedPath {
  const ret: ParsedPath = { root, dir: '', base: '', ext: '', name: '' }
  if (p.length === 0) return ret
  const rootLen = root.length
  if (rootLen === p.length) { ret.dir = root; return ret }
  const scan = scanFromRight(p, scanStart === undefined ? rootLen : scanStart, isSep)
  const from = scan.startPart === 0 ? rootLen : scan.startPart
  if (scan.end !== -1) {
    ret.base = p.slice(from, scan.end)
    if (hasExtension(scan)) {
      ret.ext = p.slice(scan.startDot, scan.end)
      ret.name = p.slice(from, scan.startDot)
    } else {
      ret.name = ret.base
    }
  }
  if (scan.startPart === 0) ret.dir = root
  else {
    const sliced = p.slice(0, scan.startPart - 1)
    ret.dir = sliced === '' ? root : sliced
  }
  return ret
}

function posixParse(input: string): ParsedPath {
  const p = assertString(input, 'path')
  const isAbs = p.charCodeAt(0) === 47
  return parseWith(p, (code) => code === 47, isAbs ? '/' : '')
}
function posixJoin(...parts: string[]): string {
  const usable = parts.filter((part) => part !== '' && part !== undefined && part !== null)
  if (usable.length === 0) return '.'
  return posixNormalize(usable.join('/'))
}

function posixResolve(...parts: string[]): string {
  let resolved = ''
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = assertString(parts[i], 'path')
    if (part === '') continue
    resolved = resolved === '' ? part : part + '/' + resolved
    if (part.charCodeAt(0) === 47) break
  }
  if (resolved.charCodeAt(0) !== 47) resolved = cwdProvider() + '/' + resolved
  const normalized = posixNormalize(resolved)
  // Node's resolve never returns a trailing separator (normalize keeps it). Callers compare
  // resolved paths for equality — a static server matches its dist root that way — so the
  // trailing slash changes behaviour rather than just formatting.
  return normalized.length > 1 && normalized.charCodeAt(normalized.length - 1) === 47
    ? normalized.slice(0, -1)
    : normalized
}

function posixRelative(from: string, to: string): string {
  const fromResolved = posixResolve(from)
  const toResolved = posixResolve(to)
  if (fromResolved === toResolved) return ''
  const fromParts = fromResolved.split('/').filter((s) => s !== '')
  const toParts = toResolved.split('/').filter((s) => s !== '')
  let common = 0
  while (common < fromParts.length && common < toParts.length && fromParts[common] === toParts[common]) common++
  const up = fromParts.slice(common).map(() => '..')
  return up.concat(toParts.slice(common)).join('/')
}

function posixFormat(parsed: ParsedPath): string {
  const dir = parsed.dir === undefined ? '' : parsed.dir
  const base = parsed.base !== undefined ? parsed.base
    : (parsed.name ?? '') + (parsed.ext ?? '')
  if (dir === '') return base
  return posixDirname(dir) === dir ? dir + base : dir + '/' + base
}

/** POSIX `path` implementation, used on Android and iOS. */
export const posix: PathModule = {
  sep: POSIX_SEP,
  delimiter: ':',
  isAbsolute: (p: string) => assertString(p, 'path').charCodeAt(0) === 47,
  normalize: posixNormalize,
  join: posixJoin,
  resolve: posixResolve,
  relative: posixRelative,
  dirname: posixDirname,
  basename: posixBasename,
  extname: posixExtname,
  parse: posixParse,
  format: posixFormat,
  toNamespacedPath: (p: string) => p,
}

/* ------------------------------------------------------------------- win32 */

const WIN_SEP = '\\'

function isWinSeparator(code: number): boolean { return code === 47 || code === 92 }

function win32Normalize(input: string): string {
  const p = assertString(input, 'path')
  if (p === '') return '.'
  const drive = /^[A-Za-z]:/.exec(p)
  if (drive) {
    const rest = p.slice(2)
    if (rest === '') return drive[0] + WIN_SEP
    const inner = win32Normalize(rest)
    if (inner === '.') return drive[0] + WIN_SEP
    return drive[0] + (isWinSeparator(inner.charCodeAt(0)) ? '' : WIN_SEP) + inner
  }
  const absolute = isWinSeparator(p.charCodeAt(0))
  const unc = absolute && isWinSeparator(p.charCodeAt(1)) && p.slice(2).replace(/[\\/]/g, '').length > 0
  const root = absolute ? (unc ? '\\\\' : '\\') : ''
  const segments: string[] = []
  for (const segment of p.split(/[\\/]/)) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0 && segments[segments.length - 1] !== '..') segments.pop()
      else if (!absolute) segments.push('..')
      continue
    }
    segments.push(segment)
  }
  const joined = root + segments.join(WIN_SEP)
  if (joined === '') return '.'
  const trailing = p.length > 1 && isWinSeparator(p.charCodeAt(p.length - 1))
  const atRoot = joined === root
  return trailing && !atRoot ? joined + WIN_SEP : joined
}

function win32Dirname(input: string): string {
  const p = assertString(input, 'path')
  if (p === '') return '.'
  let end = p.length
  while (end > 1 && isWinSeparator(p.charCodeAt(end - 1))) end--
  const trimmed = p.slice(0, end)
  let idx = -1
  for (let i = trimmed.length - 1; i >= 0; i--) { if (isWinSeparator(trimmed.charCodeAt(i))) { idx = i; break } }
  if (idx < 0) return '.'
  // keep the drive root (C:\) intact
  if (idx === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3)
  if (idx === 0) return trimmed.slice(0, 1)
  let out = trimmed.slice(0, idx)
  while (out.length > 3 && isWinSeparator(out.charCodeAt(out.length - 1)) && !/^[A-Za-z]:[\\/]$/.test(out)) out = out.slice(0, -1)
  if (/^[A-Za-z]:$/.test(out)) return out + WIN_SEP
  return out === '' ? WIN_SEP : out
}

function win32Basename(input: string, ext?: string): string {
  const p = assertString(input, 'path')
  if (p.length === 0) return ''
  const drive = /^[A-Za-z]:[\\/]?/.exec(p)
  const rootLen = drive ? drive[0].length : (isWinSeparator(p.charCodeAt(0)) ? 1 : 0)
  const scan = scanFromRight(p, rootLen, isWinSeparator)
  if (scan.end === -1) return ''
  const from = scan.startPart === 0 ? rootLen : scan.startPart
  const end = scan.end
  let base = p.slice(from, end)
  if (ext !== undefined && base !== ext && base.endsWith(ext)) base = base.slice(0, base.length - ext.length)
  return base
}

function win32Extname(input: string): string {
  const p = assertString(input, 'path')
  if (p.length === 0) return ''
  const scan = scanFromRight(p, 0, isWinSeparator)
  return hasExtension(scan) ? p.slice(scan.startDot, scan.end) : ''
}

function win32Join(...parts: string[]): string {
  const usable = parts.filter((part) => part !== '' && part !== undefined && part !== null)
  if (usable.length === 0) return '.'
  return win32Normalize(usable.join(WIN_SEP))
}

function win32Resolve(...parts: string[]): string {
  let resolved = ''
  let absolute = false
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = assertString(parts[i], 'path')
    if (part === '') continue
    resolved = resolved === '' ? part : part + WIN_SEP + resolved
    if (isWinSeparator(part.charCodeAt(0)) || /^[A-Za-z]:/.test(part)) { absolute = true; break }
  }
  if (!absolute) resolved = cwdProvider() + WIN_SEP + resolved
  else if (!/^[A-Za-z]:/.test(resolved) && isWinSeparator(resolved.charCodeAt(0))) {
    // '/a' on Windows means 'current drive'\a'
    const drive = /^([A-Za-z]):/.exec(cwdProvider())
    if (drive) resolved = drive[1] + ':' + resolved
  }
  const hadTrailing = isWinSeparator(resolved.charCodeAt(resolved.length - 1))
  let normalized = win32Normalize(resolved)
  const drive = /^([A-Za-z]):/.exec(normalized)
  if (drive) normalized = drive[1].toUpperCase() + normalized.slice(1)
  // Same contract as the POSIX face: resolve drops a trailing separator. normalize keeps it,
  // and callers compare resolved paths for equality.
  if (hadTrailing && !isWinSeparator(normalized.charCodeAt(normalized.length - 1)) && normalized.length > 3 && !/^[A-Za-z]:$/.test(normalized)) normalized = normalized.slice(0, -1)
  return normalized
}


function win32Relative(from: string, to: string): string {
  const fromResolved = win32Resolve(from).toLowerCase()
  const toResolved = win32Resolve(to).toLowerCase()
  const fromParts = fromResolved.split(/[\\/]/).filter(Boolean)
  const toParts = toResolved.split(/[\\/]/).filter(Boolean)
  let common = 0
  while (common < fromParts.length && common < toParts.length && fromParts[common] === toParts[common]) common++
  const up = fromParts.slice(common).map(() => '..')
  return up.concat(toParts.slice(common)).join(WIN_SEP)
}

function win32Parse(input: string): ParsedPath {
  const p = assertString(input, 'path')
  const drive = /^[A-Za-z]:[\\/]?/.exec(p)
  if (drive) return parseWith(p, isWinSeparator, drive[0])
  return parseWith(p, isWinSeparator, isWinSeparator(p.charCodeAt(0)) ? p.slice(0, 1) : '', 0)
}
function win32Format(parsed: ParsedPath): string {
  const dir = parsed.dir === undefined ? '' : parsed.dir
  const base = parsed.base !== undefined ? parsed.base : (parsed.name ?? '') + (parsed.ext ?? '')
  if (dir === '') return base
  return isWinSeparator(dir.charCodeAt(dir.length - 1)) ? dir + base : dir + WIN_SEP + base
}

/** win32 `path` implementation; kept only so upstream's Windows branches can load. */
export const win32: PathModule = {
  sep: WIN_SEP,
  delimiter: ';',
  isAbsolute: (p: string) => {
    const s = assertString(p, 'path')
    return isWinSeparator(s.charCodeAt(0)) || /^[A-Za-z]:[\\/]/.test(s)
  },
  normalize: win32Normalize,
  join: win32Join,
  resolve: win32Resolve,
  relative: win32Relative,
  dirname: win32Dirname,
  basename: win32Basename,
  extname: win32Extname,
  parse: win32Parse,
  format: win32Format,
  toNamespacedPath: (p: string) => {
    if (p === '') return p
    let resolved = win32Resolve(p)
    while (resolved.length > 3 && isWinSeparator(resolved.charCodeAt(resolved.length - 1))) resolved = resolved.slice(0, -1)
    if (/^[A-Za-z]:[\\/]$/.test(resolved)) resolved = resolved.slice(0, 2) + WIN_SEP
    else if (/^[A-Za-z]:$/.test(resolved)) resolved = resolved + WIN_SEP
    if (resolved.startsWith('\\\\')) return '\\\\?\\UNC\\' + resolved.slice(2)
    return '\\\\?\\' + resolved
  },
}

/* ------------------------------------------------------------------ default */

/** Default export mirrors Node on a POSIX host: the phone is never win32. */
const pathModule: PathModule & { posix: PathModule; win32: PathModule } = {
  ...posix,
  posix,
  win32,
}

export default pathModule
export const sep = posix.sep
export const delimiter = posix.delimiter
export const isAbsolute = posix.isAbsolute
export const normalize = posix.normalize
export const join = posix.join
export const resolve = posix.resolve
export const relative = posix.relative
export const dirname = posix.dirname
export const basename = posix.basename
export const extname = posix.extname
export const parse = posix.parse
export const format = posix.format
export const toNamespacedPath = posix.toNamespacedPath
