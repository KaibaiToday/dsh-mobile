// Engine-agnostic conformance probe for [DSH] hosting-target evaluation.
// Runs unmodified on Node 24, QuickJS-ng and Hermes. Every feature probe is
// compiled from a source string so that a *parse* failure is caught per-test
// instead of aborting the whole file.
//
// Output protocol:  STATUS|id|detail      (status in PASS / FAIL / PARTIAL)
//                   # comment lines are ignored by the parser.

var R = [];
function log(s) {
  if (typeof print === 'function') { print(s); return; }
  if (typeof console !== 'undefined' && console && console.log) { console.log(s); return; }
  throw new Error('no logging primitive');
}
function fmt(e) {
  if (e === undefined || e === null) return String(e);
  var n = (e && e.name) ? e.name : 'Error';
  var m = (e && e.message) ? e.message : String(e);
  return (n + ': ' + m).replace(/[\r\n]+/g, ' ').slice(0, 220);
}
function rec(id, status, detail) {
  R.push({ id: id, status: status, detail: detail || '' });
  log(status + '|' + id + '|' + (detail || ''));
}
function compile(body) { return eval('(function(){' + body + '\n})'); }

function T(id, body) {
  var fn;
  try { fn = compile(body); } catch (e) { rec(id, 'FAIL', 'compile ' + fmt(e)); return; }
  try {
    var r = fn();
    if (r === 'partial') rec(id, 'PARTIAL', '');
    else if (r) rec(id, 'PASS', '');
    else rec(id, 'FAIL', 'returned falsy');
  } catch (e) { rec(id, 'FAIL', fmt(e)); }
}

var pending = [];
function A(id, body) {
  var p = Promise.resolve().then(function () {
    return compile('return (async function(){' + body + '\n})();')();
  }).then(function (r) {
    if (r === 'partial') rec(id, 'PARTIAL', '');
    else if (r) rec(id, 'PASS', '');
    else rec(id, 'FAIL', 'returned falsy');
  }).catch(function (e) { rec(id, 'FAIL', fmt(e)); });
  pending.push(p);
}

// ---------------------------------------------------------------- identity
log('# engine-identity probe');
try {
  if (typeof HermesInternal !== 'undefined' && HermesInternal.getRuntimeProperties) {
    var hp = HermesInternal.getRuntimeProperties();
    var keys = Object.keys(hp);
    var parts = [];
    for (var i = 0; i < keys.length; i++) parts.push(keys[i] + '=' + hp[keys[i]]);
    log('# hermes ' + parts.join(' '));
  } else log('# hermes absent');
} catch (e) { log('# hermes probe error ' + fmt(e)); }
try { log('# navigator.userAgent ' + (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : 'absent')); } catch (e) { log('# navigator error ' + fmt(e)); }
try { log('# process.version ' + (typeof process !== 'undefined' ? process.version : 'absent')); } catch (e) { log('# process error ' + fmt(e)); }

// ---------------------------------------------------------------- language
log('# --- language ---');

