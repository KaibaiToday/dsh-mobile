import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { searchGlob, searchGrep } from './search.ts'

/** Replace process-backed discovery where the mobile host cannot launch ripgrep. */
export const name = 'mobile-fs-search'
/** Search uses the session's current directory and scoped tool/prompt registries. */
export const inject = ['tools', 'systemPrompt', 'workingDirectory']

async function workdir(ctx: Context, exec: ToolExecution): Promise<string> {
  return exec.agent === undefined ? process.cwd() : ctx.workingDirectory.ensure(exec.agent, exec.signal)
}
function preview(line: string): string {
  let value = ''
  let bytes = 0
  for (const char of line) {
    bytes += new TextEncoder().encode(char).length
    if (bytes > 2000) return value + '… [line truncated]'
    value += char
  }
  return value
}
function capped(body: string, shown: number, total: number): string {
  return body + (shown < total ? '\n\nShowing ' + shown + ' of ' + total + '; narrow pattern/path/include. No complete result file was saved.' : '')
}

/** Register portable tools with upstream argument names and structured output shapes. */
export function apply(ctx: Context): void {
  const glob = defineTool({
    name: 'glob',
    description: 'Find files through the mobile filesystem, including hidden and ignored files; excludes VCS directories and internal symlinks (an explicit linked root is followed). Supports *, **, ?, [], {a,b}. Returns at most 100 paths inline sorted oldest modification time first. Larger results are truncated; narrow pattern/path. No spill file is saved.',
    parameters: {
      pattern: { type: 'string', required: true, description: 'One positive glob. Without /, matches basenames at any depth; with /, relative to search path. No escapes/extglobs.' },
      path: { type: 'string', description: 'Directory to search; relative to current session workspace.' },
    },
    timeoutMs: 30000,
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { root: { type: 'string', required: true }, paths: { type: 'array', required: true, items: { type: 'string' } } } },
      render: (_args, value) => [{ type: 'text', text: capped(value.paths.slice(0, 100).join('\n') || 'No files found', Math.min(100, value.paths.length), value.paths.length) }],
    },
    async execute(args, exec) { return searchGlob(args, await workdir(ctx, exec), exec.signal) },
  })
  const grep = defineTool({
    name: 'grep',
    description: 'Search UTF-8 files line by line using JavaScript Unicode regular expressions (not ripgrep syntax). Includes hidden/ignored files, excludes VCS directories/internal symlinks, non-UTF-8 and NUL-containing binary files; follows an explicit linked root. Returns at most 250 lines inline, with 2000-byte previews. Limits: 4 MiB/file, 20 MiB total, 50000 entries/matches; errors ask you to narrow the search. No spill file is saved.',
    parameters: {
      pattern: { type: 'string', required: true, description: 'JavaScript Unicode regular expression. Inline flags, Rust escapes, POSIX classes and multiline matching are unsupported and invalid syntax errors explicitly.' },
      path: { type: 'string', description: 'File or directory to search; relative to current session workspace.' },
      include: { type: 'string', description: 'One positive glob filter (e.g. *.{js,ts}); empty means no filter. No negation or comma lists.' },
    },
    timeoutMs: 30000,
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { matches: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', required: true }, lineNumber: { type: 'integer', required: true }, line: { type: 'string', required: true } } } } } },
      render: (_args, value) => [{ type: 'text', text: capped(value.matches.slice(0, 250).map(match => match.path + ':' + match.lineNumber + ': ' + preview(match.line)).join('\n') || 'No matches found', Math.min(250, value.matches.length), value.matches.length) }],
    },
    async execute(args, exec) { return searchGrep(args, await workdir(ctx, exec), exec.signal) },
  })
  ctx.tools.register(glob)
  ctx.tools.register(grep)
  ctx.systemPrompt.section({
    name: 'mobile:fs-search', order: ctx.systemPrompt.getSectionOrder('TOOL_GREP'),
    text: ({ scope }) => ctx.tools.get('grep', scope) === undefined ? '' : 'Use glob for discovery and grep for contents. Mobile grep uses JavaScript Unicode regex, includes hidden/ignored files, and cannot run ripgrep syntax or multiline searches. Large results are truncated without spill files; narrow path/include/pattern. Read matched files for surrounding context.',
  })
}
