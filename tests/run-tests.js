/* Testes do núcleo (indicadores, motor, estratégias) — node tests/run-tests.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Ind = require('../js/indicators.js');
const Eng = require('../js/engine.js');
const Str = require('../js/strategies.js');
const Profit = require('../js/profit.js');
const Vis = require('../js/visuals.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}
function bar(t, o, h, l, c, v) { return { t, o, h, l, c, v: v || 1000 }; }
const DAY = 86400, T0 = Date.UTC(2025, 0, 6, 13, 0) / 1000; // segunda

test('EMA converge e respeita período', () => {
  const e = Ind.ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);
  assert.strictEqual(e[3], null);
  assert.ok(e[9] > 7 && e[9] < 10);
});

test('RSI extremo em série só de alta', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 10 + i);
  assert.strictEqual(Ind.rsi(closes, 2)[29], 100);
});

test('ATR positivo e Bollinger ordenado', () => {
  const bars = Array.from({ length: 40 }, (_, i) =>
    bar(T0 + i * DAY, 10 + i * 0.1, 10.6 + i * 0.1, 9.6 + i * 0.1, 10.3 + i * 0.1));
  assert.ok(Ind.atr(bars, 14)[39] > 0);
  const bb = Ind.bollinger(bars.map(b => b.c), 20, 2);
  assert.ok(bb.upper[39] > bb.mid[39] && bb.mid[39] > bb.lower[39]);
  assert.ok(Ind.adx(bars, 14)[39] == null || Ind.adx(bars, 14)[39] >= 0);
});

test('motor: entrada na abertura seguinte (sem lookahead)', () => {
  const bars = Array.from({ length: 10 }, (_, i) =>
    bar(T0 + i * DAY, 10 + i, 11 + i, 9 + i, 10.5 + i));
  const strat = { signal: (ctx, i) => i === 2
    ? { side: 1, stop: 9, targetR: 1, maxBars: 5 } : null };
  const { trades } = Eng.runBacktest(bars, strat, { costPct: 0 });
  assert.strictEqual(trades.length, 1);
  assert.strictEqual(trades[0].entryIdx, 3);
  assert.strictEqual(trades[0].entry, bars[3].o);
});

test('motor: stop antes do alvo no mesmo candle', () => {
  const bars = [
    bar(T0, 10, 10.5, 9.5, 10.2),
    bar(T0 + DAY, 10.2, 10.4, 10, 10.3),
    bar(T0 + 2 * DAY, 10.3, 12, 8, 11) // toca stop (9.3) e alvo (12.3? não) -> stop
  ];
  const strat = { signal: (ctx, i) => i === 0
    ? { side: 1, stop: 9.3, targetR: 2, maxBars: 5 } : null };
  const { trades } = Eng.runBacktest(bars, strat, { costPct: 0 });
  assert.strictEqual(trades[0].reason, 'stop');
  assert.ok(trades[0].netR < 0);
});

test('motor: custo reduz R e custo dobrado é pior', () => {
  const bars = Array.from({ length: 10 }, (_, i) =>
    bar(T0 + i * DAY, 10, 11, 9.5, 10.8));
  const strat = { signal: (ctx, i) => i === 1
    ? { side: 1, stop: 9, targetR: 1, maxBars: 3 } : null };
  const sem = Eng.runBacktest(bars, strat, { costPct: 0 });
  const com = Eng.runBacktest(bars, strat, { costPct: 0.10 });
  assert.ok(com.metrics.netR < sem.metrics.netR);
  assert.ok(com.metrics.costDoubleR < com.metrics.netR);
});

test('motor: zeragem encerra no fim do dia', () => {
  const H = 3600;
  const bars = [
    bar(T0, 10, 10.4, 9.8, 10.3),
    bar(T0 + H, 10.3, 10.5, 10.1, 10.4),
    bar(T0 + 2 * H, 10.4, 10.6, 10.2, 10.5),
    bar(T0 + DAY, 11, 11.5, 10.8, 11.4)
  ];
  const strat = { signal: (ctx, i) => i === 0
    ? { side: 1, stop: 9, targetR: 5, maxBars: 30 } : null };
  const { trades } = Eng.runBacktest(bars, strat, { costPct: 0, zeragem: true });
  assert.strictEqual(trades[0].reason, 'zeragem');
  assert.strictEqual(trades[0].exitIdx, 2);
});

test('motor: stop colado na entrada é descartado (custo não explode)', () => {
  const bars = [];
  for (let i = 0; i < 80; i++) {
    bars.push({ t: 1700000000 + i * 3600, o: 100, h: 101, l: 99, c: 100, v: 1000 });
  }
  const strat = { signal: (ctx, i) => i === 40
    ? { side: 1, stop: 99.999, targetR: 2, maxBars: 5 } : null };
  const r = Eng.runBacktest(bars, strat, { costPct: 0.2 });
  assert.strictEqual(r.trades.length, 0);
});

test('splitMetrics: treino/teste e 4 blocos somam as operações', () => {
  const trades = Array.from({ length: 20 }, (_, i) => ({
    entryTime: T0 + i * DAY, netR: i % 2 ? 1 : -0.5, grossR: 0, costR: 0.01,
    reason: 'alvo'
  }));
  const s = Eng.splitMetrics(trades, T0, T0 + 19 * DAY);
  assert.strictEqual(s.train.ops + s.test.ops, 20);
  assert.strictEqual(s.blocks.reduce((a, b) => a + b.ops, 0), 20);
});

test('toWeekly agrega o diário', () => {
  const daily = Array.from({ length: 10 }, (_, i) =>
    bar(T0 + i * DAY, 10, 11, 9, 10.5, 100));
  const weekly = Eng.toWeekly(daily);
  assert.ok(weekly.length >= 2 && weekly.length <= 3);
  assert.strictEqual(weekly.reduce((a, w) => a + w.v, 0), 1000);
});

test('pool: estratégias obrigatórias e 1-2-3 reprovado', () => {
  const ids = Str.STRATEGIES.map(s => s.id);
  ['padroes60', 'estocastico', 'trap', 'ifr2', 'pullback', 'mme9', 'pfr',
   'compressao', 'difusor', 'duasSemanas', 'crisp123', 'flowia']
    .forEach(id => assert.ok(ids.includes(id), 'faltou ' + id));
  assert.strictEqual(Str.STRATEGIES.find(s => s.id === 'crisp123').status, 'reprovada');
  assert.strictEqual(Str.STRATEGIES.find(s => s.id === 'padroes60').status, 'aprovada');
});

test('Flow.IA: score 0-100, série e sinal sem look-ahead', () => {
  const flow = Str.STRATEGIES.find(s => s.id === 'flowia');
  assert.ok(flow && flow.status === 'experimental');
  assert.strictEqual(Str.defaultParams(flow).direcao, 'compra');
  const bars = Array.from({ length: 220 }, (_, i) => {
    const base = 20 + i * 0.05 + Math.sin(i / 6) * 0.4;
    return bar(T0 + i * DAY, base, base + 0.35, base - 0.25, base + 0.22, 8000 + i * 40);
  });
  const ctx = Eng.buildContext(bars);
  const series = Str.flowScoreSeries(ctx, Str.defaultParams(flow));
  assert.strictEqual(series.length, bars.length);
  series.filter(Boolean).forEach(f => {
    assert.ok(f.score >= 0 && f.score <= 100, 'score fora de 0-100: ' + f.score);
  });
  const parts = Str.flowParts(ctx, 200, Str.defaultParams(flow), 1);
  assert.ok(parts && Math.abs(parts.total -
    (parts.trend + parts.vwap + parts.volume + parts.obv + parts.mfi +
     parts.candle + parts.trigger)) < 1e-6);
  const { trades, metrics } = Eng.runBacktest(bars, flow, {
    params: Str.defaultParams(flow), costPct: 0.10
  });
  assert.ok(isFinite(metrics.netR));
  trades.forEach(t => assert.ok(t.entryIdx > t.signalIdx && isFinite(t.netR)));
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  assert.ok(html.includes('flowBandColor') && html.includes('score agora'));
});

test('montador: estratégia personalizada gera sinal válido', () => {
  const custom = Str.buildCustomStrategy({
    id: 'x', name: 'Teste', contexto: 'nenhum', localizacao: 'nenhuma',
    gatilho: 'candleAlta', confirmacao: 'nenhuma',
    stopAtr: 1, targetR: 2, maxBars: 10
  });
  const bars = Array.from({ length: 80 }, (_, i) =>
    bar(T0 + i * DAY, 10 + Math.sin(i / 5), 10.6 + Math.sin(i / 5),
        9.6 + Math.sin(i / 5), 10.4 + Math.sin(i / 5), 5000));
  const { trades } = Eng.runBacktest(bars, custom, { costPct: 0.1 });
  assert.ok(trades.length > 0);
  trades.forEach(t => assert.ok(isFinite(t.netR)));
});

test('exportação Profit gera texto com aviso de não compilado', () => {
  Str.STRATEGIES.forEach(s => {
    const txt = Profit.exportProfit(s, Str.defaultParams(s), false);
    assert.ok(txt.includes('NÃO compilado'), s.id);
    assert.ok(txt.includes('begin') && txt.includes('end;'), s.id);
  });
});


test('visual: janela de candles respeita limites, zoom e pan', () => {
  assert.deepStrictEqual(Vis.clampWindow(100, 90, 30), { start: 70, count: 30, end: 99 });
  assert.deepStrictEqual(Vis.clampWindow(10, 5, 30), { start: 0, count: 10, end: 9 });
  const zoom = Vis.zoomWindow({ start: 40, count: 40, end: 79 }, 100, 0.5, 0.5);
  assert.strictEqual(zoom.count, 20);
  assert.ok(zoom.start >= 40 && zoom.end <= 79);
  assert.strictEqual(Vis.panWindow(zoom, 100, 999).end, 99);
  assert.ok(Vis.niceTicks(9.1, 12.7, 6).every(v => v >= 9 && v <= 13));
});

test('visual: geometria entrada/stop/alvo em R e sem inventar níveis', () => {
  const buy = Vis.tradeGeometry({ side: 1, entry: 10, stop: 9, target: 12, exit: 11 });
  assert.strictEqual(buy.risk, 1);
  assert.strictEqual(buy.targetR, 2);
  assert.strictEqual(buy.exitR, 1);
  const sell = Vis.tradeGeometry({ side: -1, entry: 10, stop: 11, target: 8, exit: 8 });
  assert.strictEqual(sell.targetR, 2);
  assert.strictEqual(sell.exitR, 2);
  const noStop = Vis.tradeGeometry({ side: 1, entry: 10, stop: null, target: null });
  assert.strictEqual(noStop.hasStop, false);
  assert.strictEqual(noStop.targetR, null);
});

test('visual: mapa de calor ordena, penaliza amostra pequena e não esconde ruins', () => {
  const split = (testR, blocks) => ({ test: { netR: testR }, blocks: blocks.map(netR => ({ netR })) });
  const rows = [
    { ticker: 'RUIM3', group: 'acoes', metrics: { ops: 60, netR: -12, avgR: -0.2, costDoubleR: -15, maxDrawdownR: -14 }, split: split(-5, [-1, -2, -3, -1]) },
    { ticker: 'BOA3', group: 'acoes', metrics: { ops: 60, netR: 12, avgR: 0.2, costDoubleR: 8, maxDrawdownR: -3 }, split: split(5, [3, 2, 4, 3]) },
    { ticker: 'SORTE3', group: 'acoes', metrics: { ops: 4, netR: 8, avgR: 2, costDoubleR: 7, maxDrawdownR: -1 }, split: split(8, [8, 0, 0, 0]) },
    { ticker: 'NADA3', group: 'acoes', metrics: { ops: 0, netR: 0, avgR: 0, costDoubleR: 0, maxDrawdownR: 0 }, split: split(0, [0, 0, 0, 0]) }
  ];
  const ranked = Vis.rankHeatmap(rows, 'consistencia');
  assert.strictEqual(ranked.length, 4);
  assert.strictEqual(ranked[0].ticker, 'BOA3');
  assert.strictEqual(ranked[ranked.length - 1].ticker, 'NADA3');
  assert.ok(ranked.find(r => r.ticker === 'RUIM3').rank > ranked.find(r => r.ticker === 'BOA3').rank);
  assert.strictEqual(Vis.rankHeatmap(rows, 'liquido')[0].ticker, 'BOA3');
  assert.ok(Vis.heatIntensity(-5, 10) === 0.5);
});

test('visual: overlays seguem a estratégia e o montador', () => {
  assert.deepStrictEqual(
    Vis.overlaySpecs({ id: 'padroes60' }, {}).map(x => x.label),
    ['EMA8', 'EMA21', 'EMA80']);
  const custom = Vis.overlaySpecs({ config: {
    contexto: 'compressao', localizacao: 'acimaVwap'
  } }, {});
  assert.deepStrictEqual(custom.map(x => x.kind), ['bollinger', 'vwap']);
  assert.ok(custom.every(x => x.color));
});

/* Snapshot real: roda o pool em ASAI3 e confere sanidade (sem fixar resultado). */
const dataPath = path.join(__dirname, '..', 'data', 'index.json');
if (fs.existsSync(dataPath)) {
  test('snapshot real: pool roda em ASAI3 sem NaN', () => {
    const index = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    const data = { tickers: {} };
    index.tickers.forEach(t => {
      const part = JSON.parse(fs.readFileSync(
        path.join(__dirname, '..', 'data', t + '.json'), 'utf8'));
      data.tickers[part.ticker] = part.series;
    });
    const tickers = Object.keys(data.tickers);
    assert.ok(tickers.length >= 15, 'poucos papéis no snapshot');
    assert.ok(index.groups && index.groups.bdrs.length >= 8, 'BDRs ausentes do index');
    index.groups.bdrs.forEach(t => {
      assert.ok(data.tickers[t] && data.tickers[t]['60m'].length > 500,
        'BDR sem dados 60m: ' + t);
    });
    const toBars = arr => arr.map(a => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] }));
    Str.STRATEGIES.forEach(s => {
      const tf = s.timeframes[0];
      let bars = tf === '1wk'
        ? Eng.toWeekly(toBars(data.tickers.ASAI3['1d']))
        : toBars(data.tickers.ASAI3[tf]);
      const { metrics, trades } = Eng.runBacktest(bars, s, {
        params: Str.defaultParams(s), costPct: 0.10,
        zeragem: s.mode === 'day'
      });
      assert.ok(isFinite(metrics.netR), s.id + ' netR não finito');
      trades.forEach(t => assert.ok(isFinite(t.netR) && t.entryIdx > t.signalIdx));
      console.log('   ', s.id, tf, metrics.ops, 'ops', metrics.netR.toFixed(2) + 'R');
    });
    // Sanidade em BDR: vencedora em NVDC34 com custo maior (0,20%).
    const padroes = Str.STRATEGIES.find(x => x.id === 'padroes60');
    const bdr = Eng.runBacktest(toBars(data.tickers.NVDC34['60m']), padroes, {
      params: Str.defaultParams(padroes), costPct: 0.20, zeragem: false
    });
    assert.ok(isFinite(bdr.metrics.netR), 'NVDC34 netR não finito');
    console.log('    NVDC34 (BDR) padroes60', bdr.metrics.ops, 'ops',
      bdr.metrics.netR.toFixed(2) + 'R');
  });
} else {
  console.log('aviso: data/index.json ausente, teste de snapshot pulado');
}


