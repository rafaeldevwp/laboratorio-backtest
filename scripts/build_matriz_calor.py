#!/usr/bin/env python3
"""Gera /tmp/matriz-metrics.json (matriz de calor estrategia x papel).

Fonte: OHLCV real do Yahoo Finance (tickers .SA), com cache em
/tmp/matriz-calor-cache/ para nao rebater na fonte a cada execucao.
Timeframes baixados: 15m (~60d), 60m (~2y), 1d (~5y); o semanal (1wk)
e derivado do diario pelo Engine.toWeekly de js/engine.js.

As 11 regras sao as REAIS de js/strategies.js, executadas pelo motor
real de js/engine.js em Node (sinal no fechamento, entrada na abertura
seguinte, stop antes do alvo no mesmo candle, gap atravessando o stop
sai na abertura, uma posicao por vez), cada uma no seu bestTf e com
defaultParams(strategy). Nada e reimplementado aqui.

Custo: o motor roda com costPct=1, logo o costR de cada trade e o custo
em R para 1% TOTAL (ida+volta). Guardamos esse valor como coeficiente:
    netR = grossR - costCoeff * (2 * custoLadoPct)
Ex.: custo de 0,05% por lado -> total 0,10% -> netR = grossR - coeff*0.10.
A sparkline ja e a curva acumulada liquida a custo total de 0,10%.

OOS: oosFlag=1 quando entryTime cai nos ultimos 40% do periodo da serie
(entryTime >= inicio + 0.6 * (fim - inicio)), igual ao splitMetrics do motor.

O Yahoo anexa um candle final "flat" (o=h=l=c, volume 0, timestamp do
momento da coleta) as series intradiarias; candles finais assim sao
descartados (nao sao candles negociados). Candles parciais reais do
pregao em andamento (com volume) sao mantidos.

Celula null quando nao ha dados suficientes: <120 candles no TF da
estrategia ou <60 candles no semanal. Falha de download nao inventa
numero: tenta o snapshot local data/<TICKER>.json (se existir) e marca
a origem em coverage; sem snapshot, a serie fica vazia e as celulas null.

Uso:
    python3 scripts/build_matriz_calor.py [--refresh]
        [--cache-dir /tmp/matriz-calor-cache]
        [--cache-ttl-hours 24] [--output /tmp/matriz-metrics.json]
Sem dependencias externas (biblioteca padrao + Node para o motor).
"""
import argparse
import json
import math
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

SECTORS = {
    "ALL": "WEGE3 PETR4 ITUB4 VALE3 BOVA11 ELET3 BBDC4 ASAI3".split(),
    "Bancos": "ITUB4 BBDC4 BBAS3 SANB11 BPAC11 B3SA3 ITSA4 CXSE3".split(),
    "Petroleo": "PETR4 PETR3 PRIO3 RECV3 BRAV3 VBBR3 UGPA3 CSAN3".split(),
    "Mineracao": "VALE3 GGBR4 CSNA3 USIM5 CMIN3 GOAU4 BRAP4 AURO3".split(),
    "Eletricas": "ELET3 ELET6 EQTL3 CPFE3 TAEE11 ISAE4 SBSP3 SAPR11".split(),
    "Varejo": "ASAI3 LREN3 MGLU3 RENT3 ABEV3 RADL3 MDIA3 SMTO3".split(),
    "Industria": "WEGE3 EMBR3 RAIL3 CCRO3 POMO4 RAPT4 TUPY3 KEPL3".split(),
    "Saude": "RDOR3 HAPV3 FLRY3 HYPE3 YDUQ3 COGN3 MATD3 ONCO3".split(),
    "ETFs": "BOVA11 SMAL11 IVVB11 HASH11 GOLD11 DIVO11 XINA11 NASD11".split(),
}

# Estrategia (id em js/strategies.js) -> timeframe em que ela roda na matriz.
BEST_TF = {
    "padroes60": "60m",
    "estocastico": "60m",
    "trap": "60m",
    "ifr2": "1d",
    "pullback": "1d",
    "mme9": "60m",
    "pfr": "1d",
    "compressao": "60m",
    "difusor": "1d",
    "duasSemanas": "1wk",
    "crisp123": "15m",
}

