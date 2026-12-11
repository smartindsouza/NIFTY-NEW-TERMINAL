// VWAP AND EMA ON THE CHART (11 Dec 2026). Martin: "i want a VWAP indicator and
// EMA as well".
//
// Computed straight through on every call, as calculateBollingerBands is: a pass
// over a few thousand candles is well under a millisecond. The older ema.ts /
// vwap.ts keep a cache keyed on the FIRST candle's time, the same key that made
// Bollinger Bands reuse another timeframe's values (5m and 1m often share the
// 09:15 first candle), so they are not used here.

export interface LinePoint { time: number; value: number }
type C = { time: any; high?: number; low?: number; close: number; volume?: number };

const toSec = (t: any): number => {
  if (typeof t === 'number') return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
  const ms = new Date(String(t)).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
};
/** IST calendar day as yyyymmdd. */
const istDay = (sec: number): number => {
  const d = new Date((sec + 19800) * 1000);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
};

/**
 * EMA of the close, TradingView's way: seeded with the SMA of the first `period`
 * closes, then ema = close * k + prev * (1 - k), k = 2 / (period + 1).
 * One point per candle from the period-th candle on, carrying the candle's time.
 */
export function calcEma(candles: C[], period: number): LinePoint[] {
  const p = Math.max(1, Math.floor(period));
  if (!candles || candles.length < p) return [];
  const out: LinePoint[] = [];
  const k = 2 / (p + 1);
  let sum = 0;
  for (let i = 0; i < p; i++) sum += candles[i].close;
  let ema = sum / p;
  out.push({ time: candles[p - 1].time, value: ema });
  for (let i = p; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: ema });
  }
  return out;
}

/**
 * Session VWAP, starting again at each IST trading day: typical price
 * (high + low + close) / 3 weighted by volume — the server's own VWAP (the
 * structure stop and the market read) uses the same formula. A day with no volume
 * at all so far (an index before its futures volume is merged) is weighted
 * equally per candle instead, so the line still means "the day's average price"
 * rather than jumping onto each close.
 */
export function calcSessionVwap(candles: C[]): LinePoint[] {
  const out: LinePoint[] = [];
  let day = -1, pv = 0, v = 0, tpSum = 0, n = 0;
  for (const c of candles || []) {
    const s = toSec(c.time);
    if (!Number.isFinite(s)) continue;
    const d = istDay(s);
    if (d !== day) { day = d; pv = 0; v = 0; tpSum = 0; n = 0; }
    const hi = Number.isFinite(c.high as number) ? (c.high as number) : c.close;
    const lo = Number.isFinite(c.low as number) ? (c.low as number) : c.close;
    const tp = (hi + lo + c.close) / 3;
    const vol = Number(c.volume) > 0 ? Number(c.volume) : 0;
    pv += tp * vol; v += vol; tpSum += tp; n++;
    out.push({ time: c.time, value: v > 0 ? pv / v : tpSum / n });
  }
  return out;
}
