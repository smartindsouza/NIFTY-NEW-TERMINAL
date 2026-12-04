// Run: npx tsx src/lib/candleSync.test.ts
import assert from 'node:assert/strict';
import { putClosed, closedBarFixes, lastGridStart, type Bar } from './candleSync';

let n = 0; const ok = (m: string) => { n++; console.log('  ok  ' + m); };
const B = (t: number, o: number, h: number, l: number, c: number, v?: number): Bar => ({ time: t, open: o, high: h, low: l, close: c, ...(v != null ? { volume: v } : {}) });

// putClosed: order and one per time, whatever order they come in
{ const a: Bar[] = [];
  for (const t of [60, 120, 180]) putClosed(a, B(t, 1, 2, 0, 1));
  putClosed(a, B(120, 9, 9, 9, 9));          // a corrected copy of 120
  putClosed(a, B(30, 1, 1, 1, 1));           // an older one, late
  putClosed(a, B(240, 1, 1, 1, 1));
  assert.deepEqual(a.map((x) => x.time), [30, 60, 120, 180, 240]); assert.equal(a[2].open, 9);
  putClosed(a, B(120, 5, 5, 5, 5), 600, false); assert.equal(a[2].open, 9, 'a live copy does not undo the server\'s');
  const c: Bar[] = []; for (let t = 0; t < 10; t++) putClosed(c, B(t, 1, 1, 1, 1), 4);
  assert.deepEqual(c.map((x) => x.time), [6, 7, 8, 9]);
  ok('finished candles stay in time order, one per time, and the oldest go past the cap'); }

// closedBarFixes: what a tick-built candle gets wrong, and what is left alone
{ const chart = new Map<number, Bar>();
  // 10:00 drawn from history: exactly the server's
  chart.set(600, B(600, 100, 102, 99, 101, 500));
  // 10:01 drawn from ticks: opened at the previous close (101) with that close in its low, no volume
  chart.set(660, B(660, 101, 103, 100.5, 102.5));
  // 10:02 drawn from ticks, a late price missing from its high
  chart.set(720, B(720, 102.6, 103.2, 102, 102.9, 300));
  // 10:03 has a wick from a bad price
  chart.set(780, B(780, 103, 109, 102.8, 103.1, 200));
  const server = [B(540, 99, 100, 98, 100, 100), B(600, 100, 102, 99, 101, 500), B(660, 101.4, 103, 100.9, 102.5, 400),
    B(720, 102.6, 103.6, 102, 102.9, 300), B(780, 103, 103.4, 102.8, 103.1, 200), B(840, 103, 104, 103, 103.5, 250)];
  const r = closedBarFixes(server, chart, 600);
  assert.deepEqual(r.fixes.map((f) => f.time), [660, 720, 780]);
  assert.deepEqual(r.missing, [840]);
  assert.equal(r.fixes[0].open, 101.4); assert.equal(r.fixes[0].low, 100.9); assert.equal(r.fixes[0].volume, 400);
  assert.equal(r.fixes[2].high, 103.4, 'the wick that should not be there goes');
  assert.match(r.detail, /o 101>101\.4 l 100\.5>100\.9 v; .* h 103\.2>103\.6; .* h 109>103\.4$/);
  ok(`a wrong open, a missing wick, a phantom wick and missing volume are all rewritten (${r.detail}); a candle not drawn is a hole`); }

// left alone: equal candles, candles before the chart's first, broken server candles
{ const chart = new Map<number, Bar>([[600, B(600, 100, 102, 99, 101, 500)], [660, B(660, 101, 102, 100, 101.5, 0)]]);
  const server = [B(540, 1, 1, 1, 1), B(600, 100.0004, 102, 99, 101, 500), B(660, 101, 102, 100, 101.5, 0), B(720, NaN, 1, 1, 1), B(780, 5, 4, 6, 5)];
  const r = closedBarFixes(server, chart, 600);
  assert.deepEqual(r.fixes, []); assert.deepEqual(r.missing, []);
  ok('the same candles, older ones, a server candle with no volume to give, and broken server candles: nothing is written'); }

// lastGridStart: on the grid for every timeframe
{ const open = 9 * 3600 + 15 * 60, end = 15 * 3600 + 40 * 60;
  const at = (min: number) => { const s = lastGridStart(open, end, min * 60); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`; };
  assert.equal(at(1), '15:39'); assert.equal(at(3), '15:39'); assert.equal(at(5), '15:35'); assert.equal(at(10), '15:35');
  assert.equal(at(15), '15:30'); assert.equal(at(30), '15:15'); assert.equal(at(60), '15:15'); assert.equal(at(240), '13:15');
  ok('the last candle of the day starts on the grid: 4 Hour 13:15, 1 Hour 15:15, 30 Min 15:15 (not 11:40, 14:40, 15:10)'); }

console.log(`\ncandleSync: all checks passed (${n})`);
