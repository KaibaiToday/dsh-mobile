/** node:diagnostics_channel - a working pub/sub, since it is cheap to honour.
 *
 * Upstream uses it for optional observability hooks; providing a real implementation
 * costs little and means instrumentation code paths behave normally instead of
 * throwing or silently dropping events.
 */

type Listener = (message: unknown, name: string) => void

const channels = new Map<string, Set<Listener>>()

function channelFor(name: string): Set<Listener> {
  let set = channels.get(name)
  if (!set) { set = new Set(); channels.set(name, set) }
  return set
}

/** A named diagnostics channel. */
export class Channel {
  readonly name: string
  constructor(name: string) { this.name = name }
  get hasSubscribers(): boolean { return channelFor(this.name).size > 0 }
  subscribe(listener: Listener): void { channelFor(this.name).add(listener) }
  unsubscribe(listener: Listener): boolean { return channelFor(this.name).delete(listener) }
  publish(message: unknown): void { for (const listener of [...channelFor(this.name)]) listener(message, this.name) }
}

/** Look up (and register) a channel by name. */
export function channel(name: string): Channel {
  const key = String(name)
  return new Channel(key)
}

export function hasSubscribers(name: string): boolean { return channelFor(name).size > 0 }
export function subscribe(name: string, listener: Listener): void { channelFor(name).add(listener) }
export function unsubscribe(name: string, listener: Listener): boolean { return channelFor(name).delete(listener) }
export function publish(name: string, message: unknown): void { for (const listener of [...channelFor(name)]) listener(message, name) }

export default { Channel, channel, hasSubscribers, subscribe, unsubscribe, publish }

/**
 * Node's tracingChannel bundles five channels around one operation name. Plugins subscribe
 * for telemetry; with no tracer attached every hook is a no-op, which is the documented
 * behaviour when nothing listens.
 */
export function tracingChannel(name: string): Record<string, unknown> {
  const tracing = channel(name)
  return {
    name,
    start: tracing, end: tracing, asyncStart: tracing, asyncEnd: tracing, error: tracing,
    get hasSubscribers(): boolean { return false },
    subscribe() { return () => {} },
    unsubscribe() {},
  }
}

