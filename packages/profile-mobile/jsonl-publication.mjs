import { readFileSync, writeFileSync } from 'node:fs'

/** Adapt only the JSONL backend's two publication sites; keep global fs.link unchanged. */
export function adaptJsonlPublication(file) {
  const source = readFileSync(file, 'utf8')
  const importLine = 'import { link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, truncate } from "node:fs/promises";'
  if (!source.includes(importLine) || !source.includes('await link(tmp, finalPath);') || !source.includes('await internals.fs.link(staged, currentPath);')) {
    throw new Error('JSONL publication contract changed; review no-replace adaptation before staging')
  }
  const helper = `
// Mobile no-replace publication is a move, not a hard link. Callers already
// fsync the directory and tolerate the consumed temporary path during cleanup.
async function publishNewFile(source, target) {
  const publish = globalThis.tjs?.publishNewFile;
  if (typeof publish !== 'function') throw Object.assign(new Error('atomic publication requires a rebuilt mobile engine'), { code: 'ENOTSUP' });
  await publish(source, target);
}
`
  const updated = source.replace(importLine, importLine.replace('link, ', '') + helper)
    .replace('await link(tmp, finalPath);', 'await publishNewFile(tmp, finalPath);')
    .replace('await internals.fs.link(staged, currentPath);', 'await publishNewFile(staged, currentPath);')
    .replace('\n\tlink,\n', '\n\tlink: publishNewFile,\n')
  if (updated.includes('await link(') || updated.includes('await internals.fs.link(')) throw new Error('unadapted JSONL publication')
  writeFileSync(file, updated)
}
