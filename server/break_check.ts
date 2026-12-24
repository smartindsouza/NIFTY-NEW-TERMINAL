// THE 3-SIGN BREAK CHECK (23 Dec 2026): AN ALERT AND A PAPER RECORD. NO ORDERS.
//
// WHAT HE ASKED FOR. Martin, 21 Dec 2026, with NIFTY in a range: "keep a watch on
// the market every second and when the breakdown or breakout appears I want you to
// find the immediate changes that you notice overall." Two days were watched from
// the chat, and the lead they gave was tested on five years of his option archive
// (1,241 days, 13,988 breaks; the project doc consolidation-breakout-watch-dec-2026):
//   - a break of a 50-point level is a coin toss: 50.1% went on 20 points before
//     coming back 20;
//   - no single sign changes that (51 to 53%), and buying every break with options
//     loses about Rs 132 a trade after costs;
//   - only all three signs together stood out: 58 breaks, 66% went on, +Rs 164 a
//     trade on 51 trades. Too few to trust, and gone with slightly looser numbers.
// Three-sign breaks come about twice a month, so watching all day from the chat
// spent his Claude limit for little. Offered this instead ("it alerts you and keeps
// a paper record by itself"), he chose it, 23 Dec 2026: "Ok build the 3 sign check".
//
// WHAT IT DOES. Each minute of the session it reads NIFTY's completed 1-minute
// candles, once Zerodha has made them final (SETTLE_MS below), and looks for a BREAK: a close more than 1 point beyond a 50-point level
// when none of the previous 10 closes was beyond it (a candle through two levels
// counts once, at the further one). For each break it reads the two options AT that
// strike, nearest expiry, and works out the three SIGNS, all known at that minute's
// close:
//   run    the writers defending the level cut 5% or more of their open interest
//          in 5 minutes (call writers for a break up, put writers for a break down);
//   burst  calls + puts traded at that strike in the break minute are 3x the average
//          of the previous 5 minutes;
//   fresh  the other side's open interest at that strike is up 5% or more in 5 min.
// Every break is kept in break_check with how it ended (went on 20 points from its
// close before reversing 20, within 30 minutes, else flat) and what buying the ATM
// option at the next minute's open would have made. A break with all three signs is
// also announced, once, and again when it has ended.
//
// WHY THE SCORE IS FROM THE CLOSE, BOTH WAYS THE SAME DISTANCE. The chat watch first
// called a break "real" if price reached 25 points beyond the LEVEL before closing
// 10 back through it. A break candle that already closes far past the level wins
// that by itself: a random walk reproduces its percentages almost exactly, and it
// made "writers running" look like 4 in 5 when it is 51%. Do not bring that score
// back.
//
// WHY THE RECORD USES Rs 55 AND 65 LOT rather than the app's own charge sums: so each
// paper result reads against the five-year figures beside it, which were worked out
// with Rs 0.50 slippage each way, Rs 55 charges and one lot of 65.
//
// It is handed the database, a way to read candles and a way to raise an alert, and
// nothing else: no order function, no exit function. It cannot trade even by mistake.
import { scheduleKite } from './kite_queue';

