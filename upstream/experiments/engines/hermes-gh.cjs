const { getText } = require('./dl.cjs');
(async () => {
  for (const url of [
    'https://api.github.com/repos/facebook/hermes/releases/latest',
    'https://api.github.com/repos/facebook/hermes/releases?per_page=5',
  ]) {
    const r = await getText(url);
    console.log('GET', url, '->', r.status);
    if (r.status !== 200) { console.log(r.text.slice(0,300)); continue; }
    const j = JSON.parse(r.text);
    const list = Array.isArray(j) ? j : [j];
    for (const rel of list) {
      console.log('  tag=' + rel.tag_name, 'name=' + rel.name, 'published=' + rel.published_at, 'prerelease=' + rel.prerelease);
      for (const a of rel.assets || []) console.log('    ', a.name, a.size, a.browser_download_url);
    }
  }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
