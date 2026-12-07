"""A stand-in for the yfinance module, shaped like its real return values, so the data pipeline runs offline in tests.

Company "SPLT": fiscal years end Dec 31, a 4-for-1 split on 2024-06-10, quarterly dividends, ~3 years of prices.
Yahoo's yearly statements cover 2021-2024; the 2021 and 2022 columns are deliberately NOT split-restated
(share counts ~250M, EPS ~4x too high) to exercise split detection.
"""
from __future__ import annotations

import types
from datetime import date, timedelta

import numpy as np
import pandas as pd

NAN = float("nan")
SPLIT_DAY = "2024-06-10"


def _statement(rows: dict[str, list], dates: list[str], pretty: bool) -> pd.DataFrame:
    def label(k):
        if not pretty:
            return k
        out = ""
        for i, ch in enumerate(k):
            out += (" " if i and ch.isupper() and not k[i - 1].isupper() else "") + ch
        return out
    return pd.DataFrame({pd.Timestamp(d): [rows[k][i] for k in rows] for i, d in enumerate(dates)}, index=[label(k) for k in rows])


YEARLY = ["2024-12-31", "2023-12-31", "2022-12-31", "2021-12-31", "2020-12-31"]
INCOME_Y = {
    "TotalRevenue": [12.0e9, 11.0e9, 10.0e9, 9.0e9, NAN],
    "GrossProfit": [6.0e9, 5.4e9, 4.9e9, 4.4e9, NAN],
    "OperatingIncome": [3.0e9, 2.7e9, 2.4e9, 2.1e9, NAN],
    "NetIncomeCommonStockholders": [2.0e9, 1.8e9, 1.6e9, 1.4e9, NAN],
    "DilutedEPS": [2.0, 1.8, 6.4, 5.6, NAN],          # 2022/2021 are pre-split (x4)
    "DilutedAverageShares": [1.0e9, 1.0e9, 2.5e8, 2.5e8, NAN],
    "ResearchAndDevelopment": [0.6e9, 0.55e9, 0.5e9, 0.45e9, NAN],
}
BAL_Y = {
    "TotalAssets": [20e9, 19e9, 18e9, 17e9, NAN],
    "CurrentAssets": [8e9, 7.5e9, 7e9, 6.5e9, NAN],
    "CurrentLiabilities": [4e9, 3.8e9, 3.6e9, 3.4e9, NAN],
    "TotalLiabilitiesNetMinorityInterest": [10e9, 10e9, 10e9, 10e9, NAN],
    "CashCashEquivalentsAndShortTermInvestments": [3e9, 2.8e9, 2.5e9, 2.2e9, NAN],
    "TotalDebt": [4e9, 4e9, 4e9, 4e9, NAN],
    "StockholdersEquity": [10e9, 9e9, 8e9, 7e9, NAN],
    "Inventory": [1e9, 0.95e9, 0.9e9, 0.85e9, NAN],
    "NetPPE": [5e9, 4.8e9, 4.6e9, 4.4e9, NAN],
    "OrdinarySharesNumber": [1.0e9, 1.0e9, 2.5e8, 2.5e8, NAN],
}
CF_Y = {
    "OperatingCashFlow": [2.6e9, 2.4e9, 2.1e9, 1.9e9, NAN],
    "CapitalExpenditure": [-0.6e9, -0.55e9, -0.5e9, -0.45e9, NAN],
    "DepreciationAndAmortization": [0.4e9, 0.38e9, 0.36e9, 0.34e9, NAN],
    "CashDividendsPaid": [-0.8e9, -0.72e9, -0.64e9, -0.56e9, NAN],
}
QUARTERS = ["2025-09-30", "2025-06-30", "2025-03-31", "2024-12-31", "2024-09-30"]
INCOME_Q = {
    "TotalRevenue": [3.4e9, 3.3e9, 3.2e9, 3.1e9, 3.0e9],
    "OperatingIncome": [0.85e9, 0.82e9, 0.8e9, 0.78e9, 0.75e9],
    "NetIncomeCommonStockholders": [0.6e9, 0.57e9, 0.55e9, 0.52e9, 0.5e9],
    "DilutedEPS": [0.6, 0.57, 0.55, 0.52, 0.5],
    "DilutedAverageShares": [1.0e9] * 5,
}
BAL_Q = dict(BAL_Y, StockholdersEquity=[10.5e9, 10.3e9, 10.1e9, 10e9, 9.8e9], OrdinarySharesNumber=[0.99e9] * 5)