export type Row = number[];          // [t_ms, open, high, low, close, volume, oi]: a 1-minute candle, t = its start
export const RULE = {
  run: -0.05, burst: 3, fresh: 0.05,                 // the three signs
  went: 20, window: 30,                              // how a break is scored: 20 points either way from its close, 30 minutes
  target: 25, stop: 10, hold: 15,                    // the paper trade's two exits
  lot: 65, slip: 0.5, charges: 55,
  lastEntryMi: 335, squareMi: 365,                   // no paper entry after 2:50 PM; out by 3:20 PM
};
/** What five years of the archive say (hist.py, 1 Dec 2021 to 9 Dec 2026). Shown beside the live record. */
export const FIVE_YEARS = {
  days: 1241, breaks: 13988, wentOnPct: 50.1, perTrade: -132,
  three: { breaks: 58, wentOn: 33, reversed: 17, flat: 8, wentOnPct: 66, trades: 51, pts15: 18, exitA: 164, exitB: 643 },
  // IT HAS FADED. By year the three-sign break went on / reversed: 2024 8 / 0, 2025 11 / 7,
  // 2026 10 / 8, and from June 2026 6 / 7 with the paper trade losing Rs 148. The alert
  // and the page say so, so that the 66% is never read without it.
  three2026: { breaks: 22, wentOn: 10, reversed: 8, flat: 4, trades: 17, exitA: 22 },
};
// ZERODHA'S CANDLE FOR A MINUTE IS NOT FINAL WHEN THE MINUTE ENDS (24 Dec 2026, the check's
// first live morning). Its 9:46 AM break was filed 6 seconds after the minute with NIFTY's
// close at 25,398.45 and the strike's volume at 1.55x; an hour later Zerodha's own history
// said 25,397.45 and 1.59x. Measured that morning by reading the just-closed minute again
// and again for 17 minutes: the INDEX candle keeps a first close for 30 seconds and then
// changes to its final one (still the first at +29 s, the final at +31 s, in every minute;
// by 0.1 to 3.95 points, 1.4 at the median); an option's candle was final from its first
// read at +2 s in all 140 quiet-minute reads, but had 2.4% of its volume still to come at
// +6 s in that busy break minute. The five-year test, and every row this check
// fills in later, are made of FINAL candles. Three in ten breaks close within 3 points of
// their level and ten of the 58 three-sign breaks had a burst of 3.00x to 3.03x, so a check
// reading early would file breaks the test never had and miss ones it did.
// So a candle is read only once it closed SETTLE_MS ago (the 30 seconds seen, and 5 to
// spare), and each minute's pass runs PASS_MS into the next minute. A break is filed, and a
// 3-sign one announced, 38 to 43 seconds after its candle closes instead of 6. The paper trade is unchanged: it always bought at
// the next minute's open, as the test did.
export const SETTLE_MS = 35000, PASS_MS = 38000;
const NIFTY = 256265;
const IST = 5.5 * 3600000;
const openMsOf = (day: string) => Date.parse(`${day}T09:15:00+05:30`);
const istDay = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10);
const istMins = (ms: number) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const time12 = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const fmt = (n: number, d = 0) => n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: 0 });
// Python's round(), which the five-year test used for the ATM strike: a close exactly
// half-way between two strikes goes to the even multiple, where Math.round goes up.
const roundHalfEven = (x: number) => { const f = Math.floor(x), r = x - f; return r > 0.5 ? f + 1 : r < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };
export const atmOf = (close: number) => roundHalfEven(close / 50) * 50;

/** Pure: every break in a day's completed candles, oldest first. */
export function findBreaks(spot: Row[]): { i: number; side: 1 | -1; level: number }[] {
  const out: { i: number; side: 1 | -1; level: number }[] = [];
  for (let i = 3; i < spot.length; i++) {
    const c = spot[i][4]; const prev = spot.slice(Math.max(0, i - 10), i).map((r) => r[4]);
    const lo = Math.floor(Math.min(c, ...prev) / 50) * 50, hi = Math.floor(Math.max(c, ...prev) / 50) * 50 + 50;
    let up: number | null = null, down: number | null = null;
    for (let k = lo; k <= hi; k += 50) {
      if (c > k + 1 && !prev.some((p) => p > k + 1)) { if (up === null || k > up) up = k; }
      else if (c < k - 1 && !prev.some((p) => p < k - 1)) { if (down === null || k < down) down = k; }
    }
    if (up !== null) out.push({ i, side: 1, level: up });
    if (down !== null) out.push({ i, side: -1, level: down });
  }
  return out;
}

export type Signs = { run: number | null; burst: number | null; fresh: number | null; signs: number; which: string; defOi: number | null };
/** Pure: the three signs at strike `level` for the minute that started at `t`. ce / pe: that strike's candles by start time. */
export function signsAt(side: 1 | -1, t: number, ce: Map<number, Row>, pe: Map<number, Row>): Signs {
  const [dfn, atk] = side === 1 ? [ce, pe] : [pe, ce];
  const oi = (m: Map<number, Row>, tt: number) => { const r = m.get(tt); return r && r[6] ? r[6] : null; };
  const vol = (tt: number) => (ce.get(tt)?.[5] || 0) + (pe.get(tt)?.[5] || 0);
  const d0 = oi(dfn, t), d5 = oi(dfn, t - 300000), a0 = oi(atk, t), a5 = oi(atk, t - 300000);
  const run = d0 && d5 ? (d0 - d5) / d5 : null;
  const fresh = a0 && a5 ? (a0 - a5) / a5 : null;
  let base = 0; for (let q = 1; q <= 5; q++) base += vol(t - q * 60000);
  base /= 5;
  const burst = base > 0 && (ce.has(t) || pe.has(t)) ? vol(t) / base : null;
  const flags = [run !== null && run <= RULE.run, burst !== null && burst >= RULE.burst, fresh !== null && fresh >= RULE.fresh];
  return { run, burst, fresh, signs: flags.filter(Boolean).length, which: flags.map((f, k) => (f ? 'RBF'[k] : '-')).join(''), defOi: d0 };
}

