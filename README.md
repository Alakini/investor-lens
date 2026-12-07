# Investor Lens

Run one stock or a whole list through the rules of 19 legendary investors at once: Graham, Buffett, Munger, Klarman, Schloss, Lynch, Fisher, O'Neil, Templeton, Livermore, Paul Tudor Jones, Soros, Druckenmiller, Dalio, Simons, Thorp, Greenblatt, Icahn and Bogle.

For every stock and every investor you get:

- a **Buy / Hold / Sell** rating and the reason in one sentence
- the **fundamental and technical indicators** that investor used, with the actual value, the rule and pass/fail
- **when to buy and when to sell**: concrete price levels where the framework has them (Graham Number, O'Neil's pivot and 7–8% stop, the 200-day line, PEG = 1, and so on) and the conditions that would change the verdict

A **Scorecard** tab puts all 19 verdicts side by side with a buy/hold/sell count per stock.

All data is **free**: no API keys, no paid services.

| Source | Used for |
|---|---|
| Yahoo Finance via [yfinance](https://github.com/ranaroussi/yfinance) | daily prices (3 years), recent annual and quarterly statements, latest balance sheet, dividends, splits, insider and institutional activity, sector |
| SEC EDGAR company facts (optional, US companies) | up to 10 years of annual history, which Graham, Buffett and Fisher need |
| FRED (St. Louis Fed) | the Fed funds target, to judge whether the Fed is easing or tightening |

## Host it free online

The site can refresh itself every weekday after the market closes and publish the stocks in `watchlist.txt`, on either platform:

- **GitHub Pages:** see **[GITHUB_SETUP.md](GITHUB_SETUP.md)**. Free for public repositories. Workflow: `.github/workflows/site.yml`.
- **GitLab Pages:** see **[GITLAB_SETUP.md](GITLAB_SETUP.md)**. Works with private projects. Pipeline: `.gitlab-ci.yml`.

Pages hosting serves static files only, so the site can't fetch new tickers on demand. A scheduled job runs `build_site.py`, which fetches the watchlist and publishes the data with the page. To run any ticker on demand, use the local server below.

## Run it on your own computer

Requires Python 3.9 or newer.

```bash
git clone <your-gitlab-url>/investor-lens.git
cd investor-lens
python3 -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python server.py
```

Your browser opens at http://localhost:8000. Type tickers (for example `AAPL, MSFT, KO`) and press **Analyze**.

### Add 10 years of history (recommended)

The SEC asks automated tools to identify themselves. Set a user agent with your name and email, and US stocks get up to 10 years of annual history from SEC EDGAR:

```bash
export SEC_USER_AGENT="Your Name you@example.com"     # Windows PowerShell: $env:SEC_USER_AGENT="Your Name you@example.com"
python server.py
```

Without it, the tool still works, but on the ~4 years of statements Yahoo provides. Graham's long-record tests then show "Only 4 yrs of data" and fail, as he would have.

### Options

```bash
python server.py --port 8080         # another port
python server.py --no-browser        # don't open a browser tab
python server.py --check AAPL        # fetch one ticker and print what each source returned (troubleshooting)
```

Ticker symbols use Yahoo's format: `BRK-B`, `SHEL.L` (London), `7203.T` (Tokyo).

### Docker

```bash
docker build -t investor-lens .
docker run --rm -p 8000:8000 -e SEC_USER_AGENT="Your Name you@example.com" investor-lens
```

## How it works

```
server.py            stdlib HTTP server: serves web/ and a JSON API (/api/stock, /api/bench, /api/fed)
build_site.py        builds the static site for GitLab Pages: web/ + data/snapshot.json for watchlist.txt
watchlist.txt        the tickers the hosted site covers
lens/data.py         fetches from Yahoo (yfinance), SEC EDGAR and FRED, with a 15-minute in-memory cache
lens/normalize.py    pure functions that clean and merge the data (split adjustment, 10-yr history, dividends)
web/engine.js        all indicators and the 19 investor frameworks (runs in the browser)
web/app.js           the interface: scorecard, one tab per investor, assumptions
web/api.js           loads data from the local server, or from data/snapshot.json on a hosted site
web/demo.js          three fictional companies for the "Show demo" button
tests/               pytest suite (offline, with a fake yfinance) and Node engine tests
```

**Data quality safeguards**

- **Stock splits.** Free sources mix split-adjusted and unadjusted per-share figures, which silently breaks EPS growth. SEC values are adjusted by filing date (filed before a split means pre-split). Yahoo values are adjusted when their share count shows they were not restated.
- **Missing quarters.** Trailing-twelve-month figures are summed only from four consecutive quarters. Year-over-year quarterly growth matches quarters by date, not by position.
- **Currency.** If financials and price are in different currencies (some ADRs and foreign listings), every card shows a warning because valuation ratios may be off.
- **Missing data.** A check without data is skipped, not failed. A framework with too few checks says "Not enough data" rather than guessing.

**Assumptions you can change** (under *Assumptions* in the page): risk-free rate, expected market return, discount rate for value models, long-run market P/E, and the Fed stance (auto from FRED, or set it yourself).

## How each investor is modeled

| Investor | Main tests |
|---|---|
| Graham | size, current ratio ≥ 2, debt ≤ net current assets, 10 yrs of profits and dividends, EPS growth, P/E ≤ 15 on 3-yr EPS, P/B ≤ 1.5 or P/E×P/B ≤ 22.5, Graham Number, net-nets |
| Buffett | 5-yr ROE ≥ 15% and consistent, D/E ≤ 0.5, gross margin, margin trend, EPS consistency, owner earnings, $1 test, owner-earnings DCF with 25% margin of safety |
| Munger | return on capital, ROE floor, gross margin, cash conversion, low debt, revenue runway, no dilution, fair price (FCF yield / EV-to-EBIT) |
| Klarman | 30% discount to earnings-power value, survivable balance sheet, positive cash flow, forced-selling signal |
| Schloss | below book, near 52-week lows, low debt, profitable history, out of favor, insider buying |
| Lynch | six-category classification, PEG ≤ 1, (growth + yield) / P/E, net cash, inventory vs sales, buybacks, insider buying |
| Fisher | sales growth and consistency, R&D, margins and direction, no dilution, ROE, plus a scuttlebutt checklist |
| O'Neil | CAN SLIM: quarterly EPS and sales growth, annual EPS growth, ROE, new highs, accumulation, relative strength, institutional sponsorship, market direction; base, pivot and breakout volume |
| Templeton | price vs earnings 5 years out, P/E, P/B, pessimism, not euphoric, balance sheet |
| Livermore | price > 50-day > 200-day, pivotal-point breakout, new-high territory, volume, sister stocks in your list, round numbers |
| Paul Tudor Jones | 200-day moving average and its slope, momentum, risk to the 200-day (for 5:1 trades), RSI |
| Soros | reflexivity stage: trend, stretch above the 200-day, earnings growth vs P/E expansion, Fed backdrop |
| Druckenmiller | Fed backdrop, S&P 500 regime, leadership vs the S&P, earnings acceleration, price confirmation |
| Dalio | leverage, margin stability, cash flow every year, dividend, beta, volatility, correlation with your other stocks; risk-parity weights |
| Simons | composite of 12-1 momentum, 5-day reversal, 20-day mean reversion, RSI and volume (an illustration, not Renaissance's models) |
| Thorp | expected return vs risk-free, Sharpe ratio, volatility, drawdown, Kelly bet size |
| Greenblatt | Magic Formula: earnings yield and return on capital, ranked within your list |
| Icahn | undervalued, lagging the S&P, cash firepower, under-earning, manageable leverage |
| Bogle | dividend yield + growth + P/E drift vs the market; never rates a single stock a Buy |

Soros, Druckenmiller, Dalio, Simons and Thorp mainly traded markets, currencies or hedged positions rather than single stocks. Their tabs apply simplified stock-level versions of their rules, and each tab says so.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest -q                      # data pipeline and server, offline (yfinance, SEC and FRED are faked)
node --test tests/engine.test.mjs        # indicators and all 19 frameworks (Node 18+)
python -m tests.run_fake_server 8765     # run the app offline on fake data at http://localhost:8765
```

The GitHub workflow (`.github/workflows/site.yml`) and the GitLab pipeline (`.gitlab-ci.yml`) both run the test suites on every push, then rebuild the site. Scheduled runs skip the tests and only refresh the data. To build the site locally: `python build_site.py`, then open `public/` with any static web server (e.g. `python -m http.server -d public`).

## Limits

- **Unofficial data.** Yahoo Finance data comes through yfinance, an unofficial library meant for personal use. Yahoo can change or rate-limit it; if requests start failing, `pip install -U yfinance` usually fixes it. Some corporate networks block Yahoo or the SEC.
- **Not live.** The local server caches data for 15 minutes. The hosted site shows data as of its last scheduled refresh, which the page displays at the top.
- **Rules, not judgment.** The ratings apply each investor's published rules mechanically. The investors also used judgment, interviews and context that no formula captures. This is an educational research tool, not financial advice.
