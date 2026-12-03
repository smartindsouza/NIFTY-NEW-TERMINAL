// BREAKER BLOCKS & LIQUIDITY GRABS (5 Nov 2026, Martin — from the SMC explanations
// he sent). Pure: candles in, drawings out. Nothing looks ahead: a swing point is
// only used once `swingLen` candles to its right have closed, exactly as it could
// have been seen live.
//
// BEARISH BREAKER (his Fig. 3): an uptrend makes HH → HL → HH. The BULLISH order
// block is the last down-candle at that HL (the base the rally left from). When a
// candle later CLOSES below the HL, that order block has failed: it flips into a
// bearish breaker — a resistance zone. It stays on the chart until a candle closes
// back above it (invalidated). The first time price comes back up into it (high
// reaches the zone, close stays below its top) is marked as a retest — the entry
// the explanation describes.
// BULLISH BREAKER: the mirror — a downtrend LL → LH → LL, the bearish order block
// is the last up-candle at the LH; a close above the LH flips it into support.
//
// LIQUIDITY GRAB (his "Liquidity Grab Trading Strategy"): stops gather just beyond
// an obvious level — an untaken swing high/low, or the previous day's high/low. A
// grab is a candle whose wick goes through such a level but which CLOSES back on
// the near side. A close through the level is a real break instead, and the level
// is simply used up. Each level can be grabbed once.

