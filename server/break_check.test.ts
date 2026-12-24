// THE 3-SIGN BREAK CHECK, held to the code its five-year result came from.
// The fixture is two real days, each with what the PYTHON study says about every break:
//   2026-12-22  a live day (Zerodha minutes saved from the app), answers from study2.py;
//   2026-11-02  an archive day with two 3-sign breaks, answers from hist.py (the 5-year test).
// Part 1 checks the pure scoring against those answers. Part 2 runs the whole check
// through 2 Nov minute by minute on a pretend clock: what is filed, what is announced,
// and that a restart, a late option candle or no login never loses or repeats anything.
// The pretend Zerodha behaves as the real one was measured on 24 Dec 2026: for the first
// 30 seconds after a minute its candle is not the final one (here the index close is 3
// points off and an option has half its volume, 90% of its open interest and a wrong open),
// so any use of an early candle shows up as a difference from the study.
import fs from 'node:fs'; import zlib from 'node:zlib'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { findBreaks, signsAt, followOf, paperOf, atmOf, registerBreakCheck, alertText, resultText, RULE, SETTLE_MS, PASS_MS, type Row } from './break_check';

let fails = 0, checks = 0; const ok = (c: boolean, m: string) => { checks++; if (!c) { fails++; say('FAIL', m); } };
// The check logs each break it files; hundreds of those lines would bury this test's own.
const say = console.log.bind(console); console.log = (...a: any[]) => { if (!String(a[0]).startsWith('[break-check]')) say(...a); };
const here = path.dirname(fileURLToPath(import.meta.url));
const FX = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(here, 'fixtures/break_check_days.json.gz'))).toString());
const near = (a: number | null, b: number | null | undefined, tol: number) => (a === null || a === undefined ? b === null || b === undefined : b !== null && b !== undefined && Math.abs(a - b) <= tol);
const hm = (ms: number) => new Date(ms + 5.5 * 3600000).toISOString().slice(11, 16);

function dayOf(d: any) {
  const spot: Row[] = d.spot.map((r: number[]) => [r[0], r[1], r[2], r[3], r[4], 0, 0]);
  const opt = new Map<string, Map<number, Row>>();
  for (const k of Object.keys(d.options)) { const m = new Map<number, Row>(); for (const r of d.options[k]) m.set(r[0], [r[0], r[1], 0, 0, 0, r[2], r[3]]); opt.set(k, m); }
  return { spot, opt, openMs: Date.parse(`${d.day}T09:15:00+05:30`) };
}

