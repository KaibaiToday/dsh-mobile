
if (typeof console === 'undefined') {
  globalThis.console = {
    log: function () { var a = []; for (var i = 0; i < arguments.length; i++) a.push(String(arguments[i])); print(a.join(' ')); },
    error: function () { var a = []; for (var i = 0; i < arguments.length; i++) a.push(String(arguments[i])); print(a.join(' ')); }
  };
}
function T(name, fn) {
  try { var v = fn(); print((v ? 'PASS' : 'FAIL') + '|' + name + '|' + (typeof v === 'string' ? v : '')); }
  catch (e) { print('FAIL|' + name + '|' + (e && e.message ? e.message : String(e))); }
}
T('globalThis', function () { return typeof globalThis === 'object'; });
T('console', function () { return typeof console === 'object' && typeof console.log === 'function'; });
T('Promise', function () { return typeof Promise === 'function'; });
T('Symbol.asyncIterator', function () { return typeof Symbol.asyncIterator === 'symbol'; });
T('async-fn', function () { var f = async function () { return 7; }; return typeof f === 'function'; });
T('async-generator', function () { var g = eval('(async function*(){ yield 1 })'); return typeof g === 'function'; });
T('for-await', function () { var src = 'async function run(){ for await (var x of (async function*(){yield 1})()) return x } return typeof run'; return eval(src) === 'function'; });
T('private-fields', function () { return eval('(class A { #x = 1; get x(){ return this.#x } }; new A().x === 1)'); });
T('static-block', function () { return eval('(class A { static x; static { A.x = 3 } }; A.x === 3)'); });
T('proxy', function () { var p = new Proxy({}, { get: function () { return 5 } }); return p.any === 5; });
T('weakref', function () { return typeof WeakRef === 'function'; });
T('finalizationregistry', function () { return typeof FinalizationRegistry === 'function'; });
T('structuredClone', function () { return typeof structuredClone === 'function'; });
T('TextEncoder', function () { return typeof TextEncoder === 'function'; });
T('URL', function () { return typeof URL === 'function'; });
T('AbortController', function () { return typeof AbortController === 'function'; });
T('EventTarget', function () { return typeof EventTarget === 'function'; });
T('queueMicrotask', function () { return typeof queueMicrotask === 'function'; });
T('setTimeout', function () { return typeof setTimeout === 'function'; });
T('performance.now', function () { return typeof performance === 'object' && typeof performance.now === 'function'; });
T('Intl', function () { return typeof Intl === 'object'; });
T('Intl.DateTimeFormat.zh', function () { return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai' }).format(new Date(0)); });
T('crypto.getRandomValues', function () { return typeof crypto === 'object' && typeof crypto.getRandomValues === 'function'; });
T('fetch', function () { return typeof fetch === 'function'; });
T('RegExp.lookbehind', function () { return /(?<=a)b/.test('ab'); });
T('RegExp.unicode-props', function () { return /\p{Script=Han}/u.test('汉'); });
T('BigInt', function () { return typeof BigInt === 'function'; });
T('Atomics', function () { return typeof Atomics === 'object'; });
T('logicalAssign', function () { var o = {}; o.a ||= 1; return o.a === 1; });
T('optional-chain', function () { var o = {}; return o?.x?.y === undefined; });
T('top-level-await-syntax', function () { return eval('(async () => { await 0; return 1 })') !== null; });
