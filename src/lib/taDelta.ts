// ONLY TODAY'S CANDLES TRAVEL (4 Dec 2026).
//
// Martin: "I have been requesting you to improve the candlestick refreshing and
// the chart loading time when I add a new chart/switch between charts or time
// frames. It still hasn't been solved. ... Fix it permanently or find a
// solution".
//
// What was measured, on the built app against a stand-in broker as slow as the
// real one and a line like his phone's to the server: every reader of candles
// asked for the WHOLE list every time — 40 days of 1-minute candles is 10,500
// of them, 1.4 MB, 290 KB zipped — and there are many readers: the chart
// itself every 15 seconds, its "decision" copy every 15, the breaker blocks of
// five other timeframes, the exit zones. Sitting still on ScalperX the phone
// took in 3.5 MB a minute. A tap on a new chart then waited behind all of it.
//
// But candles before today cannot change, and both ends already know that: the
// server itself asks the broker only for today's (server/history_tail.ts). So
// the phone now keeps each list it has been sent, and asks only for the candles
// from midnight (IST) on. The answer says how many candles the whole list has
// and carries a fingerprint of the part the phone is expected to hold already;
// if the phone's part is not exactly that — a candle short, a price different,
// the window moved on — the answer is refused and the whole list is asked for
// once. So what a reader is handed is the same list a full download would give:
// the tests check exactly that, candle for candle.
//
// This file is the arithmetic of it, shared by the server (sliceTa) and the
// phone (mergeTaDelta). Nothing here fetches anything.

export interface TaData { candles: any[]; [k: string]: any }

const IST_MS = 5.5 * 3600000;

/** Midnight (IST) of the day `ms` falls in, as unix seconds: the cut both ends use. */
export function istMidnightSec(ms: number): number {
  return Math.floor((Math.floor((ms + IST_MS) / 86400000) * 86400000 - IST_MS) / 1000);
}

/**
 * A fingerprint of candles [0, cut): how many there are and the sums of their
 * four prices in paise. Whole numbers, so both ends get the same answer from
 * the same candles whatever order of arithmetic the machine prefers.
 */
export function taSig(cs: any[], cut: number): string {
  let o = 0, h = 0, l = 0, c = 0;
  const n = Math.max(0, Math.min(cut, cs.length));
  for (let i = 0; i < n; i++) {
    const x = cs[i];
    o += Math.round(x.open * 100); h += Math.round(x.high * 100); l += Math.round(x.low * 100); c += Math.round(x.close * 100);
  }
  return `${n}:${o}:${h}:${l}:${c}`;
}

/** Index of the first candle at or after `iso`. The times are UTC ISO strings of one shape, which sort as the times do. */
export function firstAtOrAfter(cs: any[], iso: string): number {
  let lo = 0, hi = cs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (String(cs[m].time) < iso) lo = m + 1; else hi = m; }
  return lo;
}

const isoOf = (sec: number) => new Date(sec * 1000).toISOString();

/**
 * SERVER. The answer for a reader that already holds everything before `since`
 * (unix seconds), or that wants only the newest `bars` for a first picture.
 * With neither, the whole list, with its count. Placeholder data is never cut.
 */
export function sliceTa(data: any, q: { since?: number; bars?: number }): any {
  const cs = data?.candles;
  if (!data || data.isMock || !Array.isArray(cs)) return data;
  const n = cs.length, first = n ? cs[0].time : null;
  const since = Number(q.since) || 0, bars = Math.floor(Number(q.bars) || 0);
  if (since > 0) {
    const cut = firstAtOrAfter(cs, isoOf(since));
    return { ...data, candles: cs.slice(cut), total: n, first, since, sig: taSig(cs, cut) };
  }
  if (bars > 0 && n > bars) return { ...data, candles: cs.slice(n - bars), total: n, first, partial: true };
  return { ...data, total: n, first };
}

/** Is this answer the whole list (not the newest part, and not the quick first copy)? */
export function isWholeTa(resp: any): boolean {
  if (!resp || !Array.isArray(resp.candles)) return false;
  if (resp.partial) return false;
  return typeof resp.total !== 'number' || resp.total === resp.candles.length;
}

/**
 * PHONE. Put a "since" answer on the end of the list already held. Returns the
 * whole list as a full download would give it, or null when the held part is
 * not what the server says it should be (then the whole list is asked for).
 */
export function mergeTaDelta(base: TaData | null | undefined, resp: any): TaData | null {
  if (!base || !Array.isArray(base.candles) || !resp || !Array.isArray(resp.candles)) return null;
  if (typeof resp.total !== 'number' || !(Number(resp.since) > 0) || typeof resp.sig !== 'string') return null;   // not a "since" answer
  const bc = base.candles;
  const from = resp.first ? firstAtOrAfter(bc, String(resp.first)) : 0;      // the server's window has moved on: its far end drops off
  const to = firstAtOrAfter(bc, isoOf(Number(resp.since)));
  if (to < from) return null;
  const kept = from === 0 && to === bc.length ? bc : bc.slice(from, to);
  if (kept.length + resp.candles.length !== resp.total) return null;
  if (kept.length && resp.first && String(kept[0].time) !== String(resp.first)) return null;
  if (taSig(kept, kept.length) !== resp.sig) return null;
  const { since: _s, sig: _g, ...rest } = resp;
  return { ...rest, candles: kept.concat(resp.candles) };
}