test('gráfico pro: padrões, pool Fibonacci e ferramentas clássicas', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const tools = html.match(/\/\*DRAW-TOOLS-START\*\/([\s\S]*?)\/\*DRAW-TOOLS-END\*\//)[1];
  const geo = html.slice(html.indexOf('const FIB_DEFAULT_LEVELS'),
    html.indexOf('function drawDrawings(){'));
  const sandbox = {
    ICONS: {}, console,
    geom: { plotW: 900, priceH: 500, Y: p => 500 - (p - 80) * 8 },
    ptXY: p => ({ x: (p.t - T0) / DAY * 40, y: 500 - (p.p - 80) * 8 }),
    fmt: (v, d = 2) => Number(v).toFixed(d),
    idxOfTime: t => Math.round((t - T0) / DAY)
  };
  const vm = require('vm');
  vm.createContext(sandbox);
  vm.runInContext(tools + '\n' + geo +
    '\nthis.__x={TOOL_DEFS,TOOL_CATS,patternInfo,fibGeometry,fibConfig,drawingSegments,anchorPts};',
    sandbox);
  const X = sandbox.__x;
  const cats = X.TOOL_CATS.map(c => c[0]);
  assert.strictEqual(cats.join(','), 'cursorCat,lines,fib,patterns,shapes,annotate');
  const fibIds = X.TOOL_CATS.find(c => c[0] === 'fib')[2];
  assert.strictEqual(fibIds.join(','), 'fib,fib_ext,fib_expansion,fib_trend,fib_fan,fib_arcs,fib_circles,fib_time,fib_channel');
  const patIds = X.TOOL_CATS.find(c => c[0] === 'patterns')[2];
  assert.strictEqual(patIds.length, 15);
  ['angle', 'cross', 'brush', 'highlighter', 'arrow_up', 'arrow_down',
   'path', 'curve', 'extended', 'triangle'].forEach(id =>
    assert.ok(X.TOOL_DEFS[id], 'faltou ferramenta ' + id));
  const P = (i, price) => ({ t: T0 + i * DAY, p: price });
  const samples = {
    pat_hs: [P(0, 105), P(2, 115), P(4, 106), P(0, 100), P(5, 100)],
    pat_ihs: [P(0, 95), P(2, 85), P(4, 94), P(0, 100), P(5, 100)],
    pat_double_top: [P(0, 95), P(1, 110), P(2, 100), P(3, 110)],
    pat_double_bottom: [P(0, 105), P(1, 90), P(2, 100), P(3, 90)],
    pat_tri_asc: [P(0, 92), P(1, 110), P(2, 98), P(4, 110)],
    pat_tri_desc: [P(0, 108), P(1, 90), P(2, 102), P(4, 90)],
    pat_tri_sym: [P(0, 112), P(1, 88), P(2, 106), P(3, 94)],
    pat_wedge_up: [P(0, 90), P(1, 102), P(2, 98), P(3, 106)],
    pat_wedge_down: [P(0, 110), P(1, 98), P(2, 102), P(3, 94)],
    pat_flag: [P(0, 90), P(2, 110), P(4, 108), P(4, 102)],
    pat_pennant: [P(0, 90), P(2, 110), P(4, 108), P(4, 102)],
    pat_rect: [P(0, 95), P(4, 105)],
    pat_channel: [P(0, 95), P(4, 105), P(0, 102)],
    pat_cup: [P(0, 110), P(2, 92), P(4, 110), P(5, 104), P(6, 110)],
    pat_cup_inv: [P(0, 90), P(2, 108), P(4, 90), P(5, 96), P(6, 90)]
  };
  patIds.forEach(id => {
    const d = { type: id, pts: samples[id] };
    assert.strictEqual(d.pts.length, X.TOOL_DEFS[id].points, id + ' pontos');
    const info = X.patternInfo(d);
    assert.ok(info.segs.length >= 2, id + ' sem geometria');
    assert.ok(info.labels.some(l => /não é previsão|Amplitude|Largura|Resistência|Borda|altura/.test(l.text)),
      id + ' sem alvo/amplitude rotulado');
    info.segs.forEach(sg => [sg.a, sg.b].forEach(q =>
      assert.ok(isFinite(q.x) && isFinite(q.y), id + ' coordenada não finita')));
    assert.ok(X.drawingSegments(d).length >= 2, id + ' sem hit-test');
    assert.strictEqual(X.anchorPts(d).length, d.pts.length, id + ' alças');
  });
  fibIds.forEach(id => {
    const n = X.TOOL_DEFS[id].points;
    const d = { type: id, pts: [P(0, 90), P(5, 110), P(7, 100)].slice(0, n) };
    const g = X.fibGeometry(d);
    assert.ok(g.segs.length >= 3, id + ' sem linhas');
    assert.ok(g.labels.length >= 3, id + ' sem rótulos');
    g.segs.forEach(sg => [sg.a, sg.b].forEach(q =>
      assert.ok(isFinite(q.x) && isFinite(q.y), id + ' coordenada não finita')));
    const cfg = X.fibConfig(d);
    assert.ok(cfg.levels.length >= 5 && cfg.showPrice && cfg.showPct, id + ' config');
    const custom = { ...d, config: { levels: [{ v: 0.5, on: true, color: '#ffffff' },
      { v: 0.618, on: false, color: '#000000' }], showPrice: false, showPct: true, extend: true } };
    assert.strictEqual(X.fibGeometry(custom).labels.length, 1, id + ' nível oculto');
  });
  assert.ok(!/\b(alert|confirm|prompt)\s*\(/.test(html), 'alert/confirm/prompt proibido');
});


test('gráfico pro: identificação automática de padrões (Investing)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const det = html.match(/\/\*PATTERN-DETECT-START\*\/([\s\S]*?)\/\*PATTERN-DETECT-END\*\//)[1];
  const tools = html.match(/\/\*DRAW-TOOLS-START\*\/([\s\S]*?)\/\*DRAW-TOOLS-END\*\//)[1];
  const sandbox = { ICONS: {}, console };
  const vm = require('vm');
  vm.createContext(sandbox);
  vm.runInContext(tools + '\n' + det + '\nthis.__d={detectPatterns,patternProjection,rankPatterns,TOOL_DEFS};', sandbox);
  const { detectPatterns, patternProjection, TOOL_DEFS } = sandbox.__d;
  const series = (wp, step = 8, tail = 10) => {
    const closes = [];
    for (let s = 0; s < wp.length - 1; s++)
      for (let j = 0; j < step; j++) closes.push(wp[s] + (wp[s + 1] - wp[s]) * j / step);
    closes.push(wp[wp.length - 1]);
    for (let j = 0; j < tail; j++) closes.push(wp[wp.length - 1]);
    return closes.map((c, i) => ({ t: T0 + i * DAY, o: i ? closes[i - 1] : c,
      h: Math.max(c, i ? closes[i - 1] : c) + 0.04,
      l: Math.min(c, i ? closes[i - 1] : c) - 0.04, c, v: 1000 }));
  };
  const cases = {
    pat_hs: [100, 108, 102, 114, 102, 108, 100],
    pat_ihs: [114, 106, 112, 100, 112, 106, 114],
    pat_double_top: [96, 100, 112, 103, 112, 104, 102],
    pat_double_bottom: [116, 112, 100, 109, 100, 108, 110],
    pat_tri_asc: [100, 112, 104, 112, 108, 112, 110],
    pat_tri_desc: [112, 100, 108, 100, 104, 100, 102],
    pat_tri_sym: [114, 98, 110, 102, 107, 105],
    pat_wedge_up: [96, 104, 100, 107, 103, 109, 106],
    pat_wedge_down: [114, 106, 110, 103, 107, 101, 104],
    pat_flag: [92, 104, 112, 110, 111, 109.5, 110.5],
    pat_pennant: [92, 104, 112, 108, 111, 109.5, 110.3],
    pat_rect: [104, 110, 104, 110, 104, 110, 105],
    pat_channel: [96, 102, 99, 106, 103, 110, 107, 114, 111],
    pat_cup: [104, 112, 104, 98, 96, 98, 104, 112, 108, 112, 113],
    pat_cup_inv: [104, 96, 104, 110, 112, 110, 104, 96, 100, 96, 95]
  };
  Object.entries(cases).forEach(([type, wp]) => {
    const r = detectPatterns(series(wp));
    assert.ok(r.patterns.some(p => p.type === type),
      type + ' não identificado; achou: ' + r.patterns.map(p => p.type).join(','));
    r.patterns.forEach(p => {
      assert.strictEqual(p.pts.length, TOOL_DEFS[p.type].points, p.type + ' pontos p/ desenho manual');
      assert.ok(p.score >= 58 && p.score <= 100, p.type + ' nota fora da faixa');
      assert.ok(['formando', 'rompido', 'invalidado'].includes(p.status), p.type + ' status');
      assert.ok(p.confirmedIdx >= p.endIdx, p.type + ' confirmado antes de existir');
      p.pts.forEach(q => assert.ok(isFinite(q.t) && isFinite(q.p), p.type + ' ponto não finito'));
    });
    // ordenado por relevância; invalidado nunca é o destaque se houver outro
    const rel = r.patterns.map(p => (p.status === 'invalidado' ? -1 : 0) * 1000 + p.relevance);
    assert.strictEqual(rel.join(','), [...rel].sort((a, b) => b - a).join(','), 'ordenado por relevância');
    if (r.patterns.some(p => p.status !== 'invalidado'))
      assert.notStrictEqual(r.patterns[0].status, 'invalidado', 'destaque não pode ser invalidado');
    // projeção futura: caminho além do último candle até o alvo geométrico
    r.patterns.forEach(p => {
      const bars = series(wp), pr = p.projection;
      assert.ok(pr, p.type + ' sem projeção');
      assert.ok(pr.horizon >= 8 && pr.horizon <= 80, p.type + ' horizonte');
      assert.ok(pr.endIdx > bars.length - 1, p.type + ' projeção não vai ao futuro');
      assert.ok(pr.confirmPath.some(q => q.i > bars.length - 1), p.type + ' caminho sem futuro');
      assert.strictEqual(pr.confirmPath[pr.confirmPath.length - 1].p, pr.target, p.type + ' caminho termina no alvo');
      assert.ok(pr.failPath.some(q => q.i > bars.length - 1), p.type + ' cenário de falha sem futuro');
      [pr.trigger, pr.target, pr.invalidation].forEach(v =>
        assert.ok(isFinite(v), p.type + ' nível não finito'));
      assert.ok(pr.missing && pr.missing.length > 10, p.type + ' falta o que falta p/ confirmar');
      const direct = patternProjection(p, bars, r.atr);
      assert.strictEqual(direct.target, pr.target, p.type + ' projeção determinística');
    });
  });
  // série plana: nenhum padrão forçado
  const flat = Array.from({ length: 120 }, (_, i) =>
    ({ t: T0 + i * DAY, o: 100, h: 100.1, l: 99.9, c: 100, v: 1000 }));
  assert.strictEqual(detectPatterns(flat).patterns.length, 0, 'plano não pode gerar padrão');
  // sem look-ahead: cortando logo após o ombro direito (antes da confirmação
  // de 3 candles), o OCO completo não pode aparecer
  const hs = series(cases.pat_hs);
  const cut = hs.slice(0, 44); // ombro direito ~candle 40, sem confirmação cheia do rompimento
  const early = detectPatterns(cut).patterns.filter(p => p.type === 'pat_hs');
  early.forEach(p => assert.ok(p.confirmedIdx < cut.length, 'padrão confirmado no futuro'));
  // smoke com dados reais do snapshot do gráfico pro
  const proPath = path.join(__dirname, '..', 'data-pro', 'PETR4.json');
  if (fs.existsSync(proPath)) {
    const data = JSON.parse(fs.readFileSync(proPath, 'utf8'));
    ['15m', '30m', '60m', '1d'].forEach(tf => {
      const bars = data.series[tf].map(a => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] }));
      const r = detectPatterns(bars);
      assert.ok(r.windowEnd - r.windowStart + 1 <= 240, tf + ' janela declarada');
      r.patterns.forEach(p => {
        assert.strictEqual(p.pts.length, TOOL_DEFS[p.type].points, tf + ' ' + p.type);
        assert.ok(isFinite(p.boundary), tf + ' ' + p.type + ' fronteira');
        assert.ok(p.projection.endIdx > bars.length - 1, tf + ' ' + p.type + ' projeção futura');
        assert.ok(p.relevance >= 0 && p.relevance <= 100, tf + ' ' + p.type + ' relevância');
      });
      if (r.patterns.some(p => p.status !== 'invalidado'))
        assert.notStrictEqual(r.patterns[0].status, 'invalidado', tf + ' destaque invalidado');
      console.log('    PETR4', tf, r.patterns.length, 'padrões; destaque:',
        r.patterns[0] ? r.patterns[0].type + ' rel=' + r.patterns[0].relevance + ' ' +
          r.patterns[0].status + ' gatilho=' + r.patterns[0].projection.trigger.toFixed(2) +
          ' alvo=' + r.patterns[0].projection.target.toFixed(2) +
          ' inval=' + r.patterns[0].projection.invalidation.toFixed(2) +
          ' horizonte=' + r.patterns[0].projection.horizon : 'nenhum');
    });
  }
  // comportamento na UI: clique em Padrões identifica antes do manual
  assert.ok(html.includes('data-patterns="1"'), 'botão Padrões dedicado');
  assert.ok(html.includes('openPatterns'), 'clique abre identificação');
  assert.ok(html.includes('Desenhar padrão manual'), 'manual continua acessível');
  assert.ok(html.includes('não é probabilidade de lucro'), 'nota declarada');
  assert.ok(html.includes('refreshPatternScan'), 'recalcula ao trocar papel/TF');
  assert.ok(html.includes('MAIS RELEVANTE'), 'destaque automático do mais relevante');
  assert.ok(html.includes('drawPatternProjection'), 'formação sombreada + projeção no gráfico');
  assert.ok(html.includes('não é garantia nem previsão certa'), 'projeção rotulada');
  assert.ok(html.includes('pat_cup_inv'), 'xícara com alça invertida');
});

