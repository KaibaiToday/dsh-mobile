import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { mobileCapabilityMessages, unsupported } from './policy.ts'

/** Keep legacy Office RPCs explicit without importing Office or its engine. */
export default class UnsupportedMobileOffice extends TypertRemoteService {
  constructor(ctx: Context) { super(ctx, 'officeKit') }
  @Remote
  render(workspaceFileScope: string, path: string, priority: 'foreground' | 'background', signal: AbortSignal): never {
    throw new RemoteError('mobile/unsupported', mobileCapabilityMessages.office, { capability: 'office', code: 'ENOTSUP' })
  }
  @Remote('generation')
  getGeneration(signal: AbortSignal): never {
    throw new RemoteError('mobile/unsupported', mobileCapabilityMessages.office, { capability: 'office', code: 'ENOTSUP' })
  }
  convert(..._args: unknown[]): never { return unsupported('office') }
  renderImages(..._args: unknown[]): never { return unsupported('office') }
  convertTo(..._args: unknown[]): never { return unsupported('office') }
  recalculate(..._args: unknown[]): never { return unsupported('office') }
}
