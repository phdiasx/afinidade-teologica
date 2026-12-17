// Critérios de aceite, executados num Chromium real.
// Uso: node tests/acceptance.cjs   (requer playwright; AXE_PATH opcional para auditoria WCAG)
'use strict';
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOTS || path.resolve(ROOT, '..', 'capturas');
const AXE = process.env.AXE_PATH;
const BASELINE_COMMIT = '66e3920'; // versão 1 publicada: o cálculo não pode mudar em relação a ela
fs.mkdirSync(SHOTS, { recursive: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json' };
let baselineHtml = null;
try { baselineHtml = execFileSync('git', ['-C', ROOT, 'show', `${BASELINE_COMMIT}:index.html`], { encoding: 'utf8', maxBuffer: 1 << 26 }); } catch (e) { /* sem git */ }

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/__baseline.html' && baselineHtml) { res.writeHead(200, { 'content-type': TYPES['.html'] }); res.end(baselineHtml); return; }
  if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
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
async function open(browser, opts = {}, url = '/index.html') {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, acceptDownloads: true, ...opts });
  const page = await ctx.newPage();
  const errors = [], external = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u); });
  await page.goto(BASE + url);
  if (url.endsWith('.html') && !url.includes('creditos')) await page.waitForFunction(() => !!window.Afinidade);
  return { ctx, page, errors, external };
}

async function overflow(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    return { scrollWidth: Math.max(de.scrollWidth, document.body.scrollWidth), width: window.innerWidth };
  });
}
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;

// Respondentes sintéticos. Uma resposta é o índice da alternativa na pergunta (ou null = “não sei”).
const dimOf = (cfg, q) => cfg.dimensions.findIndex((x) => x.id === q.dim);
const toAnswers = (cfg, picks) => Object.fromEntries(cfg.questions.map((q) => [q.id, picks[q.id] === null || picks[q.id] === undefined ? null : q.options[picks[q.id]].v]));
// Persona: em cada pergunta, a alternativa que descreve a posição típica da tradição (campo like).
function syntheticPersona(cfg, tid) {
  return Object.fromEntries(cfg.questions.map((q) => [q.id, q.options.findIndex((o) => o.like.includes(tid))]));
}
// Mais próximo: em cada pergunta, a alternativa cuja posição fica mais perto do vetor da tradição.
function syntheticNearest(cfg, vec) {
  return Object.fromEntries(cfg.questions.map((q) => {
    const t = vec[dimOf(cfg, q)]; let best = 0;
    q.options.forEach((o, i) => { if (Math.abs(o.v - t) < Math.abs(q.options[best].v - t)) best = i; });
    return [q.id, best];
  }));
}
// Busca exaustiva por eixo (no máximo 5^4 combinações): a combinação cuja média fica mais perto do alvo.
function bestCombo(cfg, d, target, allow = () => true) {
  const qs = cfg.questions.filter((q) => q.dim === cfg.dimensions[d].id);
  let best = null, bestErr = Infinity;
  (function rec(k, chosen, sum) {
    if (k === qs.length) { const err = Math.abs(sum / qs.length - target); if (err < bestErr - 1e-9) { bestErr = err; best = chosen.slice(); } return; }
    qs[k].options.forEach((o, i) => { if (!allow(o)) return; chosen.push(i); rec(k + 1, chosen, sum + o.v); chosen.pop(); });
  })(0, [], 0);
  return Object.fromEntries(qs.map((q, k) => [q.id, best[k]]));
}
// Preciso: a média de cada eixo fica o mais perto possível do vetor.
function syntheticPrecise(cfg, vec) {
  return Object.assign({}, ...cfg.dimensions.map((_, d) => bestCombo(cfg, d, vec[d])));
}
// Respostas que se anulam: nenhuma alternativa de posição 50, e mesmo assim todo eixo fica no centro.
function flatPicks(cfg) {
  return Object.assign({}, ...cfg.dimensions.map((_, d) => bestCombo(cfg, d, 50, (o) => o.v !== 50)));
}

async function playThroughUI(page, picks, mode) {
  const widths = [];
  await page.click('#btn-start');
  for (let i = 0; i < Object.keys(picks).length; i++) {
    await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.screen === 'quiz' && !s.busy; });
    const qid = await page.getAttribute('#q-text', 'data-qid');
    widths.push(await overflow(page));
    const oi = picks[qid];
    const useKeyboard = mode === 'keyboard' || (mode === 'mixed' && i % 2 === 0);
    if (useKeyboard) {
      const pos = oi === null ? -1 : await page.evaluate(([id, k]) => window.Afinidade._state().optOrder[id].indexOf(k), [qid, oi]);
      await page.keyboard.press(oi === null ? '0' : String(pos + 1));
    } else await page.click(oi === null ? '#q-unsure' : `#q-options .answer[data-idx="${oi}"]`);
    await page.waitForFunction((prev) => {
      const s = window.Afinidade._state();
      return s.screen !== 'quiz' || (document.getElementById('q-text').dataset.qid !== prev && !s.busy);
    }, qid);
  }
  await page.waitForFunction(() => ['tie', 'result'].includes(window.Afinidade._state().screen));
  return widths;
}

async function settle(page) {
  await page.waitForTimeout(120);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await page.evaluate(() => document.fonts.ready);
}

