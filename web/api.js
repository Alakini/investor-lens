/* Data for the page, from one of two places:
   - "server" mode: the local server (python server.py) fetches any ticker on demand.
   - "snapshot" mode: a static site (GitHub or GitLab Pages) reads data/snapshot.json, built on a schedule for the watchlist. */
(function (root) {
'use strict';
const STOP = ['server_down', 'setup', 'rate_limited'];
async function get(path) {
  let r;
  try { r = await fetch(path, { cache: 'no-store' }); }
  catch (e) { throw { code: 'server_down', message: 'Lost connection to the Investor Lens server.' }; }
  let j = null;
  try { j = await r.json(); } catch (e) { /* not JSON: no server behind this page */ }
  if (!j) throw { code: r.status === 404 ? 'server_down' : 'server_error', message: 'Unexpected response (' + r.status + ') from the server.' };
  if (!r.ok || j.error) throw j.error || { code: 'server_error', message: 'Server error ' + r.status };
  return j;
}
const Live = {
  server: 'Yahoo Finance', available: false, mode: '', sec: false, fed: null, snapshot: null,
  async init() {
    try { const j = await get('api/health'); if (j.ok) { this.available = true; this.mode = 'server'; this.sec = !!j.sec; return true; } }
    catch (e) { /* no server: try the published snapshot */ }
    try {
      const r = await fetch('data/snapshot.json', { cache: 'no-store' });
      if (r.ok) {
        const s = await r.json();
        if (s && Array.isArray(s.stocks) && s.stocks.length) { this.snapshot = s; this.available = true; this.mode = 'snapshot'; return true; }
      }
    } catch (e) { /* no snapshot either: demo only */ }
    this.available = false; return false;
  },
  watchlist() { return this.snapshot ? (this.snapshot.watchlist || this.snapshot.stocks.map(s => s.ticker)) : []; },
  host() { return (this.snapshot && this.snapshot.host) || ''; },
  place() { return { github: 'your GitHub repository', gitlab: 'your GitLab project' }[this.host()] || 'the project'; },
  async load(tickers, onProgress) {
    if (this.mode === 'snapshot') return this.fromSnapshot(tickers);
    const stocks = [], errors = []; let done = 0;
    const benchP = get('api/bench').then(j => j.prices || []).catch(() => []);
    const fedP = get('api/fed').then(j => j.fed || null).catch(() => null);
    for (const t of tickers) {
      onProgress && onProgress(done, tickers.length, t);
      try { stocks.push(await get('api/stock?ticker=' + encodeURIComponent(t))); }
      catch (e) {
        errors.push({ ticker: t, error: e });
        if (e && STOP.includes(e.code)) { for (const r of tickers.slice(done + 1)) errors.push({ ticker: r, error: e }); break; }
      }
      done++;
    }
    onProgress && onProgress(tickers.length, tickers.length, '');
    const bench = await benchP; this.fed = await fedP;
    const srcs = ['Yahoo Finance'];
    if (stocks.some(s => /SEC/.test(s.source || ''))) srcs.push('SEC EDGAR');
    if (this.fed) srcs.push('FRED');
    return { stocks, bench, errors, source: srcs.join(' + '), asOf: stocks.map(s => s.asOf).sort().pop() || '', fed: this.fed };
  },
  fromSnapshot(tickers) {
    const s = this.snapshot, by = {};
    for (const x of s.stocks) by[String(x.ticker).toUpperCase()] = x;
    const want = tickers && tickers.length ? tickers : this.watchlist();
    const failed = {};
    for (const e of s.errors || []) failed[String(e.ticker).toUpperCase()] = e;
    const stocks = [], errors = [];
    for (const t of want) {
      if (by[t]) stocks.push(by[t]);
      else if (failed[t]) errors.push({ ticker: t, error: { code: failed[t].code || 'upstream_error', message: 'couldn\'t be loaded in the latest refresh: ' + (failed[t].message || 'unknown error') } });
      else errors.push({ ticker: t, error: { code: 'not_in_watchlist', message: 'not on your watchlist yet. Add it to watchlist.txt in ' + this.place() + ' and it appears after the next refresh (a few minutes)' } });
    }
    this.fed = s.fed || null;
    return { stocks, bench: s.bench || [], errors, source: s.source || 'Yahoo Finance', asOf: s.marketDate || '', fed: this.fed, generatedAt: s.generatedAt || '', snapshot: true };
  }
};
root.LensLive = Live;
})(typeof self !== 'undefined' ? self : this);
