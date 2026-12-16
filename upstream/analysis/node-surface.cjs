#!/usr/bin/env node
/**
 * node-surface.cjs - quantified Node-API surface of the DSH clone.
 *
 * Walks packages/<group>/<pkg>/src and apps/<app>/src, parses every import /
 * dynamic import / require specifier, and reports per-workspace-package:
 *   - node: builtin imports (runtime only; "import type" is excluded)
 *   - native / N-API module imports (node-pty, koffi, sharp, ... plus *.node)
 *   - process.env / process.platform / child_process usage
 *   - every OS-platform branch line (process.platform or 'win32'|'darwin'|'linux')
 *
 * Usage: node analysis/node-surface.cjs [repoRoot] [--json]
 * Output: markdown on stdout (the caller redirects it to analysis/node-surface.md).
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');

const REPO = path.resolve(
  process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(__dirname, '..', 'dsh'),
);
const AS_JSON = process.argv.includes('--json');
const OUT = (process.argv.find((a) => a.startsWith('--out=')) || '').slice('--out='.length);

/** Emit to stdout and, when --out= is given, to that file (UTF-8, no BOM). */
function emit(text) {
  if (OUT) fs.writeFileSync(OUT, text, 'utf8');
  else process.stdout.write(text);
}

const SRC_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

// Native / N-API / node-gyp packages observed in this clone's manifests and sources.
const NATIVE_PACKAGES = new Set([
  'node-pty',
  'koffi',
  'sharp',
  'better-sqlite3',
  'sherpa-onnx-node',
  'node-addon-require-builtin',
  '@deepseek-ai/node-addon-system',
  '@deepseek-ai/libreoffice-kit',
  'node-gyp-build',
  'bindings',
]);
const NATIVE_PATTERN = /(^|\/)(node-pty|koffi|sharp|better-sqlite3|sherpa-onnx|node-addon|napi-rs|node-gyp|bindings)(\/|$)/i;

const ANY_BUILTIN = new Set(builtinModules);

function normalizeSpec(spec) {
  return spec.startsWith('node:') ? spec.slice(5) : spec;
}
function isBuiltin(spec) {
  if (spec.startsWith('node:')) return true;
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) return false;
  return ANY_BUILTIN.has(spec.split('/')[0]);
}
function builtinName(spec) {
  // Subpaths (fs/promises) stay distinct in the breakdown; a trailing slash is a template artifact.
  return normalizeSpec(spec).replace(/\/+$/, '');
}
function isNative(spec) {
  if (spec.endsWith('.node')) return true;
  const n = normalizeSpec(spec);
  if (NATIVE_PACKAGES.has(n)) return true;
  return NATIVE_PATTERN.test(n);
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'lib' || e.name === 'dist') continue;
      walk(p, out);
    } else if (e.isFile() && SRC_EXT.has(path.extname(e.name))) {
      if (e.name.endsWith('.d.ts')) continue;
      out.push(p);
    }
  }
  return out;
}

/** Discover workspace packages that own a src/ tree. */
function discoverPackages() {
  const found = [];
  const pushPkg = (dir, group) => {
    const pkgJson = path.join(dir, 'package.json');
    const src = path.join(dir, 'src');
    if (!fs.existsSync(pkgJson) || !fs.existsSync(src)) return;
    let name = path.basename(dir);
    try {
      name = JSON.parse(fs.readFileSync(pkgJson, 'utf8')).name || name;
    } catch {
      /* an unparseable manifest falls back to the directory name */
    }
    found.push({ root: dir, group, name, rel: path.relative(REPO, dir).replace(/\\/g, '/') });
  };
  const groupsDir = path.join(REPO, 'packages');
  for (const g of fs.readdirSync(groupsDir, { withFileTypes: true })) {
    if (!g.isDirectory()) continue;
    const gp = path.join(groupsDir, g.name);
    if (fs.existsSync(path.join(gp, 'package.json')) && fs.existsSync(path.join(gp, 'src'))) pushPkg(gp, '(root)');
    for (const p of fs.readdirSync(gp, { withFileTypes: true })) {
      if (!p.isDirectory()) continue;
      pushPkg(path.join(gp, p.name), g.name);
    }
  }
  for (const a of fs.readdirSync(path.join(REPO, 'apps'), { withFileTypes: true })) {
    if (!a.isDirectory()) continue;
    pushPkg(path.join(REPO, 'apps', a.name), 'apps');
  }
  return found;
}

