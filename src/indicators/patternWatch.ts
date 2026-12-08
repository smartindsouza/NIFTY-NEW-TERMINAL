// PATTERN WATCH (8 Dec 2026).
//
// Martin, with five cheat sheets (trading symbols, chart patterns, bearish candle
// confirmations, price-action concepts, supply/demand patterns) and a sixth, the
// "Institutional Price Action" sheet (Quasimodo, fakeouts, compression): "I want
// you build a watch in the app for every 10 mins only during market hours to
// check for these patterns and signal me a buy or sell on the chart based on the
// above patterns and logic. Do not provide any explanations on the chart. Use it
// on the 5 mins and 1 minute time frame and add it to the chart indicator. I need
// a time frame selection setting for that indicator as well."
//
// WHAT IS LOOKED FOR, on the candles of one timeframe (1 or 5 min). Every rule
// reads only candles that had closed by then, and only today's (a pattern does
// not span the night). A signal is the candle on which the pattern COMPLETES:
//   1. Double / triple top and bottom: two or three swing highs (lows) level
//      within half an ATR, the neckline closed through.
//   2. Head and shoulders, inverse: three swings, the middle the extreme,
//      the shoulders level within an ATR, the neckline closed through.
//   3. Triangles, wedges and flags: the last two swing highs and two swing lows
//      make two lines that hold the price; a strong close outside one of them
//      is a buy (above) or a sell (below) — ascending, descending, symmetrical,
//      rising/falling wedge, bull/bear flag alike: the side it breaks is the call.
//   4. Quasimodo (QM): high, low, higher high, lower low (or the mirror); the
//      price comes back to the first high (the QM level) and closes away from
//      it with a bearish (bullish) candle.
//   5. Fakeout / liquidity grab: a wick through the latest swing high (low) not
//      yet closed beyond, the candle closing back below (above) it with a long
//      wick — the stop hunt of the sheets' "fresh liquidity" and fakeouts.
//   6. Supply / demand retest: a base of small candles before a strong move;
//      the first return into it, rejected by a confirmation candle (engulfing,
//      pin bar, harami, or a strong close away).
//   7. Reversal candles where they mean something: engulfing, hammer / hanging
//      man, morning / evening star — only at the day's 20-candle low (high)
//      after a move into it.
//   8. Break and retest: a swing high (low) closed through, then the first
//      return to it holding, closed away with the break.
// Doji and spinning tops are indecision on the sheet: never a signal alone.
// A candle that qualifies both ways gives nothing.
//
// THE WATCH: every 10 minutes from 9:20 AM to 3:30 PM (IST) the candles closed
// since the last look are checked, and at most one signal is reported — the
// latest. So a signal shows up to 10 minutes after its candle, at the candle.

export interface PwBar { time: number; open: number; high: number; low: number; close: number }
export interface PwSignal { time: number; idx: number; side: 'buy' | 'sell'; pattern: string; scanAt: number }

const IST = 19800;
const dayOf = (t: number) => Math.floor((t + IST) / 86400);
const secOfDay = (t: number) => ((t + IST) % 86400 + 86400) % 86400;
const OPEN = 9 * 3600 + 15 * 60, CLOSE = 15 * 3600 + 30 * 60;
export const PW_SCAN_FIRST = 9 * 3600 + 20 * 60, PW_SCAN_EVERY = 600;

function atrOf(b: PwBar[], n = 14): number[] {
  const tr = b.map((x, i) => i === 0 ? x.high - x.low
    : Math.max(x.high - x.low, Math.abs(x.high - b[i - 1].close), Math.abs(x.low - b[i - 1].close)));
  const out: number[] = new Array(b.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < b.length; i++) {
    sum += tr[i];
    if (i >= n) sum -= tr[i - n];
    out[i] = sum / Math.min(i + 1, n);
  }
  return out;
}

type Piv = { idx: number; price: number };

/**
 * Every signal in `bars` (one timeframe, oldest first), as the 10-minute watch
 * would have reported it. `tfMin` sets the swing size (3 candles each side on
 * 1 minute, 2 on 5).
 */