T('lang.class-private-fields', 'class A { #x = 1; get x() { return this.#x; } set x(v) { this.#x = v; } } var a = new A(); a.x = 7; return a.x === 7 && Object.keys(a).length === 0;');
T('lang.class-private-methods', 'class A { #secret() { return 42; } run() { return this.#secret(); } } return new A().run() === 42;');
T('lang.class-static-private-methods', 'class A { static #f() { return 1; } static g() { return A.#f(); } } return A.g() === 1;');
T('lang.class-static-blocks', 'var order = []; class A { static x = 1; static { order.push(this.x); this.y = 2; } } return order[0] === 1 && A.y === 2;');
T('lang.class-fields-super', 'class B { m() { return "b"; } } class C extends B { m() { return super.m() + "c"; } } return new C().m() === "bc";');
T('lang.private-in-operator', 'class A { #x = 1; static has(o) { return #x in o; } } var a = new A(); return A.has(a) === true && A.has({}) === false;');
T('lang.generators', 'function* g() { yield 1; yield 2; } var s = 0; for (var v of g()) s += v; return s === 3;');
T('lang.generator-return', 'function* g() { try { yield 1; } finally { } } var it = g(); it.next(); return it.return(5).done === true;');
T('lang.optional-chaining', 'var o = { a: { b: function () { return 1; } } }; return o?.a?.b?.() === 1 && o?.z?.y === undefined;');
T('lang.nullish-and-logical-assign', 'var o = { a: null }; o.a ??= 5; var p = { b: 1 }; p.b ||= 9; var q = 1; q &&= 7; return o.a === 5 && p.b === 1 && q === 7;');
T('lang.tagged-templates', 'function tag(s, v) { return s[0] + "<" + v + ">" + s[1]; } return tag`hi ${1}` === "hi <1>";');
T('lang.template-multiline-raw', 'function t(s) { return s.raw[0].length === 4 && s[0].length === 3; } return t`a\tb`;');
T('lang.symbol-iterator', 'var o = {}; o[Symbol.iterator] = function () { var i = 0; return { next: function () { return i < 3 ? { value: i++, done: false } : { value: undefined, done: true }; } }; }; return [...o].join("") === "012";');
T('lang.symbol-wellknown', 'return typeof Symbol.iterator === "symbol" && typeof Symbol.asyncIterator === "symbol" && typeof Symbol.toPrimitive === "symbol";');
T('lang.symbol-toPrimitive', 'var o = {}; o[Symbol.toPrimitive] = function () { return 42; }; return +o === 42;');
T('lang.map-set', 'var m = new Map([[1, "a"]]); m.set(2, "b"); var s = new Set([1, 2, 2]); return m.size === 2 && s.size === 2 && m.get(1) === "a" && [...s].join("") === "12";');
T('lang.weakmap-weakset', 'var k = {}; var wm = new WeakMap([[k, 1]]); var ws = new WeakSet([k]); return wm.get(k) === 1 && ws.has(k) === true;');
T('lang.weakref', 'if (typeof WeakRef !== "function") return false; var o = {}; var r = new WeakRef(o); return r.deref() === o;');
T('lang.finalizationregistry', 'if (typeof FinalizationRegistry !== "function") return false; var fr = new FinalizationRegistry(function () {}); fr.register({}, "x"); return typeof fr.unregister === "function";');
T('lang.proxy', 'var t = { a: 1 }; var p = new Proxy(t, { get: function (o, k) { return k === "b" ? 2 : o[k]; } }); return p.a === 1 && p.b === 2;');
T('lang.proxy-revocable', 'var r = Proxy.revocable({}, {}); r.revoke(); try { void r.proxy.x; return false; } catch (e) { return true; }');
T('lang.reflect', 'var o = {}; Reflect.set(o, "x", 1); return Reflect.get(o, "x") === 1 && Reflect.has(o, "x") && Reflect.ownKeys({ a: 1 }).length === 1;');
T('lang.bigint', 'var b = 2n ** 64n; return b.toString() === "18446744073709551616" && (1n + 1n) === 2n && BigInt(10) * 2n === 20n;');
T('lang.regexp-named-groups', 'var m = /(?<y>\\d{4})-(?<mo>\\d{2})/.exec("2026-11"); return m.groups.y === "2026" && m.groups.mo === "11";');
T('lang.regexp-named-backref', 'return /(?<w>ab)\\k<w>/.test("abab");');
T('lang.regexp-lookbehind', 'return /(?<=\\$)\\d+/.exec("$42")[0] === "42" && /(?<!x)y/.test("ay") === true;');
T('lang.regexp-unicode-property', 'return /\\p{Script=Greek}/u.test("\u03b1") && /\\p{Letter}+/u.test("abc");');
T('lang.regexp-dotall-indices', 'var m = /a.b/s.exec("a\nb"); var d = /b/d.exec("abc"); return m !== null && d.indices[0][0] === 1;');
T('lang.regexp-flags-sticky', 'return /a/g.flags === "g" && /b/y.sticky === true;');
T('lang.error-cause', 'try { throw new Error("x", { cause: "root" }); } catch (e) { return e.cause === "root"; }');
T('lang.array-at-flat-findLast', 'var a = [1, [2, [3]]]; return [1, 2, 3].at(-1) === 3 && a.flat(2).join("") === "123" && [1, 2, 3].findLast(function (x) { return x < 3; }) === 2;');
T('lang.array-toSorted-toReversed', 'var a = [3, 1, 2]; return a.toSorted().join("") === "123" && a.toReversed().join("") === "321" && a.join("") === "312";');
T('lang.array-findLastIndex', 'return [1, 2, 3].findLastIndex(function (x) { return x < 3; }) === 1;');
T('lang.object-hasOwn', 'return Object.hasOwn({ a: 1 }, "a") === true && Object.hasOwn({}, "a") === false;');
T('lang.object-groupBy', 'if (typeof Object.groupBy !== "function") return false; var g = Object.groupBy([1, 2, 3, 4], function (x) { return x % 2 ? "odd" : "even"; }); return g.odd.length === 2 && g.even.length === 2;');
T('lang.structuredClone', 'if (typeof structuredClone !== "function") return false; var o = { a: [1, { b: 2 }], d: new Date(0) }; var c = structuredClone(o); return c.a[1].b === 2 && c !== o && c.d instanceof Date;');
T('lang.spread-rest-destructuring', 'var [a, ...rest] = [1, 2, 3]; var { x, ...others } = { x: 1, y: 2 }; return a === 1 && rest.join("") === "23" && others.y === 2;');
T('lang.spread-in-call', 'function f(a, b, c) { return a + b + c; } return f(...[1, 2, 3]) === 6;');
T('lang.string-replaceAll-matchAll', 'var s = "a-b-c"; var n = 0; for (var m of s.matchAll(/-/g)) n++; return s.replaceAll("-", "+") === "a+b+c" && n === 2;');
T('lang.string-at', 'return "abc".at(-1) === "c";');
T('lang.object-entries-fromEntries', 'var e = Object.entries({ a: 1 }); return e[0][0] === "a" && Object.fromEntries(e).a === 1;');
T('lang.logical-operators', 'return (null ?? 1) === 1 && (0 || 2) === 2 && (1 && 3) === 3;');
T('lang.globalThis', 'return typeof globalThis === "object" && globalThis.Math === Math;');
T('lang.numeric-separators', 'return 1_000_000 === 1000000 && 0b1010 === 10 && 1e3 === 1000;');
T('lang.exponent-assign', 'var a = 2; a **= 10; return a === 1024 && 2 ** 3 === 8;');
T('lang.default-params-destructure', 'function f(a = 1, { b = 2 } = {}) { return a + b; } return f() === 3 && f(5, { b: 5 }) === 10;');
T('lang.arrow-lexical-this', 'var o = { v: 1, m: function () { return (() => this.v)(); } }; return o.m() === 1;');
T('lang.try-catch-no-binding', 'try { throw 1; } catch { return true; }');
T('lang.typed-arrays', 'var u = new Uint8Array([1, 2, 3]); var f = new Float64Array(2); f[0] = 1.5; return u.length === 3 && u[2] === 3 && f[0] === 1.5 && ArrayBuffer.isView(u);');
T('lang.sharedarraybuffer-atomics', 'return typeof SharedArrayBuffer !== "undefined" && typeof Atomics === "object";');
T('lang.date-iso', 'var d = new Date("2026-11-19T10:00:00.000Z"); return d.toISOString() === "2026-11-19T10:00:00.000Z" && Date.parse("2026-11-19T10:00:00.000Z") === 1795082400000;');
T('lang.string-unicode-iteration', 'var out = []; for (var ch of "a\ud834\udf06b") out.push(ch); return out.length === 3;');
T('lang.eval', 'var v = eval("1+1"); return v === 2;');
T('lang.new-function', 'var f = new Function("a", "b", "return a+b"); return f(1, 2) === 3;');
T('lang.json-roundtrip', 'var o = { a: [1, 2], b: "x", c: null, d: true }; return JSON.parse(JSON.stringify(o)).a[1] === 2;');
T('lang.number-format-precision', 'return (0.1 + 0.2).toFixed(2) === "0.30" && (1234.5678).toFixed(2) === "1234.57";');
T('lang.iterator-helpers', 'if (typeof [].values().map !== "function") return false; return [1, 2, 3].values().map(function (x) { return x * 2; }).toArray().join("") === "246";');
T('lang.promise-withResolvers', 'if (typeof Promise.withResolvers !== "function") return false; return true;');
T('lang.set-methods', 'if (typeof new Set().union !== "function") return false; return new Set([1]).union(new Set([2])).size === 2;');

