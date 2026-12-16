// scripts/workspace-paths.mjs - single policy for disposable local workspace state.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root resolved from this module, never from the caller's cwd. */
export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
/** All disposable probes, test scratch, and temporary build outputs live here. */
export const TMP_ROOT = join(ROOT, '.tmp')
/** Raw local command logs live in month buckets under here; only README.md is tracked. */
export const RUNTIME_LOG_ROOT = join(ROOT, 'logs', 'runtime')

function singlePathComponent(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value === '.' || value === '..' || /[\\/]/.test(value)) {
    throw new TypeError(label + ' must be a single path component')
  }
  return value
}

/** Create an isolated directory under .tmp/ and return its absolute path. */
export function createTempDir(prefix) {
  singlePathComponent(prefix, 'temp prefix')
  mkdirSync(TMP_ROOT, { recursive: true })
  return mkdtempSync(join(TMP_ROOT, prefix))
}

/** Local-time YYYY-MM bucket used for raw logs. */
export function runtimeLogMonth(date = new Date()) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')
}

/** Create the month directory if needed and return the absolute path for a raw local log. */
export function runtimeLogPath(name, date = new Date()) {
  singlePathComponent(name, 'log name')
  const directory = join(RUNTIME_LOG_ROOT, runtimeLogMonth(date))
  mkdirSync(directory, { recursive: true })
  return join(directory, name)
}
