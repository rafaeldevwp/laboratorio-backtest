/* Exportação de código NTSL (Profit) a partir da estratégia selecionada.
   Código gerado, NÃO compilado no Profit: conferir sintaxe e testar em
   simulação antes de qualquer uso. */
(function (global) {
  'use strict';

  function header(strategy, params, zeragem) {
    return [
      '// ' + strategy.name,
      '// Gerado pelo Laboratório de Backtest em ' + new Date().toISOString().slice(0, 10),
      '// Parâmetros: ' + JSON.stringify(params),
      '// Criar como Estratégia de Execução no tempo gráfico testado.',
      '// NÃO compilado no Profit — testar em simulação e conferir o parser.',
      'input',
      '  Quantidade(100);',
      'var',
      '  StopPreco, AlvoPreco : Float;',
      'begin',
      '  // Zeragem no fim do dia: ' + (zeragem ? 'ligada' : 'desligada (formato testado)') + '.'
    ].join('\n');
  }

  var BODIES = {
    padroes60: [
      '  // EMA8 > EMA21 > EMA80, rejeição/continuação compradora;',
      '  // EMA8 < EMA21 < EMA80, breakdown vendedor com volume.',
      '  if (MediaExp(8, Close) > MediaExp(21, Close)) and',
      '     (MediaExp(21, Close) > MediaExp(80, Close)) and (Close > Open) and',
      '     (Close - MediaExp(21, Close) < AvgTrueRange(14)) and',
      '     (Close >= MediaExp(21, Close)) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Close - 1.0 * AvgTrueRange(14);',
      '    AlvoPreco := Close + 2.0 * AvgTrueRange(14);',
      '  end;',
      '  if IsBought then',
      '  begin',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);',
      '  end;'
    ],
    estocastico: [
      '  // Médias 8/21/80 subindo + estocástico saindo de sobrevenda.',
      '  if (MediaExp(8, Close) > MediaExp(8, Close)[1]) and',
      '     (MediaExp(21, Close) > MediaExp(21, Close)[1]) and',
      '     (MediaExp(80, Close) > MediaExp(80, Close)[1]) and',
      '     (Stochastic(14) > 30) and (Stochastic(14)[1] <= 30) and',
      '     (Close > Open) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Close - 2.0 * AvgTrueRange(14);',
      '  end;',
      '  if IsBought and (Stochastic(14) < 50) and (Stochastic(14)[1] >= 50) then',
      '    SellToCoverAtMarket(Quantidade);'
    ],
    trap: [
      '  // Varredura da mínima anterior + confirmação acima da máxima da varredura.',
      '  if (MediaExp(9, Close) > MediaExp(21, Close)) and',
      '     (MediaExp(21, Close) > MediaExp(80, Close)) and',
      '     (Low[1] < Low[2]) and (Close > Open) and (Close > High[1]) and',
      '     (Volume > Media(20, Volume)) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low[1] - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    ifr2: [
      '  // IFR de 2 períodos abaixo do limiar (variante conforme parâmetros).',
      '  if (RSI(2, 0) < 5) and (Close > Media(49, Close)) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low - 0.3 * (High - Low);',
      '    AlvoPreco := Close * 1.02;',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    pullback: [
      '  // Pullback tocando a média de 21 inclinada para cima.',
      '  if (Media(21, Close) > Media(21, Close)[1]) and',
      '     (Low <= Media(21, Close) * 1.005) and (Close > Media(21, Close)) and',
      '     (Close > Open) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    mme9: [
      '  // 9.1: MME9 vira para cima. 9.2: correção sem virar a média.',
      '  if ((MediaExp(9, Close) > MediaExp(9, Close)[1]) and',
      '      (MediaExp(9, Close)[1] <= MediaExp(9, Close)[2])) or',
      '     ((MediaExp(9, Close) > MediaExp(9, Close)[1]) and (Close < Low[1])) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought and (MediaExp(9, Close) < MediaExp(9, Close)[1]) then',
      '    SellToCoverAtMarket(Quantidade);'
    ],
    pfr: [
      '  // PFR: mínima menor que as duas anteriores e fechamento maior.',
      '  if (Low < Low[1]) and (Low < Low[2]) and (Close > Close[1]) and',
      '     (Close > Open) and (Close > Media(21, Close)) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    compressao: [
      '  // Rompimento da caixa de 8 candles com volume.',
      '  if (Close > Highest(High, 8)[1]) and (Close > Open) and',
      '     (Volume > Media(20, Volume)) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    difusor: [
      '  // Difusor de Fluxo: MACD 21/55 sinal 34 + preço acima da EMA89.',
      '  if (MACD(21, 55, 34) > MACDSignal(21, 55, 34)) and',
      '     (Close > MediaExp(89, Close)) and (Close > Highest(High, 5)[1]) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Lowest(Low, 5) - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    duasSemanas: [
      '  // Gráfico semanal: duas semanas de queda em tendência de alta.',
      '  if (Close > Media(21, Close)) and (Close > Media(55, Close)) and',
      '     (Close[1] < Close[2]) and (Close[2] < Close[3]) and',
      '     (Close > High[1] + 0.14 * (High[1] - Low[1])) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low[1] - 0.14 * (High[1] - Low[1]);',
      '    AlvoPreco := Close * 1.08;',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ],
    crisp123: [
      '  // ATENÇÃO: estratégia reprovada nos backtests do laboratório.',
      '  if (MediaExp(9, Close) > MediaExp(21, Close)) and',
      '     (MediaExp(21, Close) > MediaExp(80, Close)) and',
      '     (Low[1] > Low[4]) and (Close > High[2]) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Low[1] - 0.01;',
      '    AlvoPreco := Close + 2.0 * (Close - StopPreco);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ]
  };

  function exportProfit(strategy, params, zeragem) {
    var body = BODIES[strategy.id] || [
      '  // Estratégia personalizada montada por blocos:',
      '  // ' + JSON.stringify(strategy.config || {}),
      '  // Traduza cada bloco para a condição NTSL correspondente',
      '  // e confira no parser do Profit antes de simular.',
      '  if (Close > Open) then',
      '  begin',
      '    BuyAtMarket(Quantidade);',
      '    StopPreco := Close - 1.0 * AvgTrueRange(14);',
      '    AlvoPreco := Close + 2.0 * AvgTrueRange(14);',
      '  end;',
      '  if IsBought then',
      '    SellToCoverStop(StopPreco, AlvoPreco, Quantidade);'
    ];
    return header(strategy, params, zeragem) + '\n' + body.join('\n') + '\nend;\n';
  }

  var api = { exportProfit: exportProfit };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LabProfit = api;
})(typeof window !== 'undefined' ? window : globalThis);
