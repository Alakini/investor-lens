"""Free data sources: Yahoo Finance (via the yfinance library), SEC EDGAR company facts and FRED.

All network access lives here; parsing lives in normalize.py. Results are cached in memory for CACHE_TTL seconds.
"""
from __future__ import annotations

import os
import threading
import time
from datetime import date, timedelta
from typing import Any, Callable

import requests

from . import normalize as N

CACHE_TTL = int(os.environ.get("LENS_CACHE_SECONDS", "900"))
SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"
FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DFEDTARU"
BENCHMARK = "SPY"


class DataError(Exception):
    """An error with a stable code the web page can branch on."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def _yf():
    try:
        import yfinance as yf  # imported lazily so tests run without it
    except ImportError as e:  # pragma: no cover - depends on the environment
        raise DataError("setup", "The yfinance package is not installed. Run: pip install -r requirements.txt") from e
    return yf


def _quiet(fn: Callable[[], Any], default: Any = None) -> Any:
    """Optional data: a failure here should never sink the whole stock."""
    try:
        v = fn()
        return default if v is None else v
    except Exception:  # noqa: BLE001 - third-party library errors vary by version
        return default


def _rate_limited(e: Exception) -> bool:
    s = f"{type(e).__name__} {e}".lower()
    return "ratelimit" in s or "too many requests" in s or "429" in s


class Provider:
    def __init__(self, sec_user_agent: str | None = None):
        self.sec_ua = sec_user_agent or os.environ.get("SEC_USER_AGENT", "")
        self._cache: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()
        self._sec_map: dict[str, int] | None = None

    # ------------------------------------------------------------ cache
    def _cached(self, k: str, ttl: int, fn: Callable[[], Any]) -> Any:
        with self._lock:
            hit = self._cache.get(k)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
        v = fn()
        with self._lock:
            self._cache[k] = (time.time(), v)
        return v

    # ------------------------------------------------------------ SEC EDGAR
    def _sec_get(self, url: str) -> Any:
        r = requests.get(url, headers={"User-Agent": self.sec_ua, "Accept-Encoding": "gzip, deflate"}, timeout=20)
        r.raise_for_status()
        return r.json()

    def sec_facts(self, ticker: str) -> dict | None:
        """Company facts for US filers; None when unavailable (foreign listing, no SEC_USER_AGENT, SEC down)."""
        if not self.sec_ua:
            return None
        if self._sec_map is None:
            raw = _quiet(lambda: self._cached("sec:tickers", 86400, lambda: self._sec_get(SEC_TICKERS_URL)), {})
            if not raw:
                return None  # SEC unreachable or refused: try again on the next request
            self._sec_map = {str(v.get("ticker", "")).upper(): int(v.get("cik_str")) for v in raw.values() if v.get("cik_str")}
        cik = self._sec_map.get(ticker.upper()) or self._sec_map.get(ticker.upper().replace(".", "-"))
        if not cik:
            return None
        return _quiet(lambda: self._cached(f"sec:{cik}", 86400, lambda: self._sec_get(SEC_FACTS_URL.format(cik=cik))))

    # ------------------------------------------------------------ Yahoo Finance
    def _history(self, t: Any, ticker: str) -> list[dict]:
        try:
            start = (date.today() - timedelta(days=1100)).isoformat()  # ~3 years; explicit dates avoid period-name limits
            hist = t.history(start=start, interval="1d", auto_adjust=False, actions=False)
        except Exception as e:  # noqa: BLE001
            if _rate_limited(e):
                raise DataError("rate_limited", "Yahoo Finance is rate-limiting requests. Wait a minute and try again.") from e
            raise DataError("upstream_error", f"Yahoo Finance price request failed for {ticker}: {e}") from e
        prices = N.prices_from_history(hist)
        if not prices:
            raise DataError("not_found", f"No price history found for {ticker}. Check the symbol (Yahoo format, e.g. BRK-B, SHEL.L).")
        return prices

    @staticmethod
    def _statement(t: Any, name: str, freq: str) -> Any:
        for meth in ([f"get_{name}"] + (["get_cashflow"] if name == "cash_flow" else [])):
            fn = getattr(t, meth, None)
            if fn is None:
                continue
            try:
                return fn(freq=freq, pretty=False)
            except TypeError:
                return _quiet(lambda: fn(freq=freq))
            except Exception:  # noqa: BLE001
                return None
        return None

    def stock(self, ticker: str) -> dict:
        ticker = ticker.strip().upper()
        return self._cached(f"stock:{ticker}", CACHE_TTL, lambda: self._load_stock(ticker))

    def _load_stock(self, ticker: str) -> dict:
        yf = _yf()
        t = yf.Ticker(ticker)
        prices = self._history(t, ticker)
        info = _quiet(lambda: t.info, {}) or {}
        fast = _quiet(lambda: t.fast_info)
        inc_a, bal_a, cf_a = (self._statement(t, n, "yearly") for n in ("income_stmt", "balance_sheet", "cash_flow"))
        inc_q, bal_q = self._statement(t, "income_stmt", "quarterly"), self._statement(t, "balance_sheet", "quarterly")
        events = N.split_events(_quiet(lambda: t.splits))
        divs = _quiet(lambda: t.dividends)

        latest = N.yahoo_latest_balance(bal_q, bal_a)
        cur_shares = (latest or {}).get("shares") or N.num(info.get("sharesOutstanding")) or N.num(_quiet(lambda: fast.shares))
        annual_y = N.adjust_by_share_count(N.yahoo_annual(inc_a, bal_a, cf_a), events, cur_shares, "fy")
        facts = self.sec_facts(ticker)
        annual_s = N.sec_annual(facts, events) if facts else []
        annual = N.merge_annual(annual_y, annual_s, limit=10)
        for fy, dps in N.dividends_by_year(divs, [r["fy"] for r in annual]).items():
            for r in annual:
                if r["fy"] == fy:
                    r["dps"] = dps
        quarterly = N.adjust_by_share_count(N.yahoo_quarterly(inc_q), events, cur_shares, "period")

        price = N.num(_quiet(lambda: fast.last_price)) or prices[-1]["c"]
        sources = ["Yahoo Finance"] + (["SEC EDGAR"] if annual_s else [])
        return {
            "ticker": ticker,
            "name": info.get("longName") or info.get("shortName") or ticker,
            "sector": info.get("sector") or "",
            "industry": info.get("industry") or "",
            "currency": info.get("financialCurrency") or "",
            "priceCurrency": info.get("currency") or _quiet(lambda: fast.currency, "") or "",
            "price": price,
            "shares": cur_shares,
            "marketCap": price * cur_shares if cur_shares else N.num(info.get("marketCap")),
            "dpsTTM": N.dividends_ttm(divs, date.today()),
            "latest": latest,
            "annual": annual,
            "quarterly": quarterly,
            "prices": prices,
            "insider": N.insider_from_frame(_quiet(lambda: t.insider_purchases)),
            "institutional": N.institutional_from_frame(_quiet(lambda: t.institutional_holders)),
            "source": " + ".join(sources),
            "asOf": prices[-1]["d"],
            "historyYears": len(annual),
        }

    def bench(self) -> list[dict]:
        def load():
            t = _yf().Ticker(BENCHMARK)
            return self._history(t, BENCHMARK)
        return self._cached("bench", CACHE_TTL, load)

    def fed(self) -> dict | None:
        def load():
            r = requests.get(FRED_URL, timeout=15, headers={"User-Agent": "InvestorLens/1.0"})
            r.raise_for_status()
            return N.fed_from_csv(r.text, date.today())
        return _quiet(lambda: self._cached("fed", 6 * 3600, load))
