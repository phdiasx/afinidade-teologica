// Gera favicon-48.png e apple-touch-icon.png (180x180) a partir de favicon.svg.  Uso: node tools/favicon.cjs
'use strict';
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
(async () => {
  const svg = fs.readFileSync(path.join(ROOT, 'favicon.svg'), 'utf8');
  const b = await chromium.launch();
  for (const [file, size, pad] of [['favicon-48.png', 48, 0], ['apple-touch-icon.png', 180, 0]]) {
    const p = await b.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const bg = file === 'apple-touch-icon.png' ? '#111' : 'transparent'; // no iOS o ícone ocupa o quadrado todo
    await p.setContent(`<html><body style="margin:0;background:${bg}">${svg.replace('<svg ', `<svg width="${size - 2 * pad}" height="${size - 2 * pad}" style="display:block;margin:${pad}px" `)}</body></html>`);
    await p.screenshot({ path: path.join(ROOT, file), omitBackground: file !== 'apple-touch-icon.png' });
    console.log(`${file}: ${size}x${size}, ${fs.statSync(path.join(ROOT, file)).size} bytes`);
    await p.close();
  }
  await b.close();
})();
