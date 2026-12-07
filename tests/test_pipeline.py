"""End-to-end data pipeline and HTTP server, offline: yfinance, SEC and FRED are faked."""
import json
from datetime import date, timedelta
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import pytest

import server
from lens import data as D
from tests import fake_yf
from tests.test_normalize import sec_fixture


class FakeResp:
    def __init__(self, payload=None, text=""):
        self._p, self.text = payload, text

    def raise_for_status(self):
        pass

    def json(self):
        return self._p


def fake_get(url, headers=None, timeout=None):
    if url == D.SEC_TICKERS_URL:
        assert headers and "@" in headers["User-Agent"]
        return FakeResp({"0": {"cik_str": 1234, "ticker": "SPLT", "title": "Split Test Corp"}})
    if "companyfacts/CIK0000001234" in url:
        return FakeResp(sec_fixture())
    if url == D.FRED_URL:
        t = date.today()
        rows = [(t - timedelta(days=400), 4.75), (t - timedelta(days=200), 4.50), (t - timedelta(days=10), 4.00)]
        return FakeResp(text="observation_date,DFEDTARU\n" + "".join(f"{d.isoformat()},{v}\n" for d, v in rows))
    raise AssertionError("unexpected URL " + url)


@pytest.fixture
def provider(monkeypatch):
    fake_yf.install(monkeypatch)
    monkeypatch.setattr(D.requests, "get", fake_get)
    return D.Provider("Test Person test@example.com")


def test_stock_record_combines_sources(provider):
    d = provider.stock("splt")
    assert d["ticker"] == "SPLT" and d["name"] == "Split Test Corp" and d["sector"] == "Technology"
    assert d["source"] == "Yahoo Finance + SEC EDGAR" and d["historyYears"] == 10
    eps = [r["eps"] for r in d["annual"]]
    assert eps == pytest.approx([2.0, 1.8, 1.6, 1.4, 1.3, 1.2, 1.1, 1.0, 0.9, 0.8])
    assert d["annual"][0]["dps"] == pytest.approx(0.8)      # from Yahoo dividend history
    assert len(d["quarterly"]) == 5 and d["quarterly"][0]["period"] == "2025-09-30"
    assert d["latest"]["shares"] == 0.99e9 and d["latest"]["equity"] == 10.5e9
    assert d["insider"]["buys"] == 3 and d["institutional"]["change"] > 0
    assert d["marketCap"] == pytest.approx(d["price"] * 0.99e9)
    assert len(d["prices"]) == 759


def test_without_sec_agent_uses_yahoo_only(monkeypatch):
    fake_yf.install(monkeypatch)
    monkeypatch.setattr(D.requests, "get", fake_get)
    monkeypatch.delenv("SEC_USER_AGENT", raising=False)
    d = D.Provider("").stock("SPLT")
    assert d["source"] == "Yahoo Finance" and d["historyYears"] == 4
    assert [r["eps"] for r in d["annual"]] == pytest.approx([2.0, 1.8, 1.6, 1.4])


def test_unknown_ticker_is_not_found(provider):
    with pytest.raises(D.DataError) as e:
        provider.stock("NOPE")
    assert e.value.code == "not_found"


def test_fed(provider):
    assert provider.fed()["stance"] == "easing"


@pytest.fixture
def http(provider):
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.make_handler(provider))
    th = threading.Thread(target=httpd.serve_forever, daemon=True)
    th.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


def get(url):
    try:
        with urllib.request.urlopen(url) as r:
            return r.status, r.headers.get("Content-Type"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type"), e.read()


def test_api_and_static(http):
    s, ct, body = get(http + "/api/health")
    assert s == 200 and json.loads(body)["ok"] is True
    s, ct, body = get(http + "/api/stock?ticker=SPLT")
    assert s == 200 and ct.startswith("application/json")
    rec = json.loads(body)
    assert rec["ticker"] == "SPLT" and "NaN" not in body.decode()
    s, _, body = get(http + "/api/stock?ticker=NOPE")
    assert s == 404 and json.loads(body)["error"]["code"] == "not_found"
    s, _, body = get(http + "/api/stock?ticker=%3Cscript%3E")
    assert s == 400 and json.loads(body)["error"]["code"] == "bad_ticker"
    s, _, body = get(http + "/api/bench")
    assert s == 200 and len(json.loads(body)["prices"]) > 700
    s, ct, body = get(http + "/")
    assert s == 200 and ct.startswith("text/html") and b"Investor Lens" in body
    s, ct, _ = get(http + "/engine.js")
    assert s == 200 and "javascript" in ct
    s, _, _ = get(http + "/../server.py")
    assert s == 404
    s, _, _ = get(http + "/%2e%2e/server.py")
    assert s == 404
