{
const L = window.Lens, INV = L.INVESTORS, byId = Object.fromEntries(INV.map(i => [i.id, i]));
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('lens:' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('lens:' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
};
const GROUPS = [['Value', ['graham', 'buffett', 'munger', 'klarman', 'schloss']], ['Growth', ['lynch', 'fisher', 'oneil']], ['Contrarian', ['templeton']], ['Traders', ['livermore', 'ptj']], ['Macro', ['soros', 'druck', 'dalio']], ['Quant', ['simons', 'thorp']], ['Special situations', ['greenblatt', 'icahn']], ['Passive', ['bogle']]];
const cls = r => r === 'N/A' ? 'NA' : r;
const state = { booting: true, raw: null, out: null, settings: Object.assign({}, L.DEFAULTS, { fed: 'auto' }, store.get('settings', {})), view: 'scorecard', busy: false, notice: null };

/* ---------- data from the local server (api.js) ---------- */
const Live = window.LensLive || { server: 'Yahoo Finance', available: false, async init() { return false; } };

const ERR = {
  server_down: () => 'Can\'t reach the Investor Lens server. Start it in a terminal with: python server.py',
  rate_limited: () => 'Yahoo Finance is rate-limiting requests. Wait a minute, then press Analyze again.',
  server_error: e => 'Server error: ' + (e.message || 'unknown')
};
const errText = e => { const f = ERR[e && e.code]; return f ? f(e) : (e && e.message) || 'Something went wrong loading data.'; };

/* ---------- inputs ---------- */
function parseTickers(s) {
  const out = []; for (const t of String(s).toUpperCase().split(/[\s,;]+/)) if (/^[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(t) && !out.includes(t)) out.push(t);
  return out.slice(0, 15);
}
function effSettings() {
  const st = Object.assign({}, state.settings), f = state.raw && state.raw.fed;
  if (st.fed === 'auto') { st.fed = f ? f.stance : 'neutral'; st.fedNote = f ? 'auto: ' + f.note : 'auto: no Fed data loaded, treated as neutral'; }
  return st;
}
function analyze() { if (state.raw) state.out = L.analyzeAll(state.raw.stocks, state.raw.bench, effSettings()); }

async function runLive(tickers) {
  if (!Live.available) await initP;
  if (!tickers.length && Live.mode === 'snapshot') tickers = Live.watchlist();
  if (!tickers.length) { state.notice = { err: true, text: 'Type at least one ticker, like AAPL or KO.' }; renderTop(); return; }
  store.set('tickers', tickers.join(', '));
  if (!Live.available) { state.notice = { err: true, text: 'Real data needs the Investor Lens server running on your computer. In a terminal, run: python server.py, then open http://localhost:8000. Meanwhile, "Show demo" runs the tool on three fictional companies.' }; renderTop(); return; }
  state.busy = { done: 0, total: tickers.length, cur: tickers[0] }; state.notice = null; renderTop();
  try {
    const res = await Live.load(tickers, (done, total, cur) => { state.busy = { done, total, cur }; renderTop(); });
    const failed = res.errors || [];
    if (!res.stocks.length) {
      const codes = [...new Set(failed.map(f => f.error && f.error.code))];
      const page = codes.length === 1 && ['server_down', 'setup', 'rate_limited', 'server_error'].includes(codes[0]);
      state.notice = { err: true, text: page ? errText(failed[0].error) : failed.map(f => f.ticker + ': ' + errText(f.error)).join(' · ') };
    } else {
      state.raw = res; analyze();
      state.notice = failed.length ? { err: true, text: 'Skipped ' + failed.map(f => f.ticker + ' (' + errText(f.error) + ')').join(', ') } : null;
    }
  } catch (e) { state.notice = { err: true, text: errText(e) }; }
  state.busy = false; render();
}
function runDemo() {
  const d = window.LensDemo.demo();
  state.raw = { stocks: d.stocks, bench: d.bench, source: 'Demo data: three fictional companies with simulated prices', asOf: d.stocks[0].asOf, demo: true };
  state.notice = null; analyze(); render();
}

/* ---------- freshness (snapshot sites) ---------- */
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function fmtTime(isoStr) { const d = new Date(isoStr); return isNaN(d) ? isoStr : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
/* Last US trading day whose close should be in the data: today after 5:30 PM New York time, else the previous weekday. */
function lastClosedTradingDay(now) {
  const ny = new Date((now || new Date()).toLocaleString('en-US', { timeZone: 'America/New_York' }));
  if (ny.getHours() * 60 + ny.getMinutes() < 17 * 60 + 30) ny.setDate(ny.getDate() - 1);
  while (ny.getDay() === 0 || ny.getDay() === 6) ny.setDate(ny.getDate() - 1);
  return ymd(ny);
}
function weekdaysAfter(a, b) { /* weekdays in (a, b] */
  const d = new Date(a + 'T12:00:00'), end = new Date(b + 'T12:00:00'); let n = 0;
  while (d < end) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n++; }
  return n;
}
function freshness() {
  const raw = state.raw; if (!raw || !raw.snapshot || !raw.asOf) return '';
  const behind = weekdaysAfter(raw.asOf.slice(0, 10), lastClosedTradingDay());
  if (behind < 2) return ''; /* one weekday of slack covers market holidays */
  const fix = { github: 'On GitHub, open the Actions tab to see why, or start a refresh with Run workflow.', gitlab: 'In GitLab, open Build > Pipelines to see why, or run it now from Build > Pipeline schedules.' }[Live.host()] || 'Check the scheduled build that refreshes the site.';
  return 'Heads up: these prices are from ' + raw.asOf + (raw.generatedAt ? ' (last refresh ' + fmtTime(raw.generatedAt) + ')' : '') + ', which is ' + behind + ' trading days old. The daily refresh may have failed. ' + fix;
}

/* ---------- rendering ---------- */
function renderTop() {
  const st = $('#status'), b = state.busy, raw = state.raw, mk = state.out && state.out.market;
  const parts = [];
  if (b) parts.push('<span class="pill"><span class="spin"></span>Loading ' + esc(b.cur || '') + ' · ' + b.done + ' of ' + b.total + '</span>');
  else if (raw) parts.push('<span class="pill">' + (raw.demo ? 'Demo data' : 'Real data · ' + esc(Live.server)) + '</span>');
  else if (state.booting) parts.push('<span class="pill"><span class="spin"></span>Loading</span>');
  else parts.push('<span class="pill">' + (Live.available ? 'Server ready · ' + esc(Live.server) : 'Server not running') + '</span>');
  if (raw && !b) parts.push('<span>' + esc(raw.stocks.length) + ' stock' + (raw.stocks.length === 1 ? '' : 's') + ' · prices as of <b>' + esc(raw.asOf || '—') + '</b>' + (raw.generatedAt ? ' · updated ' + esc(fmtTime(raw.generatedAt)) : '') + '</span>');
  if (mk && mk.ok && !b) parts.push('<span>S&amp;P 500: <b>' + esc(mk.status) + '</b></span>');
  st.innerHTML = parts.join('');
  $('#runBtn').disabled = !!b; $('#demoBtn').disabled = !!b;
  const n = state.notice, f = freshness();
  $('#notice').innerHTML = (f ? '<div class="note err">' + esc(f) + '</div>' : '') + (n ? '<div class="note' + (n.err ? ' err' : '') + '">' + esc(n.text) + '</div>' : '');
  $('#wlHint').textContent = Live.mode === 'snapshot' ? 'This site covers your watchlist: ' + Live.watchlist().join(', ') + '. To add or remove stocks, edit watchlist.txt in ' + Live.place() + '.' : '';
  $('#srcLine').textContent = raw ? 'Data: ' + raw.source + (raw.asOf ? ' · prices as of ' + raw.asOf : '') + '. Benchmark: S&P 500 (SPY). Indicators are calculated in your browser from daily prices and reported financials.' : '';
}
function renderTabs() {
  const tab = (id, label) => '<button role="tab" data-v="' + id + '" aria-selected="' + (state.view === id) + '">' + esc(label) + '</button>';
  let h = tab('scorecard', 'Scorecard');
  for (const [g, ids] of GROUPS) { h += '<span class="grp">' + esc(g) + '</span>'; for (const id of ids) h += tab(id, byId[id].short); }
  $('#rail').innerHTML = h;
  const sel = $('#rail [aria-selected=true]'); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const chip = (r, big) => '<span class="chip ' + cls(r) + (big ? ' big' : '') + '">' + esc(r) + '</span>';
function tallyBar(t) {
  const n = t.Buy + t.Hold + t.Sell || 1;
  return '<div class="bar" aria-hidden="true"><i class="b" style="width:' + (t.Buy / n * 100) + '%"></i><i class="h" style="width:' + (t.Hold / n * 100) + '%"></i><i class="s" style="width:' + (t.Sell / n * 100) + '%"></i></div>';
}
function verdict(t) {
  const n = t.Buy + t.Hold + t.Sell; if (!n) return 'No ratings';
  if (t.Buy / n >= 0.5) return 'Most investors would buy';
  if (t.Sell / n >= 0.5) return 'Most investors would pass';
  if (t.Buy > t.Sell) return 'Leans buy, but split';
  if (t.Sell > t.Buy) return 'Leans sell, but split';
  return 'Evenly split';
}
function emptyView() {
  if (state.booting) return '<div class="empty">Loading…</div>';
  return '<div class="empty"><h3 style="margin-bottom:8px">No stocks analyzed yet</h3><p style="margin:0">Type tickers above and press Analyze' + (Live.available ? '' : ' (needs the local server: python server.py)') + ', or press "Show demo".</p></div>';
}
function renderScorecard() {
  const o = state.out; if (!o) return emptyView();
  const R = o.results;
  let h = '<div class="row"><h2>Scorecard</h2><button class="copy" id="copyBtn" type="button">Copy as table</button></div><div class="heads">';
  for (const x of R) {
    const m = x.m, t = x.tally, ch = m.r21;
    h += '<div class="head"><div class="t">' + esc(m.ticker) + '</div><div class="nm" title="' + esc(m.name) + '">' + esc(m.name) + (m.sector ? ' · ' + esc(m.sector) : '') + '</div>'
      + '<div class="px">' + esc(L.F.usd(m.price)) + (L.isNum(ch) ? ' <span style="color:var(--mute)">' + esc((ch >= 0 ? '+' : '') + (ch * 100).toFixed(1)) + '% 1 mo</span>' : '') + '</div>'
      + tallyBar(t) + '<div class="tally"><span><b>' + t.Buy + '</b> buy</span><span><b>' + t.Hold + '</b> hold</span><span><b>' + t.Sell + '</b> sell</span>' + (t['N/A'] ? '<span><b>' + t['N/A'] + '</b> n/a</span>' : '') + '</div>'
      + '<div class="verdict">' + esc(verdict(t)) + '</div>' + (m.warnings.length ? '<div class="tally">' + esc(m.warnings.join(' · ')) + '</div>' : '') + '</div>';
  }
  h += '</div><div class="scroll"><table class="matrix"><thead><tr><th>Investor</th>' + R.map(x => '<th class="tk">' + esc(x.m.ticker) + '</th>').join('') + '</tr></thead><tbody>';
  for (const [g, ids] of GROUPS) {
    h += '<tr class="g"><td colspan="' + (R.length + 1) + '">' + esc(g) + '</td></tr>';
    for (const id of ids) {
      h += '<tr><td class="inv">' + esc(byId[id].name) + '</td>';
      for (const x of R) { const r = x.r[id]; h += '<td class="c"><button type="button" class="chip ' + cls(r.rating) + '" data-go="' + id + '" data-tk="' + esc(x.m.ticker) + '" title="' + esc(r.summary) + '">' + esc(r.rating) + '</button></td>'; }
      h += '</tr>';
    }
  }
  return h + '</tbody></table></div>';
}
function checkTable(rows, title) {
  if (!rows.length) return '';
  let h = '<section><h4>' + esc(title) + '</h4><table class="chk stack"><thead><tr><th>Indicator</th><th>Value</th><th>Rule</th><th>Pass</th></tr></thead><tbody>';
  for (const r of rows) {
    const mk = r.info ? '<span class="m n">i</span>' : r.pass === true ? '<span class="m p">✓</span>' : r.pass === false ? '<span class="m f">✗</span>' : '<span class="m n">–</span>';
    h += '<tr><td>' + esc(r.label) + '</td><td class="v">' + esc(r.value) + '</td><td class="r">' + esc(r.rule) + '</td><td class="m">' + mk + '</td></tr>';
  }
  return h + '</tbody></table></section>';
}
function investorExtra(id, o) {
  const R = o.results;
  if (id === 'dalio' && R.length >= 2) {
    const v = R.map(x => x.m.volAnn).filter(L.isNum);
    if (v.length === R.length) {
      const inv = R.map(x => 1 / x.m.volAnn), s = inv.reduce((a, b) => a + b, 0);
      return '<div class="extra"><b>Risk-parity weights for your list</b> (each stock sized so it adds equal risk): ' + R.map((x, i) => esc(x.m.ticker) + ' ' + (inv[i] / s * 100).toFixed(0) + '%').join(' · ') + '</div>';
    }
  }
  let out = '';
  if ((id === 'oneil' || id === 'druck' || id === 'ptj') && o.market && o.market.ok) {
    const mk = o.market;
    out += '<div class="extra"><b>Market check (S&amp;P 500):</b> ' + esc(mk.status) + '. Price ' + esc(L.F.usd(mk.price)) + ', 50-day ' + esc(L.F.usd(mk.sma50)) + ', 200-day ' + esc(L.F.usd(mk.sma200)) + ', ' + esc(mk.dist) + ' distribution days in the last 25 sessions.</div>';
  }
  if (id === 'soros' || id === 'druck') { const st = effSettings(); out += '<div class="extra">Fed / liquidity stance: <b>' + esc(st.fed) + '</b>' + (st.fedNote ? ' (' + esc(st.fedNote) + ')' : '') + '. Change it under Assumptions.</div>'; }
  return out;
}
function renderInvestor(id) {
  const inv = byId[id], o = state.out;
  let h = '<div class="ihead"><div class="style">' + esc(inv.style) + '</div><h2>' + esc(inv.name) + '</h2><p>' + esc(inv.blurb) + '</p></div>';
  if (!o) return h + emptyView();
  h += investorExtra(id, o);
  for (const x of o.results) {
    const r = x.r[id], m = x.m, rows = r.checks || [];
    const F = rows.filter(c => c.cat === 'F'), T = rows.filter(c => c.cat === 'T' || c.cat === 'M');
    const pct = r.evaluated ? r.passed / r.evaluated * 100 : 0;
    h += '<article class="card" id="card-' + esc(id) + '-' + esc(m.ticker) + '"><header><div class="t">' + esc(m.ticker) + '<span>' + esc(m.name) + ' · ' + esc(L.F.usd(m.price)) + (r.tag ? ' · ' + esc(r.tag) : '') + '</span></div>' + chip(r.rating, true) + '</header>'
      + (m.warnings.length ? '<p class="warn">' + esc(m.warnings.join(' · ')) + '</p>' : '')
      + '<p class="sum">' + esc(r.summary) + '</p>'
      + (r.evaluated ? '<div class="meter"><div class="bar"><i class="' + (r.rating === 'Sell' ? 's' : r.rating === 'Hold' ? 'h' : 'b') + '" style="width:' + pct + '%"></i></div>' + esc(r.passed) + ' of ' + esc(r.evaluated) + ' checks passed</div>' : '')
      + '<div class="cols">' + checkTable(F, 'Fundamental indicators') + checkTable(T, T.some(c => c.cat === 'M') ? 'Technical & macro indicators' : 'Technical indicators') + '</div>'
      + '<div class="when"><section class="bi"><h4>When to buy</h4><ul>' + (r.buyIf || []).map(s => '<li>' + esc(s) + '</li>').join('') + '</ul></section>'
      + '<section class="si"><h4>When to sell</h4><ul>' + (r.sellIf || []).map(s => '<li>' + esc(s) + '</li>').join('') + '</ul></section></div>'
      + (r.caveat ? '<p class="cav">' + esc(r.caveat) + '</p>' : '') + '</article>';
  }
  return h;
}
function render() {
  renderTop(); renderTabs();
  $('#view').innerHTML = state.view === 'scorecard' ? renderScorecard() : renderInvestor(state.view);
}
function go(view, tk) {
  state.view = byId[view] || view === 'scorecard' ? view : 'scorecard';
  if (location.hash.slice(1) !== state.view) history.replaceState(null, '', '#' + state.view);
  render();
  if (tk) { const el = document.getElementById('card-' + view + '-' + tk); if (el) el.scrollIntoView({ block: 'start' }); } else window.scrollTo({ top: 0 });
}
function copyTable() {
  const o = state.out; if (!o) return;
  const lines = [['Investor', ...o.results.map(x => x.m.ticker)].join('\t')];
  for (const inv of INV) lines.push([inv.name, ...o.results.map(x => x.r[inv.id].rating)].join('\t'));
  lines.push(['Buy / Hold / Sell', ...o.results.map(x => x.tally.Buy + ' / ' + x.tally.Hold + ' / ' + x.tally.Sell)].join('\t'));
  const btn = $('#copyBtn');
  navigator.clipboard.writeText(lines.join('\n')).then(() => { btn.textContent = 'Copied'; }, () => { btn.textContent = 'Copy blocked here'; });
  setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copy as table'; }, 2200);
}

/* ---------- settings ---------- */
const SET = [['rf', 100], ['mktRet', 100], ['disc', 100], ['mktPE', 1]];
function fillSettings() { for (const [k, f] of SET) $('#s_' + k).value = +(state.settings[k] * f).toFixed(2); $('#s_fed').value = state.settings.fed; }
function readSettings() {
  for (const [k, f] of SET) { const v = parseFloat($('#s_' + k).value); if (isFinite(v)) state.settings[k] = v / f; }
  state.settings.fed = $('#s_fed').value; store.set('settings', state.settings); analyze(); render();
}

/* ---------- events ---------- */
$('#runForm').addEventListener('submit', e => { e.preventDefault(); runLive(parseTickers($('#tickers').value)); });
$('#demoBtn').addEventListener('click', runDemo);
$('#rail').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) go(b.dataset.v); });
$('#view').addEventListener('click', e => {
  const b = e.target.closest('[data-go]'); if (b) { go(b.dataset.go, b.dataset.tk); return; }
  if (e.target.closest('#copyBtn')) copyTable();
});
$('#settings').addEventListener('change', readSettings);
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (v !== state.view) go(v); });
document.addEventListener('keydown', e => {
  if (!e.target.closest || !e.target.closest('#rail')) return;
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const order = ['scorecard', ...INV.map(i => i.id)], i = order.indexOf(state.view);
  const nx = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length]; go(nx);
  const b = document.querySelector('#rail [data-v="' + nx + '"]'); if (b) b.focus();
});

/* ---------- boot: open mid-use with the demo, light up live data when available ---------- */
$('#tickers').value = store.get('tickers', 'AAPL, MSFT, KO');
fillSettings();
const h0 = location.hash.slice(1); state.view = byId[h0] || h0 === 'scorecard' ? h0 : 'scorecard';
render();
const initP = Promise.resolve(Live.init()).catch(() => false);
initP.then(ok => {
  state.booting = false;
  if (ok && Live.mode === 'snapshot') { const wl = Live.watchlist(); $('#tickers').value = wl.join(', '); return runLive(wl); }
  runDemo();
  state.notice = ok ? { text: 'Showing demo data. Press Analyze to load real data for your tickers from Yahoo Finance.' } : { text: 'Showing demo data. To analyze real tickers, run the local server (python server.py) or publish the site with GitHub or GitLab Pages (see the README).' };
  renderTop();
}).catch(() => { state.booting = false; runDemo(); });
}
