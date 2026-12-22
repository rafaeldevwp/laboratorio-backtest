/* Visualizações do Laboratório: gráfico de candles interativo, geometria
   entrada/stop/alvo e ranking do mapa de calor.
   Funções puras funcionam no Node (testes); o gráfico usa Canvas no browser. */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function clampWindow(total, start, count) {
    total = Math.max(0, Math.floor(total || 0));
    if (!total) return { start: 0, count: 0, end: -1 };
    count = clamp(Math.floor(count || total), Math.min(20, total), total);
    start = clamp(Math.floor(start || 0), 0, total - count);
    return { start: start, count: count, end: start + count - 1 };
  }

  function zoomWindow(win, total, factor, anchorFrac) {
    if (!total) return clampWindow(0, 0, 0);
    var anchor = clamp(anchorFrac == null ? 0.5 : anchorFrac, 0, 1);
    var anchorIdx = win.start + anchor * Math.max(1, win.count - 1);
    var count = clamp(Math.round(win.count * factor), Math.min(20, total), total);
    return clampWindow(total, Math.round(anchorIdx - anchor * (count - 1)), count);
  }

  function panWindow(win, total, deltaCandles) {
    return clampWindow(total, win.start + Math.round(deltaCandles || 0), win.count);
  }

  function niceTicks(min, max, count) {
    count = count || 5;
    if (!isFinite(min) || !isFinite(max)) return [];
    if (min === max) { min -= 1; max += 1; }
    var span = max - min;
    var rawStep = span / Math.max(1, count - 1);
    var mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    var norm = rawStep / mag;
    var step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    var first = Math.ceil(min / step) * step;
    var ticks = [];
    for (var v = first; v <= max + step * 0.001 && ticks.length < count + 3; v += step) {
      ticks.push(Number(v.toFixed(10)));
    }
    return ticks;
  }

  /* Geometria de uma operação: distâncias e múltiplos de R, sem inventar
     stop/alvo quando a estratégia não tem um dos dois. */
  function tradeGeometry(trade) {
    if (!trade || !isFinite(trade.entry)) return null;
    var side = trade.side === -1 ? -1 : 1;
    var hasStop = trade.stop != null && isFinite(trade.stop);
    var hasTarget = trade.target != null && isFinite(trade.target);
    var risk = hasStop ? Math.abs(trade.entry - trade.stop) : null;
    var reward = hasTarget ? side * (trade.target - trade.entry) : null;
    return {
      side: side,
      sideLabel: side === 1 ? 'Compra' : 'Venda',
      entry: trade.entry,
      stop: hasStop ? trade.stop : null,
      target: hasTarget ? trade.target : null,
      hasStop: hasStop,
      hasTarget: hasTarget,
      risk: risk,
      reward: reward,
      targetR: risk && reward != null ? reward / risk : null,
      stopDistancePct: risk ? risk / trade.entry * 100 : null,
      targetDistancePct: reward != null ? reward / trade.entry * 100 : null,
      exitR: risk && trade.exit != null ? side * (trade.exit - trade.entry) / risk : null
    };
  }

  /* Nota de consistência do mapa de calor. É só um critério de ordenação
     declarado, não uma nota de qualidade nem previsão:
     R/operação ponderado pela amostra + blocos/teste/custo dobrado
     - penalidade por drawdown e amostra pequena. */
  function consistencyScore(metrics, split) {
    if (!metrics || !metrics.ops) return -Infinity;
    var blocks = split && split.blocks ? split.blocks : [];
    var blocksPos = blocks.filter(function (b) { return b.netR > 0; }).length;
    var testR = split && split.test ? split.test.netR : 0;
    var score = metrics.avgR * Math.sqrt(Math.min(metrics.ops, 100));
    score += 1.5 * (blocksPos - 2);
    score += testR > 0 ? 2 : (testR < 0 ? -2 : 0);
    score += metrics.costDoubleR > 0 ? 1.5 : -1.5;
    score -= Math.min(4, Math.abs(metrics.maxDrawdownR || 0) / 8);
    if (metrics.ops < 20) score -= 2;
    return score;
  }

  function heatValue(row, criterion) {
    if (!row || !row.metrics || !row.metrics.ops) return -Infinity;
    if (criterion === 'liquido') return row.metrics.netR;
    if (criterion === 'porOperacao') return row.metrics.avgR;
    if (criterion === 'drawdown') return row.metrics.maxDrawdownR;
    return consistencyScore(row.metrics, row.split);
  }

  function rankHeatmap(rows, criterion) {
    return (rows || []).map(function (row) {
      var copy = {};
      Object.keys(row).forEach(function (k) { copy[k] = row[k]; });
      copy.heatValue = heatValue(row, criterion);
      copy.score = consistencyScore(row.metrics, row.split);
      return copy;
    }).sort(function (a, b) {
      if (a.heatValue !== b.heatValue) return b.heatValue - a.heatValue;
      var ao = a.metrics ? a.metrics.ops : 0, bo = b.metrics ? b.metrics.ops : 0;
      if (ao !== bo) return bo - ao;
      return String(a.ticker).localeCompare(String(b.ticker));
    }).map(function (row, i) { row.rank = i + 1; return row; });
  }

  function heatIntensity(value, maxAbs) {
    if (!isFinite(value) || !maxAbs) return 0;
    return clamp(Math.abs(value) / maxAbs, 0, 1);
  }

  var OVERLAY_COLORS = ['#facc15', '#38bdf8', '#c4b5fd', '#fb923c', '#94a3b8'];
  function overlaySpecs(strategy, params) {
    params = params || {};
    var specs = [];
    function ema(p) { specs.push({ kind: 'ema', period: p, label: 'EMA' + p }); }
    function sma(p) { specs.push({ kind: 'sma', period: p, label: 'MMA' + p }); }
    if (!strategy) return specs;
    if (strategy.config) {
      var c = strategy.config;
      if (c.contexto === 'alta' || c.contexto === 'baixa') { ema(8); ema(21); ema(80); }
      if (c.contexto === 'acima21' || c.localizacao === 'perto21') {
        if (!specs.some(function (s) { return s.label === 'EMA21'; })) ema(21);
        if (c.contexto === 'acima21') sma(21);
      }
      if (c.contexto === 'acima200') sma(200);
      if (c.contexto === 'compressao') specs.push({ kind: 'bollinger', period: 20, mult: 2, label: 'Bollinger 20/2σ' });
      if (c.localizacao === 'acimaVwap' || c.localizacao === 'abaixoVwap') {
        specs.push({ kind: 'vwap', label: 'VWAP do dia' });
      }
      specs.forEach(function (s, i) { s.color = OVERLAY_COLORS[i % OVERLAY_COLORS.length]; });
      return specs;
    }
    switch (strategy.id) {
      case 'padroes60': ema(8); ema(21); ema(80); break;
      case 'estocastico': ema(8); ema(21); ema(80); break;
      case 'trap': ema(9); ema(21); ema(80); break;
      case 'ifr2':
        if (params.variante === 'lorenz') { sma(5); sma(200); }
        else if (params.variante === 'super') {
          sma(200); specs.push({ kind: 'bollinger', period: 20, mult: 2.5, label: 'Bollinger 20/2,5σ' });
        } else sma(49);
        break;
      case 'pullback':
        if (params.variante === 'm1772') { ema(17); ema(72); } else sma(21);
        break;
      case 'mme9': ema(9); break;
      case 'pfr': sma(21); break;
      case 'compressao': specs.push({ kind: 'bollinger', period: 20, mult: 2, label: 'Bollinger 20/2σ' }); break;
      case 'difusor': ema(89); break;
      case 'duasSemanas': sma(21); sma(55); break;
      case 'crisp123': ema(9); ema(21); ema(80); break;
    }
    specs.forEach(function (s, i) { s.color = OVERLAY_COLORS[i % OVERLAY_COLORS.length]; });
    return specs;
  }

  /* ---------------- gráfico de candles (browser) ---------------- */
  function createCandleChart(canvas, options) {
    options = options || {};
    var tooltip = options.tooltip || null;
    var state = {
      bars: [], offset: 0, trades: [], overlays: [], selected: -1,
      timeframe: '60m', showVolume: true, showOverlays: true, showTrades: true,
      win: { start: 0, count: 0, end: -1 }, hover: null, layout: null
    };
    var pointers = {};
    var drag = null, pinch = null;

    function fmtPrice(v) {
      return 'R$ ' + Number(v).toLocaleString('pt-BR', {
        minimumFractionDigits: 2, maximumFractionDigits: 2
      });
    }
    function fmtVol(v) {
      if (!v) return '0';
      if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2).replace('.', ',') + ' bi';
      if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(2).replace('.', ',') + ' mi';
      if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1).replace('.', ',') + ' mil';
      return String(Math.round(v));
    }
    function fmtAxisDate(t) {
      var d = new Date(t * 1000);
      var opts = { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' };
      if (state.timeframe === '15m' || state.timeframe === '60m') {
        opts.hour = '2-digit'; opts.minute = '2-digit';
      } else if (state.timeframe === '1wk') {
        opts.year = '2-digit';
      }
      return d.toLocaleString('pt-BR', opts).replace(',', '');
    }
    function fmtFullDate(t) {
      return new Date(t * 1000).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit',
        year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    }
    function localIdx(globalIdx) { return globalIdx - state.offset; }

    function setData(data, opts) {
      opts = opts || {};
      state.bars = data.bars || [];
      state.offset = data.offset || 0;
      state.trades = data.trades || [];
      state.overlays = data.overlays || [];
      state.timeframe = data.timeframe || state.timeframe;
      state.selected = data.selected == null ? state.selected : data.selected;
      if (state.selected >= state.trades.length) state.selected = state.trades.length - 1;
      if (!opts.preserveWindow || !state.win.count) {
        var count = opts.windowCount || Math.min(state.bars.length, 170);
        state.win = clampWindow(state.bars.length, state.bars.length - count, count);
      } else {
        state.win = clampWindow(state.bars.length, state.win.start, state.win.count);
      }
      draw();
    }
    function setWindowCount(count) {
      if (!state.bars.length) return;
      if (count === 'all') state.win = clampWindow(state.bars.length, 0, state.bars.length);
      else {
        var end = state.win.end >= 0 ? state.win.end : state.bars.length - 1;
        state.win = clampWindow(state.bars.length, end - count + 1, count);
      }
      draw();
    }
    function focusTrade(index, padding) {
      if (index < 0 || index >= state.trades.length || !state.bars.length) return;
      state.selected = index;
      var t = state.trades[index];
      var sig = localIdx(t.signalIdx), entry = localIdx(t.entryIdx), exit = localIdx(t.exitIdx);
      var span = Math.max(70, exit - sig + 2 * (padding || 34));
      var start = Math.round(sig - (padding || 34));
      state.win = clampWindow(state.bars.length, start, Math.min(state.bars.length, span));
      draw();
    }
    function setSelected(index, focus) {
      state.selected = index;
      if (focus) focusTrade(index); else draw();
    }
    function reset() {
      var count = Math.min(state.bars.length, 170);
      state.win = clampWindow(state.bars.length, state.bars.length - count, count);
      draw();
    }

    function draw() {
      if (!canvas || !canvas.getContext) return;
      var dpr = global.devicePixelRatio || 1;
      var w = canvas.clientWidth || 640;
      var h = canvas.clientHeight || parseInt(canvas.getAttribute('height'), 10) || 320;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      var ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#111c31';
      ctx.fillRect(0, 0, w, h);
      if (!state.bars.length || !state.win.count) {
        ctx.fillStyle = '#9db0d6'; ctx.font = '14px system-ui';
        ctx.fillText('Sem candles para mostrar neste período.', 16, 32);
        state.layout = null;
        return;
      }
      var left = 10, right = Math.max(62, Math.min(78, w * 0.16));
      var top = 14, bottom = 30;
      var plotW = Math.max(40, w - left - right);
      var plotH = Math.max(80, h - top - bottom);
      var volH = state.showVolume ? Math.max(34, plotH * 0.16) : 0;
      var priceH = plotH - volH - (state.showVolume ? 8 : 0);
      var start = state.win.start, end = state.win.end;
      var min = Infinity, max = -Infinity, maxVol = 0;
      for (var i = start; i <= end; i++) {
        var b = state.bars[i];
        min = Math.min(min, b.l); max = Math.max(max, b.h);
        maxVol = Math.max(maxVol, b.v || 0);
      }
      if (state.showOverlays) {
        state.overlays.forEach(function (ov) {
          (ov.series || []).forEach(function (series) {
            for (var j = start; j <= end; j++) {
              if (series[j] != null && isFinite(series[j])) {
                min = Math.min(min, series[j]); max = Math.max(max, series[j]);
              }
            }
          });
        });
      }
      var sel = state.trades[state.selected];
      if (sel && state.showTrades) {
        [sel.entry, sel.stop, sel.target].forEach(function (v) {
          if (v != null && isFinite(v)) { min = Math.min(min, v); max = Math.max(max, v); }
        });
      }
      if (!isFinite(min) || !isFinite(max)) { min = 0; max = 1; }
      var pad = (max - min) * 0.07 || Math.max(0.01, max * 0.01);
      min -= pad; max += pad;
      var stepX = plotW / state.win.count;
      var X = function (idx) { return left + (idx - start + 0.5) * stepX; };
      var Y = function (v) { return top + (max - v) / (max - min) * priceH; };
      state.layout = { left: left, right: right, top: top, plotW: plotW,
        priceH: priceH, volH: volH, min: min, max: max, stepX: stepX, w: w, h: h };

      // grade + eixo de preço
      ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
      niceTicks(min, max, 6).forEach(function (tick) {
        var y = Y(tick);
        ctx.strokeStyle = 'rgba(71,95,143,.28)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + plotW, y); ctx.stroke();
        ctx.fillStyle = '#9db0d6'; ctx.textAlign = 'left';
        ctx.fillText(tick.toFixed(2).replace('.', ','), left + plotW + 7, y);
      });

      // faixa risco/recompensa da operação selecionada (atrás dos candles)
      if (sel && state.showTrades) {
        var x1 = X(localIdx(sel.entryIdx)) - stepX / 2;
        var x2 = X(localIdx(sel.exitIdx)) + stepX / 2;
        x1 = clamp(x1, left, left + plotW); x2 = clamp(x2, left, left + plotW);
        if (x2 > x1) {
          if (sel.stop != null) {
            ctx.fillStyle = 'rgba(248,113,113,.13)';
            ctx.fillRect(x1, Math.min(Y(sel.entry), Y(sel.stop)), x2 - x1,
              Math.abs(Y(sel.stop) - Y(sel.entry)));
          }
          if (sel.target != null) {
            ctx.fillStyle = 'rgba(52,211,153,.13)';
            ctx.fillRect(x1, Math.min(Y(sel.entry), Y(sel.target)), x2 - x1,
              Math.abs(Y(sel.target) - Y(sel.entry)));
          }
        }
      }

      // volume
      if (state.showVolume && maxVol > 0) {
        var volTop = top + priceH + 8;
        ctx.fillStyle = '#64748b'; ctx.textAlign = 'left';
        ctx.fillText('Volume', left + 2, volTop + 7);
        for (var vi = start; vi <= end; vi++) {
          var vb = state.bars[vi];
          var vh = (vb.v || 0) / maxVol * (volH - 4);
          ctx.fillStyle = vb.c >= vb.o ? 'rgba(52,211,153,.45)' : 'rgba(248,113,113,.45)';
          ctx.fillRect(X(vi) - Math.max(0.5, stepX * 0.32), volTop + volH - vh,
            Math.max(1, stepX * 0.64), vh);
        }
      }

      // indicadores/médias
      if (state.showOverlays) {
        state.overlays.forEach(function (ov) {
          (ov.series || []).forEach(function (series, si) {
            ctx.strokeStyle = ov.color || '#facc15';
            ctx.globalAlpha = si === 1 ? 0.55 : 0.95;
            ctx.lineWidth = si === 1 ? 1 : 1.6;
            ctx.beginPath();
            var started = false;
            for (var oi = start; oi <= end; oi++) {
              var v = series[oi];
              if (v == null || !isFinite(v)) { started = false; continue; }
              if (!started) { ctx.moveTo(X(oi), Y(v)); started = true; }
              else ctx.lineTo(X(oi), Y(v));
            }
            ctx.stroke(); ctx.globalAlpha = 1;
          });
        });
      }

      // candles
      var bodyW = clamp(stepX * 0.68, 1, 18);
      for (var ci = start; ci <= end; ci++) {
        var c = state.bars[ci], up = c.c >= c.o;
        var color = up ? '#34d399' : '#f87171';
        ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(X(ci), Y(c.h)); ctx.lineTo(X(ci), Y(c.l)); ctx.stroke();
        var yO = Y(c.o), yC = Y(c.c);
        ctx.fillRect(X(ci) - bodyW / 2, Math.min(yO, yC), bodyW,
          Math.max(1, Math.abs(yC - yO)));
      }

      // linhas entrada/stop/alvo da selecionada
      if (sel && state.showTrades) {
        var geo = tradeGeometry(sel);
        var lines = [
          { v: sel.entry, color: '#38bdf8', label: 'Entrada ' + fmtPrice(sel.entry) },
          { v: sel.stop, color: '#f87171',
            label: sel.stop == null ? '' : 'Stop ' + fmtPrice(sel.stop) + ' (−1R)' },
          { v: sel.target, color: '#34d399',
            label: sel.target == null ? '' : 'Alvo ' + fmtPrice(sel.target) +
              (geo && geo.targetR != null ? ' (+' + geo.targetR.toFixed(2).replace('.', ',') + 'R)' : '') }
        ];
        ctx.font = 'bold 11px system-ui';
        lines.forEach(function (ln) {
          if (ln.v == null || !isFinite(ln.v)) return;
          var y = Y(ln.v);
          ctx.strokeStyle = ln.color; ctx.lineWidth = 1.4;
          ctx.setLineDash([6, 4]);
          ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          var tw = ctx.measureText(ln.label).width + 12;
          var lx = left + plotW - tw - 4;
          ctx.fillStyle = 'rgba(8,15,30,.88)';
          ctx.fillRect(lx, y - 10, tw, 20);
          ctx.fillStyle = ln.color; ctx.textAlign = 'left';
          ctx.fillText(ln.label, lx + 6, y + 0.5);
        });
      }

      // marcadores de todas as operações visíveis
      if (state.showTrades) {
        state.trades.forEach(function (t, ti) {
          var sigI = localIdx(t.signalIdx), entI = localIdx(t.entryIdx), exI = localIdx(t.exitIdx);
          var isSel = ti === state.selected;
          if (sigI >= start && sigI <= end) {
            var sb = state.bars[sigI];
            var sy = t.side === 1 ? Y(sb.l) + 10 : Y(sb.h) - 10;
            ctx.fillStyle = '#facc15';
            ctx.beginPath();
            ctx.moveTo(X(sigI), sy - 5); ctx.lineTo(X(sigI) + 5, sy);
            ctx.lineTo(X(sigI), sy + 5); ctx.lineTo(X(sigI) - 5, sy);
            ctx.closePath(); ctx.fill();
          }
          if (entI >= start && entI <= end) {
            ctx.fillStyle = t.side === 1 ? '#34d399' : '#f87171';
            ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.2;
            ctx.beginPath();
            if (t.side === 1) {
              ctx.moveTo(X(entI), Y(t.entry) + (isSel ? 13 : 9));
              ctx.lineTo(X(entI) - (isSel ? 7 : 5), Y(t.entry) + (isSel ? 24 : 17));
              ctx.lineTo(X(entI) + (isSel ? 7 : 5), Y(t.entry) + (isSel ? 24 : 17));
            } else {
              ctx.moveTo(X(entI), Y(t.entry) - (isSel ? 13 : 9));
              ctx.lineTo(X(entI) - (isSel ? 7 : 5), Y(t.entry) - (isSel ? 24 : 17));
              ctx.lineTo(X(entI) + (isSel ? 7 : 5), Y(t.entry) - (isSel ? 24 : 17));
            }
            ctx.closePath(); ctx.fill(); ctx.stroke();
          }
          if (exI >= start && exI <= end) {
            ctx.fillStyle = t.netR >= 0 ? '#fbbf24' : '#e8eefc';
            ctx.strokeStyle = '#0f172a';
            ctx.beginPath(); ctx.arc(X(exI), Y(t.exit), isSel ? 5 : 3.5, 0, 7);
            ctx.fill(); ctx.stroke();
          }
        });
      }

      // eixo de datas
      ctx.fillStyle = '#9db0d6'; ctx.font = '11px system-ui';
      var tickCount = Math.min(6, state.win.count);
      for (var di = 0; di < tickCount; di++) {
        var idx = start + Math.round(di * (state.win.count - 1) / Math.max(1, tickCount - 1));
        ctx.textAlign = di === 0 ? 'left' : (di === tickCount - 1 ? 'right' : 'center');
        ctx.fillText(fmtAxisDate(state.bars[idx].t), X(idx), h - 14);
      }

      // crosshair
      if (state.hover && state.hover.idx >= start && state.hover.idx <= end) {
        var hx = X(state.hover.idx);
        ctx.strokeStyle = 'rgba(232,238,252,.55)'; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(hx, top); ctx.lineTo(hx, top + plotH); ctx.stroke();
        if (state.hover.y >= top && state.hover.y <= top + priceH) {
          ctx.beginPath(); ctx.moveTo(left, state.hover.y);
          ctx.lineTo(left + plotW, state.hover.y); ctx.stroke();
          var price = max - (state.hover.y - top) / priceH * (max - min);
          ctx.setLineDash([]);
          ctx.fillStyle = '#e8eefc'; ctx.textAlign = 'left'; ctx.font = 'bold 11px system-ui';
          ctx.fillText(price.toFixed(2).replace('.', ','), left + plotW + 7, state.hover.y);
        }
        ctx.setLineDash([]);
      }
      canvas.setAttribute('aria-label',
        'Gráfico de candles, ' + state.win.count + ' candles visíveis de ' +
        fmtFullDate(state.bars[start].t) + ' a ' + fmtFullDate(state.bars[end].t) +
        '. Arraste para mover, use a roda do mouse ou pinça para zoom.');
    }

    function pointerPos(ev) {
      var r = canvas.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    }
    function idxAt(x) {
      if (!state.layout) return null;
      var rel = (x - state.layout.left) / state.layout.stepX - 0.5;
      return clamp(state.win.start + Math.round(rel), state.win.start, state.win.end);
    }
    function showTooltip(idx, x, y) {
      if (!tooltip || idx == null || !state.bars[idx]) return;
      var b = state.bars[idx];
      var change = b.o ? (b.c / b.o - 1) * 100 : 0;
      var events = [];
      state.trades.forEach(function (t, ti) {
        if (localIdx(t.signalIdx) === idx) events.push('◆ Sinal da operação ' + (ti + 1));
        if (localIdx(t.entryIdx) === idx) {
          events.push((t.side === 1 ? '▲ Compra' : '▼ Venda') + ' op. ' + (ti + 1) +
            ' a ' + fmtPrice(t.entry));
        }
        if (localIdx(t.exitIdx) === idx) {
          events.push('● Saída op. ' + (ti + 1) + ' (' + t.reason + ') a ' +
            fmtPrice(t.exit) + ' · ' + (t.netR >= 0 ? '+' : '') +
            t.netR.toFixed(2).replace('.', ',') + 'R');
        }
      });
      tooltip.innerHTML = '<strong>' + fmtFullDate(b.t) + '</strong><br>' +
        'Abertura ' + fmtPrice(b.o) + ' · Máxima ' + fmtPrice(b.h) + '<br>' +
        'Mínima ' + fmtPrice(b.l) + ' · Fechamento ' + fmtPrice(b.c) +
        ' (' + (change >= 0 ? '+' : '') + change.toFixed(2).replace('.', ',') + '%)<br>' +
        'Volume ' + fmtVol(b.v) +
        (events.length ? '<br><span class="tt-event">' + events.join('<br>') + '</span>' : '');
      tooltip.hidden = false;
      var wrap = canvas.parentElement;
      var maxX = wrap ? wrap.clientWidth - tooltip.offsetWidth - 8 : x + 14;
      tooltip.style.left = clamp(x + 14, 8, Math.max(8, maxX)) + 'px';
      tooltip.style.top = clamp(y + 14, 8, Math.max(8, canvas.clientHeight - tooltip.offsetHeight - 8)) + 'px';
    }
    function hideTooltip() { if (tooltip) tooltip.hidden = true; }

    canvas.addEventListener('pointerdown', function (ev) {
      canvas.setPointerCapture(ev.pointerId);
      var p = pointerPos(ev);
      pointers[ev.pointerId] = p;
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], bb = pointers[ids[1]];
        pinch = { dist: Math.hypot(a.x - bb.x, a.y - bb.y), win: state.win };
        drag = null;
      } else {
        drag = { x: p.x, y: p.y, win: state.win, moved: false };
      }
    });
    canvas.addEventListener('pointermove', function (ev) {
      var p = pointerPos(ev);
      if (pointers[ev.pointerId]) pointers[ev.pointerId] = p;
      var ids = Object.keys(pointers);
      if (pinch && ids.length >= 2) {
        var a = pointers[ids[0]], bb = pointers[ids[1]];
        var dist = Math.hypot(a.x - bb.x, a.y - bb.y);
        if (dist > 0 && pinch.dist > 0) {
          state.win = zoomWindow(pinch.win, state.bars.length, pinch.dist / dist, 0.5);
          draw();
        }
        return;
      }
      if (drag && ev.buttons) {
        var dx = p.x - drag.x;
        if (Math.abs(dx) > 3) drag.moved = true;
        if (drag.moved && state.layout) {
          state.win = panWindow(drag.win, state.bars.length, -dx / state.layout.stepX);
          hideTooltip(); draw();
        }
        return;
      }
      var idx = idxAt(p.x);
      state.hover = { idx: idx, y: p.y };
      draw();
      showTooltip(idx, p.x, p.y);
    });
    function endPointer(ev) {
      var wasDrag = drag && drag.moved;
      delete pointers[ev.pointerId];
      if (Object.keys(pointers).length < 2) pinch = null;
      if (!wasDrag && ev.type === 'pointerup' && state.layout) {
        var p = pointerPos(ev), idx = idxAt(p.x);
        var best = -1, bestDist = 14;
        state.trades.forEach(function (t, ti) {
          [t.entryIdx, t.exitIdx, t.signalIdx].forEach(function (g) {
            var li = localIdx(g);
            if (li < state.win.start || li > state.win.end) return;
            var x = state.layout.left + (li - state.win.start + 0.5) * state.layout.stepX;
            var d = Math.abs(x - p.x);
            if (d < bestDist) { bestDist = d; best = ti; }
          });
        });
        if (best >= 0 && options.onSelectTrade) options.onSelectTrade(best);
        else if (idx != null) showTooltip(idx, p.x, p.y);
      }
      drag = null;
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', function () {
      state.hover = null; hideTooltip(); draw();
    });
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      if (!state.layout) return;
      var p = pointerPos(ev);
      var anchor = clamp((p.x - state.layout.left) / state.layout.plotW, 0, 1);
      state.win = zoomWindow(state.win, state.bars.length,
        ev.deltaY > 0 ? 1.18 : 0.85, anchor);
      draw();
    }, { passive: false });
    canvas.addEventListener('keydown', function (ev) {
      var handled = true;
      if (ev.key === 'ArrowLeft') state.win = panWindow(state.win, state.bars.length, -10);
      else if (ev.key === 'ArrowRight') state.win = panWindow(state.win, state.bars.length, 10);
      else if (ev.key === '+' || ev.key === '=') state.win = zoomWindow(state.win, state.bars.length, 0.8, 0.5);
      else if (ev.key === '-' || ev.key === '_') state.win = zoomWindow(state.win, state.bars.length, 1.25, 0.5);
      else if (ev.key === 'Home') reset();
      else handled = false;
      if (handled) { ev.preventDefault(); draw(); }
    });
    if (global.ResizeObserver) {
      new global.ResizeObserver(function () { draw(); }).observe(canvas);
    } else if (global.addEventListener) {
      global.addEventListener('resize', draw);
    }

    return {
      setData: setData, setWindowCount: setWindowCount, focusTrade: focusTrade,
      setSelected: setSelected, reset: reset, draw: draw,
      setOptions: function (opts) {
        if (opts.showVolume != null) state.showVolume = !!opts.showVolume;
        if (opts.showOverlays != null) state.showOverlays = !!opts.showOverlays;
        if (opts.showTrades != null) state.showTrades = !!opts.showTrades;
        draw();
      },
      getWindow: function () { return state.win; }
    };
  }

  var api = {
    clampWindow: clampWindow, zoomWindow: zoomWindow, panWindow: panWindow,
    niceTicks: niceTicks, tradeGeometry: tradeGeometry,
    consistencyScore: consistencyScore, rankHeatmap: rankHeatmap,
    heatIntensity: heatIntensity, overlaySpecs: overlaySpecs,
    createCandleChart: createCandleChart
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LabVisuals = api;
})(typeof window !== 'undefined' ? window : globalThis);
