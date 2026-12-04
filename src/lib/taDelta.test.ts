import assert from 'node:assert/strict';
import { istMidnightSec, taSig, firstAtOrAfter, sliceTa, mergeTaDelta, isWholeTa } from './taDelta';

let n = 0; const ok = (m: string) => { n++; console.log('  ok  ' + m); };

// candles like the server's: ISO times, one a minute in market hours, over several days
const mk = (days: number, upto: string, seed = 1) => {
  const out: any[] = []; const end = Date.parse(upto);
  for (let d = days - 1; d >= 0; d--) {
    const day = new Date(end - d * 86400000).toISOString().slice(0, 10);
    for (let m = 0; m < 375; m++) {
      const t = Date.parse(`${day}T03:45:00.000Z`) + m * 60000; if (t > end) break;
      const p = 25000 + Math.sin((t / 60000 + seed) / 37) * 80 + (m % 7) * 0.05;
      out.push({ time: new Date(t).toISOString(), open: +p.toFixed(2), high: +(p + 3.15).toFixed(2), low: +(p - 2.85).toFixed(2), close: +(p + 0.6).toFixed(2), volume: 1000 + m, rsi14: 50 + (m % 9) });
    }
  }
  return out;
};
const full = (cs: any[], extra: any = {}) => ({ isMock: false, rsi: 55, timeframe: 1, instrument_token: '256265', spot: 25010, candles: cs, ...extra });
const same = (a: any[], b: any[]) => { assert.equal(a.length, b.length); for (let i = 0; i < a.length; i++) assert.deepEqual(a[i], b[i]); };

// the cut
assert.equal(istMidnightSec(Date.parse('2026-12-04T05:00:00Z')), Date.parse('2026-12-03T18:30:00Z') / 1000);
assert.equal(istMidnightSec(Date.parse('2026-12-03T18:30:00Z')), Date.parse('2026-12-03T18:30:00Z') / 1000);
assert.equal(istMidnightSec(Date.parse('2026-12-03T18:29:59Z')), Date.parse('2026-12-02T18:30:00Z') / 1000);
ok('the cut is midnight IST of the day');

{ const cs = mk(3, '2026-12-04T05:00:00.000Z');
  assert.equal(firstAtOrAfter(cs, '2026-12-04T03:45:00.000Z'), 750); assert.equal(firstAtOrAfter(cs, '2026-12-03T18:30:00.000Z'), 750);
  assert.equal(firstAtOrAfter(cs, '2020-01-01T00:00:00.000Z'), 0); assert.equal(firstAtOrAfter(cs, '2030-01-01T00:00:00.000Z'), cs.length);
  assert.equal(taSig(cs, 0), '0:0:0:0:0'); assert.notEqual(taSig(cs, 10), taSig(cs, 11));
  const cs2 = cs.map((c) => ({ ...c })); cs2[5].low -= 0.05; assert.notEqual(taSig(cs, 10), taSig(cs2, 10)); assert.equal(taSig(cs, 5), taSig(cs2, 5));
  ok('the fingerprint counts the candles and notices one price a paisa out'); }

// THE WHOLE POINT: a phone that keeps its list and asks only for today's part ends up with exactly the full list
{ const cut = istMidnightSec(Date.parse('2026-12-04T05:00:00Z'));
  const at = (iso: string) => full(mk(3, iso));
  // first load at 10:00, then polls through the morning
  let held: any = sliceTa(at('2026-12-04T04:30:00.000Z'), {});
  assert.equal(isWholeTa(held), true);
  for (const now of ['2026-12-04T04:30:15.000Z', '2026-12-04T04:31:00.000Z', '2026-12-04T05:00:00.000Z', '2026-12-04T07:42:00.000Z', '2026-12-04T09:59:00.000Z']) {
    const server = at(now); const resp = sliceTa(server, { since: cut });
    assert.ok(resp.candles.length <= 375, 'only today travels');
    const merged = mergeTaDelta(held, resp); assert.ok(merged, 'accepted at ' + now);
    same(merged!.candles, server.candles); assert.equal(merged!.spot, server.spot); assert.equal((merged as any).sig, undefined); assert.equal((merged as any).since, undefined);
    held = merged;
  }
  ok('five polls through a day: the kept list plus today\'s candles is the full list, candle for candle');
  // a candle of TODAY that the broker corrects is simply replaced
  const server = at('2026-12-04T09:59:00.000Z'); server.candles = server.candles.map((c: any) => ({ ...c })); server.candles[server.candles.length - 40].high += 12;
  const merged = mergeTaDelta(held, sliceTa(server, { since: cut })); same(merged!.candles, server.candles);
  ok('a corrected candle of today arrives with the next answer'); }

