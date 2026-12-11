import assert from 'node:assert/strict';
import { cuesFromSnapshot, recentCues } from './market_snapshot';
import { cueVerdict } from '../src/components/TodaysBiasCard';
// Figures shaped like the 11 Dec 2026 snapshot.
const body = {
  session_valid: true, as_of: '2026-12-11T09:32:10+05:30',
  nifty: { prev_day: { close: 25719 }, today_5m: [{ t: '2026-12-11T09:15:00+05:30', o: 25590 }] },
  gift_nifty: { ltp: 25760, prev_close: 25600, price_at_0915: 25650, price_at_0915_time: '2026-12-11T09:15:00+05:30', price_at_prev_nse_close: 25737, overnight_high: 25790, overnight_low: 25605 },
  global_indices: { US30: { change_pct: -2.82, last_trade_ist: '2026-12-11T02:30:00+05:30' }, US500: { change_pct: -2.7 }, JAPAN225: { change_pct: -3.1 } },
};
const c = cuesFromSnapshot(body)!;
assert.equal(c.gift!.change_pts, -87);                 // from the 15:30 price, not GIFT's own prev_close
assert.equal(c.gift!.at_time, '2026-12-11T09:15:00+05:30');
assert.equal(c.nifty!.gap_pts, -129);
assert.deepEqual(c.markets.map(m => m.label), ['Dow', 'S&P 500', 'Nasdaq', 'Nikkei', 'Hang Seng', 'Shanghai']);
assert.equal(c.markets[0].change_pct, -2.82); assert.equal(c.markets[2].change_pct, null);
// Before 09:15: live GIFT price, no NIFTY gap yet.
const pre = cuesFromSnapshot({ ...body, nifty: { prev_day: { close: 25719 }, today_5m: [] }, gift_nifty: { ...body.gift_nifty, price_at_0915: null } })!;
assert.equal(pre.gift!.change_pts, 23); assert.equal(pre.nifty!.gap_pts, null);
assert.equal(cuesFromSnapshot({ session_valid: false }), null);
assert.equal(recentCues('2026-12-11'), null);          // nothing fetched yet in this process
assert.equal(cueVerdict(-87, -129), 'NIFTY opened 42 pts weaker than GIFT said — sellers early.');
assert.equal(cueVerdict(-87, -80), 'NIFTY opened in line with GIFT.');
assert.equal(cueVerdict(10, 60), 'NIFTY opened 50 pts stronger than GIFT said — buyers early.');
assert.equal(cueVerdict(null, 5), null);
console.log('bias cues: all checks passed');
