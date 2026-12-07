/* Investor Lens engine: indicators + 19 investor frameworks. Pure functions, no DOM. */
(function (root) {
'use strict';

/* ---------- helpers ---------- */
const isNum = v => typeof v === 'number' && isFinite(v);
const n = v => (v === null || v === undefined || v === '' || typeof v === 'boolean') ? null : (isFinite(+v) ? +v : null);
const avg = a => { a = (a || []).filter(isNum); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
const sd = a => { a = (a || []).filter(isNum); if (a.length < 2) return null; const m = avg(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const div = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? a / b : null);
const cagr = (end, start, yrs) => (isNum(end) && isNum(start) && start > 0 && end > 0 && yrs > 0 ? (end / start) ** (1 / yrs) - 1 : null);
const yoy = (a, b) => (isNum(a) && isNum(b) && b > 0 ? a / b - 1 : null);
const test = (v, f) => (isNum(v) ? !!f(v) : null);
const maxOf = a => { a = a.filter(isNum); return a.length ? Math.max(...a) : null; };
const minOf = a => { a = a.filter(isNum); return a.length ? Math.min(...a) : null; };

const F = {
  pct: (x, d = 1) => isNum(x) ? (x * 100).toFixed(d) + '%' : '—',
  pp: (x, d = 1) => isNum(x) ? (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(d) + ' pts' : '—',
  x: (x, d = 1) => isNum(x) ? x.toFixed(d) + '×' : '—',
  num: (x, d = 2) => isNum(x) ? x.toFixed(d) : '—',
  usd: x => { if (!isNum(x)) return '—'; const a = Math.abs(x); return (x < 0 ? '−$' : '$') + (a >= 10000 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a.toFixed(2)); },
  big: x => { if (!isNum(x)) return '—'; const a = Math.abs(x), s = x < 0 ? '−$' : '$'; return s + (a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(1) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(0) + 'M' : a.toFixed(0)); },
  int: x => isNum(x) ? Math.round(x).toLocaleString('en-US') : '—',
  vol: x => !isNum(x) ? '—' : x >= 1e9 ? (x / 1e9).toFixed(1) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(0) + 'K' : Math.round(x).toString()
};

const DEFAULTS = { rf: 0.04, mktRet: 0.07, disc: 0.10, mktPE: 18, fed: 'neutral' };

/* ---------- price-series indicators ---------- */
function series(P) {
  return (P || []).map(p => ({ d: String(p.d), c: n(p.c), h: n(p.h), l: n(p.l), v: n(p.v) }))
    .filter(p => isNum(p.c) && p.c > 0).sort((a, b) => a.d.localeCompare(b.d));
}
function smaAt(c, k, end) { return end + 1 >= k && end < c.length ? avg(c.slice(end - k + 1, end + 1)) : null; }
function rsi(c, k = 14) {
  if (c.length <= k + 1) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= k; i++) { const ch = c[i] - c[i - 1]; if (ch > 0) g += ch; else l -= ch; }
  g /= k; l /= k;
  for (let i = k + 1; i < c.length; i++) { const ch = c[i] - c[i - 1]; g = (g * (k - 1) + Math.max(ch, 0)) / k; l = (l * (k - 1) + Math.max(-ch, 0)) / k; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
function atr(P, k = 14) {
  if (P.length <= k + 1) return null;
  const tr = []; for (let i = 1; i < P.length; i++) { const h = P[i].h ?? P[i].c, l = P[i].l ?? P[i].c, pc = P[i - 1].c; tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc))); }
  let a = avg(tr.slice(0, k)); for (let i = k; i < tr.length; i++) a = (a * (k - 1) + tr[i]) / k; return a;
}
function retMap(P) { const m = {}; for (let i = 1; i < P.length; i++) m[P[i].d] = P[i].c / P[i - 1].c - 1; return m; }
function pairStats(ma, mb, lastN = 252) {
  const ds = Object.keys(ma).filter(d => d in mb).sort().slice(-lastN);
  if (ds.length < 60) return { beta: null, corr: null };
  const x = ds.map(d => ma[d]), y = ds.map(d => mb[d]); const mx = avg(x), my = avg(y);
  let cov = 0, vx = 0, vy = 0; for (let i = 0; i < ds.length; i++) { cov += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2; }
  return { beta: vy ? cov / vy : null, corr: vx && vy ? cov / Math.sqrt(vx * vy) : null };
}

function computeMarket(benchPrices) {
  const P = series(benchPrices), c = P.map(p => p.c), L = c.length;
  if (L < 210) return { ok: false, status: 'Unknown', note: 'No S&P 500 data' };
  const ret = k => L > k ? c[L - 1] / c[L - 1 - k] - 1 : null;
  const mk = {
    ok: true, price: c[L - 1], sma50: smaAt(c, 50, L - 1), sma200: smaAt(c, 200, L - 1), sma50Prev: smaAt(c, 50, L - 11),
    r63: ret(63), r126: ret(126), r189: ret(189), r252: ret(252), rets: retMap(P), dist: 0
  };
  mk.above50 = mk.price > mk.sma50; mk.above200 = mk.price > mk.sma200; mk.sma50Rising = mk.sma50 > mk.sma50Prev;
  for (let i = Math.max(1, L - 25); i < L; i++) if (c[i] < c[i - 1] * 0.998 && isNum(P[i].v) && isNum(P[i - 1].v) && P[i].v > P[i - 1].v) mk.dist++;
  mk.rsWeighted = isNum(mk.r252) ? 0.4 * mk.r63 + 0.2 * mk.r126 + 0.2 * mk.r189 + 0.2 * mk.r252 : null;
  mk.status = !mk.above200 ? 'Downtrend' : (!mk.above50 || mk.dist >= 5) ? 'Under pressure' : 'Confirmed uptrend';
  return mk;
}

/* ---------- all metrics for one stock ---------- */
function compute(d, market) {
  const A = (d.annual || []).slice().sort((a, b) => String(b.fy).localeCompare(String(a.fy)));
  const Q = (d.quarterly || []).slice().sort((a, b) => String(b.period).localeCompare(String(a.period)));
  const P = series(d.prices), c = P.map(p => p.c), v = P.map(p => p.v), L = c.length;
  const a0 = A[0] || {}, a1 = A[1] || {};
  const m = { ticker: d.ticker, name: d.name || d.ticker, sector: d.sector || '', industry: d.industry || '', source: d.source || '', asOf: d.asOf || '', warnings: [] };
  m.price = n(d.price) ?? (L ? c[L - 1] : null);
  m.shares = n(d.shares) ?? n(a0.shares);
  m.mcap = n(d.marketCap) ?? (isNum(m.price) && isNum(m.shares) ? m.price * m.shares : null);
  m.years = A.length;
  const epsOf = x => n(x.eps) ?? div(n(x.netIncome), n(x.shares));
  m.epsSeries = A.map(epsOf);
  const dnum = q => { const t = Date.parse(String(q && q.period).slice(0, 10) + 'T00:00:00Z'); return isFinite(t) ? t / 864e5 : null; };
  const span = (a, b) => isNum(dnum(a)) && isNum(dnum(b)) ? dnum(a) - dnum(b) : null;
  /* four consecutive quarters only if they span ~9 months end to end (guards against a missing Q4) */
  const sum4 = (arr, key) => arr.length === 4 && arr.every(q => isNum(n(q[key]))) && (span(arr[0], arr[3]) === null || Math.abs(span(arr[0], arr[3]) - 274) <= 25) ? arr.reduce((s, q) => s + n(q[key]), 0) : null;
  const yearAgo = i => { const t = dnum(Q[i]); if (!isNum(t)) return Q[i + 4] || null; return Q.find(q => isNum(dnum(q)) && Math.abs(dnum(q) - (t - 365)) <= 20) || null; };
  const ya0 = yearAgo(0), ia = ya0 ? Q.indexOf(ya0) : -1;
  const q4 = Q.slice(0, 4), q48 = ia >= 0 ? Q.slice(ia, ia + 4) : [];
  m.epsTTM = sum4(q4, 'eps') ?? m.epsSeries[0] ?? null;
  m.epsTTMPrev = sum4(q48, 'eps') ?? m.epsSeries[1] ?? null;
  m.revTTM = sum4(q4, 'revenue') ?? n(a0.revenue);
  m.niTTM = sum4(q4, 'netIncome') ?? n(a0.netIncome);
  m.ebit = sum4(q4, 'operatingIncome') ?? n(a0.operatingIncome);
  m.ebitSeries = A.map(x => n(x.operatingIncome));
  m.pe = m.epsTTM > 0 ? m.price / m.epsTTM : null;
  m.eps3avg = m.epsSeries.slice(0, 3).filter(isNum).length === 3 ? avg(m.epsSeries.slice(0, 3)) : null;
  m.pe3 = m.eps3avg > 0 ? m.price / m.eps3avg : null;
  const lt = d.latest || {}, now = k => n(lt[k]) ?? n(a0[k]);
  m.bsDate = lt.asOf || a0.fy || '';
  m.equity = now('equity'); m.negEquity = isNum(m.equity) && m.equity <= 0;
  m.bvps = m.equity > 0 ? div(m.equity, m.shares) : null;
  m.pb = m.bvps > 0 ? m.price / m.bvps : null;
  m.debt = now('totalDebt'); m.cash = now('cash');
  m.ev = isNum(m.mcap) ? m.mcap + (m.debt || 0) - (m.cash || 0) : null;
  m.ey = m.ev > 0 && isNum(m.ebit) ? m.ebit / m.ev : null;
  m.evEbit = m.ev > 0 && m.ebit > 0 ? m.ev / m.ebit : null;
  const ca = now('currentAssets'), cl = now('currentLiabilities'), tl = now('totalLiabilities'), ppe = now('netPPE');
  m.currentRatio = div(ca, cl);
  m.nca = isNum(ca) && isNum(cl) ? ca - cl : null;
  m.ncav = isNum(ca) && isNum(tl) ? ca - tl : null;
  m.ncavps = div(m.ncav, m.shares);
  const nwc = isNum(ca) && isNum(cl) ? Math.max(0, ca - (m.cash || 0) - cl) : null;
  m.roc = isNum(nwc) && isNum(ppe) && nwc + ppe > 0 && isNum(m.ebit) ? m.ebit / (nwc + ppe) : null;
  m.roeSeries = A.map(x => n(x.equity) > 0 ? div(n(x.netIncome), n(x.equity)) : null);
  m.roe = m.equity > 0 && isNum(m.niTTM) ? m.niTTM / m.equity : m.roeSeries[0];
  const r5 = m.roeSeries.slice(0, 5).filter(isNum);
  m.roeAvg5 = r5.length >= 3 ? avg(r5) : null; m.roeMin5 = r5.length >= 3 ? Math.min(...r5) : null; m.roeYears = r5.length;
  m.grossMargin = div(n(a0.grossProfit), n(a0.revenue));
  m.opMarginSeries = A.map(x => div(n(x.operatingIncome), n(x.revenue)));
  m.opMargin = m.opMarginSeries[0] ?? null;
  m.opMargin3 = m.opMarginSeries[Math.min(3, A.length - 1)] ?? null;
  m.opMarginSd = sd(m.opMarginSeries.slice(0, 5));
  m.opMarginMax = maxOf(m.opMarginSeries.slice(0, 5));
  m.netMargin = div(m.niTTM, m.revTTM);
  m.de = isNum(m.debt) && m.equity > 0 ? m.debt / m.equity : null;
  const fcfOf = x => isNum(n(x.ocf)) && isNum(n(x.capex)) ? n(x.ocf) - Math.abs(n(x.capex)) : null;
  m.fcfSeries = A.map(fcfOf); m.fcf = m.fcfSeries[0] ?? null;
  m.fcfps = div(m.fcf, m.shares); m.fcfYield = div(m.fcf, m.mcap);
  m.oeSeries = A.map(x => isNum(n(x.netIncome)) && isNum(n(x.da)) && isNum(n(x.capex)) ? n(x.netIncome) + n(x.da) - Math.abs(n(x.capex)) : null);
  const conv = A.slice(0, 3).map(x => n(x.netIncome) > 0 && isNum(fcfOf(x)) ? fcfOf(x) / n(x.netIncome) : null).filter(isNum);
  m.fcfConv = conv.length >= 2 ? avg(conv) : null;
  m.fcfPosYears = m.fcfSeries.filter(isNum).length ? m.fcfSeries.filter(x => isNum(x) && x > 0).length : null;
  m.fcfYearsData = m.fcfSeries.filter(isNum).length;
  m.dps = n(a0.dps) ?? (isNum(n(a0.dividendsPaid)) && m.shares ? Math.abs(n(a0.dividendsPaid)) / m.shares : null);
  m.dpsNow = n(d.dpsTTM) ?? m.dps;
  m.divYield = isNum(m.dpsNow) && m.price ? m.dpsNow / m.price : null;
  const paid = x => n(x.dps) > 0 || Math.abs(n(x.dividendsPaid) || 0) > 0;
  m.divYears = 0; for (const x of A) { if (paid(x)) m.divYears++; else break; }
  m.posYears = 0; for (const e of m.epsSeries) { if (e > 0) m.posYears++; else break; }
  const upRatio = s => { let up = 0, t = 0; for (let i = 0; i < s.length - 1; i++) if (isNum(s[i]) && isNum(s[i + 1])) { t++; if (s[i] > s[i + 1]) up++; } return t >= 3 ? up / t : null; };
  m.epsUpRatio = upRatio(m.epsSeries);
  const rev = A.map(x => n(x.revenue));
  m.revUpRatio = upRatio(rev);
  const k = Math.min(5, A.length - 1);
  m.epsCagr3 = cagr(m.epsSeries[0], m.epsSeries[3], 3);
  m.epsCagrLong = k >= 3 ? cagr(m.epsSeries[0], m.epsSeries[k], k) : null; m.cagrSpan = k;
  m.revCagr3 = cagr(rev[0], rev[3], 3);
  m.revCagrLong = k >= 3 ? cagr(rev[0], rev[k], k) : null;
  if (A.length >= 6) {
    const f3 = avg(m.epsSeries.slice(0, 3)), l3 = avg(m.epsSeries.slice(-3));
    m.grahamSpan = A.length - 3; m.grahamGrowth = cagr(f3, l3, m.grahamSpan);
  } else { m.grahamGrowth = null; m.grahamSpan = 0; }
  m.gSource = isNum(m.epsCagrLong) ? 'EPS' : isNum(m.epsCagr3) ? 'EPS (3 yr)' : isNum(m.revCagrLong) ? 'revenue' : 'default 3%';
  m.g = clamp(m.epsCagrLong ?? m.epsCagr3 ?? m.revCagrLong ?? 0.03, -0.05, 0.25);
  const bv = A.map(x => n(x.equity) > 0 ? div(n(x.equity), n(x.shares)) : null);
  m.bvpsCagr = k >= 3 ? cagr(bv[0], bv[k], k) : null;
  const sh = A.map(x => n(x.shares));
  m.sharesChg = isNum(sh[0]) && isNum(sh[Math.min(3, A.length - 1)]) && A.length > 1 ? (sh[0] / sh[Math.min(3, A.length - 1)]) ** (1 / Math.min(3, A.length - 1)) - 1 : null;
  m.invGrowth = yoy(n(a0.inventory), n(a1.inventory)); m.salesGrowth = yoy(n(a0.revenue), n(a1.revenue));
  m.netCash = isNum(m.cash) || isNum(m.debt) ? (m.cash || 0) - (m.debt || 0) : null;
  m.netCashPS = div(m.netCash, m.shares);
  m.rdSales = div(n(a0.rnd), n(a0.revenue));
  const ya1 = Q.length > 1 ? yearAgo(1) : null;
  m.qEpsYoY = ya0 ? yoy(n(Q[0].eps), n(ya0.eps)) : null;
  m.qEpsYoYPrev = ya1 ? yoy(n(Q[1].eps), n(ya1.eps)) : null;
  m.qRevYoY = ya0 ? yoy(n(Q[0].revenue), n(ya0.revenue)) : null;
  m.qTurn = !!ya0 && n(Q[0].eps) > 0 && isNum(n(ya0.eps)) && n(ya0.eps) <= 0;
  m.qLatest = Q[0] ? String(Q[0].period).slice(0, 10) : '';
  const e6 = m.epsSeries.slice(0, 6).filter(isNum);
  m.epsAtRecord = e6.length >= 3 && m.epsSeries[0] >= Math.max(...e6);
  m.epsCV = e6.length >= 4 && avg(e6) ? sd(e6) / Math.abs(avg(e6)) : null;
  m.hadLossRecent = m.epsSeries[0] > 0 && m.epsSeries.slice(1, 4).some(e => isNum(e) && e < 0);
  m.insider = d.insider || null; m.institutional = d.institutional || null;

  /* technicals */
  m.bars = L;
  const ret = k => L > k ? c[L - 1] / c[L - 1 - k] - 1 : null;
  m.sma20 = smaAt(c, 20, L - 1); m.sma50 = smaAt(c, 50, L - 1); m.sma200 = smaAt(c, 200, L - 1);
  m.sma200Prev = smaAt(c, 200, L - 21); m.sma50Prev = smaAt(c, 50, L - 11);
  m.sma200Rising = isNum(m.sma200) && isNum(m.sma200Prev) ? m.sma200 > m.sma200Prev : null;
  if (L >= 20) {
    const w = Math.min(252, L);
    m.hi52 = maxOf(P.slice(L - w).map(p => p.h ?? p.c)); m.lo52 = minOf(P.slice(L - w).map(p => p.l ?? p.c));
    m.offHigh = m.price / m.hi52 - 1; m.aboveLow = m.price / m.lo52 - 1;
    m.r5 = ret(5); m.r21 = ret(21); m.r63 = ret(63); m.r126 = ret(126); m.r189 = ret(189); m.r252 = ret(252);
    m.r12_1 = L > 253 ? c[L - 22] / c[L - 253] - 1 : null;
    m.rLong = L > 400 ? c[L - 1] / c[Math.max(0, L - 505)] - 1 : null;
    m.rsWeighted = isNum(m.r252) ? 0.4 * m.r63 + 0.2 * m.r126 + 0.2 * m.r189 + 0.2 * m.r252 : null;
    const v50 = v.slice(Math.max(0, L - 51), L - 1).filter(isNum);
    m.avgVol50 = v50.length >= 20 ? avg(v50) : null; m.lastVol = v[L - 1];
    m.volRatio = div(m.lastVol, m.avgVol50);
    let up = 0, dn = 0; for (let i = Math.max(1, L - 50); i < L; i++) { if (!isNum(v[i])) continue; if (c[i] > c[i - 1]) up += v[i]; else if (c[i] < c[i - 1]) dn += v[i]; }
    m.udVol = dn > 0 ? up / dn : null;
    m.rsi = rsi(c); m.atr = atr(P);
    const s20 = sd(c.slice(L - 20)); m.z20 = s20 ? (m.price - m.sma20) / s20 : null;
    const rets = []; for (let i = 1; i < L; i++) rets.push(c[i] / c[i - 1] - 1);
    m.volAnn = rets.length >= 60 ? sd(rets.slice(-252)) * Math.sqrt(252) : null;
    let peak = -Infinity, dd = 0; for (const x of c.slice(-252)) { peak = Math.max(peak, x); dd = Math.min(dd, x / peak - 1); } m.maxDD = dd;
    const win = c.slice(Math.max(0, L - 66), L - 2);
    if (win.length >= 20) {
      const mx = Math.max(...win), idx = Math.max(0, L - 66) + win.lastIndexOf(mx);
      m.pivot = mx; m.baseDepth = 1 - Math.min(...c.slice(idx)) / mx; m.distPivot = m.price / mx - 1;
      m.baseOk = m.baseDepth >= 0.08 && m.baseDepth <= 0.35;
    }
    m.hi20 = maxOf(c.slice(Math.max(0, L - 21), L - 1)); m.lo20 = minOf(c.slice(-20));
    m.newHigh20 = isNum(m.hi20) ? m.price > m.hi20 : null;
    const step = m.price < 20 ? 5 : m.price < 100 ? 10 : m.price < 500 ? 50 : 100;
    const minRecent = minOf(c.slice(Math.max(0, L - 10), L - 1));
    m.roundLevel = Math.floor(m.price / step) * step;
    m.roundCross = isNum(minRecent) && m.roundLevel > 0 && minRecent < m.roundLevel && m.price >= m.roundLevel;
    m.priceAgo1y = L > 252 ? c[L - 253] : null;
    m.pe1yAgo = m.priceAgo1y && m.epsTTMPrev > 0 ? m.priceAgo1y / m.epsTTMPrev : null;
    m.multExp = div(m.pe, m.pe1yAgo);
    m._rets = retMap(P.slice(-260));
  }
  /* $1 test over ~2 years */
  if (L > 400 && A.length >= 3) {
    const kk = Math.min(504, L - 1), pAgo = c[L - 1 - kk], shAgo = n(A[2].shares) ?? n(A[1].shares);
    const retained = [A[0], A[1]].reduce((s, x) => s + ((n(x.netIncome) || 0) - Math.abs(n(x.dividendsPaid) || 0)), 0);
    if (isNum(shAgo) && isNum(m.mcap)) m.dollarTest = { retained, gain: m.mcap - pAgo * shAgo };
  }
  m.market = market || { ok: false, status: 'Unknown' };
  if (market && market.ok && m._rets) {
    const ps = pairStats(m._rets, market.rets); m.beta = ps.beta; m.corrMkt = ps.corr;
    m.rsDiff = isNum(m.rsWeighted) && isNum(market.rsWeighted) ? m.rsWeighted - market.rsWeighted : null;
    m.rel1y = isNum(m.r252) && isNum(market.r252) ? m.r252 - market.r252 : null;
  }
  const fc = String(d.currency || ''), pc = String(d.priceCurrency || 'USD');
  if (fc && fc !== pc) m.warnings.push('Financials are in ' + fc + ' but the price is in ' + pc + ', so valuation ratios may be off');
  if (d.stale) m.warnings.push('Not refreshed in the latest update, so this shows data as of ' + (d.asOf || 'an earlier date'));
  if (!A.length) m.warnings.push('No financial statements returned');
  if (L < 210) m.warnings.push('Less than 200 days of price history');
  return m;
}

/* ---------- framework scaffolding ---------- */
function sheet() {
  const rows = [];
  return {
    rows,
    chk(cat, label, value, rule, pass) { rows.push({ cat, label, value, rule, pass: pass === null || pass === undefined ? null : !!pass }); return pass; },
    info(cat, label, value, rule = '') { rows.push({ cat, label, value, rule, pass: null, info: true }); },
    passed() { return rows.filter(r => !r.info && r.pass === true).length; },
    evaluated() { return rows.filter(r => !r.info && r.pass !== null).length; },
    total() { return rows.filter(r => !r.info).length; },
    score() { const e = this.evaluated(); return e ? this.passed() / e : null; },
    pc() { return this.passed() + ' of ' + this.evaluated(); }
  };
}
function done(s, rating, summary, buyIf, sellIf, extra = {}) {
  const ev = s.evaluated(), tot = s.total();
  if (!extra.skipDataCheck && rating !== 'N/A' && ev < Math.max(2, Math.ceil(tot * 0.5))) {
    rating = 'N/A'; summary = 'Not enough data for this framework: only ' + ev + ' of ' + tot + ' checks had data.';
    buyIf = ['Not enough data to set buy conditions.']; sellIf = ['Not enough data to set sell conditions.'];
  }
  const out = { rating, score: s.score(), passed: s.passed(), evaluated: ev, summary, checks: s.rows, buyIf: (buyIf || []).filter(Boolean), sellIf: (sellIf || []).filter(Boolean) };
  if (extra.caveat) out.caveat = extra.caveat;
  if (extra.tag) out.tag = extra.tag;
  return out;
}
const S = F;
const deLabel = m => m.negEquity ? 'Negative equity' : isNum(m.de) ? F.x(m.de, 2) : (isNum(m.debt) && m.debt === 0 ? 'No debt' : '—');
const deTest = (m, max) => m.negEquity ? false : isNum(m.de) ? m.de <= max : (isNum(m.debt) && m.debt === 0 ? true : null);
const lc = t => { t = t.replace(/\s*\(.*?\)/g, '').replace(/^[A-Z]·\s|^[A-Z] · /, ''); return /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; };
const fails = s => s.rows.filter(r => !r.info && r.pass === false).map(r => lc(r.label));
const weak = (s, k, alt) => { const f = fails(s).slice(0, k); return f.length ? f.join(', ') : alt; };
const pxFromEV = (m, ev) => isNum(ev) && m.shares ? (ev - (m.debt || 0) + (m.cash || 0)) / m.shares : null;
const below = (px, lvl, what) => isNum(lvl) && lvl > 0 ? (px <= lvl ? 'Already at or below ' + F.usd(lvl) + ' (' + what + '), so the price test passes now.' : 'Price falls to ' + F.usd(lvl) + ' or lower (' + what + ').') : null;
const above = (px, lvl, what) => isNum(lvl) && lvl > 0 ? (px >= lvl ? 'Already above ' + F.usd(lvl) + ' (' + what + '): this sell condition is met now.' : 'Price rises above ' + F.usd(lvl) + ' (' + what + ').') : null;
function solvePrice(f, target, p0) {
  if (!isNum(p0)) return null; let lo = p0 * 0.05, hi = p0 * 6;
  const flo = f(lo), fhi = f(hi); if (!isNum(flo) || !isNum(fhi) || flo < target || fhi > target) return null;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (f(mid) > target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
function expRet(m, price, st) {
  const y = isNum(m.dpsNow) ? m.dpsNow / price : 0, g = clamp(m.g, 0, 0.12);
  const pe = m.epsTTM > 0 ? price / m.epsTTM : null;
  const spec = pe ? clamp((st.mktPE / pe) ** (1 / 10) - 1, -0.04, 0.04) : null;
  return { y, g, spec, total: spec === null ? null : y + g + spec };
}
const trendLabel = m => isNum(m.sma200) ? (m.price > m.sma200 ? 'Above' : 'Below') + ' 200-day (' + F.usd(m.sma200) + ')' : '—';
const fedLabel = st => st.fed[0].toUpperCase() + st.fed.slice(1) + (st.fedNote ? ' (' + st.fedNote + ')' : '');
const mktLabel = mk => mk && mk.ok ? mk.status + ' · S&P ' + (mk.above200 ? 'above' : 'below') + ' 200-day, ' + mk.dist + ' distribution days' : 'No S&P 500 data';

/* ---------- the 19 frameworks ---------- */
const FW = {};

FW.graham = (m) => {
  const s = sheet();
  s.chk('F', 'Company size (sales)', F.big(m.revTTM), '≥ $500M', test(m.revTTM, x => x >= 5e8));
  s.chk('F', 'Current ratio', F.num(m.currentRatio), '≥ 2.0', test(m.currentRatio, x => x >= 2));
  s.chk('F', 'Debt vs net current assets', isNum(m.debt) && isNum(m.nca) ? F.big(m.debt) + ' vs ' + F.big(m.nca) : '—', 'Debt ≤ net current assets', isNum(m.debt) && isNum(m.nca) ? m.debt <= m.nca : null);
  /* Graham insisted on a long record: fewer than 5 years of history fails these tests rather than skipping them */
  const shortRec = m.years > 0 && m.years < 5;
  s.chk('F', 'Earnings stability', m.years ? m.posYears + ' of ' + m.years + ' yrs positive' : '—', 'Positive every year (Graham: 10)', shortRec ? false : m.years >= 5 ? m.posYears === m.years : null);
  s.chk('F', 'Dividend record', m.years ? m.divYears + ' of ' + m.years + ' yrs paid' : '—', 'Paid every year (Graham: 20)', shortRec ? false : m.years >= 5 ? m.divYears === m.years : null);
  s.chk('F', 'Earnings growth (3-yr avg EPS)', isNum(m.grahamGrowth) ? F.pct(m.grahamGrowth) + '/yr over ' + m.grahamSpan + ' yrs' : shortRec ? 'Only ' + m.years + ' yrs of data' : '—', '≥ 2.9%/yr (⅓ in 10 yrs)', shortRec ? false : test(m.grahamGrowth, x => x >= 0.029));
  s.chk('F', 'P/E on 3-yr average EPS', isNum(m.eps3avg) && m.eps3avg <= 0 ? 'Losses' : F.x(m.pe3), '≤ 15×', isNum(m.eps3avg) && m.eps3avg <= 0 ? false : test(m.pe3, x => x <= 15));
  const prod = isNum(m.pe3) && isNum(m.pb) ? m.pe3 * m.pb : null;
  s.chk('F', 'Price-to-book', m.negEquity ? 'Negative equity' : F.x(m.pb, 2) + (isNum(prod) ? ' (P/E×P/B ' + prod.toFixed(1) + ')' : ''), '≤ 1.5× or P/E×P/B ≤ 22.5', m.negEquity ? false : isNum(m.pb) ? (m.pb <= 1.5 || (isNum(prod) && prod <= 22.5)) : null);
  const gn = m.epsTTM > 0 && m.bvps > 0 ? Math.sqrt(22.5 * m.epsTTM * m.bvps) : null;
  s.info('F', 'Graham Number', F.usd(gn), '√(22.5 × EPS × book/share)');
  s.info('F', 'Net current assets / share', F.usd(m.ncavps), 'Net-net if price < ⅔ of this');
  const caps = [gn, m.eps3avg > 0 ? 15 * m.eps3avg : null].filter(isNum), buyAt = caps.length ? Math.min(...caps) : null;
  const sc = s.score() ?? 0, netnet = m.ncavps > 0 && m.price <= m.ncavps * 2 / 3;
  let r, sum;
  if (netnet) { r = 'Buy'; sum = 'A Graham "net-net": the price is below two-thirds of net current assets, his deepest kind of bargain.'; }
  else if (sc >= 0.75 && isNum(buyAt) && m.price <= buyAt) { r = 'Buy'; sum = 'Passes ' + s.pc() + ' defensive tests and trades at or below Graham\'s maximum price of ' + F.usd(buyAt) + '.'; }
  else if (sc >= 0.5 && isNum(buyAt) && m.price <= buyAt * 1.3) { r = 'Hold'; sum = m.price <= buyAt ? 'Cheap enough (' + F.usd(m.price) + ' vs his limit of ' + F.usd(buyAt) + '), but passes only ' + s.pc() + ' safety tests. Graham needed both.' : 'Passes ' + s.pc() + ' tests and is within 30% of Graham\'s maximum price (' + F.usd(buyAt) + '). Not cheap enough to buy, not expensive enough to sell.'; }
  else { r = 'Sell'; sum = sc < 0.5 ? 'Fails too many of Graham\'s safety tests (passes ' + s.pc() + ').' : 'Trades at ' + F.usd(m.price) + ', well above Graham\'s maximum price of ' + F.usd(buyAt) + '.'; if (!isNum(buyAt)) sum = 'No positive earnings or book value to anchor a Graham value.'; }
  return done(s, r, sum,
    [below(m.price, buyAt, 'the lower of the Graham Number and 15× average earnings'),
     m.ncavps > 0 && 'Deep-value buy below ' + F.usd(m.ncavps * 2 / 3) + ' (⅔ of net current assets).',
     fails(s).length && 'These tests start passing: ' + fails(s).join(', ') + '.'],
    [isNum(buyAt) && above(m.price, buyAt * 1.3, '30% over his limit') + ' Graham sold once a stock reached fair value or gained about 50%.',
     'Earnings turn negative or the dividend is cut.', 'Current ratio drops below 1.5.']);
};

function ivOwner(m, st) {
  const oe = m.oeSeries.slice(0, 3).filter(isNum);
  if (oe.length < 2 || !m.shares) return null;
  const base = avg(oe) / m.shares; if (base <= 0) return null;
  const g1 = clamp(m.g, 0, 0.15), r = st.disc, tg = 0.03; let pv = 0, cf = base;
  for (let y = 1; y <= 10; y++) { cf *= 1 + (y <= 5 ? g1 : g1 / 2); pv += cf / (1 + r) ** y; }
  return pv + cf * (1 + tg) / (r - tg) / (1 + r) ** 10;
}
FW.buffett = (m, ctx) => {
  const s = sheet();
  s.chk('F', 'Return on equity (5-yr avg)', F.pct(m.roeAvg5), '≥ 15%', m.negEquity ? false : test(m.roeAvg5, x => x >= 0.15));
  s.chk('F', 'Lowest ROE in 5 yrs', F.pct(m.roeMin5), '≥ 12% (consistent)', m.negEquity ? false : test(m.roeMin5, x => x >= 0.12));
  s.chk('F', 'Debt / equity', deLabel(m), '≤ 0.5×', deTest(m, 0.5));
  s.chk('F', 'Gross margin (pricing power)', F.pct(m.grossMargin), '≥ 40%', test(m.grossMargin, x => x >= 0.4));
  s.chk('F', 'Operating margin trend', isNum(m.opMargin) && isNum(m.opMargin3) ? F.pct(m.opMargin) + ' vs ' + F.pct(m.opMargin3) + ' 3 yrs ago' : '—', 'Stable or rising', isNum(m.opMargin) && isNum(m.opMargin3) ? m.opMargin >= m.opMargin3 - 0.02 : null);
  s.chk('F', 'EPS rose in', isNum(m.epsUpRatio) ? F.pct(m.epsUpRatio, 0) + ' of years' : '—', '≥ 70% of years', test(m.epsUpRatio, x => x >= 0.7));
  const oe0 = m.oeSeries[0], oe3 = m.oeSeries[Math.min(3, m.oeSeries.length - 1)];
  s.chk('F', 'Owner earnings', F.big(oe0) + (isNum(oe3) ? ' (3 yrs ago ' + F.big(oe3) + ')' : ''), 'Positive and growing', isNum(oe0) && isNum(oe3) ? oe0 > 0 && oe0 >= oe3 : test(oe0, x => x > 0));
  const dt = m.dollarTest;
  s.chk('F', '$1 test (2 yrs)', dt ? F.big(dt.gain) + ' value added vs ' + F.big(dt.retained) + ' retained' : '—', 'Value added ≥ profits kept', dt && dt.retained > 0 ? dt.gain >= dt.retained : null);
  const quality = s.score() ?? 0;
  const iv = ivOwner(m, ctx.settings), mos = iv ? 1 - m.price / iv : null;
  s.chk('F', 'Price vs intrinsic value', iv ? F.usd(m.price) + ' vs ' + F.usd(iv) + ' (' + (mos >= 0 ? F.pct(mos, 0) + ' below' : F.pct(-mos, 0) + ' above') + ')' : 'Owner earnings ≤ 0', '≥ 25% margin of safety', iv ? mos >= 0.25 : (m.oeSeries.filter(isNum).length ? false : null));
  s.info('F', 'Intrinsic value method', '10-yr owner-earnings DCF', 'Growth ' + F.pct(clamp(m.g, 0, 0.15)) + ' (' + m.gSource + '), discount ' + F.pct(ctx.settings.disc, 0));
  let r, sum;
  if (quality >= 0.7 && iv && (mos >= 0.25 || (quality >= 0.85 && m.price <= iv))) { r = 'Buy'; sum = 'A quality business (passes ' + Math.round(quality * 8) + ' of 8 quality tests) at ' + (mos >= 0 ? F.pct(mos, 0) + ' below' : 'about') + ' its intrinsic value of ' + F.usd(iv) + '.'; }
  else if (quality >= 0.6 && iv && mos >= 0.25) { r = 'Hold'; sum = 'Cheap at ' + F.pct(mos, 0) + ' below intrinsic value (' + F.usd(iv) + '), but business quality is short of Buffett\'s bar: weak on ' + weak(s, 2, 'consistency') + '.'; }
  else if (quality >= 0.6 && (!iv || m.price <= iv * (quality >= 0.85 ? 2 : 1.3))) { r = 'Hold'; sum = (quality >= 0.85 ? 'A wonderful business Buffett would keep owning, but ' : 'Good business characteristics, but ') + (iv ? 'the price (' + F.usd(m.price) + ') offers no margin of safety vs intrinsic value of ' + F.usd(iv) + '.' : 'no reliable intrinsic value could be computed.'); }
  else { r = 'Sell'; sum = quality < 0.6 ? 'Doesn\'t look like a Buffett business: weak on ' + weak(s, 3, 'several quality tests') + '.' : 'Trades far above intrinsic value (' + F.usd(iv) + ').'; }
  return done(s, r, sum,
    [iv && below(m.price, quality >= 0.85 ? iv : iv * 0.75, quality >= 0.85 ? 'intrinsic value, acceptable for a business this good' : '25% below intrinsic value of ' + F.usd(iv)),
     quality < 0.7 && fails(s).filter(x => !x.startsWith('price')).length && 'Business quality improves on: ' + fails(s).filter(x => !x.startsWith('price')).join(', ') + '.',
     'You understand the business and trust management. Those two Buffett filters can\'t be scored from data.'],
    [iv && above(m.price, iv * (quality >= 0.85 ? 2 : 1.3), (quality >= 0.85 ? 'double' : '30% above') + ' intrinsic value'),
     'The moat erodes: ROE falls below 12% or margins shrink for 2+ years.', 'Management allocates capital poorly (expensive acquisitions, heavy dilution).']);
};

FW.munger = (m) => {
  const s = sheet();
  s.chk('F', 'Return on capital (EBIT / tangible capital)', F.pct(m.roc), '≥ 20%', test(m.roc, x => x >= 0.2));
  s.chk('F', 'Lowest ROE in 5 yrs', F.pct(m.roeMin5), '≥ 15%', m.negEquity ? null : test(m.roeMin5, x => x >= 0.15));
  s.chk('F', 'Gross margin (moat signal)', F.pct(m.grossMargin), '≥ 40%', test(m.grossMargin, x => x >= 0.4));
  s.chk('F', 'Free cash flow / net income', F.pct(m.fcfConv, 0), '≥ 80%', test(m.fcfConv, x => x >= 0.8));
  s.chk('F', 'Debt / equity', deLabel(m), '≤ 0.5×', m.negEquity ? null : deTest(m, 0.5));
  s.chk('F', 'Revenue growth (long run)', F.pct(m.revCagrLong), '≥ 7%/yr runway', test(m.revCagrLong, x => x >= 0.07));
  s.chk('F', 'Share count change', isNum(m.sharesChg) ? F.pct(m.sharesChg) + '/yr' : '—', '≤ +1%/yr', test(m.sharesChg, x => x <= 0.01));
  const qual = s.passed(), qev = s.evaluated();
  const p1 = m.fcfps > 0 ? m.fcfps / 0.035 : null, p2 = m.ebit > 0 ? pxFromEV(m, 20 * m.ebit) : null;
  const fair = maxOf([p1, p2]);
  s.chk('F', 'Fair price', 'FCF yield ' + F.pct(m.fcfYield) + ' · EV/EBIT ' + F.x(m.evEbit), 'FCF yield ≥ 3.5% or EV/EBIT ≤ 20', isNum(fair) ? m.price <= fair : (isNum(m.fcfYield) || isNum(m.evEbit) ? false : null));
  const qs = qev ? qual / qev : 0, priceOk = isNum(fair) && m.price <= fair;
  let r, sum;
  if (qs >= 0.8 && priceOk) { r = 'Buy'; sum = 'A great business (' + qual + ' of ' + qev + ' quality tests) at a fair price. Munger would buy and sit.'; }
  else if (qs >= 0.65) { r = 'Hold'; sum = 'Quality is there (' + qual + ' of ' + qev + '), but ' + (priceOk ? 'not every quality bar is cleared.' : 'the price isn\'t fair yet' + (isNum(fair) ? ' (fair ≈ ' + F.usd(fair) + ').' : '.')); }
  else { r = 'Sell'; sum = 'Not a Munger-quality business: misses on ' + weak(s, 3, 'quality') + '.'; }
  return done(s, r, sum,
    [isNum(fair) && qs >= 0.65 && below(m.price, fair, 'fair price: FCF yield 3.5% or EV/EBIT 20'),
     qs < 0.65 && 'The business itself improves; price alone won\'t make it a Munger stock.',
     qs >= 0.65 && !isNum(fair) && 'Free cash flow and operating profit turn positive, so a fair price can be judged.'],
    ['Inversion check, what would kill it: ' + (fails(s).length ? fails(s).join('; ') : 'nothing flagged in the numbers') + '.',
     'Gross margin falls below 35% or ROE below 15%, a sign the moat is cracking.',
     isNum(fair) && above(m.price, fair * 1.6, '60% over fair value') + ' Munger rarely sold, but did trim extremes.']);
};

FW.klarman = (m, ctx) => {
  const s = sheet(), st = ctx.settings;
  const e = m.ebitSeries.slice(0, 5).filter(isNum), normE = e.length >= 3 ? avg(e) : m.ebit;
  const epv = isNum(normE) && normE > 0 && m.shares ? (normE * 0.79 / st.disc + (m.netCash || 0)) / m.shares : null;
  s.chk('F', 'Price vs earnings-power value', epv ? F.usd(m.price) + ' vs ' + F.usd(epv) : 'No positive earnings power', '≤ 70% of value (30% margin)', epv ? m.price <= 0.7 * epv : (isNum(normE) ? false : null));
  s.chk('F', 'Balance sheet survives', 'D/E ' + deLabel(m) + (isNum(m.netCash) ? ' · ' + (m.netCash >= 0 ? 'net cash ' : 'net debt ') + F.big(Math.abs(m.netCash)) : ''), 'Net cash or D/E ≤ 0.5×', m.netCash > 0 ? true : deTest(m, 0.5));
  s.chk('F', 'Free cash flow (last yr)', F.big(m.fcf), 'Positive', test(m.fcf, x => x > 0));
  s.chk('F', 'Operating profit, last 5 yrs', e.length ? e.filter(x => x > 0).length + ' of ' + e.length + ' positive' : '—', 'All positive', e.length >= 3 ? e.every(x => x > 0) : null);
  s.chk('T', 'Forced-selling / neglect signal', F.pct(m.offHigh, 0) + ' from 52-wk high', '≥ 25% below high', test(m.offHigh, x => x <= -0.25));
  s.info('F', 'Earnings-power value method', 'Avg EBIT × (1 − 21% tax) ÷ ' + F.pct(st.disc, 0) + ' + net cash', 'No growth credited');
  const mosOk = epv && m.price <= 0.7 * epv, bsOk = s.rows[1].pass;
  let r, sum;
  if (mosOk && bsOk !== false && (s.score() ?? 0) >= 0.6) { r = 'Buy'; sum = 'Trades ' + F.pct(1 - m.price / epv, 0) + ' below conservative earnings-power value with a balance sheet that can survive. That is Klarman\'s margin of safety.'; }
  else if (mosOk) { r = 'Hold'; sum = 'A big discount to earnings-power value (' + F.usd(epv) + '), but the safety checks are weak: ' + weak(s, 2, 'balance sheet') + '. Klarman needs both.'; }
  else if (epv && m.price <= epv && bsOk !== false) { r = 'Hold'; sum = 'Some discount to earnings-power value (' + F.usd(epv) + '), but not the 30% margin of safety Klarman insists on.'; }
  else { r = 'Sell'; sum = epv ? 'No margin of safety: the price is above conservative value of ' + F.usd(epv) + '. Klarman would rather hold cash.' : 'No positive earnings power to value conservatively.'; }
  return done(s, r, sum,
    [epv && below(m.price, epv * 0.7, '30% below earnings-power value'), 'Best when forced selling (index removal, spin-off, bad news) creates the discount.'],
    [epv && above(m.price, epv, 'earnings-power value: the gap has closed'), 'Debt rises or cash flow turns negative, so the balance sheet no longer protects you.']);
};

FW.schloss = (m) => {
  const s = sheet();
  s.chk('F', 'Price-to-book', m.negEquity ? 'Negative equity' : F.x(m.pb, 2), '≤ 1.0×', m.negEquity ? false : test(m.pb, x => x <= 1));
  s.chk('T', 'Near 52-week low', F.pct(m.aboveLow, 0) + ' above low', '≤ 20% above low', test(m.aboveLow, x => x <= 0.2));
  s.chk('F', 'Debt / equity', deLabel(m), '≤ 0.5×', deTest(m, 0.5));
  const prof = m.epsSeries.filter(isNum); s.chk('F', 'Profitable history', prof.length ? prof.filter(x => x > 0).length + ' of ' + prof.length + ' yrs' : '—', '≥ 70% of years profitable', prof.length >= 4 ? prof.filter(x => x > 0).length / prof.length >= 0.7 : null);
  s.chk('T', 'Price vs 2 years ago', F.pct(m.rLong, 0), 'Lower (out of favour)', test(m.rLong, x => x < 0));
  const ins = m.insider; s.chk('F', 'Insider buying', ins ? (ins.buys + ins.sells ? ins.buys + ' buys / ' + ins.sells + ' sells' : 'No open-market trades') + ' (' + (ins.window || 'recent') + ')' : 'No data', 'Net buying', ins && ins.buys + ins.sells ? ins.buys > ins.sells : null);
  const sc = s.score() ?? 0;
  let r, sum;
  if (sc >= 0.75 && s.rows[0].pass) { r = 'Buy'; sum = 'Cheap and ignored: below book value, near its lows, little debt. Classic Schloss.'; }
  else if (sc >= 0.5 && isNum(m.pb) && m.pb <= 1.5) { r = 'Hold'; sum = 'Partly fits (' + s.pc() + '), but Schloss wanted below book value and near the lows.'; }
  else { r = 'Sell'; sum = isNum(m.pb) && m.pb > 1.5 ? 'At ' + F.x(m.pb, 1) + ' book value it\'s far too expensive for Schloss.' : 'Doesn\'t fit (' + s.pc() + ' tests).'; }
  return done(s, r, sum, [m.bvps && below(m.price, m.bvps, 'book value per share'), 'Debt stays low and the company keeps its long record.'], [m.bvps && above(m.price, m.bvps * 1.5, '1.5× book') + ' Schloss sold after a stock recovered, often around a 50% gain.', 'Debt rises sharply or losses mount.']);
};

const CYCLICAL = /energy|material|steel|metal|mining|chemical|auto|airline|oil|gas|semiconductor|homebuild|paper|construction|machinery|shipping/i;
FW.lynch = (m, ctx) => {
  const s = sheet(), g = isNum(m.epsCagrLong) ? m.epsCagrLong : m.epsCagr3;
  let cat;
  if (m.hadLossRecent || m.qTurn) cat = 'Turnaround';
  else if (CYCLICAL.test(m.sector + ' ' + m.industry) || (isNum(m.epsCV) && m.epsCV > 0.6)) cat = 'Cyclical';
  else if (isNum(g) && g >= 0.2) cat = 'Fast grower';
  else if ((isNum(m.pb) && m.pb < 1) || (isNum(m.netCash) && isNum(m.mcap) && m.netCash > 0.3 * m.mcap)) cat = 'Asset play';
  else if (isNum(g) && g >= 0.1) cat = 'Stalwart';
  else cat = 'Slow grower';
  s.info('F', 'Lynch category', cat, 'Each type is judged differently');
  const peg = m.pe && g > 0 ? m.pe / (g * 100) : null;
  const lr = m.pe && isNum(g) ? (g * 100 + (m.divYield || 0) * 100) / m.pe : null;
  s.chk('F', 'PEG ratio (P/E ÷ growth)', isNum(peg) ? F.num(peg) + ' (P/E ' + F.x(m.pe) + ', growth ' + F.pct(g) + ')' : (m.pe ? 'No growth' : 'No earnings'), '≤ 1.0', isNum(peg) ? peg <= 1 : (m.pe && isNum(g) ? false : null));
  s.chk('F', '(Growth + yield) ÷ P/E', F.num(lr), '≥ 1.5 (2+ is great)', test(lr, x => x >= 1.5));
  s.chk('F', 'Balance sheet', isNum(m.netCashPS) ? (m.netCashPS >= 0 ? 'Net cash ' : 'Net debt ') + F.usd(Math.abs(m.netCashPS)) + '/sh · D/E ' + deLabel(m) : deLabel(m), 'Net cash or D/E ≤ 0.35×', m.netCash > 0 ? true : deTest(m, 0.35));
  s.chk('F', 'Inventory vs sales growth', isNum(m.invGrowth) && isNum(m.salesGrowth) ? F.pct(m.invGrowth) + ' vs ' + F.pct(m.salesGrowth) : 'No inventory', 'Inventory not outpacing sales', isNum(m.invGrowth) && isNum(m.salesGrowth) ? m.invGrowth <= m.salesGrowth + 0.05 : null);
  s.chk('F', 'Share buybacks', isNum(m.sharesChg) ? F.pct(m.sharesChg) + '/yr shares' : '—', 'Shares flat or falling', test(m.sharesChg, x => x <= 0.005));
  const ins = m.insider; s.chk('F', 'Insider buying', ins ? (ins.buys + ins.sells ? ins.buys + ' buys / ' + ins.sells + ' sells' : 'No open-market trades') + ' (' + (ins.window || 'recent') + ')' : 'No data', 'Insiders buying', ins && ins.buys + ins.sells ? ins.buys > 0 && ins.buys >= ins.sells : null);
  if (cat === 'Fast grower') s.chk('F', 'Growth sustainable', F.pct(g), '20–40% (above 40% rarely lasts)', test(g, x => x <= 0.4));
  if (cat === 'Slow grower') s.chk('F', 'Dividend yield', F.pct(m.divYield), '≥ 3% (why own a slow grower?)', test(m.divYield, x => x >= 0.03));
  const sc = s.score() ?? 0;
  let r, sum;
  if (isNum(peg) && peg <= 1 && sc >= 0.6) { r = 'Buy'; sum = cat + ' with a PEG of ' + F.num(peg) + ': you pay less than its growth rate and the balance sheet checks out.'; }
  else if (isNum(peg) && peg <= 1) { r = 'Hold'; sum = cat + '. Cheap versus growth (PEG ' + F.num(peg) + '), but other Lynch checks fall short: ' + weak(s, 2, 'balance sheet') + '.'; }
  else if ((isNum(peg) && peg <= 2) || (isNum(lr) && lr >= 1)) { r = 'Hold'; sum = cat + '. Priced roughly in line with growth (PEG ' + F.num(peg) + '). Fine to own, not a bargain.'; }
  else { r = 'Sell'; sum = cat + '. ' + (isNum(peg) ? 'PEG of ' + F.num(peg) + ' means you\'re paying well over its growth rate.' : 'No earnings growth to justify the price.'); }
  if (cat === 'Cyclical' && m.epsAtRecord && m.pe && m.pe < 10 && r === 'Buy') { r = 'Hold'; sum = 'Cyclical with record earnings and a low P/E. Lynch warned this is often the top of the cycle, not a bargain.'; }
  const buyPx = m.epsTTM > 0 && g > 0 ? m.epsTTM * g * 100 : null;
  return done(s, r, sum,
    [buyPx && below(m.price, buyPx, 'PEG of 1 at ' + F.pct(g) + ' growth'), 'You can tell the "two-minute story" of why it will grow, and you see it in everyday life.'],
    [buyPx && above(m.price, buyPx * 2, 'PEG of 2'), 'The story changes: growth slows sharply, or inventories pile up faster than sales.', cat === 'Cyclical' ? 'If earnings hit a record and the P/E looks cheap, that is often the top of the cycle for a cyclical.' : null], { tag: cat });
};

FW.fisher = (m) => {
  const s = sheet();
  s.chk('F', 'Sales growth (long run)', F.pct(m.revCagrLong ?? m.revCagr3), '≥ 10%/yr', test(m.revCagrLong ?? m.revCagr3, x => x >= 0.1));
  s.chk('F', 'Sales rose in', isNum(m.revUpRatio) ? F.pct(m.revUpRatio, 0) + ' of years' : '—', '≥ 80% of years', test(m.revUpRatio, x => x >= 0.8));
  s.chk('F', 'R&D / sales', isNum(m.rdSales) ? F.pct(m.rdSales) : 'Not reported', '≥ 3% (new products)', test(m.rdSales, x => x >= 0.03));
  s.chk('F', 'Operating margin', F.pct(m.opMargin), '≥ 15% (worthwhile margins)', test(m.opMargin, x => x >= 0.15));
  s.chk('F', 'Margin direction', isNum(m.opMargin3) ? F.pct(m.opMargin) + ' vs ' + F.pct(m.opMargin3) + ' 3 yrs ago' : '—', 'Maintained or improving', isNum(m.opMargin) && isNum(m.opMargin3) ? m.opMargin >= m.opMargin3 - 0.01 : null);
  s.chk('F', 'Dilution', isNum(m.sharesChg) ? F.pct(m.sharesChg) + '/yr shares' : '—', '≤ +1%/yr (no equity financing)', test(m.sharesChg, x => x <= 0.01));
  s.chk('F', 'Return on equity', F.pct(m.roe), '≥ 15%', m.negEquity ? null : test(m.roe, x => x >= 0.15));
  s.info('F', 'Scuttlebutt (do this yourself)', 'Sales team, labor & exec relations, management depth, cost controls, candor in bad times, integrity', 'Fisher\'s qualitative points');
  const sc = s.score() ?? 0;
  const r = sc >= 0.8 ? 'Buy' : sc >= 0.55 ? 'Hold' : 'Sell';
  const sum = r === 'Buy' ? 'Meets ' + s.pc() + ' of Fisher\'s measurable points: a growth company worth owning for years. Fisher paid up for quality; price was secondary.'
    : r === 'Hold' ? 'A decent company (' + s.pc() + ' points) but short of Fisher\'s "outstanding" bar on ' + weak(s, 2, 'a few points') + '.'
    : 'Not a Fisher growth company: fails ' + weak(s, 3, 'most points') + '.';
  return done(s, r, sum,
    ['Scuttlebutt confirms it: customers, suppliers and competitors rate the company highly.', fails(s).length ? 'These points improve: ' + fails(s).join(', ') + '.' : 'Next results keep sales growth ≥ 10% with steady margins.'],
    ['Fisher\'s 3 reasons: you made a mistake, the company no longer meets his points (e.g. sales growth < 5% or margins falling 2+ years), or a far better opportunity appears.', 'Never sell just because the price went up.']);
};

FW.templeton = (m) => {
  const s = sheet(), g5 = clamp(m.g, 0, 0.2), fwd = m.epsTTM > 0 ? m.epsTTM * (1 + g5) ** 5 : null, pfe = fwd ? m.price / fwd : null;
  s.chk('F', 'Price ÷ earnings 5 yrs out', fwd ? F.x(pfe) + ' (EPS ' + F.usd(fwd) + ' in 5 yrs)' : 'No earnings', '≤ 10×', fwd ? pfe <= 10 : (isNum(m.epsTTM) ? false : null));
  s.chk('F', 'Current P/E', m.pe ? F.x(m.pe) : 'Losses', '≤ 15×', m.pe ? m.pe <= 15 : (isNum(m.epsTTM) ? false : null));
  s.chk('F', 'Price-to-book', m.negEquity ? 'Negative equity' : F.x(m.pb, 2), '≤ 2.0×', m.negEquity ? null : test(m.pb, x => x <= 2));
  s.chk('T', 'Pessimism', F.pct(m.offHigh, 0) + ' from high · ' + trendLabel(m), '≥ 25% off high or below 200-day', isNum(m.offHigh) ? (m.offHigh <= -0.25 || (isNum(m.sma200) && m.price < m.sma200)) : null);
  s.chk('T', 'Not euphoric', isNum(m.sma200) ? F.pct(m.price / m.sma200 - 1, 0) + ' vs 200-day' : '—', '≤ 25% above 200-day', isNum(m.sma200) ? m.price / m.sma200 - 1 <= 0.25 : null);
  s.chk('F', 'Can survive the gloom', deLabel(m), 'D/E ≤ 1.0×', deTest(m, 1));
  const sc = s.score() ?? 0;
  let r, sum;
  if (pfe && pfe <= 10 && s.rows[3].pass && sc >= 0.6) { r = 'Buy'; sum = 'Bought at pessimism: ' + F.x(pfe) + ' earnings five years out while the market is gloomy on it.'; }
  else if (pfe && pfe <= 15 && sc >= 0.4) { r = 'Hold'; sum = 'Reasonably priced on future earnings (' + F.x(pfe) + '), but ' + (!s.rows[3].pass ? 'there\'s no pessimism to exploit.' : pfe > 10 ? 'not cheap enough.' : 'it fails on ' + weak(s, 2, 'safety') + '.'); }
  else { r = 'Sell'; sum = !pfe ? 'No earnings to value.' : pfe <= 15 ? 'Priced for optimism. Fails on ' + weak(s, 3, 'pessimism') + '. Templeton bought when others were selling.' : 'Expensive even on earnings five years out (' + F.x(pfe) + '). Templeton would look for a bargain elsewhere.'; }
  return done(s, r, sum,
    [fwd && below(m.price, 10 * fwd, '10× earnings 5 years out'), 'Best bought amid bad headlines, when others are selling.'],
    [fwd && above(m.price, 20 * fwd, '20× earnings 5 years out'), 'You find a similar stock about 50% cheaper. Templeton swapped into the better bargain.', 'Euphoria: everyone loves it and it\'s far above its 200-day average.']);
};

FW.oneil = (m) => {
  const s = sheet(), mk = m.market;
  s.chk('F', 'C · Current quarter EPS vs year ago', m.qTurn ? 'Swung to profit' : F.pct(m.qEpsYoY), '≥ 25%', m.qTurn ? true : test(m.qEpsYoY, x => x >= 0.25));
  s.chk('F', 'C · Current quarter sales vs year ago', F.pct(m.qRevYoY), '≥ 20%', test(m.qRevYoY, x => x >= 0.2));
  s.chk('F', 'A · Annual EPS growth (3 yrs)', F.pct(m.epsCagr3), '≥ 25%/yr', test(m.epsCagr3, x => x >= 0.25));
  s.chk('F', 'A · Return on equity', F.pct(m.roe), '≥ 17%', m.negEquity ? null : test(m.roe, x => x >= 0.17));
  s.chk('T', 'N · Near new highs', F.pct(m.offHigh, 0) + ' from 52-wk high', 'Within 15% of high', test(m.offHigh, x => x >= -0.15));
  s.chk('T', 'S · Up/down volume (50 days)', F.num(m.udVol), '≥ 1.0 (accumulation)', test(m.udVol, x => x >= 1));
  s.chk('T', 'L · Relative strength vs S&P 500', F.pp(m.rsDiff), '≥ +10 pts (weighted 12-mo)', test(m.rsDiff, x => x >= 0.1));
  const inst = m.institutional; s.chk('F', 'I · Institutional sponsorship', inst && isNum(inst.change) ? 'Shares held ' + (inst.change >= 0 ? '+' : '−') + Math.abs(inst.change * 100).toFixed(1) + '% q/q' + (inst.note ? ' (' + inst.note + ')' : '') : 'No data', 'Big funds adding shares', inst && isNum(inst.change) ? inst.change > 0 : null);
  s.chk('T', 'M · Market direction', mktLabel(mk), 'Confirmed uptrend', mk && mk.ok ? mk.status === 'Confirmed uptrend' : null);
  s.info('T', 'Base & pivot', isNum(m.pivot) ? (m.baseOk ? 'Base ' + F.pct(m.baseDepth, 0) + ' deep · pivot ' + F.usd(m.pivot) : 'No proper base (pullback ' + F.pct(m.baseDepth, 0) + ') · recent high ' + F.usd(m.pivot)) : '—', 'Cup/flat base 8–35% deep');
  s.info('T', 'Today\'s volume vs 50-day avg', F.x(m.volRatio, 2), 'Breakout needs ≥ 1.4×');
  s.info('T', '50-day moving average', F.usd(m.sma50), m.price > m.sma50 ? 'Price above' : 'Price below');
  const sc = s.score() ?? 0, inZone = isNum(m.pivot) && m.price >= m.pivot * 0.99 && m.price <= m.pivot * 1.05;
  const breakout = inZone && m.volRatio >= 1.4, mktOk = !(mk && mk.ok) || mk.status !== 'Downtrend';
  let r, sum;
  if (sc >= 0.75 && mktOk && (breakout || (inZone && m.baseOk))) { r = 'Buy'; sum = 'Strong CAN SLIM profile (' + s.pc() + ') and in the buy zone near its pivot of ' + F.usd(m.pivot) + (breakout ? ' on heavy volume.' : '.'); }
  else if (isNum(m.sma50) && m.price < m.sma50 && (sc < 0.6 || (mk && mk.status === 'Downtrend'))) { r = 'Sell'; sum = 'Below its 50-day line with ' + (sc < 0.6 ? 'a weak CAN SLIM profile (' + s.pc() + ').' : 'the market in a downtrend.'); }
  else if (isNum(m.sma200) && m.price < m.sma200) { r = 'Sell'; sum = 'Below its 200-day line. O\'Neil never buys or holds laggards.'; }
  else if (sc >= 0.6) { r = 'Hold'; sum = 'Good CAN SLIM traits (' + s.pc() + '), but not in a buy zone. Wait for a proper base and breakout.'; }
  else if (sc < 0.4) { r = 'Sell'; sum = 'Fundamentals fall well short of CAN SLIM (' + s.pc() + '). O\'Neil only owns market leaders.'; }
  else { r = 'Hold'; sum = 'Holding up technically, but fundamentals are short of CAN SLIM (' + s.pc() + ').'; }
  const piv = m.pivot;
  return done(s, r, sum,
    [!isNum(piv) ? 'More price history is needed to find a base and its pivot point.' : !m.baseOk ? 'Builds a proper base (an 8–35% pullback over 5+ weeks), then breaks out above the base\'s high on volume ≥ 40–50% above average (' + F.vol(m.avgVol50 * 1.45) + '+ shares).'
      : m.price > piv * 1.05 ? 'Extended ' + F.pct(m.price / piv - 1, 0) + ' past its pivot of ' + F.usd(piv) + ', too late to chase. Wait for a new base, or a pullback to the 50-day line (' + F.usd(m.sma50) + ') on light volume.'
      : inZone && r !== 'Buy' ? 'Price is near its pivot (' + F.usd(piv) + '), but the rest of CAN SLIM has to line up first: ' + weak(s, 3, 'market direction') + '.'
      : inZone ? 'In the buy zone now (' + F.usd(piv) + '–' + F.usd(piv * 1.05) + '). O\'Neil wants volume ≥ 40–50% above average (' + F.vol(m.avgVol50 * 1.45) + '+ shares) on the breakout day.'
      : 'Breaks out above ' + F.usd(piv) + ' on volume ≥ 40–50% above average (' + F.vol(m.avgVol50 * 1.45) + '+ shares). Buy up to ' + F.usd(piv * 1.05) + ', no higher.',
     mk && mk.ok && mk.status !== 'Confirmed uptrend' && 'The market confirms a new uptrend (a "follow-through day" on the S&P 500).'],
    [isNum(piv) ? 'Falls 7–8% below your buy price (≈ ' + F.usd(piv * 0.92) + ' if bought at the pivot), with no exceptions.' : 'Falls 7–8% below your buy price, with no exceptions.',
     isNum(m.sma50) && 'Closes below the 50-day line (' + F.usd(m.sma50) + ') on heavy volume.',
     isNum(piv) && 'Take profits at +20–25% (' + F.usd(piv * 1.2) + '–' + F.usd(piv * 1.25) + '), unless it gained 20% within 3 weeks of breakout. Then hold 8 weeks.']);
};

FW.livermore = (m, ctx) => {
  const s = sheet();
  const trend = isNum(m.sma200) ? m.price > m.sma50 && m.sma50 > m.sma200 : null;
  s.chk('T', 'Line of least resistance', isNum(m.sma200) ? 'Price ' + F.usd(m.price) + ' · 50d ' + F.usd(m.sma50) + ' · 200d ' + F.usd(m.sma200) : '—', 'Price > 50-day > 200-day', trend);
  s.chk('T', 'Pivotal point', isNum(m.hi20) ? (m.newHigh20 ? 'Broke above ' : 'Below ') + '20-day high ' + F.usd(m.hi20) : '—', 'New 20-day high (or within 2%)', isNum(m.hi20) ? m.price >= m.hi20 * 0.98 : null);
  s.chk('T', 'New-high territory', F.pct(m.offHigh, 0) + ' from 52-wk high', 'Within 5%', test(m.offHigh, x => x >= -0.05));
  s.chk('T', 'Volume confirms', 'Today ' + F.x(m.volRatio, 2) + ' avg · up/down ' + F.num(m.udVol), 'Today ≥ 1.5× or up/down ≥ 1.2', isNum(m.volRatio) || isNum(m.udVol) ? (m.volRatio >= 1.5 || m.udVol >= 1.2) : null);
  const sis = (ctx.all || []).filter(o => o !== m && o.sector && o.sector === m.sector && isNum(o.sma200));
  const sisUp = sis.filter(o => o.price > o.sma50 && o.sma50 > o.sma200);
  s.chk('T', 'Sister stock confirms', sis.length ? sisUp.length + ' of ' + sis.length + ' same-sector stocks trending (' + sis.map(o => o.ticker).join(', ') + ')' : 'Add a same-sector ticker', 'Another stock in the group is trending', sis.length ? sisUp.length > 0 : null);
  s.info('T', 'Round-number level', m.roundCross ? 'Just crossed ' + F.usd(m.roundLevel) : 'Nearest ' + F.usd(m.roundLevel), 'Livermore liked first crosses of 100, 200, 300');
  const sc = s.score() ?? 0, stop = isNum(m.hi20) ? Math.max(m.hi20, m.price) * 0.9 : null;
  let r, sum;
  if (trend && s.rows[1].pass && sc >= 0.7) { r = 'Buy'; sum = 'Moving along the line of least resistance and breaking through a pivotal point. Livermore would probe with a starter position.'; }
  else if (trend) { r = 'Hold'; sum = 'Trend is up, but no fresh pivotal-point breakout to act on.'; }
  else { r = 'Sell'; sum = isNum(m.sma50) && m.price < m.sma50 ? 'Below its 50-day average: the line of least resistance is no longer up.' : 'No clear uptrend. Livermore only traded with the trend.'; }
  return done(s, r, sum,
    [isNum(m.hi20) && 'Breaks above ' + F.usd(Math.max(m.hi20, m.price)) + ' on rising volume. Start with a partial position and add only when it shows a profit (pyramiding).'],
    [stop && 'Falls 10% from the recent high (≈ ' + F.usd(stop) + '). Livermore\'s rule was to cut losses fast.', isNum(m.sma50) && 'Closes below the 50-day average (' + F.usd(m.sma50) + ').'],
    { caveat: 'Livermore ignored fundamentals entirely; this tab uses price and volume only.' });
};

FW.ptj = (m) => {
  const s = sheet(), ext = isNum(m.sma200) ? m.price / m.sma200 - 1 : null;
  s.chk('T', 'Price vs 200-day average', trendLabel(m), 'Above (his core rule)', isNum(m.sma200) ? m.price > m.sma200 : null);
  s.chk('T', '200-day direction', m.sma200Rising === null ? '—' : m.sma200Rising ? 'Rising' : 'Falling', 'Rising', m.sma200Rising);
  s.chk('T', '3-month momentum', F.pct(m.r63), 'Positive', test(m.r63, x => x > 0));
  s.chk('T', 'Risk to the 200-day stop', F.pct(ext), '≤ 10% (makes 5:1 possible)', test(ext, x => x >= 0 && x <= 0.1));
  s.chk('T', 'RSI (14)', F.num(m.rsi, 0), '≤ 75 (not overbought)', test(m.rsi, x => x <= 75));
  s.info('T', 'Upside needed for 5:1', isNum(ext) && ext > 0 ? F.pct(ext * 5, 0) + ' (to ' + F.usd(m.price * (1 + ext * 5)) + ')' : '—', '5 × risk to stop');
  const sc = s.score() ?? 0;
  let r, sum;
  if (isNum(m.sma200) && m.price <= m.sma200) { r = 'Sell'; sum = 'Below the 200-day average (' + F.usd(m.sma200) + '). PTJ\'s rule is to get out and play defense.'; }
  else if (m.sma200Rising && ext <= 0.1 && m.r63 > 0 && sc >= 0.8) { r = 'Buy'; sum = 'Above a rising 200-day and close enough to it (' + F.pct(ext, 0) + ') that a stop there allows a 5:1 trade.'; }
  else { r = 'Hold'; sum = 'Above the 200-day, so stay long, but ' + (ext > 0.1 ? 'it\'s ' + F.pct(ext, 0) + ' extended. A new entry has poor risk/reward.' : 'not a fresh entry: weak on ' + weak(s, 2, 'momentum') + '.'); }
  return done(s, r, sum,
    [isNum(m.sma200) && 'Pulls back toward the 200-day (' + F.usd(m.sma200) + '–' + F.usd(m.sma200 * 1.05) + ') while it\'s still rising, which keeps risk small.'],
    [isNum(m.sma200) && 'Closes below the 200-day average (' + F.usd(m.sma200) + ').', 'Never add to a losing position ("losers average losers").']);
};

FW.soros = (m, ctx) => {
  const s = sheet(), st = ctx.settings, ext = isNum(m.sma200) ? m.price / m.sma200 - 1 : null;
  const up = isNum(m.sma200) ? m.price > m.sma200 && !!m.sma200Rising : null;
  const eg = m.qEpsYoY ?? m.epsCagr3, gap = isNum(m.r252) && isNum(eg) ? m.r252 - eg : null;
  s.chk('T', 'Trend', trendLabel(m) + (m.sma200Rising ? ', rising' : ''), 'Above a rising 200-day', up);
  s.chk('T', 'Stretch above 200-day', F.pct(ext, 0), '≤ 40% (beyond = boom excess)', test(ext, x => x <= 0.4));
  s.chk('F', 'Earnings growth (latest YoY)', F.pct(eg), '> 15% (reality confirms story)', test(eg, x => x > 0.15));
  s.chk('F', 'P/E now vs a year ago', isNum(m.multExp) ? F.x(m.multExp, 2) + ' (' + F.x(m.pe1yAgo) + ' → ' + F.x(m.pe) + ')' : '—', '≤ 1.4× (not just hype)', test(m.multExp, x => x <= 1.4));
  s.chk('F', 'Price gain minus earnings gain', F.pp(gap, 0), '≤ +30 pts (perception vs reality)', test(gap, x => x <= 0.3));
  s.chk('M', 'Liquidity / Fed', fedLabel(st), 'Not tightening', st.fed === 'neutral' ? null : st.fed !== 'tightening');
  const bust = isNum(m.sma200) && m.price < m.sma200 && m.offHigh <= -0.3;
  let r, stage;
  if (ext > 0.4 && ((m.multExp > 1.4) || gap > 0.3)) { r = 'Sell'; stage = 'Late boom: price is racing ahead of earnings, the stage where Soros bets on the bust.'; }
  else if (bust) { if (eg > 0) { r = 'Buy'; stage = 'In a bust while earnings still grow. Perception may be far worse than reality.'; } else { r = 'Sell'; stage = 'A self-reinforcing bust: falling price and falling earnings feed each other.'; } }
  else if (up && eg > 0.15 && !(m.multExp > 1.4)) { r = 'Buy'; stage = 'Early boom: rising price and rising earnings reinforce each other.'; }
  else { r = 'Hold'; stage = 'No clear boom-bust setup to bet on.'; }
  if (r === 'Buy' && st.fed === 'tightening') { r = 'Hold'; stage += ' Tightening liquidity argues for waiting.'; }
  return done(s, r, stage,
    [r === 'Buy' && !bust && isNum(m.sma200) && 'The setup is in place now. Soros would buy while earnings keep confirming the story, and add only while the price holds above the 200-day (' + F.usd(m.sma200) + ').',
     r === 'Buy' && bust && 'Reality (still-growing earnings) is better than the price implies. Soros would buy once the selling exhausts itself.',
     r !== 'Buy' && isNum(m.sma200) && 'Earnings accelerate (> 15%) while the price holds above a rising 200-day (' + F.usd(m.sma200) + '). That is the start of a reflexive boom.',
     r !== 'Buy' && !isNum(m.sma200) && 'Earnings accelerate (> 15%) and the price trend turns up, the start of a reflexive boom.',
     bust && isNum(m.sma50) && 'For the bust-reversal trade, wait for price to reclaim its 50-day (' + F.usd(m.sma50) + ').'],
    ['The gap widens: price climbs while earnings stall, or the P/E balloons 40%+ in a year.', isNum(m.sma200) && 'The trend breaks: closes below the 200-day (' + F.usd(m.sma200) + '). "It\'s not whether you\'re right, it\'s how much you lose when wrong."'],
    { tag: 'Stage', caveat: 'Soros traded currencies, bonds and whole markets. This tab applies his reflexivity idea to one stock\'s price-vs-earnings story.' });
};

FW.druck = (m, ctx) => {
  const s = sheet(), st = ctx.settings, mk = m.market;
  s.chk('M', 'Liquidity / Fed', fedLabel(st), 'Easing or neutral', st.fed === 'neutral' ? null : st.fed !== 'tightening');
  s.chk('T', 'Market regime (S&P 500)', mktLabel(mk), 'Above 200-day, 50-day rising', mk && mk.ok ? mk.above200 && mk.sma50Rising : null);
  s.chk('T', 'Leadership vs S&P 500', F.pp(m.rsDiff), '≥ +10 pts', test(m.rsDiff, x => x >= 0.1));
  s.chk('F', 'Earnings momentum', isNum(m.qEpsYoY) ? F.pct(m.qEpsYoY) + (isNum(m.qEpsYoYPrev) ? ' (prior qtr ' + F.pct(m.qEpsYoYPrev) + ')' : '') : '—', 'Accelerating or ≥ 20%', isNum(m.qEpsYoY) ? (m.qEpsYoY >= 0.2 || (isNum(m.qEpsYoYPrev) && m.qEpsYoY > m.qEpsYoYPrev)) : null);
  s.chk('F', 'Sales growth (latest qtr)', F.pct(m.qRevYoY), '≥ 10% (18–24 mo outlook)', test(m.qRevYoY, x => x >= 0.1));
  s.chk('T', 'Price confirms', isNum(m.sma50) ? (m.price > m.sma50 ? 'Above' : 'Below') + ' 50-day (' + F.usd(m.sma50) + ')' : '—', 'Above 50-day', isNum(m.sma50) ? m.price > m.sma50 : null);
  const sc = s.score() ?? 0, regime = s.rows[1].pass;
  let r, sum;
  if (sc >= 0.8 && regime !== false && st.fed !== 'tightening') { r = 'Buy'; sum = 'Liquidity backdrop is supportive and the stock leads with accelerating earnings. Druckenmiller would size this up.'; }
  else if ((regime === false && isNum(m.sma200) && m.price < m.sma200) || (isNum(m.sma200) && m.price < m.sma200 && !(m.rsDiff > 0))) { r = 'Sell'; sum = 'Weak market backdrop or a lagging stock below its 200-day. He\'d cut it and wait.'; }
  else { r = 'Hold'; sum = 'Mixed (' + s.pc() + '): ' + (fails(s).length ? 'weak on ' + weak(s, 2, '') + '.' : 'not enough conviction to concentrate.'); }
  return done(s, r, sum,
    ['The Fed shifts toward easing and the S&P 500 is above its 200-day.', isNum(m.sma50) && 'The stock holds above its 50-day (' + F.usd(m.sma50) + ') while outperforming the S&P 500.'],
    ['The Fed tightens into a weakening economy. "Earnings don\'t move the market, the Fed does."', isNum(m.sma50) && 'Breaks its 50-day (' + F.usd(m.sma50) + '). When the market proves your thesis wrong, get out fast.'],
    { caveat: 'The Fed stance comes from the Fed\'s policy-rate trend when live data is loaded, or from your choice under Assumptions.' });
};

FW.dalio = (m, ctx) => {
  const s = sheet();
  s.chk('F', 'Leverage', deLabel(m), 'D/E ≤ 0.5× (survives deleveraging)', deTest(m, 0.5));
  s.chk('F', 'Margin stability (5 yrs)', isNum(m.opMarginSd) ? '±' + F.pct(m.opMarginSd) + ' std. dev.' : '—', '≤ 5 pts', test(m.opMarginSd, x => x <= 0.05));
  s.chk('F', 'Free cash flow every year', isNum(m.fcfPosYears) ? m.fcfPosYears + ' of ' + m.fcfYearsData + ' yrs positive' : '—', 'All positive', m.fcfYearsData >= 3 ? m.fcfPosYears === m.fcfYearsData : null);
  s.chk('F', 'Dividend', F.pct(m.divYield), '> 0 (income in slow growth)', isNum(m.divYield) ? m.divYield > 0 : (m.years ? m.divYears > 0 : null));
  s.chk('T', 'Beta vs S&P 500', F.num(m.beta), '≤ 1.0', test(m.beta, x => x <= 1));
  s.chk('T', 'Volatility (annualized)', F.pct(m.volAnn, 0), '≤ 30%', test(m.volAnn, x => x <= 0.3));
  const peers = (ctx.all || []).filter(o => o !== m && o._rets);
  const cs = peers.map(o => pairStats(m._rets || {}, o._rets).corr).filter(isNum), ac = cs.length ? avg(cs) : null;
  s.chk('T', 'Correlation with your other stocks', isNum(ac) ? F.num(ac) + ' avg vs ' + peers.length : 'Add 2+ tickers', '≤ 0.5 (a true diversifier)', test(ac, x => x <= 0.5));
  const sc = s.score() ?? 0, r = sc >= 0.75 ? 'Buy' : sc >= 0.5 ? 'Hold' : 'Sell';
  const sum = r === 'Buy' ? 'Resilient across growth and inflation regimes (' + s.pc() + '): low leverage, steady cash flows, below-market risk.' : r === 'Hold' ? 'Partly All-Weather (' + s.pc() + '). Size it smaller. Weak spots: ' + weak(s, 2, 'none major') + '.' : 'Fragile in Dalio\'s terms. Weak spots: ' + weak(s, 3, 'several') + '.';
  return done(s, r, sum,
    ['You need a steadier holding: low beta and stable cash flows balance a growth-heavy portfolio.', 'Size it by risk: lower-volatility stocks get bigger weights (see risk-parity weights above).'],
    ['Debt rises above 0.5× equity or margins start swinging widely.', 'It becomes highly correlated with what you already own, so it no longer diversifies.'],
    { caveat: 'Dalio builds whole portfolios balanced across growth and inflation regimes. This tab rates how well one stock fits that approach.' });
};

FW.simons = (m) => {
  const s = sheet(), dv = isNum(m.volAnn) ? m.volAnn / Math.sqrt(252) : null;
  const sig = [];
  const add = (label, value, rule, val, w) => { if (!isNum(val)) { s.chk('T', label, value, rule, null); return; } val = clamp(val, -1, 1); sig.push([val, w]); s.chk('T', label, value + ' · signal ' + (val >= 0 ? '+' : '') + val.toFixed(2), rule, val > 0.15 ? true : val < -0.15 ? false : null); };
  add('12-1 month momentum', F.pct(m.r12_1), 'Positive = bullish', isNum(m.r12_1) && m.volAnn ? m.r12_1 / m.volAnn : null, 0.35);
  add('5-day reversal', F.pct(m.r5), 'Recent dip = bullish', isNum(m.r5) && dv ? -m.r5 / (dv * Math.sqrt(5)) / 2 : null, 0.15);
  add('20-day mean reversion (z-score)', F.num(m.z20), 'Below −1.5 bullish, above +1.5 bearish', isNum(m.z20) ? -m.z20 / 2 : null, 0.2);
  add('RSI (14)', F.num(m.rsi, 0), '< 30 bullish, > 70 bearish', isNum(m.rsi) ? (m.rsi < 30 ? 1 : m.rsi > 70 ? -1 : (50 - m.rsi) / 40) : null, 0.15);
  add('Up/down volume (50 days)', F.num(m.udVol), '> 1.1 bullish, < 0.9 bearish', isNum(m.udVol) ? (m.udVol - 1) * 2 : null, 0.15);
  const W = sig.reduce((a, x) => a + x[1], 0), comp = W ? sig.reduce((a, x) => a + x[0] * x[1], 0) / W : null;
  s.info('T', 'Composite signal', isNum(comp) ? (comp >= 0 ? '+' : '') + comp.toFixed(2) : '—', 'Buy ≥ +0.25 · Sell ≤ −0.25');
  let r = 'N/A', sum = 'Not enough price history for the signals.';
  if (isNum(comp) && sig.length >= 3) { r = comp >= 0.25 ? 'Buy' : comp <= -0.25 ? 'Sell' : 'Hold'; sum = 'Composite quant signal of ' + (comp >= 0 ? '+' : '') + comp.toFixed(2) + ' (' + (r === 'Buy' ? 'net bullish' : r === 'Sell' ? 'net bearish' : 'no edge') + '). Renaissance-style trades last days to weeks, not years.'; }
  const sd20 = isNum(m.z20) && m.z20 !== 0 ? (m.price - m.sma20) / m.z20 : null;
  return done(s, r, sum,
    [isNum(sd20) && 'Price dips to about ' + F.usd(m.sma20 - 1.5 * Math.abs(sd20)) + ' (1.5 std. dev. below its 20-day mean) while 12-month momentum stays positive.'],
    [isNum(sd20) && 'Price stretches to about ' + F.usd(m.sma20 + 1.5 * Math.abs(sd20)) + ' (1.5 std. dev. above its 20-day mean), or 12-month momentum turns negative.', 'Never override the model: exit when the signal says so.'],
    { skipDataCheck: true, caveat: 'Renaissance\'s real models are secret. This is a simple illustration built from well-known public signals, not their system.' });
};

FW.thorp = (m, ctx) => {
  const s = sheet(), st = ctx.settings, er = m.price ? expRet(m, m.price, st) : { total: null };
  const edge = isNum(er.total) ? er.total - st.rf : null, sharpe = isNum(edge) && m.volAnn ? edge / m.volAnn : null;
  const kelly = isNum(edge) && m.volAnn ? edge / m.volAnn ** 2 : null;
  s.chk('F', 'Expected return (yield + growth + P/E drift)', isNum(er.total) ? F.pct(er.total) + ' = ' + F.pct(er.y) + ' + ' + F.pct(er.g) + ' + ' + F.pct(er.spec) : 'No earnings', '> risk-free ' + F.pct(st.rf), isNum(edge) ? edge > 0 : (isNum(m.epsTTM) ? false : null));
  s.chk('F', 'Edge over risk-free', F.pp(edge), '≥ +3 pts', test(edge, x => x >= 0.03));
  s.chk('T', 'Sharpe ratio (edge ÷ volatility)', F.num(sharpe), '≥ 0.30', test(sharpe, x => x >= 0.3));
  s.chk('T', 'Volatility (annualized)', F.pct(m.volAnn, 0), '≤ 40%', test(m.volAnn, x => x <= 0.4));
  s.chk('T', 'Worst drawdown (1 yr)', F.pct(m.maxDD, 0), 'Better than −35%', test(m.maxDD, x => x >= -0.35));
  const half = isNum(kelly) ? clamp(kelly / 2, 0, 0.25) : null;
  s.info('T', 'Kelly bet size', isNum(kelly) ? (kelly > 0 ? F.pct(Math.min(kelly, 5), 0) + ' full Kelly → ' + F.pct(half, 0) + ' suggested' : 'Zero: no edge') : '—', 'Half Kelly, capped at 25% for one stock');
  let r, sum;
  if (!isNum(edge)) { r = 'N/A'; sum = 'No positive earnings to estimate an edge.'; }
  else if (edge >= 0.03 && sharpe >= 0.3) { r = 'Buy'; sum = 'A measurable edge of ' + F.pp(edge) + ' over cash. Half-Kelly sizing suggests at most ' + F.pct(half, 0) + ' of a portfolio.'; }
  else if (edge > 0) { r = 'Hold'; sum = 'A small edge (' + F.pp(edge) + ') for the risk taken. Thorp would only bet small.'; }
  else { r = 'Sell'; sum = 'Expected return (' + F.pct(er.total) + ') is below the risk-free rate. No edge means no bet.'; }
  const pBuy = solvePrice(p => expRet(m, p, st).total, st.rf + 0.03, m.price), pSell = solvePrice(p => expRet(m, p, st).total, st.rf, m.price);
  return done(s, r, sum,
    [pBuy && !(edge >= 0.03) ? below(m.price, pBuy, 'expected return of risk-free + 3 pts') : edge >= 0.03 && !(sharpe >= 0.3) ? 'The edge is there, but volatility is too high. Buy if the Sharpe ratio reaches 0.3 (calmer trading or a lower price).' : edge >= 0.03 ? 'Edge and Sharpe pass now. Size it at or below the half-Kelly amount.' : 'Expected return rises to risk-free + 3 pts through faster growth or a lower price.'],
    [pSell && above(m.price, pSell, 'expected return no better than the risk-free rate'), 'Never bet more than the Kelly fraction: overbetting ruins even a winning edge.'],
    { caveat: 'Thorp\'s real edge came from hedged arbitrage (warrants, convertibles vs stock), which needs options data. This tab applies his edge-and-bet-size discipline.' });
};

FW.greenblatt = (m, ctx) => {
  const s = sheet();
  if (/financ|bank|insur|utilit/i.test(m.sector + ' ' + m.industry)) {
    s.info('F', 'Sector', m.sector || m.industry, 'Magic Formula excludes financials and utilities');
    return done(s, 'N/A', 'Greenblatt\'s Magic Formula excludes financials and utilities, whose EBIT and capital don\'t compare.', [], [], { skipDataCheck: true });
  }
  s.chk('F', 'Earnings yield (EBIT ÷ EV)', F.pct(m.ey), '≥ 8% (Hold ≥ 5%)', test(m.ey, x => x >= 0.08));
  s.chk('F', 'Return on capital', F.pct(m.roc), '≥ 25% (Hold ≥ 15%)', test(m.roc, x => x >= 0.25));
  s.chk('F', 'Operating profit (EBIT)', F.big(m.ebit), 'Positive', test(m.ebit, x => x > 0));
  const pool = (ctx.all || []).filter(o => isNum(o.ey) && isNum(o.roc) && !/financ|bank|insur|utilit/i.test(o.sector + ' ' + o.industry));
  if (pool.length >= 2 && isNum(m.ey) && isNum(m.roc)) {
    const rk = (k) => o => pool.filter(p => p[k] > o[k]).length + 1, comb = o => rk('ey')(o) + rk('roc')(o);
    const pos = pool.filter(o => comb(o) < comb(m)).length + 1;
    s.info('F', 'Rank in your list', '#' + pos + ' of ' + pool.length, 'Combined earnings-yield + ROC rank');
  }
  let r, sum;
  if (m.ey >= 0.08 && m.roc >= 0.25) { r = 'Buy'; sum = 'A "good company at a cheap price": ' + F.pct(m.ey) + ' earnings yield and ' + F.pct(m.roc) + ' return on capital.'; }
  else if (m.ey >= 0.05 && m.roc >= 0.15) { r = 'Hold'; sum = 'Decent on both measures, short of the Magic Formula\'s top tier.'; }
  else { r = 'Sell'; const why = [isNum(m.ey) && m.ey < 0.05 && 'too expensive (earnings yield ' + F.pct(m.ey) + ')', isNum(m.roc) && m.roc < 0.15 && 'low return on capital (' + F.pct(m.roc) + ')', !(m.ebit > 0) && 'no operating profit'].filter(Boolean); sum = 'Doesn\'t screen: ' + (why.join(' and ') || 'falls short on earnings yield or return on capital') + '.'; }
  const pB = m.ebit > 0 ? pxFromEV(m, m.ebit / 0.08) : null, pS = m.ebit > 0 ? pxFromEV(m, m.ebit / 0.05) : null;
  return done(s, r, sum,
    [pB > 0 && m.roc >= 0.25 && below(m.price, pB, '8% earnings yield'), m.roc < 0.25 && 'Return on capital rises above 25%.', 'Special situations also qualify: spin-offs, restructurings, post-bankruptcy stocks.'],
    ['Hold about a year, then re-run the screen and replace it if it no longer ranks near the top.', pS > 0 && above(m.price, pS, 'earnings yield under 5%')]);
};

FW.icahn = (m) => {
  const s = sheet();
  s.chk('F', 'Cheap vs assets or earnings', 'P/B ' + (m.negEquity ? 'neg.' : F.x(m.pb, 2)) + ' · EV/EBIT ' + F.x(m.evEbit), 'P/B ≤ 1.5× or EV/EBIT ≤ 10×', isNum(m.pb) || isNum(m.evEbit) ? (m.pb <= 1.5 || m.evEbit <= 10) : null);
  s.chk('T', 'Underperformed S&P 500 (1 yr)', F.pp(m.rel1y, 0), '≤ −10 pts', test(m.rel1y, x => x <= -0.1));
  const cashPct = div(m.cash, m.mcap);
  s.chk('F', 'Cash / cash-flow firepower', 'Cash ' + F.pct(cashPct, 0) + ' of mkt cap · FCF yield ' + F.pct(m.fcfYield), 'Cash ≥ 15% or FCF yield ≥ 7%', isNum(cashPct) || isNum(m.fcfYield) ? (cashPct >= 0.15 || m.fcfYield >= 0.07) : null);
  s.chk('F', 'Under-earning (room to fix)', 'ROE ' + F.pct(m.roe) + ' · op margin ' + F.pct(m.opMargin) + ' vs peak ' + F.pct(m.opMarginMax), 'ROE ≤ 10% or margin 3+ pts below peak', isNum(m.roe) || isNum(m.opMargin) ? (m.roe <= 0.1 || (isNum(m.opMarginMax) && m.opMargin <= m.opMarginMax - 0.03)) : null);
  s.chk('F', 'Leverage', deLabel(m), 'D/E ≤ 1.5×', deTest(m, 1.5));
  const p = s.passed(), e = s.evaluated();
  const r = e && p / e >= 0.8 ? 'Buy' : e && p / e >= 0.6 ? 'Hold' : 'Sell';
  const sum = r === 'Buy' ? 'Looks like an activist target: undervalued, lagging, with cash and fixable underperformance.' : r === 'Hold' ? 'Some activist ingredients (' + s.pc() + '), but not a clear target.' : 'Little hidden value for an activist to unlock (' + s.pc() + ').';
  return done(s, r, sum,
    [m.bvps && below(m.price, m.bvps * 1.5, '1.5× book value'), 'An activist (or you) can see a catalyst: buyback, asset sale, spin-off or board change.'],
    ['The value is unlocked: a sale, buyback or breakup is announced and priced in.', m.bvps && above(m.price, m.bvps * 2.5, '2.5× book: the discount is gone')],
    { caveat: 'Icahn buys big stakes and forces change. A Buy here means "attractive target", which pays off only if a catalyst arrives.' });
};

FW.bogle = (m, ctx) => {
  const s = sheet(), st = ctx.settings, er = m.price ? expRet(m, m.price, st) : { total: null };
  s.chk('F', 'Investment return (yield + growth)', isNum(er.y) ? F.pct(er.y + er.g) + ' = ' + F.pct(er.y) + ' + ' + F.pct(er.g) : '—', '≥ market ' + F.pct(st.mktRet), isNum(er.y) ? er.y + er.g >= st.mktRet : null);
  s.chk('F', 'Speculative return (P/E drift to ' + st.mktPE + '×)', F.pct(er.spec) + '/yr', '≥ −2%/yr', test(er.spec, x => x >= -0.02));
  s.info('F', 'Total expected return (10 yrs)', F.pct(er.total) + '/yr', 'vs ' + F.pct(st.mktRet) + ' for a total-market index fund');
  s.info('F', 'Diversification', '1 company', 'An index fund holds ~4,000 at ~0.03% a year');
  let r, sum;
  if (!isNum(er.total)) { r = 'N/A'; sum = 'No earnings to estimate a return. Bogle would say: buy the index.'; }
  else if (er.total >= st.mktRet) { r = 'Hold'; sum = 'Expected ' + F.pct(er.total) + '/yr vs ' + F.pct(st.mktRet) + ' for the market. It might keep pace, but Bogle would still own the whole market instead.'; }
  else { r = 'Sell'; sum = 'Expected ' + F.pct(er.total) + '/yr, below the market\'s ' + F.pct(st.mktRet) + ', with far more risk. The index wins.'; }
  const pS = solvePrice(p => expRet(m, p, st).total, st.mktRet, m.price);
  return done(s, r, sum,
    ['Bogle never rates a single stock a Buy. His Buy is a low-cost total-market index fund.'],
    [pS && above(m.price, pS, 'expected return below the market\'s ' + F.pct(st.mktRet)), 'Any time costs, taxes or trading eat into returns. "Don\'t look for the needle, buy the haystack."'],
    { skipDataCheck: true });
};

const INVESTORS = [
  { id: 'graham', name: 'Benjamin Graham', short: 'Graham', style: 'Value', blurb: 'Buy only with a margin of safety: a strong balance sheet, steady earnings and dividends, and a low price versus earnings and assets.' },
  { id: 'buffett', name: 'Warren Buffett', short: 'Buffett', style: 'Value', blurb: 'Wonderful businesses with durable moats, high returns on equity and little debt, bought below intrinsic value.' },
  { id: 'munger', name: 'Charlie Munger', short: 'Munger', style: 'Value', blurb: 'Quality first: high returns on capital, pricing power and cash generation. Pay a fair price, then sit. Invert to find what could go wrong.' },
  { id: 'klarman', name: 'Seth Klarman', short: 'Klarman', style: 'Value', blurb: 'Absolute value: a 30% discount to conservative earnings power, a balance sheet that survives, ideally created by forced sellers.' },
  { id: 'schloss', name: 'Walter Schloss', short: 'Schloss', style: 'Value', blurb: 'Cheap, ignored and safe: below book value, near its lows, little debt, a long record.' },
  { id: 'lynch', name: 'Peter Lynch', short: 'Lynch', style: 'Growth', blurb: 'Put the company in one of six categories, then pay no more than its growth rate (PEG ≤ 1) with a clean balance sheet.' },
  { id: 'fisher', name: 'Philip Fisher', short: 'Fisher', style: 'Growth', blurb: 'Outstanding companies with years of sales growth, R&D, strong margins and no dilution, verified by scuttlebutt and held for decades.' },
  { id: 'templeton', name: 'John Templeton', short: 'Templeton', style: 'Contrarian', blurb: 'Buy at the point of maximum pessimism, judging the price against earnings five years out.' },
  { id: 'oneil', name: 'William J. O\'Neil', short: 'O\'Neil', style: 'Growth-momentum', blurb: 'CAN SLIM: explosive earnings, new highs, heavy buying, market leadership, a healthy market. Buy breakouts, cut losses at 7–8%.' },
  { id: 'livermore', name: 'Jesse Livermore', short: 'Livermore', style: 'Trader', blurb: 'Trade with the line of least resistance through pivotal points on volume, confirmed by sister stocks. Cut losses at 10%.' },
  { id: 'ptj', name: 'Paul Tudor Jones', short: 'PTJ', style: 'Trader', blurb: 'The 200-day moving average decides. Play defense below it, and only take trades with 5-to-1 reward to risk.' },
  { id: 'soros', name: 'George Soros', short: 'Soros', style: 'Macro', blurb: 'Reflexivity: ride a boom while reality confirms the story, and bet against it when perception runs too far ahead.' },
  { id: 'druck', name: 'Stanley Druckenmiller', short: 'Druck', style: 'Macro', blurb: 'Liquidity drives markets. Watch the Fed and the market\'s trend, then concentrate in leaders with accelerating earnings.' },
  { id: 'dalio', name: 'Ray Dalio', short: 'Dalio', style: 'Macro', blurb: 'All Weather: resilient, low-leverage, low-volatility holdings that don\'t move together, sized by risk.' },
  { id: 'simons', name: 'Jim Simons', short: 'Simons', style: 'Quant', blurb: 'No stories. Statistical signals (momentum, mean reversion, volume) combined into a single score.' },
  { id: 'thorp', name: 'Ed Thorp', short: 'Thorp', style: 'Quant', blurb: 'Bet only with a measurable edge, and size every bet with the Kelly criterion.' },
  { id: 'greenblatt', name: 'Joel Greenblatt', short: 'Greenblatt', style: 'Special situations', blurb: 'Magic Formula: rank on earnings yield and return on capital, buy the best combination, rebalance yearly.' },
  { id: 'icahn', name: 'Carl Icahn', short: 'Icahn', style: 'Activist', blurb: 'Undervalued, underperforming companies with cash and fixable problems: value an activist can unlock.' },
  { id: 'bogle', name: 'John Bogle', short: 'Bogle', style: 'Passive', blurb: 'Expected return = dividend yield + earnings growth + change in P/E. Usually the answer is: buy the index.' }
];

function analyzeAll(stocks, bench, settings) {
  const st = Object.assign({}, DEFAULTS, settings || {});
  const market = computeMarket(bench);
  const all = stocks.map(d => compute(d, market));
  const ctx = { settings: st, all, market };
  const results = all.map(m => {
    const out = {};
    for (const inv of INVESTORS) {
      try { out[inv.id] = FW[inv.id](m, ctx); }
      catch (e) { out[inv.id] = { rating: 'N/A', summary: 'Could not evaluate: ' + e.message, checks: [], buyIf: [], sellIf: [] }; }
    }
    const tally = { Buy: 0, Hold: 0, Sell: 0, 'N/A': 0 };
    for (const k in out) tally[out[k].rating]++;
    return { m, r: out, tally };
  });
  return { market, results, settings: st };
}

const api = { analyzeAll, compute, computeMarket, INVESTORS, DEFAULTS, F, isNum };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Lens = api;
})(typeof self !== 'undefined' ? self : this);