// ---------- 1. the scoring, against the Python study ----------
for (const d of FX.days) {
  const { spot, opt, openMs } = dayOf(d); const live = d.day === '2026-12-22';
  const br = findBreaks(spot);
  ok(br.length === d.expected.length, `${d.day}: ${br.length} breaks found, the study has ${d.expected.length}`);
  d.expected.forEach((e: any, k: number) => {
    const b = br[k]; if (!b) return;
    const tag = `${d.day} ${hm(e.t)} ${e.side === 1 ? 'UP' : 'DOWN'} ${e.level}`;
    ok(spot[b.i][0] === e.t && b.side === e.side && b.level === e.level, `${tag}: same minute, side and level (got ${hm(spot[b.i][0])} ${b.side} ${b.level})`);
    const s = signsAt(b.side, e.t, opt.get(`${b.level}CE`) || new Map(), opt.get(`${b.level}PE`) || new Map());
    if (live) {
      ok(near(s.run === null ? null : s.run * 100, e.run_pct, 0.051) && near(s.burst, e.burst_x, 0.051) && near(s.fresh === null ? null : s.fresh * 100, e.fresh_pct, 0.051),
        `${tag}: signs ${s.run} ${s.burst} ${s.fresh} vs ${e.run_pct}% ${e.burst_x}x ${e.fresh_pct}%`);
      ok(s.signs === e.signs && s.which === e.which, `${tag}: ${s.signs} signs [${s.which}], the study has ${e.signs} [${e.which}]`);
    } else {
      ok(near(s.run, e.run, 1e-9) && near(s.fresh, e.fresh, 1e-9) && (near(s.burst, e.burst, 1e-9) || (s.burst === null && !e.burst)), `${tag}: signs ${s.run} ${s.burst} ${s.fresh} vs ${e.run} ${e.burst} ${e.fresh}`);
    }
    const f = followOf(spot, b.i, b.side, true);
    ok(f.follow === e.follow, `${tag}: ended ${f.follow}, the study has ${e.follow}`);
    const p = paperOf(spot, b.i, b.side, b.level, openMs, opt.get(`${atmOf(spot[b.i][4])}${b.side === 1 ? 'CE' : 'PE'}`) || null, true);
    const tolPts = live ? 0.051 : 1e-6, tolRs = live ? 0.51 : 0.011;
    ok(near(p.pts15, e.pts15, tolPts) && near(p.pts30, e.pts30, tolPts), `${tag}: points after entry ${p.pts15} / ${p.pts30} vs ${e.pts15} / ${e.pts30}`);
    ok(near(p.pnlA, e.e1, tolRs) && near(p.pnlB, e.e3, tolRs), `${tag}: paper trade ${p.pnlA} / ${p.pnlB} vs ${e.e1} / ${e.e3}`);
    ok(p.final, `${tag}: nothing left open once the day is over`);
  });
}
// a break's ending is not called before it is known
{
  const { spot } = dayOf(FX.days[1]); const b = findBreaks(spot)[0];
  const f = followOf(spot, b.i, b.side, true); const cut = spot.slice(0, b.i + (f.mins || 30));
  ok(followOf(cut, b.i, b.side, false).follow === null, 'ending is still open one minute before it is decided');
  ok(followOf(spot.slice(0, b.i + 1 + (f.mins || 30)), b.i, b.side, false).follow === f.follow, 'and known in the minute it is decided');
  ok(paperOf(spot.slice(0, b.i + 10), b.i, b.side, b.level, 0, null, false).final === false, 'paper trade not final while its window runs');
}
ok(atmOf(25425) === 25400 && atmOf(25475) === 25500 && atmOf(25424.9) === 25400 && atmOf(25425.1) === 25450, 'ATM strike rounds a half-way close as the study did (to the even multiple)');
{
  const a = alertText({ t: Date.parse('2026-11-02T13:09:00+05:30'), side: -1, level: 23250, close: 23231.6, run: -0.177, burst: 3.015, fresh: 0.19 });
  console.log('alert :', a.title, '|', a.body);
  ok(/^🔔 NIFTY 3-sign break ↓ below 23,250$/.test(a.title) && /1:09 PM candle closed at 23,231\.6\. Put writers at 23,250 cut 18% in 5 min, volume at the strike 3\.0×, call writers \+19%\./.test(a.body), 'alert wording');
  ok(/Paper record only, not a trade signal\.$/.test(a.body) && /in 2026, 10 and 8/.test(a.body), 'alert says what the record is, and that it has faded');
  const r = resultText({ t: Date.parse('2026-11-02T13:09:00+05:30'), side: -1, level: 23250, follow: 'REVERSED', follow_mins: 7 }, 23262.4);
  console.log('result:', r.title, '|', r.body);
  ok(/23,250 of 1:09 PM: reversed$/.test(r.title) && /reversed 20 points in 7 min \(now 23,262\)/.test(r.body), 'result wording');
}

