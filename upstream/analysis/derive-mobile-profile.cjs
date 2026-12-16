
const fs = require('fs');
const path = require('path');
const repo = path.resolve(__dirname, '../..');
const YAML = require(path.join(repo, '.tools/node_modules/yaml'));
const root = path.join(repo, 'upstream/dsh');
const jsTag = { tag: 'tag:yaml.org,2002:js', resolve: (v) => String(v) };
const load = (p) => YAML.parse(fs.readFileSync(p, 'utf8'), { customTags: [jsTag] });

function flatten(doc) {
  const rows = new Map();
  for (const item of doc) {
    if (item && item.insert) for (const r of item.insert) rows.set(r.id, { ...(rows.get(r.id) || {}), ...r });
    else if (item && item.id) rows.set(item.id, { ...(rows.get(item.id) || {}), ...item });
  }
  return rows;
}
const base = flatten(load(path.join(root, 'packages/bundle/base/cordis.patch.yml')));
const web = flatten(load(path.join(root, 'packages/bundle/web-app/cordis.patch.yml')));
const eff = new Map([...base, ...[...web].map(([k, v]) => [k, { ...(base.get(k) || {}), ...v }])]);

const SWAP = {
  'subprocess': ['dsh-subprocess-mobile', 'POSIX fork/exec does not exist on Android/iOS; the mobile provider spawns through the platform (Android Runtime.exec; iOS has no subprocess at all)'],
  'sandbox': ['dsh-sandbox-mobile', 'no OS primitive matches seatbelt/ACL/bwrap; the mobile provider confines by construction (app sandbox + SAF roots)'],
  'fs-sandbox': ['dsh-fs-mobile', 'Android scoped storage / iOS document picker replace POSIX path access'],
  'session-query-sqlite': ['dsh-session-query-mobile', 'node:sqlite does not exist; the mobile provider binds platform SQLite'],
  'webserver': ['dsh-host-mobilebridge', 'no loopback HTTP server when WebView and harness share a process; same route/upgrade contract over a native message channel'],
  'attachment-local': ['dsh-attachment-mobile', 'sharp is a native N-API addon; platform image codecs replace it'],
  'directory-picker-auto': ['dsh-host-directory-picker-mobile', 'no window server; the platform picker is the only directory source'],
};
const DROP = new Set([
  'tool-bash', 'tool-pwsh', 'bash-sandbox', 'pwsh-sandbox', 'shell-env',
  'tool-terminal', 'terminal-controller', 'ui-sidebar-terminal',
  'ui-sidebar-browser', 'open-in-app', 'ui-open-in-app',
  'office-kit', 'skill-office', 'workspace-dependencies',
  'desktop-product-telemetry', 'product-analytics',
  'plugin-manager', 'tool-plugin-manager', 'hmr', 'config-editor',
  'upstream-skills', 'cli-account', 'ssh',
  'cordis-inspect-providers', 'plugin-inventory',
  'directory-picker-native', 'ui-directory-picker-native',
]);
const rows = [...eff.entries()];
const decisions = [];
const out = [];
out.push('# dsh-mobile-app bundle patch (DESIGN SKETCH, not shipped code)');
out.push('# Derived from dsh-base + dsh-web-app by analysis/derive-mobile-profile.cjs.');
out.push('# Every id below exists in those two patches; nothing here is invented.');
out.push('');
const inserts = [];
for (const [id, row] of rows) {
  if (SWAP[id]) {
    const pair = SWAP[id];
    inserts.push({ id: id, name: '@deepseek-ai/' + pair[0] });
    decisions.push([id, row.name, 'SWAP -> ' + pair[0], pair[1]]);
  } else if (DROP.has(id)) {
    decisions.push([id, row.name, 'DROP', '']);
  } else {
    decisions.push([id, row.name, 'KEEP', '']);
  }
}
out.push('# 1. Providers that must be reimplemented natively for mobile.');
out.push('- insert:');
for (const i of inserts) {
  out.push('    - id: ' + i.id);
  out.push('      name: ' + JSON.stringify(i.name));
}
out.push('');
out.push('# 2. Rows that a mobile build does not mount.');
for (const id of [...DROP].filter((d) => eff.has(d))) {
  out.push('');
  out.push('- id: ' + id);
  out.push('  disabled: true');
}
fs.writeFileSync(path.join(repo, 'upstream/analysis/generated/mobile-profile.cordis.patch.yml'), out.join('\n') + '\n');

const kept = decisions.filter((d) => d[2] === 'KEEP').length;
const swapped = decisions.filter((d) => d[2].indexOf('SWAP') === 0).length;
const dropped = decisions.filter((d) => d[2] === 'DROP').length;
const md = [];
md.push('# Mobile profile: row-by-row decisions');
md.push('');
md.push('Effective row set of dsh-base + dsh-web-app: **' + decisions.length + ' rows** (' + kept + ' keep, ' + swapped + ' swap, ' + dropped + ' drop).');
md.push('');
md.push('| row id | plugin | decision | rationale |');
md.push('| --- | --- | --- | --- |');
for (const d of decisions) md.push('| ' + d[0] + ' | ' + (d[1] || '(missing)') + ' | ' + d[2] + ' | ' + d[3] + ' |');
fs.writeFileSync(path.join(repo, 'docs/feasibility/mobile-profile-decisions.md'), md.join('\n') + '\n');
console.log('rows', decisions.length, 'keep', kept, 'swap', swapped, 'drop', dropped);
const missing = decisions.filter((d) => !d[1]).map((d) => d[0]);
console.log('rows with no name:', missing.length, missing.slice(0, 10).join(','));