def _prices(n=760, end=date(2025, 11, 26)):
    days, d = [], end
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d)
        d -= timedelta(days=1)
    days.reverse()
    rng = np.random.default_rng(3)
    close = 100 * np.exp(np.cumsum(rng.normal(0.0004, 0.015, n)))
    idx = pd.DatetimeIndex([pd.Timestamp(x).tz_localize("America/New_York") for x in days])
    df = pd.DataFrame({"Open": close, "High": close * 1.01, "Low": close * 0.99, "Close": close, "Adj Close": close * 0.98,
                       "Volume": rng.integers(1_000_000, 3_000_000, n)}, index=idx)
    df.iloc[5, df.columns.get_loc("Close")] = NAN  # a bad row the parser must drop
    return df


class Ticker:
    def __init__(self, symbol: str):
        self.symbol = symbol.upper()
        self._known = self.symbol in ("SPLT", "SPY")

    def history(self, period=None, interval="1d", start=None, end=None, auto_adjust=True, actions=True):
        assert auto_adjust is False and actions is False and start and period is None
        return _prices() if self._known else pd.DataFrame()

    def get_income_stmt(self, freq="yearly", pretty=False):
        return _statement(INCOME_Y, YEARLY, pretty) if freq == "yearly" else _statement(INCOME_Q, QUARTERS, pretty)

    def get_balance_sheet(self, freq="yearly", pretty=False):
        return _statement(BAL_Y, YEARLY, pretty) if freq == "yearly" else _statement(BAL_Q, QUARTERS, pretty)

    def get_cash_flow(self, freq="yearly", pretty=False):
        return _statement(CF_Y, YEARLY, pretty)

    @property
    def info(self):
        return {"longName": "Split Test Corp", "sector": "Technology", "industry": "Software", "currency": "USD", "financialCurrency": "USD", "sharesOutstanding": 0.99e9}

    @property
    def fast_info(self):
        return types.SimpleNamespace(last_price=float(_prices()["Close"].iloc[-1]), shares=0.99e9, currency="USD")

    @property
    def splits(self):
        return pd.Series([4.0], index=pd.DatetimeIndex([pd.Timestamp(SPLIT_DAY).tz_localize("America/New_York")]), name="Stock Splits")

    @property
    def dividends(self):
        ds = pd.date_range("2015-02-15", "2025-11-15", freq="3MS") + pd.Timedelta(days=14)
        vals = [0.2 if d.year >= 2023 else 0.16 for d in ds]  # Yahoo dividends are already split-adjusted
        return pd.Series(vals, index=ds.tz_localize("America/New_York"), name="Dividends")

    @property
    def insider_purchases(self):
        return pd.DataFrame({"Insider Purchases Last 6m": ["Purchases", "Sales", "Net Shares Purchased (Sold)", "Total Insider Shares Held"],
                             "Shares": [12000, 50000, -38000, 4_000_000], "Trans": [3, 7, 10, NAN]})

    @property
    def institutional_holders(self):
        return pd.DataFrame({"Date Reported": [pd.Timestamp("2025-09-30")] * 2, "Holder": ["Fund A", "Fund B"],
                             "pctHeld": [0.08, 0.05], "Shares": [80e6, 50e6], "Value": [8e9, 5e9], "pctChange": [0.10, -0.05]})


def install(monkeypatch):
    mod = types.ModuleType("yfinance")
    mod.Ticker = Ticker
    mod.__version__ = "fake"
    monkeypatch.setitem(__import__("sys").modules, "yfinance", mod)
    return mod
