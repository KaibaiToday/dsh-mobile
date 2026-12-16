/** Cross-realm capability registry.
 *
 * txiki.js gives URL-imported modules their own module records (and their own
 * globalThis), so a registry kept in module state is invisible to the other graph,
 * and so is one kept on globalThis. The native `tjsSync` object is created by the
 * engine itself and is the one object both realms observe, so capabilities live
 * there. A module-local map is the fallback for engines without tjsSync (Node).
 */

type Store = Record<string, unknown>

const nativeStore = (globalThis as unknown as { tjsSync?: Store }).tjsSync
const fallback: Store = {}
const store: Store = nativeStore && typeof nativeStore === 'object' ? nativeStore : fallback

function slot(name: string): string {
  return '__dshm_cap_' + name.replace(/[^a-zA-Z0-9]+/g, '_')
}

/** Publish a host capability for runtime-imported shim modules. */
export function setSharedCapability(name: string, value: unknown): void {
  store[slot(name)] = value
}

/** Read a host capability previously installed by the app entry. */
export function getSharedCapability(name: string): unknown {
  return store[slot(name)]
}
