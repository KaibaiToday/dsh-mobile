# Mobile filesystem search

This owned Cordis plugin replaces the npm search suite by the existing profile row id.
It traverses the installed `node:fs/promises` compatibility layer; it never spawns ripgrep.

The npm argument names and structured outputs remain `glob({pattern,path?})` →
`{root,paths}` and `grep({pattern,path?,include?})` → `{matches:[{path,lineNumber,line}]}`.
Paths are relative to the active agent working directory. Calls without an agent use
process.cwd(). The plugin requires tools, systemPrompt and workingDirectory only.

Differences are deliberate and described to the model:

- Glob supports positive *, **, ?, character classes and brace alternatives. Patterns
  without / match basenames at any depth; patterns with / anchor to the search root.
  Escapes, extglobs, negation and comma lists are rejected explicitly.
- Both tools include hidden and ignored files. Unlike npm grep, this implementation
  does not interpret gitignore rules. Both omit VCS metadata and internal symbolic links.
  An explicitly selected linked root is followed so SharedStorage workspaces work.
- Glob sorts modification times ascending (oldest first, matching rg --sort=modified),
  then path for ties. It renders at most 100 paths. Grep traverses lexical paths and
  renders at most 250 matching lines with 2000-byte Unicode-safe previews.
- Structured outputs contain the complete bounded scan. Inline truncation explicitly
  asks callers to narrow the query. There is no formatted spill file, top-level
  sampling or specialized upstream search-card metadata; the generic card shows text.
- Grep uses the current engine's JavaScript Unicode regex syntax, line by line, without
  flags. Unsupported Rust escapes, inline flags, POSIX classes and invalid regex/glob
  syntax fail with SEARCH_INVALID_PATTERN. JavaScript Unicode classes and case folding
  differ from Rust regex. Multiline matching is not supported.
- NUL-containing and non-UTF-8 files are skipped. Limits are 4 MiB
  per file, 20 MiB read per call and 50000 traversed entries/matching lines. Exceeding
  a limit rejects the search, rather than returning an apparently complete result.
- Timeout/cancellation checks occur between filesystem operations and regularly yield
  to timers during traversal and line matching. An individual filesystem operation or
  synchronous JavaScript regex evaluation cannot be interrupted; pathological regex
  patterns can therefore delay cancellation.
- Filesystem ENOENT/EACCES errors propagate. No additional sandbox/provider is invented;
  the plugin operates against the installed host filesystem capability.

Device staging compiles this source to an ESM package under the staged node_modules
and registers its import-map URL. External service and node modules retain their
shared runtime identity. APK packaging already includes the whole staged node_modules
and patch directory. APK, web smoke, headless smoke and probe launchers select the
replacement patch.

The independent workspace-files UI name/path search still uses the npm
api-workspace-files service's internal ripgrep helper. Replacing model tools does not
change that remote endpoint; it needs a separate owned service adaptation.
