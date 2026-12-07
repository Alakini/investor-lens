"""Pure functions that turn raw free-data payloads into the record format the web engine expects.

Nothing here touches the network, so every function can be unit-tested with sample data.

Output record (one stock):
    {
      "ticker", "name", "sector", "industry", "currency" (financials), "priceCurrency",
      "price", "shares", "marketCap", "dpsTTM",
      "latest":    {equity, totalDebt, cash, currentAssets, currentLiabilities, totalLiabilities, netPPE, shares, asOf},
      "annual":    [{fy, revenue, grossProfit, operatingIncome, netIncome, eps, rnd, dps, shares, da, capex, ocf,
                     dividendsPaid, totalAssets, totalLiabilities, currentAssets, currentLiabilities, cash,
                     totalDebt, equity, inventory, netPPE}, ...]   newest first
      "quarterly": [{period, revenue, operatingIncome, netIncome, eps}, ...]  newest first
      "prices":    [{d, c, h, l, v}, ...] oldest first
      "insider":   {buys, sells, window} | None
      "institutional": {change, note} | None
    }
"""
from __future__ import annotations

import csv
import io
import math
import re
from datetime import date, datetime, timedelta
from typing import Any, Iterable

ANNUAL_FIELDS = [
    "revenue", "grossProfit", "operatingIncome", "netIncome", "eps", "rnd", "dps", "shares", "da", "capex", "ocf",
    "dividendsPaid", "totalAssets", "totalLiabilities", "currentAssets", "currentLiabilities", "cash", "totalDebt",
    "equity", "inventory", "netPPE",
]
PER_SHARE = ("eps", "dps")

# yfinance statement row names, normalised to lowercase alphanumerics (works for both pretty and raw labels).
Y_INCOME = {
    "revenue": ["totalrevenue", "operatingrevenue"],
    "grossProfit": ["grossprofit"],
    "operatingIncome": ["operatingincome", "totaloperatingincomeasreported", "ebit"],
    "netIncome": ["netincomecommonstockholders", "netincome", "netincomefromcontinuingoperationnetminorityinterest"],
    "eps": ["dilutedeps", "basiceps"],
    "rnd": ["researchanddevelopment"],
    "shares": ["dilutedaverageshares", "basicaverageshares"],
}
Y_BALANCE = {
    "totalAssets": ["totalassets"],
    "totalLiabilities": ["totalliabilitiesnetminorityinterest", "totalliabilities"],
    "currentAssets": ["currentassets"],
    "currentLiabilities": ["currentliabilities"],
    "cash": ["cashcashequivalentsandshortterminvestments", "cashandcashequivalents"],
    "totalDebt": ["totaldebt"],
    "equity": ["stockholdersequity", "commonstockequity"],
    "inventory": ["inventory"],
    "netPPE": ["netppe"],
    "sharesOut": ["ordinarysharesnumber", "shareissued"],
}
Y_CASHFLOW = {
    "da": ["depreciationandamortization", "depreciationamortizationdepletion", "reconcileddepreciation"],
    "capex": ["capitalexpenditure", "purchaseofppe"],
    "ocf": ["operatingcashflow", "cashflowfromcontinuingoperatingactivities"],
    "dividendsPaid": ["cashdividendspaid", "commonstockdividendpaid", "commonstockdividendspaid"],
}