export interface BlCandle { time: number; open: number; high: number; low: number; close: number }
export interface BlSettings {
  swingLen: number;            // candles each side that make a swing point
  showBull: boolean; showBear: boolean;
  showInvalidated: boolean;    // keep broken breakers on the chart, faded
  maxBreakers: number;         // most recent N of each direction
  showRetest: boolean;
  showGrabs: boolean;
  grabPrevDay: boolean;        // previous day's high/low as grab levels too
  maxGrabs: number;
  // The text on the chart (20 Nov 2026). Martin: "Add an option in the breaker
  // blocks indicator settings to disable this 'break' text as well as 'LG'
  // appearing on the chart." Display only: what is found is the same.
  showBreakText: boolean;      // "break" at the swing a breaker broke
  showGrabText: boolean;       // "LG" / "PDH grab" / "PDL grab" at a grab's wick
  otherTimeframes: boolean;    // also draw the live breakers of the other timeframes (30 Nov 2026)
  oneMinOnOthers: boolean;     // ... and the 1-minute ones too, on charts of other timeframes (off unless he turns it on)
}
export const BL_DEFAULTS: BlSettings = {
  swingLen: 5, showBull: true, showBear: true, showInvalidated: false, maxBreakers: 6,
  showRetest: true, showGrabs: true, grabPrevDay: true, maxGrabs: 30,
  showBreakText: true, showGrabText: true, otherTimeframes: true, oneMinOnOthers: false,
};
export function normaliseBlSettings(s: any): BlSettings {
  const o = { ...BL_DEFAULTS, ...(s && typeof s === 'object' ? s : {}) };
  const int = (v: any, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  o.swingLen = int(o.swingLen, 2, 20, BL_DEFAULTS.swingLen);
  o.maxBreakers = int(o.maxBreakers, 1, 30, BL_DEFAULTS.maxBreakers);
  o.maxGrabs = int(o.maxGrabs, 1, 200, BL_DEFAULTS.maxGrabs);
  for (const k of ['showBull', 'showBear', 'showInvalidated', 'showRetest', 'showGrabs', 'grabPrevDay', 'showBreakText', 'showGrabText', 'otherTimeframes', 'oneMinOnOthers'] as const) o[k] = !!o[k];
  return o;
}

export interface Breaker {
  dir: 'bull' | 'bear';        // bull = support (from a failed bearish OB), bear = resistance
  top: number; bottom: number;
  obTime: number;              // the order-block candle
  breakTime: number;           // the candle that closed through the swing
  swingLevel: number;          // the HL (bear) / LH (bull) that was broken
  endTime: number | null;      // invalidated at this candle (closed through the zone)
  retestTime: number | null;   // first retest after the break
}
export interface Grab {
  dir: 'bull' | 'bear';        // bull = lows were grabbed (stops below taken, close back above)
  level: number; levelTime: number; kind: 'swing' | 'prev-day';
  time: number;                // the grab candle
  extreme: number;             // its wick
}
export interface BlResult { breakers: Breaker[]; grabs: Grab[] }

const IST = 5.5 * 3600;
const istDay = (t: number) => Math.floor((t + IST) / 86400);

export function computeBreakersAndGrabs(c: BlCandle[], S: BlSettings): BlResult {
  const n = c.length, L = S.swingLen;
  const breakers: Breaker[] = [], grabs: Grab[] = [];
  if (n < 2 * L + 3) return { breakers, grabs };

  type Sw = { i: number; p: number };
  const highs: Sw[] = [], lows: Sw[] = [];
  // armed candidates waiting for their break
  let armBear: { hl: Sw; ob: number } | null = null;     // HL with its bullish OB candle index
  let armBull: { lh: Sw; ob: number } | null = null;
  const live: Breaker[] = [];
  // liquidity levels still untaken
  type Lv = { p: number; t: number; kind: 'swing' | 'prev-day'; side: 'high' | 'low' };
  let levels: Lv[] = [];
  let dayHi = -Infinity, dayLo = Infinity, curDay = istDay(c[0].time);

  const isPivotHigh = (k: number) => {
    for (let j = k - L; j <= k + L; j++) { if (j === k) continue; if (j < k ? c[j].high >= c[k].high : c[j].high > c[k].high) return false; }
    return true;
  };
  const isPivotLow = (k: number) => {
    for (let j = k - L; j <= k + L; j++) { if (j === k) continue; if (j < k ? c[j].low <= c[k].low : c[j].low < c[k].low) return false; }
    return true;
  };
  // the order block: the last opposite-colour candle at the swing (searching back from it)
  const lastDown = (k: number) => { for (let j = k; j >= Math.max(0, k - L); j--) if (c[j].close < c[j].open) return j; return k; };
  const lastUp = (k: number) => { for (let j = k; j >= Math.max(0, k - L); j--) if (c[j].close > c[j].open) return j; return k; };

  for (let t = 0; t < n; t++) {
    const b = c[t];
    // ---- new day: yesterday's high/low become liquidity levels
    const d = istDay(b.time);
    if (d !== curDay) {
      if (S.grabPrevDay && Number.isFinite(dayHi)) {
        levels = levels.filter(x => x.kind !== 'prev-day');
        levels.push({ p: dayHi, t: b.time, kind: 'prev-day', side: 'high' }, { p: dayLo, t: b.time, kind: 'prev-day', side: 'low' });
      }
      curDay = d; dayHi = -Infinity; dayLo = Infinity;
    }

    // ---- 1) breakers already on the chart: invalidation and first retest
    for (const z of live) {
      if (z.endTime !== null) continue;
      if (z.dir === 'bear') {
        if (b.close > z.top) { z.endTime = b.time; continue; }
        if (z.retestTime === null && b.time > z.breakTime && b.high >= z.bottom && b.close <= z.top) z.retestTime = b.time;
      } else {
        if (b.close < z.bottom) { z.endTime = b.time; continue; }
        if (z.retestTime === null && b.time > z.breakTime && b.low <= z.top && b.close >= z.bottom) z.retestTime = b.time;
      }
    }

    // ---- 2) the break that turns an armed order block into a breaker
    if (armBear && b.close < armBear.hl.p) {
      const o = c[armBear.ob];
      live.push({ dir: 'bear', top: o.high, bottom: o.low, obTime: o.time, breakTime: b.time, swingLevel: armBear.hl.p, endTime: null, retestTime: null });
      armBear = null;
    }
    if (armBull && b.close > armBull.lh.p) {
      const o = c[armBull.ob];
      live.push({ dir: 'bull', top: o.high, bottom: o.low, obTime: o.time, breakTime: b.time, swingLevel: armBull.lh.p, endTime: null, retestTime: null });
      armBull = null;
    }

    // ---- 3) liquidity grabs on this candle (levels known BEFORE it)
    if (S.showGrabs) {
      const keep: Lv[] = [];
      for (const lv of levels) {
        if (lv.side === 'high') {
          if (b.high > lv.p && b.close < lv.p) { grabs.push({ dir: 'bear', level: lv.p, levelTime: lv.t, kind: lv.kind, time: b.time, extreme: b.high }); continue; }
          if (b.close > lv.p) continue;                     // broken for real — used up
        } else {
          if (b.low < lv.p && b.close > lv.p) { grabs.push({ dir: 'bull', level: lv.p, levelTime: lv.t, kind: lv.kind, time: b.time, extreme: b.low }); continue; }
          if (b.close < lv.p) continue;
        }
        keep.push(lv);
      }
      levels = keep;
    }

    // ---- 4) swing point confirmed now (its candle is L bars back)
    const k = t - L;
    if (k >= L) {
      if (isPivotHigh(k)) {
        const prev = highs[highs.length - 1];
        const sw = { i: k, p: c[k].high };
        highs.push(sw);
        if (S.showGrabs) levels.push({ p: sw.p, t: c[k].time, kind: 'swing', side: 'high' });
        // bearish setup: a higher high after a higher low → that HL is armed
        const hl = lows[lows.length - 1], hlPrev = lows[lows.length - 2];
        if (prev && sw.p > prev.p && hl && hl.i > prev.i && hl.i < k && (!hlPrev || hl.p > hlPrev.p))
          armBear = { hl, ob: lastDown(hl.i) };
      }
      if (isPivotLow(k)) {
        const prev = lows[lows.length - 1];
        const sw = { i: k, p: c[k].low };
        lows.push(sw);
        if (S.showGrabs) levels.push({ p: sw.p, t: c[k].time, kind: 'swing', side: 'low' });
        // bullish setup: a lower low after a lower high → that LH is armed
        const lh = highs[highs.length - 1], lhPrev = highs[highs.length - 2];
        if (prev && sw.p < prev.p && lh && lh.i > prev.i && lh.i < k && (!lhPrev || lh.p < lhPrev.p))
          armBull = { lh, ob: lastUp(lh.i) };
      }
    }
    // keep the level list short (oldest swing levels drop off)
    if (levels.length > 40) levels = levels.slice(-40);

    dayHi = Math.max(dayHi, b.high); dayLo = Math.min(dayLo, b.low);
  }

  for (const dir of ['bull', 'bear'] as const) {
    if (dir === 'bull' ? !S.showBull : !S.showBear) continue;
    const mine = live.filter(z => z.dir === dir && (S.showInvalidated || z.endTime === null));
    breakers.push(...mine.slice(-S.maxBreakers));
  }
  return { breakers, grabs: grabs.slice(-S.maxGrabs) };
}


// BREAKERS OF THE OTHER TIMEFRAMES, ON WHATEVER CHART IS UP (30 Nov 2026).
// Martin: "Whenever I'm in 1 min or 5 min time frame and there's a breaker block
// appearing in 15 mins and above chart it only gives me a notification. What I
// want is that no matter which time frame I'm in. I need the breaker blocks
// appearing in all the time frames to appear in that chart. The text should
// mention the breaker block with the time frame. Example: Bear Breaker 15 Min,
// Bull Breaker 1 Day etc."
//
// The chart fetches these timeframes' candles for the instrument on screen and
// runs the same computeBreakersAndGrabs on each; what comes back is drawn as a
// zone with its timeframe in the name. From another timeframe only what is
// still STANDING is drawn (a zone a candle of ITS OWN timeframe has closed
// through is gone), from CLOSED candles only, and the most recent few each
// side: its retest marks, "break" lines and liquidity grabs belong to its own
// chart. The chart's own timeframe keeps everything it had.
//
// 1 and 3 minutes are left out as "other" timeframes: their zones are a few
// points tall and dozens a day, which on a 15-minute or daily chart is noise.
// They are drawn, as always, when the chart itself is on 1 or 3 minutes.
//
// 1 MINUTE, IF HE ASKS FOR IT (the same night). Martin: "Add a small button to
// enable 1 min breaker blocks in its settings. Keep it off by default since 1
// min blocks appear quite frequently and many times on a chart." So the 1-minute
// ones are a setting of their own (oneMinOnOthers), off until he turns it on;
// with it on they are drawn on the other charts like the rest, three each side,
// named "Bear Breaker 1 Min".
export const BL_OTHER_TFS = [5, 15, 30, 60, 240, 1440] as const;
export const BL_OTHER_MAX_EACH_SIDE = 3;

/** "15 Min", "1 Hour", "1 Day" — as he wrote them. */
export function tfWords(tfMin: number | string): string {
  const m = parseInt(String(tfMin), 10);
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m < 60) return `${m} Min`;
  if (m < 1440) return m % 60 === 0 ? `${m / 60} Hour` : `${m} Min`;
  if (m === 1440) return '1 Day';
  if (m === 10080) return '1 Week';
  if (m === 43200) return '1 Month';
  return m % 1440 === 0 ? `${m / 1440} Day` : `${m} Min`;
}
export function breakerName(dir: 'bull' | 'bear', tfMin: number | string): string {
  const w = tfWords(tfMin);
  return `${dir === 'bull' ? 'Bull' : 'Bear'} Breaker${w ? ' ' + w : ''}`;
}

