#!/usr/bin/env python3
"""Investor Lens local server.

    python server.py                 # serve on http://127.0.0.1:8000 and open the browser
    python server.py --port 8080     # another port
    python server.py --check AAPL    # fetch one ticker and print what the data sources returned

Serves the web app from ./web and a small JSON API backed by free data (Yahoo Finance, SEC EDGAR, FRED).
"""
from __future__ import annotations

import argparse
import json
import math
import mimetypes
import os
import re
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from lens import __version__
from lens.data import DataError, Provider

WEB = Path(__file__).resolve().parent / "web"
TICKER_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-^=]{0,14}$")


def clean(o):
    """JSON-safe: NaN/inf become null."""
    if isinstance(o, float):
        return None if math.isnan(o) or math.isinf(o) else o
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    return o


def make_handler(provider: Provider):
    class Handler(BaseHTTPRequestHandler):
        server_version = f"InvestorLens/{__version__}"

        def log_message(self, fmt, *args):  # quieter console: only API calls and errors
            if self.path.startswith("/api/") or (args and str(args[1]).startswith(("4", "5"))):
                sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

        def _send(self, code: int, body: bytes, ctype: str):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, code: int, obj):
            self._send(code, json.dumps(clean(obj), allow_nan=False).encode(), "application/json; charset=utf-8")

        def do_GET(self):  # noqa: N802 - stdlib name
            url = urlparse(self.path)
            q = parse_qs(url.query)
            try:
                if url.path == "/api/health":
                    return self._json(200, {"ok": True, "version": __version__, "sec": bool(provider.sec_ua)})
                if url.path == "/api/stock":
                    t = (q.get("ticker") or [""])[0].strip().upper()
                    if not TICKER_RE.match(t):
                        return self._json(400, {"error": {"code": "bad_ticker", "message": f"'{t}' is not a valid ticker symbol."}})
                    return self._json(200, provider.stock(t))
                if url.path == "/api/bench":
                    return self._json(200, {"prices": provider.bench()})
                if url.path == "/api/fed":
                    return self._json(200, {"fed": provider.fed()})
                if url.path.startswith("/api/"):
                    return self._json(404, {"error": {"code": "not_found", "message": "Unknown API path."}})
                return self._static(url.path)
            except DataError as e:
                status = {"not_found": 404, "rate_limited": 429, "setup": 500}.get(e.code, 502)
                return self._json(status, {"error": {"code": e.code, "message": e.message}})
            except Exception as e:  # noqa: BLE001 - report instead of dropping the connection
                return self._json(500, {"error": {"code": "server_error", "message": f"{type(e).__name__}: {e}"}})

        def _static(self, path: str):
            rel = "index.html" if path in ("", "/") else path.lstrip("/")
            target = (WEB / rel).resolve()
            if WEB not in target.parents and target != WEB or not target.is_file():
                return self._send(404, b"Not found", "text/plain; charset=utf-8")
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"
            return self._send(200, target.read_bytes(), ctype)

    return Handler


def check(provider: Provider, ticker: str) -> int:
    """Print a short report of what the free sources returned for one ticker."""
    try:
        d = provider.stock(ticker)
    except DataError as e:
        print(f"{ticker}: {e.code}: {e.message}")
        return 1
    a = d["annual"]
    print(f"{d['ticker']} · {d['name']} · {d['sector']} / {d['industry']}")
    print(f"  source: {d['source']} · price {d['price']} {d['priceCurrency']} · shares {d['shares']} · financials in {d['currency'] or '?'}")
    print(f"  price history: {len(d['prices'])} days ({d['prices'][0]['d']} to {d['prices'][-1]['d']})")
    print(f"  annual statements: {len(a)} years ({a[-1]['fy'] if a else '-'} to {a[0]['fy'] if a else '-'}) · quarterly: {len(d['quarterly'])}")
    for r in a[:10]:
        print(f"    {r['fy']}  revenue={r['revenue']}  netIncome={r['netIncome']}  eps={r['eps']}  dps={r['dps']}  shares={r['shares']}")
    print(f"  insider (6 mo): {d['insider']} · institutional: {d['institutional']}")
    print(f"  latest balance sheet: {d['latest']}")
    print(f"  Fed: {provider.fed()}")
    if not provider.sec_ua:
        print("  note: set SEC_USER_AGENT (see README) to add up to 10 years of SEC EDGAR history for US companies.")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Investor Lens local server")
    ap.add_argument("--host", default=os.environ.get("LENS_HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("LENS_PORT", "8000")))
    ap.add_argument("--no-browser", action="store_true", help="don't open a browser tab")
    ap.add_argument("--check", metavar="TICKER", help="fetch one ticker, print a data report and exit")
    ap.add_argument("--sec-user-agent", default=None, help='e.g. "Your Name you@example.com" (or set SEC_USER_AGENT)')
    args = ap.parse_args(argv)
    provider = Provider(args.sec_user_agent)
    if args.check:
        return check(provider, args.check.upper())
    httpd = ThreadingHTTPServer((args.host, args.port), make_handler(provider))
    url = f"http://{'localhost' if args.host in ('127.0.0.1', '0.0.0.0') else args.host}:{args.port}"
    print(f"Investor Lens {__version__} running at {url}  (Ctrl+C to stop)")
    if not provider.sec_ua:
        print("Tip: set SEC_USER_AGENT=\"Your Name you@example.com\" to add 10 years of SEC EDGAR history for US stocks.")
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