/** Strip // and block comments so commented-out imports do not count. */
function stripComments(text) {
  const BACKTICK = String.fromCharCode(96);
  let out = '';
  let i = 0;
  let str = null;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (str) {
      out += c;
      if (c === '\\') {
        out += n === undefined ? '' : n;
        i += 2;
        continue;
      }
      if (c === str) str = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === BACKTICK) {
      str = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const RE_FROM = /\bfrom\s*['"]([^'"]+)['"]/g;
const RE_DYNAMIC = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const RE_REQUIRE = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const RE_SIDE_EFFECT = /^[ \t]*import\s*['"]([^'"]+)['"]/gm;

function isTypeOnly(text, index) {
  // Look back to the enclosing statement start and test for "import type" / "export type".
  const before = text.slice(Math.max(0, index - 400), index);
  const cut = Math.max(before.lastIndexOf(';'), before.lastIndexOf('\n\n'));
  const stmt = cut >= 0 ? before.slice(cut + 1) : before;
  return /\b(import|export)\s+type\b/.test(stmt);
}

function analyzeFile(file, acc) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  const clean = stripComments(text);
  const lines = text.split(/\r?\n/);
  const rel = path.relative(REPO, file).replace(/\\/g, '/');

  const record = (spec, kind, index) => {
    if (isBuiltin(spec)) {
      if (kind === 'from' && isTypeOnly(clean, index)) {
        acc.typeOnlyBuiltins.add(builtinName(spec));
        return;
      }
      acc.builtinCount += 1;
      const b = builtinName(spec);
      acc.builtins[b] = (acc.builtins[b] || 0) + 1;
      acc.builtinFiles.add(rel);
    } else if (isNative(spec)) {
      acc.native.add(spec);
      (acc.nativeByFile[rel] = acc.nativeByFile[rel] || new Set()).add(spec);
    }
    if (spec.includes('child_process')) {
      acc.childProcess += 1;
      acc.childProcessFiles.add(rel);
    }
  };

  for (const m of clean.matchAll(RE_FROM)) record(m[1], 'from', m.index);
  for (const m of clean.matchAll(RE_DYNAMIC)) record(m[1], 'dynamic', m.index);
  for (const m of clean.matchAll(RE_REQUIRE)) record(m[1], 'require', m.index);
  for (const m of clean.matchAll(RE_SIDE_EFFECT)) record(m[1], 'from', m.index);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/process\.env\b/.test(line)) {
      acc.processEnv += 1;
      acc.processEnvFiles.add(rel);
    }
    if (/process\.platform\b/.test(line)) {
      acc.platform += 1;
      acc.platformFiles.add(rel);
      acc.osBranches.push({ file: rel, line: i + 1, text: line.trim().slice(0, 160), kind: 'process.platform' });
    } else if (/['"](win32|darwin|linux)['"]/.test(line)) {
      acc.osBranches.push({ file: rel, line: i + 1, text: line.trim().slice(0, 160), kind: 'os-literal' });
    }
  }
}

function esc(s) {
  return String(s).replace(/\|/g, '\\\\|').replace(/\n/g, ' ');
}

