#!/usr/bin/env python3
"""Radar B3: catalogo completo (brapi) + metricas diarias reais (Yahoo).

Universo: todas as categorias que a brapi lista para a B3 — acoes
(stock/unit), fundos (FII, ETF, FI-Agro, FI-Infra, FIP, FIDC) e BDRs.
Nao inclui opcoes, futuros, debentures nem indices (nao sao papeis
compraveis no grafico). Metricas calculadas de candles diarios reais
do Yahoo Finance (delay ~15 min); papel sem retorno fica marcado
sem dados, nenhum numero e inventado. P/L nao vem da fonte gratuita
usada, entao 'barata' no radar e preco nominal baixo, nao valuation.
"""
import json, math, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "data-radar"
UA = {"User-Agent": "Mozilla/5.0"}

def get_json(url, timeout=30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)

def catalog():
    rows = {}
    for typ in ("stock", "fund", "bdr"):
        d = get_json(f"https://brapi.dev/api/quote/list?type={typ}&limit=10000")
        for s in d.get("stocks", []):
            t = (s.get("stock") or "").strip().upper()
            if not t or t.startswith("^"):
                continue
            rows[t] = {
                "ticker": t, "name": s.get("name") or t,
                "sector": s.get("sector"), "subsector": s.get("subsector"),
                "type": s.get("type") or typ, "subType": s.get("subType"),
                "brapiClose": s.get("close"), "brapiChange": s.get("change"),
                "brapiVolume": s.get("volume"), "marketCap": s.get("market_cap"),
            }
    return [rows[t] for t in sorted(rows)]

def fetch_daily(ticker):
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}.SA"
           "?range=2y&interval=1d&includePrePost=false")
    payload = get_json(url, timeout=25)
    chart = payload.get("chart") or {}
    if chart.get("error"):
        raise ValueError(str(chart["error"])[:80])
    res = (chart.get("result") or [None])[0]
    if not res:
        raise ValueError("sem resultado")
    ts = res.get("timestamp") or []
    q = ((res.get("indicators") or {}).get("quote") or [{}])[0]
    bars = {}
    for i, t in enumerate(ts):
        try:
            o, h, l, c = (q[k][i] for k in ("open", "high", "low", "close"))
            v = q["volume"][i] or 0
        except Exception:
            continue
        if None in (o, h, l, c) or not all(math.isfinite(x) and x > 0 for x in (o, h, l, c)) or h < l:
            continue
        bars[int(t)] = (int(t), o, h, l, c, int(v))
    out = [bars[t] for t in sorted(bars)]
    while out and out[-1][5] == 0 and out[-1][1] == out[-1][2] == out[-1][3] == out[-1][4]:
        out.pop()
    if len(out) < 30:
        raise ValueError(f"historico curto ({len(out)} candles)")
    return out

def ema(vals, n):
    k = 2 / (n + 1); e = vals[0]
    for v in vals[1:]:
        e = v * k + e * (1 - k)
    return e