// ---------- 2. the whole check, through 2 Nov 2026 on a pretend clock ----------
const D2 = FX.days[1]; const day2 = dayOf(D2);
const exp3 = D2.expected.filter((e: any) => e.run !== null && e.run <= RULE.run && (e.burst || 0) >= RULE.burst && (e.fresh || 0) >= RULE.fresh);
ok(exp3.length === 2, `the test day has two 3-sign breaks (${exp3.length})`);
const PROV = 30000;                                       // how long Zerodha's first candle stands before the final one replaces it
const firstSpot = (r: Row, clock: number): Row => (clock < r[0] + 60000 + PROV ? [r[0], r[1], r[2], r[3], r[4] + (Math.floor(r[0] / 60000) % 2 ? 3 : -3), 0, 0] : r);
const firstOpt = (r: Row, clock: number): Row => (clock < r[0] + 60000 + PROV ? [r[0], Math.round(r[1] * 110) / 100, 0, 0, 0, Math.round(r[5] * 0.5), Math.round(r[6] * 0.9)] : r);
const TICKS = [1000, 6000, 11000, 16000, 21000, 26000, 31000, 36000, 41000, 46000, 51000, 56000];     // the app's 5-second timer
function world(opts: { lagMs?: number; login?: boolean; zerodha?: boolean; tradingDay?: boolean } = {}) {
  const db = new Database(':memory:'); const alerts: any[] = []; let clock = 0; let calls = 0; let handler: any = null;
  const tokens = new Map<number, string>();
  const tokenOf = (k: string) => { const n = Number(k.slice(0, -2)) * 10 + (k.endsWith('CE') ? 1 : 2); tokens.set(n, k); return n; };
  const api = registerBreakCheck({ get: (_p: string, h: any) => { handler = h; } }, {
    db, timer: false, now: () => clock, isTradingDay: () => opts.tradingDay !== false, zerodha: () => opts.zerodha !== false,
    getKiteClient: () => ({ access_token: opts.login === false ? null : 'x' }),
    findOption: async (strike, type) => (D2.options[`${strike}${type}`] ? { instrument_token: tokenOf(`${strike}${type}`), tradingsymbol: `NIFTYTEST${strike}${type}`, lot_size: 65, expiry: '2026-11-03' } : null),
    pushAlert: (a) => { if (alerts.some((x) => x.id === a.id)) return false; alerts.push({ ...a, at: clock }); return true; },
    // Zerodha's history as it is at `clock`: the forming candle included, an option's candles `lagMs` behind the index,
    // and every candle still in its first form until PROV after its minute.
    history: opts.login === false ? undefined : async (token, _day) => {
      calls++;
      if (token === 256265) return day2.spot.filter((r) => r[0] <= clock).map((r) => firstSpot(r, clock));
      const m = day2.opt.get(tokens.get(token) || ''); return m ? [...m.values()].filter((r) => r[0] + 60000 + (opts.lagMs || 0) <= clock).map((r) => firstOpt(r, clock)) : [];
    },
  });
  const at = (hhmmss: string) => Date.parse(`${D2.day}T${hhmmss}+05:30`);
  const run = async (from: string, to: string, stepMs = 60000, offsets = TICKS) => { for (let m = at(from); m <= at(to); m += stepMs) for (const o of offsets) { clock = m + o; await api.scan(); } };
  const rows = () => db.prepare('SELECT * FROM break_check ORDER BY t').all() as any[];
  const page = () => { let out: any = null; handler({}, { setHeader() {}, json: (j: any) => { out = j; }, status() { return this; } }); return out; };
  return { db, alerts, api, run, rows, page, set: (ms: number) => { clock = ms; }, at, calls: () => calls };
}

