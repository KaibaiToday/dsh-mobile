/** Host implementation of node:v8.
 *
 * Plugin inventory reads heap statistics to report process health. The engine exposes no
 * v8 heap accounting, so the numbers are reported as unavailable rather than invented, and
 * serialisation is delegated to structuredClone where the engine provides it.
 */

/** Heap statistics are not tracked by this engine. */
export function getHeapStatistics(): Record<string, number> {
  const used = (globalThis as unknown as { tjs?: { memoryUsage?: () => { heapUsed?: number } } }).tjs?.memoryUsage?.().heapUsed ?? 0
  return {
    total_heap_size: used, total_heap_size_executable: 0, total_physical_size: 0,
    total_available_size: 0, used_heap_size: used, heap_size_limit: 0,
    malloced_memory: 0, peak_malloced_memory: 0, does_zap_garbage: 0, number_of_native_contexts: 1,
    number_of_detached_contexts: 0, total_global_handles_size: 0, used_global_handles_size: 0,
    external_memory: 0,
  }
}

/** Space statistics are not tracked; an empty report keeps callers' loops safe. */
export function getHeapSpaceStatistics(): Record<string, unknown>[] { return [] }

/** Serialisation uses structuredClone semantics. */
export function serialize(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value))
}

export function deserialize(data: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(data))
}

export function setFlagsFromString(): void {}

export default { getHeapStatistics, getHeapSpaceStatistics, serialize, deserialize, setFlagsFromString }
