// Disposable loopback server driven by native-request-abort.mjs on the host.
const records = new Map()
const waitForAbort = signal => new Promise(resolve => {
  if (signal.aborted) resolve()
  else signal.addEventListener('abort', resolve, { once: true })
})
const server = tjs.serve({ listenIp: '127.0.0.1', port: 0, async fetch(request) {
  const url = new URL(request.url)
  if (url.pathname === '/state') return Response.json(Object.fromEntries(records))
  if (url.pathname === '/quit') {
    setTimeout(async () => { await server.close(); console.log('NATIVE ABORT SERVER CLOSED') }, 10)
    return new Response('closing')
  }
  const id = url.searchParams.get('id')
  const record = { entered: true, aborted: false, completed: false, cancelled: false }
  records.set(id, record)
  request.signal.addEventListener('abort', () => { record.aborted = true }, { once: true })
  if (url.pathname === '/post') { await request.text(); record.bodyRead = true }
  if (url.pathname === '/normal') { record.completed = true; return new Response('normal') }
  if (url.pathname === '/stream') return new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('first')) },
    cancel() { record.cancelled = true },
  }))
  await waitForAbort(request.signal)
  record.completed = true
  return new Response('aborted')
} })
console.log('NATIVE ABORT READY ' + server.port)
