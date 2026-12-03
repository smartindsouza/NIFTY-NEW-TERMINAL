import assert from 'node:assert/strict';
import { missingClosedBars, shouldReloadForGaps, awayLongEnough, AWAY_RELOAD_MS } from './candleGaps';

const grid = (from: number, n: number, step = 300) => Array.from({ length: n }, (_, i) => from + i * step);

// a chart that has everything: nothing missing
{ const srv = grid(1000, 50); assert.deepEqual(missingClosedBars(srv, new Set(srv), srv[0]), []); }
// asleep for 20 candles: the chart has the first 25, then only the newest (opened by the first tick back)
{ const srv = grid(1000, 50); const ours = new Set([...srv.slice(0, 25)]);
  const gone = missingClosedBars(srv, ours, srv[0]);
  assert.equal(gone.length, 50 - 25 - 3, 'everything between, except the newest three left to the audit');
  assert.equal(gone[0], srv[25]); assert.equal(gone[gone.length - 1], srv[46]); }
// only the newest three are missing: that is the audit's, not a hole
{ const srv = grid(1000, 50); assert.deepEqual(missingClosedBars(srv, new Set(srv.slice(0, 47)), srv[0]), []); }
// one candle missing four back: a hole
{ const srv = grid(1000, 50); const ours = new Set(srv); ours.delete(srv[45]); assert.deepEqual(missingClosedBars(srv, ours, srv[0]), [srv[45]]); }
// the server's list reaches further back than the chart's: older candles are not expected
{ const srv = grid(1000, 50); const ours = new Set(srv.slice(30)); assert.deepEqual(missingClosedBars(srv, ours, srv[30]), []); }
// across the night: the server has no candles between yesterday's close and today's open, so nothing is missing
{ const y = grid(1000, 10), t = grid(1000 + 64800, 10); const srv = [...y, ...t]; assert.deepEqual(missingClosedBars(srv, new Set(srv), srv[0]), []); }
// looks back only so far
{ const srv = grid(1000, 400); const ours = new Set(srv); ours.delete(srv[10]); assert.deepEqual(missingClosedBars(srv, ours, srv[0]), []); ours.delete(srv[390]); assert.deepEqual(missingClosedBars(srv, ours, srv[0]), [srv[390]]); }
// an empty chart, or no first candle known: nothing to say
{ assert.deepEqual(missingClosedBars(grid(1000, 20), new Set(), Infinity), []); assert.deepEqual(missingClosedBars([], new Set([1]), 1), []); }

// reload once for a set of holes, never again for the same set, and not inside the cool-down
{ const a = shouldReloadForGaps([5, 6], '', 60000); assert.deepEqual(a, { reload: true, key: '5,6' });
  assert.equal(shouldReloadForGaps([5, 6], '5,6', 60000).reload, false, 'the same holes after a reload: a candle the chart never draws');
  assert.equal(shouldReloadForGaps([5, 6, 7], '5,6', 60000).reload, true, 'a new hole');
  assert.equal(shouldReloadForGaps([5, 6], '', 10000).reload, false, 'inside the cool-down');
  assert.deepEqual(shouldReloadForGaps([], '5,6', 60000), { reload: false, key: '' }, 'whole again: the memory is cleared'); }

// back after a break
{ const now = 10_000_000;
  assert.equal(awayLongEnough(now - AWAY_RELOAD_MS, now, 1e9), true);
  assert.equal(awayLongEnough(now - AWAY_RELOAD_MS + 1, now, 1e9), false, 'a glance at another app');
  assert.equal(awayLongEnough(0, now, 1e9), false, 'was never away');
  assert.equal(awayLongEnough(now - 3600000, now, 5000), false, 'just reloaded'); }

console.log('candleGaps: all checks passed');