export function patternWatch(bars: PwBar[], tfMin: number): PwSignal[] {
  const n = bars.length;
  if (n < 30) return [];
  const k = tfMin <= 1 ? 3 : 2;
  const atr = atrOf(bars);
  const day = bars.map((b) => dayOf(b.time));
  // swing highs / lows; a swing at j is known only at j + k
  const isPH: boolean[] = new Array(n).fill(false), isPL: boolean[] = new Array(n).fill(false);
  for (let j = k; j < n - k; j++) {
    let ph = true, pl = true;
    for (let d = 1; d <= k; d++) {
      if (!(bars[j].high > bars[j - d].high && bars[j].high >= bars[j + d].high)) ph = false;
      if (!(bars[j].low < bars[j - d].low && bars[j].low <= bars[j + d].low)) pl = false;
    }
    isPH[j] = ph; isPL[j] = pl;
  }
  const LOOK = tfMin <= 1 ? 120 : 75;
  const pivotsAt = (i: number) => {
    const hs: Piv[] = [], ls: Piv[] = [];
    for (let j = Math.max(0, i - LOOK); j <= i - k; j++) {
      if (day[j] !== day[i]) continue;
      if (isPH[j]) hs.push({ idx: j, price: bars[j].high });
      if (isPL[j]) ls.push({ idx: j, price: bars[j].low });
    }
    return { hs, ls };
  };
  const body = (b: PwBar) => Math.abs(b.close - b.open);
  const range = (b: PwBar) => Math.max(1e-9, b.high - b.low);
  const upWick = (b: PwBar) => b.high - Math.max(b.open, b.close);
  const dnWick = (b: PwBar) => Math.min(b.open, b.close) - b.low;
  const bull = (b: PwBar) => b.close > b.open, bear = (b: PwBar) => b.close < b.open;
  const firstToday = (i: number) => { let s = i; while (s > 0 && day[s - 1] === day[i]) s--; return s; };
  const closedBeyond = (from: number, to: number, level: number, above: boolean) => {
    for (let j = from; j <= to; j++) if (above ? bars[j].close > level : bars[j].close < level) return true;
    return false;
  };

  // used by rule 6: supply / demand zones, built as we go
  type Zone = { lo: number; hi: number; side: 'supply' | 'demand'; madeAt: number; touched: boolean };
  const zones: Zone[] = [];

  const at = (i: number): { side: 'buy' | 'sell'; pattern: string } | null => {
    const a = atr[i];
    if (!(a > 0) || i < 3) return null;
    const c = bars[i], p = bars[i - 1];
    const s0 = firstToday(i);
    if (i - s0 < 6) return null;
    const { hs, ls } = pivotsAt(i);
    const buys: string[] = [], sells: string[] = [];
    const crossDown = (lvl: number) => c.close < lvl && p.close >= lvl;
    const crossUp = (lvl: number) => c.close > lvl && p.close <= lvl;

    // 1. double / triple top & bottom
    if (hs.length >= 2) {
      const h2 = hs[hs.length - 1], h1 = hs[hs.length - 2];
      if (Math.abs(h1.price - h2.price) <= 0.5 * a && h2.idx - h1.idx >= 4 && i - h2.idx <= 25) {
        let neck = Infinity; for (let j = h1.idx; j <= h2.idx; j++) neck = Math.min(neck, bars[j].low);
        const top = Math.max(h1.price, h2.price);
        if (top - neck >= 1.5 * a && crossDown(neck) && !closedBeyond(h2.idx, i - 1, neck, false)) {
          let hi = 0; for (let j = h2.idx + 1; j <= i; j++) hi = Math.max(hi, bars[j].high);
          if (hi <= top + 0.25 * a) sells.push('double top');
        }
      }
    }
    if (ls.length >= 2) {
      const l2 = ls[ls.length - 1], l1 = ls[ls.length - 2];
      if (Math.abs(l1.price - l2.price) <= 0.5 * a && l2.idx - l1.idx >= 4 && i - l2.idx <= 25) {
        let neck = -Infinity; for (let j = l1.idx; j <= l2.idx; j++) neck = Math.max(neck, bars[j].high);
        const bot = Math.min(l1.price, l2.price);
        if (neck - bot >= 1.5 * a && crossUp(neck) && !closedBeyond(l2.idx, i - 1, neck, true)) {
          let lo = Infinity; for (let j = l2.idx + 1; j <= i; j++) lo = Math.min(lo, bars[j].low);
          if (lo >= bot - 0.25 * a) buys.push('double bottom');
        }
      }
    }

    // 2. head & shoulders / inverse
    if (hs.length >= 3) {
      const [A, B, C] = hs.slice(-3);
      if (B.price > A.price + 0.5 * a && B.price > C.price + 0.5 * a && Math.abs(A.price - C.price) <= a && i - C.idx <= 25) {
        let t1 = Infinity, t2 = Infinity;
        for (let j = A.idx; j <= B.idx; j++) t1 = Math.min(t1, bars[j].low);
        for (let j = B.idx; j <= C.idx; j++) t2 = Math.min(t2, bars[j].low);
        const neck = Math.min(t1, t2);
        if (crossDown(neck) && !closedBeyond(C.idx, i - 1, neck, false)) sells.push('head and shoulders');
      }
    }
    if (ls.length >= 3) {
      const [A, B, C] = ls.slice(-3);
      if (B.price < A.price - 0.5 * a && B.price < C.price - 0.5 * a && Math.abs(A.price - C.price) <= a && i - C.idx <= 25) {
        let t1 = -Infinity, t2 = -Infinity;
        for (let j = A.idx; j <= B.idx; j++) t1 = Math.max(t1, bars[j].high);
        for (let j = B.idx; j <= C.idx; j++) t2 = Math.max(t2, bars[j].high);
        const neck = Math.max(t1, t2);
        if (crossUp(neck) && !closedBeyond(C.idx, i - 1, neck, true)) buys.push('inverse head and shoulders');
      }
    }

    // 3. triangles / wedges / flags: two lines holding the price, a strong close outside
    if (hs.length >= 2 && ls.length >= 2) {
      const [ha, hb] = hs.slice(-2), [la, lb] = ls.slice(-2);
      const start = Math.min(ha.idx, la.idx), last = Math.max(hb.idx, lb.idx);
      if (last - start >= 8 && i - last <= 15 && i - start <= 60) {
        const up = (x: number) => ha.price + (hb.price - ha.price) * (x - ha.idx) / (hb.idx - ha.idx);
        const dn = (x: number) => la.price + (lb.price - la.price) * (x - la.idx) / (lb.idx - la.idx);
        const w0 = up(start) - dn(start), w1 = up(i) - dn(i);
        if (w0 > 1.2 * a && w1 > 0 && w1 <= w0 * 1.15) {
          let inside = true;
          for (let j = start; j < i; j++) if (bars[j].close > up(j) + 0.2 * a || bars[j].close < dn(j) - 0.2 * a) { inside = false; break; }
          if (inside && body(c) >= 0.5 * a) {
            if (c.close > up(i) + 0.1 * a && bull(c)) buys.push('breakout');
            else if (c.close < dn(i) - 0.1 * a && bear(c)) sells.push('breakdown');
          }
        }
      }
    }

    // 4. Quasimodo
    if (hs.length >= 2 && ls.length >= 2) {
      // bearish: H1 < L1? sequence H1, L1, H2 (> H1), L2 (< L1); return to H1
      const H2 = hs[hs.length - 1], H1 = hs[hs.length - 2];
      const L2 = ls[ls.length - 1];
      const L1 = [...ls].reverse().find((l) => l.idx > H1.idx && l.idx < H2.idx);
      if (L1 && H1.idx < L1.idx && L1.idx < H2.idx && H2.idx < L2.idx && H2.price > H1.price + 0.3 * a && L2.price < L1.price - 0.3 * a && i - L2.idx <= 30) {
        const lvl = H1.price;
        let touchedBefore = false; for (let j = L2.idx + 1; j < i; j++) if (bars[j].high >= lvl - 0.2 * a) { touchedBefore = true; break; }
        if (!touchedBefore && c.high >= lvl - 0.2 * a && c.close < lvl && bear(c) && c.high <= H2.price) sells.push('quasimodo');
      }
      const Lb2 = ls[ls.length - 1], Lb1 = ls[ls.length - 2];
      const Hb2 = hs[hs.length - 1];
      const Hb1 = [...hs].reverse().find((h) => h.idx > Lb1.idx && h.idx < Lb2.idx);
      if (Hb1 && Lb1.idx < Hb1.idx && Hb1.idx < Lb2.idx && Lb2.idx < Hb2.idx && Lb2.price < Lb1.price - 0.3 * a && Hb2.price > Hb1.price + 0.3 * a && i - Hb2.idx <= 30) {
        const lvl = Lb1.price;
        let touchedBefore = false; for (let j = Hb2.idx + 1; j < i; j++) if (bars[j].low <= lvl + 0.2 * a) { touchedBefore = true; break; }
        if (!touchedBefore && c.low <= lvl + 0.2 * a && c.close > lvl && bull(c) && c.low >= Lb2.price) buys.push('quasimodo');
      }
    }

    // 5. fakeout / liquidity grab at the latest swing
    if (hs.length) {
      const h = hs[hs.length - 1];
      if (i - h.idx <= 40 && !closedBeyond(h.idx + 1, i - 1, h.price, true) && c.high > h.price + 0.05 * a && c.close < h.price && bear(c) && upWick(c) >= 0.5 * range(c)) {
        let hiSince = 0; for (let j = h.idx + 1; j < i; j++) hiSince = Math.max(hiSince, bars[j].high);
        if (hiSince <= h.price) sells.push('fakeout');
      }
    }
    if (ls.length) {
      const l = ls[ls.length - 1];
      if (i - l.idx <= 40 && !closedBeyond(l.idx + 1, i - 1, l.price, false) && c.low < l.price - 0.05 * a && c.close > l.price && bull(c) && dnWick(c) >= 0.5 * range(c)) {
        let loSince = Infinity; for (let j = l.idx + 1; j < i; j++) loSince = Math.min(loSince, bars[j].low);
        if (loSince >= l.price) buys.push('fakeout');
      }
    }

    // confirmation candles (sheet: engulfing, pin bar, harami, double doji / hammer, strong close)
    const bearConfirm = (bear(c) && bull(p) && c.open >= p.close && c.close <= p.open)            // engulfing
      || (upWick(c) >= 2 * body(c) && upWick(c) >= 0.6 * range(c))                                 // pin bar
      || (bull(p) && body(p) >= 0.6 * a && bear(c) && c.high <= p.high && c.low >= p.low)          // harami
      || (bear(c) && c.close <= c.low + 0.3 * range(c) && body(c) >= 0.5 * a);                      // strong close down
    const bullConfirm = (bull(c) && bear(p) && c.open <= p.close && c.close >= p.open)
      || (dnWick(c) >= 2 * body(c) && dnWick(c) >= 0.6 * range(c))
      || (bear(p) && body(p) >= 0.6 * a && bull(c) && c.high <= p.high && c.low >= p.low)
      || (bull(c) && c.close >= c.high - 0.3 * range(c) && body(c) >= 0.5 * a);

    // 6. supply / demand retest (zones made earlier today)
    for (const z of zones) {
      if (z.touched || z.madeAt >= i - 4 || day[z.madeAt] !== day[i]) continue;
      if (z.side === 'supply') {
        if (c.close > z.hi) { z.touched = true; continue; }        // broken: gone
        if (c.high >= z.lo) { z.touched = true; if (bearConfirm && c.close < z.hi) sells.push('supply retest'); }
      } else {
        if (c.close < z.lo) { z.touched = true; continue; }
        if (c.low <= z.hi) { z.touched = true; if (bullConfirm && c.close > z.lo) buys.push('demand retest'); }
      }
    }

    // 7. reversal candles at the day's 20-candle extreme after a move into it
    {
      const from = Math.max(s0, i - 20);
      let lo = Infinity, hi = -Infinity;
      for (let j = from; j < i - 1; j++) { lo = Math.min(lo, bars[j].low); hi = Math.max(hi, bars[j].high); }
      const atLow = Math.min(c.low, p.low) <= lo + 0.1 * a, atHigh = Math.max(c.high, p.high) >= hi - 0.1 * a;
      const fell = i - 4 >= s0 && bars[i - 4].close - p.close >= 1.0 * a;
      const rose = i - 4 >= s0 && p.close - bars[i - 4].close >= 1.0 * a;
      const pp = bars[i - 2];
      if (atLow && fell) {
        if (bull(c) && bear(p) && c.open <= p.close && c.close >= p.open && body(c) >= 0.4 * a) buys.push('bullish engulfing');
        else if (dnWick(c) >= 2 * body(c) && upWick(c) <= Math.max(body(c), 0.1 * range(c)) && range(c) >= 0.6 * a) buys.push('hammer');
        else if (bear(pp) && body(pp) >= 0.8 * a && body(p) <= 0.3 * a && bull(c) && c.close >= (pp.open + pp.close) / 2) buys.push('morning star');
      }
      if (atHigh && rose) {
        if (bear(c) && bull(p) && c.open >= p.close && c.close <= p.open && body(c) >= 0.4 * a) sells.push('bearish engulfing');
        else if (dnWick(c) >= 2 * body(c) && upWick(c) <= Math.max(body(c), 0.1 * range(c)) && range(c) >= 0.6 * a) sells.push('hanging man');
        else if (upWick(c) >= 2 * body(c) && dnWick(c) <= Math.max(body(c), 0.1 * range(c)) && range(c) >= 0.6 * a) sells.push('shooting star');
        else if (bull(pp) && body(pp) >= 0.8 * a && body(p) <= 0.3 * a && bear(c) && c.close <= (pp.open + pp.close) / 2) sells.push('evening star');
      }
    }

    // 8. break and retest
    for (const h of hs.slice(-3)) {
      let b = -1; for (let j = h.idx + 1; j < i; j++) if (bars[j].close > h.price + 0.1 * a) { b = j; break; }
      if (b < 0 || i - b < 3 || i - b > 25) continue;
      let back = false; for (let j = b + 1; j < i; j++) if (bars[j].low <= h.price + 0.2 * a) { back = true; break; }
      if (!back && c.low <= h.price + 0.2 * a && c.close > h.price && bullConfirm) { buys.push('break and retest'); break; }
    }
    for (const l of ls.slice(-3)) {
      let b = -1; for (let j = l.idx + 1; j < i; j++) if (bars[j].close < l.price - 0.1 * a) { b = j; break; }
      if (b < 0 || i - b < 3 || i - b > 25) continue;
      let back = false; for (let j = b + 1; j < i; j++) if (bars[j].high >= l.price - 0.2 * a) { back = true; break; }
      if (!back && c.high >= l.price - 0.2 * a && c.close < l.price && bearConfirm) { sells.push('break and retest'); break; }
    }

    if (buys.length && sells.length) return null;
    if (buys.length) return { side: 'buy', pattern: buys[0] };
    if (sells.length) return { side: 'sell', pattern: sells[0] };
    return null;
  };

  // walk the candles; zones are recorded from the strong candle that leaves a base
  const hits: { idx: number; side: 'buy' | 'sell'; pattern: string }[] = [];
  for (let i = 1; i < n; i++) {
    const s = secOfDay(bars[i].time);
    if (s >= OPEN && s < CLOSE) {
      const r = at(i);
      if (r) hits.push({ idx: i, ...r });
    }
    const a = atr[i], c = bars[i], p = bars[i - 1];
    if (a > 0 && Math.abs(c.close - c.open) >= 1.5 * a && (p.high - p.low) <= 1.0 * a && day[i] === day[i - 1]) {
      zones.push({ lo: p.low, hi: p.high, side: c.close < c.open ? 'supply' : 'demand', madeAt: i, touched: false });
      if (zones.length > 40) zones.shift();
    }
  }

  // the watch: every 10 minutes, the latest signal among the candles closed since the last look
  const out: PwSignal[] = [];
  const tfS = Math.max(1, tfMin) * 60;
  let h = 0;
  const byScan = new Map<number, typeof hits[number]>();
  for (; h < hits.length; h++) {
    const b = bars[hits[h].idx];
    const end = b.time + tfS;                                     // the candle's close
    const d = Math.floor((end + IST) / 86400) * 86400 - IST;      // its IST midnight
    let off = end - d;
    if (off < PW_SCAN_FIRST) off = PW_SCAN_FIRST;
    const scan = d + Math.ceil((off - PW_SCAN_FIRST) / PW_SCAN_EVERY) * PW_SCAN_EVERY + PW_SCAN_FIRST;
    if (secOfDay(scan) > CLOSE) continue;                         // after 3:30: no look
    byScan.set(scan, hits[h]);                                    // later candles replace earlier: the latest wins
  }
  for (const [scan, x] of [...byScan.entries()].sort((p, q) => p[0] - q[0])) {
    out.push({ time: bars[x.idx].time, idx: x.idx, side: x.side, pattern: x.pattern, scanAt: scan });
  }
  return out;
}
