const { download } = require('./dl.cjs');
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function untar(gzBuf, dest) {
  const raw = zlib.gunzipSync(gzBuf);
  let off = 0;
  const written = [];
  while (off + 512 <= raw.length) {
    const name = raw.toString('utf8', off, off + 100).replace(/\0[\s\S]*$/, '');
    if (!name) { off += 512; continue; }
    const sizeStr = raw.toString('utf8', off + 124, off + 136).replace(/\0[\s\S]*$/, '').trim();
    let size = parseInt(sizeStr || '0', 8);
    if (!Number.isFinite(size)) size = 0;
    const type = String.fromCharCode(raw[off + 156]);
    const prefix = raw.toString('utf8', off + 345, off + 500).replace(/\0[\s\S]*$/, '');
    const full = path.join(dest, (prefix ? prefix + '/' : '') + name);
    const dataStart = off + 512;
    if (type === '0' || type === '\0' || type === '') {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, raw.subarray(dataStart, dataStart + size));
      written.push(full);
    } else if (type === '5') {
      fs.mkdirSync(full, { recursive: true });
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return written;
}

(async () => {
  const url = 'https://github.com/meta/hermes/releases/download/v0.13.0/hermes-cli-windows.tar.gz';
  const r = await download(url, __dirname + '/cache/hermes-cli-windows.tar.gz');
  console.log('downloaded', r.bytes);
  const files = untar(fs.readFileSync(r.out), __dirname);
  console.log('extracted', files.length);
  console.log(files.slice(0, 80).map(f => '  ' + f.replace(__dirname, '.')).join('\n'));
})().catch(e => { console.error('ERR', e.stack); process.exit(1); });
