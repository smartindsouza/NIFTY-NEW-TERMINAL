import { isUs30Token, fetchUs30Candles } from './us30';
import { getKiteClient, getIndexFuturesTokens, findInstrumentAnyExchange } from "./kite_service.js";
import { getLatestTick } from "./ticker_service.js";
import { aggregateCandles } from "./aggregator.js";
import { historyWithTail, historyKeptToday } from "./history_tail.js";
import { scheduleKite, kiteQueueBump, type PriCell } from "./kite_queue.js";
import { scoreBounceAt } from "./bounce_conviction.js";
import Database from "better-sqlite3";
import fs from "node:fs";

// ============================================================================
// PERSISTENT TA CACHE — survives restarts, which the in-memory cache does not.
//
// A cold /api/ta computation fetches ~100 days from Zerodha and runs every
// indicator: two to three seconds. The memory cache above holds a result for 60s,
// but every deploy restarts the process and empties it, so the first load after
// any deploy is cold. This keeps the last computed result per (symbol, timeframe)
// on disk and serves it as STALE-WHILE-REVALIDATE: on a cold start the caller
// gets the persisted result immediately and the real computation runs in the
// background, registered in inFlightRequests so concurrent callers dedupe onto it.
//
// Freshness is judged against the market, not a fixed TTL. While the market is
// open a persisted result is served only if it is under two minutes old, and the
// client's inject poll — which asks again every few seconds during the session —
// picks up the refreshed result within one cycle. When the market is closed the
// candles cannot have changed, so any result from the last 24h is served.
//
// Mock data is never persisted. Only the shape a real response has.
// ============================================================================
const TA_DATA_DIR = process.env.KITE_DATA_DIR || '.';
let taDb: any = null;
// THE CACHE THAT NEVER SHRANK (19 Dec 2026). Only a result under 24h old is ever
// served (above), yet nothing deleted older rows: every option contract ever
// opened kept its last 1.4 MB result for good. By 18 Dec the file was 249 MB of
// a 500 MB volume, the volume filled, and Martin's SL/TP drags on a live trade
// failed with "database or disk is full". Martin, 19 Dec: "Can you fix the space
// now". So: on start, a file over 100 MB — or a volume short of room — is simply
// deleted (it is a cache: the first chart load rebuilds it), and every hour rows
// older than 26 hours are removed, so the file stays at about a day's worth.
// (SQLite reuses the freed room inside the file; it does not hand it back to the
// disk, which is why the old file is deleted rather than trimmed.)
try {
  const f = `${TA_DATA_DIR}/ta_cache.db`;
  const size = fs.existsSync(f) ? fs.statSync(f).size : 0;
  let free: number | null = null;
  try { const sf: any = (fs as any).statfsSync(TA_DATA_DIR); free = Number(sf.bavail) * Number(sf.bsize); } catch { }
  if (size > 100 * 1048576 || (free !== null && free < 300 * 1048576 && size > 0)) {
    for (const n of ['', '-wal', '-shm']) { try { fs.rmSync(f + n, { force: true }); } catch { } }
    console.log(`[ta-cache] deleted the ${Math.round(size / 1048576)} MB cache file (free was ${free === null ? '?' : Math.round(free / 1048576)} MB); it rebuilds as charts load`);
  }
} catch (e) { console.error('[ta-cache] size check failed:', (e as any)?.message || e); }
try {
  taDb = new Database(`${TA_DATA_DIR}/ta_cache.db`);
  taDb.pragma('journal_mode = WAL');
  taDb.exec(`CREATE TABLE IF NOT EXISTS ta_cache (key TEXT PRIMARY KEY, payload TEXT NOT NULL, at INTEGER NOT NULL)`);
} catch (e) {
  console.error('[ta-cache] persistent cache unavailable:', (e as any)?.message || e);
  taDb = null;
}
const pruneTaCache = () => {
  if (!taDb) return;
  try { const r = taDb.prepare('DELETE FROM ta_cache WHERE at < ?').run(Date.now() - 26 * 3600 * 1000); if (r.changes) console.log(`[ta-cache] removed ${r.changes} entries older than 26h`); } catch { }
};
setTimeout(pruneTaCache, 90 * 1000);
setInterval(pruneTaCache, 3600 * 1000);
// NOT ON EVERY REFRESH (4 Dec 2026). Each refresh wrote the whole result — up to
// 1.4 MB of text for a 1-minute chart — to disk, in one go on the thread that
// also carries the live prices and the exits: a dozen and more such writes a
// minute while charts are open. The copy on disk is only for the first load
// after a restart, so one write every two minutes for each chart is enough
// (and what is served from it is brought up to date at once, see below).
const PERSIST_EVERY_MS = 2 * 60 * 1000;
const persistedAt = new Map<string, number>();
function persistTa(key: string, data: any): void {
  if (!taDb || !data || data.isMock || !Array.isArray(data.candles) || data.candles.length < 20) return;
  const now = Date.now();
  if (now - (persistedAt.get(key) || 0) < PERSIST_EVERY_MS) return;
  persistedAt.set(key, now);
  try { taDb.prepare('INSERT OR REPLACE INTO ta_cache (key, payload, at) VALUES (?, ?, ?)').run(key, JSON.stringify(data), now); }
  catch (e) { /* disk trouble must never break the live path */ }
}
function readPersistedTa(key: string): { data: any; at: number } | null {
  if (!taDb) return null;
  try {
    const row: any = taDb.prepare('SELECT payload, at FROM ta_cache WHERE key = ?').get(key);
    if (!row) return null;
    const data = JSON.parse(row.payload);
    if (!data || !Array.isArray(data.candles) || data.candles.length < 20) return null;
    return { data, at: Number(row.at) };
  } catch (e) { return null; }
}
// 09:00-15:45 IST Mon-Fri: the same data window the client polls in.
function marketDataWindowOpen(): boolean {
  const ist = new Date(Date.now() + 5.5 * 3600000);
  const day = ist.getUTCDay(), mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return day !== 0 && day !== 6 && mins >= 9 * 60 && mins < 15 * 60 + 45;
}
function persistedIsServable(at: number): boolean {
  const age = Date.now() - at;
  // Six minutes in market hours (it was two): the copy is written every two
  // minutes now, and a restart takes about one. What is served from it is
  // marked (servedFrom) and the real candles are fetched behind it at once.
  return marketDataWindowOpen() ? age <= 6 * 60 * 1000 : age <= 24 * 3600 * 1000;
}

// WHEN A CANDLE ENDS, on the grid the charts are drawn on: inside a day the
// candles are counted from 09:15 IST (so a 30-minute candle runs 09:15-09:45
// and an hourly one 10:15-11:15), and a daily candle is the IST day. US30 keeps
// a plain wall-clock grid.
const IST_OFFSET_MS = 5.5 * 3600000;
export function candleEndMs(startMs: number, tfMin: number, sessionAligned: boolean = true): number {
  const dayStart = Math.floor((startMs + IST_OFFSET_MS) / 86400000) * 86400000 - IST_OFFSET_MS;
  if (tfMin >= 1440) return dayStart + 86400000 * (tfMin >= 1440 * 28 ? 31 : tfMin >= 1440 * 7 ? 7 : 1);
  const step = tfMin * 60000;
  if (!sessionAligned) return Math.floor(startMs / step) * step + step;
  const open = dayStart + (9 * 60 + 15) * 60000;
  return open + (Math.floor(Math.max(0, startMs - open) / step) + 1) * step;
}