test('gráfico pro: menu Estratégias ao lado de Indicadores, coloração e execução armada', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const indPos = html.indexOf('id="indTopBtn"'), stratPos = html.indexOf('id="stratTopBtn"');
  assert.ok(indPos > 0 && stratPos > indPos && stratPos - indPos < 400, 'Estratégias ao lado de Indicadores');
  assert.ok(html.includes('js/strategies.js') && html.includes('js/engine.js'), 'reutiliza pool e motor');
  assert.ok(html.includes('Coloração (só colore)') && html.includes('Execução paper (armar)'), 'modos na configuração');
  assert.ok(html.includes('ARMADA') && html.includes('Desarmar todas'), 'estado armado e desarmar');
  assert.ok(html.includes('não envia ordem real') && html.includes('não é streaming'), 'paper/snapshot declarados');
  const mod = html.match(/\/\*STRAT-START\*\/([\s\S]*?)\/\*STRAT-END\*\//)[1];
  const petr = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data-pro', 'PETR4.json'), 'utf8'));
  const bars = petr.series['60m'].map(a => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] }));
  const store = {};
  const sandbox = {
    console, LabStrategies: Str, LabEngine: Eng,
    TFS: [['15m','15m'],['30m','30m'],['60m','60m'],['1d','1D'],['1wk','1S']],
    state: { ticker: 'PETR4', tf: '60m', bars, stratInstances: [], stratResults: {}, stratLog: [], stratSeen: {} },
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    escHtml: x => String(x), fmt: (v, d = 2) => Number(v).toFixed(d),
    fmtDate: t => new Date(t * 1000).toISOString(), fmtFull: t => new Date(t * 1000).toISOString(),
    $: () => null, geom: { plotW: 800 }, ctx: { save(){}, restore(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, closePath(){}, fillText(){}, setLineDash(){} }
  };
  const vm = require('vm');
  vm.createContext(sandbox);
  vm.runInContext(mod, sandbox);
  const all = sandbox.allStrategies();
  assert.strictEqual(all.length, 19, '12 do pool + 7 clássicas');
  assert.ok(all.some(x => x.id === 'padroes60' && x.status === 'aprovada'));
  assert.ok(all.some(x => x.id === 'crisp123' && x.status === 'reprovada'));
  // todas rodam no snapshot real sem NaN
  all.forEach(def => {
    const inst = sandbox.makeStrat(def.id);
    sandbox.state.stratInstances = [inst];
    sandbox.computeStrategies();
    const r = sandbox.state.stratResults[inst.uid];
    assert.ok(r && isFinite(r.metrics.netR), def.id + ' netR finito');
    r.trades.forEach(t => assert.ok(isFinite(t.netR) && t.entryIdx > t.signalIdx, def.id));
  });
  // coloração: candle dentro de operação ganha a cor da instância
  const inst = sandbox.makeStrat('padroes60'); inst.color = '#FFD166';
  sandbox.state.stratInstances = [inst];
  sandbox.computeStrategies();
  const trades = sandbox.state.stratResults[inst.uid].trades;
  if (trades.length) assert.strictEqual(sandbox.stratColorAt(trades[0].entryIdx), '#FFD166');
  // execução armada: sinal recente gera evento no log uma única vez
  const exec = sandbox.makeStrat('classic_ema_cross');
  exec.mode = 'exec'; exec.armed = true; exec.sound = false;
  sandbox.state.stratInstances = [exec];
  const last = bars.length - 1;
  sandbox.state.stratResults = { [exec.uid]: { trades: [{
    signalIdx: last - 1, entryIdx: last, exitIdx: last, signalTime: bars[last - 1].t,
    side: 1, entry: bars[last].o, stop: bars[last].o * 0.98, target: bars[last].o * 1.04,
    exit: bars[last].c, reason: 'fim', note: 'teste', netR: 0, costR: 0.01, open: true }] } };
  sandbox.checkArmedSignals();
  assert.strictEqual(sandbox.state.stratLog.length, 1, 'evento paper registrado');
  sandbox.checkArmedSignals();
  assert.strictEqual(sandbox.state.stratLog.length, 1, 'sem duplicar evento');
  console.log('    estratégias no gráfico:', all.length, '| padroes60 PETR4 60m:',
    trades.length, 'ops');
});



