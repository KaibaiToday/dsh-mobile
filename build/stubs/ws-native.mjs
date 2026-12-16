// Retain ws's public client and ordinary Node server; txiki owns framing for upgraded HTTP sockets.
import { EventEmitter } from 'events'

const upgrade = Symbol.for('dshm.http.websocketUpgrade')

class ManagedWebSocket extends EventEmitter {
  readyState = 1
  constructor(native) { super(); this.native = native }
  get bufferedAmount() { return this.native.bufferedAmount }
  send(text, _options, callback) {
    try {
      if (this.readyState !== 1) throw new Error('WebSocket is not open')
      this.native.sendText(text)
    } catch (error) {
      if (!callback) throw error
      queueMicrotask(() => callback(error))
      return
    }
    if (callback) queueMicrotask(() => callback())
  }
  // The pinned libwebsockets discards empty Pong payloads before the user callback.
  ping() { if (this.readyState === 1) this.native.ping(new Uint8Array([0])) }
  close(code = 1000, reason = '') {
    if (this.readyState !== 1) return
    this.readyState = 2
    this.native.close(code, reason)
  }
  terminate() { this.close(1001) }
}

/** Use txiki's accepted connection when the HTTP adapter provides an upgrade capability. */
export function managedWebSocketServer(Base) {
  return class WebSocketServer extends Base {
    handleUpgrade(req, socket, head, connected) {
      if (typeof socket?.[upgrade] !== 'function') return super.handleUpgrade(req, socket, head, connected)
      const server = this
      let ws
      const accepted = socket[upgrade]({
        open(native) {
          ws = new ManagedWebSocket(native)
          if (server.clients) {
            server.clients.add(ws)
            ws.once('close', () => {
              server.clients.delete(ws)
              // ws waits for its client set to drain before emitting close.
              if (server._shouldEmitClose && !server.clients.size) {
                server._shouldEmitClose = false
                process.nextTick(() => { server._state = 2; server.emit('close') })
              }
            })
          }
          connected(ws, req)
        },
        message(_native, data) { ws?.emit('message', data, typeof data !== 'string') },
        pong(_native, data) { ws?.emit('pong', data) },
        close(_native, code, reason) {
          if (!ws || ws.readyState === 3) return
          ws.readyState = 3
          ws.emit('close', code, reason)
        },
        error(_native, error) {
          if (!ws || !ws.emit('error', error)) socket.destroy()
        },
      })
      if (!accepted) socket.destroy()
    }
  }
}