SERIES = {  # timeframe baixado -> (range, interval) no Yahoo
    "15m": ("60d", "15m"),
    "60m": ("2y", "60m"),
    "1d": ("5y", "1d"),
}
MIN_BARS = 120        # minimo de candles no TF para a celula existir
MIN_BARS_WEEKLY = 60  # idem para o semanal derivado
SPARK_MAX_POINTS = 48
SPARK_COST_TOTAL_PCT = 0.10  # custo total (ida+volta) da sparkline, em %
REQUEST_DELAY_S = 0.2
MAX_ATTEMPTS = 3
# Apos N falhas finais seguidas por 429/403, assume bloqueio e para de
# bater no Yahoo (resto cai para snapshot/sem dados, marcado em coverage).
BLOCK_CIRCUIT_BREAKER = 5


def unique_tickers():
    out = []
    for tickers in SECTORS.values():
        for t in tickers:
            if t not in out:
                out.append(t)
    return out


def iso(ts):
    if ts is None:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat()


def r4(x):
    """Arredonda a 4 casas, sem -0.0, e rejeita nao-finitos."""
    if not math.isfinite(x):
        raise ValueError(f"valor nao-finito: {x!r}")
    v = round(float(x), 4)
    return 0.0 if v == 0 else v


def clean_trailing(bars):
    """Descarta candles finais flat sem volume (preenchimento do Yahoo)."""
    bars = list(bars or [])
    while bars and bars[-1][5] == 0 and bars[-1][1] == bars[-1][2] == \
            bars[-1][3] == bars[-1][4]:
        bars.pop()
    return bars


# ---------------------------------------------------------------- Yahoo
class YahooBlocked(Exception):
    pass


def fetch_yahoo(ticker, rng, interval):
    """Uma tentativa. Retorna (bars, raw_last_close).

    bars: [[t, o, h, l, c, v], ...] ordenados, OHLC ajustado por
    adjclose quando a fonte fornece (mesma convencao de fetch_data.py;
    o fator do ultimo candle e ~1). raw_last_close e o fechamento bruto
    (sem ajuste) do ultimo candle, para o basePrice ser o preco real.
    """
    host = "query1.finance.yahoo.com"
    url = (f"https://{host}/v8/finance/chart/{ticker}.SA"
           f"?range={rng}&interval={interval}&includePrePost=false")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        payload = json.load(resp)
    chart = payload.get("chart") or {}
    if chart.get("error"):
        err = chart["error"]
        raise ValueError(f"Yahoo error {err.get('code')}: {err.get('description')}")
    result = (chart.get("result") or [None])[0]
    if not result:
        raise ValueError("Yahoo sem resultado (result vazio)")
    ts = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    adj = (((result.get("indicators") or {}).get("adjclose") or [{}])[0]
           .get("adjclose"))
    bars_by_t = {}
    raw_last_close = None
    for i, t in enumerate(ts):
        try:
            o, h, l, c = (quote[k][i] for k in ("open", "high", "low", "close"))
            v = quote["volume"][i] or 0
        except (KeyError, IndexError, TypeError):
            continue
        if None in (o, h, l, c):
            continue
        if not all(math.isfinite(x) and x > 0 for x in (o, h, l, c)):
            continue
        if h < l:
            continue
        raw_last_close = float(c)
        if adj and i < len(adj) and adj[i] and c:
            f = adj[i] / c
            if math.isfinite(f) and f > 0:
                o, h, l, c = o * f, h * f, l * f, c * f
        bars_by_t[int(t)] = [int(t), round(o, 4), round(h, 4),
                             round(l, 4), round(c, 4), int(v)]
    bars = [bars_by_t[t] for t in sorted(bars_by_t)]
    if not bars:
        raise ValueError("Yahoo retornou 0 candles validos")
    return bars, raw_last_close