function renderMarkdown(results, totals) {
  const L = [];
  const Q = String.fromCharCode(96);
  const q = (s) => Q + s + Q;
  const builtinTotals = Object.create(null);
  for (const r of results) for (const [b, n] of Object.entries(r.builtins)) builtinTotals[b] = (builtinTotals[b] || 0) + n;

  L.push('# Node API surface of the DSH clone');
  L.push('');
  L.push('Generated by ' + q('analysis/node-surface.cjs') + ' (do not hand-edit). Repo root: ' + q(path.basename(REPO) + '/') + '.');
  L.push('');
  L.push(
    'Scope: every .ts/.tsx/.mts/.cts/.js/.mjs/.cjs file under ' +
      q('packages/<group>/<pkg>/src') +
      ' and ' +
      q('apps/<app>/src') +
      '; .d.ts files, comments, and ' +
      q('import type') +
      ' / ' +
      q('export type') +
      ' statements are excluded because a mobile JS engine never resolves type-only imports. Import forms counted: ' +
      q('import ... from') +
      ', side-effect ' +
      q('import "x"') +
      ', ' +
      q('export ... from') +
      ', ' +
      q('import("x")') +
      ', ' +
      q('require("x")') +
      '.',
  );
  L.push('');
  L.push('## Totals');
  L.push('');
  L.push('| metric | value |');
  L.push('| --- | --- |');
  L.push('| workspace packages with a ' + q('src/') + ' tree | ' + totals.packages + ' |');
  L.push('| source files analysed | ' + totals.files + ' |');
  L.push('| runtime ' + q('node:') + ' builtin import statements | ' + totals.builtinImports + ' |');
  L.push('| packages importing at least one builtin | ' + totals.packagesWithBuiltins + ' |');
  L.push('| packages with zero builtin imports (pure JS) | ' + totals.packagesPureJs + ' |');
  L.push('| packages importing a native/N-API module | ' + totals.packagesNative + ' |');
  L.push('| packages touching ' + q('process.env') + ' | ' + totals.packagesProcessEnv + ' |');
  L.push('| packages touching ' + q('process.platform') + ' | ' + totals.packagesPlatform + ' |');
  L.push('| packages importing ' + q('child_process') + ' | ' + totals.packagesChildProcess + ' |');
  L.push('| OS-branch lines inventoried | ' + totals.osBranchLines + ' |');
  L.push('');
  L.push('## Builtin usage across the workspace');
  L.push('');
  L.push('| builtin | import statements |');
  L.push('| --- | --- |');
  for (const [b, n] of Object.entries(builtinTotals).sort((x, y) => y[1] - x[1])) L.push('| ' + q(b) + ' | ' + n + ' |');
  L.push('');
  L.push('## Top 30 packages by builtin import count');
  L.push('');
  L.push('Count is import statements, not distinct builtins; the breakdown lists each builtin with its own count when above one.');
  L.push('');
  L.push('| # | package | dir | files | builtins | breakdown |');
  L.push('| --- | --- | --- | --- | --- | --- |');
  const top = [...results].filter((r) => r.builtinImports > 0).sort((a, b) => b.builtinImports - a.builtinImports).slice(0, 30);
  top.forEach((r, i) => {
    const breakdown = Object.entries(r.builtins)
      .sort((a, b) => b[1] - a[1])
      .map(([b, n]) => q(b) + (n > 1 ? ' x' + n : ''))
      .join(', ');
    L.push('| ' + (i + 1) + ' | ' + q(esc(r.name)) + ' | ' + q(r.dir) + ' | ' + r.fileCount + ' | ' + r.builtinImports + ' | ' + esc(breakdown) + ' |');
  });
  L.push('');
  L.push('## Packages importing a native / N-API module');
  L.push('');
  const nativePkgs = results.filter((r) => r.native.length > 0);
  L.push('| package | dir | native modules | importing files |');
  L.push('| --- | --- | --- | --- |');
  for (const r of nativePkgs) {
    const files = Object.entries(r.nativeByFile)
      .map(([f, mods]) => q(f) + ' (' + mods.map((m) => q(m)).join(', ') + ')')
      .join('<br>');
    L.push('| ' + q(esc(r.name)) + ' | ' + q(r.dir) + ' | ' + r.native.map((m) => q(m)).join(', ') + ' | ' + esc(files) + ' |');
  }
  if (nativePkgs.length === 0) L.push('| - | - | - | - |');
  L.push('');
  L.push('## Pure-JS packages (no ' + q('node:') + ' import at all) - the portable core');
  L.push('');
  const pure = results.filter((r) => r.builtinImports === 0).sort((a, b) => a.dir.localeCompare(b.dir));
  L.push('Count: **' + pure.length + '** of ' + results.length + ' packages (' + Math.round((pure.length / results.length) * 100) + '%).');
  L.push('');
  L.push('| package | dir | files |');
  L.push('| --- | --- | --- |');
  for (const r of pure) L.push('| ' + q(esc(r.name)) + ' | ' + q(r.dir) + ' | ' + r.fileCount + ' |');
  L.push('');
  L.push('### Pure JS and also free of native / process / child_process');
  L.push('');
  const pureClean = pure.filter((r) => r.native.length === 0 && r.processEnv === 0 && r.platform === 0 && r.childProcess === 0);
  L.push('Count: **' + pureClean.length + '**. These need nothing from the host beyond ECMAScript plus the framework-supplied globals.');
  L.push('');
  L.push(pureClean.map((r) => q(r.dir)).join(', ') || '-');
  L.push('');
  L.push('## Packages touching ' + q('process.env') + ', ' + q('process.platform') + ', ' + q('child_process'));
  L.push('');
  L.push('| package | dir | process.env lines | process.platform lines | child_process imports |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const r of results
    .filter((x) => x.processEnv || x.platform || x.childProcess)
    .sort((a, b) => b.processEnv + b.platform + b.childProcess - (a.processEnv + a.platform + a.childProcess))) {
    L.push('| ' + q(esc(r.name)) + ' | ' + q(r.dir) + ' | ' + r.processEnv + ' | ' + r.platform + ' | ' + r.childProcess + ' |');
  }
  L.push('');
  L.push('## OS-specific branch inventory (process.platform / win32 / darwin / linux, file:line)');
  L.push('');
  L.push('Every line below either reads ' + q('process.platform') + ' or compares a string literal against ' + q('win32') + ', ' + q('darwin') + ', or ' + q('linux') + '. A portable engine must reproduce those values or the branches must be replaced.');
  L.push('');
  const withBranches = results.filter((r) => r.osBranches.length > 0).sort((a, b) => b.osBranches.length - a.osBranches.length);
  L.push('Packages with at least one branch: **' + withBranches.length + '**; branch lines: **' + totals.osBranchLines + '**.');
  L.push('');
  L.push('| package | file:line | kind | code |');
  L.push('| --- | --- | --- | --- |');
  for (const r of withBranches) {
    for (const b of r.osBranches) {
      L.push('| ' + q(esc(r.name)) + ' | ' + q(b.file + ':' + b.line) + ' | ' + b.kind + ' | ' + q(esc(b.text)) + ' |');
    }
  }
  L.push('');
  L.push('## Method note');
  L.push('');
  L.push(
    'Builtins are resolved against ' +
      q('node:module') +
      '.builtinModules, so ' +
      q('node:fs') +
      ', ' +
      q('fs') +
      ', and ' +
      q('fs/promises') +
      ' all count while ' +
      q('#internal') +
      ' and relative paths do not. Native detection combines an explicit package list (node-pty, koffi, sharp, better-sqlite3, sherpa-onnx-node, node-addon-require-builtin, @deepseek-ai/node-addon-system, @deepseek-ai/libreoffice-kit, node-gyp-build, bindings) with a pattern match on ' +
      q('node-addon') +
      ' / ' +
      q('napi-rs') +
      ' / ' +
      q('node-gyp') +
      ' path segments and any specifier ending in ' +
      q('.node') +
      '.',
  );
  L.push('');
  return L.join('\n');
}

