// THE CHART'S CLOSED CANDLES, CHECKED AGAINST THE SERVER'S (4 Dec 2026).
//
// Martin: "The candlestick sometimes show odd when the chart is open for a long
// time". A chart open all day draws most of its candles itself, from the live
// prices as they arrive, and a candle drawn that way is not quite the broker's:
//   - it opened at the previous candle's close (the broker's opens at its first
//     price), and that close was counted in its high or low — a wick the broker's
//     candle does not have;
//   - a price that came late, twice, or not at all (a weak line, the phone
//     asleep for a few seconds) leaves a high, a low or a close that is wrong;
//   - it has no volume.
// The check that was meant to catch this looked at the newest three closed
// candles, once a minute, and only for a close that differed or a wick that was
// MISSING. A wrong open, and a wick that should not be there, were never put
// right, and a candle that went wrong further back than three stayed wrong until
// the chart was loaded again — which is what his refresh did.
//
// Now every closed candle the server has for the last few hundred is compared
// with the chart's — open, high, low, close and volume — and each one that
// differs is rewritten with the server's, in place (the view is kept). A candle
// the chart does not have at all is a hole, which the chart's own hole check
// deals with by loading the history again (src/lib/candleGaps.ts).

export interface Bar { time: number; open: number; high: number; low: number; close: number; volume?: number; rsi14?: number; [k: string]: any }

/** How far apart two prices may be and still be the same price: a tenth of a paisa on any price. */
export const SAME_PRICE = 0.001;

/**
 * Put a finished candle into the list of finished live candles: in time order,
 * one per time (a later copy of a time replaces the earlier one, unless
 * `replace` is false: a candle the live prices finished must not undo a copy
 * the server has already put right). The list is kept to `cap` candles, the
 * oldest going first.
 */
export function putClosed(arc: Bar[], bar: Bar, cap = 600, replace = true): void {
  let i = arc.length - 1;
  while (i >= 0 && arc[i].time > bar.time) i--;
  if (i >= 0 && arc[i].time === bar.time) { if (replace) arc[i] = bar; }
  else arc.splice(i + 1, 0, bar);
  if (arc.length > cap) arc.splice(0, arc.length - cap);
}

export interface SyncResult {
  /** Server candles to write over the chart's (each differs from what is drawn). */
  fixes: Bar[];
  /** Times of closed server candles the chart does not have at all. */
  missing: number[];
  /** A few words on the first differences, for the health report. */
  detail: string;
}

const differs = (a: number | undefined, b: number | undefined) => !(Math.abs((a ?? NaN) - (b ?? NaN)) <= SAME_PRICE);

/**
 * Compare the server's CLOSED candles (times already on the chart's grid, oldest
 * first) with the chart's. `chart` holds what is drawn, by time. Candles older
 * than the chart's first are not the chart's business.
 */
export function closedBarFixes(serverClosed: Bar[], chart: Map<number, Bar>, firstChartTime: number): SyncResult {
  const fixes: Bar[] = [], missing: number[] = [], notes: string[] = [];
  for (const s of serverClosed) {
    if (!(s.time >= firstChartTime)) continue;
    if (![s.open, s.high, s.low, s.close].every(Number.isFinite) || s.high < s.low) continue;   // never write a broken candle
    const o = chart.get(s.time);
    if (!o) { missing.push(s.time); continue; }
    const bad: string[] = [];
    if (differs(o.open, s.open)) bad.push(`o ${o.open}>${s.open}`);
    if (differs(o.high, s.high)) bad.push(`h ${o.high}>${s.high}`);
    if (differs(o.low, s.low)) bad.push(`l ${o.low}>${s.low}`);
    if (differs(o.close, s.close)) bad.push(`c ${o.close}>${s.close}`);
    if ((s.volume || 0) > 0 && (o.volume || 0) !== s.volume) bad.push('v');
    if (!bad.length) continue;
    fixes.push({ ...s });
    if (notes.length < 3) notes.push(`${hhmm(s.time)} ${bad.join(' ')}`);
  }
  return { fixes, missing, detail: notes.join('; ') };
}

const hhmm = (sec: number) => new Date((sec + 19800) * 1000).toISOString().slice(11, 16);

/**
 * The last start of a candle inside the session, on the session's own grid. A
 * candle of `durationSec` counted from `sessionStartSec` whose start is after
 * this would begin after the session has ended.
 *
 * (4 Dec 2026) The chart used `session end - one candle` for this, which is a
 * time on the grid only when the candle divides the session evenly. It does not
 * for 3, 10, 15, 30, 60 or 240 minutes, so every price after that time was put
 * on a candle that does not exist: on the 4-hour chart every afternoon price
 * went on an "11:40" candle, on the hourly the last half hour on "14:40", on the
 * 30-minute on "15:10". The broker's candles are on the grid (13:15, 15:15), so
 * the chart and the server disagreed for the rest of the day.
 */
export function lastGridStart(sessionStartSec: number, sessionEndSec: number, durationSec: number): number {
  if (!(durationSec > 0) || sessionEndSec <= sessionStartSec) return sessionStartSec;
  return sessionStartSec + Math.floor((sessionEndSec - sessionStartSec - 1) / durationSec) * durationSec;
}
