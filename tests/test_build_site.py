"""The GitLab Pages build, offline (yfinance, SEC and FRED are faked)."""
import json

import pytest

import build_site as B
from lens import data as D
from tests import fake_yf
from tests.test_pipeline import FakeResp, fake_get


@pytest.fixture
def provider(monkeypatch):
    fake_yf.install(monkeypatch)
    monkeypatch.setattr(D.requests, "get", fake_get)
    return D.Provider("Test Person test@example.com")


def write(tmp_path, text):
    p = tmp_path / "watchlist.txt"
    p.write_text(text)
    return p


def test_read_watchlist(tmp_path):
    tickers, bad = B.read_watchlist(write(tmp_path, "# comment\nsplt\n\nSPY, aapl # trailing note\nSPLT\n<bad>\n"))
    assert tickers == ["SPLT", "SPY", "AAPL"] and bad == ["<BAD>"]


def test_build_writes_site_and_snapshot(tmp_path, provider):
    out = tmp_path / "public"
    rc = B.build(write(tmp_path, "SPLT\nNOPE\n"), out, provider, delay=0, waits=())
    assert rc == 0
    assert (out / "index.html").is_file() and (out / "engine.js").is_file() and (out / "api.js").is_file()
    snap = json.loads((out / "data" / "snapshot.json").read_text())
    assert snap["watchlist"] == ["SPLT", "NOPE"]
    assert [s["ticker"] for s in snap["stocks"]] == ["SPLT"]
    assert snap["errors"] == [{"ticker": "NOPE", "code": "not_found", "message": snap["errors"][0]["message"]}]
    assert snap["marketDate"] == "2025-11-26" and snap["generatedAt"].endswith("+00:00")
    assert snap["source"] == "Yahoo Finance + SEC EDGAR + FRED"
    assert len(snap["bench"]) > 700 and snap["fed"]["stance"] == "easing"


def test_failed_ticker_keeps_last_good_data(tmp_path, provider, monkeypatch):
    prev = {"stocks": [{"ticker": "NOPE", "asOf": "2025-11-20", "prices": [], "annual": [], "quarterly": []}], "bench": [], "fed": None}

    def get(url, headers=None, timeout=None):
        if url == "https://example.gitlab.io/data/snapshot.json":
            r = FakeResp(prev)
            r.status_code = 200
            return r
        return fake_get(url, headers, timeout)
    monkeypatch.setattr(D.requests, "get", get)
    out = tmp_path / "public"
    assert B.build(write(tmp_path, "SPLT\nNOPE\n"), out, provider, delay=0, previous_url="https://example.gitlab.io/", waits=()) == 0
    snap = json.loads((out / "data" / "snapshot.json").read_text())
    nope = next(s for s in snap["stocks"] if s["ticker"] == "NOPE")
    assert nope["stale"] is True and nope["asOf"] == "2025-11-20"
    assert snap["marketDate"] == "2025-11-26"       # stale data never sets the market date


def test_nothing_fetched_fails_so_old_site_stays(tmp_path, provider):
    out = tmp_path / "public"
    assert B.build(write(tmp_path, "NOPE\n"), out, provider, delay=0, waits=()) == 1
    assert not out.exists()
    assert B.build(write(tmp_path, "# empty\n"), out, provider, delay=0, waits=()) == 1


def test_rate_limit_is_retried(tmp_path, provider, monkeypatch):
    calls = {"n": 0}
    real = provider.stock

    def flaky(t):
        calls["n"] += 1
        if calls["n"] == 1:
            raise D.DataError("rate_limited", "slow down")
        return real(t)
    monkeypatch.setattr(provider, "stock", flaky)
    assert B.build(write(tmp_path, "SPLT\n"), tmp_path / "public", provider, delay=0, waits=(0,)) == 0
    assert calls["n"] == 2


def test_snapshot_records_the_host(tmp_path, provider, monkeypatch):
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    monkeypatch.delenv("GITLAB_CI", raising=False)
    out = tmp_path / "public"
    assert B.build(write(tmp_path, "SPLT\n"), out, provider, delay=0, waits=()) == 0
    assert json.loads((out / "data" / "snapshot.json").read_text())["host"] == "github"
    monkeypatch.delenv("GITHUB_ACTIONS")
    monkeypatch.setenv("GITLAB_CI", "true")
    assert B.detect_host() == "gitlab"
