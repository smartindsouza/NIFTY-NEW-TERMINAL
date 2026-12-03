// The other timeframes' breakers and their names.   npx tsx src/indicators/breakerLiquidity.test.ts
import assert from 'node:assert/strict';
import { computeBreakersAndGrabs, standingBreakers, breakerName, tfWords, normaliseBlSettings, BL_DEFAULTS, BL_OTHER_TFS, BL_OTHER_MAX_EACH_SIDE, BL_FILTER_TFS, normaliseBlFilter, blWantsOther, blShowsOwn, blToggleTf, blFilterLabel, blFilterKey, type BlCandle } from './breakerLiquidity';

let n = 0; const ok = (name: string) => { n++; console.log('ok', name); };

assert.deepEqual([1, 3, 5, 15, 30, 60, 240, 1440, 10080, 43200].map((m) => tfWords(m)), ['1 Min', '3 Min', '5 Min', '15 Min', '30 Min', '1 Hour', '4 Hour', '1 Day', '1 Week', '1 Month']);
assert.equal(breakerName('bear', 15), 'Bear Breaker 15 Min'); assert.equal(breakerName('bull', '1440'), 'Bull Breaker 1 Day');   // his two examples, word for word
assert.equal(breakerName('bull', 'x'), 'Bull Breaker'); ok('names: "Bear Breaker 15 Min", "Bull Breaker 1 Day"');
assert.deepEqual([...BL_OTHER_TFS], [5, 15, 30, 60, 240, 1440]); ok('the other timeframes: 5, 15, 30 Min, 1 and 4 Hour, 1 Day');
assert.equal(normaliseBlSettings({ maxBreakers: 4 }).otherTimeframes, true); assert.equal(normaliseBlSettings({ otherTimeframes: false }).otherTimeframes, false); ok('on for settings saved before it existed; off stays off');
assert.equal(normaliseBlSettings(null).oneMinOnOthers, false); assert.equal(normaliseBlSettings({ maxBreakers: 4 }).oneMinOnOthers, false); assert.equal(normaliseBlSettings({ oneMinOnOthers: true }).oneMinOnOthers, true); assert.equal(breakerName('bear', 1), 'Bear Breaker 1 Min'); ok('1 Min on other charts: off by default, on only when he turns it on');