export type Follow = { follow: 'WENT ON' | 'REVERSED' | 'FLAT' | null; mins: number | null };
/** Pure: how break `i` ended, or follow:null while its 30 minutes are still running. */
export function followOf(spot: Row[], i: number, side: 1 | -1, dayOver: boolean): Follow {
  const n = spot.length, c0 = spot[i][4];
  for (let j = i + 1; j <= Math.min(i + RULE.window, n - 1); j++) {
    const mv = (spot[j][4] - c0) * side;
    if (mv >= RULE.went) return { follow: 'WENT ON', mins: j - i };
    if (mv <= -RULE.went) return { follow: 'REVERSED', mins: j - i };
  }
  if (n - 1 >= i + RULE.window || dayOver) return { follow: 'FLAT', mins: Math.min(RULE.window, n - 1 - i) };
  return { follow: null, mins: null };
}

export type Paper = { pts15: number | null; pts30: number | null; traded: boolean; entry: number | null; exitA: number | null; pnlA: number | null; exitB: number | null; pnlB: number | null; final: boolean };
/** Pure: the points after entry and the paper option trade for break `i`. `opt` is the ATM option's candles by start
 *  time (null while not read). final:true once nothing in it can still change. Same sums as study2.py / hist.py. */
export function paperOf(spot: Row[], i: number, side: 1 | -1, level: number, openMs: number, opt: Map<number, Row> | null, dayOver: boolean, lot = RULE.lot): Paper {
  const n = spot.length; const mi = (j: number) => Math.floor((spot[j][0] - openMs) / 60000);
  const p: Paper = { pts15: null, pts30: null, traded: false, entry: null, exitA: null, pnlA: null, exitB: null, pnlB: null, final: false };
  if (i + 1 >= n) { p.final = dayOver; return p; }
  const at = (x: number): number | null => (x <= n - 1 ? x : dayOver ? n - 1 : null);     // the candle to read, once it exists
  const o1 = spot[i + 1][1];
  const j15 = at(i + 15), j30 = at(i + 30);
  if (j15 !== null) p.pts15 = (spot[j15][4] - o1) * side;
  if (j30 !== null) p.pts30 = (spot[j30][4] - o1) * side;
  p.traded = mi(i + 1) <= RULE.lastEntryMi;
  const windowDone = dayOver || n - 1 >= i + RULE.window + 1;
  if (!p.traded) { p.final = windowDone; return p; }
  const px = (x: number | null) => { if (x === null || !opt) return null; const r = opt.get(spot[x][0]); return r && r[1] > 0 ? r[1] : null; };
  const pnl = (p0: number | null, p1: number | null) => (p0 === null || p1 === null ? null : Math.round((((p1 - RULE.slip) - (p0 + RULE.slip)) * lot - RULE.charges) * 100) / 100);
  p.entry = px(i + 1);
  let xa: number | null = null;
  for (let j = i + 1; j < n; j++) {
    const mv = (spot[j][4] - level) * side;
    if (mv >= RULE.target || mv <= -RULE.stop || mi(j) >= RULE.squareMi || j - i >= RULE.window) { xa = at(j + 1); break; }
  }
  if (xa === null && dayOver) xa = n - 1;
  p.exitA = px(xa); p.pnlA = pnl(p.entry, p.exitA);
  const xb = at(i + RULE.hold + 1);
  p.exitB = px(xb); p.pnlB = pnl(p.entry, p.exitB);
  p.final = windowDone && opt !== null;
  return p;
}

