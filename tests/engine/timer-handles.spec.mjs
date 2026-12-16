// Test the timer handle shape and actual cancellation on both Node and txiki.js.
import { installNodeGlobals } from '../../dist-runtime/index.js'

const original = globalThis.setTimeout
installNodeGlobals()
const compatible = globalThis.setTimeout
installNodeGlobals()
if (globalThis.setTimeout !== compatible) throw new Error('timer wrapper was installed twice')
if (typeof globalThis.tjs === 'undefined' && compatible !== original) {
  throw new Error('Node timer was replaced')
}

let fired = false
const interval = setInterval(() => { fired = true }, 1)
if (interval.unref() !== interval) throw new Error('setInterval has no compatible unref')
clearInterval(interval)
const cancelled = setTimeout(() => { fired = true }, 1)
if (cancelled.unref() !== cancelled || cancelled.ref() !== cancelled) {
  throw new Error('ref/unref were not chainable')
}
clearTimeout(cancelled)
const value = await new Promise((resolve) => setTimeout(resolve, 20, 'callback argument'))
if (fired || value !== 'callback argument') throw new Error('timer scheduling or cancellation broke')
console.log('timer handles, cancellation, callback arguments and idempotence OK')
