from datetime import date

import numpy as np
import pandas as pd
import pytest

from lens import normalize as N
from tests import fake_yf as F

SPLIT = [(date(2024, 6, 10), 4.0)]


def sec_fixture():
    """SEC companyfacts for SPLT: FY2015-2024, tag change in 2018, 10-K comparatives, a 10-Q to ignore,
    and EPS/shares filed before the 2024 4:1 split (must be adjusted) or after it (already restated)."""
    def dur(y):
        return f"{y}-01-01", f"{y}-12-31"
    rev_old, rev_new, ni, eps, sh, eq = [], [], [], [], [], []
    for fy in range(2015, 2025):  # each 10-K reports its year and the two before
        filed = f"{fy + 1}-02-15"
        post = filed > "2024-06-10"
        for y in (fy, fy - 1, fy - 2):
            if y < 2015:
                continue
            s, e = dur(y)
            n_i = 1.4e9 + (y - 2021) * 0.1e9 if y <= 2021 else {2022: 1.6e9, 2023: 1.8e9, 2024: 2.0e9}[y]
            shares = 1.0e9 if post else 2.5e8
            row = {"start": s, "end": e, "form": "10-K", "filed": filed, "fy": fy, "fp": "FY"}
            (rev_old if y < 2018 else rev_new).append(dict(row, val=9e9 + (y - 2021) * 1e9))
            ni.append(dict(row, val=n_i))
            eps.append(dict(row, val=round(n_i / shares, 4)))
            sh.append(dict(row, val=shares))
        eq.append({"end": f"{fy}-12-31", "val": 7e9 + (fy - 2021) * 1e9, "form": "10-K", "filed": filed})
    ni.append({"start": "2025-07-01", "end": "2025-09-30", "val": 0.6e9, "form": "10-Q", "filed": "2025-11-01"})
    return {"facts": {"us-gaap": {
        "SalesRevenueNet": {"units": {"USD": rev_old}},
        "RevenueFromContractWithCustomerExcludingAssessedTax": {"units": {"USD": rev_new}},
        "NetIncomeLoss": {"units": {"USD": ni}},
        "EarningsPerShareDiluted": {"units": {"USD/shares": eps}},
        "WeightedAverageNumberOfDilutedSharesOutstanding": {"units": {"shares": sh}},
        "StockholdersEquity": {"units": {"USD": eq}},
    }}}


def test_statement_columns_pretty_and_raw_labels_match():
    raw = N.statement_columns(F._statement(F.INCOME_Y, F.YEARLY, pretty=False))
    pretty = N.statement_columns(F._statement(F.INCOME_Y, F.YEARLY, pretty=True))
    assert raw == pretty
    assert raw[0][0] == date(2024, 12, 31)          # newest first
    assert "dilutedeps" in raw[0][1]
    assert "totalrevenue" not in raw[-1][1]          # NaN dropped


def test_yahoo_annual_skips_empty_columns_and_maps_fields():
    rows = N.yahoo_annual(F._statement(F.INCOME_Y, F.YEARLY, False), F._statement(F.BAL_Y, F.YEARLY, False), F._statement(F.CF_Y, F.YEARLY, False))
    assert [r["fy"] for r in rows] == ["2024-12-31", "2023-12-31", "2022-12-31", "2021-12-31"]
    r = rows[0]
    assert r["revenue"] == 12e9 and r["eps"] == 2.0 and r["shares"] == 1e9
    assert r["cash"] == 3e9 and r["totalDebt"] == 4e9 and r["equity"] == 10e9 and r["totalLiabilities"] == 10e9
    assert r["capex"] == -0.6e9 and r["dividendsPaid"] == -0.8e9 and r["da"] == 0.4e9 and r["ocf"] == 2.6e9


def test_split_heuristic_adjusts_only_unrestated_rows():
    rows = N.yahoo_annual(F._statement(F.INCOME_Y, F.YEARLY, False), None, None)
    rows = N.adjust_by_share_count(rows, SPLIT, 0.99e9, "fy")
    by = {r["fy"]: r for r in rows}
    assert by["2024-12-31"]["eps"] == 2.0                                # after the split: untouched
    assert by["2023-12-31"]["eps"] == 1.8                                # already restated: untouched
    assert by["2022-12-31"]["eps"] == pytest.approx(1.6)                 # 6.4 / 4
    assert by["2021-12-31"]["shares"] == pytest.approx(1.0e9)           # 2.5e8 * 4


def test_split_heuristic_handles_reverse_split():
    rows = [{"fy": "2022-12-31", "eps": 0.5, "shares": 1e9}, {"fy": "2024-12-31", "eps": 5.0, "shares": 1e8}]
    out = N.adjust_by_share_count(rows, [(date(2023, 6, 1), 0.1)], 1e8, "fy")
    assert out[0]["eps"] == pytest.approx(5.0) and out[0]["shares"] == pytest.approx(1e8)
    assert out[1]["eps"] == 5.0


