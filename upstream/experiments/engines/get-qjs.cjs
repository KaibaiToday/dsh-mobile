const { download } = require('./dl.cjs');
(async () => {
  const r = await download('https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-windows-x86_64.exe', __dirname + '/bin/qjs-windows-x86_64.exe');
  console.log(JSON.stringify(r));
  const r2 = await download('https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjsc-windows-x86_64.exe', __dirname + '/bin/qjsc-windows-x86_64.exe');
  console.log(JSON.stringify(r2));
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
