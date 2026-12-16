#!/usr/bin/env node
// Generic HTTPS downloader using Node's global fetch (OpenSSL) since curl/git use schannel and fail.
const fs = require('node:fs');
const path = require('node:path');

async function download(url, out) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'node-fetch-dl' } });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  return { url, out, bytes: buf.length };
}

async function getText(url) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'node-fetch-dl', 'accept': 'application/vnd.github+json' } });
  const text = await res.text();
  return { status: res.status, text };
}

module.exports = { download, getText };

if (require.main === module) {
  (async () => {
    const [mode, a, b] = process.argv.slice(2);
    if (mode === 'get') {
      const r = await getText(a);
      console.log('STATUS', r.status);
      console.log(r.text.slice(0, 100000));
    } else if (mode === 'dl') {
      const r = await download(a, b);
      console.log(JSON.stringify(r));
    }
  })().catch((e) => { console.error('ERR', e && e.message); process.exit(1); });
}
