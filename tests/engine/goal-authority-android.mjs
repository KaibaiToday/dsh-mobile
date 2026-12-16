// Match the release's engine-global installation before npm modules initialize.
import { installEngineGlobals } from '../../packages/runtime-txiki/src/index.ts'
import { setEntropySource } from '../../packages/host/core-crypto/src/index.ts'
const entropy = { randomBytes(size) { const bytes = new Uint8Array(size); crypto.getRandomValues(bytes); return bytes } }
installEngineGlobals({ entropy })
setEntropySource(entropy)
await import('./goal-authority.spec.mjs')