def rsi(closes, n=14):
    if len(closes) <= n:
        return None
    gains = losses = 0.0
    for i in range(1, n + 1):
        d = closes[i] - closes[i - 1]
        gains += max(d, 0); losses += max(-d, 0)
    for i in range(n + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        gains = (gains * (n - 1) + max(d, 0)) / n
        losses = (losses * (n - 1) + max(-d, 0)) / n
    if losses == 0:
        return 100.0
    return 100 - 100 / (1 + gains / losses)

def atr(bars, n=14):
    trs = []
    for i in range(1, len(bars)):
        _, _, h, l, c, _ = bars[i]; pc = bars[i - 1][4]
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
    if not trs:
        return None
    a = sum(trs[:n]) / min(n, len(trs))
    for tr in trs[n:]:
        a = (a * (n - 1) + tr) / n
    return a

def clamp(x, lo=0.0, hi=100.0):
    return max(lo, min(hi, x))

def metrics(bars):
    closes = [b[4] for b in bars]; vols = [b[5] for b in bars]
    last = bars[-1]; price = last[4]; prev = bars[-2][4]
    e8, e21, e80 = ema(closes, 8), ema(closes, 21), ema(closes, 80)
    e21_prev = ema(closes[:-5], 21) if len(closes) > 30 else e21
    avg_vol20 = sum(vols[-21:-1]) / max(1, len(vols[-21:-1]))
    rel_vol = (vols[-1] / avg_vol20) if avg_vol20 else 0
    fin_vol = price * (sum(vols[-20:]) / min(20, len(vols)))
    def mom(n):
        return (price / closes[-1 - n] - 1) * 100 if len(closes) > n else None
    hi20 = max(b[2] for b in bars[-21:-1]); lo10 = min(b[3] for b in bars[-10:])
    hi52 = max(b[2] for b in bars[-252:]); lo52 = min(b[3] for b in bars[-252:])
    a = atr(bars); atr_pct = (a / price * 100) if a else None
    r = rsi(closes)
    # componentes 0-100 (criterio transparente, pesos ajustaveis na tela)
    trend = clamp(50 + (18 if e8 > e21 else -18) + (18 if e21 > e80 else -18)
                  + (14 if price > e21 else -14) + (10 if e21 > e21_prev else -10)
                  + clamp((price / e80 - 1) * 200, -12, 12))
    momentum = clamp(50 + clamp((mom(5) or 0) * 3, -25, 25)
                     + clamp((mom(20) or 0) * 1.2, -25, 25))
    volume_c = clamp(30 + rel_vol * 35) if rel_vol else 20
    dist_break = (hi20 / price - 1) * 100  # % ate a maxima de 20d
    breakout = clamp(100 - max(dist_break, 0) * 9) if dist_break > -2 else 40
    if price >= hi20:
        breakout = 95
    # Flow.IA diario simplificado: tendencia+volume+corpo+posicao
    body = (last[4] - last[1]) / max(last[2] - last[3], 1e-9)
    flow = clamp(0.35 * trend + 0.25 * volume_c + 0.2 * clamp(50 + body * 50)
                 + 0.2 * clamp(50 + (price / e21 - 1) * 600, 0, 100))
    liquidity = clamp((math.log10(fin_vol + 1) - 4) / 4 * 100) if fin_vol > 0 else 0
    # padrao simples identificado (geometria, nao previsao)
    pattern = None
    if price >= hi20 and rel_vol >= 1.2:
        pattern = "Rompimento de 20d com volume"
    elif price >= hi20:
        pattern = "Rompimento de 20d"
    elif 0 <= dist_break <= 2 and e8 > e21:
        pattern = "Perto de romper máxima de 20d"
    elif e8 > e21 > e80 and abs(price / e21 - 1) <= 0.02 and price > prev:
        pattern = "Pullback na EMA21 retomando"
    elif r is not None and r < 32 and price > prev and e21 > e80:
        pattern = "Sobrevenda retomando em tendência"
    trigger = max(price, hi20 * 1.001)
    stop = max(lo10, price - 1.5 * a) if a else lo10
    if stop >= trigger:
        stop = trigger - 1.5 * (a or price * 0.02)
    target = trigger + 2 * (trigger - stop)
    reasons = []
    if e8 > e21 > e80: reasons.append("EMAs 8/21/80 alinhadas p/ cima")
    if price > e21: reasons.append("preço acima da EMA21")
    if rel_vol >= 1.5: reasons.append(f"volume {rel_vol:.1f}x a média de 20d")
    if (mom(20) or 0) > 5: reasons.append(f"momentum 20d {mom(20):+.1f}%")
    if pattern: reasons.append(pattern)
    if r is not None and 45 <= r <= 68: reasons.append(f"RSI {r:.0f} saudável")
    rnd = lambda x, n=4: round(x, n) if x is not None else None
    return {
        "price": rnd(price), "changePct": rnd((price / prev - 1) * 100, 2),
        "volume": vols[-1], "relVol": rnd(rel_vol, 2), "finVol20": round(fin_vol),
        "ema8": rnd(e8), "ema21": rnd(e21), "ema80": rnd(e80),
        "mom5": rnd(mom(5), 2), "mom20": rnd(mom(20), 2), "mom60": rnd(mom(60), 2),
        "rsi": rnd(r, 1), "atrPct": rnd(atr_pct, 2),
        "distHigh20Pct": rnd(dist_break, 2),
        "distHigh52Pct": rnd((price / hi52 - 1) * 100, 2),
        "distLow52Pct": rnd((price / lo52 - 1) * 100, 2),
        "pattern": pattern, "reasons": reasons,
        "trigger": rnd(trigger), "stop": rnd(stop), "target": rnd(target),
        "components": {"trend": round(trend, 1), "momentum": round(momentum, 1),
                       "volume": round(volume_c, 1), "breakout": round(breakout, 1),
                       "flow": round(flow, 1), "liquidity": round(liquidity, 1)},
        "bars": len(bars), "lastCandle": last[0],
        "anomaly": bool(abs((price/prev-1)*100)>40 or abs(mom(20) or 0)>300),
    }

def job(row):
    try:
        bars = fetch_daily(row["ticker"])
        return row["ticker"], metrics(bars), None
    except Exception as e:  # noqa
        return row["ticker"], None, f"{type(e).__name__}: {e}"[:120]

def main():
    rows = catalog()
    print(f"catalogo brapi: {len(rows)} papeis", file=sys.stderr)
    with ThreadPoolExecutor(max_workers=10) as ex:
        results = dict()
        for i, (t, m, err) in enumerate(ex.map(job, rows)):
            results[t] = (m, err)
            if (i + 1) % 400 == 0:
                print(f"  {i+1}/{len(rows)}", file=sys.stderr)
    generated = datetime.now(timezone.utc).isoformat()
    out_rows, with_data = [], 0
    for row in rows:
        m, err = results[row["ticker"]]
        if m:
            with_data += 1
        out_rows.append({**row, "metrics": m, "error": err})
    import collections
    by_type = collections.Counter(r["subType"] or r["type"] for r in out_rows)
    by_type_data = collections.Counter((r["subType"] or r["type"]) for r in out_rows if r["metrics"])
    OUT.mkdir(exist_ok=True)
    payload = {
        "generatedAt": generated,
        "sources": {"catalog": "brapi.dev /api/quote/list (stock+fund+bdr)",
                    "candles": "Yahoo Finance diario 2y (delay ~15 min)"},
        "universeNote": ("Acoes ON/PN/units, FIIs, ETFs, FI-Agro, FI-Infra, FIP, FIDC e BDRs "
                         "listados na fonte. Fora: opcoes, futuros, debentures e indices. "
                         "Papel sem candle na fonte fica marcado sem dados."),
        "total": len(out_rows), "withData": with_data,
        "withoutData": len(out_rows) - with_data,
        "byType": dict(by_type), "byTypeWithData": dict(by_type_data),
        "rows": out_rows,
    }
    (OUT / "radar.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size = (OUT / "radar.json").stat().st_size
    print(f"com dados: {with_data}/{len(out_rows)}  arquivo: {size/1e6:.2f} MB  gerado: {generated}")
    print("por tipo:", dict(by_type), "com dados:", dict(by_type_data))

if __name__ == "__main__":
    main()
