import { KiteConnect } from 'kiteconnect';
import { withKeepAlive } from './kite_keepalive';
import Database from 'better-sqlite3';
import { generateSimulatedChain } from './simulate_data';
import { rankInstruments, type Major } from './instrument_search';

const KITE_DATA_DIR = process.env.KITE_DATA_DIR || '.';
const db = new Database(`${KITE_DATA_DIR}/kite_session.db`);
try { db.pragma('busy_timeout = 5000'); } catch (e) { console.error('DB pragma error', e); }
db.pragma('journal_mode = WAL');

db.prepare(`
  CREATE TABLE IF NOT EXISTS daily_oi (
    instrument_token INTEGER,
    date TEXT,
    oi REAL,
    PRIMARY KEY (instrument_token, date)
  )
`).run();

/** The Zerodha user id of the session currently in use, or null. Read from the
 *  same newest-row-for-today rule getKiteClient uses, so the two can never
 *  disagree about whose account is active. */
export function getKiteUserId(): string | null {
  // On Dhan there is no Zerodha login, and this id scopes the journal, exit rules
  // and premium-exit rules to "the account that is logged in". It stays Martin's
  // Zerodha user id, so his journal history, open rows and armed rules carry on
  // across the broker move instead of starting an empty book owned by nobody.
  if (activeBroker() === 'dhan') return dhanOwnerId();
  try {
    const today = new Date().toISOString().split('T')[0];
    const row = db.prepare('SELECT kite_user_id FROM kite_tokens WHERE token_date = ? ORDER BY id DESC LIMIT 1').get(today) as any;
    return row?.kite_user_id || null;
  } catch (e) { return null; }
}

