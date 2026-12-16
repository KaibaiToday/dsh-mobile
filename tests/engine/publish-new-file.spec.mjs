const root = await tjs.makeTempDir('/data/local/tmp/dshm-publish-XXXXXX')
const put = async (name, text) => { const h = await tjs.open(root+'/'+name,'wx',0o600); await h.write(new TextEncoder().encode(text)); await h.sync(); await h.close() }
const read = async name => new TextDecoder().decode(await tjs.readFile(root+'/'+name))
try {
 await put('a','A'); await put('b','B')
 await tjs.publishNewFile(root+'/a',root+'/final')
 if (await read('final') !== 'A') throw Error('publication bytes differ')
 let collision = false
 try { await tjs.publishNewFile(root+'/b',root+'/final') } catch(e) { collision = e.code === 'EEXIST' }
 if (!collision || await read('final') !== 'A' || await read('b') !== 'B') throw Error('collision overwrote or consumed input')
 let missing = false
 try { await tjs.stat(root+'/a') } catch(e) { missing = e.code === 'ENOENT' }
 if (!missing) throw Error('publication did not consume temporary')
 console.log('RESULT PASS: non-root atomic publication, EEXIST preservation, consumed temporary')
} finally {
 for (const name of ['a','b','final']) { try { await tjs.remove(root+'/'+name) } catch {} }
 await tjs.remove(root)
}
