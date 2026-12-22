/* Indicadores tecnicos puros (sem DOM). Funciona no browser e no Node. */
(function (global) {
  'use strict';

  function ema(values, period) {
    var out = new Array(values.length).fill(null);
    if (!values.length || period < 1) return out;
    var k = 2 / (period + 1), prev = null;
    for (var i = 0; i < values.length; i++) {
      if (values[i] == null) continue;
      prev = prev == null ? values[i] : values[i] * k + prev * (1 - k);
      if (i >= period - 1) out[i] = prev;
    }
    return out;
  }

  function sma(values, period) {
    var out = new Array(values.length).fill(null), sum = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i] || 0;
      if (i >= period) sum -= values[i - period] || 0;
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function stdev(values, period) {
    var mean = sma(values, period), out = new Array(values.length).fill(null);
    for (var i = period - 1; i < values.length; i++) {
      var acc = 0;
      for (var j = i - period + 1; j <= i; j++) acc += Math.pow(values[j] - mean[i], 2);
      out[i] = Math.sqrt(acc / period);
    }
    return out;
  }

  function trueRanges(bars) {
    return bars.map(function (b, i) {
      if (i === 0) return b.h - b.l;
      var pc = bars[i - 1].c;
      return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    });
  }

  function atr(bars, period) {
    period = period || 14;
    var tr = trueRanges(bars), out = new Array(bars.length).fill(null), prev = null;
    for (var i = 0; i < bars.length; i++) {
      if (i < period) {
        if (i === period - 1) {
          prev = tr.slice(0, period).reduce(function (a, b) { return a + b; }, 0) / period;
          out[i] = prev;
        }
        continue;
      }
      prev = (prev * (period - 1) + tr[i]) / period;
      out[i] = prev;
    }
    return out;
  }

  /* RSI de Wilder. */
  function rsi(closes, period) {
    var out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    var gain = 0, loss = 0, i, d;
    for (i = 1; i <= period; i++) {
      d = closes[i] - closes[i - 1];
      if (d > 0) gain += d; else loss -= d;
    }
    gain /= period; loss /= period;
    out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    for (i = period + 1; i < closes.length; i++) {
      d = closes[i] - closes[i - 1];
      gain = (gain * (period - 1) + Math.max(d, 0)) / period;
      loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
  }

  function stochastic(bars, period, smoothK, smoothD) {
    period = period || 14; smoothK = smoothK || 3; smoothD = smoothD || 3;
    var raw = bars.map(function (b, i) {
      if (i < period - 1) return null;
      var hh = -Infinity, ll = Infinity;
      for (var j = i - period + 1; j <= i; j++) {
        hh = Math.max(hh, bars[j].h); ll = Math.min(ll, bars[j].l);
      }
      return hh === ll ? 50 : 100 * (b.c - ll) / (hh - ll);
    });
    var k = sma(raw.map(function (v) { return v == null ? 0 : v; }), smoothK)
      .map(function (v, i) { return i < period + smoothK - 2 ? null : v; });
    var d = sma(k.map(function (v) { return v == null ? 0 : v; }), smoothD)
      .map(function (v, i) { return i < period + smoothK + smoothD - 3 ? null : v; });
    return { k: k, d: d };
  }

  function bollinger(closes, period, mult) {
    period = period || 20; mult = mult || 2;
    var mid = sma(closes, period), sd = stdev(closes, period);
    var upper = [], lower = [], width = [];
    for (var i = 0; i < closes.length; i++) {
      if (mid[i] == null) { upper.push(null); lower.push(null); width.push(null); continue; }
      upper.push(mid[i] + mult * sd[i]);
      lower.push(mid[i] - mult * sd[i]);
      width.push(mid[i] ? (2 * mult * sd[i]) / mid[i] : null);
    }
    return { mid: mid, upper: upper, lower: lower, width: width };
  }

  /* ADX de Wilder (simplificado, sem DI separado exposto). */
  function adx(bars, period) {
    period = period || 14;
    var n = bars.length, out = new Array(n).fill(null);
    if (n < period * 2) return out;
    var trS = 0, plusS = 0, minusS = 0, dxList = [];
    for (var i = 1; i < n; i++) {
      var up = bars[i].h - bars[i - 1].h;
      var down = bars[i - 1].l - bars[i].l;
      var plus = (up > down && up > 0) ? up : 0;
      var minus = (down > up && down > 0) ? down : 0;
      var tr = Math.max(bars[i].h - bars[i].l,
        Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c));
      if (i <= period) { trS += tr; plusS += plus; minusS += minus; }
      else {
        trS = trS - trS / period + tr;
        plusS = plusS - plusS / period + plus;
        minusS = minusS - minusS / period + minus;
      }
      if (i >= period && trS > 0) {
        var pdi = 100 * plusS / trS, mdi = 100 * minusS / trS;
        var dx = (pdi + mdi) === 0 ? 0 : 100 * Math.abs(pdi - mdi) / (pdi + mdi);
        dxList.push(dx);
        if (dxList.length >= period) {
          var slice = dxList.slice(-period);
          out[i] = slice.reduce(function (a, b) { return a + b; }, 0) / period;
        }
      }
    }
    return out;
  }

  function macd(closes, fast, slow, signalPeriod) {
    var ef = ema(closes, fast), es = ema(closes, slow);
    var line = closes.map(function (_, i) {
      return (ef[i] == null || es[i] == null) ? null : ef[i] - es[i];
    });
    var filled = line.map(function (v) { return v == null ? 0 : v; });
    var signal = ema(filled, signalPeriod).map(function (v, i) {
      return line[i] == null ? null : v;
    });
    var hist = line.map(function (v, i) {
      return (v == null || signal[i] == null) ? null : v - signal[i];
    });
    return { line: line, signal: signal, hist: hist };
  }

  /* VWAP com reset diario (data em America/Sao_Paulo via chave do chamador). */
  function vwap(bars, dayKey) {
    var out = new Array(bars.length).fill(null);
    var cumPV = 0, cumV = 0, curDay = null;
    for (var i = 0; i < bars.length; i++) {
      var day = dayKey(bars[i]);
      if (day !== curDay) { curDay = day; cumPV = 0; cumV = 0; }
      var tp = (bars[i].h + bars[i].l + bars[i].c) / 3;
      cumPV += tp * (bars[i].v || 0);
      cumV += bars[i].v || 0;
      out[i] = cumV > 0 ? cumPV / cumV : null;
    }
    return out;
  }

  function highest(values, period, excludeCurrent) {
    var out = new Array(values.length).fill(null);
    for (var i = 0; i < values.length; i++) {
      var end = excludeCurrent ? i - 1 : i;
      var start = end - period + 1;
      if (start < 0) continue;
      var m = -Infinity;
      for (var j = start; j <= end; j++) m = Math.max(m, values[j]);
      out[i] = m;
    }
    return out;
  }

  function lowest(values, period, excludeCurrent) {
    var out = new Array(values.length).fill(null);
    for (var i = 0; i < values.length; i++) {
      var end = excludeCurrent ? i - 1 : i;
      var start = end - period + 1;
      if (start < 0) continue;
      var m = Infinity;
      for (var j = start; j <= end; j++) m = Math.min(m, values[j]);
      out[i] = m;
    }
    return out;
  }

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    if (!s.length) return null;
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  var api = {
    ema: ema, sma: sma, stdev: stdev, atr: atr, trueRanges: trueRanges,
    rsi: rsi, stochastic: stochastic, bollinger: bollinger, adx: adx,
    macd: macd, vwap: vwap, highest: highest, lowest: lowest, median: median
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LabIndicators = api;
})(typeof window !== 'undefined' ? window : globalThis);
