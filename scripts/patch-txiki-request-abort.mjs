// Replay native request cancellation without changing the HttpServer C ABI.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadToolchain } from './toolchain.mjs'

const marker = '// DSHM_REQUEST_ABORT_V1\n'

/** Exact pinned-source edits also let regression fixtures reconstruct the unpatched input. */
export const requestAbortEdits = [
  ['    #responseReaders = new Map();', '    #responseReaders = new Map();\n    #requestControllers = new Map();'],
  [`            onRequestClose: requestId => {
                const reader = this.#responseReaders.get(requestId);

                if (reader) {
                    setTimeout(() => Server.#cancelReader(reader), 0);
                }
            },`, `            onRequestClose: requestId => {
                const reader = this.#responseReaders.get(requestId);
                const controller = this.#requestControllers.get(requestId);

                this.#requestControllers.delete(requestId);
                if (reader || controller) {
                    // Abort listeners are user code too: never re-enter lws's close callback.
                    setTimeout(() => {
                        controller?.abort();
                        if (reader) Server.#cancelReader(reader);
                    }, 0);
                }
            },`],
  ['            // Likewise request bodies still streaming in will never end now.', `            for (const controller of this.#requestControllers.values()) {
                controller.abort();
            }

            this.#requestControllers.clear();

            // Likewise request bodies still streaming in will never end now.`],
  [`        let headersSent = false;

        try {`, `        let headersSent = false;
        const requestController = new AbortController();

        this.#requestControllers.set(requestId, requestController);
        try {`],
  ['            const requestInit = { method, headers };', '            const requestInit = { method, headers, signal: requestController.signal };'],
  [`                    start: controller => {
                        this.#streamControllers.set(requestId, controller);
                    },`, `                    start: controller => {
                        this.#streamControllers.set(requestId, controller);
                    },
                    cancel: () => {
                        // lws may still deliver body chunks after an early consumer cancellation.
                        this.#streamControllers.delete(requestId);
                    },`],
  [`            // Extract response data.
            const status = response.status;`, `            if (requestController.signal.aborted || this.#requestControllers.get(requestId) !== requestController) {
                if (response.body) await Server.#cancelReader(response.body.getReader());
                return;
            }

            // Extract response data.
            const status = response.status;`],
  [`        } catch (_error) {
            if (headersSent) {`, `        } catch (_error) {
            if (requestController.signal.aborted || this.#requestControllers.get(requestId) !== requestController) return;
            if (headersSent) {`],
  [`        }
    }

    static async #cancelReader(reader) {`, `        } finally {
            this.#requestControllers.delete(requestId);
        }
    }

    static async #cancelReader(reader) {`],
]

/** Reject anchor drift before writing; an applied marker never bypasses validation. */
export function patchTxikiRequestAbort(txiki) {
  const path = join(txiki, 'src/js/core/httpserver.js')
  const original = readFileSync(path, 'utf8')
  const crlf = original.includes('\r\n')
  let source = original.replaceAll('\r\n', '\n')
  if (source.startsWith(marker)) {
    source = source.slice(marker.length)
    for (const [before, after] of [...requestAbortEdits].reverse()) {
      if (source.split(after).length !== 2) throw new Error('request abort applied drift: ' + after.slice(0, 90))
      source = source.replace(after, before)
    }
    return []
  }
  for (const [before, after] of requestAbortEdits) {
    if (source.split(before).length !== 2) throw new Error('request abort anchor drift: ' + before.slice(0, 90))
    source = source.replace(before, after)
  }
  source = marker + source
  writeFileSync(path, crlf ? source.replaceAll('\n', '\r\n') : source)
  return [path]
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log('request abort patched: ' + patchTxikiRequestAbort(loadToolchain().txiki).length + ' files')
}
