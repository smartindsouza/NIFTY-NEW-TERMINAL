// CANDLES THE CHART NEVER GOT (3 Dec 2026). Martin: "sometimes after a long break
// of inactivity the candlesticks seem to change and I need to refresh the app to
// fix it."
//
// What happens. The chart is built once from the server's history and then kept
// going by live ticks. While the phone is asleep or the app is in the background
// nothing runs, so no candle is added. When he comes back the first tick opens
// a candle at the present time, straight after the last one drawn before the
// break: every candle in between is missing, and since the chart places candles
// side by side with no room for the ones it does not have, the picture simply
// looks like different candles. The candle that was forming when the screen went
// dark stays frozen where it was, and the new one starts from that old price.
//
// The 15-second check behind the chart did not catch it: it looks for the
// server being two candles AHEAD of the chart's newest, and the tick has just
// made the chart's newest the current one; its audit of closed candles looks at
// the last three only. So everything older than three candles stayed wrong
// until the page was reloaded.
//
// This is the test for it: of the server's recent closed candles, which does the
// chart not have? The newest few are left to the audit (it repairs them in
// place); anything older that is missing means the chart has a hole, and the
// answer is to load the history again.

/**
 * @param serverClosed  start times (unix seconds, on the chart's grid) of the server's CLOSED candles, oldest first
 * @param ours          start times of every candle the chart holds
 * @param oursFirst     the oldest candle the chart holds; nothing before it is expected
 * @param skipNewest    how many of the newest closed candles to leave to the in-place audit
 * @param lookBack      how many closed candles back to look
 */
export function missingClosedBars(serverClosed: number[], ours: Set<number>, oursFirst: number, skipNewest = 3, lookBack = 120): number[] {
  if (!Number.isFinite(oursFirst)) return [];
  const end = serverClosed.length - Math.max(0, skipNewest);
  const out: number[] = [];
  for (let i = Math.max(0, end - lookBack); i < end; i++) {
    const t = serverClosed[i];
    if (Number.isFinite(t) && t >= oursFirst && !ours.has(t)) out.push(t);
  }
  return out;
}

/**
 * Load the history again for these missing candles? Not when the same set was
 * already tried: a candle the server lists but the chart never draws would
 * otherwise reload the chart every half minute for ever. And not inside the
 * cool-down that the other reload paths share.
 */
export function shouldReloadForGaps(missing: number[], alreadyTried: string, msSinceLastReload: number, coolDownMs = 30000): { reload: boolean; key: string } {
  const key = missing.join(',');
  if (!missing.length) return { reload: false, key: '' };
  return { reload: key !== alreadyTried && msSinceLastReload > coolDownMs, key };
}

/** Back after this long away (screen off, app in the background): the candles are loaded again at once. */
export const AWAY_RELOAD_MS = 60000;
export function awayLongEnough(hiddenAtMs: number, nowMs: number, msSinceLastReload: number, coolDownMs = 30000): boolean {
  return hiddenAtMs > 0 && nowMs - hiddenAtMs >= AWAY_RELOAD_MS && msSinceLastReload > coolDownMs;
}