function calculateRSI(closes: number[], period: number = 14) {
  if (closes.length <= period) return new Array(closes.length).fill(50);

  const rsiArray = new Array(closes.length).fill(50);
  let gain = 0, loss = 0;
  
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;

  if (loss === 0) rsiArray[period] = 100;
  else if (gain === 0) rsiArray[period] = 0;
  else rsiArray[period] = 100 - (100 / (1 + (gain / loss)));

  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const currentGain = d > 0 ? d : 0;
    const currentLoss = d < 0 ? -d : 0;

    gain = (gain * (period - 1) + currentGain) / period;
    loss = (loss * (period - 1) + currentLoss) / period;

    if (loss === 0) rsiArray[i] = 100;
    else if (gain === 0) rsiArray[i] = 0;
    else rsiArray[i] = 100 - (100 / (1 + (gain / loss)));
  }
  return rsiArray;
}

// Wilder's ADX with directional indicators. Returns full series so callers can
// read the latest value and detect whether ADX is rising. Mirrors the standard
// TradingView/Wilder calculation: TR + directional movement, Wilder-smoothed over
// `period`, DX = |+DI − −DI| / (+DI + −DI), ADX = Wilder-smoothed DX.
function calculateADX(
  highs: number[],
  lows: number[],
  closes: number[],
  period: number = 14,
): { adx: number[]; plusDI: number[]; minusDI: number[] } {
  const n = highs.length;
  const adx = new Array(n).fill(0);
  const plusDI = new Array(n).fill(0);
  const minusDI = new Array(n).fill(0);
  if (n < period * 2) return { adx, plusDI, minusDI };

  const tr = new Array(n).fill(0);
  const plusDM = new Array(n).fill(0);
  const minusDM = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
  }

  // Wilder smoothing of TR / +DM / −DM (seed = sum of first `period` values).
  let trS = 0, pdmS = 0, mdmS = 0;
  for (let i = 1; i <= period; i++) { trS += tr[i]; pdmS += plusDM[i]; mdmS += minusDM[i]; }

  const dx = new Array(n).fill(0);
  for (let i = period + 1; i < n; i++) {
    trS = trS - trS / period + tr[i];
    pdmS = pdmS - pdmS / period + plusDM[i];
    mdmS = mdmS - mdmS / period + minusDM[i];
    const pDI = trS === 0 ? 0 : (100 * pdmS) / trS;
    const mDI = trS === 0 ? 0 : (100 * mdmS) / trS;
    plusDI[i] = pDI;
    minusDI[i] = mDI;
    const sum = pDI + mDI;
    dx[i] = sum === 0 ? 0 : (100 * Math.abs(pDI - mDI)) / sum;
  }

  // ADX = Wilder-smoothed DX. First ADX value seeds at index (period*2) as the
  // simple average of the first `period` DX values, then Wilder-smooths.
  const firstAdxIdx = period * 2;
  if (firstAdxIdx < n) {
    let dxSum = 0;
    for (let i = period + 1; i <= firstAdxIdx; i++) dxSum += dx[i];
    adx[firstAdxIdx] = dxSum / period;
    for (let i = firstAdxIdx + 1; i < n; i++) {
      adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
    }
  }
  return { adx, plusDI, minusDI };
}

