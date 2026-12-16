const { getText } = require('./dl.cjs');
(async () => {
  const r = await getText('https://api.github.com/repos/quickjs-ng/quickjs/releases/latest');
  const j = JSON.parse(r.text);
  console.log('tag', j.tag_name, 'published', j.published_at);
  for (const a of j.assets) console.log(a.name, a.size, a.browser_download_url);
})();
