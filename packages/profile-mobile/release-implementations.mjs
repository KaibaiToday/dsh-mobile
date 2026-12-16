/** Shipped owned packages and replacements; declarations refer only to implemented entries. */
export const mobileImplementationDirectories = Object.freeze([
  'packages/plugins/mobile-fs-search',
  'packages/providers/mobile-web-fetch',
  'packages/providers/workspace-files-mobile',
  'packages/providers/attachment-mobile',
  'packages/bridge',
  'packages/plugins/mobile-capability-policy',
  'packages/client/mobile-file-actions',
])

// Cordis patch.name asserts a target identity; it never renames an existing row.
// Replacements therefore disable the desktop row and insert an owned declaration.
/** Host replacements applied with the real Loader patch dialect. */
export const mobileImplementationRows = Object.freeze([
  { id: 'web-fetch-http', disabled: true },
  { id: 'typert-loader', config: { packages: ['@deepseek-ai/dsh-plugin-manager', '@deepseek-ai/dsh-mcp-manager', '@deepseek-ai/dsh-office-kit', '@deepseek-ai/dsh-api-workspace-files'] } },
  // Keep the upstream browser graph identity without constructing its desktop host.
  { id: 'workspace-files', inject: ['mobileDesktopWorkspaceHost'] },
  { id: 'ui-file-actions', disabled: true },
  { id: 'attachment-local', disabled: true },
  { id: 'plugin-manager', disabled: true },
  { id: 'mcp-manager', disabled: true },
  { id: 'office-kit', disabled: true },
  { insert: [
    { id: 'mobile-web-fetch', name: '@dshm/provider-mobile-web-fetch', config: {} },
    { id: 'workspace-files-mobile', name: '@dshm/provider-workspace-files-mobile' },
    { id: 'mobile-file-actions', name: '@dshm/client-mobile-file-actions' },
    { id: 'mobile-attachments', name: '@dshm/provider-attachment-mobile', config: {} },
    { id: 'mobile-plugin-manager', name: '@dshm/plugin-mobile-capability-policy/plugin-manager' },
    { id: 'mobile-mcp-manager', name: '@dshm/plugin-mobile-capability-policy/mcp-manager' },
    { id: 'mobile-office-unavailable', name: '@dshm/plugin-mobile-capability-policy/office', config: {} },
    { id: 'mobile-capability-policy', name: '@dshm/plugin-mobile-capability-policy' },
  ] },
])