// Standard EMA. Seeds with the SMA of the first `period` values.
function calculateEMA(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array(n).fill(NaN);
  if (n < period) return out;
  const k = 2 / (period + 1);
  let sma = 0;
  for (let i = 0; i < period; i++) sma += values[i];
  sma /= period;
  out[period - 1] = sma;
  for (let i = period; i < n; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

// First-15-minutes opening range: high/low of 09:15–09:30 IST on the most recent trading
// day in the data. Works on any intraday base interval (candle START times 09:15/09:20/09:25
// for 5m, the single 09:15 bar for 15m, etc.). Returns null when there are no intraday bars
// in that window (e.g. daily/weekly timeframes), so the chart simply won't draw the lines.
// Demand/Supply zones: a "base" of small-bodied candles followed by an explosive
// leg away. The base before a strong up-leg is a DEMAND zone; before a strong
// down-leg, a SUPPLY zone. A zone is invalidated once a candle CLOSES through its
// far edge. Thresholds scale with ATR so the detector adapts to volatility.
export function computeDemandSupplyZones(
  candles: { open: number; high: number; low: number; close: number }[],
  opts?: { atrPeriod?: number; legBodyAtr?: number; baseBodyAtr?: number; maxBase?: number; maxZones?: number }
): { demand: { top: number; bottom: number; index: number }[]; supply: { top: number; bottom: number; index: number }[] } {
  const atrPeriod = opts?.atrPeriod ?? 14;
  const legBodyAtr = opts?.legBodyAtr ?? 1.2;   // leg-out body must exceed 1.2× ATR
  const baseBodyAtr = opts?.baseBodyAtr ?? 0.5; // base candles' bodies stay under 0.5× ATR
  const maxBase = opts?.maxBase ?? 4;           // base = 1..4 candles
  const maxZones = opts?.maxZones ?? 3;         // keep the freshest N per side
  const n = candles.length;
  const out = { demand: [] as any[], supply: [] as any[] };
  if (n < atrPeriod + maxBase + 2) return out;

  // Wilder-style ATR
  const trs: number[] = [];
  for (let i = 1; i < n; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let atr = trs.slice(0, atrPeriod).reduce((a, b) => a + b, 0) / atrPeriod;
  const atrAt: number[] = new Array(n).fill(atr);
  for (let i = atrPeriod; i < trs.length; i++) {
    atr = (atr * (atrPeriod - 1) + trs[i]) / atrPeriod;
    atrAt[i + 1] = atr;
  }

  for (let i = atrPeriod + 1; i < n; i++) {
    const c = candles[i];
    const body = Math.abs(c.close - c.open);
    const a = atrAt[i] || 0;
    if (a <= 0 || body < legBodyAtr * a) continue;
    const bullish = c.close > c.open;
    // gather the base: consecutive small-bodied candles immediately before the leg
    let bStart = i - 1, count = 0;
    while (bStart >= 0 && count < maxBase && Math.abs(candles[bStart].close - candles[bStart].open) <= baseBodyAtr * a) {
      bStart--; count++;
    }
    if (count < 1) continue;
    const base = candles.slice(bStart + 1, i);
    const top = Math.max(...base.map(b => Math.max(b.open, b.close, b.high)));
    const bottom = Math.min(...base.map(b => Math.min(b.open, b.close, b.low)));
    if (!(top > bottom)) continue;
    if (bullish) out.demand.push({ top, bottom, index: i });
    else out.supply.push({ top, bottom, index: i });
  }

  // Invalidate zones price has closed through (far edge), keep freshest per side
  const lastValid = (zs: any[], side: 'demand' | 'supply') => {
    const alive = zs.filter(z => {
      for (let j = z.index; j < n; j++) {
        const cl = candles[j].close;
        if (side === 'demand' && cl < z.bottom) return false;
        if (side === 'supply' && cl > z.top) return false;
      }
      return true;
    });
    // de-duplicate heavily overlapping zones (keep the most recent)
    const dedup: any[] = [];
    for (const z of alive.sort((x, y) => y.index - x.index)) {
      if (!dedup.some(d => Math.min(d.top, z.top) - Math.max(d.bottom, z.bottom) > 0.5 * (z.top - z.bottom))) dedup.push(z);
      if (dedup.length >= maxZones) break;
    }
    return dedup;
  };
  out.demand = lastValid(out.demand, 'demand');
  out.supply = lastValid(out.supply, 'supply');
  return out;
}

function computeOpeningRange(raw: any[]): { high: number; low: number; date: string } | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const toIst = (d: any) => new Date(new Date(d).getTime() + 5.5 * 60 * 60 * 1000);
  let maxDay = "";
  for (const c of raw) { const day = toIst(c.date).toISOString().slice(0, 10); if (day > maxDay) maxDay = day; }
  let hi = -Infinity, lo = Infinity, cnt = 0;
  for (const c of raw) {
    const ist = toIst(c.date);
    if (ist.toISOString().slice(0, 10) !== maxDay) continue;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (mins >= 9 * 60 + 15 && mins < 9 * 60 + 30) {
      hi = Math.max(hi, c.high);
      lo = Math.min(lo, c.low);
      cnt++;
    }
  }
  if (cnt === 0 || hi === -Infinity) return null;

  // The range is only published once the 09:15-09:30 window has CLOSED — i.e.
  // after the first three 5-minute candles are complete. Previously a single
  // guard on "at least one candle exists" meant that from 09:16 the terminal
  // drew 15M HIGH/LOW lines and armed their touch alerts against a window still
  // being built: the levels crept with every new candle until 09:30, and each
  // creep re-armed the alerts, so the first fifteen minutes produced touch
  // notifications for levels that were never the opening range.
  //
  // Checked on the CLOCK rather than by counting candles, so it holds at any
  // chart timeframe — three candles on a 5m, fifteen on a 1m, one on a 15m, all
  // complete at the same instant. A maxDay in the past is a closed session and
  // needs no check. IST is UTC+5:30 with no DST.
  const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const todayIst = nowIst.toISOString().slice(0, 10);
  const nowMins = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
  if (maxDay === todayIst && nowMins < 9 * 60 + 30) return null;

  return { high: hi, low: lo, date: maxDay };
}

const cacheMap = new Map<string, { data: any, lastUpdate: number, lastFullFetch?: number }>();

// ---------------------------------------------------------------- volume caches
// An index has no volume of its own, so the chart borrows it from the futures. The
// original code downloaded the FULL history of EVERY listed expiry on every cold
// request just to discover which contract was most active — three ~7,500-candle
// pulls for a 5-minute chart, sequential, each behind a 350ms throttle, and the
// whole thing repeated once the 60s TA cache expired. That was the bulk of the
// 5-8 second first load Martin reported.
//
// Two things are cached instead:
//   activeExpiryCache — WHICH contract is most active. It changes once a month at
//     rollover, so it is resolved once a day. Confirmed by re-scanning if the
//     remembered contract ever returns nothing.
//   futVolCache — the volume series itself. Volume on a candle that has already
//     closed never changes; only the newest candle moves. Refreshed on the same
//     cadence as a candle, so a 5-minute chart re-pulls at most once per 5 minutes
//     instead of once per minute.
const activeExpiryCache = new Map<string, { token: number; expiry: string; day: string }>();
const futVolCache = new Map<string, { at: number; map: Map<number, number>; expiry: string }>();
const istDay = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const inFlightRequests = new Map<string, { promise: Promise<any>; cell: PriCell }>();
// A quick first copy on its way (see QUICK FIRST COPY below): shared by callers that ask at the same moment.
const quickInFlight = new Map<string, Promise<any>>();

export const kiteDiagnostics = {
  requestCountPerMinute: 0,
  lastRequestTime: 0,
  cacheHits: 0,
  cacheMisses: 0,
  error429Count: 0,
  endpoints: new Map<string, number>(),
  // A refresh that failed and was answered with the LAST REAL data instead of
  // random placeholder candles (taFallbacks), and the rarer case where nothing
  // real existed so placeholder data had to be served (taMockServed).
  taFallbacks: 0,
  taLastFallbackAt: 0,
  taMockServed: 0,
};

// Reset count every minute
setInterval(() => {
  kiteDiagnostics.requestCountPerMinute = 0;
}, 60000);

// The calls to Zerodha made here take their turn in server/kite_queue.ts: at
// most three starts a second, the chart on screen first. (It was one line,
// 350 ms apart, first come first served — see WHO GOES FIRST TO ZERODHA there.)
async function throttleRequest<T>(fn: () => Promise<T>, endpointName: string = "unknown", cell: PriCell = { pri: 1 }): Promise<T> {
  kiteDiagnostics.requestCountPerMinute++;
  kiteDiagnostics.lastRequestTime = Date.now();
  kiteDiagnostics.endpoints.set(endpointName, (kiteDiagnostics.endpoints.get(endpointName) || 0) + 1);
  try {
    return await scheduleKite(fn, cell, endpointName);
  } catch (error: any) {
    if (error?.status === 429 || error?.message?.includes("429")) {
      kiteDiagnostics.error429Count++;
    }
    throw error;
  }
}


/**
 * Candle-freshness diagnostic. Answers ONE question in a single tap: are the newest
 * candles missing because Kite is not giving them to us, or because our own cache is
 * serving an old copy? It reports both sides for the same timeframe:
 *   servedTail  — the last candles the chart would receive right now (from cache if warm)
 *   kiteTail    — the last candles a FRESH, cache-bypassing call to Kite returns
 * If kiteTail is current and servedTail is behind, the fault is ours. If both are behind,
 * Kite (or the proxy carrying the request) is not returning the recent candles.
 */
export async function taFreshness(timeframeMin: number, instrument_token: string) {
  const istStr = (ms: number) => new Date(ms + 5.5 * 3600000).toISOString().replace('T', ' ').slice(0, 19) + ' IST';
  const tail = (arr: any[], n = 3) => (arr || []).slice(-n).map((c: any) => {
    const t = new Date(c.time ? (typeof c.time === 'number' ? c.time * 1000 : c.time) : c.date).getTime();
    return { at: istStr(t), ageMin: +(((Date.now() - t) / 60000)).toFixed(1), close: c.close, volume: c.volume ?? null };
  });

  const cacheKey = `${instrument_token}_${timeframeMin}`;
  const cached = cacheMap.get(cacheKey);
  const out: any = {
    serverNow: istStr(Date.now()),
    timeframeMin, instrument_token,
    cache: cached
      ? {
          present: true,
          ageSec: Math.round((Date.now() - cached.lastUpdate) / 1000),
          fullFetchAgeSec: Math.round((Date.now() - (cached.lastFullFetch ?? cached.lastUpdate)) / 1000),
          candles: cached.data?.candles?.length ?? 0,
          servedTail: tail(cached.data?.candles || []),
        }
      : { present: false },
  };

  try {
    const kc = getKiteClient();
    // @ts-ignore — same session check the rest of the module uses
    if (!kc || !kc.access_token) throw new Error('no Kite session (log in to Zerodha)');
    const interval = timeframeMin === 1 ? 'minute'
      : timeframeMin === 3 ? '3minute'
      : timeframeMin === 5 ? '5minute'
      : timeframeMin === 10 ? '10minute'
      : timeframeMin >= 1440 ? 'day' : '15minute';
    const istString = (d: Date) => {
      const x = new Date(d.getTime() + 5.5 * 3600000);
      return x.toISOString().slice(0, 10) + ' ' + x.toISOString().slice(11, 19);
    };
    const t0 = Date.now();
    // Deliberately a SMALL window (2 days): this must not be slowed by the 100-day
    // pull the chart uses, or the timing below tells us nothing about freshness.
    const raw = await kc.getHistoricalData(
      parseInt(instrument_token, 10), interval as any,
      istString(new Date(Date.now() - 2 * 86400000)), istString(new Date()),
    );
    out.kite = {
      ok: true, interval, tookMs: Date.now() - t0,
      candles: raw?.length ?? 0,
      kiteTail: tail(raw || []),
    };
    const newest = (raw || []).length ? new Date(raw[raw.length - 1].date).getTime() : 0;
    out.verdict = !newest ? 'Kite returned no candles at all'
      : (Date.now() - newest) / 60000 > timeframeMin + 3
        ? 'KITE IS BEHIND — the newest candle it will give us is older than one timeframe'
        : cached && (cached.data?.candles?.length ?? 0) > 0 &&
          new Date(cached.data.candles[cached.data.candles.length - 1].time * 1000).getTime() < newest - timeframeMin * 60000
          ? 'OUR CACHE IS BEHIND — Kite has newer candles than we are serving'
          : 'both current';
  } catch (e: any) {
    out.kite = { ok: false, error: e?.message || String(e) };
    out.verdict = 'could not reach Kite for a fresh comparison — see kite.error';
  }
  return out;
}

// What a caller may say about its request (server/kite_queue.ts has the classes):
//   pri 0  the chart on screen: waits for fresh candles, first in line to Zerodha
//   pri 1  asked for and waited on (the default)
//   pri 2  background: takes what is in memory at once if a fresh copy is being
//          fetched, and is last in line
//   quick  a first picture is wanted: a chart never asked for today may be
//          answered from a short stretch of history (see QUICK FIRST COPY)
export interface TaOpts { pri?: 0 | 1 | 2; quick?: boolean }

// QUICK FIRST COPY (4 Dec 2026). The first request of the day for a contract
// brings its whole life from Zerodha — 6,700 one-minute candles for a weekly
// option, 2.3 seconds on the measured line — and the chart shows the last 85.
// When a first picture is asked for and nothing is held, only the last few days
// are fetched (the same call, a shorter window: about a third of the wait), the
// answer is marked `partial`, and the whole history is fetched behind it, last
// in line. The phone asks for the whole list as soon as the first picture is up
// and is handed it from that fetch. Options only: an index is kept warm all day
// (and its volume needs the futures' history as well).
const QUICK_DAYS: Record<number, number> = { 1: 6, 3: 12, 5: 21 };

export async function getTechnicalAnalysis(
  spot: number,
  timeframeMin: number = 5,
  instrument_token: string = "256265",
  symbol: string = "NIFTY 50",
  opts: TaOpts = {}
) {
  const now = Date.now();
  const cacheKey = `${instrument_token}_${timeframeMin}`;
  const pri = opts.pri ?? 1;

  try {
    const kc = getKiteClient();
    if (kc && (kc as any).access_token) {
      let resolvedSpot = spot;
      // Did resolvedSpot come from THIS instrument (its tick)? The fallback `spot`
      // is NIFTY's, and patching it onto another instrument's last candle drew
      // 25,138 on the Hang Seng chart (11 Nov 2026) — the 5% tolerance below
      // happened to let it through. Only an own price may patch a candle.
      let spotIsOwn = instrument_token === '256265';
      // THE LIVE TICK, OR NOTHING (4 Dec 2026). The price used to be asked of
      // Zerodha (getLTP) whenever no tick under 15 s old was in memory — on EVERY
      // request, before the cache was even looked at: all evening, when there
      // are no ticks at all, and for a contract in the second before its ticks
      // begin, which is exactly when its chart is first opened. That was a place
      // in the line to Zerodha and a round trip (0.3 s and more) in front of the
      // candles themselves. The price is only ever used to bring the candle
      // still forming up to the second, and the candles just fetched are as new
      // as a price asked for at the same moment; the chart's own ticks take over
      // from there. Without a tick the candles are served as Zerodha gave them.
      {
        const tokenNum = parseInt(instrument_token, 10);
        const tick = !isUs30Token(instrument_token) && isFinite(tokenNum) ? getLatestTick(tokenNum) : undefined;
        const tickAgeMs = tick?.ts ? Date.now() - tick.ts : Infinity;
        if (tick && tick.ltp > 0 && tickAgeMs < 15000) { resolvedSpot = tick.ltp; spotIsOwn = true; }
      }

      // WHAT IS IN MEMORY, AND IS IT STILL GOOD (rewritten 4 Dec 2026).
      //
      // It was: thrown away the moment the clock passed the end of its last
      // candle, and otherwise good for 60 s. Two things were wrong with that.
      // The end of the candle was worked out on a plain clock grid, but the
      // candles are counted from 09:15 — so a 30-minute result was thrown away
      // on every request for half of each half-hour, an hourly one for a quarter
      // of each hour, and a daily one on every request all day; each time
      // Zerodha was asked again, a place in the line. And having thrown the copy
      // away, nothing was left to hand to a caller who did not need to wait.
      //
      // Now the copy is kept. It is good for 60 s while its last candle is still
      // running; once a newer candle is due it is good for 3 s (so the new
      // candle is fetched promptly, but Zerodha is asked at most every 3 s for
      // one chart, not on every request, while it has not got it yet); with the
      // market shut, 10 minutes. A background caller (pri 2) is handed the copy
      // in memory at once while the fresh one is fetched behind it.
      const cachedItem = cacheMap.get(cacheKey);
      const usable = !!(cachedItem && !cachedItem.data.isMock && cachedItem.data.candles && cachedItem.data.candles.length > 0);
      const sessionAligned = !isUs30Token(instrument_token);
      let lastEndsMs = 0;
      if (usable) {
        const lc = cachedItem!.data.candles[cachedItem!.data.candles.length - 1];
        lastEndsMs = candleEndMs(new Date(lc.time || lc.date).getTime(), timeframeMin, sessionAligned);
      }
      const age = usable ? now - (cachedItem!.lastFullFetch ?? cachedItem!.lastUpdate) : Infinity;
      const newCandleDue = usable && now >= lastEndsMs;
      const liveHours = isUs30Token(instrument_token) || /GIFT/i.test(symbol) || marketDataWindowOpen();
      const ttl = !newCandleDue ? 60000 : liveHours ? 3000 : 10 * 60000;
      if (
        usable && age <= ttl &&
        (instrument_token !== "256265" || Math.abs(cachedItem!.data.baseSpot - resolvedSpot) <= 500)
      ) {
         if (now - cachedItem!.lastUpdate > 2000) {
            const lastCandle = cachedItem!.data.candles[cachedItem!.data.candles.length - 1];
            const tol = Math.max(50, resolvedSpot * 0.05);
            // Only while that candle is still running: a price from after its end
            // belongs to the next candle (see NEVER ONTO A FINISHED CANDLE below).
            if (spotIsOwn && now < lastEndsMs && Math.abs(lastCandle.close - resolvedSpot) < tol) {
              lastCandle.close = resolvedSpot;
              lastCandle.high = Math.max(lastCandle.high, resolvedSpot);
              lastCandle.low = Math.min(lastCandle.low, resolvedSpot);
            }
            if (spotIsOwn) cachedItem!.data.spot = resolvedSpot;
            cachedItem!.lastUpdate = now;
         }
         kiteDiagnostics.cacheHits++;
         return cachedItem!.data;
      }
      kiteDiagnostics.cacheMisses++;
      // A background caller takes the copy in memory (up to five minutes old) and
      // does not wait; the fresh one is fetched behind it, below.
      const serveStale = usable && pri >= 2 && age <= 5 * 60000;

      // Already being fetched: wait for that one (made more urgent if this caller is).
      const flying = inFlightRequests.get(cacheKey);
      if (flying) {
        if (pri < flying.cell.pri) { flying.cell.pri = pri; kiteQueueBump(); }
        kiteDiagnostics.cacheHits++;
        if (serveStale) return { ...cachedItem!.data, servedStale: true };
        return await flying.promise;
      }

      // COLD START: nothing in memory and nothing in flight. If a servable
      // persisted result exists, hand it back NOW and let the real computation
      // run behind it. The persisted copy is seeded into the memory cache with
      // its ORIGINAL timestamp, so the rule above still treats it as due for a
      // refresh rather than pinning it for another minute. (Read only when
      // memory has nothing: it is a megabyte of text to parse.)
      const persisted = usable ? null : readPersistedTa(cacheKey);
      const servePersisted = persisted && persistedIsServable(persisted.at);

      const isOptionSymbol = /(CE|PE)$/i.test(String(symbol || '').trim());
      const cell: PriCell = { pri };

      const runFetch = async (quick: boolean, cell: PriCell) => {
        // Format a Date as an IST string for Kite API ("YYYY-MM-DD HH:MM:SS").
        // The Kite SDK formats dates using the server's LOCAL timezone, but Kite
        // expects IST (UTC+5:30). Running on a non-IST machine (e.g. Dubai UTC+4)
        // causes toDate to appear ~1.5 h earlier than it should, making Kite return
        // no today's candles (because toDate falls before market open at 09:15 IST).
        const toISTString = (d: Date): string => {
          const istMs = d.getTime() + (5.5 * 60 * 60 * 1000); // shift to IST
          const ist = new Date(istMs);
          const pad = (n: number) => String(n).padStart(2, '0');
          return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())} ` +
                 `${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}`;
        };

        const toDate = toISTString(new Date());
        let fromDate: any = new Date();
        
        let intervalName = "minute";
        let daysToFetch = 15;
        let baseIntervalMin = 1;

        if (timeframeMin === 1) {
            intervalName = "minute";
            daysToFetch = 40; // Kite limit for 1min is 60d
            baseIntervalMin = 1;
        } else if (timeframeMin === 3) {
            intervalName = "3minute";
            daysToFetch = 60;
            baseIntervalMin = 3;
        } else if (timeframeMin === 5) {
            intervalName = "5minute";
            daysToFetch = 100; // More history = exact RSI
            baseIntervalMin = 5;
        } else if (timeframeMin === 10) {
            intervalName = "10minute";
            daysToFetch = 100;
            baseIntervalMin = 10;
        } else if (timeframeMin >= 15 && timeframeMin < 1440) {
            intervalName = "15minute";
            daysToFetch = 150; // Get more days to build larger timeframes like 4h
            baseIntervalMin = 15;
        } else if (timeframeMin >= 1440) {
            intervalName = "day";
            daysToFetch = 400; 
            baseIntervalMin = 1440;
        }

        if (quick && QUICK_DAYS[timeframeMin]) daysToFetch = QUICK_DAYS[timeframeMin];   // a first picture: the last few days only
        fromDate = toISTString(new Date(Date.now() - daysToFetch * 24 * 60 * 60 * 1000));

        // We use the provided instrument_token. US30 (11 Nov 2026, server/us30.ts)
        // is the one chart not on Kite: Dow futures from Yahoo, already at the
        // requested timeframe on a wall-clock grid, so the 09:15-anchored
        // aggregation below is skipped for it.
        let rawHist: any[];
        if (isUs30Token(instrument_token)) {
          const u = await fetchUs30Candles(timeframeMin, { findAny: findInstrumentAnyExchange, kc });
          rawHist = u.candles;
          baseIntervalMin = u.baseMin;
        } else if (quick) {
          // The short window, straight from Zerodha: it is not the day's full copy, so it is not kept as one.
          rawHist = await throttleRequest(() => kc.getHistoricalData(
            parseInt(instrument_token, 10), intervalName as any, fromDate, toDate,
          ), `historical_${intervalName}_quick`, cell);
        } else {
          // The full window once a day, then only today's candles (history_tail.ts):
          // a refresh used to bring back every candle of the window again.
          rawHist = await historyWithTail(`${instrument_token}_${intervalName}`, intervalName, fromDate, toDate,
            (fromIst, toIst) => throttleRequest(() => kc.getHistoricalData(
              parseInt(instrument_token, 10),
              intervalName as any,
              fromIst,   // IST-formatted string — Kite always receives correct time
              toIst,     // IST-formatted string — Kite always receives correct time
            ), `historical_${intervalName}`, cell));
        }
        
        console.log(`[Kite API Request] Symbol: ${symbol}, Token: ${instrument_token}, Timeframe: ${timeframeMin}m, Candles: ${rawHist?.length || 0}${quick ? ' (quick first copy)' : ''}`);

        // The NIFTY spot index (256265) has no traded volume. Borrow it from the MOST-ACTIVE
        // NIFTY futures contract. We pull the two nearest expiries and pick whichever carried
        // more total volume over the window — this auto-handles the expiry roll (near expiry,
        // volume migrates to next month), which is what TradingView's continuous future shows.
        // WHICH index are we drawing? An index has no traded volume of its own, so
        // the bars come from its futures. This used to be hardcoded to NIFTY's spot
        // token, which is exactly why a SENSEX chart showed Vol 0 — it never even
        // tried. NIFTY behaviour is unchanged; SENSEX and BANKEX now borrow from
        // their own BSE futures.
        // OPTION CONTRACTS MUST NEVER BORROW. They have real traded volume of their
        // own, and their tradingsymbols contain the underlying's name
        // (BANKNIFTY25AUG52000CE, SENSEX2672376000CE), so a name-based test alone
        // would overwrite genuine option volume with futures volume. Matching the
        // CE/PE suffix is what separates a contract from an index.
        const isOptionContract = /(CE|PE)$/i.test(String(symbol || '').trim());
        // NIFTY BANK is checked BEFORE the plain NIFTY test — "NIFTY BANK" contains
        // "NIFTY", so the looser rule would otherwise claim it and borrow the wrong
        // contract's volume.
        const volumeUnderlying = isOptionContract ? null
          : /SENSEX/i.test(symbol) ? 'SENSEX'
          : /BANKEX/i.test(symbol) ? 'BANKEX'
          : (/NIFTY\s*BANK/i.test(symbol) || /BANKNIFTY/i.test(symbol) || String(instrument_token) === '260105') ? 'BANKNIFTY'
          : String(instrument_token) === '256265' ? 'NIFTY'
          : null;
        if (volumeUnderlying && rawHist && rawHist.length > 0) {
          try {
            const volKey = `${volumeUnderlying}_${intervalName}`;
            let bestVolByTime: Map<number, number> | null = null;
            let bestExpiry = '';

            // 1) Serve the cached volume series while it is still current. One
            //    candle's worth of staleness at most, and only on the newest bar.
            const vCached = futVolCache.get(volKey);
            const volTtl = Math.max(60000, baseIntervalMin * 60000);
            if (vCached && Date.now() - vCached.at < volTtl) {
              bestVolByTime = vCached.map;
              bestExpiry = vCached.expiry + ' (cached)';
            } else {
              const futs = await getIndexFuturesTokens(volumeUnderlying);
              if (!futs.length) console.warn(`[Volume Merge] no listed futures found for ${volumeUnderlying} — chart will show no volume`);

              // 2) Fetch ONLY the contract already known to be most active. The
              //    full scan runs just once a day, or if that contract comes back
              //    empty (rollover, or a bad remembered token).
              const remembered = activeExpiryCache.get(volumeUnderlying);
              const useRemembered = remembered && remembered.day === istDay()
                && futs.some(f => f.token === remembered.token);
              const pullOne = async (fut: { token: number; expiry: string }) => {
                // The same once-a-day-then-today rule as the candles themselves: this
                // series is as long as they are, and was the second half of the wait.
                const h = await historyWithTail(`${fut.token}_${intervalName}`, intervalName, fromDate, toDate,
                  (fromIst, toIst) => throttleRequest(() => kc.getHistoricalData(
                    fut.token, intervalName as any, fromIst, toIst,
                  ), `historical_fut_${intervalName}`, cell));
                if (!h || h.length === 0) return null;
                const m = new Map<number, number>();
                let total = 0;
                for (const f of h) { const t = new Date(f.date).getTime(); const v = f.volume || 0; m.set(t, v); total += v; }
                return { m, total, expiry: fut.expiry, token: fut.token };
              };

              let picked: any = null;
              if (useRemembered) {
                picked = await pullOne(futs.find(f => f.token === remembered!.token)!);
                if (!picked || picked.total <= 0) picked = null;   // stale — fall through to a full scan
              }
              if (!picked) {
                let best: any = null;
                for (const fut of futs) {
                  const r = await pullOne(fut);
                  if (r && (!best || r.total > best.total)) best = r;
                }
                picked = best;
                if (picked) activeExpiryCache.set(volumeUnderlying, { token: picked.token, expiry: picked.expiry, day: istDay() });
              }
              if (picked) {
                bestVolByTime = picked.m;
                bestExpiry = picked.expiry;
                futVolCache.set(volKey, { at: Date.now(), map: picked.m, expiry: picked.expiry });
              }
            }
            if (bestVolByTime) {
              let matched = 0;
              for (const r of rawHist) {
                const t = new Date(r.date).getTime();
                if (bestVolByTime.has(t)) { r.volume = bestVolByTime.get(t); matched++; }
              }
              console.log(`[Volume Merge] ${volumeUnderlying} futures volume (most-active expiry ${bestExpiry}) mapped onto ${matched}/${rawHist.length} candles`);
            }
          } catch (e) {
            console.error('[Volume Merge] failed, continuing without volume:', e);
          }
        }

        if (rawHist && rawHist.length > 0) {
          const hist = aggregateCandles(rawHist, timeframeMin, baseIntervalMin);
          
          // With no price of its own (no tick), the candles' own last close is the
          // price: the fallback `spot` is NIFTY's, wrong for any other chart.
          const actualSpot = spotIsOwn || !hist.length ? resolvedSpot : hist[hist.length - 1].close;
          const tolerance = Math.max(50, actualSpot * 0.05);
          
          // ...and only onto a candle that is still forming. Kite's GLOBAL US100
          // history ends at last night's US close while its LTP keeps moving, so
          // without this its 02:25 candle was stretched to this afternoon's price.
          //
          // NEVER ONTO A FINISHED CANDLE (4 Dec 2026). "Still forming" was taken to
          // mean "started less than two candles ago", so for a whole candle after
          // it had closed the last candle in the list kept being brought up to the
          // live price. That happens every time Zerodha's history is a moment
          // behind the clock: the minute has turned, the new candle is not in the
          // list yet, and the candle that has just CLOSED was handed out with a
          // close — and a high or low — taken from the minute after it. The chart
          // then joined that onto the candle it had drawn (its "the server's
          // extremes can only be less stretched" repair), and kept the wick. Part
          // of "the candlestick sometimes show odd when the chart is open for a
          // long time". The price goes on only while the clock is inside the
          // candle's own time.
          const lastHistMs = hist.length ? new Date(hist[hist.length - 1].date).getTime() : 0;
          const lastIsCurrent = Date.now() < candleEndMs(lastHistMs, timeframeMin, sessionAligned);
          if (
            spotIsOwn && lastIsCurrent &&
            hist.length > 0 &&
            Math.abs(hist[hist.length - 1].close - actualSpot) < tolerance
          ) {
            hist[hist.length - 1].close = actualSpot;
            hist[hist.length - 1].high = Math.max(hist[hist.length - 1].high, actualSpot);
            hist[hist.length - 1].low = Math.min(hist[hist.length - 1].low, actualSpot);
          }

          const closes = hist.map((h: any) => h.close);
          const rsiValues = calculateRSI(closes, 14);

          // Real Wilder ADX/DI and EMA20 from the (timeframe-aggregated) candles.
          const highs = hist.map((h: any) => h.high);
          const lows = hist.map((h: any) => h.low);
          const adxRes = calculateADX(highs, lows, closes, 14);
          const lastIdx = closes.length - 1;
          const adxNow = Math.round((adxRes.adx[lastIdx] || 0) * 10) / 10;
          const adxPrev = adxRes.adx[lastIdx - 1] || 0;
          const plusDiNow = Math.round((adxRes.plusDI[lastIdx] || 0) * 10) / 10;
          const minusDiNow = Math.round((adxRes.minusDI[lastIdx] || 0) * 10) / 10;
          const adxRising = adxNow > adxPrev;
          let realAdxTrend = "Balanced";
          if (adxNow >= 25) realAdxTrend = plusDiNow >= minusDiNow ? "Bulls dominant" : "Bears dominant";
          else if (adxNow < 20) realAdxTrend = "No trend";
          else realAdxTrend = "Building";

          const emaArr = calculateEMA(closes, 20);
          const ema20Val = emaArr[lastIdx];
          const realEma20 = Number.isFinite(ema20Val) ? Math.round(ema20Val * 100) / 100 : actualSpot;

          // Real session VWAP, resetting each IST trading day. Typical price x volume.
          // Falls back to close when a session has no merged volume (avoids divide-by-zero).
          let cumPV = 0, cumV = 0, curDay = "";
          let lastVwap = actualSpot;
          for (const h of hist) {
            const istDay = new Date(new Date(h.date).getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
            if (istDay !== curDay) { curDay = istDay; cumPV = 0; cumV = 0; }
            const tp = (h.high + h.low + h.close) / 3;
            const v = h.volume || 0;
            cumPV += tp * v;
            cumV += v;
            lastVwap = cumV > 0 ? cumPV / cumV : h.close;
          }
          const realVwap = Math.round(lastVwap * 100) / 100;

          // Bounce Conviction (technical core) — reuses the exact series we just built.
          const volSeries = hist.map((h: any) => h.volume || 0);
          // Pace-adjust the forming (last) candle's volume so the score's volume
          // component isn't understated mid-candle: project the partial volume to a
          // full-bar equivalent by the fraction of the bar that has elapsed. Only
          // intraday, and only while the last bar is genuinely still forming
          // (2%–98% elapsed) — completed bars and out-of-session data are left as-is.
          const volForScore = volSeries.slice();
          if (timeframeMin < 1440 && hist.length > 0) {
            const lastStartMs = new Date(hist[lastIdx].date).getTime();
            const fracElapsed = (Date.now() - lastStartMs) / (timeframeMin * 60000);
            if (fracElapsed > 0.02 && fracElapsed < 0.98) {
              volForScore[lastIdx] = volSeries[lastIdx] / Math.max(fracElapsed, 0.15);
            }
          }
          const bounce = scoreBounceAt({
            high: highs, low: lows, close: closes, volume: volForScore,
            rsi: rsiValues, adx: adxRes.adx, plusDI: adxRes.plusDI, minusDI: adxRes.minusDI,
          }, lastIdx);

          const openingRange = computeOpeningRange(rawHist);

          // Demand/Supply zones — intraday only (that's their use case here); on
          // the last ~200 candles to keep zones recent and computation light.
          const dsZones = timeframeMin < 1440
            ? computeDemandSupplyZones(hist.slice(-200).map((h: any) => ({ open: h.open, high: h.high, low: h.low, close: h.close })))
            : { demand: [], supply: [] };

          const rsiMap = hist
            .map((h: any, i: number) => ({ ...h, rsi14: rsiValues[i] }));

          const candles = rsiMap.map((h: any) => ({
            open: h.open,
            high: h.high,
            low: h.low,
            close: h.close,
            volume: h.volume || 0,
            rsi14: h.rsi14 === 0 ? 50 : h.rsi14,
            time: h.date instanceof Date ? h.date.toISOString() : new Date(h.date).toISOString(),
          }));

          const latestRsi = candles[candles.length - 1]?.rsi14 || 50;
          let rsiZoneShift = null;
          if (latestRsi > 60) rsiZoneShift = "BULLISH ZONE";
          else if (latestRsi < 40) rsiZoneShift = "BEARISH ZONE";

          const volumes = rawHist.map((r: any) => r.volume || 0);
          let maxVol = 0, minVol = 0, avgVol = 0;
          if (volumes.length > 0) {
            maxVol = Math.max(...volumes);
            minVol = Math.min(...volumes);
            avgVol = Math.round(volumes.reduce((a: number, b: number) => a + b, 0) / volumes.length);
          }

          const resultData = {
            isMock: false,
            rsi: latestRsi,
            rsiZoneShift,
            adx: adxNow,
            adxTrend: realAdxTrend,
            plusDi: plusDiNow,
            minusDi: minusDiNow,
            adxRising,
            currentPattern: "REAL DATA",
            timeframe: timeframeMin,
            instrument_token,
            spot: actualSpot,
            baseSpot:
              Math.abs(cachedItem?.data?.baseSpot - actualSpot) < (actualSpot * 0.05)
                ? cachedItem?.data?.baseSpot
                : actualSpot,
            vwap: realVwap,
            ema20: realEma20,
            bounce,
            openingRange,
            dsZones,
            candles,
            rawTop5: rawHist.slice(0, 5),
            rawVolumeStats: { max: maxVol, min: minVol, avg: avgVol },
            ...(quick ? { partial: true } : {}),
          };
          
          // A quick first copy is handed to its caller and no further: the copy
          // kept, and the one on disk, are always the whole history.
          if (!quick) {
            cacheMap.set(cacheKey, { data: resultData, lastUpdate: Date.now(), lastFullFetch: Date.now() });
            persistTa(cacheKey, resultData);
          }
          return resultData;
        }
        throw new Error("Empty history format");
      };

      const startFull = (c: PriCell) => {
        const p = runFetch(false, c);
        inFlightRequests.set(cacheKey, { promise: p, cell: c });
        // Background completion for the stale-while-revalidate case. The promise
        // must be observed either way, or a failed refresh becomes an unhandled
        // rejection.
        const done = () => { if (inFlightRequests.get(cacheKey)?.promise === p) inFlightRequests.delete(cacheKey); };
        p.then(done, done);
        return p;
      };

      // QUICK FIRST COPY (see above): nothing held for this chart, in memory, on
      // disk or as today's history. The whole history starts behind it at once,
      // last in line; the caller that asks for it next is handed that fetch.
      if (opts.quick && !usable && !servePersisted && isOptionSymbol && QUICK_DAYS[timeframeMin]
          && !isUs30Token(instrument_token) && !historyKeptToday(`${instrument_token}_${timeframeMin === 1 ? 'minute' : `${timeframeMin}minute`}`)) {
        let q = quickInFlight.get(cacheKey);
        if (!q) {
          q = runFetch(true, cell);
          quickInFlight.set(cacheKey, q);
          const gone = () => { if (quickInFlight.get(cacheKey) === q) quickInFlight.delete(cacheKey); };
          q.then(gone, gone);
          startFull({ pri: 2 });
        }
        try { return await q; }
        catch (e) { return await (inFlightRequests.get(cacheKey)?.promise ?? startFull(cell)); }   // the short fetch failed: the whole one answers
      }

      const fetchPromise = startFull(cell);

      if (servePersisted && persisted) {
        cacheMap.set(cacheKey, { data: persisted.data, lastUpdate: persisted.at, lastFullFetch: persisted.at });
        kiteDiagnostics.cacheHits++;
        return { ...persisted.data, servedFrom: 'persisted', staleSec: Math.round((Date.now() - persisted.at) / 1000) };
      }
      // Marked, so the phone does not take it for a fresh copy (src/lib/taStore.ts).
      if (serveStale) return { ...cachedItem!.data, servedStale: true };
      return await fetchPromise;
    }
  } catch (e: any) {
    console.error(`[NIFTY DIAGNOSTIC] Error fetching historical TA for ${instrument_token} / ${timeframeMin}m:`, e.message || e);
  }

  // A FAILED REFRESH MUST NEVER SWAP REAL CANDLES FOR RANDOM ONES (Oct 14 2026).
  // Before this, one failed Kite history call fell straight through to the
  // random generator below and REPLACED the cached real data, so the Home
  // screen's decision (and anything else reading this feed) was computed on
  // noise until the next successful fetch — it flipped bullish/bearish for no
  // market reason. Now the last real result is served, marked stale; the random
  // generator is reached only when no real data exists at all, and is flagged.
  {
    const lastReal = cacheMap.get(cacheKey);
    if (lastReal && !lastReal.data?.isMock && Array.isArray(lastReal.data?.candles) && lastReal.data.candles.length) {
      kiteDiagnostics.taFallbacks++; kiteDiagnostics.taLastFallbackAt = Date.now();
      return { ...lastReal.data, stale: true, staleSec: Math.round((Date.now() - (lastReal.lastFullFetch ?? lastReal.lastUpdate)) / 1000) };
    }
    const saved = readPersistedTa(cacheKey);
    if (saved && saved.data && !saved.data.isMock && Array.isArray(saved.data.candles) && saved.data.candles.length) {
      kiteDiagnostics.taFallbacks++; kiteDiagnostics.taLastFallbackAt = Date.now();
      return { ...saved.data, servedFrom: 'persisted', stale: true, staleSec: Math.round((Date.now() - saved.at) / 1000) };
    }
  }
  kiteDiagnostics.taMockServed++;

  // Fallback to MOCK data (nothing real exists for this instrument/timeframe)
  const mockCacheItem = cacheMap.get(cacheKey);
  if (
    mockCacheItem &&
    mockCacheItem.data.isMock &&
    Math.abs(mockCacheItem.data.baseSpot - spot) < 500
  ) {
    if (now - mockCacheItem.lastUpdate > 2000) {
      const lastCandle = mockCacheItem.data.candles[mockCacheItem.data.candles.length - 1];
      lastCandle.close = spot;
      lastCandle.high = Math.max(lastCandle.high, spot);
      lastCandle.low = Math.min(lastCandle.low, spot);

      const roundedNow = Math.floor(now / (timeframeMin * 60000)) * (timeframeMin * 60000);
      const lastTime = new Date(lastCandle.time).getTime();
      const roundedLastTime = Math.floor(lastTime / (timeframeMin * 60000)) * (timeframeMin * 60000);

      if (roundedNow > roundedLastTime) {
        mockCacheItem.data.candles.shift();
        mockCacheItem.data.candles.push({
          open: spot,
          close: spot,
          high: spot,
          low: spot,
          rsi14: Math.random() * 40 + 30,
          time: new Date(roundedNow).toISOString(),
        });
      }
      mockCacheItem.lastUpdate = now;
      mockCacheItem.data.spot = spot;
    }
    return mockCacheItem.data;
  }

  // Generate realistic TA data
  const rsi = Math.floor(35 + Math.random() * 40); // 35 to 75

  let rsiZoneShift = null;
  if (rsi > 60 && Math.random() > 0.5) rsiZoneShift = "BEARISH ZONE SHIFT";
  else if (rsi < 40 && Math.random() > 0.5) rsiZoneShift = "BULLISH ZONE SHIFT";

  const adx = Math.floor(15 + Math.random() * 30);
  const plusDi = Math.floor(20 + Math.random() * 20);
  const minusDi = Math.floor(20 + Math.random() * 20);

  let adxTrend = "Balanced";
  if (adx > 25) {
    if (plusDi > minusDi) adxTrend = "Bulls dominant";
    else adxTrend = "Bears dominant";
  }

  const patterns = [
    "Doji",
    "Hammer",
    "Shooting Star",
    "Bullish Engulfing",
    "Bearish Engulfing",
    "Morning Star",
    "Evening Star",
  ];
  const currentPattern =
    Math.random() > 0.4
      ? patterns[Math.floor(Math.random() * patterns.length)]
      : "No major pattern detected";

    const candlesData: any[] = [];
    let lastClose = spot - 50 + Math.sin(0) * 50;
    
    for (let i = 0; i < 500; i++) {
      const open = lastClose; // No price gaps!
      const close = open + (Math.random() * 20 - 10);
      const high = Math.max(open, close) + Math.random() * 15;
      const low = Math.min(open, close) - Math.random() * 15;
      const volume = Math.floor(Math.abs(close - open) * 1000) + 100;
      
      const roundedNow = Math.floor(now / (timeframeMin * 60000)) * (timeframeMin * 60000);
      const candleTime = new Date(
        roundedNow - (499 - i) * timeframeMin * 60000,
      ).toISOString();
      
      candlesData.push({ open, high, low, close, volume, time: candleTime });
      lastClose = close; // Persist for next candle
    }

    // Force the last candle's close to be exactly the current spot
    if (candlesData.length > 0) {
      const last = candlesData[candlesData.length - 1];
      last.close = spot;
      last.high = Math.max(last.high, spot);
      last.low = Math.min(last.low, spot);
    }

    const closes = candlesData.map(c => c.close);
    const mockRsiValues = calculateRSI(closes, 14);
    candlesData.forEach((c, i) => {
      c.rsi14 = mockRsiValues[i] === 0 ? 50 : mockRsiValues[i];
    });

    const result = {
      isMock: true,
      rsi,
      rsiZoneShift,
      adx,
      plusDi,
      minusDi,
      adxTrend,
      currentPattern,
      timeframe: timeframeMin,
      instrument_token,
      spot,
      baseSpot: spot,
      vwap: spot - (Math.random() * 20 - 10),
      ema20: spot - (Math.random() * 40 - 20),
      candles: candlesData,
    };

  cacheMap.set(cacheKey, { data: result, lastUpdate: now, lastFullFetch: now });
  persistTa(cacheKey, result);

  return result;
}
