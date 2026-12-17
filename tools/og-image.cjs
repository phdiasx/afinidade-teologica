// Gera og-image.png (1200x630) a partir de tools/og.html.  Uso: node tools/og-image.cjs
'use strict';
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
srv.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await p.goto(`http://127.0.0.1:${srv.address().port}/tools/og.html`);
  await p.evaluate(() => document.fonts.ready);
  if (!(await p.evaluate(() => document.fonts.check('66px Geist')))) throw new Error('Geist não carregou');
  const out = path.join(ROOT, 'og-image.png');
  await p.screenshot({ path: out, type: 'png' });
  console.log(`og-image.png: 1200x630, ${(fs.statSync(out).size / 1024).toFixed(0)} KiB`);
  await b.close(); srv.close();
});