// A. the full day
{
  const w = world(); await w.run('09:14:00', '15:32:00');
  const rows = w.rows();
  ok(rows.length === D2.expected.length, `full day: ${rows.length} breaks filed, the study has ${D2.expected.length}`);
  ok(rows.every((r) => r.live === 1), 'full day: every break was seen as it happened');
  ok(rows.every((r) => r.created - (r.t + 60000) <= PASS_MS + 5000), `full day: each was filed within ${(PASS_MS + 5000) / 1000} seconds of its candle closing`);
  ok(rows.every((r) => r.created - (r.t + 60000) >= SETTLE_MS), 'full day: none was filed before its candle was final');
  ok(rows.every((r, k) => r.close === D2.expected[k].close), 'full day: each is filed with the final close, not the first one');
  ok(rows.every((r) => r.done === 1 && r.follow), 'full day: all are finished after the close');
  D2.expected.forEach((e: any, k: number) => {
    const r = rows[k]; if (!r) return; const tag = `full day ${hm(e.t)}`;
    ok(r.t === e.t && r.side === e.side && r.level === e.level && r.follow === e.follow, `${tag}: filed as the study has it`);
    ok(near(r.pts15, e.pts15, 1e-6) && near(r.pnl_a, e.e1, 0.011) && near(r.pnl_b, e.e3, 0.011), `${tag}: points and paper trade ${r.pts15} ${r.pnl_a} ${r.pnl_b} vs ${e.pts15} ${e.e1} ${e.e3}`);
    ok((e.e1 === null) === (r.opt_symbol === null), `${tag}: an option is named exactly when there is a paper trade`);
  });
  const three = rows.filter((r) => r.signs === 3);
  ok(three.length === 2 && three.every((r, k) => r.t === exp3[k].t), 'full day: the two 3-sign breaks are the study\'s two');
  const first = w.alerts.filter((a) => a.id.startsWith('b3|')), res = w.alerts.filter((a) => a.id.startsWith('b3r|'));
  ok(first.length === 2 && res.length === 2 && w.alerts.length === 4, `full day: two alerts and their two endings, nothing else (${w.alerts.length})`);
  ok(first.every((a, k) => a.at - (exp3[k].t + 60000) <= PASS_MS + 5000 && a.kind === 'break3'), `full day: each alert within ${(PASS_MS + 5000) / 1000} seconds of the candle closing`);
  ok(first[0].dir === 'bear' && first[1].dir === 'bull', 'full day: the direction is carried');
  ok(three.every((r) => r.alerted === 1 && r.result_alerted === 1) && rows.filter((r) => r.signs < 3).every((r) => r.alerted === 0), 'full day: only 3-sign breaks are marked as announced');
  res.forEach((a, k) => console.log('ending:', a.title, '|', a.body));
  const before = w.calls(); await w.run('15:33:00', '15:40:00');
  ok(w.calls() === before, 'after the day is finished nothing more is asked of Zerodha');
  const p = w.page();
  ok(p.ok && p.today.length === rows.length && p.three.length === 2 && p.record.three.breaks === 2 && p.record.all.breaks === rows.length, 'the page\'s read has today, the 3-sign list and both tallies');
  const tr = rows.filter((r) => r.pnl_a !== null);
  ok(p.record.all.trades === tr.length && Math.abs(p.record.all.exitATotal - Math.round(tr.reduce((s, r) => s + r.pnl_a, 0))) <= 0 && p.record.three.wentOn + p.record.three.reversed + p.record.three.flat === 2, 'tallies add up');
  console.log(`full day: ${rows.length} breaks, ${w.calls()} history reads, 3-sign paper A ${three.map((r) => r.pnl_a)}, B ${three.map((r) => r.pnl_b)}`);
}
// B. started at 2:00 PM with nothing on file: the morning is filled in, and nothing old is announced
{
  const w = world(); await w.run('14:00:00', '15:32:00');
  const rows = w.rows();
  ok(rows.length === D2.expected.length, `late start: all ${rows.length} breaks are on file`);
  ok(rows.filter((r) => r.t < w.at('13:55:00')).every((r) => r.live === 0 && r.alerted === 0), 'late start: the earlier ones are marked filled in later, none announced');
  ok(w.alerts.length === 2 && w.alerts[0].id === `b3|${D2.day}|${exp3[1].t}|U` && w.alerts[1].id.startsWith('b3r|'), `late start: only the 2:36 PM break and its ending are announced (${w.alerts.map((a) => a.id)})`);
  ok(rows.every((r, k) => near(r.pnl_a, D2.expected[k].e1, 0.011) && r.follow === D2.expected[k].follow), 'late start: the filled-in ones are scored the same');
}
// C. a restart in the middle: nothing filed or announced twice
{
  const w = world(); await w.run('09:14:00', '13:30:00');
  const n1 = w.rows().length, a1 = w.alerts.length;
  const again = registerBreakCheck({ get() {} }, { db: w.db, timer: false, now: () => w.at('13:31:06'), isTradingDay: () => true, getKiteClient: () => ({ access_token: 'x' }),
    findOption: async () => null, pushAlert: () => { throw new Error('must not announce'); }, history: async (token) => (token === 256265 ? day2.spot.filter((r) => r[0] <= w.at('13:31:06')) : []) });
  await again.scan();
  ok(w.rows().length === n1 && w.alerts.length === a1 && a1 >= 1, 'restart: the same breaks, no second alert');
}
// D. the options' candle arrives 12 seconds after the pass: the break waits for its signs
{
  const w = world({ lagMs: PASS_MS + 12000 });
  await w.run('09:14:00', '13:09:00');
  const t3 = exp3[0].t, P = t3 + 60000 + PASS_MS;         // the 1:09 PM candle closes at 1:10:00; its pass is due at P
  for (const o of [1000, 6000, 11000, 16000, 21000, 26000, 31000]) { w.set(t3 + 60000 + o); await w.api.scan(); }
  w.set(P); await w.api.scan();
  ok(!w.rows().some((r) => r.t === t3), 'late option candle: not filed at the pass, its signs are not known yet');
  w.set(P + 5000); await w.api.scan(); w.set(P + 10000); await w.api.scan();
  ok(!w.rows().some((r) => r.t === t3), 'late option candle: still waiting 10 seconds on');
  w.set(P + 15000); await w.api.scan();
  const r = w.rows().find((x) => x.t === t3);
  ok(!!r && r.signs === 3 && r.live === 1 && r.created === P + 15000 && w.alerts.some((a) => a.id === `b3|${r.id}`), 'late option candle: filed with all three signs and announced 15 seconds after the pass');
  ok(w.rows().filter((x) => x.t < t3).every((x) => x.live === 1 && x.created - (x.t + 60000) <= PASS_MS + 20000), 'late option candle: the earlier breaks of the day each waited the same way, none lost');
}
// E. when it must stay quiet
for (const [name, o, state] of [['no login', { login: false }, 'no-login'], ['another broker', { zerodha: false }, 'not-zerodha'], ['a holiday', { tradingDay: false }, 'closed-day']] as const) {
  const w = world(o as any); await w.run('10:00:00', '10:05:00');
  ok(w.rows().length === 0 && w.calls() === 0 && w.api.status.state === state, `${name}: nothing read, nothing filed (${w.api.status.state})`);
}
{
  const w = world(); await w.run('09:00:00', '09:15:00');
  ok(w.calls() === 0 && w.api.status.state === 'before', 'before 9:16 AM: nothing read');
}
// F. Zerodha fails for a while: no storm of retries, and the day still completes
{
  const db = new Database(':memory:'); let clock = 0, calls = 0, down = true; const tokens = new Map<number, string>();
  const api = registerBreakCheck({ get() {} }, { db, timer: false, now: () => clock, isTradingDay: () => true, getKiteClient: () => ({ access_token: 'x' }), pushAlert: () => true,
    findOption: async (strike, type) => { const k = `${strike}${type}`; if (!D2.options[k]) return null; const n = strike * 10 + (type === 'CE' ? 1 : 2); tokens.set(n, k); return { instrument_token: n, tradingsymbol: k, lot_size: 65, expiry: '2026-11-03' }; },
    history: async (token) => { calls++; if (down) throw new Error('Too many requests'); if (token === 256265) return day2.spot.filter((r) => r[0] <= clock); return [...(day2.opt.get(tokens.get(token) || '')?.values() || [])].filter((r) => r[0] + 60000 <= clock); } });
  const at = (s: string) => Date.parse(`${D2.day}T${s}+05:30`);
  for (let m = at('10:00:00'); m < at('10:02:00'); m += 5000) { clock = m; await api.scan(); }          // 24 ticks, every 5 s
  ok(calls <= 7 && /Too many/.test(api.status.error || ''), `Zerodha failing: asked ${calls} times in two minutes, not on every tick`);
  down = false;
  for (let m = at('10:02:00'); m <= at('15:32:00'); m += 60000) { clock = m + 6000; await api.scan(); }
  const rows = db.prepare('SELECT * FROM break_check').all() as any[];
  ok(rows.length === D2.expected.length && rows.every((r) => r.done === 1) && api.status.error === null, 'Zerodha back: the whole day is on file and finished');
}

