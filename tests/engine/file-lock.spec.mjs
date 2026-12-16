// Execute using the Android engine; locks are real kernel locks, never process-local claims.
const root = await tjs.makeTempDir('/data/local/tmp/dshm-flock-XXXXXX')
const path = root + '/lease'
const first = await tjs.open(path, 'w')
const second = await tjs.open(path, 'w')
try {
  await first.tryLockExclusive()
  let contention = false
  try { await second.tryLockExclusive() } catch (error) { contention = error.code === 'EAGAIN' || error.code === 'EWOULDBLOCK' }
  if (!contention) throw new Error('independent descriptor was not excluded')
  await first.close()
  await second.tryLockExclusive()
  console.log('RESULT PASS: exclusive lock contention and release on descriptor close')
} finally {
  await second.close()
  await tjs.remove(path)
  await tjs.remove(root)
}
