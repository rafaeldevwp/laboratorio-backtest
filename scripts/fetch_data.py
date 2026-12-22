#!/usr/bin/env python3
"""Baixa snapshot de candles da B3 (Yahoo Finance) para data/ (um arquivo por papel + index.json).

Uso: python3 scripts/fetch_data.py
Sem dependencias externas (somente biblioteca padrao).
Fonte com atraso e historico intradiario limitado: 15min ~60 dias,
60min ~2 anos, diario ~5 anos. Precos ajustados por proventos/desdobramento
quando a fonte fornece adjclose (aplicado proporcionalmente ao OHLC).
"""
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ACOES = [
    "ASAI3", "VALE3", "VBBR3", "BEEF3", "RAIL3",
    "PETR4", "ITUB4", "BBAS3", "WEGE3", "ABEV3",
    "LREN3", "RENT3", "B3SA3", "CYRE3", "TIMS3",
    "GGBR4", "SBSP3", "RADL3", "SUZB3", "EMBJ3",
]
# BDRs: recibos de empresas estrangeiras negociados na B3 em reais.
# O preco embute a variacao da acao la fora E do dolar; spread/liquidez
# costumam ser piores que os de acoes liquidas.
BDRS = [
    "AAPL34", "MSFT34", "AMZO34", "GOGL34", "M1TA34",
    "NVDC34", "TSLA34", "NFLX34", "DISB34", "JPMC34",
]
NOMES = {
    "AAPL34": "Apple", "MSFT34": "Microsoft", "AMZO34": "Amazon",
    "GOGL34": "Alphabet (Google)", "M1TA34": "Meta", "NVDC34": "Nvidia",
    "TSLA34": "Tesla", "NFLX34": "Netflix", "DISB34": "Disney",
    "JPMC34": "JPMorgan",
}
TICKERS = ACOES + BDRS
SERIES = {  # timeframe -> (range, interval)
    "15m": ("60d", "15m"),
    "60m": ("2y", "60m"),
    "1d": ("5y", "1d"),
}
OUT_DIR = Path(__file__).resolve().parent.parent / "data"


def fetch(ticker, rng, interval):
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}.SA"
        f"?range={rng}&interval={interval}&includePrePost=false"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.load(resp)
    result = payload["chart"]["result"][0]
    ts = result.get("timestamp") or []
    quote = result["indicators"]["quote"][0]
    adj = (result["indicators"].get("adjclose") or [{}])[0].get("adjclose")
    bars = []
    for i, t in enumerate(ts):
        o, h, l, c = (quote[k][i] for k in ("open", "high", "low", "close"))
        v = quote["volume"][i] or 0
        if None in (o, h, l, c):
            continue
        if adj and adj[i] and c:
            f = adj[i] / c
            o, h, l, c = o * f, h * f, l * f, c * f
        bars.append([int(t), round(o, 4), round(h, 4), round(l, 4),
                     round(c, 4), int(v)])
    return bars


def main():
    data = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": "Yahoo Finance (atraso; historico intradiario limitado)",
        "tickers": {},
    }
    failures = []
    for ticker in TICKERS:
        data["tickers"][ticker] = {}
        for tf, (rng, interval) in SERIES.items():
            try:
                bars = fetch(ticker, rng, interval)
                data["tickers"][ticker][tf] = bars
                print(f"{ticker} {tf}: {len(bars)} candles")
            except Exception as exc:  # noqa: BLE001 - reporta e segue
                failures.append(f"{ticker} {tf}: {exc}")
                print(f"FALHA {ticker} {tf}: {exc}", file=sys.stderr)
            time.sleep(0.25)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    total = 0
    for ticker, series in data["tickers"].items():
        out = OUT_DIR / f"{ticker}.json"
        out.write_text(json.dumps({"ticker": ticker, "series": series},
                                  separators=(",", ":")), encoding="utf-8")
        total += out.stat().st_size
    index = {"generatedAt": data["generatedAt"], "source": data["source"],
             "tickers": list(data["tickers"]),
             "groups": {"acoes": ACOES, "bdrs": BDRS}, "names": NOMES}
    (OUT_DIR / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    legacy = OUT_DIR / "data.json"
    if legacy.exists():
        legacy.unlink()
    print(f"Salvo em {OUT_DIR} ({total/1e6:.2f} MB em {len(data['tickers'])} papéis)")
    if failures:
        print(f"{len(failures)} falhas", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
