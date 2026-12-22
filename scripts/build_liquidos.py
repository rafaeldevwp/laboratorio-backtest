#!/usr/bin/env python3
"""Papéis mais líquidos da B3 por setor/segmento -> snapshot data-pro/.

Critério (declarado na tela e no index): a partir do universo/métricas do
Radar (data-radar/radar.json), volume financeiro médio de 20 dias
(finVol20) >= R$ 1 milhão/dia, top 15 por setor, sem fracionários e sem
papéis com variação anômala na fonte. Setor = sector da brapi traduzido;
fundos agrupam por tipo (ETFs, FIIs, FI-Agro, FI-Infra, FIP).

Gera data-pro/<PAPEL>.json (15m/30m/60m/1D, Yahoo delay ~15 min) para os
selecionados e atualiza data-pro/index.json com setores agrupados,
liquidez, preço/variação do Radar e watchlist diversificada (top 1-2 por
setor). Papéis do catálogo anterior (64) são mantidos no índice para não
quebrar links/desenhos salvos; os renomeados sem dado seguem marcados.
"""
import json, re, sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_prototipo_grafico import fetch, SERIES  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "data-pro"
CUT = 1_000_000          # R$/dia de volume financeiro médio (20d)
TOP = 15                 # por setor
SECTOR_PT = {
    "Finance": "Financeiro e bancos",
    "Utilities": "Energia e saneamento",
    "Energy Minerals": "Petróleo e gás",
    "Non-Energy Minerals": "Mineração e siderurgia",
    "Process Industries": "Química, papel e agroindústria",
    "Producer Manufacturing": "Indústria e máquinas",
    "Industrial Services": "Serviços industriais",
    "Transportation": "Transporte e logística",
    "Retail Trade": "Varejo e distribuição",
    "Distribution Services": "Distribuição e alimentos",
    "Consumer Non-Durables": "Consumo não durável",
    "Consumer Durables": "Consumo durável e construção",
    "Consumer Services": "Serviços ao consumidor",
    "Commercial Services": "Serviços comerciais e educação",
    "Health Services": "Saúde — serviços",
    "Health Technology": "Saúde — tecnologia e farma",
    "Technology Services": "Tecnologia e software",
    "Electronic Technology": "Eletrônica e semicondutores",
    "Communications": "Telecom e comunicação",
    "Miscellaneous": "BDRs e outros",
}
FUND_PT = {"etf": "ETFs", "fii": "FIIs", "fi-agro": "FI-Agro",
           "fi-infra": "FI-Infra", "fip": "FIP", "fidc": "FIDC",
           "fund": "Fundos"}
OLD_SECTOR_PT = {"Bancos": "Financeiro e bancos", "Petroleo": "Petróleo e gás",
                 "Mineracao": "Mineração e siderurgia",
                 "Eletricas": "Energia e saneamento",
                 "Varejo": "Varejo e distribuição",
                 "Industria": "Indústria e máquinas",
                 "Saude": "Saúde — serviços", "ETFs": "ETFs"}


def group_of(row):
    if row.get("type") == "fund":
        return FUND_PT.get(row.get("subType"), "Fundos")
    return SECTOR_PT.get(row.get("sector"), row.get("sector") or "Sem setor")


def select(rows):
    cand = [r for r in rows
            if r.get("metrics") and not r["metrics"].get("anomaly")
            and (r["metrics"].get("finVol20") or 0) >= CUT
            and not re.search(r"\dF$", r["ticker"])]  # sem fracionário
    by = {}
    for r in cand:
        by.setdefault(group_of(r), []).append(r)
    sectors, chosen = {}, {}
    for sec in sorted(by, key=lambda s: -max(x["metrics"]["finVol20"] for x in by[s])):
        top = sorted(by[sec], key=lambda x: -x["metrics"]["finVol20"])[:TOP]
        sectors[sec] = [r["ticker"] for r in top]
        for r in top:
            chosen[r["ticker"]] = r
    return sectors, chosen


def job(args):
    ticker, tf = args
    rng, interval, cap = SERIES[tf]
    try:
        return ticker, tf, fetch(ticker, rng, interval)[-cap:], None
    except Exception as e:  # noqa
        return ticker, tf, [], f"{type(e).__name__}: {e}"


