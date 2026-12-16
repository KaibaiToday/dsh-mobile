# Worker host status (WP-12 / GAP-09)

Worker construction currently throws ENOTSUP synchronously. No entry is executed on the main thread, no result is fabricated, and no exit(0) is synthesized. Main-thread metadata and environment-data access remain available. Old session read-only access must continue through the existing persistence reader; write-open migration is unavailable until genuine isolation is integrated. This host module never opens or modifies session files.

## Native prerequisites still missing

Source inspection of the configured txiki checkout found:

- `.toolchain/txiki.js/src/js/polyfills/worker.js` (Web Worker wrapper) starts a native Worker and forwards message/error/messageerror, but provides no public exit event. Its constructor accepts a specifier; Node workerData options are not interpreted.
- `.toolchain/txiki.js/src/js/worker/worker-bootstrap.js` (Worker bootstrap) exposes Web postMessage/close and defers inbound delivery until entry evaluation. It does not install node:worker_threads parentPort or workerData.
- `.toolchain/txiki.js/src/worker.c` (native worker) creates a fresh TJS_NewRuntimeWorker, inherits cookie/CA settings, and evaluates the entry as a module. worker_exit_cb joins the thread, flushes messages and releases handles without notifying JavaScript of the natural exit code.
- `.toolchain/txiki.js/src/modules.c` (module resolver) uses the runtime's import_map_resolver. The worker creation path does not propagate the parent's application resolver. A separate worker bootstrap must install a supported map or execute a complete bundled ESM graph.

These are source findings, not successful runtime probes. No native source was modified. This checkout has Android static libraries but no desktop tjs.exe, and adb devices returned an empty device list during this task. Android/QuickJS module loading, structured clone, exception propagation and termination have not been executed for this change.

## npm migration verifier contract

The installed @deepseek-ai/dsh-session-persistence-jsonl version is 0.2.2-rc.5. Its [verifier](../../../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/migration-verifier.ts) resolves a sibling worker.cjs in the shipped JS branch; the TS development branch builds a data URL using tsx registrations. Its [worker](../../../node_modules/@deepseek-ai/dsh-session-persistence-jsonl/src/worker.ts) imports workerData/parentPort, verifies the generation, sends a result, and closes the port. Success requires both a valid ok response and a natural exit code of zero. Receiving a message or calling Web Worker terminate is insufficient evidence of this condition.

Next implementation must provide a real isolated host adapter, clone initial workerData before entry execution, install parentPort with Node event/message/close semantics, observe native completion and exceptions without synthesizing success, and build the npm worker source into ESM. Integrate the sibling worker entry using a supported build/alias boundary; do not patch node_modules/upstream or copy the verifier/plugin. Staging/build-dsh/manifest integration is owned by the lead agent. Do not enable this path until a fresh target-engine test passes.

## Verification and limits

Run with the configured absolute Node executable:

~~~text
node --test --test-isolation=none tests/regression/worker-unavailable.test.mjs
~~~

The regression bundles the installed npm verifier source with only the worker host alias (plus its host-events dependency) and the shipped module URL, then executes its original scheduler. It checks synchronous ENOTSUP for file/data entries, refusal even when a global Web Worker exists, eight concurrent verifier failures plus a subsequent request (scheduler permits released), pre-aborted cancellation, and unchanged file bytes. This is a desktop fail-fast regression, not a full old-format read/write migration, lease cleanup, publication or device acceptance test. GAP-09 remains open for genuine migration support. The lead agent owns the required consolidated worklog and metadata updates.