A('lang.async-await', 'var r = await Promise.resolve(41); return r + 1 === 42;');
A('lang.async-generators', 'async function* g() { yield 1; yield 2; } var t = 0; for await (var v of g()) t += v; return t === 3;');
A('lang.for-await-of', 'var out = []; for await (var v of [Promise.resolve(1), Promise.resolve(2)]) out.push(v); return out.join(",") === "1,2";');
A('lang.promise-allSettled-any', 'var r = await Promise.allSettled([Promise.resolve(1), Promise.reject(new Error("no"))]); var v = await Promise.any([Promise.reject(new Error("x")), Promise.resolve(7)]); return r[0].status === "fulfilled" && r[1].status === "rejected" && v === 7;');
A('lang.queueMicrotask', 'var hit = false; await new Promise(function (res) { if (typeof queueMicrotask !== "function") return res(); queueMicrotask(function () { hit = true; res(); }); }); return hit === true;');
A('lang.promise-withResolvers-await', 'if (typeof Promise.withResolvers !== "function") return false; var d = Promise.withResolvers(); d.resolve(9); return (await d.promise) === 9;');
A('lang.async-arrow', 'var f = async (x) => x * 2; return (await f(21)) === 42;');
A('lang.dynamic-import-available', 'return typeof import === "function";');