// A 15-minute series with a breaker in it: walk a random-ish path until the indicator finds standing ones.
const tf = 15, sec = tf * 60, t0 = 1_800_000_000 - (1_800_000_000 % sec);
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const cs: BlCandle[] = []; let p = 25000;
for (let i = 0; i < 900; i++) { const o = p, c = o + (rnd() - 0.5) * 60 + Math.sin(i / 23) * 9; cs.push({ time: t0 + i * sec, open: o, high: Math.max(o, c) + rnd() * 14, low: Math.min(o, c) - rnd() * 14, close: c }); p = c; }
const S = normaliseBlSettings({ ...BL_DEFAULTS, maxBreakers: 6 });
const end = cs[cs.length - 1].time + sec;
const all = computeBreakersAndGrabs(cs, { ...S, showInvalidated: true, maxBreakers: 30 }).breakers;
assert.ok(all.some((z) => z.endTime === null) && all.some((z) => z.endTime !== null), 'the series must hold both standing and broken breakers');
const st = standingBreakers(cs, tf, S, end);
assert.ok(st.length > 0); assert.ok(st.every((z) => z.endTime === null)); ok(`standing only: ${st.length} of the ${all.length} this series ever made`);
for (const d of ['bull', 'bear'] as const) assert.ok(st.filter((z) => z.dir === d).length <= BL_OTHER_MAX_EACH_SIDE); ok('at most three each side, however many the chart\'s own setting allows');
// the candle still forming is not used: with the clock mid-way through the last candle, that candle is left out
const mid = standingBreakers(cs, tf, S, cs[cs.length - 1].time + 60);
assert.deepEqual(mid, standingBreakers(cs.slice(0, -1), tf, S, end)); ok('a candle that has not closed is not used');
// a close through a standing zone ends it, on its own timeframe's close
const z = st[0]; const through = z.dir === 'bear' ? z.top + 50 : z.bottom - 50;
const after = [...cs, { time: end, open: cs[cs.length - 1].close, high: Math.max(cs[cs.length - 1].close, through) + 1, low: Math.min(cs[cs.length - 1].close, through) - 1, close: through }];
assert.ok(!standingBreakers(after, tf, S, end + sec).some((y) => y.obTime === z.obTime && y.dir === z.dir)); ok('a 15-minute close through a zone takes it off');
assert.deepEqual(standingBreakers(cs.slice(0, 5), tf, S, end), []); assert.deepEqual(standingBreakers([], tf, S, end), []); ok('too few candles: nothing, no error');
// 3 Dec: the desktop's list — one or several timeframes' breakers
{ const on = { otherTimeframes: true, oneMinOnOthers: false }, off = { otherTimeframes: false, oneMinOnOthers: false };
  assert.deepEqual([...BL_FILTER_TFS], [1, 5, 15, 30, 60, 240, 1440]);
  assert.deepEqual(normaliseBlFilter('60'), [60]); assert.deepEqual(normaliseBlFilter(1440), [1440]); assert.deepEqual(normaliseBlFilter('[60,15]'), [15, 60]); assert.deepEqual(normaliseBlFilter([5, '60', 3, 'x']), [5, 60]);
  assert.equal(normaliseBlFilter('all'), 'all'); assert.equal(normaliseBlFilter(null), 'all'); assert.equal(normaliseBlFilter('3'), 'all'); assert.equal(normaliseBlFilter('[]'), 'all'); assert.equal(normaliseBlFilter('[bad'), 'all'); ok('saved choices read back: one, several, old single numbers; anything else is All');
  assert.equal(blFilterKey('all'), 'all'); assert.equal(blFilterKey([15, 60]), '[15,60]'); assert.deepEqual(normaliseBlFilter(blFilterKey([15, 60])), [15, 60]); ok('saved form round-trips');
  assert.deepEqual(blToggleTf('all', 60), [60]); assert.deepEqual(blToggleTf([60], 15), [15, 60]); assert.deepEqual(blToggleTf([15, 60], 15), [60]); assert.equal(blToggleTf([60], 60), 'all'); ok('ticking adds, unticking removes, the last one off is All');
  assert.equal(blFilterLabel('all'), 'All timeframes'); assert.equal(blFilterLabel([60]), '1 Hour only'); assert.equal(blFilterLabel([15, 60, 1440]), '15 Min + 1 Hour + 1 Day'); ok('the label says what is ticked');
  assert.deepEqual(BL_FILTER_TFS.filter((tf) => blWantsOther('all', tf, 15, on)), [5, 30, 60, 240, 1440]); assert.equal(blShowsOwn('all', 15), true);
  assert.deepEqual(BL_FILTER_TFS.filter((tf) => blWantsOther('all', tf, 15, off)), []); ok('All timeframes draws what was drawn before, by his settings');
  assert.deepEqual(BL_FILTER_TFS.filter((tf) => blWantsOther([60], tf, 15, on)), [60]); assert.equal(blShowsOwn([60], 15), false); ok('1 Hour on a 15 Min chart: the 1 Hour ones only');
  assert.deepEqual(BL_FILTER_TFS.filter((tf) => blWantsOther([15, 60, 1440], tf, 15, off)), [60, 1440]); assert.equal(blShowsOwn([15, 60, 1440], 15), true); ok('15 Min + 1 Hour + 1 Day on a 15 Min chart: its own and those two, even with the setting off');
  assert.deepEqual(BL_FILTER_TFS.filter((tf) => blWantsOther([1, 5], tf, 3, on)), [1, 5]); assert.equal(blShowsOwn([1, 5], 3), false); ok('a 3 Min chart: picks still work'); }
console.log(`\n${n} passed`);
