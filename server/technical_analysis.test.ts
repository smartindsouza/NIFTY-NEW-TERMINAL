// The candle cache's rules (4 Dec 2026), run against an imitation broker on a clock the test moves.
// Run: npx tsx server/technical_analysis.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

// ── a clock the test moves (installed before anything that reads the time is loaded) ──
const RealDate = Date;
let nowMs = RealDate.parse('2026-12-04T10:02:10+05:30');
class TestDate extends RealDate {
  constructor(...a: any[]) { if (a.length === 0) super(nowMs); else super(...(a as [any])); }
  static now() { return nowMs; }
}
(globalThis as any).Date = TestDate;
const at = (ist: string) => { nowMs = RealDate.parse(`2026-12-04T${ist}+05:30`); };
const plus = (ms: number) => { nowMs += ms; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-test-'));
process.env.KITE_DATA_DIR = dir; process.env.KITE_API_KEY = 'test_key'; delete process.env.BROKER;

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
{ const db = new Database(`${dir}/kite_session.db`);
  db.exec('CREATE TABLE IF NOT EXISTS kite_tokens (id INTEGER PRIMARY KEY, access_token TEXT, token_date TEXT, kite_user_id TEXT)');
  db.prepare('INSERT INTO kite_tokens (access_token, token_date, kite_user_id) VALUES (?, ?, ?)').run('tok', new RealDate(nowMs).toISOString().split('T')[0], 'ZZ0001');
  db.close(); }

// ── the imitation broker: candles are a function of their time, except the one still forming ──
const { KiteConnect } = require('kiteconnect');
const STEP: Record<string, number> = { minute: 60000, '3minute': 180000, '5minute': 300000, '15minute': 900000, day: 86400000 };
const IST = 5.5 * 3600000;
const parseIst = (s: any) => (s instanceof RealDate ? s.getTime() : RealDate.parse(String(s).replace(' ', 'T') + '+05:30'));
const calls: { token: number; interval: string; from: number; to: number; n: number }[] = [];
let lagMs = 0;                                   // how far behind the clock the broker's newest candle may be
let gate: Promise<void> | null = null;           // when set, every history call waits for it
const official = (t: number, step: number) => { const b = 25000 + Math.sin(t / 3.7e6) * 120; return { open: +b.toFixed(2), high: +(b + 9).toFixed(2), low: +(b - 9).toFixed(2), close: +(b + 5).toFixed(2) }; };
KiteConnect.prototype.getHistoricalData = async function (token: any, interval: string, from: any, to: any) {
  const step = STEP[interval]; const out: any[] = [];
  const end = Math.min(parseIst(to), nowMs - lagMs);
  let t = parseIst(from);
  if (interval === 'day') { t = Math.ceil((t + IST) / step) * step - IST; } else t = Math.ceil(t / step) * step;
  for (; t <= end; t += step) {
    const ist = new RealDate(t + IST), wd = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (wd === 0 || wd === 6) continue;
    if (interval !== 'day' && (m < 555 || m >= 930)) continue;
    const o = official(t, step); const forming = nowMs < t + step;
    out.push({ date: new RealDate(t), ...o, close: forming ? +(o.open + ((nowMs - t) / step) * 5).toFixed(2) : o.close, volume: 1000 });
  }
  calls.push({ token: Number(token), interval, from: parseIst(from), to: parseIst(to), n: out.length });
  if (gate) await gate;
  return out;
};
KiteConnect.prototype.getLTP = async function () { throw new Error('the price must not be asked of the broker any more'); };
KiteConnect.prototype.getInstruments = async function () { return []; };

let n = 0; const ok = (m: string) => { n++; console.log('  ok  ' + m); };
const quiet = console.log; const hush = () => { console.log = () => {}; console.warn = () => {}; }; const loud = () => { console.log = quiet; };

(async () => {
  const { __kiteQueueForTest } = await import('./kite_queue');
  __kiteQueueForTest({ windowMs: 0, max: 999, spacingMs: 0 });          // the clock here does not run, so the line must not wait on it
  const ta = await import('./technical_analysis');
  const { sliceTa, mergeTaDelta, istMidnightSec } = await import('../src/lib/taDelta');
  const get = (tf: number, token: string, symbol: string, opts: any = {}, spot = 0) => ta.getTechnicalAnalysis(spot, tf, token, symbol, opts);
  const last = (d: any) => d.candles[d.candles.length - 1];
  const iso = (ist: string) => new RealDate(RealDate.parse(`2026-12-04T${ist}+05:30`)).toISOString();
  hush();

  // candleEndMs: the grid the charts are drawn on
  { const e = (ist: string, tf: number) => new RealDate(ta.candleEndMs(RealDate.parse(`2026-12-04T${ist}+05:30`), tf) + IST).toISOString().slice(11, 16);
    assert.equal(e('09:15:00', 5), '09:20'); assert.equal(e('10:00:00', 1), '10:01'); assert.equal(e('09:45:00', 30), '10:15'); assert.equal(e('10:15:00', 60), '11:15');
    assert.equal(e('13:15:00', 240), '17:15'); assert.equal(e('09:15:00', 15), '09:30'); assert.equal(e('09:25:00', 10), '09:35');
    assert.equal(new RealDate(ta.candleEndMs(RealDate.parse('2026-12-04T00:00:00+05:30'), 1440)).toISOString(), new RealDate(RealDate.parse('2026-12-05T00:00:00+05:30')).toISOString());
    loud(); ok('a candle ends on the 09:15 grid: 30 Min 09:45-10:15, 1 Hour 10:15-11:15, a day at midnight IST'); hush(); }

  // 1. first request: the whole window, once; then memory
  at('10:02:10'); calls.length = 0;
  const A = '700001';
  let d = await get(5, A, 'TESTSTOCK');
  assert.equal(calls.length, 1); assert.ok(calls[0].to - calls[0].from > 90 * 86400000, 'the full 100-day window');
  assert.equal(last(d).time, iso('10:00:00')); assert.equal(d.partial, undefined);
  plus(10000); const d2 = await get(5, A, 'TESTSTOCK'); assert.equal(calls.length, 1); assert.equal(d2, d);
  loud(); ok('first request fetches the window once; ten seconds later it is answered from memory'); hush();

  // 2. a minute later, same candle: only today's part is asked for
  at('10:03:30'); d = await get(5, A, 'TESTSTOCK');
  assert.equal(calls.length, 2); assert.ok(calls[1].to - calls[1].from < 86400000, "only today's candles");
  loud(); ok('after 60 s the refresh asks the broker for today only'); hush();

  // 3. the candle has turned and the broker has not caught up: asked again, but at most every 3 s — and the finished candle is left alone
  lagMs = 8000; at('10:05:01');
  d = await get(5, A, 'TESTSTOCK'); const c0 = calls.length;
  assert.equal(last(d).time, iso('10:00:00'), 'the broker has no 10:05 candle yet');
  plus(1000); await get(5, A, 'TESTSTOCK'); plus(1000); await get(5, A, 'TESTSTOCK');
  assert.equal(calls.length, c0, 'two more requests inside 3 s: none reached the broker');
  plus(1500); await get(5, A, 'TESTSTOCK'); assert.equal(calls.length, c0 + 1, 'after 3 s it is asked again');
  at('10:05:09'); d = await get(5, A, 'TESTSTOCK'); assert.equal(last(d).time, iso('10:05:00'), 'and the new candle arrives');
  lagMs = 0;
  loud(); ok('a new candle due: the broker is asked at most every 3 s until it has it'); hush();

  // 4. NEVER ONTO A FINISHED CANDLE. NIFTY's own token, so the price passed in counts as its own.
  { const N = '256265'; at('11:02:00'); await get(1, N, 'NIFTY 50', {}, 25000);
    const off = official(RealDate.parse('2026-12-04T11:02:00+05:30'), 60000);
    lagMs = 6000; at('11:03:02');                                     // 11:02 has closed; the broker's list still ends with it
    const live = +(off.high + 40).toFixed(2);                         // a price from the minute AFTER it
    const r = await get(1, N, 'NIFTY 50', {}, live);
    assert.equal(last(r).time, iso('11:02:00'));
    assert.equal(last(r).close, off.close, 'its close is the broker\'s, not the next minute\'s price');
    assert.equal(last(r).high, off.high, 'and no wick from the next minute');
    lagMs = 0; at('11:03:20');                                        // the 11:03 candle is there now, still forming: the price DOES go on it
    const r2 = await get(1, N, 'NIFTY 50', {}, live);
    assert.equal(last(r2).time, iso('11:03:00')); assert.equal(last(r2).close, live); assert.ok(last(r2).high >= live);
    assert.equal(r2.candles[r2.candles.length - 2].close, off.close, 'the finished one is still the broker\'s');
    loud(); ok('the live price goes onto the candle still forming and never onto one that has closed'); hush(); }

  // 5. the 09:15 grid: a 30-minute, an hourly and a daily result are no longer thrown away on every request
  { const B = '700002'; at('11:04:50'); calls.length = 0;
    await get(30, B, 'TESTSTOCK2'); await get(60, B, 'TESTSTOCK2'); await get(1440, B, 'TESTSTOCK2');
    const c1 = calls.length;
    at('11:05:10'); await get(30, B, 'TESTSTOCK2'); await get(60, B, 'TESTSTOCK2'); await get(1440, B, 'TESTSTOCK2');
    at('11:05:30'); await get(30, B, 'TESTSTOCK2'); await get(60, B, 'TESTSTOCK2'); await get(1440, B, 'TESTSTOCK2');
    assert.equal(calls.length, c1, `six more requests inside a minute (past 11:00 on a plain clock grid): ${calls.length - c1} reached the broker`);
    loud(); ok('30 Min, 1 Hour and 1 Day results are kept for their minute (they were fetched again on every request)'); hush(); }

  // 6. a background caller does not wait; the chart on screen does
  { const C = '700003'; at('12:00:10'); const first = await get(5, C, 'TESTSTOCK3');
    at('12:01:30'); calls.length = 0;
    let open!: () => void; gate = new Promise<void>((r) => { open = r; });
    let bgDone = false, mainDone = false;
    const bg = get(5, C, 'TESTSTOCK3', { pri: 2 }).then((x) => { bgDone = true; return x; });
    const main = get(5, C, 'TESTSTOCK3', { pri: 0 }).then((x) => { mainDone = true; return x; });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(bgDone, true, 'the background caller was answered while the broker was still working'); assert.equal(mainDone, false, 'the chart on screen waits for the fresh candles');
    const bgD = await bg; assert.equal(bgD.servedStale, true, 'marked as the older copy'); assert.equal(bgD.candles, first.candles, 'with the copy in memory');
    open(); gate = null; const fresh = await main; assert.notEqual(fresh, first); assert.equal(calls.length, 1, 'one broker call served both');
    loud(); ok('a background caller is handed the copy in memory at once; the chart on screen waits for the fresh one; one broker call'); hush(); }

  // 7. QUICK FIRST COPY: a new option chart
  { const O = '900101', sym = 'NIFTY26D0825800CE'; at('12:30:10'); calls.length = 0;
    let open!: () => void; let held = 0;
    const realHist = KiteConnect.prototype.getHistoricalData;
    // the long fetch is held back so the order of things can be seen
    KiteConnect.prototype.getHistoricalData = async function (token: any, interval: string, from: any, to: any) {
      const long = parseIst(to) - parseIst(from) > 20 * 86400000;
      const r = await realHist.call(this, token, interval, from, to);
      if (long) { held++; await new Promise<void>((res) => { open = res; }); }
      return r;
    };
    const q = await get(1, O, sym, { pri: 0, quick: true });
    assert.equal(q.partial, true); assert.equal(last(q).time, iso('12:30:00'));
    const short = calls.find((c) => c.to - c.from < 10 * 86400000)!, long = calls.find((c) => c.to - c.from > 30 * 86400000)!;
    assert.ok(short && long, 'a short fetch for the picture and the whole one behind it');
    assert.ok(q.candles.length < 2300 && q.candles.length > 700, `a few days of candles (${q.candles.length})`);
    assert.equal(held, 1);
    // the phone asks for the whole list next: it is handed the fetch already running, not a second one
    let fullDone = false; const fullP = get(1, O, sym, { pri: 2 }).then((x) => { fullDone = true; return x; });
    await new Promise((r) => setTimeout(r, 20)); assert.equal(fullDone, false);
    open(); const full = await fullP;
    assert.equal(full.partial, undefined); assert.ok(full.candles.length > q.candles.length * 3, `the whole history (${full.candles.length})`);
    assert.equal(calls.filter((c) => c.to - c.from > 30 * 86400000).length, 1, 'the whole history was fetched once');
    // the quick copy's candles are the same candles the whole list ends with
    assert.deepEqual(q.candles.slice(-200).map((c: any) => [c.time, c.open, c.high, c.low, c.close]), full.candles.slice(-200).map((c: any) => [c.time, c.open, c.high, c.low, c.close]));
    // and once it is held, "quick" changes nothing
    plus(5000); const again = await get(1, O, sym, { pri: 0, quick: true }); assert.equal(again.partial, undefined); assert.equal(again, full);
    KiteConnect.prototype.getHistoricalData = realHist;
    // an index is never answered from a short window
    calls.length = 0; at('12:40:10'); const idx = await get(3, '700009', 'NIFTY 500', { pri: 0, quick: true }); assert.equal(idx.partial, undefined); assert.ok(calls[0].to - calls[0].from > 50 * 86400000);
    loud(); ok(`a new option chart: ${q.candles.length} candles at once from a short fetch, then the whole ${full.candles.length} from one fetch behind it`); hush(); }

  // 8. the two ends together: a phone that keeps its list and asks "since midnight" holds exactly what the server holds
  { const P = '700004'; at('13:00:10'); const whole = sliceTa(await get(1, P, 'TESTSTOCK4', { pri: 0 }), {});
    let held: any = whole; const cut = istMidnightSec(nowMs);
    for (const t of ['13:00:25', '13:01:03', '13:02:02', '13:17:40', '14:30:02']) {
      at(t); const srv = await get(1, P, 'TESTSTOCK4', { pri: 0 }); const resp = sliceTa(srv, { since: cut });
      assert.ok(resp.candles.length < 400);
      const merged = mergeTaDelta(held, resp); assert.ok(merged, 'accepted at ' + t);
      assert.equal(merged!.candles.length, srv.candles.length);
      for (let i = 0; i < srv.candles.length; i += 97) assert.deepEqual(merged!.candles[i], srv.candles[i]);
      assert.deepEqual(last(merged), last(srv)); held = merged;
    }
    loud(); ok('five "since midnight" answers through an afternoon rebuild the server\'s own list exactly'); hush(); }

  // 9. the copy on disk is written once in two minutes, not on every refresh
  { const db = new Database(`${dir}/ta_cache.db`, { readonly: true });
    const D = '700005'; at('13:40:10'); await get(5, D, 'TESTSTOCK5');
    const a1 = db.prepare('SELECT at FROM ta_cache WHERE key = ?').get(`${D}_5`).at;
    at('13:41:20'); await get(5, D, 'TESTSTOCK5'); const a2 = db.prepare('SELECT at FROM ta_cache WHERE key = ?').get(`${D}_5`).at;
    at('13:42:30'); await get(5, D, 'TESTSTOCK5'); const a3 = db.prepare('SELECT at FROM ta_cache WHERE key = ?').get(`${D}_5`).at;
    assert.equal(a2, a1, 'a refresh 70 s later did not write'); assert.ok(a3 > a1, 'one 140 s later did');
    db.close(); loud(); ok('the result is written to disk at most once in two minutes'); hush(); }

  // 10. a failed refresh hands back the last real candles, as before
  { const E = '700006'; at('14:00:10'); const good = await get(5, E, 'TESTSTOCK6');
    const realHist = KiteConnect.prototype.getHistoricalData; KiteConnect.prototype.getHistoricalData = async () => { throw new Error('broker down'); };
    const err = console.error; console.error = () => {};
    at('14:02:00'); const r = await get(5, E, 'TESTSTOCK6', { pri: 0 });
    console.error = err; KiteConnect.prototype.getHistoricalData = realHist;
    assert.equal(r.stale, true); assert.equal(r.candles.length, good.candles.length); assert.equal(r.isMock, false);
    loud(); ok('the broker failing: the last real candles are served, marked stale'); hush(); }

  loud(); console.log(`\ntechnical_analysis: all checks passed (${n})`);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  process.exit(0);
})().catch((e) => { console.log = quiet; console.error(e); process.exit(1); });
