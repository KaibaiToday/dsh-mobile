/** Captures native ports before Cordis client plugins start. */
const KEY = Symbol.for('dshm.mobile-file-save.ports')
type PortBroker = { ports: MessagePort[]; listeners: Set<(port: MessagePort) => void> }
function broker(target: Window): PortBroker {
  const host = target as Window & { [KEY]?: PortBroker }
  return host[KEY] ??= { ports: [], listeners: new Set() }
}

/** Install the parser-time native message listener and cache early ports. */
export function installMobileFileSaveBootstrap(target: Window = window): () => void {
  const state = broker(target)
  const origin = target.location.origin
  const listener = (event: MessageEvent): void => {
    if (event.data !== 'dshm-download-port' || event.ports.length !== 1) return
    if (event.origin !== origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) { event.ports[0]?.close(); return }
    const port = event.ports[0]
    if (!port) return
    state.ports.push(port)
    for (const claim of [...state.listeners]) claim(port)
  }
  target.addEventListener('message', listener)
  return () => target.removeEventListener('message', listener)
}

/** Claim cached ports and subscribe for the next native navigation generation. */
export function claimMobileFileSavePort(target: Window, claim: (port: MessagePort) => void): () => void {
  const state = broker(target)
  state.listeners.add(claim)
  for (const port of state.ports.splice(0)) claim(port)
  return () => state.listeners.delete(claim)
}
