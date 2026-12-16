
const fs = require('fs');
(async () => {
  const rel = await (await fetch('https://api.github.com/repos/facebook/hermes/releases/tags/v0.13.0', { headers: { 'user-agent': 'p' } })).json();
  const asset = (rel.assets || []).find(a => a.name === 'hermes-cli-windows.tar.gz');
  if (!asset) { console.log('no asset', JSON.stringify(rel).slice(0, 300)); return; }
  console.log('asset', asset.name, asset.size, asset.url);
  for (let i = 1; i <= 5; i++) {
    try {
      const r = await fetch(asset.url, { headers: { 'user-agent': 'p', accept: 'application/octet-stream' }, redirect: 'follow', signal: AbortSignal.timeout(180000) });
      console.log('attempt', i, r.status, r.headers.get('content-type'));
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      fs.writeFileSync('cache/hermes013-cli-windows.tar.gz', buf);
      console.log('bytes', buf.length);
      return;
    } catch (e) { console.log('attempt', i, 'fail', e.message); await new Promise(r => setTimeout(r, 2000)); }
  }
})();