def fetch_with_retries(ticker, rng, interval, state):
    """Retries moderados com backoff. state guarda o circuit breaker."""
    if state["blocked"]:
        raise YahooBlocked("Yahoo bloqueado (circuit breaker); nao tentado")
    last_exc = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            bars, raw_close = fetch_yahoo(ticker, rng, interval)
            state["consecutive_blocks"] = 0
            return bars, raw_close
        except Exception as exc:  # noqa: BLE001 - reporta e segue
            last_exc = exc
            code = exc.code if isinstance(exc, urllib.error.HTTPError) else None
            if code == 404:
                break  # ticker inexistente na fonte: retry nao resolve
            if attempt < MAX_ATTEMPTS:
                wait = 8.0 if code == 429 else 1.5 * attempt
                print(f"  retry {ticker} {interval} ({attempt}/{MAX_ATTEMPTS}) "
                      f"apos {exc}; aguardando {wait:.1f}s", file=sys.stderr)
                time.sleep(wait)
    code = (last_exc.code if isinstance(last_exc, urllib.error.HTTPError)
            else None)
    if code in (403, 429):
        state["consecutive_blocks"] += 1
        if state["consecutive_blocks"] >= BLOCK_CIRCUIT_BREAKER:
            state["blocked"] = True
            print(f"AVISO: {BLOCK_CIRCUIT_BREAKER} falhas 403/429 seguidas; "
                  "Yahoo considerado bloqueado, resto via snapshot/sem dados.",
                  file=sys.stderr)
    else:
        state["consecutive_blocks"] = 0
    raise last_exc


# ---------------------------------------------------------------- cache
def cache_path(cache_dir, ticker, tf):
    return cache_dir / f"{ticker}_{tf}.json"


def read_cache(cache_dir, ticker, tf, ttl_hours):
    path = cache_path(cache_dir, ticker, tf)
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        fetched = datetime.fromisoformat(data["fetchedAt"])
        age_h = (datetime.now(timezone.utc) - fetched).total_seconds() / 3600
        if ttl_hours is not None and age_h > ttl_hours:
            return None
        if not data.get("bars"):
            return None
        return data
    except Exception:  # cache corrompido/antigo: ignora e rebaixa
        return None


def write_cache(cache_dir, ticker, tf, bars, raw_last_close):
    data = {
        "ticker": ticker, "tf": tf,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "source": "yahoo",
        "bars": bars,
        "rawLastClose": raw_last_close,
    }
    cache_path(cache_dir, ticker, tf).write_text(
        json.dumps(data, separators=(",", ":")), encoding="utf-8")
    return data


def read_snapshot(ticker, tf):
    """Snapshot local data/<TICKER>.json (formato de fetch_data.py)."""
    path = REPO / "data" / f"{ticker}.json"
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        bars = (data.get("series") or {}).get(tf) or []
        bars = [b for b in bars
                if len(b) == 6 and all(math.isfinite(x) for x in b[1:5])
                and min(b[1:5]) > 0]
        bars.sort(key=lambda b: b[0])
        return bars or None
    except Exception:
        return None


def snapshot_generated_at():
    try:
        idx = json.loads((REPO / "data" / "index.json").read_text(encoding="utf-8"))
        return idx.get("generatedAt")
    except Exception:
        return None


