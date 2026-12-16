# Mobile workspace files

The default Cordis service inherits the public npm `WorkspaceFiles` class and retains the `workspaceFiles` service name, session lookup, Config and read/list/stat methods. It replaces search with composed filesystem traversal and changes with one-second polling per active subscription.

The composition must explicitly add `@deepseek-ai/dsh-api-workspace-files` to the public `typert-loader` `packages` option after replacing the service row. This package intentionally has no `./typert` export: the original npm package owns the unchanged RPC descriptors, strict codecs and session lookup wire schema. The original descriptors dispatch to the inherited `workspaceFiles` service. Do not register a renamed copy of the contribution.

Search applies literal exclusions, hidden/VCS filters and bounded worktree `.gitignore`/`.ignore` rules. Native Git parent/global configuration and full wildmatch semantics are not available; respecting ignores reports `incomplete: true`. Internal symlinks are omitted. Poll snapshots reuse inherited stat/list access checks, include direct child versions, and fail explicitly on entry/deadline limits. Cancel or plugin disposal releases polling.
