// THE PHONE'S COPY OF EACH CHART'S CANDLES (4 Dec 2026).
//
// Martin: "I have been requesting you to improve the candlestick refreshing and
// the chart loading time when I add a new chart/switch between charts or time
// frames. It still hasn't been solved. ... Fix it permanently or find a
// solution".
//
// Every reader of candles on the chart page used to fetch the whole list for
// itself, every time it looked: the chart, its 15-second check, its "decision"
// copy, the breaker blocks of six other timeframes, the swap-sweep and exit-zone
// readers, the copies kept ready for a quick switch. 40 days of 1-minute candles
// is 10,500 of them, 1.4 MB; sitting still on ScalperX the phone took in 3.5 MB
// a minute, and a tap on a new chart waited behind it all.
//
// Now there is one copy per chart and timeframe, kept here, and three ways to
// ask the server:
//   - the copy is whole: only the candles from midnight on are asked for and
//     put on the end of it (src/lib/taDelta.ts says how that is checked: what
//     comes out is, candle for candle, what a full download would give, or the
//     answer is refused and the whole list asked for once);
//   - nothing is held and a first picture is wanted (a chart just opened): the
//     newest 1,500 candles come first and are drawn, and the whole list follows
//     behind them, handed to `onWhole` when it lands;
//   - otherwise the whole list.
// Two readers asking for the same list at the same moment share one request,
// unless the second is more urgent (the server then puts its own fetch ahead).
// A reader may say how old a copy it will take (maxAgeMs): one refreshed by
// another reader a moment ago is handed over without asking at all.
//
// What a reader is handed is shared with the other readers of that list. It is
// never changed after it is handed out (a refresh makes a new list), and no
// reader may change it either.

import { istMidnightSec, isWholeTa, mergeTaDelta } from './taDelta';

export type TaPri = 'main' | 'normal' | 'bg';
const RANK: Record<TaPri, number> = { main: 0, normal: 1, bg: 2 };
export const FIRST_BARS = 1500;

