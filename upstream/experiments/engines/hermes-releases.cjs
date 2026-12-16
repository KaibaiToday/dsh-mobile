
(async () => {
  const r = await fetch('https://api.github.com/repos/facebook/hermes/releases?per_page=8', { headers: { 'user-agent': 'dsh-probe' } });
  const j = await r.json();
  if (!Array.isArray(j)) { console.log(JSON.stringify(j).slice(0, 300)); return; }
  for (const rel of j) {
    console.log('## ' + rel.tag_name + '  ' + rel.published_at);
    for (const a of rel.assets) console.log('   ' + a.name + '  ' + (a.size / 1e6).toFixed(1) + 'MB');
  }
})();