# ---------------------------------------------------------------- Node
NODE_RUNNER = r"""
'use strict';
const fs = require('fs');
const path = require('path');
const repo = process.argv[2];
const input = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const Engine = require(path.join(repo, 'js', 'engine.js'));
const Lab = require(path.join(repo, 'js', 'strategies.js'));

const byId = {};
Lab.STRATEGIES.forEach(s => { byId[s.id] = s; });
for (const id of Object.keys(input.bestTf)) {
  if (!byId[id]) { console.error('estrategia nao encontrada: ' + id); process.exit(2); }
}

function toBars(rows) {
  return (rows || []).map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] || 0 }));
}
function r4(x) {
  if (!Number.isFinite(x)) throw new Error('valor nao-finito: ' + x);
  const v = Math.round(x * 10000) / 10000;
  return v === 0 ? 0 : v;
}
function downsample(points, maxPts) {
  if (points.length <= maxPts) return points;
  const out = [];
  for (let k = 0; k < maxPts; k++) {
    out.push(points[Math.round(k * (points.length - 1) / (maxPts - 1))]);
  }
  return out;
}

const cells = {};
const weeklyCoverage = {};
for (const id of Object.keys(input.bestTf)) cells[id] = {};

for (const ticker of input.tickers) {
  const series = input.series[ticker] || {};
  // Semanal derivado do diario pelo motor real.
  const weekly = Engine.toWeekly(toBars(series['1d']));
  weeklyCoverage[ticker] = {
    candles: weekly.length,
    fromTs: weekly.length ? weekly[0].t : null,
    toTs: weekly.length ? weekly[weekly.length - 1].t : null,
  };
  const barsByTf = {
    '15m': toBars(series['15m']),
    '60m': toBars(series['60m']),
    '1d': toBars(series['1d']),
    '1wk': weekly,
  };
  const ctxByTf = {};  // contexto (indicadores) reaproveitado por TF
  for (const [id, tf] of Object.entries(input.bestTf)) {
    const bars = barsByTf[tf];
    const minBars = tf === '1wk' ? input.minBarsWeekly : input.minBars;
    if (!bars || bars.length < minBars) { cells[id][ticker] = null; continue; }
    if (!ctxByTf[tf]) ctxByTf[tf] = Engine.buildContext(bars);
    const strategy = byId[id];
    // costPct=1 => costR = custo em R para 1% total ida+volta (coeficiente).
    const res = Engine.runBacktest(bars, strategy, {
      params: Lab.defaultParams(strategy),
      costPct: 1,
      zeragem: false,
      context: ctxByTf[tf],
    });
    const start = bars[0].t, end = bars[bars.length - 1].t;
    const oosFrom = start + 0.6 * (end - start);
    const trades = res.trades.map(t => [
      r4(t.grossR), r4(t.costR), t.entryTime >= oosFrom ? 1 : 0,
    ]);
    let acc = 0;
    const curve = res.trades.map(t => {
      acc += t.grossR - t.costR * input.sparkCostTotalPct;
      return r4(acc);
    });
    cells[id][ticker] = {
      tf: tf,
      n: trades.length,
      trades: trades,
      spark: downsample(curve, input.sparkMaxPoints),
      bars: bars.length,
      from: new Date(start * 1000).toISOString(),
      to: new Date(end * 1000).toISOString(),
    };
  }
}
fs.writeFileSync(process.argv[4],
  JSON.stringify({ cells: cells, weeklyCoverage: weeklyCoverage }));
"""


