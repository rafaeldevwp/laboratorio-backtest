#!/usr/bin/env python3
"""Snapshot de dados REAIS para prototipo-grafico-pro.html.

Fonte: Yahoo Finance chart API (delay ~15 min). OHLCV bruto (sem ajuste
de proventos), candles finais flat sem volume descartados. Semanal e
derivado do diario no navegador. Nada e simulado: ticker sem retorno da
fonte fica marcado sem dados no index.
"""
import json, math, sys, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "data-pro"
SECTORS = {
    "Bancos": "ITUB4 BBDC4 BBAS3 SANB11 BPAC11 B3SA3 ITSA4 CXSE3".split(),
    "Petroleo": "PETR4 PETR3 PRIO3 RECV3 BRAV3 VBBR3 UGPA3 CSAN3".split(),
    "Mineracao": "VALE3 GGBR4 CSNA3 USIM5 CMIN3 GOAU4 BRAP4 AURO3".split(),
    "Eletricas": "ELET3 ELET6 EQTL3 CPFE3 TAEE11 ISAE4 SBSP3 SAPR11".split(),
    "Varejo": "ASAI3 LREN3 MGLU3 RENT3 ABEV3 RADL3 MDIA3 SMTO3".split(),
    "Industria": "WEGE3 EMBR3 RAIL3 CCRO3 POMO4 RAPT4 TUPY3 KEPL3".split(),
    "Saude": "RDOR3 HAPV3 FLRY3 HYPE3 YDUQ3 COGN3 MATD3 ONCO3".split(),
    "ETFs": "BOVA11 SMAL11 IVVB11 HASH11 GOLD11 DIVO11 XINA11 NASD11".split(),
}
# tf -> (range, interval, max bars kept)
SERIES = {"15m": ("60d", "15m", 520), "30m": ("60d", "30m", 520),
          "60m": ("1y", "60m", 760), "1d": ("5y", "1d", 780)}

def fetch(ticker, rng, interval):
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}.SA"
           f"?range={rng}&interval={interval}&includePrePost=false")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=25) as r:
        payload = json.load(r)
    chart = payload.get("chart") or {}
    if chart.get("error"):
        raise ValueError(str(chart["error"]))
    result = (chart.get("result") or [None])[0]
    if not result:
        raise ValueError("sem resultado")
    ts = result.get("timestamp") or []
    q = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    bars = {}
    for i, t in enumerate(ts):
        try:
            o, h, l, c = (q[k][i] for k in ("open", "high", "low", "close"))
            v = q["volume"][i] or 0
        except Exception:
            continue
        if None in (o, h, l, c) or not all(math.isfinite(x) and x > 0 for x in (o, h, l, c)) or h < l:
            continue
        bars[int(t)] = [int(t), round(o, 4), round(h, 4), round(l, 4), round(c, 4), int(v)]
    out = [bars[t] for t in sorted(bars)]
    while out and out[-1][5] == 0 and out[-1][1] == out[-1][2] == out[-1][3] == out[-1][4]:
        out.pop()
    if not out:
        raise ValueError("0 candles")
    return out

def job(args):
    ticker, tf = args
    rng, interval, cap = SERIES[tf]
    try:
        return ticker, tf, fetch(ticker, rng, interval)[-cap:], None
    except Exception as e:  # noqa
        return ticker, tf, [], f"{type(e).__name__}: {e}"

def main():
    tickers = []
    sector_of = {}
    for sec, ts in SECTORS.items():
        for t in ts:
            sector_of[t] = sec
            if t not in tickers:
                tickers.append(t)
    OUT.mkdir(exist_ok=True)
    data = {t: {} for t in tickers}
    errors = {}
    jobs = [(t, tf) for t in tickers for tf in SERIES]
    with ThreadPoolExecutor(max_workers=6) as ex:
        for ticker, tf, bars, err in ex.map(job, jobs):
            if bars:
                data[ticker][tf] = bars
            else:
                errors.setdefault(ticker, {})[tf] = err
                print(f"SEM DADOS {ticker} {tf}: {err}", file=sys.stderr)
    generated = datetime.now(timezone.utc).isoformat()
    coverage = {}
    for t in tickers:
        series = data[t]
        if series:
            (OUT / f"{t}.json").write_text(json.dumps(
                {"ticker": t, "sector": sector_of[t], "generatedAt": generated,
                 "source": "Yahoo Finance (delay ~15 min)", "series": series},
                separators=(",", ":")), encoding="utf-8")
        coverage[t] = {"sector": sector_of[t],
                       "tfs": {tf: len(series.get(tf, [])) for tf in SERIES},
                       "last": {tf: (series[tf][-1][0] if series.get(tf) else None) for tf in SERIES},
                       "errors": errors.get(t, {})}
    ok = [t for t in tickers if data[t]]
    index = {"generatedAt": generated, "source": "Yahoo Finance",
             "delay": "~15 minutos", "tickers": tickers, "withData": ok,
             "withoutData": [t for t in tickers if not data[t]],
             "sectors": SECTORS, "coverage": coverage}
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    total = sum(p.stat().st_size for p in OUT.glob("*.json"))
    print(f"tickers com dados: {len(ok)}/{len(tickers)}  sem: {index['withoutData']}")
    print(f"arquivos: {len(list(OUT.glob('*.json')))}  total: {total/1e6:.2f} MB  gerado: {generated}")

if __name__ == "__main__":
    main()