const pct = (x: number | null) => (x === null ? 'n/a' : `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`);
/** The alert for a break with all three signs. Plain words; says what the record is and is not. */
export function alertText(b: { t: number; side: number; level: number; close: number; run: number | null; burst: number | null; fresh: number | null }) {
  const up = b.side === 1;
  return {
    title: `🔔 NIFTY 3-sign break ${up ? '↑ above' : '↓ below'} ${fmt(b.level)}`,
    body: `The ${time12(b.t)} candle closed at ${fmt(b.close, 1)}. ${up ? 'Call' : 'Put'} writers at ${fmt(b.level)} cut ${Math.abs(Math.round((b.run || 0) * 100))}% in 5 min, `
      + `volume at the strike ${b.burst === null ? 'n/a' : b.burst.toFixed(1)}×, ${up ? 'put' : 'call'} writers ${pct(b.fresh)}. `
      + `5-year record: ${FIVE_YEARS.three.breaks} such breaks, ${FIVE_YEARS.three.wentOn} went on 20 points and ${FIVE_YEARS.three.reversed} reversed; in 2026, ${FIVE_YEARS.three2026.wentOn} and ${FIVE_YEARS.three2026.reversed}. `
      + `Paper record only, not a trade signal.`,
  };
}
export function resultText(b: { t: number; side: number; level: number; follow: string; follow_mins: number | null }, now: number | null) {
  const up = b.side === 1;
  const how = b.follow === 'WENT ON' ? `went on 20 points in ${b.follow_mins} min` : b.follow === 'REVERSED' ? `reversed 20 points in ${b.follow_mins} min` : 'went nowhere in 30 min';
  return {
    title: `🔔 3-sign break ${up ? '↑' : '↓'} ${fmt(b.level)} of ${time12(b.t)}: ${b.follow === 'WENT ON' ? 'went on' : b.follow === 'REVERSED' ? 'reversed' : 'flat'}`,
    body: `NIFTY ${how}${now ? ` (now ${fmt(now)})` : ''}. Its paper result is on the Break Check page.`,
  };
}

type Deps = {
  db: any;
  getKiteClient: () => any;
  /** The nearest-expiry NIFTY option at an exact strike. */
  findOption: (strike: number, type: 'CE' | 'PE', todayIst: string) => Promise<{ instrument_token: number; tradingsymbol: string; lot_size: number; expiry: string } | null>;
  /** Hands an alert to the app's one alert road (setup_alerts: in the app, and Telegram when the app is not on screen). */
  pushAlert: (a: { id: string; kind: string; dir: 'bull' | 'bear'; title: string; body: string }) => boolean;
  isTradingDay: (day: string) => boolean;
  /** False while another broker stands in for Zerodha: its history has no minute-by-minute open interest. */
  zerodha?: () => boolean;
  /** For the test: the clock, the candle reader, and whether to start the timer. */
  now?: () => number;
  history?: (token: number, day: string, pri: number) => Promise<Row[]>;
  timer?: boolean;
};

