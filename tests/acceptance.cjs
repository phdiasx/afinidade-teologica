// Critérios de aceite, executados num Chromium real.
// Uso: node tests/acceptance.cjs   (requer playwright; AXE_PATH opcional para auditoria WCAG)
'use strict';
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || path.resolve(ROOT, '..', 'capturas');
const AXE = process.env.AXE_PATH;
fs.mkdirSync(SHOTS, { recursive: true });

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

const report = [];
let failures = 0;
function check(name, ok, detail) {
  report.push({ name, ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? 'PASSOU' : 'FALHOU'}  ${name}${detail ? '  ·  ' + detail : ''}`);
}

let BASE;
async function open(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, acceptDownloads: true, ...opts });
  const page = await ctx.newPage();
  const errors = [], warnings = [], external = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); if (m.type() === 'warning') warnings.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u); });
  await page.goto(BASE + '/index.html');
  await page.waitForFunction(() => !!window.Afinidade);
  return { ctx, page, errors, warnings, external };
}

async function overflow(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    return { scrollWidth: Math.max(de.scrollWidth, document.body.scrollWidth), width: window.innerWidth };
  });
}

// Respondente sintético: cada item recebe a opção da escala mais próxima do alvo.
function syntheticRounded(cfg, vec) {
  const ans = {};
  cfg.questions.forEach((q) => {
    const d = cfg.dimensions.findIndex((x) => x.id === q.dim);
    const target = q.direction === 1 ? vec[d] : 100 - vec[d];
    ans[q.id] = Math.min(100, Math.max(0, Math.round(target / 25) * 25));
  });
  return ans;
}
// Respondente sintético "preciso": distribui as respostas para que a média do eixo
// fique o mais perto possível do vetor (resolução de 6,25 pontos).
function syntheticPrecise(cfg, vec) {
  const ans = {};
  cfg.dimensions.forEach((dim, d) => {
    const qs = cfg.questions.filter((q) => q.dim === dim.id);
    const K = Math.round(vec[d] / 6.25);
    const base = Math.floor(K / 4); let rem = K - base * 4;
    qs.forEach((q) => {
      let k = base + (rem > 0 ? 1 : 0); if (rem > 0) rem--;
      const item = k * 25;
      ans[q.id] = q.direction === 1 ? item : 100 - item;
    });
  });
  return ans;
}

async function playThroughUI(page, answers, mode) {
  const widths = [];
  await page.click('#btn-start');
  for (let i = 0; i < 20; i++) {
    await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.screen === 'quiz' && !s.busy; });
    const qid = await page.getAttribute('#q-text', 'data-qid');
    widths.push(await overflow(page));
    const v = answers[qid];
    const useKeyboard = mode === 'keyboard' || (mode === 'mixed' && i % 2 === 0);
    if (useKeyboard) await page.keyboard.press(v === null ? '0' : String(v / 25 + 1));
    else await page.click(v === null ? '#q-unsure .opt' : `#q-options .opt[data-value="${v}"]`);
    await page.waitForFunction((prev) => {
      const s = window.Afinidade._state();
      return s.screen !== 'quiz' || (document.getElementById('q-text').dataset.qid !== prev && !s.busy);
    }, qid);
  }
  await page.waitForFunction(() => ['tie', 'result'].includes(window.Afinidade._state().screen));
  return widths;
}

