import type { Context } from '@deepseek-ai/cordis'
import McpServerManager, { type Config } from '@deepseek-ai/dsh-mcp-manager'
import { unsupported } from './policy.ts'

function checkEntries(entries: Record<string, { transport: string; enabled?: boolean }>): void {
  for (const entry of Object.values(entries)) {
    if (entry.transport === 'stdio' && entry.enabled !== false) unsupported('stdio')
  }
}

/** Keep the upstream HTTP fleet and lifecycle while refusing unsupported process transports. */
export default class MobileMcpServerManager extends McpServerManager {
  constructor(ctx: Context, config: Config) {
    checkEntries(config.servers.get())
    super(ctx, config)
    const owner = ctx.fiber
    ctx.on('internal/config', (fiber, next) => {
      const raw = next()
      if (fiber === owner) checkEntries(McpServerManager.Config(raw).servers.get())
      return raw
    })
  }
  override register(...args: Parameters<McpServerManager['register']>): ReturnType<McpServerManager['register']> {
    if (args[1].transport === 'stdio') unsupported('stdio')
    return super.register(...args)
  }
  override probe(...args: Parameters<McpServerManager['probe']>): ReturnType<McpServerManager['probe']> {
    this.checkServer(args[0])
    return super.probe(...args)
  }
  override restart(name: string): ReturnType<McpServerManager['restart']> {
    this.checkServer(name)
    return super.restart(name)
  }
  private checkServer(name: string): void {
    if (this.config.servers.get()[name]?.transport === 'stdio') unsupported('stdio')
  }
}
