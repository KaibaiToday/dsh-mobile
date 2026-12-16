// Usage: tjs run shared-storage.spec.mjs <shared-directory> <allowed|denied>
const [directory, mode] = tjs.args.slice(-2)
if (!/^\/storage\/emulated\/0\/Documents\/dshm-storage-test-[a-f0-9]+$/.test(directory)) throw Error('isolated shared directory required')
if (mode === 'denied') {
  let denied = false
  try { await tjs.readFile(directory + '/external-check.txt') } catch (e) { denied = e.code === 'EACCES' || e.code === 'EPERM' }
  if (!denied) throw Error('permission revocation did not deny file access')
  console.log('RESULT PASS: unauthorized shared read rejected')
} else {
  const original = await tjs.readFile(directory + '/external-check.txt')
  if (new TextDecoder().decode(original) !== 'DSH_EXTERNAL_ORIGINAL') throw Error('external read mismatch')
  await tjs.writeFile(directory + '/external-check.txt', 'DSH_EXTERNAL_UPDATED')
  await tjs.makeDir(directory + '/child')
  await tjs.writeFile(directory + '/child/new.txt', 'new')
  await tjs.rename(directory + '/child/new.txt', directory + '/child/renamed.txt')
  const entries = []
  for await (const e of await tjs.readDir(directory + '/child')) entries.push(e.name)
  if (!entries.includes('renamed.txt')) throw Error('external listing failed')
  await tjs.remove(directory + '/child/renamed.txt')
  await tjs.remove(directory + '/child')
  if (new TextDecoder().decode(await tjs.readFile(directory + '/external-check.txt')) !== 'DSH_EXTERNAL_UPDATED') throw Error('external update mismatch')
  console.log('RESULT PASS: external read/update/create/rename/list/delete')
}
