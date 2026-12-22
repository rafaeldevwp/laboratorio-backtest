/* Motor de backtest: sem lookahead, entrada na abertura seguinte ao sinal,
   stop antes do alvo no mesmo candle (conservador), custo ida+volta em R,
   zeragem no fim do dia opcional (day trade). */
(function (global) {
  'use strict';
  var Ind = (typeof module !== 'undefined' && module.exports)
    ? require('./indicators.js') : global.LabIndicators;

  var TZ = 'America/Sao_Paulo';
  var dayFmt = null, hourFmt = null;
  try {
    dayFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
    });
    hourFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, hour: '2-digit', hour12: false
    });
  } catch (e) { /* ambiente sem Intl completo: usa UTC */ }

  function dayKey(bar) {
    var d = new Date(bar.t * 1000);
    return dayFmt ? dayFmt.format(d) : d.toISOString().slice(0, 10);
  }
  function hourOf(bar) {
    var d = new Date(bar.t * 1000);
    return hourFmt ? parseInt(hourFmt.format(d), 10) % 24 : d.getUTCHours();
  }

  function buildContext(bars) {
    var closes = bars.map(function (b) { return b.c; });
    var highs = bars.map(function (b) { return b.h; });
    var lows = bars.map(function (b) { return b.l; });
    var vols = bars.map(function (b) { return b.v || 0; });
    var cache = {};
    function cached(key, fn) {
      if (!(key in cache)) cache[key] = fn();
      return cache[key];
    }
    return {
      bars: bars, closes: closes,
      atr: Ind.atr(bars, 14),
      ema: function (p) { return cached('ema' + p, function () { return Ind.ema(closes, p); }); },
      sma: function (p) { return cached('sma' + p, function () { return Ind.sma(closes, p); }); },
      rsi: function (p) { return cached('rsi' + p, function () { return Ind.rsi(closes, p); }); },
      stoch: function () { return cached('stoch', function () { return Ind.stochastic(bars, 14, 3, 3); }); },
      bollinger: function (p, m) {
        return cached('bb' + p + '/' + m, function () { return Ind.bollinger(closes, p, m); });
      },
      adx: function () { return cached('adx', function () { return Ind.adx(bars, 14); }); },
      macd: function (f, s, sig) {
        return cached('macd' + f + '/' + s + '/' + sig,
          function () { return Ind.macd(closes, f, s, sig); });
      },
      vwap: function () { return cached('vwap', function () { return Ind.vwap(bars, dayKey); }); },
      highestPrev: function (p) {
        return cached('hp' + p, function () { return Ind.highest(highs, p, true); });
      },
      lowestPrev: function (p) {
        return cached('lp' + p, function () { return Ind.lowest(lows, p, true); });
      },
      volSma: function (p) { return cached('vs' + p, function () { return Ind.sma(vols, p); }); },
      volMedian: function (i, p) {
        if (i < p) return null;
        return Ind.median(vols.slice(i - p, i));
      },
      hour: function (i) { return hourOf(bars[i]); },
      dayKey: function (i) { return dayKey(bars[i]); }
    };
  }

  /* opts: {params, costPct, zeragem, fromIdx, toIdx} */
  function runBacktest(bars, strategy, opts) {
    opts = opts || {};
    var params = opts.params || {};
    var costPct = opts.costPct == null ? 0.10 : opts.costPct;
    var zeragem = !!opts.zeragem;
    var fromIdx = opts.fromIdx || 0;
    var toIdx = opts.toIdx == null ? bars.length - 1 : opts.toIdx;
    var ctx = opts.context || buildContext(bars);
    var trades = [];
    var i = Math.max(0, fromIdx);

    while (i <= toIdx && i < bars.length - 1) {
      var sig = null;
      try { sig = strategy.signal(ctx, i, params); } catch (e) { sig = null; }
      if (!sig || !sig.side) { i++; continue; }

      var entryIdx = i + 1;
      if (entryIdx > toIdx) break;
      var entry = bars[entryIdx].o;
      var atrAtSignal = ctx.atr[i];
      var stop = sig.stop != null ? sig.stop
        : (sig.stopAtr && atrAtSignal ? entry - sig.side * sig.stopAtr * atrAtSignal : null);
      var risk;
      if (sig.noStop) {
        risk = (sig.riskAtr || 1) * (atrAtSignal || entry * 0.01);
        stop = null;
      } else {
        if (stop == null) { i++; continue; }
        risk = Math.abs(entry - stop);
        // Stop colado na entrada (gap até o stop) não é executável: o custo
        // viraria dezenas de R. Exige risco mínimo de 0,1% do preço.
        if (risk < entry * 0.001 || (sig.side === 1 && stop >= entry) ||
            (sig.side === -1 && stop <= entry)) { i++; continue; }
      }
      var target = sig.targetPrice != null ? sig.targetPrice
        : (sig.targetR ? entry + sig.side * sig.targetR * risk : null);
      var maxBars = sig.maxBars || 30;
      var entryDay = dayKey(bars[entryIdx]);

      var exitIdx = null, exitPrice = null, reason = null;
      for (var j = entryIdx; j <= toIdx && j < bars.length; j++) {
        var b = bars[j];
        var barsHeld = j - entryIdx + 1;
        // stop antes do alvo no mesmo candle (conservador)
        if (stop != null &&
            ((sig.side === 1 && b.l <= stop) || (sig.side === -1 && b.h >= stop))) {
          // Gap atravessando o stop sai na abertura, não no preço do stop.
          exitIdx = j;
          exitPrice = sig.side === 1 ? Math.min(stop, b.o) : Math.max(stop, b.o);
          reason = 'stop'; break;
        }
        if (target != null &&
            ((sig.side === 1 && b.h >= target) || (sig.side === -1 && b.l <= target))) {
          exitIdx = j; exitPrice = target; reason = 'alvo'; break;
        }
        if (zeragem && (j === bars.length - 1 || dayKey(bars[j + 1]) !== entryDay)) {
          exitIdx = j; exitPrice = b.c; reason = 'zeragem'; break;
        }
        if (sig.exitSignal && sig.exitSignal(ctx, j)) {
          if (j + 1 < bars.length && j + 1 <= toIdx &&
              (!zeragem || dayKey(bars[j + 1]) === entryDay)) {
            exitIdx = j + 1; exitPrice = bars[j + 1].o;
          } else {
            exitIdx = j; exitPrice = b.c;
          }
          reason = 'sinal'; break;
        }
        if (barsHeld >= maxBars) {
          exitIdx = j; exitPrice = b.c; reason = 'tempo'; break;
        }
      }
      if (exitIdx == null) {
        exitIdx = Math.min(toIdx, bars.length - 1);
        exitPrice = bars[exitIdx].c; reason = 'fim';
      }
      var grossR = sig.side * (exitPrice - entry) / risk;
      var costR = (entry * costPct / 100) / risk;
      trades.push({
        signalIdx: i, entryIdx: entryIdx, exitIdx: exitIdx,
        signalTime: bars[i].t, entryTime: bars[entryIdx].t, exitTime: bars[exitIdx].t,
        side: sig.side, entry: entry, stop: stop, target: target,
        exit: exitPrice, reason: reason, note: sig.note || '',
        grossR: grossR, costR: costR, netR: grossR - costR,
        barsHeld: exitIdx - entryIdx + 1
      });
      i = exitIdx + 1; // uma posição por vez
    }
    return { trades: trades, metrics: computeMetrics(trades), context: ctx };
  }

  function computeMetrics(trades) {
    var n = trades.length;
    if (!n) {
      return { ops: 0, winRate: 0, netR: 0, grossR: 0, avgR: 0,
               maxDrawdownR: 0, worstR: 0, bestR: 0, costDoubleR: 0,
               exits: {} };
    }
    var net = 0, gross = 0, wins = 0, equity = 0, peak = 0, dd = 0;
    var worst = Infinity, best = -Infinity, exits = {};
    trades.forEach(function (t) {
      net += t.netR; gross += t.grossR;
      if (t.netR > 0) wins++;
      equity += t.netR; peak = Math.max(peak, equity);
      dd = Math.min(dd, equity - peak);
      worst = Math.min(worst, t.netR); best = Math.max(best, t.netR);
      exits[t.reason] = (exits[t.reason] || 0) + 1;
    });
    var costSum = trades.reduce(function (a, t) { return a + t.costR; }, 0);
    return {
      ops: n, winRate: wins / n, netR: net, grossR: gross, avgR: net / n,
      maxDrawdownR: dd, worstR: worst, bestR: best,
      costDoubleR: net - costSum, exits: exits
    };
  }

  /* Treino 60% / teste 40% e 4 blocos cronológicos, por data de entrada. */
  function splitMetrics(trades, startTime, endTime) {
    function bucket(list) { return computeMetrics(list); }
    var span = Math.max(1, endTime - startTime);
    var train = [], test = [], blocks = [[], [], [], []];
    trades.forEach(function (t) {
      var frac = (t.entryTime - startTime) / span;
      if (frac < 0.6) train.push(t); else test.push(t);
      var b = Math.min(3, Math.max(0, Math.floor(frac * 4)));
      blocks[b].push(t);
    });
    return {
      train: bucket(train), test: bucket(test),
      blocks: blocks.map(bucket)
    };
  }

  /* Agrega diario em semanal (semana ISO aproximada por segunda-feira UTC). */
  function toWeekly(dailyBars) {
    var weeks = [], cur = null, curKey = null;
    dailyBars.forEach(function (b) {
      var d = new Date(b.t * 1000);
      var day = d.getUTCDay();
      var monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(),
        d.getUTCDate() - ((day + 6) % 7)));
      var key = monday.toISOString().slice(0, 10);
      if (key !== curKey) {
        curKey = key;
        cur = { t: Math.floor(monday.getTime() / 1000), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 };
        weeks.push(cur);
      } else {
        cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l);
        cur.c = b.c; cur.v += b.v || 0;
      }
    });
    return weeks;
  }

  var api = {
    buildContext: buildContext, runBacktest: runBacktest,
    computeMetrics: computeMetrics, splitMetrics: splitMetrics,
    toWeekly: toWeekly, dayKey: dayKey, hourOf: hourOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LabEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