type Held = { data: any; whole: boolean; at: number; used: number; n: number };
type Flight = { p: Promise<any>; rank: number };
type Fetcher = (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

const held = new Map<string, Held>();
const flights = new Map<string, Flight>();
const wholeWaiters = new Map<string, Set<(d: any) => void>>();
const stats = { requests: 0, whole: 0, since: 0, quick: 0, refused: 0, fromMemory: 0, shared: 0, bytes: 0, failed: 0 };

let fetcher: Fetcher = (url) => fetch(url) as any;
let clock = () => Date.now();
let MAX_KEYS = 40, MAX_CANDLES = 160000;

/** The clock the cut at midnight is taken from: the server's, when the page knows how far the phone's is off. */
export function setTaClock(fn: () => number) { clock = fn; }

export const taKey = (tf: number | string, token: number | string) => `${token}_${tf}`;

/** What is held for this chart and timeframe (whole or the first picture), without asking. */
export function peekTa(tf: number | string, token: number | string): any | null {
  const h = held.get(taKey(tf, token));
  return h ? h.data : null;
}
/** The whole list held for this chart and timeframe, and how old it is. */
export function peekTaWhole(tf: number | string, token: number | string): { data: any; ageMs: number } | null {
  const h = held.get(taKey(tf, token));
  return h && h.whole ? { data: h.data, ageMs: clock() - h.at } : null;
}

/** For the chart's health report: what was asked for and how much came. */
export function taStoreStats() {
  let candles = 0; for (const h of held.values()) candles += h.n;
  return { ...stats, keys: held.size, candles };
}

async function getJson(url: string): Promise<any> {
  stats.requests++;
  const r = await fetcher(url);
  if (!r.ok) { stats.failed++; throw Object.assign(new Error(r.status === 429 ? 'Rate Limit Exceeded' : 'Network error'), { status: r.status }); }
  const text = await r.text();
  stats.bytes += text.length;
  return JSON.parse(text);
}

function trim() {
  let total = 0; for (const h of held.values()) total += h.n;
  while (held.size > 1 && (held.size > MAX_KEYS || total > MAX_CANDLES)) {
    let oldK = '', oldT = Infinity;
    for (const [k, h] of held) if (h.used < oldT && !flights.has(k)) { oldT = h.used; oldK = k; }
    if (!oldK) break;
    total -= held.get(oldK)!.n; held.delete(oldK);
  }
}

function keep(k: string, data: any, whole: boolean): any {
  const prev = held.get(k);
  // A first picture never replaces a whole list (the whole one may land first).
  if (prev && prev.whole && !whole) return prev.data;
  // An older copy the server handed over while it fetched a fresh one: kept only
  // if nothing is held, and as old, so the next reader asks again.
  const old = !!(data?.servedStale || data?.servedFrom === 'persisted');
  if (old && prev) return prev.data;
  const now = clock();
  held.set(k, { data, whole, at: old ? 0 : now, used: now, n: Array.isArray(data?.candles) ? data.candles.length : 0 });
  trim();
  return data;
}

function tellWhole(k: string, data: any) {
  const ws = wholeWaiters.get(k);
  if (!ws) return;
  wholeWaiters.delete(k);
  for (const f of ws) { try { f(data); } catch (e) { /* a reader's own failure */ } }
}

function fly(k: string, rank: number, run: () => Promise<any>): Promise<any> {
  const p = run();
  flights.set(k, { p, rank });
  const done = () => { if (flights.get(k)?.p === p) flights.delete(k); };
  p.then(done, done);
  return p;
}

export interface LoadOpts {
  /** main: the chart on screen; normal: its own checks; bg: kept ready behind the scenes. */
  pri?: TaPri;
  /** A whole copy refreshed within this many ms is handed over without asking. */
  maxAgeMs?: number;
  /** Nothing held: draw the newest candles first, the whole list behind them. */
  first?: boolean;
  /** Called with the whole list when it lands behind a first picture. */
  onWhole?: (data: any) => void;
}

export async function loadTa(tf: number | string, token: number | string, symbol: string, o: LoadOpts = {}): Promise<any> {
  const k = taKey(tf, token), pri: TaPri = o.pri || 'normal', rank = RANK[pri];
  const h = held.get(k), now = clock();
  if (h) h.used = now;
  if (h && h.whole && o.maxAgeMs != null && now - h.at <= o.maxAgeMs) { stats.fromMemory++; return h.data; }
  if (h && !h.whole && o.onWhole) { const s = wholeWaiters.get(k) || new Set(); s.add(o.onWhole); wholeWaiters.set(k, s); }

  // One already going: shared if it is as urgent as this one, or if it is the
  // whole list coming behind a first picture (a second download of it would only
  // cost the phone the same megabyte twice).
  const f = flights.get(k);
  if (f && (f.rank <= rank || (h && !h.whole))) { stats.shared++; return f.p; }

  const base = `/api/ta?timeframe=${tf}&token=${token}&symbol=${encodeURIComponent(symbol)}`;
  const wholeOf = async (p: TaPri) => {
    const resp = await getJson(`${base}&pri=${p}`);
    stats.whole++;
    const d = keep(k, resp, true);
    tellWhole(k, d);
    return d;
  };

  return fly(k, rank, async () => {
    if (h && h.whole) {
      const resp = await getJson(`${base}&pri=${pri}&since=${istMidnightSec(clock())}`);
      // The server, busy fetching fresh candles, answered a background reader
      // with the copy it had (up to five minutes old). What is held here may
      // well be newer: keep it.
      if (resp?.servedStale || resp?.servedFrom === 'persisted') { stats.fromMemory++; return h.data; }
      const merged = mergeTaDelta(h.data, resp);
      if (merged) { stats.since++; return keep(k, merged, true); }
      if (isWholeTa(resp) && !(Number(resp?.since) > 0)) return keep(k, resp, true);   // the server sent everything (TA_DELTA=0, placeholder data)
      stats.refused++;
      return wholeOf(pri);
    }
    if (o.first && !h) {
      const resp = await getJson(`${base}&pri=${pri}&bars=${FIRST_BARS}`);
      if (isWholeTa(resp)) { const d = keep(k, resp, true); tellWhole(k, d); return d; }
      stats.quick++;
      const d = keep(k, resp, false);
      if (o.onWhole) { const s = wholeWaiters.get(k) || new Set(); s.add(o.onWhole); wholeWaiters.set(k, s); }
      // The whole list behind it. Asked as "normal": wanted soon, for the chart on
      // screen, but after any other chart's first picture.
      void fly(k, RANK.normal, () => wholeOf('normal')).catch(() => { /* the next load asks again */ });
      return d;
    }
    return wholeOf(pri);
  });
}

/** Tests only. */
export function __taStoreForTest(o: { fetcher?: Fetcher; clock?: () => number; maxKeys?: number; maxCandles?: number } = {}) {
  held.clear(); flights.clear(); wholeWaiters.clear();
  for (const s of Object.keys(stats)) (stats as any)[s] = 0;
  if (o.fetcher) fetcher = o.fetcher;
  if (o.clock) clock = o.clock;
  MAX_KEYS = o.maxKeys ?? 40; MAX_CANDLES = o.maxCandles ?? 160000;
}
