// tests/smoke/fs-provider-node.mjs - a node:fs-backed provider for desktop boot tests.
//
// The phone will implement this over the native bridge (SAF / document storage).
// Running the same interface over real Node fs on the desktop is what lets the boot
// path be exercised before any device is involved: same seam, different backend.
import * as nodeFs from 'node:fs'
import { join, dirname } from 'node:path'

function statsOf(stat) {
  return {
    size: stat.size,
    mode: stat.mode,
    mtimeMs: stat.mtimeMs,
    atimeMs: stat.atimeMs,
    ctimeMs: stat.ctimeMs,
    birthtimeMs: stat.birthtimeMs,
    isFile: () => stat.isFile(),
    isDirectory: () => stat.isDirectory(),
    isSymbolicLink: () => stat.isSymbolicLink(),
  }
}

function direntOf(entry) {
  return {
    name: entry.name,
    isFile: () => entry.isFile(),
    isDirectory: () => entry.isDirectory(),
    isSymbolicLink: () => entry.isSymbolicLink(),
  }
}

/** Wrap Node's own fs in the provider contract the host modules expect. */
export function createNodeFsProvider() {
  const api = {
    async stat(p) { return statsOf(await nodeFs.promises.stat(p)) },
    async lstat(p) { return statsOf(await nodeFs.promises.lstat(p)) },
    async readFile(p) { return new Uint8Array(await nodeFs.promises.readFile(p)) },
    async writeFile(p, data, options) {
      await nodeFs.promises.mkdir(dirname(p), { recursive: true })
      if (options && options.append) await nodeFs.promises.appendFile(p, data)
      else await nodeFs.promises.writeFile(p, data, options && options.mode ? { mode: options.mode } : undefined)
    },
    async readdir(p) { return (await nodeFs.promises.readdir(p, { withFileTypes: true })).map(direntOf) },
    async mkdir(p, recursive) { await nodeFs.promises.mkdir(p, { recursive }) },
    async rmdir(p) { await nodeFs.promises.rmdir(p) },
    async unlink(p) { await nodeFs.promises.unlink(p) },
    async rename(a, b) { await nodeFs.promises.rename(a, b) },
    async copyFile(a, b) { await nodeFs.promises.copyFile(a, b) },
    async realpath(p) { return nodeFs.promises.realpath(p) },
    async readlink(p) { return nodeFs.promises.readlink(p) },
    async symlink(t, p) { await nodeFs.promises.symlink(t, p) },
    async link(a, b) { await nodeFs.promises.link(a, b) },
    async chmod(p, mode) { await nodeFs.promises.chmod(p, mode) },
    async truncate(p, length) { await nodeFs.promises.truncate(p, length) },
    async utimes(p, atime, mtime) { await nodeFs.promises.utimes(p, atime / 1000, mtime / 1000) },
    async mkdtemp(prefix) { return nodeFs.promises.mkdtemp(prefix) },
    async access(p, mode) { await nodeFs.promises.access(p, mode) },
  }
  // The sync face mirrors the async one so node:fs sync callers work too.
  const sync = {
    statSync: (p) => statsOf(nodeFs.statSync(p)),
    lstatSync: (p) => statsOf(nodeFs.lstatSync(p)),
    readFileSync: (p) => new Uint8Array(nodeFs.readFileSync(p)),
    writeFileSync: (p, data, options) => {
      nodeFs.mkdirSync(dirname(p), { recursive: true })
      if (options && options.append) nodeFs.appendFileSync(p, data)
      else nodeFs.writeFileSync(p, data)
    },
    readdirSync: (p) => nodeFs.readdirSync(p, { withFileTypes: true }).map(direntOf),
    mkdirSync: (p, recursive) => nodeFs.mkdirSync(p, { recursive }),
    rmdirSync: (p) => nodeFs.rmdirSync(p),
    unlinkSync: (p) => nodeFs.unlinkSync(p),
    renameSync: (a, b) => nodeFs.renameSync(a, b),
    copyFileSync: (a, b) => nodeFs.copyFileSync(a, b),
    realpathSync: (p) => nodeFs.realpathSync(p),
    readlinkSync: (p) => nodeFs.readlinkSync(p),
    chmodSync: (p, m) => nodeFs.chmodSync(p, m),
    truncateSync: (p, l) => nodeFs.truncateSync(p, l),
    mkdtempSync: (prefix) => nodeFs.mkdtempSync(prefix),
    accessSync: (p, m) => nodeFs.accessSync(p, m),
  }
  return { ...api, ...sync }
}

export { join }