test('gráfico pro: manipulação desktop (pan, escalas, painéis inferiores, objetos)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const core = html.match(/\/\*DRAG-CORE-START\*\/([\s\S]*?)\/\*DRAG-CORE-END\*\//)[1];
  const vm = require('vm');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(core + ';this.DragCore=DragCore;', sandbox);
  const D = sandbox.DragCore;
  // pan contínuo: meio candle de arrasto move meia janela (sem quantizar)
  assert.strictEqual(D.panEnd(120, 5, 10, 20, 200), 119.5);
  assert.strictEqual(D.panEnd(120, -30, 10, 20, 200), 123);
  assert.strictEqual(D.panEnd(25, 500, 10, 20, 200), 20);
  // zoom de tempo com limites
  assert.strictEqual(D.zoomCount(120, 0.5, 8, 900), 60);
  assert.strictEqual(D.zoomCount(10, 0.1, 8, 900), 8);
  // zoom vertical mantém o preço-âncora na mesma altura:
  // faixa antiga 20 (centro 100, 90-110), zoom x2 -> faixa 10; âncora 108
  // estava a 90% da faixa e continua a 90% (99-109) -> centro 104
  const pz = D.priceZoom(1, 100, 108, 2);
  assert.strictEqual(pz.zoom, 2);
  assert.ok(Math.abs(pz.center - 104) < 1e-9, 'centro ' + pz.center);
  assert.ok(D.priceZoom(10, 100, 100, 10).zoom <= 12, 'zoom vertical limitado');
  // layout dos painéis inferiores: altura pedida, minimizado e encolhimento
  const lay = D.subLayout(
    [{ uid: 'a', h: 150 }, { uid: 'b', h: 100 }, { uid: 'c', min: true }], 400, 100);
  assert.deepStrictEqual(lay.map(x => x.h), [150, 100, 28]);
  assert.deepStrictEqual(lay.map(x => x.top), [0, 150, 250]);
  const squeezed = D.subLayout([{ uid: 'a', h: 300 }, { uid: 'b', h: 300 }], 300, 100);
  assert.ok(squeezed.reduce((acc, x) => acc + x.h, 0) <= 300 + 2,
    'painéis encolhem para caber');
  assert.ok(squeezed.every(x => x.h >= 44), 'altura mínima do painel');
  // reordenação por arrasto do título
  assert.deepStrictEqual(D.reorder(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepStrictEqual(D.reorder(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepStrictEqual(D.reorder(['a', 'b'], 'x', 0), ['a', 'b']);
  // hit de etiqueta (medida/padrão) com tolerância, última por cima vence
  const rects = [{ kind: 'drawing', index: 0, x: 10, y: 10, w: 80, h: 22 },
                 { kind: 'drawing', index: 1, x: 40, y: 14, w: 80, h: 22 }];
  assert.strictEqual(D.labelHit({ x: 50, y: 20 }, rects, 4).index, 1);
  assert.strictEqual(D.labelHit({ x: 15, y: 15 }, rects, 4).index, 0);
  assert.strictEqual(D.labelHit({ x: 300, y: 300 }, rects, 4), null);
  // anti-colisão de etiquetas do padrão: gatilho/alvo/invalidação/
  // projeção/nome desejados sobrepostos (caso da captura) não embaralham
  const specs = [
    { id: 'name', x: 180, y: 190, w: 150, h: 22 },
    { id: 'trigger', x: 300, y: 150, w: 110, h: 22 },
    { id: 'target', x: 430, y: 210, w: 170, h: 22 },
    { id: 'invalidation', x: 310, y: 110, w: 150, h: 22 },
    { id: 'horizon', x: 320, y: 150, w: 160, h: 20 }
  ];
  const placed = D.placeLabels(specs, { x: 4, y: 4, w: 592, h: 292 }, 6);
  assert.strictEqual(placed.length, 5);
  for (let i = 0; i < placed.length; i++) {
    const r = placed[i];
    assert.ok(r.x >= 4 && r.y >= 4 && r.x + r.w <= 596 && r.y + r.h <= 296,
      r.id + ' fora dos limites');
    for (let j = i + 1; j < placed.length; j++) {
      const q = placed[j];
      const overlap = r.x < q.x + q.w + 6 && r.x + r.w + 6 > q.x &&
        r.y < q.y + q.h + 6 && r.y + r.h + 6 > q.y;
      assert.ok(!overlap, r.id + ' sobrepõe ' + q.id);
    }
  }
  // prioridade: primeira etiqueta fica onde foi pedida
  assert.deepStrictEqual([placed[0].x, placed[0].y], [180, 190]);
  // tudo no mesmo ponto e perto da borda: separa e mantém dentro
  const pile = D.placeLabels(
    specs.map(sp => ({ ...sp, x: 560, y: 280 })), { x: 4, y: 4, w: 592, h: 292 }, 6);
  for (let i = 0; i < pile.length; i++)
    for (let j = i + 1; j < pile.length; j++) {
      const r = pile[i], q = pile[j];
      assert.ok(!(r.x < q.x + q.w && r.x + r.w > q.x &&
        r.y < q.y + q.h && r.y + r.h > q.y), 'pilha sobrepõe ' + r.id + '/' + q.id);
    }
  ['placeLabels', 'patternLabelRects', 'patternLabelOffsets', 'setPatternLabelOff']
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
  // limiar de arrasto: clique não vira pan; toque exige mais movimento
  assert.strictEqual(D.passedThreshold(1, 1, 'mouse'), false);
  assert.strictEqual(D.passedThreshold(4, 0, 'mouse'), true);
  assert.strictEqual(D.passedThreshold(4, 0, 'touch'), false);
  assert.strictEqual(D.passedThreshold(7, 0, 'touch'), true);
  // estrutura da manipulação na página
  ['subControls', 'sub-divider', 'sub-head', 'sub-scale', 'syncSubControls',
   'buildSubPaneEl', 'paneHeight', 'paneMin', 'paneZoom', 'priceAxis',
   'timeAxis', 'resetChartView', 'bindLegendDrag', 'bindDeskPanels',
   'makeMenuDraggable', 'resize-h', 'labelOffset', 'patternLabelOffset',
   'idxFloatOfTime', 'setPointerCapture', 'touch-action:none']
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
  assert.ok(!html.includes("pointer-events:none;max-width:calc(100% - 96px)"),
    'legenda não pode bloquear nem ser estática');
  console.log('    drag core: pan/zoom/escalas/painéis/etiquetas ok');
});



test('gráfico pro: Delete/lixeira exclui qualquer elemento selecionado e desfazer restaura', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const core = html.match(/\/\*SEL-DELETE-START\*\/([\s\S]*?)\/\*SEL-DELETE-END\*\//)[1];
  const hit = html.match(/\/\*HIT-ELEMENT-START\*\/([\s\S]*?)\/\*HIT-ELEMENT-END\*\//)[1];
  const vm = require('vm');
  const bars = Array.from({ length: 30 }, (_, i) =>
    bar(T0 + i * DAY, 100 + i, 102 + i, 98 + i, 101 + i));
  const pat = { type: 'pat_double_top', name: 'Topo duplo', startIdx: 2, endIdx: 12,
    pts: [{ t: bars[2].t, p: 110 }, { t: bars[5].t, p: 120 },
          { t: bars[8].t, p: 112 }, { t: bars[12].t, p: 120 }] };
  const sandbox = {
    console,
    document: { getElementById: () => null },
    DRAW_LABEL: { fib: 'Fibonacci — Retração', measure: 'Medida', text: 'Texto',
      pat_hs: 'Padrão — Ombro-cabeça-ombro', trend: 'Linha de tendência' },
    IND_TYPES: { ema: { overlay: true }, rsi: { overlay: false }, vol: { overlay: false } },
    IND_CALC: { i1: { lines: [{ arr: bars.map((b, i) => 100 + i) }] } },
    DragCore: { labelHit: (pos, rects, tol = 4) => {
      for (let i = rects.length - 1; i >= 0; i--) { const r = rects[i];
        if (pos.x >= r.x - tol && pos.x <= r.x + r.w + tol &&
            pos.y >= r.y - tol && pos.y <= r.y + r.h + tol) return r; }
      return null; } },
    distSeg: (pos, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      let t = L2 ? ((pos.x - a.x) * dx + (pos.y - a.y) * dy) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(pos.x - (a.x + t * dx), pos.y - (a.y + t * dy)); },
    pointInPolygon: (pos, pts) => {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
        if (((yi > pos.y) !== (yj > pos.y)) &&
            (pos.x < (xj - xi) * (pos.y - yi) / (yj - yi) + xi)) inside = !inside;
      }
      return inside; },
    indLabel: inst => inst.type.toUpperCase() + ' ' + (inst.params.period || ''),
    stratDef: id => ({ id, name: 'Estratégia ' + id }),
    stratCovers: (inst, i) => {
      const r = sandbox.state.stratResults[inst.uid];
      return !!(r && r.trades.some(t => i >= t.entryIdx && i <= t.exitIdx)); },
    saveDrawings() {}, saveIndInstances() {}, saveStratInstances() {},
    computeIndicators() {}, computeStrategies() {}, renderCompareTag() {},
    buildControls() {}, draw() {}, updateToolHint() {}, cancelPending() {},
    geom: { start: 0, end: 30, plotW: 600, priceH: 300, mainH: 340,
      X: i => i * 20, Y: p => 300 - (p - 90) * 5,
      idxAt: x => Math.max(0, Math.min(29, Math.round(x / 20))),
      subPanes: [{ uid: 'i2', top: 362, h: 90 }],
      comparePts: [{ x: 0, y: 250 }, { x: 580, y: 60 }],
      compareLabelRect: { x: 4, y: 4, w: 90, h: 20 },
      patternLabelRect: { x: 200, y: 260, w: 110, h: 22 },
      patternHit: { outline: [{ x: 40, y: 200 }, { x: 110, y: 80 },
          { x: 180, y: 200 }, { x: 180, y: 240 }, { x: 40, y: 240 }],
        triggerY: 200, paths: [[{ x: 180, y: 200 }, { x: 420, y: 40 }]] } },
    state: {
      ticker: 'PETR4', tf: '60m', bars, pending: null, confirmClear: false,
      hideDrawings: false, selDraw: -1, selEl: null, undoStack: [],
      drawings: [
        { type: 'fib', pts: [{ t: bars[1].t, p: 100 }, { t: bars[9].t, p: 120 }] },
        { type: 'measure', pts: [{ t: bars[2].t, p: 100 }, { t: bars[8].t, p: 115 }] },
        { type: 'text', pts: [{ t: bars[3].t, p: 110 }], text: 'Oi' },
        { type: 'pat_hs', pts: pat.pts }
      ],
      indInstances: [
        { uid: 'i1', type: 'ema', params: { period: 21 }, visible: true },
        { uid: 'i2', type: 'rsi', params: { period: 14 }, visible: true },
        { uid: 'i3', type: 'vol', params: { ma: 20 }, visible: true }
      ],
      stratInstances: [{ uid: 's1', stratId: 'flowia', visible: true, mode: 'color' }],
      stratResults: { s1: { trades: [{ entryIdx: 10, exitIdx: 14, open: false, side: 1 }] } },
      patternScan: { patterns: [pat] }, patternSel: 0, patternDismissed: {},
      compare: { ticker: 'VALE3', mode: 'pct', map: { 1: 60 } },
      configUid: null, stratConfigUid: null, panel: null
    }
  };
  sandbox.selectedPattern = () => {
    const st = sandbox.state;
    if (st.patternSel < 0) return null;
    const q = st.patternScan.patterns[st.patternSel];
    return st.patternDismissed[sandbox.patternKey(q)] ? null : q;
  };
  vm.createContext(sandbox);
  vm.runInContext(core + '\n' + hit, sandbox);
  const st = sandbox.state;

  // hit-test de cada tipo no canvas (JSON: objetos vêm de outro contexto VM)
  const hitJson = (pos) => JSON.parse(JSON.stringify(sandbox.hitElement(pos, 12)));
  assert.deepStrictEqual(hitJson({ x: 100, y: 300 - (105 - 90) * 5 }),
    { kind: 'indicator', uid: 'i1' }, 'linha EMA clicável');
  assert.deepStrictEqual(hitJson({ x: 100, y: 400 }),
    { kind: 'indicator', uid: 'i2' }, 'painel inferior clicável');
  assert.deepStrictEqual(hitJson({ x: 100, y: 320 }),
    { kind: 'indicator', uid: 'i3' }, 'volume clicável');
  assert.deepStrictEqual(hitJson({ x: 200, y: 222 }),
    { kind: 'strategy', uid: 's1' }, 'marcador da estratégia clicável');
  assert.deepStrictEqual(hitJson({ x: 150, y: 150 }),
    { kind: 'pattern' }, 'formação do padrão clicável');
  assert.deepStrictEqual(hitJson({ x: 500, y: 86 }),
    { kind: 'compare' }, 'linha de comparação clicável');

  const delUndo = (sel, gone, back, label) => {
    sandbox.selectElement(sel, { controls: false, draw: false });
    assert.strictEqual(sandbox.deleteSelectedElement(), true, label + ' deleta');
    assert.ok(gone(), label + ' saiu da tela');
    assert.strictEqual(st.selEl, null, label + ' limpa seleção');
    sandbox.undoDraw();
    assert.ok(back(), label + ' desfazer restaura');
  };
  // desenhos: Fibonacci, medida, texto e padrão manual
  delUndo({ kind: 'drawing', index: 0 },
    () => !st.drawings.some(d => d.type === 'fib'),
    () => st.drawings.some(d => d.type === 'fib'), 'Fibonacci');
  delUndo({ kind: 'drawing', index: 1 },
    () => !st.drawings.some(d => d.type === 'measure'),
    () => st.drawings.some(d => d.type === 'measure'), 'medida');
  delUndo({ kind: 'drawing', index: 2 },
    () => !st.drawings.some(d => d.type === 'text'),
    () => st.drawings.some(d => d.type === 'text'), 'texto');
  delUndo({ kind: 'drawing', index: 3 },
    () => !st.drawings.some(d => d.type === 'pat_hs'),
    () => st.drawings.some(d => d.type === 'pat_hs'), 'padrão manual');
  // indicador overlay, painel inferior e estratégia/colorização
  delUndo({ kind: 'indicator', uid: 'i1' },
    () => !st.indInstances.some(x => x.uid === 'i1'),
    () => st.indInstances.some(x => x.uid === 'i1'), 'indicador EMA');
  delUndo({ kind: 'indicator', uid: 'i2' },
    () => !st.indInstances.some(x => x.uid === 'i2'),
    () => st.indInstances.some(x => x.uid === 'i2'), 'painel RSI');
  delUndo({ kind: 'strategy', uid: 's1' },
    () => st.stratInstances.length === 0,
    () => st.stratInstances.length === 1, 'estratégia');
  // padrão identificado e comparação
  delUndo({ kind: 'pattern' },
    () => sandbox.selectedPattern() === null && st.patternSel === -1,
    () => sandbox.selectedPattern() === pat, 'padrão identificado');
  delUndo({ kind: 'compare' },
    () => st.compare === null,
    () => st.compare && st.compare.ticker === 'VALE3', 'comparação');

  // estrutura: lixeira contextual, Delete p/ qualquer seleção, guarda de digitação
  ['selTrash', 'deleteSelectedElement', 'data-sel-kind', 'data-ind-row',
   'data-strat-row', 'patDelete', 'legend-chip', 'patternDismissed']
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
  assert.ok(html.includes("e.key==='Delete'||e.key==='Backspace'"), 'Delete/Backspace');
  assert.ok(html.includes('isContentEditable'), 'não apaga digitando');
  assert.ok(!html.includes("state.selDraw>=0&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName))deleteDrawing"),
    'Delete não pode ser só de desenho');
});



test('gráfico pro: médias com cores distintas por período e tipo + migração', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const core = html.match(/\/\*IND-COLOR-START\*\/([\s\S]*?)\/\*IND-COLOR-END\*\//)[1];
  const vm = require('vm');
  const sandbox = { IND_TYPES: {
    ema: { overlay: true, color: '#FFD166' }, sma: { overlay: true, color: '#A78BFA' },
    wma: { overlay: true, color: '#FFD166' }, hma: { overlay: true, color: '#FB7185' },
    bb: { overlay: true, color: '#94A3B8' }, vwap: { overlay: true, color: '#22D3EE' },
    rsi: { overlay: false, color: '#c084fc' } } };
  vm.createContext(sandbox);
  vm.runInContext(core + ';this.maColor=maColor;this.nextIndColor=nextIndColor;' +
    'this.normalizeIndColors=normalizeIndColors;this.canonicalIndColor=canonicalIndColor;', sandbox);
  // períodos diferentes, cores diferentes; tipo diferente, cor diferente
  const emaPeriods = [5, 8, 9, 21, 50, 80, 200].map(p => sandbox.maColor('ema', p));
  assert.strictEqual(new Set(emaPeriods.map(c => c.toLowerCase())).size, emaPeriods.length,
    'EMA por período: ' + emaPeriods.join(','));
  const same21 = ['ema', 'sma', 'wma', 'hma'].map(t => sandbox.maColor(t, 21));
  assert.strictEqual(new Set(same21.map(c => c.toLowerCase())).size, 4,
    'médias 21 por tipo: ' + same21.join(','));
  assert.strictEqual(sandbox.maColor('ema', 8), '#FFD166');
  assert.strictEqual(sandbox.maColor('ema', 21), '#FF7A00');
  assert.strictEqual(sandbox.maColor('ema', 80), '#A78BFA');
  assert.strictEqual(sandbox.maColor('ema', 200), '#60A5FA');
  // adicionar com a cor canônica já em uso entra cor livre, nunca repetida
  const used = [{ uid: 'a', color: '#FF7A00' }, { uid: 'b', color: '#FFD166' }];
  const next = sandbox.nextIndColor('ema', { period: 21 }, used);
  assert.ok(!used.some(x => x.color.toLowerCase() === next.toLowerCase()), 'cor livre: ' + next);
  // migração: salvas todas com a cor padrão antiga viram distintas
  const saved = [
    { uid: 'i1', type: 'ema', params: { period: 8 }, color: '#FFD166' },
    { uid: 'i2', type: 'ema', params: { period: 21 }, color: '#FFD166' },
    { uid: 'i3', type: 'ema', params: { period: 80 }, color: '#FFD166' },
    { uid: 'i4', type: 'sma', params: { period: 200 }, color: '#f8fafc' },
    { uid: 'i5', type: 'bb', params: { period: 20 }, color: '#8A94A8' }];
  assert.strictEqual(sandbox.normalizeIndColors(saved), true);
  assert.strictEqual(new Set(saved.map(x => x.color.toLowerCase())).size, saved.length,
    'migradas distintas: ' + saved.map(x => x.color).join(','));
  assert.strictEqual(saved[1].color, '#FF7A00');
  assert.strictEqual(saved[2].color, '#A78BFA');
  // personalizada detectável é preservada, mesmo repetindo de propósito
  const custom = [
    { uid: 'c1', type: 'ema', params: { period: 8 }, color: '#123456' },
    { uid: 'c2', type: 'ema', params: { period: 21 }, color: '#123456', colorCustom: true },
    { uid: 'c3', type: 'ema', params: { period: 50 }, color: '#654321' }];
  sandbox.normalizeIndColors(custom);
  assert.deepStrictEqual(custom.map(x => x.color), ['#123456', '#123456', '#654321']);
  // estrutura: legenda com amostra de cor + nome/período, migração no load/layout
  ['normalizeIndColors(state.indInstances)', 'colorCustom', 'nextIndColor(type,pr,state.indInstances)',
   "width:14px;height:3px;background:'+inst.color"]
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
  assert.ok(!html.includes('.slice(0,6).forEach(inst=>'), 'legenda mostra todos os indicadores');
  console.log('    EMA 8/21/80/200:', [8, 21, 80, 200].map(p => sandbox.maColor('ema', p)).join(' '));
});



test('gráfico pro: cor aplicada pinta a linha (config -> render, sem caminho acumulado)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const core = html.match(/\/\*IND-COLOR-START\*\/([\s\S]*?)\/\*IND-COLOR-END\*\//)[1];
  const vm = require('vm');
  const sandbox = { IND_TYPES: {
    ema: { overlay: true, color: '#FFD166' }, bb: { overlay: true, color: '#94A3B8' },
    stoch: { overlay: false, color: '#38BDF8' } } };
  vm.createContext(sandbox);
  vm.runInContext(core + ';this.indLineColor=indLineColor;' +
    'this.strokeIndLine=strokeIndLine;this.normalizeIndColors=normalizeIndColors;', sandbox);
  // cor personalizada manda em todas as linhas, inclusive secundária com cor própria
  const inst = { type: 'stoch', params: {}, color: '#FF00AA', colorCustom: true };
  assert.strictEqual(sandbox.indLineColor(inst, { color: '#FF7A00' }), '#FF00AA');
  assert.strictEqual(sandbox.indLineColor(inst, {}), '#FF00AA');
  // sem personalização, secundária mantém distinção e principal usa a da instância
  const plain = { type: 'stoch', params: {}, color: '#38BDF8', colorCustom: false };
  assert.strictEqual(sandbox.indLineColor(plain, { color: '#FF7A00' }), '#FF7A00');
  assert.strictEqual(sandbox.indLineColor(plain, {}), '#38BDF8');
  // canvas falso: cada stroke carrega SÓ os pontos da própria linha, na cor exata.
  // (bug antigo: sem beginPath, a última cor redesenhava todas as médias)
  const strokes = [];
  let curPath = [];
  const ctx = { strokeStyle: null, lineWidth: 1, globalAlpha: 0.3,
    save() {}, restore() {}, setLineDash() {},
    beginPath() { curPath = []; },
    moveTo(x, y) { curPath.push([x, y]); }, lineTo(x, y) { curPath.push([x, y]); },
    stroke() { strokes.push({ color: this.strokeStyle, alpha: this.globalAlpha, pts: curPath.slice() }); } };
  const X = i => i * 10, Y = v => 100 - v;
  sandbox.strokeIndLine(ctx, [1, 2, 3], X, Y, 0, 3, '#FF00AA', 2, null);   // média customizada
  sandbox.strokeIndLine(ctx, [5, 6, 7], X, Y, 0, 3, '#FF7A00', 1.4, null); // outra média
  sandbox.strokeIndLine(ctx, [9, 9, 9], X, Y, 0, 3, '#94A3B8', 1.4, null); // Bollinger neutro por último
  assert.deepStrictEqual(strokes.map(x => x.color), ['#FF00AA', '#FF7A00', '#94A3B8']);
  assert.deepStrictEqual(strokes.map(x => x.pts.length), [3, 3, 3],
    'nenhum stroke redesenha caminho anterior');
  assert.ok(strokes.every(x => x.alpha === 1), 'alpha resetado na linha');
  // migração nunca sobrescreve cor personalizada, mesmo sendo cor padrão antiga
  const saved = [
    { uid: 'a', type: 'ema', params: { period: 21 }, color: '#94A3B8', colorCustom: true },
    { uid: 'b', type: 'bb', params: { period: 20 }, color: '#94A3B8' }];
  sandbox.normalizeIndColors(saved);
  assert.strictEqual(saved[0].color, '#94A3B8', 'custom preservada na migração');
  // estrutura: overlay depois dos candles, prévia ao vivo, painel inferior no mesmo caminho
  assert.ok(html.indexOf('drawOverlayIndicators();') >
    html.indexOf('drawStrategyMarks(start,end,X,Y,bw);'), 'indicadores por cima dos candles');
  ["$('cfgColor').oninput", 'colorTouched', 'indLineColor(inst,ln)',
   'strokeIndLine(ctx,ln.arr,X,Yv,start,end'].forEach(tok =>
    assert.ok(html.includes(tok), 'faltou ' + tok));
});



test('gráfico pro: atualização automática (parse Yahoo, proxies, mescla sem duplicar)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const core = html.match(/\/\*LIVE-CORE-START\*\/([\s\S]*?)\/\*LIVE-CORE-END\*\//)[1];
  const vm = require('vm'); const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(core + ';this.parseYahooChart=parseYahooChart;this.mergeBars=mergeBars;' +
    'this.liveProxyUrls=liveProxyUrls;this.yahooChartUrl=yahooChartUrl;this.liveRoutes=liveRoutes;this.parseBrapi=parseBrapi;', sandbox);
  const yahoo = { chart: { result: [{ meta: { symbol: 'PETR4.SA', regularMarketPrice: 41 },
    timestamp: [1000, 1900, 2800, 3700],
    indicators: { quote: [{ open: [40, 40.5, null, 41], high: [40.4, 40.9, 41, 41.2],
      low: [39.9, 40.4, 40.8, 40.9], close: [40.3, 40.8, 40.9, 41.1],
      volume: [10, 20, 30, null] }] } }] } };
  const parsed = sandbox.parseYahooChart(yahoo);
  assert.strictEqual(parsed.symbol, 'PETR4.SA');
  assert.strictEqual(parsed.bars.length, 3, 'candle com null descartado');
  assert.strictEqual(parsed.bars[2].v, 0);
  // embrulho do allorigins /get
  assert.strictEqual(sandbox.parseYahooChart({ contents: JSON.stringify(yahoo) }).bars.length, 3);
  assert.strictEqual(sandbox.parseYahooChart({ chart: { result: null } }), null);
  // mescla: atualiza último parcial, adiciona novo, não duplica
  const old = [{ t: 1000, o: 40, h: 40.4, l: 39.9, c: 40.3, v: 10 },
               { t: 1900, o: 40.5, h: 40.8, l: 40.4, c: 40.6, v: 15 }];
  const m = sandbox.mergeBars(old, parsed.bars, 2);
  assert.strictEqual(m.bars.map(b => b.t).join(','), '1000,1900,3700');
  assert.strictEqual(m.bars[1].c, 40.8, 'candle parcial atualizado');
  assert.strictEqual(m.added, 1); assert.strictEqual(m.updated, 1);
  assert.strictEqual(m.viewEnd, 3, 'vista no fim acompanha candle novo');
  // vista no histórico não pula quando entra candle novo no fim
  const m2 = sandbox.mergeBars(old.concat([{ t: 2800, o: 1, h: 1, l: 1, c: 1, v: 1 }]),
    [{ t: 3700, o: 41, h: 41.2, l: 40.9, c: 41.1, v: 0 }], 1.5);
  assert.strictEqual(m2.viewEnd, 1.5);
  // rotas: worker próprio tem prioridade quando configurado
  const inner = sandbox.yahooChartUrl('PETR4', '15m');
  assert.ok(inner.includes('PETR4.SA') && inner.includes('interval=15m'));
  const routes = sandbox.liveProxyUrls(inner, 'https://meu-worker.workers.dev/');
  assert.strictEqual(routes[0].name, 'worker');
  assert.ok(routes.some(r => r.name === 'allorigins'));
  // rotas mortas removidas (codetabs 521, corsproxy.io 401 em 22/12/2026)
  assert.ok(!routes.some(r => r.name === 'codetabs' || r.name === 'corsproxy'));
  // sem worker, corsproxy.link (200 ACAO:* testado) é a primeira rota
  assert.strictEqual(sandbox.liveRoutes('WEGE3', '60m', '')[0].name, 'corsproxy.link');
  // brapi só para papéis liberados sem token
  assert.ok(sandbox.liveRoutes('PETR4', '15m', '').some(r => r.name === 'brapi'));
  assert.ok(!sandbox.liveRoutes('WEGE3', '15m', '').some(r => r.name === 'brapi'));
  const bp = sandbox.parseBrapi({ results: [{ symbol: 'PETR4',
    historicalDataPrice: [{ date: 1000, open: 40, high: 40.4, low: 39.9, close: 40.3, volume: 10 }] }] });
  assert.strictEqual(bp.bars.length, 1); assert.strictEqual(bp.bars[0].c, 40.3);
  // corrida paralela + retry + erro real + SW forçado
  ['Promise.any', 'raceOnce', 'SKIP_WAITING', 'controllerchange', 'falhou: ']
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
  // estrutura: polling, pausa em aba oculta, uma requisição por vez, selo
  ['refreshLive', 'scheduleLive', 'visibilitychange', 'liveInterval',
   'AO VIVO · DELAY ~15 MIN', 'SNAPSHOT · DELAY ~15 MIN', 'LIVE_WORKER_URL']
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
});


test('gráfico pro: contador do relógio do candle (pregão B3)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  const core = html.match(/\/\*CANDLE-CLOCK-START\*\/([\s\S]*?)\/\*CANDLE-CLOCK-END\*\//)[1];
  const vm = require('vm');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(core + ';this.CandleClock=CandleClock;', sandbox);
  const C = sandbox.CandleClock;
  const sp = (y, m, d, h, min, sec) =>
    C.epochSp(y, m, d, h, min) + (sec || 0) * 1000;
  // terça 22/12/2026 14:27:30 SP, pregão aberto
  const now = sp(2026, 12, 22, 14, 27, 30);
  assert.strictEqual(C.info('15m', now).status, 'open');
  assert.strictEqual(C.info('15m', now).remainSec, 150, '15m fecha 14:30');
  assert.strictEqual(C.info('30m', now).remainSec, 150, '30m fecha 14:30');
  assert.strictEqual(C.info('60m', now).remainSec, 1950, '60m fecha 15:00');
  assert.strictEqual(C.info('1d', now).remainSec, 9150, 'dia fecha 17:00');
  // semana: 24 e 25/12 sem pregão -> fecha qua 23/12 17:00
  assert.strictEqual(C.info('1wk', now).remainSec, 86400 + 9150);
  assert.strictEqual(C.label(C.info('15m', now)).chip,
    '⏱ 02:30 p/ fechar o candle 15m');
  assert.strictEqual(C.label(C.info('1wk', now)).tag, '1d 02:32');
  // antes da abertura: fechado, abre em 1h
  const pre = C.info('15m', sp(2026, 12, 23, 9, 0));
  assert.strictEqual(pre.status, 'closed');
  assert.strictEqual(pre.remainSec, 3600);
  assert.strictEqual(C.label(pre).tag, 'fechado');
  // depois do fechamento qua 23/12: só reabre seg 28/12 (24/25 feriado, fds)
  const pos = C.info('60m', sp(2026, 12, 23, 17, 30));
  assert.strictEqual(pos.status, 'closed');
  assert.strictEqual(pos.target, sp(2026, 12, 28, 10, 0));
  // sábado e feriado: fechado
  assert.strictEqual(C.info('15m', sp(2026, 12, 26, 12, 0)).status, 'closed');
  assert.strictEqual(C.info('1d', sp(2026, 12, 25, 12, 0)).status, 'closed');
  assert.strictEqual(C.info('1wk', sp(2026, 12, 26, 12, 0)).target,
    sp(2026, 12, 28, 10, 0), 'semana nova só abre segunda');
  // noite de dia útil: semana em formação, mercado fechado
  const noite = C.info('1wk', sp(2026, 12, 22, 20, 0));
  assert.strictEqual(noite.status, 'week');
  assert.ok(C.label(noite).chip.startsWith('mercado fechado'));
  // Quarta de Cinzas 18/02/2026 abre 13h; Carnaval 17/02 fechado
  assert.strictEqual(C.info('15m', sp(2026, 2, 18, 12, 0)).remainSec, 3600);
  assert.strictEqual(C.info('15m', sp(2026, 2, 18, 13, 5)).status, 'open');
  assert.strictEqual(C.info('15m', sp(2026, 2, 17, 12, 0)).status, 'closed');
  // formato
  assert.strictEqual(C.fmtDur(59), '00:59');
  assert.strictEqual(C.fmtDur(3661), '01:01:01');
  assert.strictEqual(C.fmtDur(90061), '1d 01:01:01');
  assert.strictEqual(C.fmtDur(90061, true), '1d 01:01');
  // estrutura: chip, etiqueta sob a tag do preço, tick de 1s sem redesenhar
  ['candleClock', 'candleClockTag', 'updateCountdown();setInterval(updateCountdown,1000)',
   'relógio do pregão; dado delay ~15min']
    .forEach(tok => assert.ok(html.includes(tok), 'faltou ' + tok));
});