def main():
    radar = json.loads((REPO / "data-radar/radar.json").read_text(encoding="utf-8"))
    sectors, chosen = select(radar["rows"])
    old = json.loads((OUT / "index.json").read_text(encoding="utf-8"))
    old_sector = {}
    for sec, ts in old.get("sectors", {}).items():
        for t in ts:
            old_sector[t] = OLD_SECTOR_PT.get(sec, sec)
    # união: selecionados + catálogo anterior (não quebra nada já salvo)
    tickers = list(chosen)
    for t in old.get("tickers", []):
        if t not in chosen:
            tickers.append(t)
            sec = old_sector.get(t, "Catálogo anterior")
            if t not in sectors.setdefault(sec, []):
                sectors[sec].append(t)
    sector_of = {t: sec for sec, ts in sectors.items() for t in ts}
    radar_by = {r["ticker"]: r for r in radar["rows"]}

    OUT.mkdir(exist_ok=True)
    data, errors = {t: {} for t in tickers}, {}
    jobs = [(t, tf) for t in tickers for tf in SERIES]
    with ThreadPoolExecutor(max_workers=8) as ex:
        for ticker, tf, bars, err in ex.map(job, jobs):
            if bars:
                data[ticker][tf] = bars
            else:
                errors.setdefault(ticker, {})[tf] = err
    generated = datetime.now(timezone.utc).isoformat()
    coverage = {}
    for t in tickers:
        series, r = data[t], radar_by.get(t) or {}
        m = r.get("metrics") or {}
        if series:
            (OUT / f"{t}.json").write_text(json.dumps(
                {"ticker": t, "sector": sector_of[t], "generatedAt": generated,
                 "source": "Yahoo Finance (delay ~15 min)", "series": series},
                separators=(",", ":")), encoding="utf-8")
        coverage[t] = {
            "sector": sector_of[t], "name": r.get("name"),
            "type": r.get("subType") or r.get("type"),
            "finVol20": m.get("finVol20"), "price": m.get("price"),
            "changePct": m.get("changePct"),
            "tfs": {tf: len(series.get(tf, [])) for tf in SERIES},
            "last": {tf: (series[tf][-1][0] if series.get(tf) else None)
                     for tf in SERIES},
            "errors": errors.get(t, {})}
    # watchlist inicial diversificada: top 2 de cada setor selecionado
    watch = []
    for sec, ts in sectors.items():
        for t in ts[:2]:
            if t in chosen and t not in watch:
                watch.append(t)
    ok = [t for t in tickers if data[t]]
    index = {
        "generatedAt": generated, "source": "Yahoo Finance",
        "delay": "~15 minutos", "tickers": tickers, "withData": ok,
        "withoutData": [t for t in tickers if not data[t]],
        "sectors": sectors, "coverage": coverage,
        "liquidos": {
            "criterio": (f"Volume financeiro médio 20d >= R$ {CUT/1e6:.0f} milhão/dia, "
                         f"top {TOP} por setor (Radar/brapi+Yahoo), sem fracionários"),
            "corteFinVol20": CUT, "topPorSetor": TOP,
            "total": len(chosen),
            "porSetor": {s: len([t for t in ts if t in chosen])
                         for s, ts in sectors.items()},
            "watchlist": watch,
            "radarGeneratedAt": radar.get("generatedAt")}}
    (OUT / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8")
    total = sum(p.stat().st_size for p in OUT.glob("*.json"))
    print(f"selecionados líquidos: {len(chosen)} em {len(sectors)} setores")
    for s, ts in sectors.items():
        print(f"  {s}: {len([t for t in ts if t in chosen])} líquidos"
              f" (+{len(ts) - len([t for t in ts if t in chosen])} catálogo anterior)")
    print(f"índice: {len(tickers)} papéis, com dados {len(ok)}, "
          f"sem {index['withoutData']}")
    print(f"watchlist diversificada: {len(watch)} papéis")
    print(f"arquivos data-pro: {len(list(OUT.glob('*.json')))}  "
          f"total {total/1e6:.1f} MB  gerado {generated}")


if __name__ == "__main__":
    main()
