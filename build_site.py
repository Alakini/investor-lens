#!/usr/bin/env python3
"""Build the static website for GitLab Pages.

    python build_site.py                      # reads watchlist.txt, writes ./public
    python build_site.py --out site --delay 0

Fetches every ticker in watchlist.txt (plus the S&P 500 benchmark and the Fed rate) from the free sources, saves
them to public/data/snapshot.json and copies the web app next to it. The page reads that file, so the site works
on static hosting with no server.

If a ticker fails, its last good data is kept from the currently published site (marked as not refreshed). If no
ticker can be fetched at all, the build exits with an error so GitLab keeps the previous site online.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

from lens import __version__
from lens.data import DataError, Provider
from server import clean

ROOT = Path(__file__).resolve().parent
TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-^=]{0,14}$")
MAX_TICKERS = 40
NO_RETRY = {"not_found", "bad_ticker", "setup"}


def read_watchlist(path: Path) -> tuple[list[str], list[str]]:
    """Tickers from the watchlist file (comments and blank lines ignored) and any entries that are not valid symbols."""
    tickers: list[str] = []
    bad: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0]
        for tok in re.split(r"[\s,;]+", line.strip().upper()):
            if not tok:
                continue
            if not TICKER_RE.match(tok):
                bad.append(tok)
            elif tok not in tickers:
                tickers.append(tok)
    return tickers[:MAX_TICKERS], bad


def fetch_with_retry(provider: Provider, ticker: str, waits=(10, 30)):
    """(record, None) or (None, DataError). Retries temporary failures such as Yahoo rate limits."""
    for attempt in range(len(waits) + 1):
        try:
            return provider.stock(ticker), None
        except DataError as e:
            if e.code in NO_RETRY or attempt == len(waits):
                return None, e
            print(f"  {ticker}: {e.code}, retrying in {waits[attempt]}s", flush=True)
            time.sleep(waits[attempt])
    return None, DataError("upstream_error", "unreachable")  # pragma: no cover


def previous_snapshot(site_url: str | None) -> dict | None:
    """The snapshot currently published on the site, used to keep last good data for tickers that fail today."""
    if not site_url:
        return None
    try:
        r = requests.get(site_url.rstrip("/") + "/data/snapshot.json", timeout=20)
        if r.status_code != 200:
            return None
        data = r.json()
        return data if isinstance(data, dict) and isinstance(data.get("stocks"), list) else None
    except Exception:  # noqa: BLE001 - no previous site yet, or it is private
        return None


def detect_host() -> str:
    """Where the site is being built, so the page can point to the right place for fixes and edits."""
    if os.environ.get("GITHUB_ACTIONS") == "true":
        return "github"
    if os.environ.get("GITLAB_CI"):
        return "gitlab"
    return ""


def build(watchlist: Path, out: Path, provider: Provider, delay: float = 2.0, previous_url: str | None = None, waits=(10, 30), host: str | None = None) -> int:
    tickers, bad = read_watchlist(watchlist)
    for b in bad:
        print(f"Skipping '{b}': not a valid ticker symbol", flush=True)
    if not tickers:
        print("watchlist.txt has no tickers. Add at least one, e.g. AAPL.", file=sys.stderr)
        return 1
    prev = previous_snapshot(previous_url)
    prev_by = {s.get("ticker"): s for s in (prev or {}).get("stocks", []) if isinstance(s, dict)}

    stocks: list[dict] = []
    errors: list[dict] = [{"ticker": b, "code": "bad_ticker", "message": f"'{b}' in watchlist.txt is not a valid ticker symbol."} for b in bad]
    for i, t in enumerate(tickers):
        if i and delay:
            time.sleep(delay)  # be polite to the free sources
        rec, err = fetch_with_retry(provider, t, waits)
        if rec:
            stocks.append(rec)
            print(f"  {t}: ok ({rec['source']}, {rec['historyYears']} yrs of statements, prices to {rec['asOf']})", flush=True)
            continue
        errors.append({"ticker": t, "code": err.code, "message": err.message})
        old = prev_by.get(t)
        if old:
            old = dict(old, stale=True)
            stocks.append(old)
            print(f"  {t}: FAILED ({err.code}): kept last good data from {old.get('asOf')}", flush=True)
        else:
            print(f"  {t}: FAILED ({err.code}): {err.message}", flush=True)

    fresh = [s for s in stocks if not s.get("stale")]
    if not fresh:
        print("No ticker could be fetched, so the site was not rebuilt (the previous version stays online).", file=sys.stderr)
        return 1
    try:
        bench = provider.bench()
    except DataError as e:
        print(f"  S&P 500 benchmark failed ({e.code}); market checks will use the previous data if available", flush=True)
        bench = (prev or {}).get("bench") or []
    fed = provider.fed() or (prev or {}).get("fed")

    sources = ["Yahoo Finance"] + (["SEC EDGAR"] if any("SEC" in s.get("source", "") for s in fresh) else []) + (["FRED"] if fed else [])
    snapshot = {
        "version": __version__,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "marketDate": max(s["asOf"] for s in fresh),
        "watchlist": tickers,
        "host": detect_host() if host is None else host,
        "source": " + ".join(sources),
        "stocks": stocks,
        "errors": errors,
        "bench": bench,
        "fed": fed,
    }
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "web", out)
    (out / "data").mkdir(parents=True, exist_ok=True)
    (out / "data" / "snapshot.json").write_text(json.dumps(clean(snapshot), allow_nan=False, separators=(",", ":")), encoding="utf-8")
    print(f"Built {out}/ with {len(fresh)} of {len(tickers)} tickers refreshed (prices to {snapshot['marketDate']}).", flush=True)
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Build the Investor Lens static site")
    ap.add_argument("--watchlist", default=str(ROOT / "watchlist.txt"))
    ap.add_argument("--out", default=str(ROOT / "public"))
    ap.add_argument("--delay", type=float, default=2.0, help="seconds to wait between tickers")
    ap.add_argument("--previous-url", default=os.environ.get("CI_PAGES_URL"), help="URL of the live site (GitLab sets CI_PAGES_URL)")
    args = ap.parse_args(argv)
    print(f"Investor Lens {__version__}: building site from {args.watchlist}", flush=True)
    if not os.environ.get("SEC_USER_AGENT"):
        print("Note: SEC_USER_AGENT is not set, so statements cover ~4 years (Yahoo only). See the setup guide.", flush=True)
    return build(Path(args.watchlist), Path(args.out), Provider(), args.delay, args.previous_url)


if __name__ == "__main__":
    sys.exit(main())
