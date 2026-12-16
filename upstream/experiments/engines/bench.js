
var log = (typeof print === 'function') ? print : function (s) { console.log(s) };
function now() {
  if (typeof performance !== 'undefined' && performance.now) return performance.now();
  if (typeof os !== 'undefined' && os.now) return os.now() * 1000;
  return Date.now();
}
function makeEvents(n) {
  var roles = ['user', 'assistant', 'tool'];
  var out = [];
  for (var i = 0; i < n; i++) {
    out.push({
      id: 'evt-' + i, type: roles[i % 3], seq: i, ts: 1730000000000 + i,
      text: 'The quick brown fox jumps over the lazy dog. '.repeat(4) + i,
      meta: { sessionId: 'sess-abcdef', turn: Math.floor(i / 10), ok: i % 7 !== 0 }
    });
  }
  return out;
}
var results = [];
function bench(name, fn) {
  var t0 = now(); var r = fn(); var t1 = now();
  results.push([name, (t1 - t0).toFixed(1), r]);
}
var ev2 = makeEvents(4000);
var ev10 = makeEvents(20000);
bench('json.stringify.1MB', function () { return JSON.stringify(ev2).length; });
bench('json.parse.1MB', function () { var s = JSON.stringify(ev2); return JSON.parse(s).length; });
bench('json.stringify.5MB', function () { return JSON.stringify(ev10).length; });
bench('json.parse.5MB', function () { var s = JSON.stringify(ev10); return JSON.parse(s).length; });
bench('string.build.1MB', function () {
  var parts = [];
  for (var i = 0; i < 12000; i++) parts.push('line ' + i + ': some prompt text with content\n');
  return parts.join('').length;
});
bench('regex.replace.50x200KB', function () {
  var base = ('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu '.repeat(4000)).slice(0, 200000);
  var re = /(\w+)\s(\w+)/g;
  var s = base;
  for (var i = 0; i < 50; i++) s = s.replace(re, '$2 $1');
  return s.length;
});
bench('loop.1e6', function () {
  var acc = 0;
  for (var i = 0; i < 1000000; i++) acc += (i % 13) * 0.5;
  return acc | 0;
});
bench('alloc.objects.1e5', function () {
  var arr = [];
  for (var i = 0; i < 100000; i++) arr.push({ a: i, b: 'x' + i, c: [i, i + 1] });
  var sum = 0;
  for (var j = 0; j < arr.length; j++) sum += arr[j].a;
  return sum;
});
bench('map.set.1e5', function () {
  var m = new Map();
  for (var i = 0; i < 100000; i++) m.set('k' + i, { i: i });
  var c = 0;
  m.forEach(function (v) { c += v.i; });
  return c;
});
bench('sort.1e5.strings', function () {
  var a = [];
  for (var i = 0; i < 100000; i++) a.push('id' + (i * 7919 % 100000));
  a.sort();
  return a.length;
});
for (var k = 0; k < results.length; k++) log(results[k][0] + '\t' + results[k][1] + 'ms\t' + results[k][2]);
