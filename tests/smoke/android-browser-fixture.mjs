// Opt-in system picker/browser smoke for the disposable com.dshm.harness.fixture APK.
// The caller owns APK installation, WebView launch and adb CDP forwarding. This script
// never installs, starts or stops apps. It DOES drive the emulator when explicitly run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const help = `Usage: node tests/smoke/android-browser-fixture.mjs --serial emulator-5554 --cdp-port PORT [--mode all|picker|links]
Prerequisites: isolated com.dshm.harness.fixture foreground, trusted loopback app page loaded,
and adb forward tcp:PORT localabstract:webview_devtools_remote_PID set up by the caller.
The script drives real UI. Do not run alongside another emulator controller.
It uses the configured .toolchain Android SDK adb and Node's built-in WebSocket.
It leaves uniquely named small PDF fixtures under /sdcard/Download for audit/retry.
No production package, credentials, install/uninstall, engine startup or global tools are used.
--help and --self-test are offline and do not contact adb or CDP.`;
const argv = process.argv.slice(2);
const options = {};
for (let i = 0; i < argv.length; i++) {
  const key = argv[i];
  if (key === '--help' || key === '--self-test') options[key.slice(2)] = true;
  else {
    assert(['--serial', '--cdp-port', '--mode'].includes(key), 'unknown argument; use --help');
    assert(argv[i + 1] && !argv[i + 1].startsWith('--'), 'missing argument value');
    options[key.slice(2)] = argv[++i];
  }
}

const APP = 'com.dshm.harness.fixture';
let stage = 'offline arguments';
function decodeXml(value) {
  return value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function nodes(xml) {
  return [...xml.matchAll(/<node\s+([^>]+)>/g)].map(match => Object.fromEntries(
    [...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, decodeXml(value)])));
}
function center(node) {
  const match = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.bounds ?? '');
  assert(match, 'picker node has no supported bounds');
  const [, left, top, right, bottom] = match.map(Number);
  assert(right > left && bottom > top, 'picker node has empty bounds');
  return [Math.floor((left + right) / 2), Math.floor((top + bottom) / 2)];
}
function foregroundComponent(text) {
  const line = text.split('\n').find(value => /(?:mResumedActivity|topResumedActivity|ResumedActivity):/.test(value));
  return line?.match(/\b([a-zA-Z][\w.]*)\/([\w.$]+)/)?.slice(1).join('/');
}
function safeOrigin(value) {
  const url = new URL(value);
  assert(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port
    && !url.username && !url.password, 'expected isolated fixture loopback origin');
  return url.origin;
}
function pdfFixture(index) {
  const stream = `BT /F1 12 Tf 20 100 Td (DSH picker fixture ${index + 1}) Tj ET\n`
    + '% picker byte verification padding\n'.repeat(512 + index);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
function selfTest() {
  const example = '<hierarchy><node text="a&amp;b.pdf" resource-id="picker/item" bounds="[10,20][110,80]" /></hierarchy>';
  assert.equal(nodes(example)[0].text, 'a&b.pdf');
  assert.deepEqual(center(nodes(example)[0]), [60, 50]);
  assert.equal(foregroundComponent('mResumedActivity: ActivityRecord{abc u0 com.dshm.harness.fixture/com.dshm.harness.MainActivity t2}'), APP + '/com.dshm.harness.MainActivity');
  assert.equal(safeOrigin('http://127.0.0.1:40001/?token=never-log'), 'http://127.0.0.1:40001');
  assert.equal(safeOrigin('http://127.0.0.1:3080/'), 'http://127.0.0.1:3080');
  assert.throws(() => safeOrigin('https://example.com/'));
  const pdf = pdfFixture(0);
  const xref = Number(/startxref\n(\d+)\n/.exec(pdf.toString())[1]);
  assert.equal(pdf.subarray(xref, xref + 4).toString(), 'xref');
  assert.notEqual(createHash('sha256').update(pdf).digest('hex'), createHash('sha256').update(pdfFixture(1)).digest('hex'));
  console.log('offline browser fixture checks: 8 passed; no adb/CDP access');
}

async function main() {
  if (options.help) { console.log(help); return; }
  if (options['self-test']) { selfTest(); return; }
  assert(/^emulator-\d+$/.test(options.serial ?? ''), 'explicit emulator serial required; use --help');
  const port = Number(options['cdp-port']);
  assert(Number.isInteger(port) && port > 0 && port < 65536 && port !== 3080, 'explicit CDP forwarded port required');
  const mode = options.mode ?? 'all';
  assert(['all', 'picker', 'links'].includes(mode), 'unsupported mode');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const config = JSON.parse(await readFile(path.join(root, '.toolchain/toolchain.json'), 'utf8'));
  const adbExecutable = path.resolve(config.root, config['android-sdk'], 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  function adb(...args) {
    try { return execFileSync(adbExecutable, ['-s', options.serial, ...args], { encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch { throw new Error('adb operation failed (' + args.slice(0, 2).join(' ') + '); arguments/output suppressed'); }
  }
  const foreground = () => foregroundComponent(adb('shell', 'dumpsys', 'activity', 'activities'));
  const inFixture = component => component?.startsWith(APP + '/');
  stage = 'fixture identity and CDP forwarding';
  assert(inFixture(foreground()), 'isolated fixture must be the foreground Activity');
  const pid = adb('shell', 'pidof', APP).trim();
  assert(/^\d+$/.test(pid), 'fixture must have exactly one process');
  const mapping = `${options.serial} tcp:${port} localabstract:webview_devtools_remote_${pid}`;
  assert(adb('forward', '--list').split('\n').some(line => line.trim() === mapping), 'CDP forward must belong to fixture process');
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(8000) }).then(r => r.json());
  const candidates = targets.filter(target => {
    try { safeOrigin(target.url); return target.type === 'page' && target.webSocketDebuggerUrl; }
    catch { return false; }
  });
  assert.equal(candidates.length, 1, 'CDP endpoint must expose exactly one isolated loopback app page');
  const target = candidates[0];
  const origin = safeOrigin(target.url);
  const socketUrl = new URL(target.webSocketDebuggerUrl);
  assert(['ws:', 'wss:'].includes(socketUrl.protocol) && ['127.0.0.1', 'localhost'].includes(socketUrl.hostname), 'CDP WebSocket must be local');
  socketUrl.hostname = '127.0.0.1';
  socketUrl.port = String(port);
  const socket = new WebSocket(socketUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('CDP connect timeout')); }, 8000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP connect failed')); }, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const response = JSON.parse(event.data);
    const request = pending.get(response.id);
    if (!request) return;
    pending.delete(response.id);
    clearTimeout(request.timer);
    if (response.error) request.reject(new Error('CDP ' + request.method + ' rejected; details suppressed'));
    else request.resolve(response.result);
  });
  function cdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP ' + method + ' timeout')); }, 15000);
      pending.set(id, { method, timer, resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression, awaitPromise = false) {
    const result = await cdp('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    assert(!result.exceptionDetails, 'fixture page JavaScript failed; details suppressed');
    return result.result.value;
  }
  async function eventually(check, label, milliseconds = 8000) {
    const end = Date.now() + milliseconds;
    while (Date.now() < end) {
      const result = await check();
      if (result) return result;
      await delay(200);
    }
    throw new Error(label + ' timed out');
  }
  async function click(id) {
    const rect = await evaluate(`(()=>{const r=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...rect });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...rect });
  }
  const auditDirectory = await mkdtemp(path.join(os.tmpdir(), 'dshm-browser-ui-'));
  const remoteDump = '/data/local/tmp/dshm-browser-ui-' + randomUUID() + '.xml';
  const localDump = path.join(auditDirectory, 'picker.xml');
  const dump = () => {
    adb('shell', 'uiautomator', 'dump', remoteDump);
    adb('pull', remoteDump, localDump);
    return nodes(readFileSync(localDump, 'utf8'));
  };
  function tap(node, long = false) {
    const [x, y] = center(node);
    if (long) adb('shell', 'input', 'swipe', String(x), String(y), String(x), String(y), '1400');
    else adb('shell', 'input', 'mouse', '-d', '0', 'tap', String(x), String(y));
  }
  function within(outer, inner) {
    const a = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(outer.bounds ?? '');
    const b = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(inner.bounds ?? '');
    return a && b && Number(a[1]) <= Number(b[1]) && Number(a[2]) <= Number(b[2])
      && Number(a[3]) >= Number(b[3]) && Number(a[4]) >= Number(b[4]);
  }
  const picker = component => component && /(?:documentsui|documents\.ui)/i.test(component);
  async function enterDirectory(title) {
    let visible = dump();
    const listView = visible.find(node => /^(?:List view|列表视图)$/.test(node['content-desc'] ?? ''));
    if (listView) { tap(listView); visible = dump(); }
    const label = visible.find(node => node.text === title && node['resource-id'] === 'android:id/title');
    assert(label, 'system directory unavailable: ' + title);
    const card = visible.find(node => node['resource-id']?.endsWith('/item_root') && within(node, label));
    assert(card, 'system directory card unavailable');
    for (let attempt = 0; attempt < 24; attempt++) {
      const current = dump();
      const currentLabel = current.find(node => node.text === title && node['resource-id'] === 'android:id/title');
      if (currentLabel && current.some(node => node.focused === 'true' && node['resource-id']?.endsWith('/item_root') && within(node, currentLabel))) {
        adb('shell', 'input', 'keyevent', 'ENTER');
        return;
      }
      adb('shell', 'input', 'keyevent', 'DPAD_DOWN');
    }
    throw new Error('cannot keyboard-focus system directory');
  }
  async function pickerFiles(names, directory) {
    let visible = dump();
    {
      const drawer = visible.find(node => /(?:Show roots|显示根目录|显示导航|Open navigation drawer)/i.test(node['content-desc'] ?? ''));
      assert(drawer, 'picker root drawer unavailable; current system picker requires manual adaptation');
      tap(drawer);
      visible = dump();
      const roots = visible.filter(node => node['resource-id'] === 'android:id/title' && node.text);
      const storage = roots.at(-1);
      assert(storage && !/^(?:Recent|Documents|Downloads)$/.test(storage.text), 'physical storage root unavailable');
      tap(storage);
      await enterDirectory('Download');
    }
    await enterDirectory(directory);
    await eventually(() => {
      const items = dump();
      return names.every(name => items.some(node => node.text === name)) && items;
    }, 'isolated fixture folder contents');
    visible = dump();
    const menu = visible.find(node => /^(?:More options|更多选项)$/.test(node['content-desc'] ?? ''));
    assert(menu, 'system picker menu unavailable');
    tap(menu);
    const selectAll = dump().find(node => /^(?:Select all|全选)$/.test(node.text ?? ''));
    assert(selectAll, 'system picker Select all unavailable');
    tap(selectAll);
    const selected = dump();
    const selectedNames = selected.filter(node => node['resource-id'] === 'android:id/title' && node.selected === 'true').map(node => node.text);
    assert.deepEqual([...selectedNames].sort(), [...names].sort(), 'system selection must contain only fixture PDFs');
    const confirm = selected.find(node => /^(?:OPEN|Open|SELECT|Select|打开|选择)$/.test(node.text ?? '')
      || /(?:action_menu_select|menu_select|menu_open)$/.test(node['resource-id'] ?? ''));
    assert(confirm, 'system picker multi-select confirmation unavailable');
    tap(confirm);
  }
  let count = 0;
  try {
    stage = 'trusted fixture panel setup';
    await cdp('Runtime.enable');
    assert.equal(await evaluate('location.origin'), origin, 'fixture origin changed');
    await evaluate(`(()=>{
      document.getElementById('dshm-browser-fixture')?.remove();
      const panel=document.createElement('div');panel.id='dshm-browser-fixture';
      panel.style.cssText='position:fixed;inset:12px 12px auto 12px;z-index:2147483647;background:white;color:black;padding:16px;font-size:18px';
      panel.innerHTML='<label>WP08 system picker <input id="wp08-files" type="file" multiple accept=".pdf,application/pdf" style="display:block;height:50px;width:100%"></label><a id="wp10-link" style="display:block;padding:16px" href="#">WP10 browser handoff</a>';
      document.body.appendChild(panel);window.__dshmBrowserFixture={changes:0,files:null};
      document.getElementById('wp08-files').onchange=()=>{window.__dshmBrowserFixture.changes++;window.__dshmBrowserFixture.files=Promise.all([...document.getElementById('wp08-files').files].map(async f=>({name:f.name,size:f.size,type:f.type,sha256:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer()))].map(b=>b.toString(16).padStart(2,'0')).join('')})))};
      return true;
    })()`);
    if (mode !== 'links') {
      const leaf = '000-dshm-browser-' + randomUUID();
      const host = await mkdtemp(path.join(os.tmpdir(), leaf + '-'));
      const expected = [];
      adb('shell', 'mkdir', '/sdcard/Download/' + leaf);
      for (let i = 0; i < 2; i++) {
        const name = `${leaf}-${i + 1}.pdf`;
        const bytes = pdfFixture(i);
        const local = path.join(host, name);
        await writeFile(local, bytes);
        const remote = '/sdcard/Download/' + leaf + '/' + name;
        adb('push', local, remote);
        adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file://' + remote);
        expected.push({ name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
      }
      stage = 'system picker open and cancel';
      await click('wp08-files');
      await eventually(() => picker(foreground()), 'system picker open');
      for (let back = 0; back < 6 && !inFixture(foreground()); back++) {
        adb('shell', 'input', 'keyevent', 'BACK');
        await delay(200);
      }
      await eventually(() => inFixture(foreground()), 'system picker cancel');
      assert.equal(await evaluate("document.getElementById('wp08-files').files.length"), 0, 'cancel should leave no files');
      count++;
      console.log('picker cancel: returned to fixture with empty input');
      stage = 'system picker reopen and multi-select';
      await click('wp08-files');
      await eventually(() => picker(foreground()), 'system picker reopen after cancel');
      await pickerFiles(expected.map(file => file.name), leaf);
      await eventually(() => inFixture(foreground()), 'selected files return to fixture');
      await eventually(() => evaluate('window.__dshmBrowserFixture.changes===1'), 'file input change');
      stage = 'selected file WebView byte hashes';
      const actual = await evaluate('window.__dshmBrowserFixture.files', true);
      assert.equal(actual.length, 2, 'system picker must return both files');
      for (const file of expected) {
        const received = actual.find(item => item.name === file.name);
        assert(received && received.size === file.size && received.sha256 === file.sha256, 'WebView file bytes must match host fixture');
        assert.equal(received.type, 'application/pdf', 'document MIME should reach WebView');
      }
      count++;
      console.log('picker reopen + two-file selection: names, sizes and SHA-256 match host; transient content grants usable');
      stage = 'selected File uploads through authenticated Session service';
      const uploaded = await evaluate(`(async()=>{
        async function rpc(method,args){
          const rpcId=crypto.randomUUID();
          const response=await fetch('/api/'+method,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId,method,payload:{args}}),signal:AbortSignal.timeout(12000)});
          if(!response.ok)throw new Error('fixture RPC status');
          const envelope=await response.json();
          if(envelope.type!=='server-response'||envelope.rpcId!==rpcId||envelope.result?.ok!==true)throw new Error('fixture RPC response');
          return envelope.result.value;
        }
        const prepared=await rpc('workspace/initializeDefault',{});
        if(typeof prepared?.workspace?.workspaceId!=='string')throw new Error('fixture default workspace');
        const session=await rpc('session/create',{request:{workspaceId:prepared.workspace.workspaceId}});
        if(typeof session?.sessionId!=='string')throw new Error('fixture session');
        const receipts=[];
        for(const file of document.getElementById('wp08-files').files){
          const query=new URLSearchParams({sessionId:session.sessionId,name:file.name});
          const response=await fetch('/api/session/uploadFileBinary?'+query,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/octet-stream'},body:file,signal:AbortSignal.timeout(12000)});
          if(!response.ok)throw new Error('fixture upload status');
          const result=await response.json();
          if(result.ok!==true)throw new Error('fixture upload rejected');
          receipts.push(result.value);
        }
        return receipts;
      })()`, true);
      assert.equal(uploaded.length, expected.length, 'each real selected File needs an upload receipt');
      const receipts = new Set();
      for (const file of expected) {
        const receipt = uploaded.find(item => item.file?.name === file.name);
        assert(receipt && typeof receipt.receiptId === 'string' && receipt.receiptId.length > 0, 'upload must return staged receipt');
        assert.equal(receipt.file.bytes, file.size, 'stored upload byte count must match selected File');
        assert.equal(receipt.file.attachmentId, 'sha256:' + file.sha256, 'stored attachment hash must match host and selected File');
        receipts.add(receipt.receiptId);
      }
      assert.equal(receipts.size, expected.length, 'receipts must identify distinct staged uploads');
      count++;
      console.log('selected File upload: default workspace + test Session + two staged receipts with exact names, byte counts and SHA-256 attachment IDs; no model call');
      console.log('audit fixtures retained in /sdcard/Download/' + leaf + '/: ' + leaf + '-{1,2}.pdf');
    }
    if (mode !== 'picker') {
      stage = 'browser category resolution';
      const browserPackages = new Set([...adb('shell', 'cmd', 'package', 'query-activities', '--brief',
        '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.APP_BROWSER')
        .matchAll(/\b([a-zA-Z][\w.]*)\/[\w.$]+/g)].map(match => match[1]));
      assert(browserPackages.size > 0, 'fixture emulator needs an installed CATEGORY_APP_BROWSER activity');
      for (const [label, url, targetName, allowed] of [
        ['Usage', 'https://platform.deepseek.com/usage', '_self', true],
        ['recharge', 'https://platform.deepseek.com/top_up', '_self', true],
        ['Contact popup', 'https://www.deepseek.com/contact', '_blank', true],
        ['official authorization', 'https://platform.deepseek.com/dsh/authorize?state=dshm-browser-fixture', '_blank', true],
        ['http rejected', 'http://example.com/', '_self', false],
        ['intent rejected', 'intent://example.com/', '_self', false],
        ['authorization fragment rejected', 'https://platform.deepseek.com/dsh/authorize#fixture', '_blank', false],
      ]) {
        stage = 'external link: ' + label;
        assert(inFixture(foreground()), 'fixture must be foreground before handoff');
        await evaluate(`(()=>{const a=document.getElementById('wp10-link');a.href=${JSON.stringify(url)};a.target=${JSON.stringify(targetName)};a.textContent=${JSON.stringify(label)};return true})()`);
        await click('wp10-link');
        if (allowed) {
          const component = await eventually(() => { const value = foreground(); return value && !inFixture(value) && value; }, label + ' handoff');
          assert(browserPackages.has(component.split('/')[0]) && !/ResolverActivity|ChooserActivity/.test(component),
            'handoff requires an actual CATEGORY_APP_BROWSER package, not only an unresolved chooser');
          console.log(label + ': handed to ' + component.split('/')[0]);
          adb('shell', 'input', 'keyevent', 'BACK');
          await eventually(() => inFixture(foreground()), label + ' return to fixture');
        } else {
          await delay(800);
          assert(inFixture(foreground()), label + ' must stay in fixture');
          console.log(label + ': stayed in fixture');
        }
        assert.equal(await evaluate('location.origin'), origin, 'app WebView origin must remain trusted after handoff');
        count++;
      }
      stage = 'external navigation without gesture';
      await evaluate("location.assign('https://www.deepseek.com/contact');true");
      await delay(800);
      assert(inFixture(foreground()), 'programmatic external navigation must not start browser');
      assert.equal(await evaluate('location.origin'), origin, 'programmatic navigation must not replace app');
      count++;
      console.log('external navigation without gesture: rejected');
    }
    console.log('device browser fixture checks: ' + count + ' passed');
  } finally {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('CDP fixture closed')); }
    pending.clear();
    socket.close();
  }
}

main().catch(() => {
  // Exceptions from CDP/adb/assertion can carry URLs, page payloads or command data.
  // Report only a bounded known stage by message after excluding URL/secret-bearing data.
  console.error('browser fixture failed at ' + stage + '; inspect current emulator state. Re-run --mode picker or --mode links after restoring the fixture foreground. No raw CDP/adb output was logged.');
  process.exitCode = 1;
});