test('radar B3: universo completo, ranking e subradar', () => {
  const radar = fs.readFileSync(path.join(__dirname, '..', 'radar.html'), 'utf8');
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data-radar/radar.json'), 'utf8'));
  assert.ok(data.total > 2000, 'universo amplo: ' + data.total);
  assert.ok(data.withData > 1000 && data.withData < data.total);
  for (const t of ['stock','unit','fii','etf','bdr'])
    assert.ok(data.byType[t] > 0, 'categoria ' + t);
  const petr = data.rows.find(r => r.ticker === 'PETR4');
  assert.ok(petr && petr.metrics && petr.metrics.components.flow >= 0);
  assert.ok(data.rows.some(r => !r.metrics), 'sem dados marcados, nao inventados');
  for (const tok of ['Radar do dia','Subradar','Universo completo','prototipo-grafico-pro.html?ticker=','preço nominal baixo','Triagem, não recomendação'])
    assert.ok(radar.includes(tok), 'faltou ' + tok);
  const chart = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  assert.ok(chart.includes('href="radar.html"') && chart.includes("get('ticker')"));
});

test('radar como módulo do bloco direito do gráfico pro', () => {
  const RadarCore = require('../js/radar-core.js');
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data-radar/radar.json'), 'utf8'));
  // mesma regra da tela cheia: líderes do ranking com liquidez padrão
  const rows = RadarCore.filterRows(data, { tab: 'radar', liq: 500000 });
  assert.ok(rows.length > 100 && rows[0]._score >= rows[1]._score);
  assert.ok(rows.every(r => r.metrics && r.metrics.finVol20 >= 500000 && !r.metrics.anomaly));
  const sub = RadarCore.filterRows(data, { tab: 'sub', liq: 500000, maxPrice: 20 });
  assert.ok(sub.length > 0 && sub.every(r => r.metrics.price <= 20));
  const groups = RadarCore.groupBySector(sub);
  assert.ok(groups.length > 1 && groups[0].rows[0]._score >= groups[1].rows[0]._score);
  const all = RadarCore.filterRows(data, { tab: 'all', q: 'petr4' });
  assert.ok(all.some(r => r.ticker === 'PETR4'));
  assert.strictEqual(RadarCore.scoreOf({ metrics: null }), null);
  // estrutura do módulo embutido + menu de módulos + aba mobile
  const chart = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  for (const tok of ['js/radar-core.js', 'id="addMenu"', 'Adicionar módulo ao bloco direito',
      'id="rpRadar"', 'id="rpOrdens"', 'data-radar-tab="sub"', 'id="radarSearch"',
      'id="radarFull" href="radar.html"', 'data-mobile-tab="radar"',
      'grafico-pro:modulo-direito', 'setRightModule', 'RadarCore.filterRows'])
    assert.ok(chart.includes(tok), 'faltou ' + tok);
  const radar = fs.readFileSync(path.join(__dirname, '..', 'radar.html'), 'utf8');
  assert.ok(radar.includes('js/radar-core.js') && radar.includes('RadarCore.filterRows'),
    'tela cheia e módulo usam o mesmo núcleo');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.ok(sw.includes('js/radar-core.js'), 'núcleo no shell do PWA');
});