// what must be refused
{ const cut = istMidnightSec(Date.parse('2026-12-04T05:00:00Z'));
  const server = full(mk(3, '2026-12-04T05:00:00.000Z')); const resp = sliceTa(server, { since: cut });
  const held = () => full(server.candles.slice(0, 760).map((c: any) => ({ ...c })));
  assert.ok(mergeTaDelta(held(), resp));
  { const h = held(); h.candles.splice(300, 1); assert.equal(mergeTaDelta(h, resp), null); }
  { const h = held(); h.candles[200].close += 0.05; assert.equal(mergeTaDelta(h, resp), null); }
  { const h = held(); h.candles[200].open -= 1; assert.equal(mergeTaDelta(h, resp), null); }
  { const h = held(); h.candles = h.candles.slice(100); assert.equal(mergeTaDelta(h, resp), null); }                    // the phone holds a shorter list (a quick first copy)
  assert.equal(mergeTaDelta(null, resp), null); assert.equal(mergeTaDelta(held(), sliceTa(server, {})), null);            // a full answer is not a "since" answer
  assert.equal(mergeTaDelta(held(), { ...resp, sig: undefined }), null);
  ok('refused: a candle short, a price out, a shorter list, an answer of another kind'); }

// the server's window slides: the far end drops candles through the day
{ const cut = istMidnightSec(Date.parse('2026-12-04T05:00:00Z'));
  const all = mk(4, '2026-12-04T05:00:00.000Z');
  const held = full(all.slice(0, all.length - 30));                       // fetched half an hour ago
  const server = full(all.slice(30));                                     // thirty candles have since fallen off the far end
  const merged = mergeTaDelta(held, sliceTa(server, { since: cut })); assert.ok(merged); same(merged!.candles, server.candles);
  ok('the window moving on drops the same candles on the phone'); }

// before the open: nothing of today yet
{ const cut = istMidnightSec(Date.parse('2026-12-04T03:00:00Z'));
  const server = full(mk(2, '2026-12-03T10:00:00.000Z')); const resp = sliceTa(server, { since: cut });
  assert.equal(resp.candles.length, 0); const merged = mergeTaDelta(full(server.candles.slice()), resp); same(merged!.candles, server.candles);
  ok('before the open the answer is empty and the list stands'); }

// overnight: yesterday's list was last synced before yesterday's close
{ const cut = istMidnightSec(Date.parse('2026-12-04T05:00:00Z'));
  const server = full(mk(3, '2026-12-04T05:00:00.000Z'));
  const heldYesterdayNoon = full(mk(2, '2026-12-03T06:30:00.000Z'));
  assert.equal(mergeTaDelta(heldYesterdayNoon, sliceTa(server, { since: cut })), null);
  ok('a list left open overnight with yesterday unfinished is refused, not patched'); }

// the newest part only, and placeholder data
{ const server = full(mk(3, '2026-12-04T05:00:00.000Z'));
  const q = sliceTa(server, { bars: 500 }); assert.equal(q.candles.length, 500); assert.equal(q.total, server.candles.length); assert.equal(q.partial, true); assert.equal(isWholeTa(q), false);
  same(q.candles, server.candles.slice(-500));
  const all = sliceTa(server, { bars: 99999 }); assert.equal(all.candles.length, server.candles.length); assert.equal(isWholeTa(all), true);
  const mock = { isMock: true, candles: server.candles }; assert.equal(sliceTa(mock, { since: 5 }), mock);
  assert.equal(isWholeTa({ candles: [], partial: true }), false); assert.equal(isWholeTa({ candles: [1, 2] }), true);
  assert.equal(server.candles.length, mk(3, '2026-12-04T05:00:00.000Z').length, 'the server\'s own list is not changed by cutting');
  ok('the newest 500 for a first picture; placeholder data is never cut'); }

// daily candles are stamped at midnight IST: today's is in the answer
{ const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((d, i) => ({ time: new Date(Date.parse(d + 'T00:00:00+05:30')).toISOString(), open: 100 + i, high: 110 + i, low: 90 + i, close: 105 + i }));
  const cut = istMidnightSec(Date.parse('2026-12-04T05:00:00Z'));
  const resp = sliceTa(full(days), { since: cut }); assert.equal(resp.candles.length, 1);
  const merged = mergeTaDelta(full(days.slice(0, 3).concat([{ ...days[3], close: 1 }])), resp); same(merged!.candles, days);
  ok('a daily chart: today\'s candle is the part that travels'); }

console.log(`\ntaDelta: all checks passed (${n})`);
