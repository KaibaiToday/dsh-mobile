import * as fs from 'node:fs/promises'
import { resolve, relative, sep, basename } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-llm'

const VCS = new Set(['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'])
const FILE_BYTES = 4 * 1024 * 1024
const TOTAL_BYTES = 20 * 1024 * 1024
const MAX_ENTRIES = 50_000

/** Preserve search error codes for the tool registry's error envelope. */
export class SearchError extends HarnessError {
  constructor(message: string, code: string) { super(message, code) }
}

function invalid(message: string): never { throw new SearchError(message, 'SEARCH_INVALID_PATTERN') }
function check(signal?: AbortSignal): void {
  if (signal?.aborted) throw new SearchError('Search cancelled (timeout or caller cancellation).', 'SEARCH_ABORTED')
}
async function yieldSearch(signal?: AbortSignal): Promise<void> {
  await new Promise<void>(done => setTimeout(done, 0))
  check(signal)
}

/** Compile the documented portable glob subset without invoking a subprocess. */
export function compileGlob(pattern: string): RegExp {
  if (!pattern.trim() || pattern.startsWith('!')) invalid('Use one non-empty positive glob.')
  if (pattern.includes('\\') || /[!+?*@]\(/.test(pattern)) invalid('Glob escapes and extglobs are unsupported; use *, **, ?, [], or {a,b}.')
  let index = 0
  function sequence(inBrace: boolean): string {
    let result = ''
    while (index < pattern.length) {
      const char = pattern[index++]!
      if (char === '}') { if (!inBrace) invalid('Unbalanced glob brace.'); return result }
      if (char === ',') { if (!inBrace) invalid('Use one glob, not a comma-separated list.'); result += '|'; continue }
      if (char === '{') { result += '(?:' + sequence(true) + ')'; continue }
      if (char === '*') {
        if (pattern[index] === '*') {
          index++
          if (pattern[index] === '/') { index++; result += '(?:.*/)?' } else result += '.*'
        } else result += '[^/]*'
      } else if (char === '?') result += '[^/]'
      else if (char === '[') {
        const end = pattern.indexOf(']', index)
        if (end < 0) invalid('Unbalanced glob character class.')
        let body = pattern.slice(index, end)
        if (!body || body.includes('/') || body.includes('[')) invalid('Unsupported glob character class.')
        if (body.startsWith('!')) body = '^' + body.slice(1)
        result += '[' + body + ']'; index = end + 1
      } else result += ('^$\\.[]{}()+|'.includes(char) ? '\\' + char : char)
    }
    if (inBrace) invalid('Unbalanced glob brace.')
    return result
  }
  const source = sequence(false)
  try { return new RegExp('^' + source + '$', 'u') } catch { return invalid('Invalid glob character class or range.') }
}

/** Use strict Unicode JS regex parsing so unsupported escapes never silently become literals. */
export function compilePattern(pattern: string): RegExp {
  if (pattern.length === 0) invalid('pattern must be non-empty.')
  if (/\[\[:[a-z]+:\]\]/i.test(pattern)) invalid('POSIX regex character classes are unsupported; use JavaScript character classes.')
  try { return new RegExp(pattern, 'u') }
  catch (error: unknown) { return invalid('Only JavaScript Unicode regular expressions are supported (no ripgrep inline flags or Rust escapes): ' + String(error)) }
}

interface FileEntry { absolute: string; display: string; matchPath: string; modified: number; size: number }
interface Match { path: string; lineNumber: number; line: string }
interface Input { pattern: string; path?: string; include?: string }
function displayPath(workdir: string, file: string): string { return relative(workdir, file).split(sep).join('/') || '.' }

async function files(workdir: string, inputPath: string | undefined, signal?: AbortSignal): Promise<{ root: string; entries: FileEntry[] }> {
  if (inputPath !== undefined && !inputPath.trim()) throw new SearchError('path must be non-empty.', 'INVALID_ARGS')
  const root = resolve(workdir, inputPath ?? '.')
  const entries: FileEntry[] = []
  const pending = [root]
  let seen = 0
  while (pending.length) {
    check(signal)
    const current = pending.pop()!
    if (VCS.has(basename(current))) continue
    if (++seen > MAX_ENTRIES) throw new SearchError('Search exceeds 50000 entries; narrow path.', 'SEARCH_RAW_OUTPUT_OVERFLOW')
    if (seen % 32 === 0) await yieldSearch(signal)
    // Do not follow symlinks: no cycles, and no traversal into a linked external tree.
    const info = current === root ? await fs.stat(current) : await fs.lstat(current)
    if (info.isSymbolicLink()) continue
    if (info.isDirectory()) {
      const names = await fs.readdir(current)
      for (const name of names.sort().reverse()) if (!VCS.has(name)) {
        pending.push(resolve(current, name))
        if (pending.length + seen > MAX_ENTRIES) throw new SearchError('Search exceeds 50000 entries; narrow path.', 'SEARCH_RAW_OUTPUT_OVERFLOW')
      }
    } else if (info.isFile()) {
      entries.push({ absolute: current, display: displayPath(workdir, current), matchPath: displayPath(root, current) === '.' ? basename(current) : displayPath(root, current), modified: info.mtimeMs, size: info.size })
    }
  }
  check(signal)
  return { root: displayPath(workdir, root), entries }
}
function matchesGlob(regex: RegExp, pattern: string, entry: FileEntry): boolean {
  return regex.test(pattern.includes('/') ? entry.matchPath : basename(entry.absolute))
}

/** Discover files through the installed fs compatibility provider, including hidden/ignored files. */
export async function searchGlob(input: Input, workdir: string, signal?: AbortSignal): Promise<{ root: string; paths: string[] }> {
  check(signal)
  const regex = compileGlob(input.pattern)
  const listing = await files(workdir, input.path, signal)
  const matched = listing.entries.filter(entry => matchesGlob(regex, input.pattern, entry))
  // rg --sort=modified is ascending; lexical ties make results reproducible across providers.
  matched.sort((a, b) => a.modified - b.modified || (a.display < b.display ? -1 : a.display > b.display ? 1 : 0))
  return { root: listing.root, paths: matched.map(entry => entry.display) }
}

/** Search UTF-8 text line by line while bounding mobile memory and checking cancellation. */
export async function searchGrep(input: Input, workdir: string, signal?: AbortSignal): Promise<{ matches: Match[] }> {
  check(signal)
  const regex = compilePattern(input.pattern)
  const include = input.include ? compileGlob(input.include) : undefined
  const listing = await files(workdir, input.path, signal)
  const matches: Match[] = []
  let bytes = 0
  for (const entry of listing.entries) {
    if (include && !matchesGlob(include, input.include!, entry)) continue
    check(signal)
    if (entry.size > FILE_BYTES) throw new SearchError('File exceeds 4 MiB: ' + entry.display + '; narrow path/include.', 'SEARCH_RAW_OUTPUT_OVERFLOW')
    const raw = await fs.readFile(entry.absolute)
    bytes += raw.byteLength
    if (raw.byteLength > FILE_BYTES || bytes > TOTAL_BYTES) throw new SearchError('Search exceeds mobile read budget (4 MiB/file, 20 MiB total); narrow path/include.', 'SEARCH_RAW_OUTPUT_OVERFLOW')
    check(signal)
    if (raw.includes(0)) continue
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw) }
    catch { continue }
    const lines = text.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    for (let index = 0; index < lines.length; index++) {
      if (index % 256 === 0) await yieldSearch(signal)
      const line = lines[index]!.replace(/\r$/, '')
      if (regex.test(line)) matches.push({ path: entry.display, lineNumber: index + 1, line })
      if (matches.length > 50_000) throw new SearchError('Search exceeds 50000 matching lines; narrow pattern/path.', 'SEARCH_RAW_OUTPUT_OVERFLOW')
    }
  }
  check(signal)
  return { matches }
}
