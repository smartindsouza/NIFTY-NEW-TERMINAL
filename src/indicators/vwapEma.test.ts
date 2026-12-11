import assert from 'node:assert/strict';
import { calcEma, calcSessionVwap } from './vwapEma';
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
// EMA: SMA seed then k = 2/(p+1)
const c = [10, 11, 12, 13, 14].map((close, i) => ({ time: 1000 + i * 60, close }));
const e = calcEma(c, 3);
assert.equal(e.length, 3); near(e[0].value, 11); near(e[1].value, 13 * 0.5 + 11 * 0.5); near(e[2].value, 14 * 0.5 + 12 * 0.5);
assert.equal(e[0].time, c[2].time);
assert.deepEqual(calcEma(c, 6), []);
// VWAP resets at the IST day; 09:15 IST on two days
const d1 = Date.parse('2026-12-10T09:15:00+05:30') / 1000, d2 = Date.parse('2026-12-11T09:15:00+05:30') / 1000;
const k = [
  { time: d1, high: 12, low: 10, close: 11, volume: 100 },      // tp 11
  { time: d1 + 60, high: 15, low: 13, close: 14, volume: 300 }, // tp 14
  { time: d2, high: 21, low: 19, close: 20, volume: 50 },       // new day: tp 20
];
const w = calcSessionVwap(k);
near(w[0].value, 11); near(w[1].value, (11 * 100 + 14 * 300) / 400); near(w[2].value, 20);
// no volume: equal weight of typical price
const z = calcSessionVwap([{ time: d1, high: 12, low: 10, close: 11 }, { time: d1 + 60, high: 15, low: 13, close: 14 }]);
near(z[1].value, 12.5);
// ms times and ISO strings work too
near(calcSessionVwap([{ time: d1 * 1000, high: 2, low: 2, close: 2, volume: 1 }])[0].value, 2);
console.log('vwapEma: all checks passed');