// ONLY ONE TIMEFRAME'S BREAKERS (3 Dec 2026). Martin: "In the desktop app show me
// a drop down list to filter only the breaker blocks of a particular time frame.
// So that if I need to see only 1 hour tf breaker blocks in a 15 min tf chart,
// it's possible". The list is All timeframes and then these seven. A pick means
// ONLY that timeframe's breakers are drawn: the chart's own are hidden unless
// the chart is on that timeframe, and the picked one is fetched and drawn even
// when "Breakers of the other timeframes" (or "1 Min breakers too") is off —
// he asked for it by name. All timeframes is exactly what was drawn before.
// It is a way of looking, kept on the desktop it was chosen on; it is not one
// of the indicator's settings and the phone, which has no list, never filters.
export const BL_FILTER_TFS = [1, 5, 15, 30, 60, 240, 1440] as const;
// SEVERAL AT ONCE (3 Dec 2026). Martin, the same afternoon: "add multiple
// selections in the breaker blocks drop down list." So a choice is 'all' or a
// set of timeframes; ticked ones are drawn, the rest are not. An empty set is
// All (nothing ticked would draw nothing, which is what the indicator switch
// is for). Saved as JSON; an old single number ("60") still reads as [60].
export type BlTfFilter = 'all' | number[];
export function normaliseBlFilter(v: any): BlTfFilter {
  let raw: any = v;
  if (typeof raw === 'string') { const t = raw.trim(); if (t.startsWith('[')) { try { raw = JSON.parse(t); } catch (e) { raw = []; } } else raw = t.split(','); }
  if (!Array.isArray(raw)) raw = [raw];
  const ok = BL_FILTER_TFS.filter((tf) => raw.some((x: any) => parseInt(String(x), 10) === tf));
  return ok.length ? [...ok] : 'all';
}
/** Saved form: "all" or "[15,60]". */
export function blFilterKey(f: BlTfFilter): string { return f === 'all' ? 'all' : JSON.stringify(f); }
/** Tick or untick one timeframe; the last one unticked is back to All. */
export function blToggleTf(f: BlTfFilter, tf: number): BlTfFilter {
  const cur = f === 'all' ? [] : f;
  return normaliseBlFilter(cur.includes(tf) ? cur.filter((x) => x !== tf) : [...cur, tf]);
}
/** "All timeframes", "1 Hour only", "15 Min + 1 Hour". */
export function blFilterLabel(f: BlTfFilter): string {
  if (f === 'all') return 'All timeframes';
  return f.length === 1 ? `${tfWords(f[0])} only` : f.map(tfWords).join(' + ');
}
/** Are another timeframe's breakers wanted on a chart of `chartTf`? (Never the chart's own: those are its own drawing.) */
export function blWantsOther(filter: BlTfFilter, tf: number, chartTf: number, S: Pick<BlSettings, 'otherTimeframes' | 'oneMinOnOthers'>): boolean {
  if (tf === chartTf) return false;
  if (filter !== 'all') return filter.includes(tf);
  if (S.otherTimeframes === false) return false;
  return tf === 1 ? S.oneMinOnOthers === true : (BL_OTHER_TFS as readonly number[]).includes(tf);
}
/** Are the chart's own breakers drawn? */
export function blShowsOwn(filter: BlTfFilter, chartTf: number): boolean {
  return filter === 'all' || filter.includes(chartTf);
}

/** The standing breakers of another timeframe: closed candles only, at most BL_OTHER_MAX_EACH_SIDE each side. */
export function standingBreakers(candles: BlCandle[], tfMin: number, S: BlSettings, nowSec: number): Breaker[] {
  const sec = tfMin * 60;
  const closed = candles.filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.high >= c.low && c.time + sec <= nowSec);
  if (closed.length < S.swingLen * 2 + 3) return [];
  const res = computeBreakersAndGrabs(closed, { ...S, showInvalidated: false, showGrabs: false, maxBreakers: Math.min(S.maxBreakers, BL_OTHER_MAX_EACH_SIDE) });
  return res.breakers.filter((z) => z.endTime === null);
}