// The owner id while on Dhan: remembered in dhan_kv once, taken from the newest
// Zerodha login (kite_tokens is Martin's alone — his wife's account uses its own
// login and never writes there, server/family_trader.ts). Remembered because
// "Disconnect Session" on the Zerodha page deletes every kite_tokens row.
function dhanOwnerId(): string | null {
  try {
    const r: any = db.prepare("SELECT value FROM dhan_kv WHERE key='owner_uid'").get();
    if (r?.value) return String(r.value);
  } catch { }
  try {
    const k: any = db.prepare("SELECT kite_user_id FROM kite_tokens WHERE kite_user_id IS NOT NULL AND kite_user_id != '' ORDER BY id DESC LIMIT 1").get();
    const uid = k?.kite_user_id ? String(k.kite_user_id) : null;
    if (uid) { try { db.prepare("INSERT INTO dhan_kv (key, value) VALUES ('owner_uid', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(uid); } catch { } }
    return uid;
  } catch { return null; }
}

// ---- Broker move to Dhan (11 Nov 2026) ----
// Which broker answers getKiteClient(): BROKER env (kite|dhan) if set, else a
// saved choice (dhan_kv 'broker'), else Zerodha. The Dhan side is
// a stand-in that answers the same calls in Zerodha's shapes
// (server/dhan_kite_adapter.ts), so no caller changes.
import { makeDhanKite } from './dhan_kite_adapter';
import { dhanConfigured } from './dhan_service';
let dhanKite: any = null;
// Orders through Dhan are ON once Dhan is the broker (step 3, 11 Nov 2026), so
// the app's Buy/Exit and every exit rule work there. dhan_kv orders_enabled = '0'
// is an off switch. The Telegram auto-trader has its own extra hold on Dhan
// (server/signal_trader.ts — LIVE must be chosen again on Dhan).
function dhanOrdersEnabled(): boolean {
  try { const r: any = db.prepare("SELECT value FROM dhan_kv WHERE key='orders_enabled'").get(); return r?.value !== '0'; } catch { return true; }
}
export function getDhanKite() {
  if (!dhanKite) dhanKite = makeDhanKite({ ordersEnabled: dhanOrdersEnabled });
  return dhanKite;
}
// A short trial on Dhan while the market is closed (set by /api/dhan/test?what=trial):
// lets the whole app be checked on Dhan without touching trading hours.
let trialUntil = 0;
export function startDhanTrial(minutes: number) { trialUntil = Date.now() + minutes * 60e3; }
export function endDhanTrial() { trialUntil = 0; }
export const dhanTrialActive = () => Date.now() < trialUntil;
export function activeBroker(): 'kite' | 'dhan' {
  if (Date.now() < trialUntil && dhanConfigured()) return 'dhan';
  const env = (process.env.BROKER || '').toLowerCase();
  if (env === 'dhan' || env === 'kite') return env as any;
  try { const r: any = db.prepare("SELECT value FROM dhan_kv WHERE key='broker'").get(); if (r?.value === 'dhan' || r?.value === 'kite') return r.value; } catch { }
  // ZERODHA BY DEFAULT (11 Nov 2026, 11:50 PM). For a few hours tonight the app
  // ran on Dhan. Dhan carries only NSE, BSE and MCX — no GIFT NIFTY, no US30, no
  // world indices — so the GIFT chart died and US30 fell back to Yahoo's
  // 10-minute-delayed Dow futures. Martin's decision: Zerodha stays the broker
  // for charts and trading; Dhan is used only for the expired-option history
  // (/api/research/dhan-rolling). Dhan is still one switch away (BROKER=dhan, or
  // dhan_kv broker=dhan) and its orders, feed and data stand-in stay in place.
  return 'kite';
}

export function getKiteClient() {
  if (activeBroker() === 'dhan') return getDhanKite();
  const apiKey = process.env.KITE_API_KEY;
  if (!apiKey) return null;
  
  // Every client shares the app's open lines to Zerodha: see server/kite_keepalive.ts.
  const kc = withKeepAlive(new KiteConnect({ api_key: apiKey }));
  
  try {
    const today = new Date().toISOString().split('T')[0];
    const row = db.prepare('SELECT access_token FROM kite_tokens WHERE token_date = ? ORDER BY id DESC LIMIT 1').get(today) as any;
    if (row && row.access_token) {
      kc.setAccessToken(row.access_token);
      return kc;
    }
  } catch (e) {
    console.error("DB error reading token", e);
  }
  
  // Return instance even without access token, so we can generate login URL
  return kc;
}

export function getKiteLoginUrl() {
  const apiKey = process.env.KITE_API_KEY;
  if (!apiKey) return null;
  return `https://kite.zerodha.com/connect/login?api_key=${apiKey}&v=3`;
}

export async function generateSession(requestToken: string) {
  const apiKey = process.env.KITE_API_KEY;
  const apiSecret = process.env.KITE_API_SECRET;
  
  if (!apiKey || !apiSecret) {
    throw new Error('Zerodha Kite API keys are not configured. Please define KITE_API_KEY and KITE_API_SECRET in your settings (such as the Secrets menu).');
  }

  // Every client shares the app's open lines to Zerodha: see server/kite_keepalive.ts.
  const kc = withKeepAlive(new KiteConnect({ api_key: apiKey }));
  try {
    const response = await kc.generateSession(requestToken, apiSecret);
    
    if (response && response.access_token) {
      const today = new Date().toISOString().split('T')[0];
      // Store the Zerodha user the token belongs to. Tokens are keyed only by
      // date and read newest-first, so whoever logs in last owns the session —
      // fine for handing the terminal over, but nothing downstream could tell
      // WHOSE account it was acting on. This is what makes that knowable.
      try { db.exec('ALTER TABLE kite_tokens ADD COLUMN kite_user_id TEXT'); } catch (e) { /* column exists */ }
      db.prepare('INSERT INTO kite_tokens (access_token, token_date, kite_user_id) VALUES (?, ?, ?)')
        .run(response.access_token, today, response.user_id || null);
      return response.access_token;
    }
    throw new Error("No access token was returned by Zerodha Kite Connect.");
  } catch (e: any) {
    console.error("Error generating kite session:", e);
    throw new Error(e.message || "Failed to generate Kite session with Zerodha API.");
  }
}

let allInstrumentsCache: any[] | null = null;
let lastAllInstrumentsFetch = 0;

// ONE INSTRUMENT LIST IN MEMORY (10 Dec 2026). Martin: "The railway bill has
// increased. Pls check the usage and help me reduce the bill in future."
// Memory is most of the Railway bill (Nov-Dec: $5.97 of $12.72), and this server
// held Zerodha's contract list several times over: the full dump (127k rows,
// about 50 MB as objects), a separate NFO download (about 60 MB), a BFO one and
// option_rsi's own NFO copy, each refreshed on its own. Now Zerodha's full dump
// is downloaded once a day (listOld) and every exchange's list is a filter of
// it, sharing the same row objects. On Dhan the adapter already does this.
let dumpRows: any[] | null = null; let dumpAt = 0; let dumpLoading: Promise<any[]> | null = null;
let dumpByEx: Record<string, any[]> = {};
export async function sharedInstruments(kc: any, exchange?: string): Promise<any[]> {
  if (activeBroker() === 'dhan') return kc.getInstruments(exchange);
  if (!dumpRows || listOld(dumpAt)) {
    if (!dumpLoading) dumpLoading = (async () => {
      try { const rows = await kc.getInstruments(); dumpRows = rows; dumpAt = Date.now(); dumpByEx = {}; return rows; }
      finally { dumpLoading = null; }
    })();
    await dumpLoading;
  }
  const all = dumpRows || [];
  if (!exchange) return all;
  return dumpByEx[exchange] || (dumpByEx[exchange] = all.filter((r: any) => r.exchange === exchange));
}

/** True when an instrument list fetched at `at` must be fetched again.
 *  THE LIST WAS KEPT FOR 24 HOURS FROM WHEN IT WAS FETCHED, NOT PER DAY (9 Dec
 *  2026). Martin: "I'm not receiving OI data in my chart. The option chain also
 *  looks empty." v473 went live at 2:41 PM on Tue 8 Dec, Tuesday being NIFTY's
 *  expiry. The NFO list fetched then still held the 8 Dec contracts, and it was
 *  kept until 2:41 PM on the 9th, so all morning the chain took 8 Dec (expired)
 *  as its nearest expiry, Zerodha returned no quotes for those contracts, and
 *  the chain and the chart's OI came back empty. Zerodha publishes the new
 *  list around 8 AM IST, so a list counts as old once an 8 AM IST has passed
 *  since it was fetched (and never lives past 24 hours). */
export function listOld(at: number, now = Date.now()): boolean {
  if (!at) return true;
  const dayKey = (ms: number) => Math.floor((ms + (5.5 - 8) * 3600 * 1000) / 86400000);
  return dayKey(at) !== dayKey(now) || now - at > 24 * 60 * 60 * 1000;
}

// Find an instrument in Zerodha's FULL dump, any exchange (11 Nov 2026). The
// order search above deliberately keeps to NSE/NFO/BSE/BFO; this is for
// reference charts such as US30, which Kite lists under its global indices.
export async function filterInstrumentsAnyExchange(pred: (i: any) => boolean): Promise<any[]> {
  const kc = getKiteClient();
  if (!kc) return [];
  if (!allInstrumentsCache || listOld(lastAllInstrumentsFetch)) {
    allInstrumentsCache = await sharedInstruments(kc);
    lastAllInstrumentsFetch = Date.now();
  }
  return (allInstrumentsCache || []).filter(pred);
}

export async function findInstrumentAnyExchange(pred: (i: any) => boolean): Promise<any | null> {
  const kc = getKiteClient();
  if (!kc) return null;
  if (!allInstrumentsCache || listOld(lastAllInstrumentsFetch)) {
    allInstrumentsCache = await sharedInstruments(kc);
    lastAllInstrumentsFetch = Date.now();
  }
  return (allInstrumentsCache || []).find(pred) || null;
}

// The order of the results is instrument_search.ts's (17 Nov 2026): the three
// indices' contracts first, the index a typed strike belongs to before the
// others. `spots` is each index's last price, where the caller has one.
export async function searchInstruments(query: string, spots: Partial<Record<Major, number>> = {}) {
  const kc = getKiteClient();
  const q = query.toLowerCase();

  try {
    const now = Date.now();
    // Cache for 1 day
    if (!allInstrumentsCache || listOld(lastAllInstrumentsFetch)) {
      if (kc) {
        allInstrumentsCache = await sharedInstruments(kc);
        lastAllInstrumentsFetch = now;
      } else {
        return simulatedInstrumentsFallback(q);
      }
    }

    if (!allInstrumentsCache) return simulatedInstrumentsFallback(q);

    return rankInstruments(allInstrumentsCache, query, spots, 50);
  } catch (e) {
    console.error("Error searching instruments:", e);
    return simulatedInstrumentsFallback(q);
  }
}

function simulatedInstrumentsFallback(q: string) {
  const fallback = [
    { tradingsymbol: 'RELIANCE', name: 'RELIANCE INDUSTRIES', exchange: 'NSE', instrument_type: 'EQ', instrument_token: 738561 },
    { tradingsymbol: 'INFY', name: 'INFOSYS', exchange: 'NSE', instrument_type: 'EQ', instrument_token: 408065 },
    { tradingsymbol: 'TCS', name: 'TATA CONSULTANCY SERV LT', exchange: 'NSE', instrument_type: 'EQ', instrument_token: 2953217 },
    { tradingsymbol: 'HDFCBANK', name: 'HDFC BANK', exchange: 'NSE', instrument_type: 'EQ', instrument_token: 341249 },
    { tradingsymbol: 'NIFTY 50', name: 'NIFTY 50', exchange: 'NSE', instrument_type: 'INDEX', instrument_token: 256265 },
    { tradingsymbol: 'BANKNIFTY', name: 'NIFTY BANK', exchange: 'NSE', instrument_type: 'INDEX', instrument_token: 260105 },
    { tradingsymbol: 'NIFTY 25000 CE 29 MAY 2025', name: 'NIFTY', exchange: 'NFO', instrument_type: 'CE', expiry: '2025-05-29T00:00:00.000Z', strike: 25000, instrument_token: 123456 },
  ];
  return fallback.filter(i => i.tradingsymbol.toLowerCase().includes(q) || i.name.toLowerCase().includes(q));
}

let nfoInstrumentsCache: any[] | null = null;
let lastInstrumentsFetch = 0;
// SENSEX/BANKEX options live on BSE's F&O segment (BFO) — separate contract file.
let bfoInstrumentsCache: any[] | null = null;
let lastBfoInstrumentsFetch = 0;

/** The NFO contract file, from the same day-long cache the option chain uses
 *  (read-only; used by /api/market-snapshot for the nearest-expiry OI). */
export async function getNfoInstruments(): Promise<any[]> {
  const now = Date.now();
  if (nfoInstrumentsCache && !listOld(lastInstrumentsFetch)) return nfoInstrumentsCache;
  const kc = getKiteClient();
  // @ts-ignore
  if (!kc || !kc.access_token) return nfoInstrumentsCache || [];
  nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
  lastInstrumentsFetch = now;
  return nfoInstrumentsCache || [];
}

export function clearInstrumentsCache() {
  allInstrumentsCache = null;
  lastAllInstrumentsFetch = 0;
  nfoInstrumentsCache = null;
  lastInstrumentsFetch = 0;
}

// Returns the nearest index-futures contracts (front month + next month) for an index
// like NIFTY / BANKNIFTY / FINNIFTY. The spot index itself has no traded volume, so we
// borrow volume from the actual futures contract. Returning the two nearest expiries lets
// the caller pick the MOST-ACTIVE one, which matters near expiry when volume rolls to the
// next month. Reuses the shared NFO instruments cache. Nearest expiry first.
export async function getIndexFuturesTokens(name: string = 'NIFTY'): Promise<{ token: number; expiry: string; tradingsymbol: string }[]> {
  const kc = getKiteClient();
  if (!kc || !(kc as any).access_token) return [];
  const now = Date.now();
  // SENSEX/BANKEX futures are BSE contracts and live in the BFO file, not NFO.
  // Searching NFO for them returns nothing, which is why a SENSEX chart had no
  // volume to borrow at all.
  const isBse = name === 'SENSEX' || name === 'BANKEX';
  if (isBse) {
    if (!bfoInstrumentsCache || listOld(lastBfoInstrumentsFetch)) {
      bfoInstrumentsCache = await sharedInstruments(kc, 'BFO');
      lastBfoInstrumentsFetch = now;
    }
  } else if (!nfoInstrumentsCache || listOld(lastInstrumentsFetch)) {
    nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
    lastInstrumentsFetch = now;
  }
  const pool = (isBse ? bfoInstrumentsCache : nfoInstrumentsCache) || [];
  const toDateStr = (d: any): string => (d instanceof Date ? d.toISOString().split('T')[0] : String(d).split('T')[0]);
  const today = new Date().toISOString().split('T')[0];
  const futs = pool
    .filter((i: any) => i.name === name && i.instrument_type === 'FUT' && toDateStr(i.expiry) >= today)
    .map((i: any) => ({ token: Number(i.instrument_token), expiry: toDateStr(i.expiry), tradingsymbol: String(i.tradingsymbol) }))
    .sort((a: { expiry: string }, b: { expiry: string }) => a.expiry.localeCompare(b.expiry));
  const seen = new Set<string>();
  const out: { token: number; expiry: string; tradingsymbol: string }[] = [];
  for (const f of futs) {
    if (!seen.has(f.expiry)) { seen.add(f.expiry); out.push(f); }
    if (out.length >= 2) break;
  }
  return out;
}

let cachedSimulatedChain: any = null;

// BSE index tokens (SENSEX/BANKEX) resolved from the BSE instrument dump — the
// full-market dump used by resolveIndexToken only loads after a symbol search,
// so the chart switcher needs its own reliable, cached source. 24h cache like
// every other instrument file here.
let bseIndicesCache: Record<string, number> | null = null;
let lastBseIndicesFetch = 0;
export async function getBseIndexToken(name: string): Promise<number | null> {
  const key = String(name || '').toUpperCase().replace('BSE:', '').trim();
  if (!key) return null;
  const now = Date.now();
  if (!bseIndicesCache || (now - lastBseIndicesFetch > 24 * 60 * 60 * 1000)) {
    const kc = getKiteClient();
    // @ts-ignore
    if (!kc || !kc.access_token) return bseIndicesCache ? (bseIndicesCache[key] ?? null) : null;
    const dump = await sharedInstruments(kc, 'BSE');
    const next: Record<string, number> = {};
    for (const i of dump || []) {
      if (String(i.segment || '').toUpperCase().includes('INDICES')) {
        next[String(i.tradingsymbol).toUpperCase()] = Number(i.instrument_token);
      }
    }
    bseIndicesCache = next;
    lastBseIndicesFetch = now;
  }
  return bseIndicesCache[key] ?? null;
}

let nseixCache: { token: number; symbol: string } | null = null;
let lastNseixFetch = 0;

/**
 * GIFT NIFTY lives on NSE IX (GIFT City), a different exchange from NSE and BSE,
 * so its token is not a constant we can hardcode the way NIFTY 50 (256265) and
 * NIFTY BANK (260105) are. It is also a FUTURES contract rather than an index:
 * the dump carries one row per expiry, so the front month is chosen and the
 * result cached for the day. A plain 'GIFT NIFTY' row is preferred when the dump
 * exposes one, since that is the symbol Kite's own marketwatch uses.
 */
export async function getGiftNiftyInstrument(): Promise<{ token: number; symbol: string } | null> {
  const now = Date.now();
  if (nseixCache && (now - lastNseixFetch < 12 * 60 * 60 * 1000)) return nseixCache;
  const kc = getKiteClient();
  // @ts-ignore
  if (!kc || !kc.access_token) return nseixCache;
  let dump: any[] = [];
  try {
    dump = await sharedInstruments(kc, 'NSEIX');
  } catch (e) {
    // NSE IX is a separate segment and the account may not have it enabled.
    // Returning null lets the caller show "unavailable" instead of wrong candles.
    return nseixCache;
  }
  const rows = (dump || []).filter((i: any) => {
    const t = String(i.tradingsymbol || '').toUpperCase().replace(/\s+/g, '');
    return t.startsWith('GIFTNIFTY');
  });
  if (!rows.length) return nseixCache;
  const exact = rows.find((i: any) => String(i.tradingsymbol).toUpperCase().replace(/\s+/g, '') === 'GIFTNIFTY');
  const front = exact || [...rows].sort((a: any, b: any) =>
    String(a.expiry || '').localeCompare(String(b.expiry || '')))[0];
  if (!front?.instrument_token) return nseixCache;
  nseixCache = { token: Number(front.instrument_token), symbol: String(front.tradingsymbol) };
  lastNseixFetch = now;
  return nseixCache;
}

// Instrument token for a specific option contract, from the same cached NFO/BFO
// files the chain uses. The premium-exit tick engine stores this at arm time so
// the ticker can stream that contract directly. Returns null when unresolvable —
// callers must keep working without it (the 3s poll remains the fallback).
export async function getOptionToken(exchange: string, tradingsymbol: string): Promise<number | null> {
  try {
    const kc = getKiteClient();
    // @ts-ignore
    if (!kc || !kc.access_token) return null;
    const isBfo = String(exchange || '').toUpperCase() === 'BFO';
    const now = Date.now();
    if (isBfo) {
      if (!bfoInstrumentsCache || listOld(lastBfoInstrumentsFetch)) {
        bfoInstrumentsCache = await sharedInstruments(kc, 'BFO');
        lastBfoInstrumentsFetch = now;
      }
    } else if (!nfoInstrumentsCache || listOld(lastInstrumentsFetch)) {
      nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
      lastInstrumentsFetch = now;
    }
    const pool = (isBfo ? bfoInstrumentsCache : nfoInstrumentsCache) || [];
    const hit = pool.find((i: any) => i.tradingsymbol === tradingsymbol);
    return hit ? Number(hit.instrument_token) : null;
  } catch (e) { return null; }
}

/** Resolve ONE option contract straight from the instrument master.
 *  The chart used to fetch a whole option chain - every strike, with live quotes -
 *  just to learn one contract's token, which is why opening a strike chart lagged.
 *  This reads the cached contract file instead: no quotes, no network after the
 *  first load. Picks the nearest LISTED strike within the chosen expiry, so the
 *  answer is a contract that actually exists rather than the strike we hoped for. */
export async function resolveOptionContract(
  underlying: string, expiry: string, targetStrike: number, optionType: 'CE' | 'PE',
): Promise<any | null> {
  try {
    const kc = getKiteClient();
    // @ts-ignore
    if (!kc || !kc.access_token) return null;
    const name = String(underlying || '').toUpperCase();
    const isBse = name === 'SENSEX' || name === 'BANKEX';
    const now = Date.now();
    if (isBse) {
      if (!bfoInstrumentsCache || listOld(lastBfoInstrumentsFetch)) {
        bfoInstrumentsCache = await sharedInstruments(kc, 'BFO');
        lastBfoInstrumentsFetch = now;
      }
    } else if (!nfoInstrumentsCache || listOld(lastInstrumentsFetch)) {
      nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
      lastInstrumentsFetch = now;
    }
    const pool = (isBse ? bfoInstrumentsCache : nfoInstrumentsCache) || [];
    const toDateStr = (d: any): string => d instanceof Date ? d.toISOString().split('T')[0] : String(d).split('T')[0];
    const candidates = pool.filter((i: any) =>
      i.name === name && i.instrument_type === optionType && toDateStr(i.expiry) === expiry);
    if (!candidates.length) return null;
    const best = candidates.reduce((prev: any, cur: any) =>
      Math.abs(Number(cur.strike) - targetStrike) < Math.abs(Number(prev.strike) - targetStrike) ? cur : prev);
    return {
      tradingsymbol: best.tradingsymbol,
      instrument_token: String(best.instrument_token),
      exchange: best.exchange,
      lot_size: Number(best.lot_size) || null,
      strike: Number(best.strike) || null,
      expiry: toDateStr(best.expiry),
      instrument_type: best.instrument_type,
    };
  } catch (e) { return null; }
}

/** The NEAREST-EXPIRY listed contract for an exact strike, for a Telegram call
 *  that names a strike but no expiry ("BUY NIFTY 22650 CE"). Exact strike only:
 *  a call for a strike that is not listed is a typo or a different instrument,
 *  and must be skipped, not rounded to a neighbour. Expiries before today are
 *  excluded; today's expiry counts (on expiry day the call means today's). */
export async function findNearestExpiryOption(
  underlying: 'NIFTY' | 'SENSEX', strike: number, optionType: 'CE' | 'PE', todayIst: string,
): Promise<{ tradingsymbol: string; instrument_token: number; exchange: string; lot_size: number; expiry: string } | null> {
  const kc = getKiteClient();
  // @ts-ignore
  if (!kc || !kc.access_token) return null;
  const isBse = underlying === 'SENSEX';
  const now = Date.now();
  if (isBse) {
    if (!bfoInstrumentsCache || listOld(lastBfoInstrumentsFetch)) {
      bfoInstrumentsCache = await sharedInstruments(kc, 'BFO');
      lastBfoInstrumentsFetch = now;
    }
  } else if (!nfoInstrumentsCache || listOld(lastInstrumentsFetch)) {
    nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
    lastInstrumentsFetch = now;
  }
  const pool = (isBse ? bfoInstrumentsCache : nfoInstrumentsCache) || [];
  const toDateStr = (d: any): string => d instanceof Date ? d.toISOString().split('T')[0] : String(d).split('T')[0];
  let best: any = null;
  for (const i of pool) {
    if (i.name !== underlying || i.instrument_type !== optionType) continue;
    if (Math.abs(Number(i.strike) - strike) > 0.001) continue;
    const exp = toDateStr(i.expiry);
    if (exp < todayIst) continue;
    if (!best || exp < toDateStr(best.expiry)) best = i;
  }
  if (!best) return null;
  return {
    tradingsymbol: String(best.tradingsymbol), instrument_token: Number(best.instrument_token),
    exchange: String(best.exchange), lot_size: Number(best.lot_size) || 0, expiry: toDateStr(best.expiry),
  };
}

/** Margin required for an order, from Kite's OWN calculator.
 *  For a BUY of options the answer is roughly premium x quantity, but for a SELL
 *  it is a SPAN + exposure figure that only the exchange's model can produce —
 *  so it is asked for rather than estimated. Showing a self-invented margin next
 *  to a sell button would be a number the user could act on and the broker would
 *  then contradict. Returns null when unavailable, and callers must say so. */
export async function getOrderMargin(o: {
  tradingsymbol: string; exchange: string; transaction_type: 'BUY' | 'SELL';
  quantity: number; product: string; order_type?: string; price?: number;
}): Promise<any | null> {
  try {
    const kc: any = getKiteClient();
    if (!kc || !kc.access_token) return null;
    if (typeof kc.orderMargins !== 'function') return null;
    const resp = await kc.orderMargins([{
      exchange: o.exchange,
      tradingsymbol: o.tradingsymbol,
      transaction_type: o.transaction_type,
      variety: 'regular',
      product: o.product,
      order_type: o.order_type || 'MARKET',
      quantity: Number(o.quantity),
      price: Number(o.price) || 0,
      trigger_price: 0,
    }]);
    const row = Array.isArray(resp) ? resp[0] : (resp?.data ? resp.data[0] : null);
    if (!row) return null;
    return {
      total: Number(row.total) || 0,
      span: Number(row.span) || 0,
      exposure: Number(row.exposure) || 0,
      optionPremium: Number(row.option_premium) || 0,
      source: 'Kite order margins API',
    };
  } catch (e: any) {
    console.error('[margin] Kite order-margin call failed:', e?.message || e);
    return null;
  }
}

/** Full contract details for a tradingsymbol, straight from Kite's instrument
 *  master. Needed before any order can be built for a contract the user is merely
 *  LOOKING at: quantity is meaningless without the real lot size, and guessing one
 *  from the underlying's usual value is exactly the kind of assumption that sends
 *  a wrong-sized order. Searches both F&O files, so it works for a NIFTY, Bank
 *  Nifty or SENSEX contract of ANY expiry — not just the default chain's. */
export async function getContractInfo(tradingsymbol: string): Promise<any | null> {
  try {
    const kc = getKiteClient();
    // @ts-ignore
    if (!kc || !kc.access_token) return null;
    const now = Date.now();
    if (!nfoInstrumentsCache || listOld(lastInstrumentsFetch)) {
      nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
      lastInstrumentsFetch = now;
    }
    let hit = (nfoInstrumentsCache || []).find((i: any) => i.tradingsymbol === tradingsymbol);
    if (!hit) {
      if (!bfoInstrumentsCache || listOld(lastBfoInstrumentsFetch)) {
        bfoInstrumentsCache = await sharedInstruments(kc, 'BFO');
        lastBfoInstrumentsFetch = now;
      }
      hit = (bfoInstrumentsCache || []).find((i: any) => i.tradingsymbol === tradingsymbol);
    }
    if (!hit) return null;
    const toDateStr = (d: any): string => d instanceof Date ? d.toISOString().split('T')[0] : String(d).split('T')[0];
    return {
      tradingsymbol: hit.tradingsymbol,
      instrument_token: String(hit.instrument_token),
      exchange: hit.exchange,
      segment: hit.segment,
      lot_size: Number(hit.lot_size) || null,
      strike: Number(hit.strike) || null,
      expiry: hit.expiry ? toDateStr(hit.expiry) : null,
      instrument_type: hit.instrument_type,
      source_of_lot_size: 'Kite Live Instrument Master',
    };
  } catch (e) { return null; }
}

// Best-effort index instrument token from the full dump (e.g. BSE:SENSEX).
// Returns null when the dump isn't loaded yet — callers must treat it as optional.
function resolveIndexToken(spotSymbol: string): number | null {
  try {
    const key = (spotSymbol.includes(':') ? spotSymbol.split(':')[1] : spotSymbol).trim();
    const wantBse = spotSymbol.startsWith('BSE:') || key === 'SENSEX' || key === 'BANKEX';
    const pool = allInstrumentsCache || [];
    const hit = pool.find((i: any) =>
      String(i.tradingsymbol).toUpperCase() === key.toUpperCase() &&
      String(i.segment || '').toUpperCase().includes('INDICES') &&
      (wantBse ? i.exchange === 'BSE' : i.exchange === 'NSE'));
    return hit ? Number(hit.instrument_token) : null;
  } catch (e) { return null; }
}

// ALL-STRIKE OI TOTALS (16 Nov 2026). The chain below only carries strikes near
// spot (NIFTY: within 1,500 points — about 60 strikes), and the Home screen's
// "Total CE / PE OI" was the sum of just those. Martin compared it with another
// app at 11:14 AM: his app said 2,459 lakh calls and 2,000 lakh puts, the other
// 2,724 and 2,405. Same expiry, same units — the other app adds up EVERY strike.
// The 265 lakh calls and 405 lakh puts between them sit in far strikes (puts
// below 23,750, calls above 26,700). It was checked that the gap is not other
// expiries: the next two hold 671 and 573 lakh in the same strike range.
//
// So the OI of every contract of the expiry is read once a minute, in the
// background, and kept per contract. The total is then: the quote just fetched
// for a strike inside the chain's window, the kept figure for one outside it —
// per contract, so a strike crossing the edge of the window as spot moves is
// never counted twice or dropped. The chain itself, its strikes, max pain, the
// zones and the PCR the decision uses are untouched: this is one extra field.
//
// In the background and never awaited by the chain: the chain is rebuilt every
// 10 s and must not wait on, or fail with, a second quote request. The request
// is held back 1.2 s so it does not land in the same second as the chain's own
// (Kite allows about one quote request a second).
type AllStrikeOi = { at: number; oi: Map<string, number> };
const allStrikeOi = new Map<string, AllStrikeOi>();
const allStrikeTriedAt = new Map<string, number>();
const ALL_STRIKE_REFRESH_MS = 60 * 1000;
const ALL_STRIKE_MAX_AGE_MS = 5 * 60 * 1000;
async function refreshAllStrikeOi(kc: any, key: string, symbols: string[]) {
  try {
    const oi = new Map<string, number>();
    for (let i = 0; i < symbols.length; i += 500) {
      await new Promise((r) => setTimeout(r, 1200));
      const chunk = symbols.slice(i, i + 500);
      const q: any = await kc.getQuote(chunk);
      for (const s of chunk) { const v = Number(q?.[s]?.oi); if (Number.isFinite(v)) oi.set(s, v); }
    }
    if (oi.size) allStrikeOi.set(key, { at: Date.now(), oi });
  } catch (e: any) {
    // Not fatal and not urgent: the last figures are used for up to five minutes,
    // after which the Home screen goes back to the near-strike totals and says so.
    console.error('[chain] all-strike OI read failed:', e?.message || e);
  }
}

// ONE READ OF THE BROKER FOR EVERYONE WHO ASKS AT THE SAME MOMENT (18 Nov 2026).
// Martin: "High frequency api warnings still appear". The one still appearing
// named /api/option-chain: the chart reads the chain every 10 s, the option
// chain sheet every 5 while it is open, the cards under the chart every 15 —
// three readers of one thing, and a change of expiry on top made six calls in
// fifteen seconds. Each call that was not for the nearest NIFTY expiry came
// here, and here it was two quote requests to Zerodha every time (the index,
// then the options), 1.1 to 2.9 seconds each on the live app, one of them
// timing out at 15. Zerodha allows about one quote request a second.
// A chain read is now kept for CHAIN_SHARE_MS and shared: whoever asks for the
// same index and expiry inside that time is given the same answer, and whoever
// asks while a read is on its way waits for that read instead of starting
// another. So any number of readers cost at most one read of the broker every
// three seconds per index and expiry — that is what lets /api/option-chain off
// the app's frequency warning (SERVER_CACHED_ENDPOINTS in
// src/lib/apiInterceptor.ts names this). The server's own ten-second loop is
// ten seconds apart and is never answered from here.
// Not kept: a simulated chain (no session, or the broker failed) — nothing was
// read from the broker for it, and a failure must not stand for three seconds.
// The hint of the spot price is not part of the key: with a session it is not
// used (the index is quoted), it only shapes the simulated chain.
const CHAIN_SHARE_MS = 3000;
const chainShared = new Map<string, { at: number; value: any }>();
const chainInFlight = new Map<string, Promise<any>>();
export async function getLiveOptionChain(spotSymbol = 'NSE:NIFTY 50', forcedSpot?: number, expiry?: string): Promise<any> {
  const kc0: any = getKiteClient();
  if (!kc0 || !kc0.access_token) return buildLiveOptionChain(spotSymbol, forcedSpot, expiry);
  const key = `${spotSymbol}|${expiry || ''}`;
  const kept = chainShared.get(key);
  if (kept && Date.now() - kept.at < CHAIN_SHARE_MS) return kept.value;
  const running = chainInFlight.get(key);
  if (running) return running;
  const read: Promise<any> = buildLiveOptionChain(spotSymbol, forcedSpot, expiry).then((value: any) => {
    if (value && !value.isMock) {
      chainShared.set(key, { at: Date.now(), value });
      // Old expiries and indices no longer asked for are let go.
      for (const [k, v] of chainShared) if (Date.now() - v.at > 60000) chainShared.delete(k);
    }
    return value;
  }).finally(() => { chainInFlight.delete(key); });
  chainInFlight.set(key, read);
  return read;
}

async function buildLiveOptionChain(spotSymbol = 'NSE:NIFTY 50', forcedSpot?: number, expiry?: string) {
  const kc = getKiteClient();
  
  // Try to determine a default spot if we need one
  let defaultSpot = 22000;
  if (spotSymbol.includes("BANK") || spotSymbol.includes("BANKNIFTY")) {
    defaultSpot = 47500;
  } else if (spotSymbol.includes("RELIANCE")) {
    defaultSpot = 2450;
  } else if (spotSymbol.includes("TCS")) {
    defaultSpot = 3850;
  } else if (spotSymbol.includes("INFY")) {
    defaultSpot = 1450;
  } else if (spotSymbol.includes("SENSEX")) {
    defaultSpot = 83000;
  } else if (spotSymbol.includes("NIFTY 50") || spotSymbol.includes("NIFTY")) {
    defaultSpot = 22000;
  } else {
    defaultSpot = forcedSpot || 1000;
  }
  
  const targetSpot = forcedSpot || defaultSpot;

  // Determine the strike spacing/interval
  let strikeInterval = 50;
  if (spotSymbol.includes("BANK") || spotSymbol.includes("BANKNIFTY")) {
    strikeInterval = 100;
  } else if (targetSpot > 10000) {
    strikeInterval = 100;
  } else if (targetSpot > 5000) {
    strikeInterval = 50;
  } else if (targetSpot > 2000) {
    strikeInterval = 20;
  } else if (targetSpot > 1000) {
    strikeInterval = 10;
  } else if (targetSpot > 500) {
    strikeInterval = 5;
  } else if (targetSpot > 100) {
    strikeInterval = 2.5;
  } else {
    strikeInterval = 1;
  }

  // if no client or no access token, we can't fetch real data
  // Using simulated data fallback
  // @ts-ignore
  if (!kc || !kc.access_token) {
    return generateSimulatedChain(targetSpot, 2, strikeInterval, expiry);
  }

  try {
    // 1. Fetch spot price
    const quotes = await kc.getQuote([spotSymbol]);
    const spotPrice = quotes[spotSymbol]?.last_price || targetSpot;
    if (!spotPrice) throw new Error("Could not fetch spot price");

    // 2. Fetch instruments if needed (cache for 1 day)
    const now = Date.now();
    // BSE underlyings (SENSEX/BANKEX) → BFO contract file; NSE underlyings → NFO.
    const isBse = spotSymbol.startsWith('BSE:') || spotSymbol.includes('SENSEX') || spotSymbol.includes('BANKEX');
    const optExchange = isBse ? 'BFO' : 'NFO';
    if (isBse) {
      if (!bfoInstrumentsCache || listOld(lastBfoInstrumentsFetch)) {
        bfoInstrumentsCache = await sharedInstruments(kc, 'BFO');
        lastBfoInstrumentsFetch = now;
      }
    } else if (!nfoInstrumentsCache || listOld(lastInstrumentsFetch)) {
        nfoInstrumentsCache = await sharedInstruments(kc, 'NFO');
        lastInstrumentsFetch = now;
    }
    const instrumentPool = (isBse ? bfoInstrumentsCache : nfoInstrumentsCache) || [];

    // Filter for correct symbol options
    const cleanSymbol = spotSymbol.replace("NSE:", "").replace("NFO:", "").replace("BSE:", "").replace("BFO:", "").trim();
    let nameFilter = cleanSymbol;
    if (cleanSymbol === "NIFTY 50" || cleanSymbol === "NIFTY") {
      nameFilter = "NIFTY";
    } else if (cleanSymbol === "NIFTY BANK" || cleanSymbol === "BANKNIFTY") {
      nameFilter = "BANKNIFTY";
    } else if (cleanSymbol === "FINNIFTY" || cleanSymbol === "NIFTY FIN SERVICE") {
      nameFilter = "FINNIFTY";
    }

    const niftyInstruments = instrumentPool.filter((i: any) => 
        i.name === nameFilter && i.instrument_type !== 'FUT'
    );
    
    const toDateStr = (d: any): string => d instanceof Date ? d.toISOString().split('T')[0] : String(d).split('T')[0];

    // Sort expiries
    // Expired contracts are left out even if the list still holds them (see listOld):
    // an expired nearest expiry is what left the chain empty on 9 Dec 2026.
    const chainTodayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().split('T')[0];
    const expiries = (Array.from(new Set(niftyInstruments.map((i: any) => toDateStr(i.expiry)))).sort() as string[])
      .filter((d) => d >= chainTodayIst);
    if (expiries.length === 0) throw new Error(`No expiries found for ${nameFilter}`);
    
    let targetExpiry = expiries[0];
    if (expiry && expiries.includes(expiry)) {
      targetExpiry = expiry;
    }
    
    // Filter for selected expiry and strikes near spot
    const relevantOptions = niftyInstruments.filter((i: any) => 
        toDateStr(i.expiry) === targetExpiry && 
        Math.abs(i.strike - spotPrice) < (nameFilter === 'NIFTY' ? 1500 : nameFilter === 'BANKNIFTY' ? 3000 : spotPrice * 0.1)
    );

    const tradingsymbols = relevantOptions.map((i: any) => `${optExchange}:${i.tradingsymbol}`);
    
    if (tradingsymbols.length === 0) throw new Error("No option symbols found");

    // Fetch quotes in chunks of 500
    let optionQuotes: any = {};
    for (let i = 0; i < tradingsymbols.length; i += 500) {
        const chunk = tradingsymbols.slice(i, i + 500);
        const chunkQuotes = await kc.getQuote(chunk);
        optionQuotes = { ...optionQuotes, ...chunkQuotes };
    }

    const today = new Date().toISOString().split('T')[0];
    const prevOiMap: Record<number, number> = {};
    try {
        const tokens = Object.values(optionQuotes).map((q: any) => q.instrument_token);
        if (tokens.length > 0) {
            // Get previous day OI
            const prevRows = db.prepare(`
                SELECT instrument_token, oi FROM daily_oi 
                WHERE instrument_token IN (${tokens.join(',')}) AND date < ?
                ORDER BY date DESC
            `).all(today) as any[];
            
            const seen = new Set();
            for (let r of prevRows) {
               if (!seen.has(r.instrument_token)) {
                  prevOiMap[r.instrument_token] = r.oi;
                  seen.add(r.instrument_token);
               }
            }

            // Save currently fetched OI
            const insertStmt = db.prepare('INSERT INTO daily_oi (instrument_token, date, oi) VALUES (?, ?, ?) ON CONFLICT(instrument_token, date) DO UPDATE SET oi=excluded.oi');
            const insertMany = db.transaction((items: any[]) => {
                for (const item of items) {
                    if (item.instrument_token && item.oi) {
                        insertStmt.run(item.instrument_token, today, item.oi);
                    }
                }
            });
            insertMany(Object.values(optionQuotes));
        }
    } catch(e) { console.error("OI tracking error", e); }

    // Totals over EVERY strike of this expiry — see ALL-STRIKE OI TOTALS above.
    // null until the first background read lands (a few seconds after start) or
    // if it has gone stale; callers fall back to the near-strike totals.
    let oiAll: { ce: number; pe: number; strikes: number; asOf: number } | null = null;
    try {
      const expiryOptions = niftyInstruments.filter((i: any) =>
        toDateStr(i.expiry) === targetExpiry && (i.instrument_type === 'CE' || i.instrument_type === 'PE'));
      const allKey = `${optExchange}|${nameFilter}|${targetExpiry}`;
      const kept = allStrikeOi.get(allKey);
      const nowMs = Date.now();
      if ((!kept || nowMs - kept.at > ALL_STRIKE_REFRESH_MS) && nowMs - (allStrikeTriedAt.get(allKey) || 0) > ALL_STRIKE_REFRESH_MS) {
        allStrikeTriedAt.set(allKey, nowMs);
        void refreshAllStrikeOi(kc, allKey, expiryOptions.map((i: any) => `${optExchange}:${i.tradingsymbol}`));
      }
      if (kept && nowMs - kept.at < ALL_STRIKE_MAX_AGE_MS) {
        let ce = 0, pe = 0;
        for (const i of expiryOptions) {
          const sym = `${optExchange}:${i.tradingsymbol}`;
          const fresh = optionQuotes[sym];
          const oi = fresh ? (Number(fresh.oi) || 0) : (kept.oi.get(sym) ?? 0);
          if (i.instrument_type === 'CE') ce += oi; else pe += oi;
        }
        oiAll = { ce: ce / 100000, pe: pe / 100000, strikes: new Set(expiryOptions.map((i: any) => Number(i.strike))).size, asOf: kept.at };
      }
    } catch (e) { console.error('[chain] all-strike OI totals unavailable', e); }

    // Process and format data
    const strikes = Array.from(new Set(relevantOptions.map((i: any) => Math.round(Number(i.strike))))).sort((a: any, b: any) => a - b);
    
    const ceData: any = {};
    const peData: any = {};

    strikes.forEach((strike: any) => {
        const ceInst = relevantOptions.find((i: any) => Math.round(Number(i.strike)) === strike && i.instrument_type === 'CE');
        const peInst = relevantOptions.find((i: any) => Math.round(Number(i.strike)) === strike && i.instrument_type === 'PE');

        if (ceInst && optionQuotes[`${optExchange}:${ceInst.tradingsymbol}`]) {
            const q = optionQuotes[`${optExchange}:${ceInst.tradingsymbol}`];
            // Only compute OI change against a REAL previous-day baseline. The old
            // fallback (oi_day_low/current oi) fabricated a positive chgOi for every
            // strike, mislabeling the whole chain as SHORT BUILDUP after login.
            const hasOiBaseline = prevOiMap[q.instrument_token] !== undefined;
            const prevOi = hasOiBaseline ? prevOiMap[q.instrument_token] : null;
            ceData[strike] = {
                strikePrice: strike,
                type: 'CE',
                ltp: q.last_price,
                chgLtp: ((q.net_change !== undefined && q.net_change !== 0) ? q.net_change : ((q.ohlc && q.ohlc.close > 0) ? (q.last_price - q.ohlc.close) : 0)),
                oi: q.oi / 100000, // in lakhs
                chgOi: hasOiBaseline ? (q.oi - (prevOi as number)) / 100000 : null, 
                volume: q.volume,
                iv: 15.0, // require black_scholes for real IV
                tradingsymbol: ceInst.tradingsymbol,
                instrument_token: ceInst.instrument_token,
                lot_size: ceInst.lot_size != null ? Number(ceInst.lot_size) : undefined,
                exchange: ceInst.exchange,
                segment: ceInst.segment,
                expiry: ceInst.expiry,
                strike: ceInst.strike,
                option_type: ceInst.instrument_type,
                source_of_lot_size: 'Kite Live Instrument Master'
            };
        }
        if (peInst && optionQuotes[`${optExchange}:${peInst.tradingsymbol}`]) {
            const q = optionQuotes[`${optExchange}:${peInst.tradingsymbol}`];
            const hasOiBaseline = prevOiMap[q.instrument_token] !== undefined;
            const prevOi = hasOiBaseline ? prevOiMap[q.instrument_token] : null;
            peData[strike] = {
                strikePrice: strike,
                type: 'PE',
                ltp: q.last_price,
                chgLtp: ((q.net_change !== undefined && q.net_change !== 0) ? q.net_change : ((q.ohlc && q.ohlc.close > 0) ? (q.last_price - q.ohlc.close) : 0)),
                oi: q.oi / 100000,
                chgOi: hasOiBaseline ? (q.oi - (prevOi as number)) / 100000 : null,
                volume: q.volume,
                iv: 15.0,
                tradingsymbol: peInst.tradingsymbol,
                instrument_token: peInst.instrument_token,
                lot_size: peInst.lot_size != null ? Number(peInst.lot_size) : undefined,
                exchange: peInst.exchange,
                segment: peInst.segment,
                expiry: peInst.expiry,
                strike: peInst.strike,
                option_type: peInst.instrument_type,
                source_of_lot_size: 'Kite Live Instrument Master'
            };
        }
    });

    return { 
        spot: spotPrice, 
        strikes, 
        ceData, 
        peData, 
        underlyingExchange: optExchange,
        spotToken: isBse ? await getBseIndexToken(cleanSymbol) : resolveIndexToken(spotSymbol),
        expiryDate: targetExpiry,
        expiryDays: Math.max(1, Math.ceil((new Date(targetExpiry).getTime() - Date.now()) / (1000 * 60 * 60 * 24))),
        expiries,
        oiAll
    };
  } catch (e) {
    console.error("Error fetching live option chain:", e);
    // Fallback to simulated
    return generateSimulatedChain(targetSpot, 2, strikeInterval, expiry);
  }
}

export async function getKiteReportData() {
  const kc = getKiteClient();
  // @ts-ignore
  if (!kc || !kc.access_token) {
    return {
      live: false,
      trades: [
        { id: "TX-901", symbol: "NIFTY2650722200CE", date: "2026-05-30", type: "SELL", qty: 150, avgPrice: 125, closePrice: 45, pnl: "₹12,000", isProfit: true },
        { id: "TX-902", symbol: "NIFTY2650722100PE", date: "2026-05-29", type: "SELL", qty: 150, avgPrice: 88, closePrice: 102, pnl: "₹-2,100", isProfit: false },
        { id: "TX-903", symbol: "NIFTY2653122300CE", date: "2026-05-28", type: "BUY", qty: 75, avgPrice: 210, closePrice: 285, pnl: "₹5,625", isProfit: true },
        { id: "TX-904", symbol: "NIFTY2653121800PE", date: "2026-05-25", type: "SELL", qty: 150, avgPrice: 62, closePrice: 15, pnl: "₹7,050", isProfit: true },
      ],
      summary: {
        realizedPnl: 22575,
        charges: 1850.50,
        fundAllocation: 450000,
        marginMultiplier: 4.2
      }
    };
  }

  try {
    // Fetch live trades
    const rawTrades = await kc.getTrades();
    const positionsData = await kc.getPositions();
    
    // Default margin checks
    let fundAllocation = 450000;
    try {
      const margins = await kc.getMargins();
      const rawNet = margins?.equity?.net ?? margins?.equity?.available?.cash;
      if (rawNet !== undefined && rawNet !== null) {
        fundAllocation = typeof rawNet === 'number' ? rawNet : parseFloat(String(rawNet));
      }
    } catch (e) {
      console.warn("Could not fetch margins for audit:", e);
    }

    // Map raw trades format from Kite Connect
    const formattedTrades = (rawTrades || []).map((t: any) => {
      const isSell = t.transaction_type === 'SELL';
      return {
        id: t.trade_id || `TX-${Math.floor(100 + Math.random() * 900)}`,
        symbol: t.tradingsymbol,
        date: t.trade_time ? t.trade_time.split(' ')[0] : new Date().toISOString().split('T')[0],
        type: t.transaction_type,
        qty: t.quantity,
        avgPrice: t.price,
        closePrice: t.price, // Same fill price for raw entries
        pnl: "₹0", // Handled downstream or showing single execution value
        isProfit: true
      };
    });

    let realizedPnl = 0;
    if (positionsData && positionsData.net) {
      positionsData.net.forEach((p: any) => {
        realizedPnl += parseFloat(p.realised || "0");
      });
    }

    // Estimate professional transactional brokerages (₹20 per executed order + STT)
    const charges = (rawTrades || []).length * 28.50;

    return {
      live: true,
      trades: formattedTrades.length > 0 ? formattedTrades : [
        { id: "TX-LIVE-EMPTY", symbol: "NO TRADES EXECUTED TODAY", date: new Date().toISOString().split('T')[0], type: "BUY", qty: 0, avgPrice: 0, closePrice: 0, pnl: "₹0", isProfit: true }
      ],
      summary: {
        realizedPnl: realizedPnl || 0,
        charges: charges || 0,
        fundAllocation,
        marginMultiplier: (rawTrades || []).length > 0 ? 3.5 : 1.0
      }
    };
  } catch (error: any) {
    console.error("Error making reports data from authenticated Kite Client:", error);
    // Fallback on error (e.g. invalid session token)
    return {
      live: false,
      error: error.message || "Session error",
      trades: [],
      summary: { realizedPnl: 0, charges: 0, fundAllocation: 450000, marginMultiplier: 1.0 }
    };
  }
}
