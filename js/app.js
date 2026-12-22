/* Interface do Laboratório de Backtest (PWA estática). */
(function () {
  'use strict';
  var S = window.LabStrategies, E = window.LabEngine, P = window.LabProfit, V = window.LabVisuals;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    data: null, mode: 'swing', strategyId: 'padroes60', assetFilter: 'todos',
    barsCache: {}, ctxCache: {}, custom: [], last: null, deferredInstall: null,
    mainChart: null, builderChart: null, selectedTrade: -1,
    builderTrades: [], builderSelected: -1, builderTimer: null,
    heatRows: null, heatTimer: null, heatToken: 0
  };
  var STATUS_HELP = {
    aprovada: 'melhor evidência nos nossos testes até aqui (ainda assim, validar em paper)',
    promissora: 'positiva nos testes, mas concentrada em poucos papéis',
    experimental: 'regra codificável da pesquisa, ainda sem prova nos nossos testes',
    reprovada: 'perdeu nos nossos testes; mantida só como comparação',
    personalizada: 'criada por você no montador; sem nenhuma validação prévia'
  };
  function isBdr(ticker) {
    return !!(state.data && state.data.groups &&
      state.data.groups.bdrs.indexOf(ticker) >= 0);
  }
  function tickerLabel(t) {
    var nome = state.data && state.data.names && state.data.names[t];
    return nome ? t + ' — ' + nome : t;
  }
  function suggestedCost(ticker) { return isBdr(ticker) ? 0.20 : 0.10; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtR(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + 'R'; }
  function fmtDate(t) {
    return new Date(t * 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  }
  function fmtDateTime(t) {
    return new Date(t * 1000).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit',
      year: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  }
  function setStatus(msg) { $('status').textContent = msg || ''; }
  function fmtPrice(v) {
    return v == null || !isFinite(v) ? '—' : 'R$ ' + v.toLocaleString('pt-BR', {
      minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtSigned(v, suffix) {
    return (v >= 0 ? '+' : '') + v.toFixed(2).replace('.', ',') + (suffix || '');
  }
  function debounceState(key, fn, wait) {
    clearTimeout(state[key]);
    state[key] = setTimeout(fn, wait || 180);
  }

  function allStrategies() {
    return S.STRATEGIES.concat(state.custom.map(S.buildCustomStrategy));
  }
  function currentStrategy() {
    return allStrategies().find(function (s) { return s.id === state.strategyId; }) ||
      S.STRATEGIES[0];
  }

  /* ---------- dados ---------- */
  function getBars(ticker, tf) {
    var key = ticker + '|' + tf;
    if (state.barsCache[key]) return state.barsCache[key];
    var raw = null;
    if (tf === '1wk') {
      var daily = getBars(ticker, '1d');
      var weekly = daily ? E.toWeekly(daily) : null;
      state.barsCache[key] = weekly;
      return weekly;
    }
    var entry = state.data && state.data.tickers[ticker];
    raw = entry && entry[tf];
    if (!raw) return null;
    var bars = raw.map(function (a) {
      return { t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] };
    });
    state.barsCache[key] = bars;
    return bars;
  }
  function getContext(ticker, tf, bars) {
    var key = ticker + '|' + tf;
    if (!state.ctxCache[key]) state.ctxCache[key] = E.buildContext(bars);
    return state.ctxCache[key];
  }

  /* ---------- lista de estratégias ---------- */
  function renderStrategies() {
    var list = allStrategies().filter(function (s) {
      return state.mode === 'todos' || s.mode === state.mode || s.mode === 'ambos';
    });
    $('strategyList').innerHTML = list.map(function (s) {
      return '<button class="strategy-item' + (s.id === state.strategyId ? ' active' : '') +
        '" data-id="' + esc(s.id) + '"><span>' + esc(s.name) +
        '<small>' + esc(s.author) + ' · ' + esc(s.timeframes.join(', ')) + '</small></span>' +
        '<span class="status-tag st-' + esc(s.status) + '">' + esc(s.status) + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(
      document.querySelectorAll('.strategy-item'), function (el) {
        el.addEventListener('click', function () { selectStrategy(el.dataset.id); });
      });
    var cur = currentStrategy();
    $('strategyInfo').innerHTML = '<strong>' + esc(cur.name) + '</strong> · ' +
      esc(cur.author) + '<br>' + esc(cur.description) +
      '<br><span class="desc">Selo “' + esc(cur.status) + '”: ' +
      esc(STATUS_HELP[cur.status] || '') + '. Tempo gráfico indicado: ' +
      esc(cur.timeframes.join(', ')) + '.</span>';
    updateTfWarn();
  }

  function updateTfWarn() {
    var s = currentStrategy(), tf = $('timeframe').value;
    $('tfWarn').textContent = s.timeframes.indexOf(tf) < 0
      ? '⚠ ' + tf + ' não é o tempo gráfico indicado para “' + s.name +
        '” (' + s.timeframes.join(', ') + '). Dá para rodar, mas trate como exploração.'
      : '';
  }

  function selectStrategy(id) {
    state.strategyId = id;
    var s = currentStrategy();
    if (s.timeframes.length && s.timeframes.indexOf($('timeframe').value) < 0) {
      $('timeframe').value = s.timeframes[0];
    }
    renderStrategies();
    renderParams();
    updatePeriodInputs();
    if (state.data) scheduleHeatmap();
  }

  function renderParams() {
    var s = currentStrategy();
    if (!s.params.length) {
      $('params').innerHTML = '<p class="desc">Sem parâmetros ajustáveis (regra fixa ou montador).</p>';
      return;
    }
    $('params').innerHTML = s.params.map(function (p) {
      if (p.type === 'bool') {
        return '<label class="check"><input type="checkbox" data-param="' + p.key + '"' +
          (p.def ? ' checked' : '') + '> ' + esc(p.label) + '</label>';
      }
      if (p.type === 'select') {
        return '<label>' + esc(p.label) + '<select data-param="' + p.key + '">' +
          p.options.map(function (o) {
            return '<option value="' + esc(o.value) + '"' +
              (o.value === p.def ? ' selected' : '') + '>' + esc(o.label) + '</option>';
          }).join('') + '</select></label>';
      }
      return '<label>' + esc(p.label) +
        '<input type="number" data-param="' + p.key + '" value="' + p.def +
        '" step="' + (p.step || 0.1) + '"></label>';
    }).join('');
  }

  function readParams() {
    var s = currentStrategy(), out = S.defaultParams(s);
    Array.prototype.forEach.call(document.querySelectorAll('[data-param]'), function (el) {
      var key = el.dataset.param;
      var spec = s.params.find(function (p) { return p.key === key; });
      if (!spec) return;
      if (spec.type === 'bool') out[key] = el.checked;
      else if (spec.type === 'select') out[key] = el.value;
      else { var v = parseFloat(el.value); out[key] = isNaN(v) ? spec.def : v; }
    });
    return out;
  }

  function updatePeriodInputs() {
    var bars = getBars($('ticker').value, $('timeframe').value);
    if (!bars || !bars.length) return;
    var iso = function (t) { return new Date(t * 1000).toISOString().slice(0, 10); };
    $('dateFrom').value = iso(bars[0].t);
    $('dateTo').value = iso(bars[bars.length - 1].t);
  }

  /* ---------- backtest ---------- */
  function periodIndexes(bars) {
    var from = $('dateFrom').value ? Date.parse($('dateFrom').value + 'T00:00:00Z') / 1000 : 0;
    var to = $('dateTo').value ? Date.parse($('dateTo').value + 'T23:59:59Z') / 1000 : Infinity;
    var fromIdx = bars.findIndex(function (b) { return b.t >= from; });
    if (fromIdx < 0) fromIdx = 0;
    var toIdx = bars.length - 1;
    while (toIdx > 0 && bars[toIdx].t > to) toIdx--;
    return { fromIdx: fromIdx, toIdx: toIdx };
  }

  function runOne(ticker, tf, strategy, params, costOverride) {
    var bars = getBars(ticker, tf);
    if (!bars || bars.length < 60) return null;
    var idx = periodIndexes(bars);
    return {
      bars: bars, idx: idx,
      result: E.runBacktest(bars, strategy, {
        params: params,
        costPct: costOverride != null ? costOverride : (parseFloat($('costPct').value) || 0),
        zeragem: $('zeragem').checked,
        fromIdx: idx.fromIdx, toIdx: idx.toIdx,
        context: getContext(ticker, tf, bars)
      })
    };
  }

  function metricCard(k, v, cls, hint) {
    return '<div class="metric"><div class="k">' + k + '</div>' +
      '<div class="v ' + (cls || '') + '">' + v + '</div>' +
      (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
  }

  function renderVerdict(m, split, ticker) {
    var blocksPos = split.blocks.filter(function (b) { return b.netR > 0; }).length;
    var parts = [], cls = 'mixed';
    if (!m.ops) {
      $('verdict').className = 'verdict mixed';
      $('verdict').innerHTML = '<strong>Veredito: sem operações.</strong> ' +
        'A regra nunca disparou neste papel/período — não dá para concluir nada. ' +
        'Tente outro papel, tempo gráfico ou período maior.';
      return;
    }
    if (m.ops < 20) parts.push('amostra pequena (' + m.ops +
      ' operações): o resultado pode ser sorte');
    if (m.netR > 0 && split.test.netR > 0 && m.costDoubleR > 0 && blocksPos >= 3) {
      cls = 'good';
      parts.unshift('passou nos testes básicos do passado');
    } else if (m.netR <= 0) {
      cls = 'bad';
      parts.unshift('perdeu dinheiro no passado, já com custo');
    } else {
      parts.unshift('resultado misto no passado — leia os alertas abaixo');
    }
    if (split.test.netR <= 0 && m.netR > 0) parts.push(
      'o trecho final (teste cronológico) foi ' + fmtR(split.test.netR) +
      ': o ganho ficou concentrado no começo do período');
    if (m.costDoubleR <= 0 && m.netR > 0) parts.push(
      'com o custo dobrado vira ' + fmtR(m.costDoubleR) +
      ': margem fina demais para spread/slippage reais');
    if (blocksPos <= 2) parts.push('só ' + blocksPos +
      ' de 4 blocos do período foram positivos');
    if (m.worstR < -3) parts.push('a pior operação foi ' + fmtR(m.worstR) +
      ' (gap atravessando o stop): risco real maior que o planejado');
    if (isBdr(ticker)) parts.push('é BDR: parte do resultado é o dólar, não a estratégia');
    $('verdict').className = 'verdict ' + cls;
    $('verdict').innerHTML = '<strong>Veredito: ' + esc(parts.join('; ')) + '.</strong> ' +
      'Isto é passado, não promessa: a prova é simular daqui para frente (paper) sem mudar as regras.';
  }

  function drawLine(canvas, points, color, zeroLine) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight || parseInt(canvas.getAttribute('height'), 10);
    canvas.width = w * dpr; canvas.height = h * dpr;
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    if (points.length < 2) {
      ctx.fillStyle = '#9db0d6'; ctx.font = '13px system-ui';
      ctx.fillText('Sem operações no período.', 12, 24);
      return;
    }
    var min = Math.min.apply(null, points), max = Math.max.apply(null, points);
    if (zeroLine) { min = Math.min(min, 0); max = Math.max(max, 0); }
    var pad = (max - min) * 0.08 || 1; min -= pad; max += pad;
    var X = function (i) { return 8 + (w - 16) * i / (points.length - 1); };
    var Y = function (v) { return h - 8 - (h - 16) * (v - min) / (max - min); };
    if (zeroLine) {
      ctx.strokeStyle = '#2a3a5f'; ctx.beginPath();
      ctx.moveTo(0, Y(0)); ctx.lineTo(w, Y(0)); ctx.stroke();
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.beginPath();
    points.forEach(function (v, i) { i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v)); });
    ctx.stroke();
    ctx.fillStyle = '#9db0d6'; ctx.font = '11px system-ui';
    ctx.fillText(max.toFixed(1), 8, 14);
    ctx.fillText(min.toFixed(1), 8, h - 6);
    return { X: X, Y: Y, min: min, max: max };
  }

  function renderResult(ticker, tf, strategy, run) {
    var m = run.result.metrics, trades = run.result.trades;
    var riskBrl = parseFloat($('riskBrl').value) || 0;
    $('resultTitle').textContent = strategy.name + ' — ' + ticker + ' ' + tf +
      ($('zeragem').checked ? ' · com zeragem' : ' · sem zeragem');
    $('metrics').innerHTML =
      metricCard('Resultado total', fmtR(m.netR), m.netR >= 0 ? 'pos' : 'neg',
        'soma de todas as operações, já com custo') +
      metricCard('Operações', m.ops, '', m.ops < 20 ? 'poucas: conclusão fraca' : 'quantidade razoável') +
      metricCard('Acerto', (m.winRate * 100).toFixed(0) + '%', '',
        'sozinho não diz nada: importa quanto ganha quando acerta') +
      metricCard('Por operação', fmtR(m.avgR), m.avgR >= 0 ? 'pos' : 'neg',
        'média de cada operação') +
      metricCard('Pior sequência (drawdown)', fmtR(m.maxDrawdownR), 'neg',
        'maior queda acumulada no caminho') +
      metricCard('Pior operação', fmtR(m.worstR), 'neg', 'maior perda individual') +
      metricCard('Se o custo dobrar', fmtR(m.costDoubleR), m.costDoubleR >= 0 ? 'pos' : 'neg',
        'teste de margem: continua positivo?') +
      (riskBrl ? metricCard('Em reais (simulação)', 'R$ ' + (m.netR * riskBrl).toFixed(2),
        m.netR >= 0 ? 'pos' : 'neg',
        'arriscando R$ ' + riskBrl.toFixed(0) + ' por operação, no passado') : '');

    var bars = run.bars;
    var split = E.splitMetrics(trades, bars[run.idx.fromIdx].t, bars[run.idx.toIdx].t);
    function row(label, mm) {
      return '<tr><td>' + label + '</td><td>' + mm.ops + '</td><td>' +
        (mm.winRate * 100).toFixed(0) + '%</td><td class="' +
        (mm.netR >= 0 ? 'pos' : 'neg') + '">' + fmtR(mm.netR) + '</td><td>' +
        fmtR(mm.maxDrawdownR) + '</td></tr>';
    }
    var t0 = bars[run.idx.fromIdx].t, t1 = bars[run.idx.toIdx].t;
    var at = function (f) { return fmtDate(t0 + (t1 - t0) * f); };
    $('splitTable').innerHTML = '<table><thead><tr><th>Trecho do período</th><th>Operações</th>' +
      '<th>Acerto</th><th>Resultado</th><th>Pior sequência</th></tr></thead><tbody>' +
      row('Treino — primeiros 60% (' + at(0) + ' a ' + at(0.6) + ')', split.train) +
      row('Teste cronológico — últimos 40% (' + at(0.6) + ' a ' + at(1) + ')', split.test) +
      split.blocks.map(function (b, i) {
        return row('Bloco ' + (i + 1) + ' de 4 (' + at(i / 4) + ' a ' + at((i + 1) / 4) + ')', b);
      }).join('') +
      '</tbody></table>';
    renderVerdict(m, split, ticker);

    var equity = [0], acc = 0;
    trades.forEach(function (t) { acc += t.netR; equity.push(acc); });
    drawLine($('equityChart'), equity, acc >= 0 ? '#34d399' : '#f87171', true);

    var slice = bars.slice(run.idx.fromIdx, run.idx.toIdx + 1);
    var overlays = overlaySeries(strategy, readParams(), ticker, tf, bars, run.idx);
    renderChartLegend(overlays);
    state.selectedTrade = trades.length - 1;
    if (state.mainChart) {
      state.mainChart.setData({
        bars: slice, offset: run.idx.fromIdx, trades: trades,
        overlays: overlays, selected: state.selectedTrade, timeframe: tf
      }, { windowCount: 170 });
      state.mainChart.setOptions({
        showVolume: $('showVolume').checked,
        showOverlays: $('showOverlays').checked,
        showTrades: $('showTrades').checked
      });
      if (trades.length) state.mainChart.focusTrade(state.selectedTrade);
      var win = state.mainChart.getWindow();
      $('chartWindowInfo').textContent = slice.length + ' candles no período · ' +
        win.count + ' visíveis (foco na última operação)';
    }
    $('selectedTradeDetails').innerHTML = trades.length
      ? tradeDetailsHtml(trades[state.selectedTrade], state.selectedTrade, trades.length)
      : tradeDetailsHtml(null, 0, 0);

    $('tradesTable').innerHTML = trades.length
      ? '<table><thead><tr><th>Entrada</th><th>Lado</th><th>Preço</th><th>Stop</th>' +
        '<th>Saída</th><th>Preço saída</th><th>Motivo</th><th>R líquido</th></tr></thead><tbody>' +
        trades.map(function (t, ti) {
          return '<tr class="trade-row' + (ti === state.selectedTrade ? ' selected' : '') + '" data-index="' + ti + '" title="Clique para ver entrada, stop e alvo no gráfico"><td>' + fmtDateTime(t.entryTime) + '</td><td>' +
            (t.side === 1 ? 'Compra' : 'Venda') + (t.note ? ' · ' + esc(t.note) : '') +
            '</td><td>' + t.entry.toFixed(2) + '</td><td>' +
            (t.stop == null ? 'sem stop' : t.stop.toFixed(2)) + '</td><td>' +
            fmtDateTime(t.exitTime) + '</td><td>' + t.exit.toFixed(2) + '</td><td>' +
            esc(t.reason) + '</td><td class="' + (t.netR >= 0 ? 'pos' : 'neg') + '">' +
            fmtR(t.netR) + '</td></tr>';
        }).join('') + '</tbody></table>'
      : '<p class="desc" style="padding:0.7rem">Nenhuma operação no período.</p>';
    Array.prototype.forEach.call(document.querySelectorAll('tr.trade-row'), function (row) {
      row.addEventListener('click', function () {
        selectMainTrade(Number(row.dataset.index), true);
        $('priceChart').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    $('tradesCsvBtn').disabled = !trades.length;
    state.last = { ticker: ticker, tf: tf, strategy: strategy, trades: trades };
  }

  function runCurrent() {
    var ticker = $('ticker').value, tf = $('timeframe').value;
    var strategy = currentStrategy();
    var run = runOne(ticker, tf, strategy, readParams());
    if (!run) { setStatus('Sem dados suficientes para ' + ticker + ' em ' + tf + '.'); return; }
    setStatus(strategy.timeframes.indexOf(tf) < 0
      ? 'Atenção: ' + tf + ' não é o tempo gráfico indicado para esta estratégia (' +
        strategy.timeframes.join(', ') + '). Resultado exploratório.'
      : '');
    renderResult(ticker, tf, strategy, run);
    computeHeatmap();
    scheduleBuilderPreview();
  }

  /* ---------- gráfico de candles / detalhes da operação ---------- */
  function overlaySeries(strategy, params, ticker, tf, bars, idx) {
    var specs = V.overlaySpecs(strategy, params);
    if (!specs.length) return [];
    var ctx = getContext(ticker, tf, bars);
    return specs.map(function (spec) {
      var series = [];
      if (spec.kind === 'ema') series = [ctx.ema(spec.period)];
      else if (spec.kind === 'sma') series = [ctx.sma(spec.period)];
      else if (spec.kind === 'vwap') series = [ctx.vwap()];
      else if (spec.kind === 'bollinger') {
        var bb = ctx.bollinger(spec.period, spec.mult);
        series = [bb.upper, bb.mid, bb.lower];
      }
      return {
        label: spec.label, color: spec.color,
        series: series.map(function (arr) { return arr.slice(idx.fromIdx, idx.toIdx + 1); })
      };
    });
  }

  function renderChartLegend(overlays) {
    $('chartLegend').innerHTML = overlays.length
      ? overlays.map(function (ov) {
          return '<span><span class="legend-swatch" style="background:' + ov.color +
            '"></span>' + esc(ov.label) + '</span>';
        }).join('') +
        '<span>Faixa vermelha = risco até o stop · verde = ganho até o alvo</span>'
      : '<span>Esta estratégia não usa média/indicador de preço desenhável; candles, volume e operações continuam visíveis.</span>';
  }

  function tradeDetailsHtml(trade, index, total) {
    if (!trade) {
      return '<strong>Nenhuma operação selecionada.</strong> Quando a regra gerar ' +
        'uma operação, aqui aparecem sinal, entrada, stop, alvo e saída.';
    }
    var g = V.tradeGeometry(trade);
    var stopTxt = g.hasStop
      ? fmtPrice(g.stop) + ' (−1R · ' + g.stopDistancePct.toFixed(2).replace('.', ',') + '% da entrada)'
      : 'sem stop na regra (risco de referência, observe a pior perda)';
    var targetTxt = g.hasTarget
      ? fmtPrice(g.target) + (g.targetR != null
          ? ' (' + fmtSigned(g.targetR, 'R') + ' · ' +
            g.targetDistancePct.toFixed(2).replace('.', ',') + '% da entrada)' : '')
      : 'sem alvo fixo (saída por sinal/tempo/zeragem)';
    return '<strong>Operação ' + (index + 1) + ' de ' + total + ' · ' + g.sideLabel +
      (trade.note ? ' · ' + esc(trade.note) : '') + '</strong>' +
      '<div class="trade-grid">' +
      '<div class="trade-stat"><small>Sinal</small><strong>' + fmtDateTime(trade.signalTime || trade.entryTime) +
        '</strong><br><span class="desc">fechamento do candle anterior à entrada</span></div>' +
      '<div class="trade-stat"><small>Entrada</small><strong>' + fmtPrice(g.entry) +
        '</strong><br><span class="desc">abertura seguinte ao sinal</span></div>' +
      '<div class="trade-stat"><small>Stop</small><strong class="neg">' + stopTxt + '</strong></div>' +
      '<div class="trade-stat"><small>Alvo</small><strong class="pos">' + targetTxt + '</strong></div>' +
      '<div class="trade-stat"><small>Saída</small><strong>' + fmtPrice(trade.exit) +
        '</strong><br><span class="desc">' + fmtDateTime(trade.exitTime) + ' · ' +
        esc(trade.reason) + ' · ' + trade.barsHeld + ' candle(s)</span></div>' +
      '<div class="trade-stat"><small>Resultado</small><strong class="' +
        (trade.netR >= 0 ? 'pos' : 'neg') + '">' + fmtR(trade.netR) +
        '</strong><br><span class="desc">já com custo de ' + fmtR(trade.costR).replace('+', '') + '</span></div>' +
      '</div>';
  }

  function selectMainTrade(index, focus) {
    if (!state.last || index < 0 || index >= state.last.trades.length) return;
    state.selectedTrade = index;
    if (state.mainChart) {
      if (focus) state.mainChart.focusTrade(index);
      else state.mainChart.setSelected(index, false);
    }
    $('selectedTradeDetails').innerHTML =
      tradeDetailsHtml(state.last.trades[index], index, state.last.trades.length);
    Array.prototype.forEach.call(document.querySelectorAll('tr.trade-row'), function (row) {
      row.classList.toggle('selected', Number(row.dataset.index) === index);
    });
  }

  function initCharts() {
    if (!V || state.mainChart) return;
    state.mainChart = V.createCandleChart($('priceChart'), {
      tooltip: $('priceTooltip'),
      onSelectTrade: function (i) { selectMainTrade(i, false); }
    });
    state.builderChart = V.createCandleChart($('builderChart'), {
      tooltip: $('builderTooltip'),
      onSelectTrade: function (i) { selectBuilderTrade(i, false); }
    });
  }

  /* ---------- prévia dinâmica do montador ---------- */
  function readBuilderConfig() {
    return {
      id: 'preview', name: $('bName').value.trim() || 'Estratégia em edição',
      mode: state.mode === 'day' ? 'day' : 'swing',
      contexto: $('bContexto').value, localizacao: $('bLocalizacao').value,
      gatilho: $('bGatilho').value, confirmacao: $('bConfirmacao').value,
      stopAtr: parseFloat($('bStopAtr').value) || 1,
      targetR: isNaN(parseFloat($('bTargetR').value)) ? 2 : parseFloat($('bTargetR').value),
      maxBars: parseInt($('bMaxBars').value, 10) || 20
    };
  }

  function selectBuilderTrade(index, focus) {
    if (index < 0 || index >= state.builderTrades.length) return;
    state.builderSelected = index;
    $('builderTradeSelect').value = String(index);
    $('builderPrevTrade').disabled = index <= 0;
    $('builderNextTrade').disabled = index >= state.builderTrades.length - 1;
    $('builderTradeDetails').innerHTML =
      tradeDetailsHtml(state.builderTrades[index], index, state.builderTrades.length);
    if (state.builderChart) {
      if (focus) state.builderChart.focusTrade(index);
      else state.builderChart.setSelected(index, false);
    }
  }

  function renderBuilderPreview() {
    if (!state.data || !state.builderChart) return;
    var ticker = $('ticker').value, tf = $('timeframe').value;
    var bars = getBars(ticker, tf);
    if (!bars || bars.length < 60) {
      $('builderPreviewSummary').textContent =
        'Sem dados suficientes para a prévia em ' + ticker + ' ' + tf + '.';
      $('builderTradeDetails').innerHTML = tradeDetailsHtml(null, 0, 0);
      state.builderChart.setData({ bars: [], trades: [], overlays: [], timeframe: tf });
      return;
    }
    var config = readBuilderConfig();
    var strategy = S.buildCustomStrategy(config);
    var idx = periodIndexes(bars);
    var result;
    try {
      result = E.runBacktest(bars, strategy, {
        params: {}, costPct: parseFloat($('costPct').value) || 0,
        zeragem: $('zeragem').checked, fromIdx: idx.fromIdx, toIdx: idx.toIdx,
        context: getContext(ticker, tf, bars)
      });
    } catch (err) {
      $('builderPreviewSummary').textContent = 'Não consegui calcular a prévia: ' + err.message;
      return;
    }
    var trades = result.trades, m = result.metrics;
    state.builderTrades = trades;
    state.builderSelected = trades.length - 1;
    $('builderPreviewBadge').textContent = ticker + ' · ' + tf + ' · sem salvar';
    $('builderPreviewSummary').innerHTML = trades.length
      ? '<strong>' + m.ops + ' operações</strong> no passado · resultado ' +
        '<strong class="' + (m.netR >= 0 ? 'pos' : 'neg') + '">' + fmtR(m.netR) +
        '</strong> · acerto ' + (m.winRate * 100).toFixed(0) + '% · pior sequência ' +
        fmtR(m.maxDrawdownR) + '. Mostrando a <strong>última operação</strong>: ' +
        'mude um bloco e veja entrada, stop e alvo se moverem.'
      : '<strong>Nenhuma operação</strong> com estes blocos em ' + ticker + ' ' + tf +
        ' no período. Afrouxe um filtro, troque o gatilho ou amplie o período.';
    $('builderTradeSelect').innerHTML = trades.length
      ? trades.map(function (t, i) {
          return '<option value="' + i + '">Operação ' + (i + 1) + ' · ' +
            fmtDateTime(t.entryTime) + ' · ' + (t.side === 1 ? 'compra' : 'venda') +
            ' · ' + fmtR(t.netR) + '</option>';
        }).join('')
      : '<option value="">Sem operações</option>';
    $('builderTradeSelect').disabled = !trades.length;
    $('builderPrevTrade').disabled = trades.length <= 1;
    $('builderNextTrade').disabled = true;
    var overlays = overlaySeries(strategy, {}, ticker, tf, bars, idx);
    state.builderChart.setData({
      bars: bars.slice(idx.fromIdx, idx.toIdx + 1), offset: idx.fromIdx,
      trades: trades, overlays: overlays, selected: state.builderSelected,
      timeframe: tf
    }, { windowCount: 170 });
    if (trades.length) selectBuilderTrade(state.builderSelected, true);
    else $('builderTradeDetails').innerHTML = tradeDetailsHtml(null, 0, 0);
  }
  function scheduleBuilderPreview() {
    debounceState('builderTimer', renderBuilderPreview, 160);
  }

  /* ---------- mapa de calor da estratégia selecionada ---------- */
  function heatCriterionLabel(criterion) {
    return {
      consistencia: 'nota de consistência',
      liquido: 'resultado líquido total',
      porOperacao: 'resultado por operação',
      drawdown: 'menor pior sequência (drawdown mais perto de zero)'
    }[criterion] || criterion;
  }
  function heatMainValue(row, criterion) {
    if (!row.metrics.ops) return 'sem operações';
    if (criterion === 'liquido') return fmtR(row.metrics.netR);
    if (criterion === 'porOperacao') return fmtR(row.metrics.avgR) + '/op';
    if (criterion === 'drawdown') return fmtR(row.metrics.maxDrawdownR);
    return 'nota ' + row.score.toFixed(1).replace('.', ',');
  }

  function renderHeatmap() {
    if (!state.heatRows) return;
    var criterion = $('heatmapCriterion').value;
    var groups = [
      { key: 'acoes', title: 'Ações brasileiras — da melhor para a pior neste critério' },
      { key: 'bdrs', title: 'BDRs — da melhor para a pior neste critério (dólar embutido)' }
    ];
    var maxAbs = 0;
    state.heatRows.forEach(function (r) {
      var v = V.rankHeatmap([r], criterion)[0].heatValue;
      if (isFinite(v)) maxAbs = Math.max(maxAbs, Math.abs(v));
    });
    $('heatmap').innerHTML = groups.map(function (group) {
      var rows = V.rankHeatmap(state.heatRows.filter(function (r) {
        return r.group === group.key;
      }), criterion);
      if (!rows.length) return '';
      return '<h4 class="heatmap-group-title">' + group.title + '</h4>' +
        '<div class="heatmap-grid">' + rows.map(function (r) {
          var m = r.metrics;
          var intensity = V.heatIntensity(r.heatValue, maxAbs);
          var bg = !m.ops ? 'rgba(148,163,184,.12)'
            : r.heatValue >= 0
              ? 'rgba(52,211,153,' + (0.08 + intensity * 0.42).toFixed(3) + ')'
              : 'rgba(248,113,113,' + (0.08 + intensity * 0.42).toFixed(3) + ')';
          var blocksPos = r.split.blocks.filter(function (b) { return b.netR > 0; }).length;
          var arrow = !m.ops ? '○' : (r.heatValue > 0 ? '▲' : (r.heatValue < 0 ? '▼' : '●'));
          return '<button type="button" class="heat-tile' +
            (r.ticker === $('ticker').value ? ' current' : '') +
            '" data-heat-ticker="' + r.ticker + '" style="background:' + bg + '"' +
            ' aria-label="Abrir teste de ' + esc(tickerLabel(r.ticker)) + '">' +
            '<span class="rank">' + arrow + ' #' + r.rank + ' em ' +
              (group.key === 'bdrs' ? 'BDRs' : 'ações') + '</span>' +
            '<span class="ticker">' + r.ticker + '</span>' +
            '<span class="asset-name">' + esc(tickerLabel(r.ticker).split(' — ')[1] || '') + '</span>' +
            '<span class="heat-main">' + heatMainValue(r, criterion) + '</span>' +
            '<span class="heat-meta">Total ' + fmtR(m.netR) + ' · ' + m.ops + ' ops · acerto ' +
              (m.winRate * 100).toFixed(0) + '%<br>' + fmtR(m.avgR) + '/op · pior sequência ' +
              fmtR(m.maxDrawdownR) + '<br>Teste final ' + fmtR(r.split.test.netR) +
              ' · ' + blocksPos + '/4 blocos positivos</span>' +
            (m.ops > 0 && m.ops < 20
              ? '<span class="sample-warn">⚠ amostra pequena</span>' : '') +
            (!m.ops ? '<span class="sample-warn">regra nunca disparou</span>' : '') +
            '</button>';
        }).join('') + '</div>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('[data-heat-ticker]'), function (el) {
      el.addEventListener('click', function () {
        var ticker = el.dataset.heatTicker;
        if (state.assetFilter !== 'todos' &&
            (state.assetFilter === 'bdrs') !== isBdr(ticker)) {
          state.assetFilter = 'todos';
          document.querySelectorAll('.asset-tabs button').forEach(function (x) {
            x.classList.toggle('active', x.dataset.asset === 'todos');
          });
          renderTickerOptions(ticker);
        }
        $('ticker').value = ticker;
        $('bdrWarn').hidden = !isBdr(ticker);
        if (isBdr(ticker) && (parseFloat($('costPct').value) || 0) < 0.20) {
          $('costPct').value = '0.20';
        }
        runCurrent();
        scheduleBuilderPreview();
        $('resultTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function computeHeatmap() {
    if (!state.data) return;
    var token = ++state.heatToken;
    var strategy = currentStrategy(), tf = $('timeframe').value;
    var params = readParams();
    var userCost = parseFloat($('costPct').value) || 0;
    var groups = state.data.groups || { acoes: [], bdrs: [] };
    var queue = groups.acoes.map(function (t) { return { ticker: t, group: 'acoes' }; })
      .concat(groups.bdrs.map(function (t) { return { ticker: t, group: 'bdrs' }; }));
    var rows = [], pos = 0;
    $('heatmapContext').textContent = 'Calculando “' + strategy.name + '” em ' + tf +
      ', período ' + $('dateFrom').value + ' a ' + $('dateTo').value +
      ', custo ' + userCost.toFixed(2).replace('.', ',') + '% nas ações e no mínimo 0,20% nas BDRs' +
      ($('zeragem').checked ? ', com zeragem' : ', sem zeragem') + '…';
    function chunk() {
      if (token !== state.heatToken) return;
      var end = Math.min(queue.length, pos + 6);
      for (; pos < end; pos++) {
        var item = queue[pos];
        var cost = item.group === 'bdrs' ? Math.max(userCost, 0.20) : userCost;
        var run = runOne(item.ticker, tf, strategy, params, cost);
        if (!run) continue;
        var split = E.splitMetrics(run.result.trades,
          run.bars[run.idx.fromIdx].t, run.bars[run.idx.toIdx].t);
        rows.push({ ticker: item.ticker, group: item.group,
          metrics: run.result.metrics, split: split });
      }
      if (pos < queue.length) { setTimeout(chunk, 0); return; }
      state.heatRows = rows;
      $('heatmapContext').innerHTML = '<strong>' + esc(strategy.name) + '</strong> · ' + tf +
        ' · ' + $('dateFrom').value + ' a ' + $('dateTo').value + ' · custo ' +
        userCost.toFixed(2).replace('.', ',') + '% (BDRs no mínimo 0,20%)' +
        ($('zeragem').checked ? ' · com zeragem' : ' · sem zeragem') +
        ' · ordenado por <strong>' + heatCriterionLabel($('heatmapCriterion').value) +
        '</strong>. Clique num cartão para abrir o teste completo daquele papel.' +
        (strategy.timeframes.indexOf(tf) < 0
          ? ' <strong>Atenção:</strong> ' + tf + ' não é o tempo gráfico indicado para esta estratégia; trate como exploração.'
          : '');
      renderHeatmap();
    }
    chunk();
  }
  function scheduleHeatmap() { debounceState('heatTimer', computeHeatmap, 220); }

  /* ---------- matriz ---------- */
  function runMatrix() {
    var tf = $('timeframe').value;
    var strategies = allStrategies();
    var tickers = Object.keys(state.data.tickers).filter(function (t) {
      if (t === 'CUSTOM') return false;
      if (state.assetFilter === 'acoes') return !isBdr(t);
      if (state.assetFilter === 'bdrs') return isBdr(t);
      return true;
    });
    var paramsNow = readParams();
    setStatus('Rodando matriz em ' + tf + '…');
    $('matrix').innerHTML = '<p class="desc" style="padding:0.7rem">Calculando…</p>';
    var rows = [];
    var ti = 0;
    function nextRow() {
      if (ti >= tickers.length) {
        var head = '<table><thead><tr><th>Papel</th>' + strategies.map(function (s) {
          return '<th title="' + esc(s.name) + '">' + esc(s.name.split('(')[0].trim()) + '</th>';
        }).join('') + '</tr></thead><tbody>';
        $('matrix').innerHTML = head + rows.join('') + '</tbody></table>';
        Array.prototype.forEach.call(document.querySelectorAll('td.cell'), function (td) {
          td.addEventListener('click', function () {
            $('ticker').value = td.dataset.ticker;
            onTickerChange(false);
            selectStrategy(td.dataset.strategy);
            runCurrent();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          });
        });
        setStatus('Matriz pronta: ' + tf + ', período ' + $('dateFrom').value +
          ' a ' + $('dateTo').value + ', custo ' + $('costPct').value +
          '% (BDRs no mínimo 0,20%)' + ($('zeragem').checked ? ', com zeragem.' : ', sem zeragem.'));
        return;
      }
      var ticker = tickers[ti++];
      if (state.assetFilter === 'todos' && isBdr(ticker) &&
          !rows.some(function (r) { return r.indexOf('group-row') >= 0; })) {
        rows.push('<tr class="group-row"><td colspan="' + (strategies.length + 1) +
          '">BDRs — empresas estrangeiras, preço em reais com dólar embutido</td></tr>');
      }
      if (state.assetFilter === 'todos' && ti === 1) {
        rows.push('<tr class="group-row"><td colspan="' + (strategies.length + 1) +
          '">Ações brasileiras</td></tr>');
      }
      var cells = strategies.map(function (s) {
        if (s.timeframes.indexOf(tf) < 0) return '<td>—</td>';
        var params = s.id === state.strategyId ? paramsNow : S.defaultParams(s);
        var cost = Math.max(parseFloat($('costPct').value) || 0,
          isBdr(ticker) ? 0.20 : 0);
        var run = runOne(ticker, tf, s, params, cost);
        if (!run) return '<td>—</td>';
        var m = run.result.metrics;
        var bg = m.netR >= 0
          ? 'rgba(52,211,153,' + Math.min(0.55, Math.abs(m.netR) / 60) + ')'
          : 'rgba(248,113,113,' + Math.min(0.55, Math.abs(m.netR) / 60) + ')';
        return '<td class="cell" data-ticker="' + ticker + '" data-strategy="' + s.id +
          '" style="background:' + bg + '" title="' + esc(tickerLabel(ticker)) + ' · ' +
          esc(s.name) + ': ' + m.ops + ' operações, acerto ' +
          (m.winRate * 100).toFixed(0) + '%">' + fmtR(m.netR) +
          '<small>' + m.ops + ' ops</small></td>';
      }).join('');
      rows.push('<tr><td><strong>' + ticker + '</strong>' +
        (isBdr(ticker) ? '<small>' + esc(tickerLabel(ticker).split(' — ')[1] || 'BDR') + '</small>' : '') +
        '</td>' + cells + '</tr>');
      setTimeout(nextRow, 0);
    }
    nextRow();
  }

  /* ---------- montador / personalizadas ---------- */
  function loadCustom() {
    try { state.custom = JSON.parse(localStorage.getItem('lab-custom-v1') || '[]'); }
    catch (e) { state.custom = []; }
  }
  function saveCustom() {
    localStorage.setItem('lab-custom-v1', JSON.stringify(state.custom));
  }
  function fillBuilderSelects() {
    [['bContexto', 'contexto'], ['bLocalizacao', 'localizacao'],
     ['bGatilho', 'gatilho'], ['bConfirmacao', 'confirmacao']].forEach(function (pair) {
      $(pair[0]).innerHTML = S.BUILDER_OPTIONS[pair[1]].map(function (o) {
        return '<option value="' + o.value + '">' + esc(o.label) + '</option>';
      }).join('');
    });
  }
  function renderCustomList() {
    $('customList').innerHTML = state.custom.length
      ? state.custom.map(function (c) {
          return '<div class="custom-item"><span>' + esc(c.name) + '</span><span>' +
            '<button class="ghost" data-use="' + c.id + '">Usar</button>' +
            '<button class="ghost" data-clone="' + c.id + '">Clonar</button>' +
            '<button class="ghost" data-del="' + c.id + '">Excluir</button></span></div>';
        }).join('')
      : '<p class="desc">Nenhuma estratégia personalizada salva neste aparelho.</p>';
    Array.prototype.forEach.call(document.querySelectorAll('[data-use]'), function (b) {
      b.addEventListener('click', function () { selectStrategy(b.dataset.use); runCurrent(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-clone]'), function (b) {
      b.addEventListener('click', function () {
        var c = state.custom.find(function (x) { return x.id === b.dataset.clone; });
        if (!c) return;
        var copy = JSON.parse(JSON.stringify(c));
        copy.id = 'custom-' + Date.now();
        copy.name = c.name + ' (cópia)';
        state.custom.push(copy); saveCustom(); renderCustomList(); renderStrategies();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-del]'), function (b) {
      b.addEventListener('click', function () {
        var wasSelected = state.strategyId === b.dataset.del;
        state.custom = state.custom.filter(function (x) { return x.id !== b.dataset.del; });
        saveCustom(); renderCustomList();
        if (wasSelected) selectStrategy(S.STRATEGIES[0].id); else renderStrategies();
      });
    });
  }
  function saveFromBuilder() {
    var name = $('bName').value.trim() || 'Estratégia personalizada';
    var config = {
      id: 'custom-' + Date.now(), name: name, mode: state.mode === 'day' ? 'day' : 'swing',
      contexto: $('bContexto').value, localizacao: $('bLocalizacao').value,
      gatilho: $('bGatilho').value, confirmacao: $('bConfirmacao').value,
      stopAtr: parseFloat($('bStopAtr').value) || 1,
      targetR: parseFloat($('bTargetR').value),
      maxBars: parseInt($('bMaxBars').value, 10) || 20
    };
    if (isNaN(config.targetR)) config.targetR = 2;
    state.custom.push(config); saveCustom();
    renderCustomList(); renderStrategies();
    selectStrategy(config.id);
    setStatus('Estratégia "' + name + '" salva neste aparelho. Rodando o teste…');
    runCurrent();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function cloneCurrentToBuilder() {
    var s = currentStrategy();
    var preset = S.CLONE_PRESETS[s.id] || (s.config ? {
      contexto: s.config.contexto, localizacao: s.config.localizacao,
      gatilho: s.config.gatilho, confirmacao: s.config.confirmacao,
      stopAtr: s.config.stopAtr, targetR: s.config.targetR, maxBars: s.config.maxBars
    } : null);
    if (!preset) { setStatus('Sem preset de clone para esta estratégia.'); return; }
    $('bName').value = s.name + ' (minha versão)';
    $('bContexto').value = preset.contexto;
    $('bLocalizacao').value = preset.localizacao;
    $('bGatilho').value = preset.gatilho;
    $('bConfirmacao').value = preset.confirmacao;
    $('bStopAtr').value = preset.stopAtr;
    $('bTargetR').value = preset.targetR;
    $('bMaxBars').value = preset.maxBars;
    setStatus('Clone aproximado carregado no montador. Ajuste e salve como sua versão.');
    renderBuilderPreview();
    $('bName').scrollIntoView({ behavior: 'smooth' });
  }

  /* ---------- CSV / downloads ---------- */
  function download(filename, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
  }
  function parseCsv(text) {
    var lines = text.trim().split(/\r?\n/);
    var bars = [];
    lines.forEach(function (line, idx) {
      var parts = line.split(/[;,]/).map(function (x) { return x.trim(); });
      if (parts.length < 5) return;
      var t = Date.parse(parts[0].replace(' ', 'T'));
      if (isNaN(t)) {
        var m = parts[0].match(/(\d{2})\/(\d{2})\/(\d{4})/);
        if (m) t = Date.UTC(+m[3], +m[2] - 1, +m[1]);
      }
      var nums = parts.slice(1, 6).map(function (x) {
        return parseFloat(x.replace(/\./g, '').replace(',', '.'));
      });
      if (isNaN(t) || nums.slice(0, 4).some(isNaN)) {
        if (idx > 0) return; else return;
      }
      bars.push([Math.floor(t / 1000), nums[0], nums[1], nums[2], nums[3], nums[4] || 0]);
    });
    bars.sort(function (a, b) { return a[0] - b[0]; });
    return bars;
  }

  function renderTickerOptions(keep) {
    var groups = (state.data && state.data.groups) || { acoes: [], bdrs: [] };
    var all = Object.keys(state.data.tickers).filter(function (t) { return t !== 'CUSTOM'; });
    var acoes = groups.acoes.filter(function (t) { return all.indexOf(t) >= 0; });
    var bdrs = groups.bdrs.filter(function (t) { return all.indexOf(t) >= 0; });
    var opt = function (t) {
      return '<option value="' + t + '">' + esc(tickerLabel(t)) + '</option>';
    };
    var html = '';
    if (state.assetFilter !== 'bdrs') {
      html += '<optgroup label="Ações brasileiras">' + acoes.map(opt).join('') + '</optgroup>';
    }
    if (state.assetFilter !== 'acoes') {
      html += '<optgroup label="BDRs (empresas estrangeiras)">' + bdrs.map(opt).join('') + '</optgroup>';
    }
    if (state.data.tickers.CUSTOM) html += opt('CUSTOM');
    $('ticker').innerHTML = html;
    var wanted = keep && all.concat(['CUSTOM']).indexOf(keep) >= 0 &&
      (state.assetFilter === 'todos' ||
        (state.assetFilter === 'bdrs') === isBdr(keep) || keep === 'CUSTOM')
      ? keep : (state.assetFilter === 'bdrs' ? bdrs[0] : 'ASAI3');
    $('ticker').value = wanted;
  }

  function onTickerChange(announce) {
    var ticker = $('ticker').value;
    $('bdrWarn').hidden = !isBdr(ticker);
    $('costPct').value = suggestedCost(ticker).toFixed(2);
    if (announce !== false && isBdr(ticker)) {
      setStatus(tickerLabel(ticker) + ' é BDR: custo ajustado para 0,20% (spread maior + dólar embutido).');
    }
    updatePeriodInputs();
  }

  /* ---------- eventos ---------- */
  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll('.mode-tabs button'), function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.mode-tabs button').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
        state.mode = b.dataset.mode;
        if (state.mode === 'day') {
          $('timeframe').value = '15m'; $('zeragem').checked = true;
        } else if (state.mode === 'swing') {
          $('timeframe').value = '60m'; $('zeragem').checked = false;
        }
        var visible = allStrategies().filter(function (s) {
          return state.mode === 'todos' || s.mode === state.mode || s.mode === 'ambos';
        });
        if (!visible.some(function (s) { return s.id === state.strategyId; })) {
          state.strategyId = visible[0].id;
          renderParams();
          setStatus('Estratégia trocada para “' + visible[0].name +
            '”, a primeira deste modo. Tempo gráfico e zeragem ajustados como sugestão.');
        }
        renderStrategies(); updatePeriodInputs();
        scheduleBuilderPreview(); scheduleHeatmap();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.asset-tabs button'), function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.asset-tabs button').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
        state.assetFilter = b.dataset.asset;
        renderTickerOptions($('ticker').value);
        onTickerChange(true);
        scheduleBuilderPreview();
        if (state.heatRows) renderHeatmap();
      });
    });
    $('ticker').addEventListener('change', function () {
      onTickerChange(true); scheduleBuilderPreview();
      if (state.heatRows) renderHeatmap();
    });
    $('timeframe').addEventListener('change', function () {
      updatePeriodInputs(); updateTfWarn();
      scheduleBuilderPreview(); scheduleHeatmap();
    });
    ['dateFrom', 'dateTo', 'costPct', 'zeragem'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        scheduleBuilderPreview(); scheduleHeatmap();
      });
      $(id).addEventListener('input', function () {
        scheduleBuilderPreview(); scheduleHeatmap();
      });
    });
    $('params').addEventListener('input', scheduleHeatmap);
    $('params').addEventListener('change', scheduleHeatmap);
    ['bName', 'bContexto', 'bLocalizacao', 'bGatilho', 'bConfirmacao',
     'bStopAtr', 'bTargetR', 'bMaxBars'].forEach(function (id) {
      $(id).addEventListener('input', scheduleBuilderPreview);
      $(id).addEventListener('change', scheduleBuilderPreview);
    });
    $('builderTradeSelect').addEventListener('change', function () {
      selectBuilderTrade(Number($('builderTradeSelect').value), true);
    });
    $('builderPrevTrade').addEventListener('click', function () {
      selectBuilderTrade(state.builderSelected - 1, true);
    });
    $('builderNextTrade').addEventListener('click', function () {
      selectBuilderTrade(state.builderSelected + 1, true);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.chart-window'), function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('.chart-window').forEach(function (x) {
          x.classList.toggle('active', x === b);
        });
        if (state.mainChart) {
          state.mainChart.setWindowCount(b.dataset.window === 'all' ? 'all' : Number(b.dataset.window));
          var win = state.mainChart.getWindow();
          $('chartWindowInfo').textContent = win.count + ' candles visíveis';
        }
      });
    });
    $('chartReset').addEventListener('click', function () {
      if (state.mainChart) state.mainChart.reset();
    });
    ['showOverlays', 'showVolume', 'showTrades'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (state.mainChart) state.mainChart.setOptions({
          showOverlays: $('showOverlays').checked,
          showVolume: $('showVolume').checked,
          showTrades: $('showTrades').checked
        });
      });
    });
    $('heatmapBtn').addEventListener('click', computeHeatmap);
    $('heatmapCriterion').addEventListener('change', function () {
      if (state.heatRows) { renderHeatmap(); computeHeatmap(); }
      else computeHeatmap();
    });
    $('runBtn').addEventListener('click', runCurrent);
    $('matrixBtn').addEventListener('click', runMatrix);
    $('cloneBtn').addEventListener('click', cloneCurrentToBuilder);
    $('saveCustomBtn').addEventListener('click', saveFromBuilder);
    $('profitBtn').addEventListener('click', function () {
      var s = currentStrategy();
      download('estrategia_' + s.id + '_profit.txt',
        P.exportProfit(s, readParams(), $('zeragem').checked));
      setStatus('Código do Profit exportado (não compilado — testar em simulação).');
    });
    $('tradesCsvBtn').addEventListener('click', function () {
      if (!state.last) return;
      var csv = 'entrada;lado;preco_entrada;stop;saida;preco_saida;motivo;R_liquido\n' +
        state.last.trades.map(function (t) {
          return [fmtDateTime(t.entryTime), t.side === 1 ? 'compra' : 'venda',
            t.entry.toFixed(2), t.stop == null ? '' : t.stop.toFixed(2),
            fmtDateTime(t.exitTime), t.exit.toFixed(2), t.reason,
            t.netR.toFixed(3)].join(';');
        }).join('\n');
      download('trades_' + state.last.ticker + '_' + state.last.strategy.id + '.csv', csv);
    });
    $('csvFile').addEventListener('change', function (ev) {
      var file = ev.target.files[0];
      if (!file) return;
      file.text().then(function (text) {
        var bars = parseCsv(text);
        if (bars.length < 60) {
          setStatus('CSV com poucos candles válidos (' + bars.length + ').');
          return;
        }
        var tf = $('timeframe').value === '1wk' ? '1d' : $('timeframe').value;
        state.data.tickers.CUSTOM = state.data.tickers.CUSTOM || {};
        state.data.tickers.CUSTOM[tf] = bars;
        delete state.barsCache['CUSTOM|' + tf];
        delete state.ctxCache['CUSTOM|' + tf];
        if (!document.querySelector('#ticker option[value="CUSTOM"]')) {
          var opt = document.createElement('option');
          opt.value = 'CUSTOM'; opt.textContent = 'CUSTOM (CSV importado)';
          $('ticker').appendChild(opt);
        }
        $('ticker').value = 'CUSTOM';
        $('timeframe').value = tf;
        updatePeriodInputs();
        setStatus('CSV importado: ' + bars.length + ' candles em ' + tf + '.');
        scheduleBuilderPreview();
      });
    });
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.deferredInstall = e;
      $('installBtn').hidden = false;
    });
    $('installBtn').addEventListener('click', function () {
      if (state.deferredInstall) state.deferredInstall.prompt();
    });
  }

  /* ---------- início ---------- */
  loadCustom();
  fillBuilderSelects();
  initCharts();
  bind();
  fetch('data/index.json')
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (index) {
      return Promise.all(index.tickers.map(function (t) {
        return fetch('data/' + t + '.json')
          .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
      })).then(function (parts) {
        var data = { generatedAt: index.generatedAt, source: index.source,
          groups: index.groups || { acoes: index.tickers, bdrs: [] },
          names: index.names || {}, tickers: {} };
        parts.forEach(function (part) { data.tickers[part.ticker] = part.series; });
        return data;
      });
    })
    .then(function (data) {
      state.data = data;
      renderTickerOptions('ASAI3');
      var gen = data.generatedAt ? new Date(data.generatedAt) : null;
      $('dataInfo').textContent = data.groups.acoes.length + ' ações + ' +
        data.groups.bdrs.length + ' BDRs · dados de ' +
        (gen ? gen.toLocaleDateString('pt-BR') : 'snapshot local') + ' (com atraso)';
      renderStrategies();
      renderParams();
      renderCustomList();
      updatePeriodInputs();
      runCurrent();
    })
    .catch(function (err) {
      $('dataInfo').textContent = 'erro ao carregar dados';
      setStatus('Não consegui carregar os dados em data/ (' + err.message +
        '). Abra via servidor local ou GitHub Pages, não direto do arquivo.');
      renderStrategies(); renderParams(); renderCustomList();
      $('builderPreviewSummary').textContent =
        'Prévia indisponível até os dados carregarem. Confira a conexão e recarregue.';
      $('heatmap').innerHTML = '<p class="desc">Mapa indisponível sem os dados.</p>';
    });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* opcional */ });
  }
})();