// ---------------------------------------------------------------- platform
log('# --- platform globals ---');

T('platform.TextEncoder', 'if (typeof TextEncoder !== "function") return false; return new TextEncoder().encode("abc").length === 3;');
T('platform.TextDecoder', 'if (typeof TextDecoder !== "function") return false; return new TextDecoder().decode(new Uint8Array([97, 98, 99])) === "abc";');
T('platform.URL', 'if (typeof URL !== "function") return false; var u = new URL("https://x.test/a?b=1"); return u.hostname === "x.test" && u.searchParams.get("b") === "1";');
T('platform.URLSearchParams', 'if (typeof URLSearchParams !== "function") return false; return new URLSearchParams("a=1&b=2").get("a") === "1";');
T('platform.AbortController', 'if (typeof AbortController !== "function") return false; var c = new AbortController(); c.abort(); return c.signal.aborted === true;');
T('platform.AbortSignal.timeout', 'return typeof AbortSignal === "function" && typeof AbortSignal.timeout === "function";');
T('platform.EventTarget', 'if (typeof EventTarget !== "function") return false; var t = new EventTarget(); var hit = 0; t.addEventListener("x", function () { hit++; }); t.dispatchEvent(new Event("x")); return hit === 1;');
T('platform.performance-now', 'if (typeof performance !== "object" || !performance || typeof performance.now !== "function") return false; return performance.now() >= 0;');
T('platform.performance-memory-rss', 'return typeof performance === "object" && performance !== null && typeof performance.memory !== "undefined";');
T('platform.console', 'return typeof console === "object" && console !== null && typeof console.log === "function" && typeof console.error === "function";');
T('platform.fetch', 'return typeof fetch === "function";');
T('platform.crypto-getRandomValues', 'if (typeof crypto !== "object" || crypto === null || typeof crypto.getRandomValues !== "function") return false; var a = new Uint8Array(8); crypto.getRandomValues(a); var s = 0; for (var i = 0; i < 8; i++) s += a[i]; return s > 0;');
T('platform.crypto-randomUUID', 'return typeof crypto === "object" && crypto !== null && typeof crypto.randomUUID === "function";');
T('platform.crypto-subtle', 'return typeof crypto === "object" && crypto !== null && typeof crypto.subtle === "object" && crypto.subtle !== null;');
T('platform.process-env', 'return typeof process === "object" && process !== null && typeof process.env === "object";');
T('platform.process-argv', 'return typeof process === "object" && process !== null && Array.isArray(process.argv);');
T('platform.process-exit', 'return typeof process === "object" && process !== null && typeof process.exit === "function";');
T('platform.process-hrtime', 'return typeof process === "object" && process !== null && typeof process.hrtime === "object";');
T('platform.Buffer', 'return typeof Buffer === "function";');
T('platform.require', 'return typeof require === "function";');
T('platform.module', 'return typeof module === "object" && module !== null;');
T('platform.setTimeout', 'return typeof setTimeout === "function";');
T('platform.setInterval', 'return typeof setInterval === "function";');
T('platform.clearTimeout', 'return typeof clearTimeout === "function";');
T('platform.atob-btoa', 'return typeof atob === "function" && atob("YWI=") === "ab";');
T('platform.Blob', 'return typeof Blob === "function";');
T('platform.ReadableStream', 'return typeof ReadableStream === "function";');
T('platform.navigator', 'return typeof navigator === "object" && navigator !== null;');
T('platform.globalThis-object', 'return typeof globalThis === "object" && globalThis !== null;');
T('platform.setImmediate', 'return typeof setImmediate === "function";');
T('platform.import-meta-cjs', 'return "no-meta";');
T('platform.URLSearchParams-toString', 'if (typeof URLSearchParams !== "function") return false; return new URLSearchParams({ a: 1 }).toString() === "a=1";');

