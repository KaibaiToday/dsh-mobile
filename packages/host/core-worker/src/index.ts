/** Worker isolation is unavailable until native module loading and exit reporting are wired. */

import { Emitter } from '@dshm/host-events'

/** Report unsupported isolation before consumers start waiting for worker messages. */
function unsupported(operation: string): Error & { code: string; syscall: string } {
  return Object.assign(new Error(
    'Worker threads are not supported by this host: isolated ESM loading, workerData/parentPort bootstrap, and native exit reporting are not integrated.',
  ), { code: 'ENOTSUP', syscall: operation })
}

/** Reject construction synchronously so migration verification cannot hang or bypass isolation. */
export class Worker extends Emitter {
  constructor(_filename: string | URL, _options?: unknown) {
    super()
    throw unsupported('Worker')
  }
  /** Keep the Node API shape while refusing unsupported message delivery. */
  postMessage(_data: unknown): never { throw unsupported('Worker.postMessage') }
  /** A worker cannot exist on this host, so no successful exit can be reported. */
  terminate(): Promise<number> { return Promise.reject(unsupported('Worker.terminate')) }
}

/** Main-thread metadata remains usable without creating an isolate. */
export const isMainThread = true
/** The main thread has no parent port. */
export const parentPort = null
/** No worker bootstrap data exists on the main thread. */
export const workerData = undefined
/** Node reserves zero for the main thread. */
export const threadId = 0

const environmentData = new Map<unknown, unknown>()
/** Preserve main-thread environment configuration for callers inspecting their own data. */
export function getEnvironmentData(key: unknown): unknown { return environmentData.get(key) }
/** Match Node's set/delete behavior without claiming delivery to unavailable isolates. */
export function setEnvironmentData(key: unknown, value?: unknown): void {
  if (value === undefined) environmentData.delete(key)
  else environmentData.set(key, value)
}

export default { Worker, isMainThread, parentPort, workerData, threadId, getEnvironmentData, setEnvironmentData }