// Auditoria visual dentro da página: contraste de todo texto visível, tamanho e peso do
// texto do corpo, rótulos de gráficos, e ausência de opacity, filtro ou sombra em texto.
async function audit(page) {
  return page.evaluate(() => {
    function parse(c) { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    function lum(c) { return c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0); }
    function ratio(a, b) { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }
    function bgOf(el) {
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c[3] > 0) return c;
      }
      return parse(getComputedStyle(document.body).backgroundColor);
    }
    function visible(el) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden') return false; }
      return r.bottom > -50 && r.right > 0;
    }
    const out = { minContrast: Infinity, worst: null, minFont: Infinity, smallest: null, minWeight: Infinity, effects: [], svgMin: Infinity, svgSmallest: null, canvases: document.querySelectorAll('canvas').length, texts: 0 };
    const all = document.querySelectorAll('body *');
    all.forEach((el) => {
      const cs = getComputedStyle(el);
      if (!visible(el)) return;
      if (Number(cs.opacity) < 1) out.effects.push(`${el.tagName}#${el.id || ''}.${el.className.baseVal ?? el.className} opacity ${cs.opacity}`);
      if (cs.filter !== 'none') out.effects.push(`${el.tagName} filter ${cs.filter}`);
      if (cs.backdropFilter && cs.backdropFilter !== 'none') out.effects.push(`${el.tagName} backdrop-filter`);
      if (cs.textShadow !== 'none') out.effects.push(`${el.tagName} text-shadow`);
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!hasText) return;
      out.texts++;
      const label = (el.id ? '#' + el.id : el.tagName.toLowerCase()) + ' “' + el.textContent.trim().slice(0, 30) + '”';
      if (el.closest('svg')) {
        const svg = el.closest('svg');
        const vb = svg.viewBox && svg.viewBox.baseVal;
        const scale = vb && vb.width ? svg.getBoundingClientRect().width / vb.width : 1;
        const px = parseFloat(cs.fontSize) * scale;
        if (px < out.svgMin) { out.svgMin = px; out.svgSmallest = label; }
        const fill = parse(cs.fill);
        const bg = svg.id === 'quad' ? parse(getComputedStyle(document.documentElement).getPropertyValue('--surface').trim().replace(/^#(..)(..)(..)$/, (m, r, g, b) => `rgb(${parseInt(r, 16)}, ${parseInt(g, 16)}, ${parseInt(b, 16)})`)) : bgOf(svg);
        if (fill && bg) { const r = ratio(fill, bg); if (r < out.minContrast) { out.minContrast = r; out.worst = label + ' ' + r.toFixed(2); } }
        return;
      }
      const fs = parseFloat(cs.fontSize), fw = Number(cs.fontWeight);
      if (fs < out.minFont) { out.minFont = fs; out.smallest = label; }
      if (fw < out.minWeight) out.minWeight = fw;
      const r = ratio(parse(cs.color), bgOf(el));
      if (r < out.minContrast) { out.minContrast = r; out.worst = label + ' ' + r.toFixed(2); }
    });
    return out;
  });
}

