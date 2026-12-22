/* Pool de estrategias. Sinal avaliado no fechamento do candle i;
   o motor entra na abertura de i+1 (sem lookahead).
   Retorno do sinal: {side, stop, stopAtr, noStop, riskAtr, targetR,
   targetPrice, maxBars, exitSignal(ctx,i), note} ou null. */
(function (global) {
  'use strict';

  function num(key, label, def, step) {
    return { key: key, label: label, type: 'number', def: def, step: step || 0.1 };
  }
  function bool(key, label, def) {
    return { key: key, label: label, type: 'bool', def: !!def };
  }
  function sel(key, label, def, options) {
    return { key: key, label: label, type: 'select', def: def, options: options };
  }
  function rising(arr, i) {
    return arr[i] != null && arr[i - 1] != null && arr[i] > arr[i - 1];
  }
  function alignedUp(ctx, a, b, c, i) {
    var ea = ctx.ema(a), eb = ctx.ema(b), ec = ctx.ema(c);
    return ea[i] != null && eb[i] != null && ec[i] != null &&
      ea[i] > eb[i] && eb[i] > ec[i];
  }
  function alignedDown(ctx, a, b, c, i) {
    var ea = ctx.ema(a), eb = ctx.ema(b), ec = ctx.ema(c);
    return ea[i] != null && eb[i] != null && ec[i] != null &&
      ea[i] < eb[i] && eb[i] < ec[i];
  }


  /* ---------- Flow.IA (criação deste projeto) ----------
     Score de fluxo 0-100 por direção. Componentes (compra; venda espelha):
     tendência EMAs 8/21/80: 25 · posição vs VWAP intradiário ou EMA21
     no diário/semanal: 15 · volume relativo direcionado: 15 ·
     inclinação do OBV: 15 · MFI: 10 · corpo/fechamento do candle: 10 ·
     rompimento ou pullback: 10. Sinal no fechamento, entrada na
     abertura seguinte (motor), sem look-ahead. */
  function clampFlow(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function flowCache(ctx, key, fn) {
    if (!ctx._flowCache) ctx._flowCache = {};
    if (!(key in ctx._flowCache)) ctx._flowCache[key] = fn();
    return ctx._flowCache[key];
  }
  function obvSeries(ctx) {
    return flowCache(ctx, 'obv', function () {
      var out = [], acc = 0;
      ctx.bars.forEach(function (b, i) {
        if (i > 0) {
          if (b.c > ctx.bars[i - 1].c) acc += b.v || 0;
          else if (b.c < ctx.bars[i - 1].c) acc -= b.v || 0;
        }
        out.push(acc);
      });
      return out;
    });
  }
  function mfiSeries(ctx, period) {
    return flowCache(ctx, 'mfi' + period, function () {
      var bars = ctx.bars, out = new Array(bars.length).fill(null);
      var pos = [], neg = [];
      for (var i = 0; i < bars.length; i++) {
        var tp = (bars[i].h + bars[i].l + bars[i].c) / 3;
        var flow = tp * (bars[i].v || 0);
        if (i === 0) { pos.push(0); neg.push(0); continue; }
        var ptp = (bars[i - 1].h + bars[i - 1].l + bars[i - 1].c) / 3;
        pos.push(tp > ptp ? flow : 0);
        neg.push(tp < ptp ? flow : 0);
      }
      for (var j = period; j < bars.length; j++) {
        var pSum = 0, nSum = 0;
        for (var k = j - period + 1; k <= j; k++) { pSum += pos[k]; nSum += neg[k]; }
        out[j] = nSum === 0 ? 100 : 100 - 100 / (1 + pSum / nSum);
      }
      return out;
    });
  }
  function flowIntraday(ctx) {
    return flowCache(ctx, 'intraday', function () {
      var bars = ctx.bars;
      if (bars.length < 3) return false;
      var diffs = [];
      for (var i = 1; i < Math.min(bars.length, 60); i++) diffs.push(bars[i].t - bars[i - 1].t);
      diffs.sort(function (a, b) { return a - b; });
      return diffs[Math.floor(diffs.length / 2)] < 86400;
    });
  }
  function flowParts(ctx, i, p, side) {
    var b = ctx.bars[i], atr = ctx.atr[i];
    if (!b || !atr || i < 85) return null;
    var e8 = ctx.ema(8), e21 = ctx.ema(21), e80 = ctx.ema(80);
    if (e8[i] == null || e21[i] == null || e80[i] == null) return null;
    var dir = function (v) { return side * v; };
    /* tendência 0-25 */
    var trend = 0;
    if (dir(e8[i] - e21[i]) > 0) trend += 6;
    if (dir(e21[i] - e80[i]) > 0) trend += 6;
    if (dir(b.c - e21[i]) > 0) trend += 3;
    [e8, e21, e80].forEach(function (e) {
      if (e[i - 1] != null && dir(e[i] - e[i - 1]) > 0) trend += 10 / 3;
    });
    /* VWAP intradiário / EMA21 diário-semanal 0-15 */
    var ref = flowIntraday(ctx) ? ctx.vwap()[i] : e21[i];
    if (ref == null) ref = e21[i];
    var distRef = dir(b.c - ref) / atr;
    var vwapScore = 15 * clampFlow(0.5 + distRef / 2, 0, 1);
    /* volume relativo direcionado 0-15 */
    var volAvg = ctx.volSma(Math.max(5, Math.round(p.volPeriodo || 20)))[i];
    var range = Math.max(b.h - b.l, 1e-9);
    var closePos = (b.c - b.l) / range; /* 1 = fechou na máxima */
    var pressure = side === 1 ? closePos : 1 - closePos;
    var relVol = volAvg ? (b.v || 0) / volAvg : 0;
    var volumeScore = 15 * clampFlow(relVol / 1.5, 0, 1) * clampFlow(pressure, 0, 1);
    /* inclinação OBV 0-15 */
    var obv = obvSeries(ctx), win = Math.max(3, Math.round(p.obvJanela || 10));
    var volSum = 0;
    for (var k = Math.max(0, i - win + 1); k <= i; k++) volSum += ctx.bars[k].v || 0;
    var obvRatio = volSum > 0 && i >= win ? dir(obv[i] - obv[i - win]) / volSum : 0;
    var obvScore = 15 * clampFlow(0.5 + obvRatio, 0, 1);
    /* MFI 0-10: zona saudável 50-75 (compra), pune exaustão >85 */
    var mfi = mfiSeries(ctx, Math.max(5, Math.round(p.mfiPeriodo || 14)))[i];
    var mfiDir = mfi == null ? 50 : (side === 1 ? mfi : 100 - mfi);
    var mfiScore = mfiDir < 50 ? 10 * (mfiDir / 50)
      : mfiDir <= 75 ? 10
      : 10 * clampFlow(1 - (mfiDir - 75) / 25, 0.2, 1);
    /* corpo do candle 0-10 */
    var body = dir(b.c - b.o) / range;
    var candleScore = 10 * clampFlow(0.5 + body / 2, 0, 1) * clampFlow(0.4 + 0.6 * pressure, 0, 1);
    /* rompimento / pullback 0-10 */
    var hi20 = ctx.highestPrev(20)[i], lo20 = ctx.lowestPrev(20)[i];
    var breakout = side === 1 ? (hi20 != null && b.c > hi20) : (lo20 != null && b.c < lo20);
    var touched = side === 1
      ? (b.l <= e21[i] + 0.5 * atr && b.c > e21[i] && b.c > b.o)
      : (b.h >= e21[i] - 0.5 * atr && b.c < e21[i] && b.c < b.o);
    var triggerScore = breakout ? 10 : touched ? 8 : 3;
    var total = trend + vwapScore + volumeScore + obvScore + mfiScore + candleScore + triggerScore;
    return {
      total: clampFlow(total, 0, 100), trend: trend, vwap: vwapScore,
      volume: volumeScore, obv: obvScore, mfi: mfiScore, candle: candleScore,
      trigger: triggerScore, breakout: breakout, pullback: touched,
      relVol: relVol, mfiValue: mfi
    };
  }
  function flowScore(ctx, i, p, side) {
    var parts = flowParts(ctx, i, p || {}, side || 1);
    return parts ? parts.total : null;
  }
  /* Série de score para coloração: direção conforme parâmetro. */
  function flowScoreSeries(ctx, p) {
    p = p || {};
    var out = [];
    for (var i = 0; i < ctx.bars.length; i++) {
      var buy = flowScore(ctx, i, p, 1), sell = flowScore(ctx, i, p, -1);
      if (buy == null && sell == null) { out.push(null); continue; }
      if (p.direcao === 'venda') out.push({ score: sell, side: -1, buy: buy, sell: sell });
      else if (p.direcao === 'ambos') {
        var side = (sell || 0) > (buy || 0) ? -1 : 1;
        out.push({ score: side === 1 ? buy : sell, side: side, buy: buy, sell: sell });
      } else out.push({ score: buy, side: 1, buy: buy, sell: sell });
    }
    return out;
  }

  var STRATEGIES = [
    {
      id: 'padroes60', name: 'Padrões de preço por papel (60min)',
      author: 'Laboratório (vencedora dos testes)', status: 'aprovada',
      mode: 'swing', timeframes: ['60m'],
      description: 'Rejeição compradora perto da EMA21, continuação à tarde e breakdown vendedor, em tendência alinhada (EMA8/21/80). Stop 1 ATR, alvo 2R, saída em até 8 candles. Atenção ao gap: neste motor, stop atravessado por gap de abertura sai na abertura (perda pode passar muito de 1R); na ASAI3 um único gap de out/2026 custou −35R e apaga o ganho histórico.',
      params: [
        bool('rejeicao', 'Rejeição compradora', true),
        bool('continuacao', 'Continuação à tarde', true),
        bool('breakdown', 'Breakdown vendedor', true),
        num('stopAtr', 'Stop (× ATR)', 1, 0.1),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 8, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], atr = ctx.atr[i], e21 = ctx.ema(21)[i];
        if (!atr || e21 == null || i < 25) return null;
        var range = b.h - b.l, volMed = ctx.volMedian(i, 20);
        if (alignedUp(ctx, 8, 21, 80, i) && b.c > b.o) {
          var dist = (b.c - e21) / atr;
          var wick = Math.min(b.o, b.c) - b.l;
          if (p.rejeicao && range > 0 && wick >= 0.3 * range &&
              volMed && b.v > volMed && dist >= 0 && dist < 1) {
            return { side: 1, stopAtr: p.stopAtr, targetR: p.targetR, maxBars: p.maxBars, note: 'rejeição' };
          }
          if (p.continuacao && ctx.hour(i) >= 15 && dist >= 0 && dist < 1.5) {
            return { side: 1, stopAtr: p.stopAtr, targetR: p.targetR, maxBars: p.maxBars, note: 'continuação à tarde' };
          }
        }
        if (p.breakdown && alignedDown(ctx, 8, 21, 80, i) && b.c < b.o) {
          var low20 = ctx.lowestPrev(20)[i];
          if (low20 != null && b.c < low20 && volMed && b.v > 1.5 * volMed) {
            return { side: -1, stopAtr: p.stopAtr, targetR: p.targetR, maxBars: p.maxBars, note: 'breakdown' };
          }
        }
        return null;
      }
    },
    {
      id: 'estocastico', name: 'Estocástico + médias 8/21/80 subindo',
      author: 'Laboratório (versão melhorada)', status: 'promissora',
      mode: 'swing', timeframes: ['60m', '15m', '1d'],
      description: 'EMAs 8/21/80 subindo, estocástico cruzando para cima saindo de sobrevenda, candle de alta. Stop 2×ATR; saída no cruzamento contrário do estocástico.',
      params: [
        num('sobrevenda', 'Sobrevenda (limiar %K)', 30, 1),
        bool('alinhamento', 'Exigir alinhamento 8>21>80', false),
        num('stopAtr', 'Stop (× ATR)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 60, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i];
        if (i < 85 || b.c <= b.o) return null;
        var e8 = ctx.ema(8), e21 = ctx.ema(21), e80 = ctx.ema(80);
        if (!(rising(e8, i) && rising(e21, i) && rising(e80, i))) return null;
        if (p.alinhamento && !alignedUp(ctx, 8, 21, 80, i)) return null;
        var st = ctx.stoch();
        if (st.k[i] == null || st.d[i] == null || st.k[i - 1] == null) return null;
        var crossUp = st.k[i] > st.d[i] && st.k[i - 1] <= st.d[i - 1];
        if (!crossUp || st.k[i - 1] > p.sobrevenda + 15) return null;
        return {
          side: 1, stopAtr: p.stopAtr, targetR: 0, maxBars: p.maxBars, note: 'estocástico',
          exitSignal: function (c2, j) {
            var s2 = c2.stoch();
            return s2.k[j] != null && s2.d[j] != null && s2.k[j - 1] != null &&
              s2.k[j] < s2.d[j] && s2.k[j - 1] >= s2.d[j - 1] && s2.k[j] > 50;
          }
        };
      }
    },
    {
      id: 'trap', name: 'Trap de compra (varredura + confirmação)',
      author: 'Laboratório / André Moraes (família)', status: 'promissora',
      mode: 'ambos', timeframes: ['15m', '60m', '1d'],
      description: 'EMAs 9/21/80 subindo e alinhadas, correção perto da EMA21/suporte, varredura da mínima anterior e confirmação compradora com volume. Stop abaixo da varredura, alvo 2R. Sem zeragem foi o formato testado.',
      params: [
        num('tolEma21', 'Tolerância EMA21 (%)', 0.5, 0.1),
        num('volMult', 'Volume mínimo (× média 20)', 1, 0.1),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 30, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], sweep = ctx.bars[i - 1], before = ctx.bars[i - 2];
        if (!sweep || !before || i < 85) return null;
        if (!alignedUp(ctx, 9, 21, 80, i)) return null;
        var e21 = ctx.ema(21);
        if (!(rising(e21, i) && rising(ctx.ema(9), i) && rising(ctx.ema(80), i))) return null;
        if (!(sweep.l < before.l)) return null;               // varredura
        if (!(b.c > b.o && b.c > sweep.h)) return null;      // confirmação
        var volAvg = ctx.volSma(20)[i];
        if (!volAvg || b.v < p.volMult * volAvg) return null;
        var nearEma = Math.abs(sweep.l - e21[i]) / e21[i] * 100 <= p.tolEma21;
        var support = ctx.lowestPrev(10)[i];
        var nearSupport = support != null &&
          Math.abs(sweep.l - support) / support * 100 <= 0.3;
        if (!nearEma && !nearSupport) return null;
        return { side: 1, stop: sweep.l - 0.01, targetR: p.targetR, maxBars: p.maxBars, note: 'trap' };
      }
    },
    {
      id: 'ifr2', name: 'IFR2 — retorno à média em tendência',
      author: 'Stormer / Lorenz (família Connors)', status: 'experimental',
      mode: 'swing', timeframes: ['1d'],
      description: 'Variantes: Stormer (IFR2<5, stop por amplitude, alvo +2%), Lorenz extremo (acima da MMA200, saída acima da MMA5) e Super Setup (abaixo da banda inferior 2,5σ, saída IFR2>50 ou 10 dias). Lorenz/Super não têm stop na fonte: o R usa 1 ATR como risco de referência e a pior perda deve ser observada.',
      params: [
        sel('variante', 'Variante', 'stormer', [
          { value: 'stormer', label: 'Stormer (com stop)' },
          { value: 'lorenz', label: 'Lorenz extremo (sem stop)' },
          { value: 'super', label: 'Super Setup Bollinger (sem stop)' }
        ]),
        num('limiar', 'Limiar IFR2', 5, 1),
        num('maxBars', 'Saída por tempo (dias)', 10, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], rsi2 = ctx.rsi(2)[i];
        if (rsi2 == null || i < 205) return null;
        if (p.variante === 'stormer') {
          var sma49 = ctx.sma(49)[i];
          if (rsi2 >= p.limiar || (sma49 != null && b.c < sma49)) return null;
          return {
            side: 1, stop: b.l - 0.3 * (b.h - b.l),
            targetPrice: b.c * 1.02, maxBars: p.maxBars, note: 'IFR2 Stormer'
          };
        }
        var sma200 = ctx.sma(200)[i];
        if (sma200 == null || b.c <= sma200) return null;
        if (p.variante === 'lorenz') {
          if (rsi2 >= p.limiar) return null;
          return {
            side: 1, noStop: true, riskAtr: 1, targetR: 0, maxBars: 30, note: 'IFR2 Lorenz',
            exitSignal: function (c2, j) {
              var m5 = c2.sma(5)[j];
              return m5 != null && c2.bars[j].c > m5;
            }
          };
        }
        var bb = ctx.bollinger(20, 2.5);
        if (bb.lower[i] == null || b.c >= bb.lower[i]) return null;
        return {
          side: 1, noStop: true, riskAtr: 1, targetR: 0, maxBars: p.maxBars, note: 'Super Setup',
          exitSignal: function (c2, j) {
            var r = c2.rsi(2)[j];
            return r != null && r > 50;
          }
        };
      }
    },
    {
      id: 'pullback', name: 'Pullback em média (Ponto Contínuo 21 / 17-72)',
      author: 'Stormer / André Moraes', status: 'experimental',
      mode: 'swing', timeframes: ['1d', '60m'],
      description: 'Tendência de alta, correção tocando a média (MMA21 no Ponto Contínuo; EMA17 com EMA72 de fundo na variante André) e candle de retomada. Stop abaixo da mínima do toque, alvo 2R.',
      params: [
        sel('variante', 'Variante', 'pc21', [
          { value: 'pc21', label: 'Ponto Contínuo MMA21 (Stormer)' },
          { value: 'm1772', label: 'Correção EMA17/72 (André)' }
        ]),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 20, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i];
        if (i < 80 || b.c <= b.o) return null;
        if (p.variante === 'pc21') {
          var m21 = ctx.sma(21);
          if (m21[i] == null || !rising(m21, i)) return null;
          if (!(b.l <= m21[i] * 1.005 && b.c > m21[i])) return null;
        } else {
          var e17 = ctx.ema(17), e72 = ctx.ema(72), atr = ctx.atr[i];
          if (e17[i] == null || e72[i] == null || !atr) return null;
          if (!(e17[i] > e72[i] && rising(e17, i))) return null;
          if (!(b.l <= e17[i] + 0.5 * atr && b.c > e17[i])) return null;
          var engulf = b.c > ctx.bars[i - 1].o && b.o < ctx.bars[i - 1].c;
          var volAvg = ctx.volSma(20)[i];
          if (!engulf && !(volAvg && b.v > volAvg)) return null;
        }
        return { side: 1, stop: b.l - 0.01, targetR: p.targetR, maxBars: p.maxBars, note: 'pullback' };
      }
    },
    {
      id: 'mme9', name: 'MME9 — setups 9.1 e 9.2',
      author: 'Larry Williams via Stormer/Lorenz', status: 'experimental',
      mode: 'ambos', timeframes: ['1d', '60m', '15m'],
      description: '9.1: MME9 vira para cima. 9.2: MME9 subindo e candle fecha abaixo da mínima anterior sem virar a média. Stop na mínima do sinal; saída na virada contrária da MME9 ou no alvo.',
      params: [
        sel('variante', 'Variante', '9.1', [
          { value: '9.1', label: '9.1 virada da MME9' },
          { value: '9.2', label: '9.2 correção sem virar' }
        ]),
        num('targetR', 'Alvo (R, 0 = só virada)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 30, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], e9 = ctx.ema(9);
        if (i < 15 || e9[i] == null || e9[i - 1] == null || e9[i - 2] == null) return null;
        var ok = false;
        if (p.variante === '9.1') {
          ok = e9[i] > e9[i - 1] && e9[i - 1] <= e9[i - 2] && b.c > b.o;
        } else {
          ok = e9[i] > e9[i - 1] && b.c < ctx.bars[i - 1].l;
        }
        if (!ok) return null;
        return {
          side: 1, stop: b.l - 0.01, targetR: p.targetR, maxBars: p.maxBars,
          note: 'MME9 ' + p.variante,
          exitSignal: function (c2, j) {
            var m = c2.ema(9);
            return m[j] != null && m[j - 1] != null && m[j] < m[j - 1];
          }
        };
      }
    },
    {
      id: 'pfr', name: 'PFR / Preço de Reversão',
      author: 'Stormer = Lorenz', status: 'experimental',
      mode: 'ambos', timeframes: ['1d', '60m', '15m'],
      description: 'Mínima abaixo das duas anteriores, fechamento acima do fechamento anterior e candle verde, com filtro de tendência opcional. Stop na mínima, alvo 2R.',
      params: [
        bool('filtroTendencia', 'Exigir preço acima da MMA21', true),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 15, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], b1 = ctx.bars[i - 1], b2 = ctx.bars[i - 2];
        if (!b1 || !b2) return null;
        if (!(b.l < b1.l && b.l < b2.l && b.c > b1.c && b.c > b.o)) return null;
        if (p.filtroTendencia) {
          var m21 = ctx.sma(21)[i];
          if (m21 == null || b.c < m21) return null;
        }
        return { side: 1, stop: b.l - 0.01, targetR: p.targetR, maxBars: p.maxBars, note: 'PFR' };
      }
    },
    {
      id: 'compressao', name: 'Rompimento de compressão / lateralização estreita',
      author: 'Lorenz / André Moraes', status: 'experimental',
      mode: 'ambos', timeframes: ['60m', '15m', '1d'],
      description: 'Caixa estreita de N candles (largura limitada em ATR) e barra de força rompendo a caixa com volume. Stop abaixo da barra de ignição, alvo em R.',
      params: [
        num('candlesCaixa', 'Candles da caixa', 8, 1),
        num('larguraMaxAtr', 'Largura máx. da caixa (× ATR)', 2, 0.1),
        num('volMult', 'Volume mínimo (× média 20)', 1, 0.1),
        bool('permitirVenda', 'Permitir rompimento vendedor', false),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 20, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], atr = ctx.atr[i], n = Math.round(p.candlesCaixa);
        if (!atr || i < n + 20) return null;
        var hi = ctx.highestPrev(n)[i], lo = ctx.lowestPrev(n)[i];
        if (hi == null || lo == null) return null;
        if ((hi - lo) > p.larguraMaxAtr * atr) return null;
        var volAvg = ctx.volSma(20)[i];
        if (!volAvg || b.v < p.volMult * volAvg) return null;
        if (b.c > hi && b.c > b.o) {
          return { side: 1, stop: b.l - 0.01, targetR: p.targetR, maxBars: p.maxBars, note: 'compressão ↑' };
        }
        if (p.permitirVenda && b.c < lo && b.c < b.o) {
          return { side: -1, stop: b.h + 0.01, targetR: p.targetR, maxBars: p.maxBars, note: 'compressão ↓' };
        }
        return null;
      }
    },
    {
      id: 'difusor', name: 'Difusor de Fluxo + primeiro pivô',
      author: 'André Moraes', status: 'experimental',
      mode: 'swing', timeframes: ['1d', '60m'],
      description: 'MACD (21/55, sinal 34) cruzando para cima, preço acima da EMA89 e rompimento da máxima de 5 candles (primeiro pivô). Stop no fundo de 5 candles, alvo 2R. Operacionalização do laboratório.',
      params: [
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 30, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i];
        if (i < 100) return null;
        var m = ctx.macd(21, 55, 34), e89 = ctx.ema(89)[i];
        if (m.line[i] == null || m.signal[i] == null || e89 == null) return null;
        if (!(m.line[i] > m.signal[i] && b.c > e89)) return null;
        var crossedRecently = false;
        for (var j = Math.max(1, i - 10); j <= i; j++) {
          if (m.line[j] != null && m.signal[j] != null &&
              m.line[j - 1] != null && m.signal[j - 1] != null &&
              m.line[j] > m.signal[j] && m.line[j - 1] <= m.signal[j - 1]) {
            crossedRecently = true; break;
          }
        }
        if (!crossedRecently) return null;
        var hi5 = ctx.highestPrev(5)[i], lo5 = ctx.lowestPrev(5)[i];
        if (hi5 == null || lo5 == null || b.c <= hi5) return null;
        return { side: 1, stop: lo5 - 0.01, targetR: p.targetR, maxBars: p.maxBars, note: 'difusor' };
      }
    },
    {
      id: 'duasSemanas', name: 'Duas Semanas de Queda (position semanal)',
      author: 'Stormer', status: 'experimental',
      mode: 'swing', timeframes: ['1wk'],
      description: 'Tendência semanal de alta (acima das MMA21/55), duas semanas de queda e fechamento acima do fura-teto (máxima anterior + 0,14×amplitude). Stop no fura-chão, alvo +8%. Poucas operações: exige cesta ampla.',
      params: [
        num('alvoPct', 'Alvo (%)', 8, 0.5),
        num('maxBars', 'Saída por tempo (semanas)', 26, 1)
      ],
      signal: function (ctx, i, p) {
        var b = ctx.bars[i], b1 = ctx.bars[i - 1], b2 = ctx.bars[i - 2], b3 = ctx.bars[i - 3];
        if (!b1 || !b2 || !b3 || i < 60) return null;
        var m21 = ctx.sma(21)[i], m55 = ctx.sma(55)[i];
        if (m21 == null || m55 == null || b.c <= m21 || b.c <= m55) return null;
        if (!(b1.c < b2.c && b2.c < b3.c)) return null;
        var amp = b1.h - b1.l;
        if (!(b.c > b1.h + 0.14 * amp)) return null;
        return {
          side: 1, stop: b1.l - 0.14 * amp, targetPrice: b.c * (1 + p.alvoPct / 100),
          maxBars: p.maxBars, note: 'duas semanas'
        };
      }
    },
    {
      id: 'crisp123', name: '1-2-3 de Mark Crisp a favor da tendência',
      author: 'Mark Crisp', status: 'reprovada',
      mode: 'swing', timeframes: ['60m', '15m', '1d'],
      description: 'REPROVADA nos testes do laboratório: matriz em 21 papéis −92,90R líquido e redesenho só-compras −128,87R. Mantida no pool como comparação, não como candidata.',
      params: [
        bool('permitirVenda', 'Permitir venda (espelho)', true),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 30, 1)
      ],
      signal: function (ctx, i, p) {
        if (i < 85) return null;
        var b = ctx.bars[i], b1 = ctx.bars[i - 1], b2 = ctx.bars[i - 2],
            b3 = ctx.bars[i - 3], b4 = ctx.bars[i - 4];
        if (alignedUp(ctx, 9, 21, 80, i) &&
            b4.l < b3.l && b2.h > b3.h && b2.h > b1.h &&
            b1.l > b4.l && b.c > b2.h) {
          return { side: 1, stop: b1.l - 0.01, targetR: p.targetR, maxBars: p.maxBars, note: '123 compra' };
        }
        if (p.permitirVenda && alignedDown(ctx, 9, 21, 80, i) &&
            b4.h > b3.h && b2.l < b3.l && b2.l < b1.l &&
            b1.h < b4.h && b.c < b2.l) {
          return { side: -1, stop: b1.h + 0.01, targetR: p.targetR, maxBars: p.maxBars, note: '123 venda' };
        }
        return null;
      }
    },
    {
      id: 'flowia', name: 'Flow.IA — score de fluxo',
      author: 'Criação deste projeto (não é produto externo)', status: 'experimental',
      mode: 'ambos', timeframes: ['1d', '60m', '15m'],
      description: 'Score de fluxo 0–100 criado neste projeto: tendência EMAs 8/21/80 (25), posição vs VWAP intradiário ou EMA21 no diário/semanal (15), volume relativo direcionado (15), inclinação do OBV (15), MFI (10), corpo do candle (10) e rompimento/pullback (10). Entra quando o score cruza o mínimo para cima ou em rompimento/pullback com score já acima do mínimo; stop em ATR, alvo em R, saída se o score cair abaixo do piso ou por tempo. Coloração pinta a faixa do score; execução arma em paper. Backtest inicial (cesta 20 ações, custo 0,10%): diário +75,95R em 1.243 ops, mas 60min −183,69R em 3.262 ops e 15min −435,61R em 1.433 ops — giro e custo comem o intradiário. Experimental, indicada ao diário: validar em paper sem mudar a regra.',
      params: [
        sel('direcao', 'Direção', 'compra', [
          { value: 'compra', label: 'Só compras' },
          { value: 'venda', label: 'Só vendas' },
          { value: 'ambos', label: 'Compras e vendas' }
        ]),
        num('scoreMin', 'Score mínimo de entrada (0–100)', 70, 1),
        num('scoreSaida', 'Sair se score cair abaixo de', 45, 1),
        bool('exigirGatilho', 'Exigir cruzamento/rompimento/pullback', true),
        num('volPeriodo', 'Período do volume relativo', 20, 1),
        num('obvJanela', 'Janela da inclinação OBV', 10, 1),
        num('mfiPeriodo', 'Período do MFI', 14, 1),
        num('stopAtr', 'Stop (× ATR)', 1.5, 0.1),
        num('targetR', 'Alvo (R)', 2, 0.1),
        num('maxBars', 'Saída por tempo (candles)', 20, 1)
      ],
      signal: function (ctx, i, p) {
        var sides = p.direcao === 'venda' ? [-1] : p.direcao === 'ambos' ? [1, -1] : [1];
        for (var s = 0; s < sides.length; s++) {
          var side = sides[s];
          var parts = flowParts(ctx, i, p, side);
          if (!parts || parts.total < p.scoreMin) continue;
          var prev = flowScore(ctx, i - 1, p, side);
          var crossed = prev == null || prev < p.scoreMin;
          var triggered = crossed || parts.breakout || parts.pullback;
          if (p.exigirGatilho && !triggered) continue;
          var note = 'Flow.IA score ' + Math.round(parts.total) +
            (parts.breakout ? ' rompimento' : parts.pullback ? ' pullback' : ' cruzamento');
          return {
            side: side, stopAtr: p.stopAtr, targetR: p.targetR,
            maxBars: p.maxBars, note: note,
            exitSignal: function (c2, j) {
              var sc = flowScore(c2, j, p, side);
              return sc != null && sc < p.scoreSaida;
            }
          };
        }
        return null;
      }
    }
  ];

  /* ---------- Montador por blocos (estratégia personalizada) ---------- */
  var BUILDER_OPTIONS = {
    contexto: [
      { value: 'nenhum', label: 'Sem filtro de contexto' },
      { value: 'alta', label: 'Tendência de alta (EMA8>21>80)' },
      { value: 'baixa', label: 'Tendência de baixa (EMA8<21<80)' },
      { value: 'acima21', label: 'Preço acima da MMA21' },
      { value: 'acima200', label: 'Preço acima da MMA200' },
      { value: 'adx', label: 'ADX acima de 20 (tendência)' },
      { value: 'compressao', label: 'Compressão (largura Bollinger < 4%)' }
    ],
    localizacao: [
      { value: 'nenhuma', label: 'Sem filtro de localização' },
      { value: 'perto21', label: 'Perto da EMA21 (< 1 ATR acima)' },
      { value: 'acimaVwap', label: 'Acima da VWAP do dia' },
      { value: 'abaixoVwap', label: 'Abaixo da VWAP do dia' },
      { value: 'pertoSuporte', label: 'Perto do suporte de 20 candles' },
      { value: 'sobrevenda', label: 'Sobrevenda (IFR2<10 ou estocástico<30)' }
    ],
    gatilho: [
      { value: 'candleAlta', label: 'Candle de alta' },
      { value: 'engolfoAlta', label: 'Engolfo de alta' },
      { value: 'rejeicao', label: 'Rejeição (pavio inferior ≥30%)' },
      { value: 'rompimento20', label: 'Rompimento da máxima de 20' },
      { value: 'breakdown20', label: 'Perda da mínima de 20 (venda)' },
      { value: 'trap', label: 'Trap (varredura + confirmação)' },
      { value: 'pfr', label: 'PFR / preço de reversão' },
      { value: 'inside', label: 'Inside bar rompido para cima' },
      { value: 'estocastico', label: 'Estocástico cruzando para cima' },
      { value: 'ifr2', label: 'IFR2 abaixo de 5' }
    ],
    confirmacao: [
      { value: 'nenhuma', label: 'Sem confirmação extra' },
      { value: 'volume', label: 'Volume acima da média 20' },
      { value: 'volumeForte', label: 'Volume > 1,5× média 20' },
      { value: 'candleAlta', label: 'Candle de alta' },
      { value: 'tarde', label: 'A partir das 15h' }
    ]
  };

  function buildCustomStrategy(config) {
    return {
      id: config.id, name: config.name, author: 'Personalizada (montador)',
      status: 'personalizada', mode: config.mode || 'ambos',
      timeframes: ['15m', '60m', '1d', '1wk'],
      description: 'Montada por você: ' + [
        BUILDER_OPTIONS.contexto, BUILDER_OPTIONS.localizacao,
        BUILDER_OPTIONS.gatilho, BUILDER_OPTIONS.confirmacao
      ].map(function (opts, i) {
        var v = [config.contexto, config.localizacao, config.gatilho, config.confirmacao][i];
        var found = opts.find(function (o) { return o.value === v; });
        return found ? found.label : v;
      }).join(' · ') + '.',
      params: [],
      config: config,
      signal: function (ctx, i) {
        var b = ctx.bars[i], atr = ctx.atr[i];
        if (i < 30 || !atr) return null;
        var side = config.gatilho === 'breakdown20' ? -1 : 1;
        // contexto
        if (config.contexto === 'alta' && !alignedUp(ctx, 8, 21, 80, i)) return null;
        if (config.contexto === 'baixa' && !alignedDown(ctx, 8, 21, 80, i)) return null;
        if (config.contexto === 'acima21') {
          var m21 = ctx.sma(21)[i]; if (m21 == null || b.c <= m21) return null;
        }
        if (config.contexto === 'acima200') {
          var m200 = ctx.sma(200)[i]; if (m200 == null || b.c <= m200) return null;
        }
        if (config.contexto === 'adx') {
          var a = ctx.adx()[i]; if (a == null || a <= 20) return null;
        }
        if (config.contexto === 'compressao') {
          var w = ctx.bollinger(20, 2).width[i];
          if (w == null || w >= 0.04) return null;
        }
        // localização
        if (config.localizacao === 'perto21') {
          var e21 = ctx.ema(21)[i];
          if (e21 == null || b.c < e21 || (b.c - e21) >= atr) return null;
        }
        if (config.localizacao === 'acimaVwap' || config.localizacao === 'abaixoVwap') {
          var vw = ctx.vwap()[i];
          if (vw == null) return null;
          if (config.localizacao === 'acimaVwap' && b.c <= vw) return null;
          if (config.localizacao === 'abaixoVwap' && b.c >= vw) return null;
        }
        if (config.localizacao === 'pertoSuporte') {
          var sup = ctx.lowestPrev(20)[i];
          if (sup == null || b.c - sup > atr) return null;
        }
        if (config.localizacao === 'sobrevenda') {
          var r2 = ctx.rsi(2)[i], stk = ctx.stoch().k[i];
          if (!((r2 != null && r2 < 10) || (stk != null && stk < 30))) return null;
        }
        // gatilho
        var b1 = ctx.bars[i - 1], b2 = ctx.bars[i - 2], range = b.h - b.l;
        var ok = false;
        switch (config.gatilho) {
          case 'candleAlta': ok = b.c > b.o; break;
          case 'engolfoAlta':
            ok = b.c > b.o && b1.c < b1.o && b.c >= b1.o && b.o <= b1.c; break;
          case 'rejeicao':
            ok = b.c > b.o && range > 0 &&
              (Math.min(b.o, b.c) - b.l) >= 0.3 * range; break;
          case 'rompimento20': {
            var hi = ctx.highestPrev(20)[i];
            ok = hi != null && b.c > hi; break;
          }
          case 'breakdown20': {
            var lo = ctx.lowestPrev(20)[i];
            ok = lo != null && b.c < lo && b.c < b.o; break;
          }
          case 'trap':
            ok = b1.l < b2.l && b.c > b.o && b.c > b1.h; break;
          case 'pfr':
            ok = b.l < b1.l && b.l < b2.l && b.c > b1.c && b.c > b.o; break;
          case 'inside':
            ok = b1.h <= b2.h && b1.l >= b2.l && b.c > b1.h; break;
          case 'estocastico': {
            var st = ctx.stoch();
            ok = st.k[i] != null && st.d[i] != null && st.k[i - 1] != null &&
              st.k[i] > st.d[i] && st.k[i - 1] <= st.d[i - 1];
            break;
          }
          case 'ifr2': {
            var rr = ctx.rsi(2)[i];
            ok = rr != null && rr < 5; break;
          }
        }
        if (!ok) return null;
        // confirmação
        var volAvg = ctx.volSma(20)[i];
        if (config.confirmacao === 'volume' && (!volAvg || b.v <= volAvg)) return null;
        if (config.confirmacao === 'volumeForte' && (!volAvg || b.v <= 1.5 * volAvg)) return null;
        if (config.confirmacao === 'candleAlta' && b.c <= b.o) return null;
        if (config.confirmacao === 'tarde' && ctx.hour(i) < 15) return null;
        return {
          side: side, stopAtr: config.stopAtr || 1,
          targetR: config.targetR == null ? 2 : config.targetR,
          maxBars: config.maxBars || 20, note: 'personalizada'
        };
      }
    };
  }

  /* Presets aproximados para clonar estratégias do pool no montador. */
  var CLONE_PRESETS = {
    padroes60: { contexto: 'alta', localizacao: 'perto21', gatilho: 'rejeicao', confirmacao: 'volume', stopAtr: 1, targetR: 2, maxBars: 8 },
    estocastico: { contexto: 'alta', localizacao: 'sobrevenda', gatilho: 'estocastico', confirmacao: 'candleAlta', stopAtr: 2, targetR: 0, maxBars: 60 },
    trap: { contexto: 'alta', localizacao: 'perto21', gatilho: 'trap', confirmacao: 'volume', stopAtr: 1, targetR: 2, maxBars: 30 },
    ifr2: { contexto: 'acima200', localizacao: 'sobrevenda', gatilho: 'ifr2', confirmacao: 'nenhuma', stopAtr: 1, targetR: 1, maxBars: 10 },
    pullback: { contexto: 'alta', localizacao: 'perto21', gatilho: 'engolfoAlta', confirmacao: 'nenhuma', stopAtr: 1, targetR: 2, maxBars: 20 },
    mme9: { contexto: 'alta', localizacao: 'nenhuma', gatilho: 'candleAlta', confirmacao: 'nenhuma', stopAtr: 1, targetR: 2, maxBars: 30 },
    pfr: { contexto: 'acima21', localizacao: 'nenhuma', gatilho: 'pfr', confirmacao: 'nenhuma', stopAtr: 1, targetR: 2, maxBars: 15 },
    compressao: { contexto: 'compressao', localizacao: 'nenhuma', gatilho: 'rompimento20', confirmacao: 'volume', stopAtr: 1, targetR: 2, maxBars: 20 },
    difusor: { contexto: 'alta', localizacao: 'nenhuma', gatilho: 'rompimento20', confirmacao: 'volume', stopAtr: 1, targetR: 2, maxBars: 30 },
    duasSemanas: { contexto: 'acima21', localizacao: 'sobrevenda', gatilho: 'candleAlta', confirmacao: 'nenhuma', stopAtr: 2, targetR: 2, maxBars: 26 },
    crisp123: { contexto: 'alta', localizacao: 'nenhuma', gatilho: 'rompimento20', confirmacao: 'nenhuma', stopAtr: 1, targetR: 2, maxBars: 30 },
    flowia: { contexto: 'alta', localizacao: 'acimaVwap', gatilho: 'rompimento20', confirmacao: 'volume', stopAtr: 1.5, targetR: 2, maxBars: 20 }
  };

  function defaultParams(strategy) {
    var out = {};
    (strategy.params || []).forEach(function (p) { out[p.key] = p.def; });
    return out;
  }

  var api = {
    STRATEGIES: STRATEGIES, BUILDER_OPTIONS: BUILDER_OPTIONS,
    buildCustomStrategy: buildCustomStrategy, CLONE_PRESETS: CLONE_PRESETS,
    defaultParams: defaultParams,
    flowScore: flowScore, flowParts: flowParts, flowScoreSeries: flowScoreSeries
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LabStrategies = api;
})(typeof window !== 'undefined' ? window : globalThis);
