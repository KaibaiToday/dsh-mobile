// Bundled by native-https.mjs with public test PEMs; never reads product credentials.
import { createServer } from 'node:https'
const cert = new TextEncoder().encode(__DSHM_TLS_CERT__)
const key = new TextEncoder().encode(__DSHM_TLS_KEY__)
const server = createServer({ cert, key }, (req, res) => {
  res.setHeader('content-type', 'text/plain; charset=utf-8')
  if (req.url === '/quit') {
    res.end('closing')
    setTimeout(() => server.close(() => console.log('NATIVE HTTPS CLOSED')), 25)
  } else { res.end('native core-https ✓') }
})
server.on('error', error => { console.error(error.stack ?? String(error)); throw error })
server.listen(0, '127.0.0.1', () => console.log('NATIVE HTTPS READY ' + server.address().port))
