/** QuickJS/txiki host entry: install engine globals, then hand control to the app. */
export {
  installEngineGlobals,
  PROVIDED_GLOBALS,
  type EntropySource,
  type GlobalsReport,
  type InstallOptions,
} from './globals.ts'

export { createProcessShim, installProcess, type ProcessInfo, type ProcessShim } from './process.ts'
export { registerBuiltinModule, hasBuiltinModule } from './process.ts'
export { setProcessOutputSink } from './process.ts'
export { installNodeGlobals } from './globals.ts'
export { installIntl } from './globals.ts'
export { engineAsyncContext, type AsyncContextSlot } from './async-context.ts'
