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
   'compressao', 'difusor', 'duasSemanas', 'crisp123']
    .forEach(id => assert.ok(ids.includes(id), 'faltou ' + id));
  assert.strictEqual(Str.STRATEGIES.find(s => s.id === 'crisp123').status, 'reprovada');
  assert.strictEqual(Str.STRATEGIES.find(s => s.id === 'padroes60').status, 'aprovada');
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
  assert.strictEqual(patIds.length, 14);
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
    pat_cup: [P(0, 110), P(2, 92), P(4, 110), P(5, 104), P(6, 110)]
  };
  patIds.forEach(id => {
    const d = { type: id, pts: samples[id] };
    assert.strictEqual(d.pts.length, X.TOOL_DEFS[id].points, id + ' pontos');
    const info = X.patternInfo(d);
    assert.ok(info.segs.length >= 2, id + ' sem geometria');
    assert.ok(info.labels.some(l => /não é previsão|Amplitude|Largura|Resistência|Borda/.test(l.text)),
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

console.log('\n' + passed + ' testes passaram.');
