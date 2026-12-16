import { describe, expect, it, vi } from 'vitest'
import { DownloadBridge } from '../src/client/transfer.ts'

class FakeWindow extends EventTarget {
  readonly location = { href: 'http://127.0.0.1:3456/app', origin: 'http://127.0.0.1:3456' }
}

class FakePort extends EventTarget {
  readonly sent: string[] = []
  closed = false
  start(): void {}
  close(): void { this.closed = true }
  postMessage(data: string): void { this.sent.push(data) }
  reply(message: object): void { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) })) }
}

function response(bytes: Uint8Array): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(bytes); controller.close() },
  }), { headers: { 'content-type': 'application/octet-stream' } })
}

async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 0))
  if (!predicate()) throw new Error('expected protocol message was not sent')
}

describe('mobile native file transfer', () => {
  it('streams each bounded chunk after ack and returns only a saved content URI', async () => {
    const target = new FakeWindow() as unknown as Window
    const port = new FakePort()
    const fetcher = vi.fn(async () => response(new Uint8Array([1, 2, 3])))
    const bridge = new DownloadBridge(target, fetcher)
    target.dispatchEvent(new CustomEvent('dshm:mobile-download-port', { detail: port }))
    const result = bridge.save({ url: 'http://127.0.0.1:3456/download', name: '中文.zip', mode: 'saveAs' }, new AbortController().signal)
    await until(() => port.sent.some(value => JSON.parse(value).type === 'begin'))
    const begin = JSON.parse(port.sent.find(value => JSON.parse(value).type === 'begin')!)
    port.reply({ type: 'ready', id: begin.id })
    await until(() => port.sent.some(value => JSON.parse(value).type === 'chunk'))
    const chunk = JSON.parse(port.sent.find(value => JSON.parse(value).type === 'chunk')!)
    expect(chunk.data).toBe('AQID')
    port.reply({ type: 'ack', id: begin.id })
    await until(() => port.sent.some(value => JSON.parse(value).type === 'finish'))
    let settled = false
    void result.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    port.reply({ type: 'saved', id: begin.id, path: 'content://downloads/document/17' })
    await expect(result).resolves.toEqual({ status: 'saved', path: 'content://downloads/document/17' })
    expect(fetcher).toHaveBeenCalledWith('http://127.0.0.1:3456/download', expect.objectContaining({ credentials: 'same-origin' }))
    bridge.dispose()
    expect(port.closed).toBe(true)
  })

  it('rejects cross-origin URLs before fetch and sends no foreign credentials', async () => {
    const target = new FakeWindow() as unknown as Window
    const fetcher = vi.fn(async () => response(new Uint8Array()))
    const bridge = new DownloadBridge(target, fetcher)
    await expect(bridge.save({ url: 'https://evil.example/file', mode: 'download' }, new AbortController().signal)).rejects.toThrow('Cross-origin')
    expect(fetcher).not.toHaveBeenCalled()
    bridge.dispose()
  })

  it('cancels the native request when the caller aborts during a chunk wait', async () => {
    const target = new FakeWindow() as unknown as Window
    const port = new FakePort()
    const bridge = new DownloadBridge(target, async () => response(new Uint8Array([9])))
    target.dispatchEvent(new CustomEvent('dshm:mobile-download-port', { detail: port }))
    const controller = new AbortController()
    const saving = bridge.save({ url: 'http://127.0.0.1:3456/file', mode: 'download' }, controller.signal)
    await until(() => port.sent.some(value => JSON.parse(value).type === 'begin'))
    const id = JSON.parse(port.sent[0]!).id as string
    port.reply({ type: 'ready', id })
    await until(() => port.sent.some(value => JSON.parse(value).type === 'chunk'))
    controller.abort(new DOMException('cancel', 'AbortError'))
    await expect(saving).rejects.toThrow()
    expect(port.sent.some(value => JSON.parse(value).type === 'cancel')).toBe(true)
    bridge.dispose()
  })

  it('disposal rejects pending acknowledgements and closes the port', async () => {
    const target = new FakeWindow() as unknown as Window
    const port = new FakePort()
    const bridge = new DownloadBridge(target, async () => response(new Uint8Array([9])))
    target.dispatchEvent(new CustomEvent('dshm:mobile-download-port', { detail: port }))
    const saving = bridge.save({ url: 'http://127.0.0.1:3456/file', mode: 'download' }, new AbortController().signal)
    await until(() => port.sent.some(value => JSON.parse(value).type === 'begin'))
    const id = JSON.parse(port.sent[0]!).id as string
    port.reply({ type: 'ready', id })
    await until(() => port.sent.some(value => JSON.parse(value).type === 'chunk'))
    bridge.dispose()
    await expect(saving).rejects.toThrow()
    expect(port.closed).toBe(true)
  })
})