test('mais líquidos da B3 por setor no gráfico pro', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data-pro/index.json'), 'utf8'));
  assert.ok(idx.liquidos && idx.liquidos.total >= 200, 'universo líquido amplo');
  assert.strictEqual(idx.liquidos.corteFinVol20, 1000000);
  const secs = Object.entries(idx.liquidos.porSetor).filter(([, n]) => n > 0);
  assert.ok(secs.length >= 20, 'cobertura de setores: ' + secs.length);
  assert.strictEqual(secs.reduce((a, [, n]) => a + n, 0), idx.liquidos.total);
  for (const [sec, ts] of Object.entries(idx.sectors)) {
    const nSel = idx.liquidos.porSetor[sec] || 0;
    assert.ok(nSel <= 15, sec + ' acima do top 15');
    const liq = ts.slice(0, nSel);
    assert.ok(liq.every(t => idx.coverage[t].finVol20 >= 1000000), sec + ' selecionado abaixo do corte');
    for (const t of liq) {
      assert.ok(Object.values(idx.coverage[t].tfs).every(n => n > 0), t + ' com snapshot nos 4 TFs');
      assert.ok(fs.existsSync(path.join(__dirname, '..', 'data-pro', t + '.json')), t + '.json existe');
    }
  }
  const w = idx.liquidos.watchlist;
  assert.ok(w.length >= 40 && new Set(w).size === w.length, 'watchlist diversificada sem duplicar');
  assert.ok(new Set(w.map(t => idx.coverage[t].sector)).size >= 20, 'watchlist cobre os setores');
  const chart = fs.readFileSync(path.join(__dirname, '..', 'prototipo-grafico-pro.html'), 'utf8');
  for (const tok of ['Mais líquidos', 'liquidos.watchlist', 'mi/dia', 'top 15 por setor'])
    assert.ok(chart.includes(tok), 'faltou ' + tok);
});

console.log('\n' + passed + ' testes passaram.');
