const { getText } = require('./dl.cjs');
async function reg(pkg) {
  try {
    const r = await getText('https://registry.npmjs.org/' + encodeURIComponent(pkg).replace('%40','@'));
    if (r.status !== 200) { console.log(pkg, 'HTTP', r.status); return; }
    const j = JSON.parse(r.text);
    const latest = j['dist-tags'] && j['dist-tags'].latest;
    console.log('== ' + pkg + ' latest=' + latest + ' versions=' + Object.keys(j.versions).length);
    const v = j.versions[latest];
    console.log('   desc:', (v.description||'').slice(0,120));
    const tarball = v.dist.tarball;
    console.log('   tarball:', tarball, 'size-ish');
    const res = await fetch(tarball, { redirect: 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    console.log('   downloaded bytes:', buf.length);
    // try to list tar entries lazily via external tool later; just dump gzip members names naively
    const zlib = require('node:zlib');
    const raw = zlib.gunzipSync(buf);
    const names = [];
    let off = 0;
    while (off + 512 <= raw.length) {
      const name = raw.toString('utf8', off, off + 100).replace(/\0.*$/s, '');
      if (!name) { off += 512; continue; }
      const pfx = raw.toString('utf8', off + 345, off + 355);
      let size = parseInt(raw.toString('utf8', off + 124, off + 136).replace(/\0.*$/s,'').trim() || '0', 8);
      if (!Number.isFinite(size)) size = 0;
      const full = (pfx ? pfx + '/' : '') + name;
      names.push(full + '  ' + size);
      off += 512 + Math.ceil(size / 512) * 512;
    }
    const win = names.filter(n => /win32|windows|win64|\.exe|darwin|linux/i.test(n));
    console.log('   entries:', names.length, 'platform-ish:', win.length);
    console.log(win.slice(0, 60).map(s => '     ' + s).join('\n'));
  } catch (e) { console.log(pkg, 'ERR', e.message); }
}
(async () => {
  for (const p of ['hermes-engine', 'hermes-compiler', '@react-native/hermes', 'react-native']) {
    await reg(p);
  }
})();
