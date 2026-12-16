export type * from './idl.ts'

import type { BridgeIdl } from './idl.ts'
import { getSharedCapability, setSharedCapability } from '@dshm/shared-capabilities'

declare const globalThis: { __dshmNative?: BridgeIdl }

/** Install only the capabilities the native shell implements, sharing them with imported providers. */
export function installBridge(value: Partial<BridgeIdl>): void { setSharedCapability('native-bridge', value) }

/** Resolve the injected native bridge; throws early instead of failing deep in a tool. */
export function bridge(): BridgeIdl {
  const b = getSharedCapability('native-bridge') as BridgeIdl | undefined ?? globalThis.__dshmNative
  if (!b) throw new Error('native bridge is not injected (shell did not call installBridge)')
  return b
}