function main() {
  const packages = discoverPackages();
  const results = [];

  for (const pkg of packages) {
    const files = walk(path.join(pkg.root, 'src'), []);
    const acc = {
      builtinCount: 0,
      builtins: Object.create(null),
      builtinFiles: new Set(),
      typeOnlyBuiltins: new Set(),
      native: new Set(),
      nativeByFile: Object.create(null),
      processEnv: 0,
      processEnvFiles: new Set(),
      platform: 0,
      platformFiles: new Set(),
      childProcess: 0,
      childProcessFiles: new Set(),
      osBranches: [],
    };
    for (const f of files) analyzeFile(f, acc);
    results.push({
      name: pkg.name,
      group: pkg.group,
      dir: pkg.rel,
      fileCount: files.length,
      builtinImports: acc.builtinCount,
      builtins: acc.builtins,
      builtinFiles: [...acc.builtinFiles].sort(),
      typeOnlyBuiltins: [...acc.typeOnlyBuiltins].sort(),
      native: [...acc.native].sort(),
      nativeByFile: Object.fromEntries(Object.entries(acc.nativeByFile).map(([k, v]) => [k, [...v].sort()])),
      processEnv: acc.processEnv,
      processEnvFiles: [...acc.processEnvFiles].sort(),
      platform: acc.platform,
      platformFiles: [...acc.platformFiles].sort(),
      childProcess: acc.childProcess,
      childProcessFiles: [...acc.childProcessFiles].sort(),
      osBranches: acc.osBranches,
    });
  }

  const totals = {
    packages: results.length,
    files: results.reduce((n, r) => n + r.fileCount, 0),
    builtinImports: results.reduce((n, r) => n + r.builtinImports, 0),
    packagesWithBuiltins: results.filter((r) => r.builtinImports > 0).length,
    packagesPureJs: results.filter((r) => r.builtinImports === 0).length,
    packagesNative: results.filter((r) => r.native.length > 0).length,
    osBranchLines: results.reduce((n, r) => n + r.osBranches.length, 0),
    packagesProcessEnv: results.filter((r) => r.processEnv > 0).length,
    packagesPlatform: results.filter((r) => r.platform > 0).length,
    packagesChildProcess: results.filter((r) => r.childProcess > 0).length,
  };

  if (AS_JSON) {
    emit(JSON.stringify({ repo: path.basename(REPO), totals, results }, null, 1));
    return;
  }
  emit(renderMarkdown(results, totals));
}

main();
