// CommonJS shape of node:process for bundled dependencies.
//
// `require('node:process')` returns the process object itself in Node, and CommonJS
// packages read it as a default import. An ESM module cannot present that, so the CJS
// interop bundler resolves the specifier here and this file forwards the runtime global.
'use strict'

module.exports = globalThis.process