export function registerBreakCheck(app: any, D: Deps) {
  const now = D.now || (() => Date.now());
  D.db.exec(`CREATE TABLE IF NOT EXISTS break_check (
    id TEXT PRIMARY KEY, day TEXT, t INTEGER, side INTEGER, level INTEGER, close REAL, beyond REAL,
    run REAL, burst REAL, fresh REAL, signs INTEGER, which TEXT, def_oi REAL,
    follow TEXT, follow_mins INTEGER, pts15 REAL, pts30 REAL,
    opt_symbol TEXT, lot INTEGER, entry REAL, exit_a REAL, pnl_a REAL, exit_b REAL, pnl_b REAL,
    live INTEGER, alerted INTEGER DEFAULT 0, result_alerted INTEGER DEFAULT 0, done INTEGER DEFAULT 0, created INTEGER)`);
  D.db.exec('CREATE INDEX IF NOT EXISTS break_check_day ON break_check (day)');
  const q = {
    has: D.db.prepare('SELECT 1 FROM break_check WHERE id = ?'),
    put: D.db.prepare(`INSERT OR IGNORE INTO break_check (id, day, t, side, level, close, beyond, run, burst, fresh, signs, which, def_oi, live, created)
      VALUES (@id, @day, @t, @side, @level, @close, @beyond, @run, @burst, @fresh, @signs, @which, @def_oi, @live, @created)`),
    open: D.db.prepare('SELECT * FROM break_check WHERE day = ? AND done = 0 ORDER BY t'),
    follow: D.db.prepare('UPDATE break_check SET follow = ?, follow_mins = ? WHERE id = ?'),
    paper: D.db.prepare(`UPDATE break_check SET pts15 = @pts15, pts30 = @pts30, opt_symbol = @opt_symbol, lot = @lot, entry = @entry, exit_a = @exit_a, pnl_a = @pnl_a,
      exit_b = @exit_b, pnl_b = @pnl_b, done = @done WHERE id = @id`),
    alerted: D.db.prepare('UPDATE break_check SET alerted = 1 WHERE id = ?'),
    resultAlerted: D.db.prepare('UPDATE break_check SET result_alerted = 1 WHERE id = ?'),
    day: D.db.prepare('SELECT * FROM break_check WHERE day = ? ORDER BY t DESC'),
    three: D.db.prepare('SELECT * FROM break_check WHERE signs = 3 ORDER BY t DESC LIMIT 100'),
    all: D.db.prepare('SELECT day, signs, follow, pnl_a, pnl_b FROM break_check'),
  };

  const history = D.history || (async (token: number, day: string, pri: number): Promise<Row[]> => {
    const kc = D.getKiteClient();
    const rows: any[] = (await scheduleKite(() => kc.getHistoricalData(token, 'minute', `${day} 09:15:00`, `${day} 15:30:00`, false, true), { pri }, 'break-check')) || [];
    return rows.map((c: any) => [new Date(c.date).getTime(), +c.open, +c.high, +c.low, +c.close, +(c.volume || 0), c.oi == null ? 0 : +c.oi]);
  });

  // One day's working memory: the options already looked up and their candles. Small (a few dozen contracts).
  let mem: { day: string; inst: Map<string, any>; rows: Map<string, { at: number; m: Map<number, Row> }> } = { day: '', inst: new Map(), rows: new Map() };
  const option = async (day: string, strike: number, type: 'CE' | 'PE') => {
    const key = `${strike}${type}`;
    if (!mem.inst.has(key)) mem.inst.set(key, await D.findOption(strike, type, day));
    return mem.inst.get(key);
  };
  /** An option's candles for the day, read again unless what is held was read after `need` (a candle start) had become final. */
  const optionRows = async (day: string, strike: number, type: 'CE' | 'PE', need: number, pri: number): Promise<{ inst: any; m: Map<number, Row> } | null> => {
    const inst = await option(day, strike, type);
    if (!inst) return null;
    const key = `${strike}${type}`; const held = mem.rows.get(key);
    if (held && ((held.m.has(need) && held.at >= need + 60000 + SETTLE_MS) || now() - held.at < 4000)) return { inst, m: held.m };
    const m = new Map<number, Row>(); for (const r of await history(inst.instrument_token, day, pri)) m.set(r[0], r);
    mem.rows.set(key, { at: now(), m });
    return { inst, m };
  };

  const status: any = { state: 'starting', day: null, lastScan: null, lastCandle: null, error: null };
  let busy = false, nextAt = 0, dayDone = '';
  const tries = new Map<string, number>();              // an option that could not be read after the close: how often it was asked for

  /** One pass over today. Safe to call at any time and any number of times: everything it knows is in the table. */
  const scan = async (): Promise<void> => {
    if (busy) return; busy = true;
    try {
      const t = now(), day = istDay(t), mins = istMins(t);
      status.day = day;
      if (!D.isTradingDay(day)) { status.state = 'closed-day'; return; }
      if (mins < 9 * 60 + 16) { status.state = 'before'; return; }
      if (dayDone === day) { status.state = 'done'; return; }
      if (t < nextAt) return;
      if (D.zerodha && !D.zerodha()) { status.state = 'not-zerodha'; return; }
      const kc = D.history ? { access_token: 'test' } : D.getKiteClient();
      if (!kc || !kc.access_token) { status.state = 'no-login'; return; }
      if (mem.day !== day) {
        mem = { day, inst: new Map(), rows: new Map() }; tries.clear();
        D.db.prepare('UPDATE break_check SET done = 1 WHERE day < ? AND done = 0').run(day);      // an earlier day cut short stays as it was left
        // ROWS FILED FROM AN EARLY READ ARE RE-MADE (24 Dec 2026). Until that day's fix a live break was filed
        // about 6 seconds after its minute, from Zerodha's first candle (see SETTLE_MS): its close could be a few
        // points off, and some of those rows are breaks the final candles do not have. Today's are taken out here
        // and this same pass files the day again from final candles, as filled in later and without an alert.
        // Since the fix nothing is filed that early, so this finds rows only on the day the fix went out.
        const early = D.db.prepare('DELETE FROM break_check WHERE day = ? AND live = 1 AND created - (t + 60000) < ?').run(day, SETTLE_MS).changes;
        if (early) console.log(`[break-check] ${early} row(s) of ${day} were filed from an early candle; re-making them from final candles`);
      }
      const openMs = openMsOf(day);
      const spot = (await history(NIFTY, day, 1)).filter((r) => r[0] >= openMs && r[0] + 60000 + SETTLE_MS <= t);     // final candles only (see SETTLE_MS)
      // One pass a minute, PASS_MS in: by then the candle that closed at the top of the minute is final.
      const slot = Math.floor((t - PASS_MS) / 60000);
      const nextSlotAt = (slot + 1) * 60000 + PASS_MS;
      if (!spot.length) { status.state = 'watching'; status.lastScan = t; nextAt = nextSlotAt; return; }
      const last = spot[spot.length - 1];
      const dayOver = mins >= 15 * 60 + 31 || Math.floor((last[0] - openMs) / 60000) >= 374;
      // The minute this pass is for is sometimes served late: look again, for up to 25 seconds more.
      const expected = Math.min(slot * 60000 - 60000, openMs + 374 * 60000);
      let wait = !dayOver && last[0] < expected && t - (expected + 60000) < PASS_MS + 25000;

      // 1. New breaks.
      for (const b of findBreaks(spot)) {
        const row = spot[b.i]; const id = `${day}|${row[0]}|${b.side === 1 ? 'U' : 'D'}`;
        if (q.has.get(id)) continue;
        const age = t - (row[0] + 60000);
        const live = age <= 150000;
        const [ce, pe] = await Promise.all([optionRows(day, b.level, 'CE', row[0], live ? 1 : 2), optionRows(day, b.level, 'PE', row[0], live ? 1 : 2)]);
        // The options' candle for that minute can trail the index: come back, for up to 90 seconds after the close, rather than file a break without its signs.
        if (live && age < 90000 && !(ce?.m.has(row[0]) && pe?.m.has(row[0]))) { wait = true; continue; }
        const s = signsAt(b.side, row[0], ce?.m || new Map(), pe?.m || new Map());
        q.put.run({ id, day, t: row[0], side: b.side, level: b.level, close: row[4], beyond: (row[4] - b.level) * b.side,
          run: s.run, burst: s.burst, fresh: s.fresh, signs: s.signs, which: s.which, def_oi: s.defOi, live: live ? 1 : 0, created: t });
        console.log(`[break-check] ${time12(row[0])} ${b.side === 1 ? 'UP' : 'DOWN'} ${b.level} closed ${row[4]} | signs ${s.signs}/3 [${s.which}] run ${pct(s.run)} burst ${s.burst === null ? 'n/a' : s.burst.toFixed(1) + 'x'} fresh ${pct(s.fresh)}${live ? '' : ' (filled in later)'}`);
        if (s.signs === 3 && live) {
          const a = alertText({ t: row[0], side: b.side, level: b.level, close: row[4], ...s });
          try { if (D.pushAlert({ id: `b3|${id}`, kind: 'break3', dir: b.side === 1 ? 'bull' : 'bear', ...a })) q.alerted.run(id); } catch (e) { /* it is in the record regardless */ }
        }
      }

      // 2. How the open ones are ending, and their paper trades once nothing in them can still change.
      const idx = new Map<number, number>(); spot.forEach((r, k) => idx.set(r[0], k));
      let open = 0;
      for (const r of q.open.all(day) as any[]) {
        const i = idx.get(r.t); if (i === undefined) continue;
        const side: 1 | -1 = r.side === 1 ? 1 : -1;
        if (!r.follow) {
          const f = followOf(spot, i, side, dayOver);
          if (f.follow) {
            q.follow.run(f.follow, f.mins, r.id); r.follow = f.follow; r.follow_mins = f.mins;
            if (r.signs === 3 && r.alerted && !r.result_alerted) {
              const a = resultText(r, last[4]);
              try { if (D.pushAlert({ id: `b3r|${r.id}`, kind: 'break3', dir: side === 1 ? 'bull' : 'bear', ...a })) q.resultAlerted.run(r.id); } catch (e) { /* on the page regardless */ }
            }
          }
        }
        if (!(dayOver || spot.length - 1 >= i + RULE.window + 1)) { open++; continue; }
        // The ATM option is read once, now that its whole window is there.
        const blank = paperOf(spot, i, side, r.level, openMs, null, dayOver);
        let opt: { inst: any; m: Map<number, Row> } | null = null;
        if (blank.traded) {
          try { opt = await optionRows(day, atmOf(r.close), side === 1 ? 'CE' : 'PE', spot[Math.min(i + RULE.window + 1, spot.length - 1)][0], 2); } catch (e) { opt = null; }
          // Not read (Zerodha not answering, or no such contract): ask again on the next passes, five times, then file the break without a trade.
          if (!opt) { const k = (tries.get(r.id) || 0) + 1; tries.set(r.id, k); if (k < 5) { open++; continue; } }
        }
        const p = paperOf(spot, i, side, r.level, openMs, opt ? opt.m : null, dayOver, opt?.inst?.lot_size || RULE.lot);
        q.paper.run({ id: r.id, pts15: p.pts15, pts30: p.pts30, opt_symbol: opt?.inst?.tradingsymbol || null, lot: opt?.inst?.lot_size || null,
          entry: p.entry, exit_a: p.exitA, pnl_a: p.pnlA, exit_b: p.exitB, pnl_b: p.pnlB, done: 1 });
      }
      status.state = dayOver ? 'closed' : 'watching'; status.lastScan = t; status.lastCandle = last[0]; status.error = null;
      nextAt = wait ? t + 4000 : nextSlotAt;
      if (dayOver && !open && !wait) { dayDone = day; status.state = 'done'; }
    } catch (e: any) {
      status.error = String(e?.message || e); status.lastScan = now();
      nextAt = now() + 20000;                           // a failed read is tried again in twenty seconds, not on every tick
    } finally { busy = false; }
  };
  if (D.timer !== false) { setInterval(() => { scan().catch(() => {}); }, 5000); }

  // THE PAGE'S ONE READ. Local table only: asking for it never reaches Zerodha.
  app.get('/api/break-check', (_req: any, res: any) => {
    try {
      const day = istDay(now());
      const all = q.all.all() as any[];
      const tally = (rows: any[]) => {
        const n = (f: string) => rows.filter((r) => r.follow === f).length;
        const a = rows.filter((r) => r.pnl_a !== null), b = rows.filter((r) => r.pnl_b !== null);
        const sum = (xs: any[], k: string) => xs.reduce((s, r) => s + r[k], 0);
        return { breaks: rows.length, wentOn: n('WENT ON'), reversed: n('REVERSED'), flat: n('FLAT'), open: rows.filter((r) => !r.follow).length,
          trades: a.length, exitA: a.length ? Math.round(sum(a, 'pnl_a') / a.length) : null, exitATotal: Math.round(sum(a, 'pnl_a')),
          exitB: b.length ? Math.round(sum(b, 'pnl_b') / b.length) : null, exitBTotal: Math.round(sum(b, 'pnl_b')) };
      };
      const days = [...new Set(all.map((r) => r.day))].sort();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, status: { ...status, today: day, trading: D.isTradingDay(day) }, rule: RULE, fiveYears: FIVE_YEARS,
        since: days[0] || null, days: days.length,
        today: q.day.all(day), three: q.three.all(),
        record: { all: tally(all), three: tally(all.filter((r) => r.signs === 3)) } });
    } catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e) }); }
  });
  console.log('[break-check] registered: NIFTY 50-point level breaks, three signs, paper record (no orders)');
  return { scan, status };
}
