/* Fictional demo companies so the tool can be previewed without a data connection. */
(function (root) {
'use strict';
function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function tradingDays(end, count) {
  const out = []; const d = new Date(end + 'T12:00:00Z');
  while (out.length < count) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() - 1); }
  return out.reverse();
}
function pricePath(r, days, finalPrice, legs, vol, baseVol) {
  const N = days.length, raw = [1]; let seg = 0;
  for (let i = 1; i < N; i++) {
    while (seg < legs.length - 1 && i / N > legs[seg][0]) seg++;
    const mu = legs[seg][1] / 252, sig = vol / Math.sqrt(252);
    raw.push(raw[i - 1] * Math.exp(mu - sig * sig / 2 + sig * gauss(r)));
  }
  const k = finalPrice / raw[N - 1];
  return days.map((d, i) => {
    const c = raw[i] * k, sp = c * vol / Math.sqrt(252) * (0.6 + r());
    const ch = i ? Math.abs(raw[i] / raw[i - 1] - 1) : 0;
    return { d, c: +c.toFixed(2), h: +(c + sp * r()).toFixed(2), l: +(c - sp * r()).toFixed(2), v: Math.round(baseVol * (0.7 + 0.6 * r()) * (1 + ch * 25)) };
  });
}
const P = [
  { ticker: 'DEMO-GROW', name: 'Sample Growth Co.', sector: 'Technology', industry: 'Software', seed: 11, rev0: 2.1e9, g: 0.22, gm: 0.72, om0: 0.17, om1: 0.31, rnd: 0.14, de: 0.05, cash: 0.45, pay: 0, sh0: 3.1e8, shG: -0.006, inv: 0.02, pe: 33, legs: [[0.45, 0.15], [0.75, -0.1], [1, 0.9]], vol: 0.3, bv: 2.4e6 },
  { ticker: 'DEMO-VALU', name: 'Sample Value Co.', sector: 'Consumer Defensive', industry: 'Packaged Foods', seed: 23, rev0: 1.15e10, g: 0.035, gm: 0.39, om0: 0.17, om1: 0.165, rnd: 0.012, de: 0.42, cash: 0.06, pay: 0.55, sh0: 8.2e8, shG: -0.012, inv: 0.11, pe: 12.2, legs: [[0.5, 0.08], [1, -0.18]], vol: 0.17, bv: 3.1e6 },
  { ticker: 'DEMO-CYCL', name: 'Sample Cyclical Co.', sector: 'Basic Materials', industry: 'Steel', seed: 37, rev0: 6.2e9, g: 0.04, gm: 0.17, om0: 0.05, om1: 0.15, rnd: 0, de: 0.28, cash: 0.12, pay: 0.15, sh0: 2.6e8, shG: -0.02, inv: 0.2, pe: 7.4, cyc: true, legs: [[0.6, 0.25], [1, 0.05]], vol: 0.38, bv: 4.0e6, eq: 0.35 }
];
function build(p, days) {
  const r = rng(p.seed), annual = []; let equity = p.rev0 * (p.eq || 0.9), shares = p.sh0;
  for (let i = 0; i < 10; i++) {
    const cyc = p.cyc ? 1 + 0.22 * Math.sin(i * 1.25 + 0.4) : 1;
    const rev = p.rev0 * (1 + p.g) ** i * cyc * (1 + 0.02 * gauss(r));
    const om = p.cyc ? Math.max(0.01, p.om0 + (p.om1 - p.om0) * (cyc - 0.78) / 0.44 + (i === 9 ? 0.03 : 0)) : p.om0 + (p.om1 - p.om0) * i / 9 + 0.006 * gauss(r);
    const oi = rev * om, ni = oi * 0.78 - equity * p.de * 0.045 * 0.79;
    shares *= 1 + p.shG; const div = Math.max(0, ni * p.pay);
    equity += ni - div - (p.shG < 0 ? -p.shG * equity * 0.6 : 0);
    const debt = equity * p.de, cash = rev * p.cash, cl = rev * 0.17, ca = rev * (0.22 + p.inv) + cash;
    annual.push({ fy: String(2016 + i), revenue: rev, grossProfit: rev * p.gm, operatingIncome: oi, netIncome: ni, eps: ni / shares, rnd: rev * p.rnd,
      da: rev * 0.045, capex: rev * (p.cyc ? 0.07 : 0.04), ocf: ni + rev * 0.05, dividendsPaid: div, dps: div / shares, shares,
      totalAssets: equity + debt + cl + rev * 0.1, totalLiabilities: debt + cl + rev * 0.1, currentAssets: ca, currentLiabilities: cl,
      cash, totalDebt: debt, equity, inventory: rev * p.inv * (i === 9 && p.cyc ? 1.18 : 1), netPPE: rev * (p.cyc ? 0.7 : 0.25) });
  }
  annual.reverse();
  const a0 = annual[0], quarterly = [];
  for (let j = 0; j < 8; j++) {
    const f = (1 + p.g) ** (0.75 - j / 4) * (p.cyc ? 1 + 0.04 * (4 - j) / 4 : 1);
    quarterly.push({ period: ['2026-09-30', '2026-06-30', '2026-03-31', '2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31'][j],
      revenue: a0.revenue / 4 * f, operatingIncome: a0.operatingIncome / 4 * f * (1 + (p.g > 0.15 ? 0.05 * (4 - j) / 4 : 0)), netIncome: a0.netIncome / 4 * f, eps: a0.eps / 4 * f * (1 + (p.g > 0.15 ? 0.06 * (4 - j) / 4 : 0)) });
  }
  const ttm = quarterly.slice(0, 4).reduce((s, q) => s + q.eps, 0);
  const prices = pricePath(r, days, ttm * p.pe, p.legs, p.vol, p.bv);
  const price = prices[prices.length - 1].c;
  return { ticker: p.ticker, name: p.name, sector: p.sector, industry: p.industry, price, shares: a0.shares, marketCap: price * a0.shares,
    annual, quarterly, prices, insider: { buys: p.ticker === 'DEMO-VALU' ? 4 : 1, sells: p.ticker === 'DEMO-GROW' ? 9 : 2, window: '6 mo' },
    institutional: { change: p.ticker === 'DEMO-VALU' ? -0.01 : 0.02, note: '50 largest 13F holders' }, source: 'Demo (fictional)', asOf: days[days.length - 1] };
}
function demo(end) {
  const days = tradingDays(end || new Date().toISOString().slice(0, 10), 560);
  const r = rng(5);
  return { stocks: P.map(p => build(p, days)), bench: pricePath(r, days, 672, [[0.5, 0.14], [0.85, 0.02], [1, 0.25]], 0.15, 7e7) };
}
const api = { demo, tickers: P.map(p => p.ticker) };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LensDemo = api;
})(typeof self !== 'undefined' ? self : this);
