import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    ENOTSUP: { capability: string }
    'mobile/unsupported': { capability: string; code: string }
  }
}

/** Keep temporary capability denials consistent across tools and direct service calls. */
export const mobileCapabilityMessages = Object.freeze({
  office: 'Office rendering, conversion and recalculation are temporarily unsupported by user decision. Ordinary Office files can still be uploaded, stored and downloaded.',
  packages: 'Plugin package installation, updates, removal and registry lookups are unavailable without a mobile process provider. Built-in plugin lists and configuration remain available.',
  stdio: 'MCP stdio is unavailable without a mobile process provider. Use a streamable HTTP MCP server instead; saved disabled entries can be retained.',
  schedule: 'Scheduled background delivery is unavailable on this mobile build. Do not promise execution after the application closes; existing task data is preserved.',
})

/** Expose a stable errno without loading unavailable engines or starting processes. */
export function unsupported(capability: keyof typeof mobileCapabilityMessages): never {
  throw new RemoteError('ENOTSUP', mobileCapabilityMessages[capability], { capability })
}

/** Deny only unsupported operations while preserving plugin discovery/configuration tools. */
export function toolCapabilityDenial(name: string, args: unknown): { reason: string; info: { name: string; code: string; message: string } } | undefined {
  const input = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}
  let capability: keyof typeof mobileCapabilityMessages | undefined
  if (['office_render', 'office_convert', 'office_recalculate'].includes(name)) capability = 'office'
  if (['schedule_create', 'schedule_edit', 'schedule_run'].includes(name)) capability = 'schedule'
  if (name === 'plugin_manager' && ['install_bundle', 'remove_bundle', 'update_bundle'].includes(String(input.action))) capability = 'packages'
  if (capability === undefined) return undefined
  const reason = mobileCapabilityMessages[capability]
  return { reason, info: { name: 'MobileCapabilityUnsupportedError', code: 'ENOTSUP', message: reason } }
}