# SEC XBRL us-gaap tags, in priority order. Companies change tags over the years, so each year takes the
# first tag that has a value for it.
SEC_DURATION = {
    "revenue": (["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax",
                 "SalesRevenueNet", "SalesRevenueGoodsNet", "RevenuesNetOfInterestExpense"], "USD"),
    "grossProfit": (["GrossProfit"], "USD"),
    "operatingIncome": (["OperatingIncomeLoss"], "USD"),
    "netIncome": (["NetIncomeLossAvailableToCommonStockholdersBasic", "NetIncomeLoss", "ProfitLoss"], "USD"),
    "eps": (["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"], "USD/shares"),
    "dps": (["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], "USD/shares"),
    "rnd": (["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"], "USD"),
    "shares": (["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
                "WeightedAverageNumberOfSharesOutstandingBasic"], "shares"),
    "da": (["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet", "DepreciationAndAmortization"], "USD"),
    "capex": (["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"], "USD"),
    "ocf": (["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"], "USD"),
    "dividendsPaid": (["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"], "USD"),
}
SEC_INSTANT = {
    "equity": (["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], "USD"),
    "totalAssets": (["Assets"], "USD"),
    "currentAssets": (["AssetsCurrent"], "USD"),
    "currentLiabilities": (["LiabilitiesCurrent"], "USD"),
    "totalLiabilities": (["Liabilities"], "USD"),
    "cash": (["CashAndCashEquivalentsAtCarryingValue"], "USD"),
    "inventory": (["InventoryNet"], "USD"),
    "netPPE": (["PropertyPlantAndEquipmentNet"], "USD"),
}
ANNUAL_FORMS = ("10-K", "10-K/A", "10-KT", "20-F", "20-F/A", "40-F", "40-F/A")


# ---------------------------------------------------------------- helpers
def num(v: Any) -> float | None:
    """Float or None for missing / NaN / non-numeric values."""
    if v is None or isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) or math.isinf(f) else f


def key(label: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(label).lower())


def to_date(v: Any) -> date | None:
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if hasattr(v, "to_pydatetime"):  # pandas Timestamp
        return v.to_pydatetime().date()
    try:
        return datetime.strptime(str(v)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def iso(d: date | None) -> str:
    return d.isoformat() if d else ""


# ---------------------------------------------------------------- yfinance statements
def statement_columns(df: Any) -> list[tuple[date, dict[str, float | None]]]:
    """yfinance statement DataFrame (rows = line items, columns = period-end dates) ->
    [(period_end, {normalised_label: value})] newest first. Accepts None/empty."""
    if df is None or getattr(df, "empty", True):
        return []
    out = []
    labels = [key(i) for i in df.index]
    for col in df.columns:
        d = to_date(col)
        if d is None:
            continue
        vals = {}
        for lab, v in zip(labels, df[col].tolist()):
            fv = num(v)
            if fv is not None and lab not in vals:
                vals[lab] = fv
        out.append((d, vals))
    out.sort(key=lambda x: x[0], reverse=True)
    return out


def pick(vals: dict[str, float | None], names: Iterable[str]) -> float | None:
    for n in names:
        v = vals.get(n)
        if v is not None:
            return v
    return None


def _near(d: date, pool: Iterable[date], days: int = 10) -> date | None:
    best = None
    for p in pool:
        gap = abs((p - d).days)
        if gap <= days and (best is None or gap < abs((best - d).days)):
            best = p
    return best


def yahoo_annual(income: Any, balance: Any, cashflow: Any) -> list[dict]:
    """Merge yfinance yearly income/balance/cash-flow frames into annual rows, newest first."""
    inc, bal, cfl = statement_columns(income), statement_columns(balance), statement_columns(cashflow)
    bal_by = {d: v for d, v in bal}
    cf_by = {d: v for d, v in cfl}
    rows = []
    for d, iv in inc:
        bv = bal_by.get(_near(d, bal_by) or d, {})
        cv = cf_by.get(_near(d, cf_by) or d, {})
        row = {"fy": iso(d)}
        for f, names in Y_INCOME.items():
            row[f] = pick(iv, names)
        for f, names in Y_BALANCE.items():
            if f != "sharesOut":
                row[f] = pick(bv, names)
        for f, names in Y_CASHFLOW.items():
            row[f] = pick(cv, names)
        if row["shares"] is None:
            row["shares"] = pick(bv, Y_BALANCE["sharesOut"])
        if all(row.get(f) is None for f in ("revenue", "netIncome", "eps", "operatingIncome")):
            continue  # an empty trailing column yfinance sometimes returns
        rows.append(row)
    return rows


def yahoo_quarterly(income: Any) -> list[dict]:
    rows = []
    for d, iv in statement_columns(income):
        row = {"period": iso(d), "revenue": pick(iv, Y_INCOME["revenue"]), "operatingIncome": pick(iv, Y_INCOME["operatingIncome"]),
               "netIncome": pick(iv, Y_INCOME["netIncome"]), "eps": pick(iv, Y_INCOME["eps"]), "shares": pick(iv, Y_INCOME["shares"])}
        if row["revenue"] is None and row["netIncome"] is None and row["eps"] is None:
            continue
        rows.append(row)
    return rows


def yahoo_latest_balance(quarterly_balance: Any, annual_balance: Any = None) -> dict | None:
    cols = statement_columns(quarterly_balance) or statement_columns(annual_balance)
    if not cols:
        return None
    d, bv = cols[0]
    out = {f: pick(bv, names) for f, names in Y_BALANCE.items() if f != "sharesOut"}
    out["shares"] = pick(bv, Y_BALANCE["sharesOut"])
    out["asOf"] = iso(d)
    return out


# ---------------------------------------------------------------- splits
def split_events(splits: Any) -> list[tuple[date, float]]:
    """yfinance Ticker.splits (Series date -> ratio) -> [(date, ratio)] for real splits."""
    out = []
    if splits is None:
        return out
    items = splits.items() if hasattr(splits, "items") else splits
    for d, r in items:
        dd, rr = to_date(d), num(r)
        if dd and rr and rr > 0 and abs(math.log(rr)) > 1e-6:
            out.append((dd, rr))
    return sorted(out)


def split_factor(after: date, events: list[tuple[date, float]]) -> float:
    """Cumulative split ratio for splits strictly after `after` (shares multiply, per-share values divide)."""
    f = 1.0
    for d, r in events:
        if d > after:
            f *= r
    return f


def adjust_by_share_count(rows: list[dict], events: list[tuple[date, float]], current_shares: float | None, date_key: str) -> list[dict]:
    """Make per-share data comparable across splits when it is unknown whether a source already restated it.

    For each row with a later split, compare the row's share count with today's: if multiplying by the split ratio
    brings it closer to today's count, the row was not restated, so shares are multiplied and EPS/DPS divided."""
    if not events:
        return rows
    for row in rows:
        d = to_date(row.get(date_key))
        if d is None:
            continue
        f = split_factor(d, events)
        if abs(math.log(f)) < 0.05:
            continue
        sh = num(row.get("shares"))
        if sh and current_shares:
            restated = abs(math.log(sh / current_shares)) <= abs(math.log(sh * f / current_shares))
        else:
            restated = True  # without a share count we cannot tell; leave the source value alone
        if not restated:
            if sh:
                row["shares"] = sh * f
            for p in PER_SHARE:
                if num(row.get(p)) is not None:
                    row[p] = row[p] / f
    return rows


# ---------------------------------------------------------------- SEC EDGAR company facts
def _sec_entries(facts: dict, tag: str, unit: str) -> list[dict]:
    try:
        return facts["facts"]["us-gaap"][tag]["units"][unit]
    except (KeyError, TypeError):
        return []


def sec_annual(facts: dict, events: list[tuple[date, float]] | None = None, years: int = 12) -> list[dict]:
    """SEC companyfacts JSON -> annual rows (newest first). Per-share values and share counts are split-adjusted
    using each fact's filing date: a value filed before a split is pre-split and gets adjusted; one filed after
    the split was restated by the company and is left alone."""
    events = events or []
    by_field: dict[str, dict[date, tuple[float, date]]] = {}
    fy_ends: set[date] = set()
    for field, (tags, unit) in SEC_DURATION.items():
        got: dict[date, tuple[float, date]] = {}
        for tag in tags:
            cand: dict[date, tuple[float, date]] = {}
            for e in _sec_entries(facts, tag, unit):
                if not str(e.get("form", "")).startswith(ANNUAL_FORMS):
                    continue
                s, en, v, fl = to_date(e.get("start")), to_date(e.get("end")), num(e.get("val")), to_date(e.get("filed"))
                if not (s and en and v is not None and fl):
                    continue
                if not 330 <= (en - s).days <= 400:
                    continue
                if en not in cand or fl > cand[en][1]:
                    cand[en] = (v, fl)
            for en, vf in cand.items():
                if _near(en, got, 7) is None:
                    got[en] = vf
        by_field[field] = got
        if field in ("revenue", "netIncome"):
            fy_ends.update(got)
    # collapse near-duplicate fiscal year ends (52/53-week years)
    ends: list[date] = []
    for d in sorted(fy_ends, reverse=True):
        if _near(d, ends, 20) is None:
            ends.append(d)
    ends = ends[:years]
    inst: dict[str, dict[date, float]] = {}
    for field, (tags, unit) in SEC_INSTANT.items():
        got2: dict[date, float] = {}
        for tag in tags:  # priority order: a higher-priority tag's value is never replaced
            cand2: dict[date, tuple[float, date]] = {}
            for e in _sec_entries(facts, tag, unit):
                if not str(e.get("form", "")).startswith(ANNUAL_FORMS) or e.get("start"):
                    continue
                en, v, fl = to_date(e.get("end")), num(e.get("val")), to_date(e.get("filed"))
                if not (en and v is not None and fl):
                    continue
                m = _near(en, ends, 7)
                if m is not None and (m not in cand2 or fl > cand2[m][1]):
                    cand2[m] = (v, fl)  # latest filing wins (restated figures)
            for m, (v, _) in cand2.items():
                got2.setdefault(m, v)
        inst[field] = got2
    rows = []
    for en in ends:
        row: dict[str, Any] = {"fy": iso(en)}
        for field, got in by_field.items():
            m = _near(en, got, 20)
            if m is None:
                row[field] = None
                continue
            v, filed = got[m]
            f = split_factor(filed, events) if field in ("eps", "dps", "shares") else 1.0
            row[field] = v * f if field == "shares" else (v / f if field in PER_SHARE else v)
        for field, got in inst.items():
            row[field] = got.get(en)
        row["totalDebt"] = None
        rows.append(row)
    return rows


def merge_annual(primary: list[dict], extra: list[dict], limit: int = 10) -> list[dict]:
    """Combine Yahoo rows (recent years, standardised) with SEC rows (longer history): Yahoo values win where present,
    SEC fills gaps and adds older years. Returns newest first, at most `limit` rows."""
    out: list[dict] = [dict(r) for r in primary]
    dates = [to_date(r["fy"]) for r in out]
    for r in extra:
        d = to_date(r["fy"])
        m = _near(d, [x for x in dates if x], 20) if d else None
        if m is not None:
            tgt = out[dates.index(m)]
            for f in ANNUAL_FIELDS:
                if tgt.get(f) is None and r.get(f) is not None:
                    tgt[f] = r[f]
        elif d:
            out.append({f: r.get(f) for f in ["fy"] + ANNUAL_FIELDS})
            dates.append(d)
    out.sort(key=lambda r: r["fy"], reverse=True)
    for r in out:
        for f in ANNUAL_FIELDS:
            r.setdefault(f, None)
    return out[:limit]


# ---------------------------------------------------------------- dividends, prices, ownership
def dividends_by_year(divs: Any, fy_ends: list[str]) -> dict[str, float]:
    """Sum of per-share dividends paid in the 12 months ending at each fiscal year end (split-adjusted by Yahoo)."""
    ev = []
    if divs is not None:
        items = divs.items() if hasattr(divs, "items") else divs
        for d, v in items:
            dd, vv = to_date(d), num(v)
            if dd and vv:
                ev.append((dd, vv))
    out = {}
    if not ev:
        return out
    first = min(d for d, _ in ev)
    for fy in fy_ends:
        end = to_date(fy)
        if not end or end < first:
            continue  # before the first recorded dividend: unknown here, the statements decide
        out[fy] = round(sum(v for d, v in ev if end - timedelta(days=365) < d <= end), 6)
    return out


def dividends_ttm(divs: Any, today: date) -> float | None:
    if divs is None:
        return None
    items = divs.items() if hasattr(divs, "items") else divs
    tot, seen = 0.0, False
    for d, v in items:
        dd, vv = to_date(d), num(v)
        if dd and vv is not None:
            seen = True
            if today - timedelta(days=365) < dd <= today:
                tot += vv
    return round(tot, 6) if seen else 0.0


def prices_from_history(df: Any) -> list[dict]:
    """yfinance history DataFrame -> [{d, c, h, l, v}] oldest first (Close is split-adjusted, not dividend-adjusted)."""
    if df is None or getattr(df, "empty", True):
        return []
    out = []
    for idx, row in df.iterrows():
        d, c = to_date(idx), num(row.get("Close"))
        if d is None or c is None or c <= 0:
            continue
        out.append({"d": iso(d), "c": round(c, 4), "h": num(row.get("High")), "l": num(row.get("Low")), "v": num(row.get("Volume"))})
    out.sort(key=lambda r: r["d"])
    return out


def insider_from_frame(df: Any) -> dict | None:
    """yfinance Ticker.insider_purchases -> open-market buy/sell transaction counts over the last 6 months."""
    if df is None or getattr(df, "empty", True):
        return None
    cols = {key(c): c for c in df.columns}
    label_col = next((cols[k] for k in cols if "insiderpurchases" in k), df.columns[0])
    trans_col = cols.get("trans")
    if trans_col is None:
        return None
    buys = sells = None
    for _, r in df.iterrows():
        lab = key(r.get(label_col))
        if lab == "purchases":
            buys = num(r.get(trans_col))
        elif lab == "sales":
            sells = num(r.get(trans_col))
    if buys is None and sells is None:
        return None
    return {"buys": int(buys or 0), "sells": int(sells or 0), "window": "6 mo"}


def institutional_from_frame(df: Any) -> dict | None:
    """yfinance Ticker.institutional_holders -> change in shares held by the top holders vs their prior filing."""
    if df is None or getattr(df, "empty", True):
        return None
    cols = {key(c): c for c in df.columns}
    sc, pc = cols.get("shares"), cols.get("pctchange")
    if sc is None or pc is None:
        return None
    now = before = 0.0
    n = 0
    for _, r in df.iterrows():
        s, p = num(r.get(sc)), num(r.get(pc))
        if s is None or p is None or p <= -1:
            continue
        now += s
        before += s / (1 + p)
        n += 1
    if not n or before <= 0:
        return None
    return {"change": now / before - 1, "note": f"top {n} institutional holders vs their prior filing"}


def fed_from_csv(text: str, today: date) -> dict | None:
    """FRED fredgraph CSV (date,value) for the Fed funds target -> easing / neutral / tightening."""
    rows = []
    for rec in csv.reader(io.StringIO(text or "")):
        if len(rec) < 2:
            continue
        d, v = to_date(rec[0]), num(rec[1])
        if d and v is not None:
            rows.append((d, v))
    if len(rows) < 2:
        return None
    rows.sort()
    cur_d, cur = rows[-1]

    def at(days: int) -> float | None:
        cut = today - timedelta(days=days)
        val = None
        for d, v in rows:
            if d <= cut:
                val = v
        return val

    r6, r12 = at(182), at(365)
    d6 = None if r6 is None else cur - r6
    d12 = None if r12 is None else cur - r12
    if d6 is not None and abs(d6) >= 0.1:
        dd, span = d6, "6"
    else:
        dd, span = d12, "12"
    stance = "neutral" if dd is None or abs(dd) < 0.1 else ("easing" if dd < 0 else "tightening")
    note = f"Fed target {cur:.2f}% on {cur_d.isoformat()}"
    if dd is not None and abs(dd) >= 0.1:
        note += f", {'cut' if dd < 0 else 'raised'} {abs(dd):.2f} pts in {span} mo"
    else:
        note += ", little changed in a year"
    return {"stance": stance, "note": note}