// G. Zerodha's first candle is not its final one (24 Dec 2026). The pretend Zerodha above serves first candles for 30
// seconds; this shows the difference is big enough to matter, and that the check never files from one.
{
  // what a reader acting on the first candle of each minute would have decided, against the study
  const seen = new Set<string>(), truth = new Set<string>(D2.expected.map((e: any) => `${e.t}|${e.side}|${e.level}`));
  for (let i = 3; i < day2.spot.length; i++) {
    const view = day2.spot.slice(0, i + 1).map((r, k) => (k === i ? firstSpot(r, r[0] + 60000 + 5000) : r));
    for (const b of findBreaks(view)) if (b.i === i) seen.add(`${view[i][0]}|${b.side}|${b.level}`);
  }
  const extra = [...seen].filter((k) => !truth.has(k)).length, missed = [...truth].filter((k) => !seen.has(k)).length;
  console.log(`first candles: an early reader would file ${seen.size} breaks, ${extra} the study does not have, and miss ${missed} of its ${truth.size}`);
  ok(extra + missed > 0, 'first candles: reading early would give a different set of breaks (the test has teeth)');
  const w = world(); const t3 = exp3[0].t; await w.run('09:14:00', '13:09:00');
  const before = w.rows().length;
  for (const o of [1000, 6000, 11000, 16000, 21000, 26000, 31000]) { w.set(t3 + 60000 + o); await w.api.scan(); }
  ok(w.rows().length === before && !w.alerts.some((a) => a.id.includes(String(t3))), 'first candles: nothing filed or announced in the 31 seconds after the minute, the final candle and the first alike');
  w.set(t3 + 60000 + PASS_MS - 1000); await w.api.scan();
  ok(w.rows().length === before, 'first candles: nor one second before the pass is due');
  w.set(t3 + 60000 + PASS_MS); await w.api.scan();
  const r = w.rows().find((x) => x.t === t3), e = exp3[0];
  ok(!!r && r.close === e.close && near(r.burst, e.burst, 1e-9) && near(r.run, e.run, 1e-9) && r.signs === 3 && r.created === t3 + 60000 + PASS_MS, `first candles: filed ${PASS_MS / 1000} s after the minute from the final candle (close ${r?.close}, burst ${r?.burst})`);
  ok(w.alerts.filter((a) => a.id.startsWith('b3|')).length === 1, 'first candles: announced once, then');
  // the ATM option's candles, read once for the first break, are not trusted for a later one unless they were read after it was final
  await w.run('13:11:00', '15:32:00');
  const rows = w.rows();
  ok(rows.length === D2.expected.length && rows.every((x, k) => near(x.pnl_a, D2.expected[k].e1, 0.011) && near(x.pnl_b, D2.expected[k].e3, 0.011) && near(x.burst, D2.expected[k].burst, 1e-9)), 'first candles: the whole day matches the study to the paisa');
}

