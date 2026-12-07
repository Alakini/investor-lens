// Engine tests: run with `node --test tests/` (Node 18+).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const L = require('../web/engine.js');
const D = require('../web/demo.js');
const fx = JSON.parse(readFileSync(new URL('./fixtures/splt.json', import.meta.url)));

const BAD = /NaN|undefined|Infinity|\$null|null%|on \.|: \.|, \.|\(\)/;
const texts = r => JSON.stringify([r.summary, r.buyIf, r.sellIf, r.checks.map(c => [c.value, c.rule])]);

test('every framework rates the server-shaped record without errors', () => {
  const out = L.analyzeAll([fx.stock], fx.bench, {});
  const x = out.results[0];
  assert.equal(Object.keys(x.r).length, 19);
  for (const [id, r] of Object.entries(x.r)) {
    assert.ok(['Buy', 'Hold', 'Sell', 'N/A'].includes(r.rating), id);
    assert.ok(!/Could not evaluate/.test(r.summary), id + ': ' + r.summary);
    assert.ok(!BAD.test(texts(r)), id + ' has broken text');
    assert.ok(r.buyIf.length && r.sellIf.length, id + ' needs buy and sell conditions');
  }
  // the 10-year split-adjusted history reaches the value frameworks
  assert.equal(x.m.years, 10);
  assert.ok(Math.abs(x.m.epsCagrLong - ((2.0 / 1.2) ** (1 / 5) - 1)) < 1e-9);
  assert.notEqual(x.r.graham.rating, 'N/A');
  assert.ok(x.m.sma200 > 0 && x.m.rsi > 0 && x.m.rsi < 100);
});

test('Graham number, PEG and earnings yield use the textbook formulas', () => {
  const m = L.analyzeAll([fx.stock], fx.bench, {}).results[0].m;
  const r = L.analyzeAll([fx.stock], fx.bench, {}).results[0].r;
  const gnRow = r.graham.checks.find(c => c.label === 'Graham Number');
  const gn = Math.sqrt(22.5 * m.epsTTM * m.bvps);
  assert.equal(gnRow.value, L.F.usd(gn));
  const peg = r.lynch.checks.find(c => c.label.startsWith('PEG'));
  assert.ok(peg.value.startsWith((m.pe / (m.epsCagrLong * 100)).toFixed(2)));
  assert.ok(Math.abs(m.ey - m.ebit / (m.mcap + m.debt - m.cash)) < 1e-12);
});

test('TTM sums four consecutive quarters; a missing quarter falls back to annual', () => {
  const s = structuredClone(fx.stock);
  const full = L.compute(s, null);
  const q = s.quarterly.slice(0, 4).reduce((a, x) => a + x.eps, 0);
  assert.ok(Math.abs(full.epsTTM - q) < 1e-9);
  s.quarterly = s.quarterly.filter(x => x.period !== '2025-03-31');
  const gap = L.compute(s, null);
  assert.equal(gap.epsTTM, s.annual[0].eps);
});

test('RSI is 100 for a series that only rises', () => {
  const p = Array.from({ length: 300 }, (_, i) => ({ d: '2024-01-' + String(i).padStart(3, '0'), c: 10 + i, v: 1000 }));
  const m = L.compute({ ticker: 'UP', prices: p, annual: [], quarterly: [] }, null);
  assert.equal(m.rsi, 100);
});

test('randomized data never crashes or prints broken text', () => {
  const d = D.demo('2026-11-27'); let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const keys = ['revenue', 'grossProfit', 'operatingIncome', 'netIncome', 'eps', 'dps', 'shares', 'capex', 'ocf', 'cash', 'totalDebt', 'equity', 'inventory'];
  for (let t = 0; t < 150; t++) {
    const stocks = d.stocks.map(s => { const c = structuredClone(s);
      for (const a of c.annual.concat(c.quarterly)) for (const k of keys) if (k in a) { const x = rnd(); a[k] = x < 0.1 ? null : x < 0.2 ? -Math.abs(a[k]) : a[k] * (0.3 + rnd() * 2); }
      if (rnd() < 0.2) c.prices = c.prices.slice(-Math.floor(20 + rnd() * 300));
      return c; });
    for (const x of L.analyzeAll(stocks, rnd() < 0.2 ? [] : d.bench, {}).results)
      for (const [id, r] of Object.entries(x.r)) { assert.ok(!/Could not evaluate/.test(r.summary), id); assert.ok(!BAD.test(texts(r)), id); assert.ok(r.buyIf.length && r.sellIf.length, id + ' ' + r.rating + ' missing buy/sell conditions'); }
  }
});