def run_engine(tickers, series, cache_dir):
    engine_input = {
        "tickers": tickers,
        "series": series,
        "bestTf": BEST_TF,
        "minBars": MIN_BARS,
        "minBarsWeekly": MIN_BARS_WEEKLY,
        "sparkMaxPoints": SPARK_MAX_POINTS,
        "sparkCostTotalPct": SPARK_COST_TOTAL_PCT,
    }
    in_path = cache_dir / "_engine-input.json"
    out_path = cache_dir / "_engine-output.json"
    runner_path = cache_dir / "_engine-runner.js"
    in_path.write_text(json.dumps(engine_input, separators=(",", ":")),
                       encoding="utf-8")
    runner_path.write_text(NODE_RUNNER, encoding="utf-8")
    proc = subprocess.run(
        ["node", str(runner_path), str(REPO), str(in_path), str(out_path)],
        capture_output=True, text=True, timeout=900)
    if proc.returncode != 0:
        raise RuntimeError(f"Node/motor falhou ({proc.returncode}): "
                           f"{proc.stderr.strip()[:2000]}")
    return json.loads(out_path.read_text(encoding="utf-8"))


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--refresh", action="store_true",
                    help="ignora o cache e rebaixa tudo do Yahoo")
    ap.add_argument("--cache-dir", default="/tmp/matriz-calor-cache")
    ap.add_argument("--cache-ttl-hours", type=float, default=24.0,
                    help="idade maxima do cache (padrao 24h)")
    ap.add_argument("--output", default="/tmp/matriz-metrics.json")
    args = ap.parse_args()

    cache_dir = Path(args.cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    tickers = unique_tickers()
    snap_at = snapshot_generated_at()
    state = {"blocked": False, "consecutive_blocks": 0}

    series = {t: {} for t in tickers}       # ticker -> tf -> bars
    coverage = {t: {} for t in tickers}     # ticker -> tf -> {...}
    failures = []
    base_price = {}
    sources_used = set()

    for ticker in tickers:
        for tf, (rng, interval) in SERIES.items():
            bars, raw_close, source, error = None, None, None, None
            cached = None if args.refresh else read_cache(
                cache_dir, ticker, tf, args.cache_ttl_hours)
            if cached:
                bars, raw_close, source = (cached["bars"],
                                           cached.get("rawLastClose"), "cache")
            else:
                try:
                    bars, raw_close = fetch_with_retries(
                        ticker, rng, interval, state)
                    write_cache(cache_dir, ticker, tf, bars, raw_close)
                    source = "yahoo"
                except Exception as exc:  # noqa: BLE001 - marca e segue
                    error = f"{type(exc).__name__}: {exc}"
                    snap = read_snapshot(ticker, tf)
                    if snap:
                        bars, source = snap, "snapshot-local"
                        raw_close = snap[-1][4]
                        error += (f" | fallback snapshot local data/{ticker}.json"
                                  + (f" de {snap_at}" if snap_at else ""))
                    failures.append({"ticker": ticker, "tf": tf, "error": error,
                                     "fallback": source})
                time.sleep(REQUEST_DELAY_S)
            bars = clean_trailing(bars)
            if source == "snapshot-local" and bars:
                raw_close = bars[-1][4]
            series[ticker][tf] = bars
            if source:
                sources_used.add(source)
            coverage[ticker][tf] = {
                "candles": len(bars) if bars else 0,
                "from": iso(bars[0][0]) if bars else None,
                "to": iso(bars[-1][0]) if bars else None,
                "fromTs": bars[0][0] if bars else None,
                "toTs": bars[-1][0] if bars else None,
                "source": source,          # yahoo | cache | snapshot-local | null
                "error": error,            # falha do Yahoo, mesmo com fallback
            }
            if tf == "1d":
                # Ultimo fechamento diario real (bruto, sem ajuste);
                # null se nao ha dado diario algum.
                base_price[ticker] = (r4(raw_close)
                                      if raw_close is not None and bars else None)
            print(f"{ticker} {tf}: {len(bars) if bars else 0} candles"
                  f" [{source or 'SEM DADOS'}]"
                  + (f" ERRO: {error}" if error else ""))

    print("Rodando as 11 estrategias no motor (Node)...")
    engine_out = run_engine(tickers, series, cache_dir)
    cells = engine_out["cells"]

    # Coverage do semanal derivado (contagem/datas vindas do Engine.toWeekly).
    for ticker in tickers:
        wk = engine_out["weeklyCoverage"][ticker]
        daily = coverage[ticker]["1d"]
        coverage[ticker]["1wk"] = {
            "candles": wk["candles"],
            "from": iso(wk["fromTs"]),
            "to": iso(wk["toTs"]),
            "fromTs": wk["fromTs"],
            "toTs": wk["toTs"],
            "source": (f"derived-from-1d ({daily['source']})"
                       if daily["source"] else None),
            "error": daily["error"] if not wk["candles"] else None,
        }

    # ---------------- validacao de sanidade (falha alto, nao inventa)
    assert set(cells) == set(BEST_TF), "cells sem as 11 estrategias"
    for sid, tf in BEST_TF.items():
        assert set(cells[sid]) == set(tickers), f"{sid}: tickers incompletos"
        for ticker in tickers:
            cell = cells[sid][ticker]
            cov = coverage[ticker][tf]
            min_bars = MIN_BARS_WEEKLY if tf == "1wk" else MIN_BARS
            if cov["candles"] < min_bars:
                assert cell is None, f"{sid}/{ticker}: devia ser null"
                continue
            assert cell is not None, f"{sid}/{ticker}: celula faltando"
            assert cell["n"] == len(cell["trades"])
            assert cell["bars"] == cov["candles"]
            assert len(cell["spark"]) <= SPARK_MAX_POINTS
            for gross, coeff, oos in cell["trades"]:
                assert math.isfinite(gross) and math.isfinite(coeff)
                assert coeff >= 0 and oos in (0, 1)
            assert all(math.isfinite(x) for x in cell["spark"])
    for ticker in tickers:
        bp = base_price[ticker]
        assert bp is None or (math.isfinite(bp) and bp > 0)

    source_desc = (
        "Yahoo Finance (.SA, com atraso; 15m~60d, 60m~2y, 1d~5y; "
        "semanal derivado do diario; candle final flat sem volume "
        "descartado; OHLC ajustado por adjclose quando "
        "fornecido). Origens por serie em coverage[].source: "
        + (", ".join(sorted(sources_used)) or "nenhuma")
        + " (cache = Yahoo cacheado, TTL padrao 24h)"
        + ". Regras/motor reais: js/strategies.js + js/engine.js (Node), "
          "defaultParams, costPct=1 (coeficiente por 1% total ida+volta)."
    )
    out = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": source_desc,
        "sectors": SECTORS,
        "bestTf": BEST_TF,
        "tickers": tickers,
        "coverage": coverage,
        "failures": failures,
        "basePrice": base_price,
        "cells": cells,
        "notes": {
            "trades": "[grossR, costCoeffPor1PctTotal, oosFlag]; "
                      "netR = grossR - costCoeff * (2 * custoLadoPct)",
            "spark": f"curva acumulada liquida a custo total de "
                     f"{SPARK_COST_TOTAL_PCT:.2f}%, apos cada trade, "
                     f"downsample para <= {SPARK_MAX_POINTS} pontos "
                     f"(ultimo ponto = total liquido nesse custo)",
            "oosFlag": "1 se entryTime nos ultimos 40% do periodo da serie",
            "nullCell": f"<{MIN_BARS} candles no TF da estrategia "
                        f"(ou <{MIN_BARS_WEEKLY} no semanal) / sem dados",
            "basePrice": "ultimo fechamento diario bruto real; null sem dado",
        },
    }
    out_path = Path(args.output)
    # allow_nan=False: NaN/Infinity quebram a geracao em vez de vazar no JSON.
    out_path.write_text(json.dumps(out, ensure_ascii=False,
                                   separators=(",", ":"), allow_nan=False),
                        encoding="utf-8")

    # ---------------- resumo
    size = out_path.stat().st_size
    print(f"\nSalvo em {out_path} ({size} bytes, {size/1024:.1f} KiB)")
    print(f"Tickers: {len(tickers)} | estrategias: {len(BEST_TF)} | "
          f"falhas Yahoo: {len(failures)} | origens: {sorted(sources_used)}")
    for tf in ("15m", "60m", "1d", "1wk"):
        counts = [coverage[t][tf]["candles"] for t in tickers]
        print(f"  {tf}: candles min={min(counts)} max={max(counts)} "
              f"sem dados={sum(1 for c in counts if c == 0)}")
    null_cells = sum(1 for sid in cells for t in tickers
                     if cells[sid][t] is None)
    total_trades = sum(cells[sid][t]["n"] for sid in cells for t in tickers
                       if cells[sid][t])
    print(f"Celulas null: {null_cells}/{len(BEST_TF)*len(tickers)} | "
          f"trades no total: {total_trades}")
    for sid in BEST_TF:
        ns = [cells[sid][t]["n"] for t in tickers if cells[sid][t]]
        print(f"  {sid} ({BEST_TF[sid]}): celulas={len(ns)} "
              f"trades={sum(ns)} max/celula={max(ns) if ns else 0}")
    asai = cells["padroes60"]["ASAI3"]
    if asai:
        net010 = sum(g - c * SPARK_COST_TOTAL_PCT
                     for g, c, _ in asai["trades"])
        print(f"Sanidade ASAI3/padroes60: n={asai['n']} bars={asai['bars']} "
              f"{asai['from']}..{asai['to']} net@0,10%={net010:.2f}R "
              f"spark[-1]={asai['spark'][-1] if asai['spark'] else None} "
              f"basePrice={base_price['ASAI3']}")
    if failures:
        print("Falhas:")
        for f in failures:
            print(f"  {f['ticker']} {f['tf']}: {f['error']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