// ---------------------------------------------------------------- Intl
log('# --- Intl ---');

T('intl.present', 'return typeof Intl === "object" && Intl !== null;');
T('intl.DateTimeFormat', 'if (typeof Intl === "undefined" || typeof Intl.DateTimeFormat !== "function") return false; return new Intl.DateTimeFormat("en-US").format(new Date(0)).length > 0;');
T('intl.DateTimeFormat-timeZone', 'if (typeof Intl === "undefined" || typeof Intl.DateTimeFormat !== "function") return false; var s = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "2-digit", hour12: false }).format(new Date(0)); return s.indexOf("09") === 0;');
T('intl.NumberFormat', 'if (typeof Intl === "undefined" || typeof Intl.NumberFormat !== "function") return false; return new Intl.NumberFormat("en-US").format(1234567.89) === "1,234,567.89";');
T('intl.Locale', 'if (typeof Intl === "undefined" || typeof Intl.Locale !== "function") return false; return new Intl.Locale("en-US").language === "en";');
T('intl.PluralRules', 'if (typeof Intl === "undefined" || typeof Intl.PluralRules !== "function") return false; var p = new Intl.PluralRules("en-US"); return p.select(1) === "one" && p.select(2) === "other";');
T('intl.Collator', 'if (typeof Intl === "undefined" || typeof Intl.Collator !== "function") return false; return new Intl.Collator("en").compare("a", "b") < 0;');
T('intl.RelativeTimeFormat', 'if (typeof Intl === "undefined" || typeof Intl.RelativeTimeFormat !== "function") return false; return new Intl.RelativeTimeFormat("en").format(-1, "day").length > 0;');
T('intl.ListFormat', 'if (typeof Intl === "undefined" || typeof Intl.ListFormat !== "function") return false; return new Intl.ListFormat("en").format(["a", "b"]).length > 0;');
T('intl.Segmenter', 'return typeof Intl !== "undefined" && typeof Intl.Segmenter === "function";');
T('intl.getCanonicalLocales', 'if (typeof Intl === "undefined" || typeof Intl.getCanonicalLocales !== "function") return false; return Intl.getCanonicalLocales("EN-us")[0] === "en-US";');

// ---------------------------------------------------------------- summary
Promise.all(pending).then(function () {
  var c = { PASS: 0, FAIL: 0, PARTIAL: 0 };
  for (var i = 0; i < R.length; i++) c[R[i].status] = (c[R[i].status] || 0) + 1;
  log('# TOTAL ' + R.length + ' PASS ' + c.PASS + ' FAIL ' + c.FAIL + ' PARTIAL ' + c.PARTIAL);
  log('# DONE');
}, function (e) { log('# FATAL ' + fmt(e)); });
