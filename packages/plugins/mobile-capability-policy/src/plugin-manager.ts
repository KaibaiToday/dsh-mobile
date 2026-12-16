import { PluginManager } from '@deepseek-ai/dsh-plugin-manager'
import { unsupported } from './policy.ts'

/** Preserve built-in configuration and inventory while refusing process-backed package operations. */
export default class MobilePluginManager extends PluginManager {
  override installBundle(spec: Parameters<PluginManager['installBundle']>[0], options?: Parameters<PluginManager['installBundle']>[1]): never { return unsupported('packages') }
  override updateBundle(name: string, version: string, options?: Parameters<PluginManager['updateBundle']>[2]): never { return unsupported('packages') }
  override removeBundle(name: string): never { return unsupported('packages') }
  override inspect(spec: string, options?: Parameters<PluginManager['inspect']>[1], signal?: AbortSignal): never { return unsupported('packages') }
  override listVersions(name: string, options?: Parameters<PluginManager['listVersions']>[1], signal?: AbortSignal): never { return unsupported('packages') }
  override registries(): never { return unsupported('packages') }
}
