import { createAndroidImageCodec } from './codec.mjs'
import { installBridge, bridge } from '../../../packages/bridge/src/index.ts'
const root = tjs.args[tjs.args.length - 1]
if (!/^\/data\/local\/tmp\/dshm-image-test-[a-f0-9-]+$/.test(root)) throw new Error('explicit isolated image fixture root required')
installBridge({ image: createAndroidImageCodec({ tjs, executable: root + '/helper', tempDir: root, revision: 'device-evidence' }) })
const codec = bridge().image
const budget = { maxPixels: 64000000, maxDimension: 65535 }
for (const name of ['opaque.jpg', 'alpha.png']) {
  const bytes = new Uint8Array(await tjs.readFile(root + '/' + name))
  const source = await codec.inspect(bytes, budget)
  if (source.width !== 40 || source.height !== 24) throw new Error('source facts')
  const result = await codec.transform(bytes, { ...budget, width: 20, height: 12, quality: 85, mediaType: source.hasAlpha ? 'image/png' : 'image/jpeg', autoOrient: true, stripMetadata: true, colorSpace: 'srgb', depth: 'uchar', animation: 'reject' })
  const actual = await codec.inspect(result, budget)
  if (actual.width !== 20 || actual.height !== 12 || actual.hasMetadata || actual.hasAlpha !== source.hasAlpha) throw new Error('output facts')
}
try { await codec.inspect(new Uint8Array(await tjs.readFile(root + '/bad-crc.png')), budget); throw new Error('accepted corruption') } catch (error) { if (error.code !== 'INVALID_IMAGE') throw error }
for await (const entry of await tjs.readDir(root)) if (entry.name.startsWith('dshm-image-')) throw new Error('temporary directory leak')
console.log('txiki native image adapter real PNG/JPEG transform/inspect/cleanup passed')