function webpSize(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const kind = buf.toString('ascii', 12, 16);
  if (kind === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (kind === 'VP8 ') return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)]; }
  return null;
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  // ---------------------------------------------------------------- 1. Conteúdo e núcleo de cálculo
  const { ctx: c0, page: p0, errors: e0 } = await open(browser);
  const cfg = await p0.evaluate(() => JSON.parse(JSON.stringify(window.Afinidade.config)));
  const TIDS = cfg.traditions.map((t) => t.id);
  check('Configuração separada: 25 perguntas, 5 por eixo, 4 ou 5 alternativas em passos de 25, com alternativas dos dois lados do centro',
    cfg.questions.length === 25 && cfg.dimensions.every((d) => cfg.questions.filter((q) => q.dim === d.id).length === 5 && d.levels.length === 5 && d.low && d.high) &&
    cfg.questions.every((q) => q.direction === 1 && q.options.length >= 4 && q.options.length <= 5 &&
      q.options.every((o) => [0, 25, 50, 75, 100].includes(o.v)) && q.options.some((o) => o.v < 50) && q.options.some((o) => o.v > 50) &&
      new Set(q.options.map((o) => o.text)).size === q.options.length));
  const partition = cfg.questions.flatMap((q) => TIDS.filter((id) => q.options.filter((o) => o.like.includes(id)).length !== 1).map((id) => `${q.id}:${id}`));
  check('Cada tradição descrita por exatamente uma alternativa em cada pergunta', partition.length === 0, partition.join(', '));
  const longQ = cfg.questions.filter((q) => words(q.text) > 15);
  check(`Perguntas com no máximo 15 palavras (maior: ${Math.max(...cfg.questions.map((q) => words(q.text)))})`, longQ.length === 0, longQ.map((q) => q.id).join(', '));
  const optWords = cfg.questions.flatMap((q) => q.options.map((o) => words(o.text)));
  const longO = cfg.questions.flatMap((q) => q.options.filter((o) => words(o.text) > 14).map((o) => q.id));
  check(`Alternativas com no máximo 14 palavras (maior: ${Math.max(...optWords)})`, longO.length === 0, longO.join(', '));
  const tbTexts = cfg.tiebreakers.flatMap((t) => t.pair.map((id) => t[id]));
  check(`Desempates com no máximo 15 palavras (maior: ${Math.max(...tbTexts.map(words))})`, tbTexts.every((s) => words(s) <= 15));
  const notes = cfg.theologians.flatMap((t) => Object.values(t.notes));
  const multi = notes.filter((n) => (n.match(/[.!?](\s|$)/g) || []).length !== 1);
  check(`Semelhança e divergência: uma frase curta cada (${notes.length} frases, maior com ${Math.max(...notes.map(words))} palavras)`,
    multi.length === 0 && notes.every((n) => words(n) <= 14), multi.slice(0, 3).join(' | '));
  check(`Teólogos com vetor próprio: ${cfg.theologians.length} (mínimo 16)`, cfg.theologians.length >= 16 &&
    ['aquino', 'ratzinger', 'palamas', 'lutero', 'calvino', 'spurgeon', 'wesley', 'arminio', 'fee', 'schleiermacher', 'tillich', 'barth']
      .every((id) => cfg.theologians.some((t) => t.id === id)));
  check(`Desempates: ${cfg.tiebreakers.length} pares (esperado 28, todos distintos)`,
    cfg.tiebreakers.length === 28 && new Set(cfg.tiebreakers.map((t) => t.pair.slice().sort().join())).size === 28);

  // Regressão: o núcleo de cálculo é o mesmo texto da versão publicada e os vetores são os mesmos,
  // com o eixo E refletido (100 - v): a leitura literal passou a ser o 100. Refletir um eixo para
  // respostas e vetores ao mesmo tempo não muda nenhuma distância, logo nenhuma afinidade.
  if (baselineHtml) {
    const core = (html) => { const m = html.match(/ {2}var Score = \{[\s\S]*?\n {2}\};\n/); return m ? m[0] : null; };
    const coreNew = core(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')), coreOld = core(baselineHtml);
    check(`Núcleo de cálculo (Score) com texto idêntico ao da versão ${BASELINE_COMMIT}`, !!coreNew && coreNew === coreOld, coreNew ? `${coreNew.length} caracteres` : 'não encontrado');
    const { ctx: cb, page: pb } = await open(browser, {}, '/__baseline.html');
    const oldCfg = await pb.evaluate(() => JSON.parse(JSON.stringify(window.Afinidade.config)));
    await cb.close();
    const flipE = (v) => v.map((x, i) => (i === 4 ? 100 - x : x));
    const sameData =
      JSON.stringify(oldCfg.settings) === JSON.stringify(cfg.settings) &&
      JSON.stringify(oldCfg.traditions.map((t) => [t.id, flipE(t.vector), flipE(t.original)])) === JSON.stringify(cfg.traditions.map((t) => [t.id, t.vector, t.original])) &&
      JSON.stringify(oldCfg.theologians.map((t) => [t.id, flipE(t.vector)])) === JSON.stringify(cfg.theologians.map((t) => [t.id, t.vector])) &&
      JSON.stringify(oldCfg.tiebreakers.map((t) => t.pair)) === JSON.stringify(cfg.tiebreakers.map((t) => t.pair));
    check(`Vetores das tradições e dos teólogos (eixo E refletido), pares de desempate e limites iguais aos da versão ${BASELINE_COMMIT}`, sameData);
  } else check('Regressão do cálculo: versão de referência disponível no git', false);
  {
    // Conferência independente: refaz médias e afinidades fora da página, com o eixo E nos dois sentidos.
    const samples = []; let seed = 99;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (let n = 0; n < 3000; n++) {
      const pk = {}; cfg.questions.forEach((q) => { pk[q.id] = rnd() < 0.12 ? null : Math.floor(rnd() * q.options.length); }); samples.push(toAnswers(cfg, pk));
    }
    cfg.traditions.forEach((t) => samples.push(...[syntheticPersona(cfg, t.id), syntheticNearest(cfg, t.vector), syntheticPrecise(cfg, t.vector)].map((pk) => toAnswers(cfg, pk))));
    const out = await p0.evaluate((S) => S.map((a) => window.Afinidade.Score.evaluate(a)), samples);
    let checked = 0, bad = 0;
    samples.forEach((a, n) => {
      const r = out[n]; if (!r.status.defined) return;
      const u = cfg.dimensions.map((d) => { const vs = cfg.questions.filter((q) => q.dim === d.id).map((q) => a[q.id]).filter((v) => v !== null); return vs.length ? vs.reduce((x, y) => x + y, 0) / vs.length : null; });
      const k = u.filter((x) => x !== null).length;
      const aff = (uu, vec) => 1 - Math.sqrt(uu.reduce((s, x, i) => (x === null ? s : s + (x - vec[i]) ** 2), 0)) / (100 * Math.sqrt(k));
      const uFlip = u.map((x, i) => (i === 4 && x !== null ? 100 - x : x));
      r.ranking.forEach((x, j) => {
        const vec = cfg.traditions.find((t) => t.id === x.id).vector;
        checked++;
        if (Math.abs(x.aff - aff(u, vec)) > 1e-9 || Math.abs(x.aff - aff(uFlip, flipE(vec))) > 1e-9 || (j > 0 && r.ranking[j - 1].aff < x.aff)) bad++;
      });
    });
    check(`Afinidades refeitas fora da página em ${samples.length} respondentes, iguais com o eixo E em qualquer sentido (${checked} valores)`, bad === 0, `${bad} divergências`);
  }
  function flipE(v) { return v.map((x, i) => (i === 4 ? 100 - x : x)); }

  const synth = [];
  const tname = (id) => cfg.traditions.find((x) => x.id === id).name;
  for (const t of cfg.traditions) {
    for (const [kind, picks] of [['persona', syntheticPersona(cfg, t.id)], ['mais próximo', syntheticNearest(cfg, t.vector)], ['preciso', syntheticPrecise(cfg, t.vector)]]) {
      const r = await p0.evaluate((a) => window.Afinidade.Score.evaluate(a), toAnswers(cfg, picks));
      const top = r.ranking[0], second = r.ranking[1];
      const dev = Math.max(...r.vector.map((u, i) => Math.abs(u - t.vector[i])));
      synth.push({ trad: t.name, kind, top: top.id, aff: top.aff, second: second.id, gap: r.gap, tie: !!r.tie, theo: r.theologians[0].id, vector: r.vector, maxDev: dev });
      const okDev = kind !== 'persona' || dev <= 20;
      check(`Sintético ${kind} ${t.name} → 1º lugar ${tname(top.id)}`, top.id === t.id && okDev,
        `${(top.aff * 100).toFixed(1)}%, vantagem ${r.gap.toFixed(1)} p.p. sobre ${tname(second.id)}${r.tie ? ' (empate)' : ''}; maior desvio do vetor ${dev.toFixed(1)}; teólogo: ${r.theologians[0].id}`);
    }
  }

  const ids = cfg.questions.map((q) => q.id);
  const fill = (v) => Object.fromEntries(ids.map((id) => [id, v]));
  const midOrUnsure = Object.fromEntries(cfg.questions.map((q) => { const i = q.options.findIndex((o) => o.v === 50); return [q.id, i < 0 ? null : i]; }));
  const fewAnswered = Object.fromEntries(cfg.questions.map((q, i) => [q.id, i < 5 ? syntheticPersona(cfg, 'cat')[q.id] : null]));
  const qById = (id) => cfg.questions.find((q) => q.id === id);
  const isolated = { ...midOrUnsure, A1: qById('A1').options.findIndex((o) => o.v === 100), G1: qById('G1').options.findIndex((o) => o.v === 0) };
  for (const [name, picks, reason] of [['tudo “não sei”', fill(null), 'few'], ['só cinco respostas, o resto “não sei”', fewAnswered, 'few'],
    ['só alternativas do centro do eixo, o resto “não sei”', midOrUnsure, null], ['centro com 2 opiniões isoladas', isolated, 'few'],
    ['respostas que se anulam em todos os eixos', flatPicks(cfg), 'flat']]) {
    const r = await p0.evaluate((a) => window.Afinidade.Score.evaluate(a), toAnswers(cfg, picks));
    check(`Perfil indefinido: ${name}`, r.status.defined === false && !r.ranking && (!reason || r.status.reason === reason), `motivo=${r.status.reason}, sinal=${r.status.signal.toFixed(1)}`);
  }

  const tieCase = await p0.evaluate((cfg) => {
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (let n = 0; n < 20000; n++) {
      const picks = {}, ans = {};
      cfg.questions.forEach((q) => { const i = Math.floor(rnd() * q.options.length); picks[q.id] = i; ans[q.id] = q.options[i].v; });
      const r = window.Afinidade.Score.evaluate(ans);
      if (r.tie && r.gap > 1) return { picks, tie: r.tie, gap: r.gap };
    }
    return null;
  }, cfg);
  await c0.close();
  check('Console sem erros no núcleo', e0.length === 0, e0.join(' | '));

  // ---------------------------------------------------------------- 2. Retratos e créditos
  const credits = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'credits.json'), 'utf8'));
  const okPortraits = credits.portraits.filter((p) => p.status === 'ok');
  const badSize = [], badLic = [];
  okPortraits.forEach((p) => {
    const f = path.join(ROOT, p.file);
    const sz = fs.existsSync(f) ? webpSize(fs.readFileSync(f)) : null;
    if (!sz || sz[0] !== 800 || sz[1] !== 800) badSize.push(`${p.id}:${sz}`);
    if (!/^(public domain|pd|cc0|cc by(-sa)? \d)/i.test(p.license) || !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(p.source_url) || !p.author) badLic.push(p.id);
  });
  check(`Retratos: ${okPortraits.length} em WebP 800×800 em /img`, badSize.length === 0, badSize.join(', '));
  check('Cada retrato tem autor, licença de domínio público ou Creative Commons e página do Commons', badLic.length === 0, badLic.join(', '));
  const imgDir = path.join(ROOT, 'img');
  const stray = (fs.existsSync(imgDir) ? fs.readdirSync(imgDir) : []).filter((f) => !f.startsWith('.') && !okPortraits.some((p) => p.file === 'img/' + f));
  check('Nenhuma imagem em /img sem crédito', stray.length === 0, stray.join(', '));
  check(`Todos os ${cfg.theologians.length} teólogos têm retrato ou iniciais registrados nos créditos`,
    cfg.theologians.every((t) => credits.portraits.some((p) => p.id === t.id)) && Object.keys(cfg.photos).length === okPortraits.length);
  {
    const { ctx, page, errors, external } = await open(browser, {}, '/creditos.html');
    const txt = await page.textContent('body');
    const missing = cfg.theologians.filter((t) => !txt.includes(t.name)).map((t) => t.id);
    const links = await page.$$eval('a[href^="https://commons.wikimedia.org/wiki/File:"]', (a) => a.length);
    const broken = await page.$$eval('img', (imgs) => imgs.filter((i) => !i.complete || !i.naturalWidth).length);
    check(`Página “Créditos” lista os ${cfg.theologians.length} teólogos, com ${links} links para o Commons, a licença da fonte e o rodapé`,
      missing.length === 0 && links === okPortraits.length && txt.includes('SIL Open Font License') && broken === 0 && txt.includes('Feito por Paulo Henrique Dias'), missing.join(', '));
    const w = await overflow(page);
    check('Créditos sem rolagem horizontal em 375 px e sem erros', w.scrollWidth <= w.width && errors.length === 0 && external.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ---------------------------------------------------------------- 3. Interface a 375 px, uma tradição por vez
  let maxScroll = 0; const allErrors = []; const allExternal = [];
  for (const t of cfg.traditions) {
    const mode = ['keyboard', 'mouse', 'mixed'][cfg.traditions.indexOf(t) % 3];
    const { ctx, page, errors, external } = await open(browser);
    const introW = await overflow(page);
    const widths = await playThroughUI(page, syntheticPersona(cfg, t.id), mode);
    let tieSeen = false;
    if (await page.isVisible('#screen-tie')) {
      tieSeen = true;
      widths.push(await overflow(page));
      await page.click(`#tie-options .choice[data-tie="${t.id}"]`);
    }
    await page.waitForSelector('#screen-result:not([hidden])');
    await settle(page);
    // Primeira tela: retrato, teólogo, tradição e percentual visíveis sem rolar.
    const fold = await page.evaluate(() => ['hero-avatar', 'result-title', 'result-pct', 'result-theo']
      .map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.height > 0 && r.bottom <= window.innerHeight; }));
    const closed = await page.evaluate(() => !document.getElementById('more').open && ['rank', 'quad', 'decisive'].every((id) => document.getElementById('more').contains(document.getElementById(id))));
    const top3 = await page.$$eval('#top3 li', (els) => els.length);
    const theoId = await page.evaluate(() => window.Afinidade._state().view.theo);
    const avatar = await page.evaluate(() => { const i = document.querySelector('#hero-avatar img'); return i ? { src: i.getAttribute('src'), ok: i.complete && i.naturalWidth === 800 } : { initials: document.getElementById('hero-avatar').textContent }; });
    const avatarOk = cfg.photos[theoId] ? avatar.src === cfg.photos[theoId] && avatar.ok : !!avatar.initials;
    await page.click('#more summary');
    const resW = await overflow(page);
    const title = (await page.textContent('#result-title')).trim();
    const theo = (await page.textContent('#result-theo strong')).trim();
    const infl = await page.$$eval('#decisive li', (els) => els.length);
    const shown = await page.$$eval('#decisive li', (els) => els.map((li) => li.querySelector('.m').textContent.replace(/^Sua resposta: /, '')));
    const allOpts = new Set(cfg.questions.flatMap((q) => q.options.map((o) => o.text)));
    const decisiveOk = shown.length === 3 && shown.every((s) => allOpts.has(s));
    // Régua por eixo: polos escritos, ponto seu e traço da tradição nas posições calculadas, e uma frase.
    const prof = await page.evaluate(() => {
      const st = window.Afinidade._state(), C = window.Afinidade.config, trad = C.traditions.find((x) => x.id === st.view.winner);
      return [...document.querySelectorAll('#axes .axis')].map((li, i) => {
        const tr = li.querySelector('.axis__track').getBoundingClientRect(), pos = (sel) => { const e = li.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return ((r.left + r.width / 2) - tr.left) / tr.width * 100; };
        return { u: st.result.vector[i], t: trad.vector[i], you: pos('.axis__you'), them: pos('.axis__trad'), poles: [...li.querySelectorAll('.axis__poles span')].map((s) => s.textContent), text: li.querySelector('.axis__text').textContent };
      });
    });
    const profileOk = prof.length === 5 && prof.every((a) => a.poles.length === 2 && a.poles.every(Boolean) && a.text.length > 20 &&
      Math.abs(a.them - a.t) < 1 && (a.u === null ? a.you === null : Math.abs(a.you - a.u) < 1));
    widths.push(introW, resW);
    const worst = Math.max(...widths.map((w) => w.scrollWidth - w.width));
    maxScroll = Math.max(maxScroll, worst);
    check(`Interface (${mode}) ${t.name}: resultado “${title}”`, title === t.name && fold.every(Boolean) && closed && top3 === 3 && infl === 3 && decisiveOk && profileOk && avatarOk,
      `leitura bíblica: você ${Math.round(prof[4].u)}, tradição ${prof[4].t}; teólogo: ${theo} (${cfg.photos[theoId] ? 'retrato' : 'iniciais'}); 1ª tela completa: ${fold.every(Boolean)}; detalhes fechados: ${closed}${tieSeen ? '; passou pelo desempate' : ''}; excesso horizontal ${worst}px`);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }
  check('Sem rolagem horizontal em 375 px (abertura, todas as perguntas, desempate e resultado com detalhes abertos)', maxScroll <= 0, `excesso máximo ${maxScroll}px`);

  // ---------------------------------------------------------------- 4. Indefinido pela interface
  for (const [name, picks] of [['respostas que se anulam', flatPicks(cfg)], ['tudo “não sei”', fill(null)]]) {
    const { ctx, page, errors, external } = await open(browser);
    await playThroughUI(page, picks, 'keyboard');
    await page.waitForSelector('#screen-result:not([hidden])');
    const title = (await page.textContent('#result-title')).trim();
    const hiddenBody = await page.isHidden('#result-body') && await page.isHidden('#more');
    const w = await overflow(page);
    check(`Interface: ${name} → “${title}”`, title === 'Perfil indefinido' && hiddenBody && w.scrollWidth <= w.width);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 5. Desempate pela interface
  if (tieCase) {
    for (const choice of ['b', 'none']) {
      const { ctx, page, errors, external } = await open(browser);
      await playThroughUI(page, tieCase.picks, 'mixed');
      const onTie = await page.isVisible('#screen-tie');
      const opts = await page.$$eval('#tie-options .choice', (els) => els.map((e) => e.dataset.tie));
      const expectedPair = [tieCase.tie.a, tieCase.tie.b].sort().join();
      const w = await overflow(page);
      if (choice === 'b') {
        await settle(page);
        await page.screenshot({ path: path.join(SHOTS, 'desempate-375.png') });
        await page.click(`#tie-options .choice[data-tie="${tieCase.tie.b}"]`);
      } else await page.keyboard.press('0');
      await page.waitForSelector('#screen-result:not([hidden])');
      const title = (await page.textContent('#result-title')).trim();
      const nameA = cfg.traditions.find((x) => x.id === tieCase.tie.a).name;
      const nameB = cfg.traditions.find((x) => x.id === tieCase.tie.b).name;
      const expected = choice === 'b' ? nameB : `${nameA} e ${nameB}`;
      check(`Desempate ${nameA} x ${nameB} (diferença ${tieCase.gap.toFixed(1)} p.p.), escolha ${choice === 'b' ? 'da 2ª colocada' : '“nenhuma”'} → “${title}”`,
        onTie && opts.sort().join() === expectedPair && title === expected && w.scrollWidth <= w.width);
      allErrors.push(...errors); allExternal.push(...external);
      await ctx.close();
    }
  } else check('Encontrar um caso de empate para testar', false);

  // ---------------------------------------------------------------- 6. Download da imagem em 3x
  for (const tid of ['wes', 'ort']) {
    const { ctx, page, errors, external } = await open(browser);
    await playThroughUI(page, syntheticPersona(cfg, tid), 'keyboard');
    if (await page.isVisible('#screen-tie')) await page.keyboard.press('1');
    await page.waitForSelector('#screen-result:not([hidden])');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-download')]);
    const file = path.join(SHOTS, `resultado-imagem-${tid}.png`);
    await dl.saveAs(file);
    const buf = fs.readFileSync(file);
    const isPng = buf.slice(1, 4).toString() === 'PNG';
    const w = buf.readUInt32BE(16), hgt = buf.readUInt32BE(20);
    check(`Imagem para baixar: PNG exportado em 3x (360×640 → 1080×1920), ${cfg.traditions.find((t) => t.id === tid).name}`, isPng && w === 1080 && hgt === 1920, `${dl.suggestedFilename()}, ${w}x${hgt}, ${(buf.length / 1024).toFixed(0)} KiB`);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 7. Nitidez: contraste, tamanho, peso, efeitos, SVG
  for (const scheme of ['light', 'dark']) {
    const { ctx, page, errors, external } = await open(browser, { colorScheme: scheme });
    const results = [];
    await settle(page); results.push(['abertura', await audit(page)]);
    await page.click('#btn-start'); await page.keyboard.press('4');
    await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 1 && !s.busy; });
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 0 && !s.busy; });
    await settle(page); results.push(['pergunta', await audit(page)]);
    await page.click('#btn-back');
    await playThroughUI(page, syntheticPersona(cfg, 'lut'), 'keyboard');
    if (await page.isVisible('#screen-tie')) await page.keyboard.press('1');
    await page.waitForSelector('#screen-result:not([hidden])');
    await page.click('#more summary'); await settle(page);
    results.push(['resultado com detalhes', await audit(page)]);
    const svgCharts = await page.evaluate(() => ['radar', 'quad'].every((id) => { const e = document.getElementById(id); return e instanceof SVGSVGElement && e.querySelectorAll('polygon, circle').length > 5; }));
    const label = scheme === 'light' ? 'claro' : 'escuro';
    const minC = Math.min(...results.map((r) => r[1].minContrast));
    const worstC = results.find((r) => r[1].minContrast === minC);
    check(`Contraste mínimo 7:1 em todo texto visível, tema ${label}`, minC >= 7, `menor ${minC.toFixed(2)}:1 em ${worstC[0]}: ${worstC[1].worst}`);
    const minF = Math.min(...results.map((r) => r[1].minFont)), minW = Math.min(...results.map((r) => r[1].minWeight));
    const worstF = results.find((r) => r[1].minFont === minF);
    check(`Corpo com 18 px ou mais e peso 400 ou mais, tema ${label}`, minF >= 18 && minW >= 400, `menor ${minF}px (${worstF[1].smallest}), peso mínimo ${minW}`);
    const svgMin = Math.min(...results.map((r) => r[1].svgMin));
    check(`Rótulos dos gráficos com 16 px ou mais na tela de 375 px, tema ${label}`, svgMin >= 16, `menor ${svgMin.toFixed(1)}px (${results.find((r) => r[1].svgMin === svgMin)[1].svgSmallest})`);
    const eff = results.flatMap((r) => r[1].effects);
    check(`Sem opacity, blur, filtro ou sombra em elementos visíveis, tema ${label}`, eff.length === 0, eff.slice(0, 4).join(' | '));
    check(`Gráficos em SVG, nenhum canvas na página, tema ${label}`, svgCharts && results.every((r) => r[1].canvases === 0));
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }

  // ---------------------------------------------------------------- 8. Tema escuro, movimento reduzido, alternância
  {
    const { ctx, page, errors, external } = await open(browser, { colorScheme: 'dark', reducedMotion: 'reduce' });
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.click('#btn-start');
    const anim = await page.evaluate(() => { const cs = getComputedStyle(document.querySelector('.statement')); return cs.animationName + ' ' + getComputedStyle(document.querySelector('.progress > span')).transitionDuration; });
    check('Tema escuro segue o sistema', bg === 'rgb(12, 12, 14)', bg);
    check('prefers-reduced-motion desliga transições e animações', anim === 'none 0s', anim);
    await page.click('#btn-back');
    await page.click('#theme-toggle');
    const bg2 = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check('Botão de tema alterna para claro (#FFF) mesmo com o sistema escuro', bg2 === 'rgb(255, 255, 255)', bg2);
    allErrors.push(...errors); allExternal.push(...external);
    await ctx.close();
  }
  {
    const { ctx, page } = await open(browser);
    const intro = await page.evaluate(() => { const s = document.getElementById('screen-intro'); return [s.querySelectorAll('h1').length, s.querySelectorAll('p').length, s.querySelectorAll('button').length]; });
    check('Início com um título, uma frase e um botão', intro.join() === '1,1,1', intro.join());
    const foot = async () => page.evaluate(() => { const f = document.getElementById('site-foot'); const r = f.getBoundingClientRect(); return { shown: !f.hidden && r.height > 0, inView: r.bottom <= window.innerHeight, text: f.textContent.replace(/\s+/g, ' ').trim() }; });
    const fIntro = await foot();
    check('Rodapé “Feito por Paulo Henrique Dias · Em desenvolvimento” visível no início sem rolar', fIntro.shown && fIntro.inView && /Feito por Paulo Henrique Dias/.test(fIntro.text) && /Em desenvolvimento/.test(fIntro.text), fIntro.text);
    await page.click('#btn-start');
    const shown = async () => page.evaluate(() => [...document.querySelectorAll('#q-options .answer')].map((e) => [e.querySelector('.answer__label').textContent.trim(), e.querySelector('.key').textContent.trim(), e.getAttribute('aria-pressed')]));
    const st0 = await page.evaluate(() => { const s = window.Afinidade._state(); return { qid: s.order[0], order: s.optOrder }; });
    const q0 = cfg.questions.find((q) => q.id === st0.qid);
    const view0 = await shown();
    const fQuiz = await foot();
    check('Pergunta: alternativas escritas por extenso, na ordem sorteada, com atalhos 1 a n, sem rodapé',
      view0.length === q0.options.length && view0.map((x) => x[0]).join('|') === st0.order[q0.id].map((i) => q0.options[i].text).join('|') &&
      view0.every((x, i) => x[1] === String(i + 1)) && !fQuiz.shown, `${q0.text} → ${view0.map((x) => x[1] + ' ' + x[0]).join(' · ')}`);
    await page.keyboard.press('1');
    await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 1 && !s.busy; });
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 0 && !s.busy; });
    const back0 = await shown();
    const pick0 = await page.evaluate((id) => window.Afinidade._state().picks[id], q0.id);
    check('Tecla 1 marca a primeira alternativa mostrada; ao voltar, a ordem e a marcação se mantêm',
      pick0 === st0.order[q0.id][0] && back0.map((x) => x[0]).join('|') === view0.map((x) => x[0]).join('|') && back0[0][2] === 'true' && back0.slice(1).every((x) => x[2] === 'false'));
    const { ctx: cx2, page: pg2 } = await open(browser);
    const order2 = await pg2.evaluate(() => window.Afinidade._state().optOrder);
    await cx2.close();
    const differs = cfg.questions.filter((q) => order2[q.id].join() !== st0.order[q.id].join()).length;
    check(`Ordem das alternativas sorteada a cada visita (${differs} de ${cfg.questions.length} perguntas com ordem diferente entre duas visitas)`, differs >= 12);
    await page.click('#btn-back');
    const fam = await page.evaluate(() => getComputedStyle(document.body).fontFamily + ' / ' + (document.fonts.check('18px Geist') ? 'carregada' : 'ausente'));
    check('Fonte Geist servida do próprio site', /Geist/.test(fam) && fam.endsWith('carregada'), fam);
    await ctx.close();
  }

  // Prévia de compartilhamento (WhatsApp, Instagram, redes): Open Graph com imagem 1200x630 em URL absoluta.
  {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const meta = (attr, key) => { const m = head.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)">`)); return m ? m[1] : null; };
    const og = Object.fromEntries(['og:title', 'og:description', 'og:type', 'og:url', 'og:image', 'og:image:width', 'og:image:height', 'og:image:alt', 'og:locale'].map((k) => [k, meta('property', k)]));
    const png = fs.readFileSync(path.join(ROOT, 'og-image.png'));
    const isPng = png.slice(1, 4).toString() === 'PNG', pw = png.readUInt32BE(16), ph = png.readUInt32BE(20);
    const res = await new Promise((r) => http.get(BASE + '/og-image.png', (x) => { x.resume(); r(x.statusCode); }));
    check('Prévia de compartilhamento: Open Graph completo, imagem PNG 1200×630 com URL absoluta, abaixo de 300 KB',
      Object.values(og).every(Boolean) && og['og:image'] === 'https://phdiasx.github.io/afinidade-teologica/og-image.png' && og['og:url'] === 'https://phdiasx.github.io/afinidade-teologica/' &&
      og['og:image:width'] === '1200' && og['og:image:height'] === '630' && meta('name', 'twitter:card') === 'summary_large_image' &&
      isPng && pw === 1200 && ph === 630 && png.length < 300 * 1024 && res === 200,
      `${og['og:title']} · ${pw}x${ph}, ${(png.length / 1024).toFixed(0)} KiB`);
  }

  {
    const pngSize = (f) => { const b = fs.readFileSync(path.join(ROOT, f)); return b.slice(1, 4).toString() === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
    const ok = ['index.html', 'creditos.html'].every((f) => { const hd = fs.readFileSync(path.join(ROOT, f), 'utf8').split('</head>')[0];
      return hd.includes('<link rel="icon" href="favicon.svg" type="image/svg+xml">') && hd.includes('<link rel="icon" href="favicon-48.png" sizes="48x48" type="image/png">') && hd.includes('<link rel="apple-touch-icon" href="apple-touch-icon.png">'); });
    const svg = fs.readFileSync(path.join(ROOT, 'favicon.svg'), 'utf8');
    check('Favicon: SVG, PNG 48×48 e ícone de 180×180 para iPhone, nas duas páginas', ok && /^<svg [^>]*viewBox="0 0 64 64"/.test(svg) &&
      String(pngSize('favicon-48.png')) === '48,48' && String(pngSize('apple-touch-icon.png')) === '180,180');
  }

  check('Sem erro no console em nenhuma execução (inclui violações de CSP)', allErrors.length === 0, allErrors.slice(0, 5).join(' | '));
  check('Nenhuma requisição a servidores externos', allExternal.length === 0, allExternal.slice(0, 5).join(' | '));

  // ---------------------------------------------------------------- 9. Capturas em 375 e 1440 px
  for (const [w, hgt] of [[375, 812], [1440, 900]]) {
    for (const scheme of ['light', 'dark']) {
      const name = scheme === 'light' ? 'claro' : 'escuro';
      const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, deviceScaleFactor: 2, colorScheme: scheme });
      const page = await ctx.newPage();
      await page.goto(BASE + '/index.html');
      await page.waitForFunction(() => !!window.Afinidade);
      await settle(page);
      await page.screenshot({ path: path.join(SHOTS, `inicio-${w}-${name}.png`) });
      await page.click('#btn-start');
      await page.waitForFunction(() => !window.Afinidade._state().busy);
      await page.keyboard.press('4');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 1 && !s.busy; });
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 0 && !s.busy; });
      await page.mouse.move(0, 0);
      await settle(page);
      await page.screenshot({ path: path.join(SHOTS, `pergunta-${w}-${name}.png`) });
      await page.click('#btn-back');
      await playThroughUI(page, syntheticPersona(cfg, 'lut'), 'keyboard');
      if (await page.isVisible('#screen-tie')) await page.keyboard.press('1');
      await page.waitForSelector('#screen-result:not([hidden])');
      await page.evaluate(() => document.querySelectorAll('#screen-result img').forEach((i) => { i.loading = 'eager'; }));
      await page.waitForFunction(() => [...document.querySelectorAll('#screen-result img')].every((i) => i.complete));
      await settle(page);
      await page.screenshot({ path: path.join(SHOTS, `resultado-${w}-${name}.png`) });
      if (scheme === 'light') {
        await page.screenshot({ path: path.join(SHOTS, `resultado-${w}-${name}-pagina.png`), fullPage: true });
        await page.click('#more summary'); await settle(page);
        await page.screenshot({ path: path.join(SHOTS, `resultado-${w}-${name}-detalhes.png`), fullPage: true });
      }
      await ctx.close();
    }
  }

  // ---------------------------------------------------------------- 10. Auditoria WCAG com axe-core (opcional)
  if (AXE) {
    const axeSrc = fs.readFileSync(AXE, 'utf8');
    for (const scheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: scheme, bypassCSP: true });
      const page = await ctx.newPage();
      const runAxe = async (label) => {
        await settle(page);
        await page.evaluate(axeSrc);
        const r = await page.evaluate(async () => {
          const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag2aaa'] } });
          return res.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`);
        });
        check(`WCAG 2.1 AA e contraste AAA (axe-core), tema ${scheme === 'light' ? 'claro' : 'escuro'}, ${label}`, r.length === 0, r.join(' | '));
      };
      await page.goto(BASE + '/index.html');
      await page.waitForFunction(() => !!window.Afinidade);
      await runAxe('abertura');
      await page.click('#btn-start');
      await page.waitForFunction(() => !window.Afinidade._state().busy);
      await page.keyboard.press('2');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 1 && !s.busy; });
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => { const s = window.Afinidade._state(); return s.idx === 0 && !s.busy; });
      await runAxe('pergunta com opção marcada');
      await page.click('#btn-back');
      await playThroughUI(page, syntheticPersona(cfg, 'lut'), 'keyboard');
      if (await page.isVisible('#screen-tie')) await page.keyboard.press('1');
      await page.waitForSelector('#screen-result:not([hidden])');
      await page.click('#more summary');
      await runAxe('resultado com detalhes abertos');
      await page.goto(BASE + '/creditos.html');
      await runAxe('créditos');
      await ctx.close();
    }
  }

  await browser.close();
  server.close();
  fs.writeFileSync(path.join(SHOTS, 'relatorio-testes.json'), JSON.stringify({ report, synth }, null, 2));
  console.log(`\n${report.length - failures}/${report.length} verificações passaram.`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