async function openAllDetails(page) {
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  // ---------------------------------------------------------------- 1. Núcleo de cálculo
  const { ctx: c0, page: p0, errors: e0 } = await open(browser);
  const cfg = await p0.evaluate(() => JSON.parse(JSON.stringify(window.Afinidade.config)));
  check('Configuração separada: 20 perguntas, 4 por eixo, 2 diretas e 2 invertidas',
    cfg.questions.length === 20 && cfg.dimensions.every((d) => {
      const qs = cfg.questions.filter((q) => q.dim === d.id);
      return qs.length === 4 && qs.filter((q) => q.direction === 1).length === 2;
    }));
  check(`Teólogos com vetor próprio: ${cfg.theologians.length} (mínimo 16)`, cfg.theologians.length >= 16 &&
    ['aquino', 'ratzinger', 'palamas', 'lutero', 'calvino', 'spurgeon', 'wesley', 'arminio', 'fee', 'schleiermacher', 'tillich', 'barth']
      .every((id) => cfg.theologians.some((t) => t.id === id)));
  const dupVec = cfg.theologians.filter((t) => cfg.traditions.some((tr) => tr.vector.join() === t.vector.join())).map((t) => t.id);
  check('Nenhum teólogo herda o vetor exato de uma tradição', dupVec.length === 0, dupVec.join(', '));
  check(`Desempates: ${cfg.tiebreakers.length} pares (esperado 28, todos distintos)`,
    cfg.tiebreakers.length === 28 && new Set(cfg.tiebreakers.map((t) => t.pair.slice().sort().join())).size === 28);

  // Separação entre os vetores de referência
  const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
  let minPair = null;
  for (let i = 0; i < cfg.traditions.length; i++) for (let j = i + 1; j < cfg.traditions.length; j++) {
    const d = dist(cfg.traditions[i].vector, cfg.traditions[j].vector);
    if (!minPair || d < minPair.d) minPair = { d, a: cfg.traditions[i].name, b: cfg.traditions[j].name };
  }
  console.log(`        par de tradições mais próximo: ${minPair.a} x ${minPair.b}, distância ${minPair.d.toFixed(1)} (afinidade mútua ${(100 - minPair.d / 2.236).toFixed(1)}%)`);

  const synth = [];
  for (const t of cfg.traditions) {
    for (const [kind, fn] of [['arredondado', syntheticRounded], ['preciso', syntheticPrecise]]) {
      const ans = fn(cfg, t.vector);
      const r = await p0.evaluate((a) => window.Afinidade.Score.evaluate(a), ans);
      const top = r.ranking[0], second = r.ranking[1];
      synth.push({ trad: t.name, kind, top: top.id, aff: top.aff, second: second.id, gap: r.gap, tie: !!r.tie, theo: r.theologians[0].id });
      check(`Sintético ${kind} ${t.name} → 1º lugar ${cfg.traditions.find((x) => x.id === top.id).name}`,
        top.id === t.id, `${(top.aff * 100).toFixed(1)}%, vantagem ${r.gap.toFixed(1)} p.p. sobre ${cfg.traditions.find((x) => x.id === second.id).name}${r.tie ? ' (empate)' : ''}; teólogo: ${r.theologians[0].id}`);
    }
  }

  // Perfis indefinidos
  const ids = cfg.questions.map((q) => q.id);
  const fill = (v) => Object.fromEntries(ids.map((id) => [id, v]));
  const mixed = Object.fromEntries(ids.map((id, i) => [id, i % 2 ? null : 50]));
  const oneOpinion = { ...fill(50), A1: 100, G1: 0 };
  for (const [name, ans] of [['tudo neutro', fill(50)], ['tudo “não sei”', fill(null)], ['metade neutro, metade “não sei”', mixed],
    ['neutro com 2 opiniões isoladas', oneOpinion], ['concordo totalmente com tudo (aquiescência)', fill(100)]]) {
    const r = await p0.evaluate((a) => window.Afinidade.Score.evaluate(a), ans);
    check(`Perfil indefinido: ${name}`, r.status.defined === false && !r.ranking, `motivo=${r.status.reason}, sinal=${r.status.signal.toFixed(1)}`);
  }

  // Robustez com ruído (informativo): 35% das respostas deslocadas um passo
  const robustness = await p0.evaluate((payload) => {
    const { cfg, N } = payload;
    let seed = 42; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const out = {};
    cfg.traditions.forEach((t) => {
      let top1 = 0, top2 = 0, ties = 0;
      for (let n = 0; n < N; n++) {
        const ans = {};
        cfg.questions.forEach((q) => {
          const d = cfg.dimensions.findIndex((x) => x.id === q.dim);
          const target = q.direction === 1 ? t.vector[d] : 100 - t.vector[d];
          let v = Math.round(target / 25) * 25;
          if (rnd() < 0.35) v += rnd() < 0.5 ? -25 : 25;
          ans[q.id] = Math.min(100, Math.max(0, v));
        });
        const r = window.Afinidade.Score.evaluate(ans);
        if (!r.ranking) continue;
        if (r.ranking[0].id === t.id) top1++;
        if (r.ranking[0].id === t.id || r.ranking[1].id === t.id) top2++;
        if (r.tie) ties++;
      }
      out[t.name] = { top1: top1 / N, top2: top2 / N, ties: ties / N };
    });
    return out;
  }, { cfg, N: 1000 });
  console.log('        robustez com ruído (35% das respostas deslocadas um passo, 1000 respondentes por tradição):');
  Object.entries(robustness).forEach(([k, v]) => console.log(`          ${k.padEnd(12)} 1º lugar ${(v.top1 * 100).toFixed(0)}%  ·  entre os 2 primeiros ${(v.top2 * 100).toFixed(0)}%  ·  empates ${(v.ties * 100).toFixed(0)}%`));

  // Um respondente que empata, para testar o desempate na interface
  const tieCase = await p0.evaluate((cfg) => {
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (let n = 0; n < 20000; n++) {
      const ans = {};
      cfg.questions.forEach((q) => { ans[q.id] = [0, 25, 50, 75, 100][Math.floor(rnd() * 5)]; });
      const r = window.Afinidade.Score.evaluate(ans);
      if (r.tie && r.gap > 1) return { ans, tie: r.tie, gap: r.gap };
    }
    return null;
  }, cfg);
  await c0.close();
  check('Console sem erros no núcleo', e0.length === 0, e0.join(' | '));

  // ---------------------------------------------------------------- 2. Interface a 375 px, uma tradição por vez
  let maxScroll = 0; const allErrors = []; const allExternal = [];
  for (const t of cfg.traditions) {
    const mode = ['keyboard', 'mouse', 'mixed'][cfg.traditions.indexOf(t) % 3];
    const { ctx, page, errors, external } = await open(browser);
    const introW = await overflow(page);
    const widths = await playThroughUI(page, syntheticRounded(cfg, t.vector), mode);
    let tieSeen = false;
    if (await page.isVisible('#screen-tie')) {
      tieSeen = true;
      widths.push(await overflow(page));
      await page.click(`#tie-options .opt[data-tie="${t.id}"]`);
    }
    await page.waitForSelector('#screen-result:not([hidden])');
    await openAllDetails(page);
    const resW = await overflow(page);
    const title = (await page.textContent('#result-title')).trim();
    const theo = (await page.textContent('.theo__name')).trim();
    const infl = await page.$$eval('#infl li', (els) => els.length);
    widths.push(introW, resW);
    const worst = Math.max(...widths.map((w) => w.scrollWidth - w.width));
    maxScroll = Math.max(maxScroll, worst);
    check(`Interface (${mode}) ${t.name}: resultado “${title}”`, title === t.name,
      `teólogo: ${theo.replace(/\s+/g, ' ')}; ${infl} respostas de maior peso${tieSeen ? '; passou pelo desempate' : ''}; excesso horizontal máx. ${worst}px`);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }
  check('Sem rolagem horizontal em 375 px (abertura, 20 perguntas, desempate e resultado com detalhes abertos)', maxScroll <= 0, `excesso máximo ${maxScroll}px`);

  // ---------------------------------------------------------------- 3. Indefinido pela interface
  for (const [name, key] of [['tudo neutro', '3'], ['tudo “não sei”', '0']]) {
    const { ctx, page, errors, external } = await open(browser);
    const v = key === '3' ? 50 : null;
    await playThroughUI(page, fill(v), 'keyboard');
    await page.waitForSelector('#screen-result:not([hidden])');
    const title = (await page.textContent('#result-title')).trim();
    const hiddenBody = await page.isHidden('#result-body');
    const w = await overflow(page);
    check(`Interface: ${name} → “${title}”`, title === 'Perfil indefinido' && hiddenBody && w.scrollWidth <= w.width);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 4. Desempate pela interface
  if (tieCase) {
    for (const choice of ['b', 'none']) {
      const { ctx, page, errors, external } = await open(browser);
      await playThroughUI(page, tieCase.ans, 'keyboard');
      const onTie = await page.isVisible('#screen-tie');
      const optTexts = await page.$$eval('#tie-options .opt', (els) => els.map((e) => e.dataset.tie));
      const expectedPair = [tieCase.tie.a, tieCase.tie.b].sort().join();
      const w = await overflow(page);
      if (choice === 'b') {
        await page.waitForTimeout(450);
        await page.screenshot({ path: path.join(SHOTS, 'desempate-375.png') });
        await page.click(`#tie-options .opt[data-tie="${tieCase.tie.b}"]`);
      } else await page.keyboard.press('0');
      await page.waitForSelector('#screen-result:not([hidden])');
      const title = (await page.textContent('#result-title')).trim();
      const nameA = cfg.traditions.find((x) => x.id === tieCase.tie.a).name;
      const nameB = cfg.traditions.find((x) => x.id === tieCase.tie.b).name;
      const expected = choice === 'b' ? nameB : `${nameA} e ${nameB}`;
      const tb = cfg.tiebreakers.find((x) => x.pair.slice().sort().join() === expectedPair);
      check(`Desempate ${nameA} x ${nameB} (diferença ${tieCase.gap.toFixed(1)} p.p.), escolha ${choice === 'b' ? 'da 2ª colocada' : '“nenhuma”'} → “${title}”`,
        onTie && optTexts.filter((x) => x !== 'none').sort().join() === expectedPair && !!tb && title === expected && w.scrollWidth <= w.width);
      allErrors.push(...errors); allExternal.push(...external);
      await ctx.close();
    }
  } else check('Encontrar um caso de empate para testar', false);

  // ---------------------------------------------------------------- 5. Download da imagem
  {
    const { ctx, page, errors, external } = await open(browser);
    await playThroughUI(page, syntheticRounded(cfg, cfg.traditions.find((t) => t.id === 'wes').vector), 'keyboard');
    await page.waitForSelector('#screen-result:not([hidden])');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-download')]);
    const file = path.join(SHOTS, 'resultado-imagem.png');
    await dl.saveAs(file);
    const buf = fs.readFileSync(file);
    const isPng = buf.slice(1, 4).toString() === 'PNG';
    const w = buf.readUInt32BE(16), hgt = buf.readUInt32BE(20);
    check('Botão baixa o resultado como imagem PNG', isPng && w === 1080 && hgt === 1350, `${dl.suggestedFilename()}, ${w}x${hgt}, ${(buf.length / 1024).toFixed(0)} KiB`);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 6. Tema escuro, movimento reduzido, alternância de tema
  {
    const { ctx, page, errors, external } = await open(browser, { colorScheme: 'dark', reducedMotion: 'reduce' });
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.click('#btn-start');
    const trans = await page.evaluate(() => getComputedStyle(document.querySelector('.statement')).transitionDuration);
    check('Tema escuro segue o sistema', bg === 'rgb(28, 25, 21)', bg);
    check('prefers-reduced-motion desliga transições e animações', trans === '0s', `transition-duration=${trans}`);
    await page.click('#btn-back');
    await page.click('#theme-toggle');
    const bg2 = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('Botão de tema alterna para claro mesmo com o sistema escuro', bg2 === 'rgb(246, 240, 228)', bg2);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }

  check('Sem erro no console em nenhuma execução (inclui violações de CSP)', allErrors.length === 0, allErrors.slice(0, 5).join(' | '));
  check('Nenhuma requisição a servidores externos', allExternal.length === 0, allExternal.slice(0, 5).join(' | '));

  // ---------------------------------------------------------------- 7. Capturas para revisão visual
  {
    const shots = [
      { name: 'claro', opts: { colorScheme: 'light' } },
      { name: 'escuro', opts: { colorScheme: 'dark' } }
    ];
    for (const sdef of shots) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, ...sdef.opts });
      const page = await ctx.newPage();
      await page.goto(BASE + '/index.html');
      await page.waitForFunction(() => !!window.Afinidade);
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(SHOTS, `abertura-375-${sdef.name}.png`) });
      await page.click('#btn-start');
      await page.waitForFunction(() => !window.Afinidade._state().busy);
      await page.keyboard.press('4');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 1 && !s.busy; });
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 0 && !s.busy; });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(SHOTS, `pergunta-375-${sdef.name}.png`) });
      await page.click('#btn-back');
      await playThroughUI(page, syntheticPrecise(cfg, [40, 70, 55, 45, 30]), 'keyboard');
      if (await page.isVisible('#screen-tie')) await page.keyboard.press('1');
      await page.waitForSelector('#screen-result:not([hidden])');
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(SHOTS, `resultado-375-${sdef.name}.png`), fullPage: true });
      await ctx.close();
    }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(BASE + '/index.html');
    await page.waitForFunction(() => !!window.Afinidade);
    await playThroughUI(page, syntheticPrecise(cfg, cfg.traditions.find((t) => t.id === 'cat').vector), 'keyboard');
    await page.waitForSelector('#screen-result:not([hidden])');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(SHOTS, 'resultado-1280-claro.png'), fullPage: true });
    await ctx.close();
  }

  // ---------------------------------------------------------------- 8. Auditoria WCAG com axe-core (opcional)
  if (AXE) {
    const axeSrc = fs.readFileSync(AXE, 'utf8');
    for (const scheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: scheme, bypassCSP: true });
      const page = await ctx.newPage();
      await page.goto(BASE + '/index.html');
      await page.waitForFunction(() => !!window.Afinidade);
      const run = async (label) => {
        await page.waitForTimeout(150);
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
        await page.waitForFunction(() => !window.Afinidade._state().busy && getComputedStyle(document.getElementById('q-text')).opacity === '1');
        await page.evaluate(axeSrc);
        const r = await page.evaluate(async () => {
          const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
          return res.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`);
        });
        check(`WCAG 2.1 AA (axe-core), tema ${scheme === 'light' ? 'claro' : 'escuro'}, ${label}`, r.length === 0, r.join(' | '));
      };
      await run('abertura');
      await page.click('#btn-start');
      await page.waitForFunction(() => !window.Afinidade._state().busy);
      await page.keyboard.press('2');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 1 && !s.busy; });
      await run('pergunta com opção marcada');
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 0 && !s.busy; });
      await page.click('#btn-back');
      await playThroughUI(page, syntheticRounded(cfg, cfg.traditions.find((t) => t.id === 'lut').vector), 'keyboard');
      if (await page.isVisible('#screen-tie')) await page.keyboard.press('1');
      await page.waitForSelector('#screen-result:not([hidden])');
      await openAllDetails(page);
      await run('resultado com detalhes abertos');
      await ctx.close();
    }
  }

  await browser.close();
  server.close();
  fs.writeFileSync(path.join(SHOTS, 'relatorio-testes.json'), JSON.stringify({ report, synth, robustness, minPair }, null, 2));
  console.log(`\n${report.length - failures}/${report.length} verificações passaram.`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