def test_sec_annual_history_tags_comparatives_and_splits():
    rows = N.sec_annual(sec_fixture(), SPLIT)
    assert [r["fy"][:4] for r in rows] == [str(y) for y in range(2024, 2014, -1)]
    by = {r["fy"][:4]: r for r in rows}
    assert by["2016"]["revenue"] == 4e9                      # old tag
    assert by["2020"]["revenue"] == 8e9                      # new tag
    assert by["2021"]["eps"] == pytest.approx(1.4)           # filed 2023 (pre-split, 5.6) -> /4
    assert by["2022"]["eps"] == pytest.approx(1.6)           # restated in the 2025 filing: untouched
    assert by["2015"]["shares"] == pytest.approx(1.0e9)      # 2.5e8 * 4
    assert by["2019"]["equity"] == 5e9
    assert all(r["netIncome"] != 0.6e9 for r in rows)        # 10-Q quarter ignored


def test_merge_prefers_yahoo_and_extends_history():
    y = N.adjust_by_share_count(N.yahoo_annual(F._statement(F.INCOME_Y, F.YEARLY, False), F._statement(F.BAL_Y, F.YEARLY, False), None), SPLIT, 0.99e9, "fy")
    y[0]["rnd"] = None
    s = N.sec_annual(sec_fixture(), SPLIT)
    s[0]["rnd"] = 123.0
    out = N.merge_annual(y, s, limit=10)
    assert len(out) == 10 and out[0]["fy"] == "2024-12-31" and out[-1]["fy"] == "2015-12-31"
    assert out[0]["rnd"] == 123.0                            # gap filled from SEC
    assert out[0]["cash"] == 3e9                             # Yahoo-only field kept
    eps = [r["eps"] for r in out]
    assert eps == pytest.approx([2.0, 1.8, 1.6, 1.4, 1.3, 1.2, 1.1, 1.0, 0.9, 0.8])  # one continuous split-adjusted series


def test_dividends_by_year_and_ttm():
    divs = F.Ticker("SPLT").dividends
    by = N.dividends_by_year(divs, ["2024-12-31", "2016-12-31", "2015-12-31", "2010-12-31"])
    assert by["2015-12-31"] == pytest.approx(0.64)          # first year of dividends counts as paid
    assert by["2024-12-31"] == pytest.approx(0.8)
    assert by["2016-12-31"] == pytest.approx(0.64)
    assert "2010-12-31" not in by                            # history does not reach back: unknown, not zero
    assert N.dividends_ttm(divs, date(2025, 11, 26)) == pytest.approx(0.8)
    assert N.dividends_ttm(pd.Series([], dtype=float), date(2025, 1, 1)) == 0.0   # Yahoo's empty series = never paid
    assert N.dividends_ttm(None, date(2025, 1, 1)) is None                          # fetch failed = unknown


def test_prices_drop_bad_rows_and_sort():
    p = N.prices_from_history(F._prices())
    assert len(p) == 759 and p[0]["d"] < p[-1]["d"]
    assert all(r["c"] > 0 for r in p)


def test_insider_and_institutional_frames():
    t = F.Ticker("SPLT")
    assert N.insider_from_frame(t.insider_purchases) == {"buys": 3, "sells": 7, "window": "6 mo"}
    inst = N.institutional_from_frame(t.institutional_holders)
    before = 80e6 / 1.1 + 50e6 / 0.95
    assert inst["change"] == pytest.approx(130e6 / before - 1)
    assert N.insider_from_frame(pd.DataFrame()) is None
    assert N.institutional_from_frame(pd.DataFrame({"Holder": ["A"], "Shares": [1]})) is None


def test_fed_stance_from_fred_csv():
    csv = "observation_date,DFEDTARU\n2024-11-01,4.75\n2025-05-01,4.50\n2025-09-18,4.25\n2025-10-30,4.00\n2025-11-20,.\n"
    out = N.fed_from_csv(csv, date(2025, 11, 26))
    assert out["stance"] == "easing" and "cut 0.50 pts in 6 mo" in out["note"]
    flat = N.fed_from_csv("DATE,X\n2024-01-01,5.5\n2025-11-01,5.5\n", date(2025, 11, 26))
    assert flat["stance"] == "neutral"
    assert N.fed_from_csv("", date(2025, 1, 1)) is None


def test_num_handles_numpy_and_nan():
    assert N.num(np.float64(2.5)) == 2.5 and N.num(np.nan) is None and N.num("x") is None and N.num(True) is None
