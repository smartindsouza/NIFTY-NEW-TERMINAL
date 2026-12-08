// Run: npx tsx src/indicators/patternWatch.test.ts
import assert from 'node:assert/strict';
import { patternWatch, type PwBar } from './patternWatch';

let n = 0; const ok = (m: string) => { n++; console.log('  ok  ' + m); };
const day0 = Date.parse('2026-12-08T09:15:00+05:30') / 1000;
// a 1-minute day from a list of closes; each candle opens at the last close
const day = (closes: number[], wick = 1): PwBar[] => closes.map((c, i) => {
  const o = i ? closes[i - 1] : c;
  return { time: day0 + i * 60, open: o, high: Math.max(o, c) + wick, low: Math.min(o, c) - wick, close: c };
});
const path = (...legs: [number, number][]) => { const out: number[] = [legs[0][0]]; for (const [to, steps] of legs) { const from = out[out.length - 1]; for (let s = 1; s <= steps; s++) out.push(from + (to - from) * s / steps); } return out; };

// a double top: up, down, up to the same high, down through the neckline
{ const cl = path([100, 1], [130, 12], [112, 9], [130, 9], [100, 14], [95, 6]);
  const sig = patternWatch(day(cl), 1);
  const s = sig.find((g) => g.pattern === 'double top');
  assert.ok(s, JSON.stringify(sig)); assert.equal(s.side, 'sell');
  const scanMin = Math.round((s.scanAt - day0) / 60) + 15;   // minutes after 9:00
  assert.equal(scanMin % 10, 0, 'reported on a 10-minute look');
  assert.ok(s.scanAt >= s.time + 60 && s.scanAt - (s.time + 60) < 600, 'within 10 minutes of its candle closing');
  ok(`a double top gives a sell on the candle closing through the neckline, reported at ${new Date((s.scanAt + 19800) * 1000).toISOString().slice(11, 16)}`); }

// its mirror
{ const cl = path([130, 1], [100, 12], [118, 9], [100, 9], [130, 14], [135, 6]);
  const s = patternWatch(day(cl), 1).find((g) => g.pattern === 'double bottom');
  assert.ok(s); assert.equal(s.side, 'buy'); ok('a double bottom gives a buy'); }

// at most one signal per 10-minute look, and none after 3:30 PM or before 9:20
{ const cl: number[] = []; for (let i = 0; i < 380; i++) cl.push(100 + 10 * Math.sin(i / 4) + (i % 7) * 0.8);
  const sig = patternWatch(day(cl), 1);
  const scans = sig.map((g) => g.scanAt);
  assert.equal(new Set(scans).size, scans.length, 'one per look');
  for (const g of sig) { const sod = (g.scanAt + 19800) % 86400; assert.ok(sod >= 9 * 3600 + 20 * 60 && sod <= 15 * 3600 + 30 * 60); }
  ok(`a choppy day: ${sig.length} signals, never two in one look, all between 9:20 AM and 3:30 PM`); }

// a quiet trend gives nothing
{ const cl = path([100, 1], [140, 120]);
  assert.deepEqual(patternWatch(day(cl, 0.2), 1).filter((g) => g.pattern !== 'breakout'), []);
  ok('a steady climb gives no reversal signal'); }

console.log(`\npatternWatch: all checks passed (${n})`);