// H. rows left by the check as it was before 24 Dec's fix (filed 6 seconds after the minute, from a first candle):
// one real break with a close 3 points off, and one "break" the final candles do not have. Both are re-made.
{
  const w = world(); const e0 = D2.expected[0], e3 = exp3[0];
  const ghostT = day2.spot.find((r) => r[0] > e0.t + 20 * 60000 && !D2.expected.some((e: any) => e.t === r[0]))![0];
  w.api.status.state;                                      // (registerBreakCheck has made the table)
  const put = w.db.prepare(`INSERT INTO break_check (id, day, t, side, level, close, beyond, run, burst, fresh, signs, which, def_oi, live, alerted, created, follow, done)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`);
  put.run(`${D2.day}|${e0.t}|${e0.side === 1 ? 'U' : 'D'}`, D2.day, e0.t, e0.side, e0.level, e0.close + 3, 9, 0, 1, 0, 0, '---', 1, 0, e0.t + 60000 + 6000, 'FLAT', 1);
  put.run(`${D2.day}|${ghostT}|U`, D2.day, ghostT, 1, 99999, 1, 1, 0, 1, 0, 0, '---', 1, 0, ghostT + 60000 + 6400, null, 0);
  put.run(`${D2.day}|${e3.t}|D`, D2.day, e3.t, -1, e3.level, e3.close - 3, 9, -0.2, 3.5, 0.2, 3, 'RBF', 1, 1, e3.t + 60000 + 6000, 'WENT ON', 1);      // an early 3-sign row, already announced
  await w.run('15:00:00', '15:32:00');
  const rows = w.rows();
  ok(rows.length === D2.expected.length && !rows.some((r) => r.t === ghostT), `early rows: the break the final candles do not have is gone, ${rows.length} breaks on file`);
  ok(rows.every((r, k) => r.close === D2.expected[k].close && r.follow === D2.expected[k].follow && near(r.pnl_a, D2.expected[k].e1, 0.011)), 'early rows: every row now carries the final close, ending and paper result');
  ok(rows.filter((r) => r.t === e0.t || r.t === e3.t).every((r) => r.live === 0), 'early rows: the re-made ones are marked as filled in later');
  ok(!w.alerts.some((a) => a.id.includes(String(e3.t))), 'early rows: a re-made 3-sign break is not announced a second time');
  // and a row filed properly (36 seconds after its minute) is never touched by that clean-up
  const w2 = world(); await w2.run('09:14:00', '13:30:00'); const kept = w2.rows().map((r) => `${r.id}|${r.created}|${r.live}`);
  const again = registerBreakCheck({ get() {} }, { db: w2.db, timer: false, now: () => w2.at('13:31:40'), isTradingDay: () => true, getKiteClient: () => ({ access_token: 'x' }),
    findOption: async () => null, pushAlert: () => { throw new Error('must not announce'); }, history: async (token) => (token === 256265 ? day2.spot.filter((r) => r[0] <= w2.at('13:31:40')) : []) });
  await again.scan();
  ok(JSON.stringify(w2.rows().map((r) => `${r.id}|${r.created}|${r.live}`)) === JSON.stringify(kept) && kept.length > 0, 'early rows: after a restart, rows filed from final candles stay exactly as they were');
}

console.log(fails ? `${fails} of ${checks} failed` : `all ${checks} checks passed`);
process.exit(fails ? 1 : 0);
