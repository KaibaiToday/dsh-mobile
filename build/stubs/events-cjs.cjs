// CommonJS shape of node:events for bundled dependencies.
//
// In Node, `require('events')` returns the EventEmitter class itself, and CommonJS
// packages rely on that (class Foo extends require('events')). An ESM module cannot
// present a callable namespace, so the CJS interop bundler maps the specifier here.
'use strict'

function EventEmitter() {
  EventEmitter.init.call(this)
}

EventEmitter.init = function init() {
  if (this._events === undefined || this._events === Object.getPrototypeOf(this)._events) {
    this._events = Object.create(null)
    this._eventsCount = 0
  }
  this._maxListeners = this._maxListeners || undefined
}

EventEmitter.defaultMaxListeners = 10

EventEmitter.prototype._events = undefined
EventEmitter.prototype._eventsCount = 0
EventEmitter.prototype._maxListeners = undefined

EventEmitter.prototype.setMaxListeners = function setMaxListeners(n) {
  this._maxListeners = n
  return this
}

EventEmitter.prototype.getMaxListeners = function getMaxListeners() {
  return this._maxListeners === undefined ? EventEmitter.defaultMaxListeners : this._maxListeners
}

function listenersOf(emitter, type, create) {
  let list = emitter._events[type]
  if (list === undefined) {
    if (!create) return []
    emitter._events[type] = list = []
    emitter._eventsCount += 1
    return list
  }
  if (typeof list === 'function') return [list]
  return list
}

EventEmitter.prototype.addListener = function addListener(type, listener) {
  if (typeof listener !== 'function') throw new TypeError('The "listener" argument must be of type function')
  const list = listenersOf(this, type, true)
  list.push(listener)
  return this
}

EventEmitter.prototype.on = EventEmitter.prototype.addListener

EventEmitter.prototype.prependListener = function prependListener(type, listener) {
  if (typeof listener !== 'function') throw new TypeError('The "listener" argument must be of type function')
  const list = listenersOf(this, type, true)
  list.unshift(listener)
  return this
}

EventEmitter.prototype.once = function once(type, listener) {
  if (typeof listener !== 'function') throw new TypeError('The "listener" argument must be of type function')
  const self = this
  function wrapped(...args) {
    self.removeListener(type, wrapped)
    return listener.apply(self, args)
  }
  wrapped.listener = listener
  this.on(type, wrapped)
  return this
}

EventEmitter.prototype.prependOnceListener = function prependOnceListener(type, listener) {
  if (typeof listener !== 'function') throw new TypeError('The "listener" argument must be of type function')
  const self = this
  function wrapped(...args) {
    self.removeListener(type, wrapped)
    return listener.apply(self, args)
  }
  wrapped.listener = listener
  this.prependListener(type, wrapped)
  return this
}

EventEmitter.prototype.removeListener = function removeListener(type, listener) {
  const list = listenersOf(this, type, false)
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const entry = list[index]
    if (entry === listener || entry.listener === listener) {
      list.splice(index, 1)
      break
    }
  }
  if (list.length === 0) {
    delete this._events[type]
    this._eventsCount -= 1
  }
  return this
}

EventEmitter.prototype.off = EventEmitter.prototype.removeListener

EventEmitter.prototype.removeAllListeners = function removeAllListeners(type) {
  if (type === undefined) {
    this._events = Object.create(null)
    this._eventsCount = 0
    return this
  }
  delete this._events[type]
  return this
}

EventEmitter.prototype.emit = function emit(type, ...args) {
  const list = listenersOf(this, type, false).slice()
  if (list.length === 0) {
    if (type === 'error') {
      const error = args[0]
      throw error instanceof Error ? error : new Error('Unhandled error event')
    }
    return false
  }
  for (const listener of list) listener.apply(this, args)
  return true
}

EventEmitter.prototype.listeners = function listeners(type) {
  return listenersOf(this, type, false).map((entry) => entry.listener ?? entry)
}

EventEmitter.prototype.rawListeners = function rawListeners(type) {
  return listenersOf(this, type, false).slice()
}

EventEmitter.prototype.listenerCount = function listenerCount(type) {
  return listenersOf(this, type, false).length
}

EventEmitter.prototype.eventNames = function eventNames() {
  return this._eventsCount > 0 ? Reflect.ownKeys(this._events) : []
}

EventEmitter.EventEmitter = EventEmitter
EventEmitter.once = function once(emitter, name) {
  return new Promise((resolve, reject) => {
    const onEvent = (...args) => { cleanup(); resolve(args) }
    const onError = (error) => { cleanup(); reject(error) }
    const cleanup = () => {
      emitter.removeListener(name, onEvent)
      emitter.removeListener('error', onError)
    }
    emitter.once(name, onEvent)
    if (name !== 'error') emitter.once('error', onError)
  })
}

module.exports = EventEmitter
module.exports.EventEmitter = EventEmitter
