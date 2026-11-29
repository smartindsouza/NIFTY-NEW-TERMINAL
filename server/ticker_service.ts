import { KiteTicker } from 'kiteconnect';
import { DhanTicker } from './dhan_ticker';
// Broker move (11 Nov 2026): startTicker('dhan', …) drives Dhan's feed through the
// same KiteTicker-shaped interface; everything below is unchanged.
let tickerKind: 'kite' | 'dhan' | null = null;
export const currentTickerKind = () => tickerKind;

export interface LiveTick {
  token: number; ltp: number; oi?: number; volume?: number; change?: number;
  ohlc?: { open: number; high: number; low: number; close: number }; ts: number;
  exTs?: number | null;   // Zerodha's exchange_timestamp (ms, whole seconds) — for the price-age measurement
}
type Broadcaster = (tick: LiveTick) => void;

let ticker: any = null;
let subscribedTokens = new Set<number>();
const latest = new Map<number, LiveTick>();
let broadcaster: Broadcaster | null = null;
// RAW TAP (14 Nov 2026). LiveTick above keeps price, volume and OI only. The
// futures recorder (server/fut_recorder.ts) needs what a footprint is made of —
// the last trade's quantity and the best bid and ask at that moment — which
// arrive on Zerodha's full-mode tick and were being dropped here. Rather than
// widen LiveTick (kept for every instrument in `latest`, read by the exit engine)
// one optional listener sees the untouched tick first. It must never throw into
// this loop: the next line after it is the one that drives stops and exits.
let rawTap: ((t: any) => void) | null = null;
export function setRawTickTap(fn: ((t: any) => void) | null) { rawTap = fn; }

export function getLatestTick(token: number): LiveTick | undefined { return latest.get(token); }
export function isTickerConnected(): boolean {
  return !!ticker && typeof ticker.connected === 'function' && ticker.connected();
}

// ONE ZERODHA FEED OBJECT FOR THE LIFE OF THE SERVER (30 Nov 2026).
//
// Martin, 1:00 AM, with Railway's "Application failed to respond" page on his
// phone: "I get this error after logging in. But when I close and open the app,
// it will be successfully logged in. Why does this error occur".
//
// The log: /api/auth/callback answered (login saved), the feed was restarted
// with the new login, and 1.5 s later the whole server was gone and started
// again — no error printed. His page after login landed in that gap.
//
// WHY. kiteconnect's KiteTicker looks like a class but keeps its state in the
// MODULE: the socket, the event handlers, auto_reconnect, should_reconnect.
// Two "instances" are one feed. And its attemptReconnection() calls
// process.exit(1) when should_reconnect is false — which disconnect() sets,
// and nothing ever sets back. The 11 Nov guard here turned auto-reconnect off
// before disconnecting the old object; that holds when the next feed is
// Dhan's. But for Zerodha -> Zerodha (a second login while a feed is running:
// after a release, or twice in a day) the NEW object turned auto-reconnect
// back on before the old socket's close arrived, the close ran
// attemptReconnection(), and the server exited. It also registered every
// handler a second time on the shared list.
//
// NOW. One KiteTicker is made, once, and kept. A new login is given to it
// (access_token) and its socket is dropped and opened again. Its handlers are
// registered once. And the library can no longer stop the server: around its
// attemptReconnection() the exit is caught, and where it wanted to give up
// (too many tries, or after any disconnect) we reconnect ourselves — with a
// watchdog every 10 s that reconnects whenever the feed should be up and is
// not, since the library's own recovery has holes once a socket has been
// replaced (a close it takes for a "ghost" is ignored).
let kiteTicker: any = null;
let kiteRoot = '';                       // the tests point the feed at a stand-in server
export function __setKiteTickerRootForTest(root: string) { kiteRoot = root; }
let kiteWanted = false;                 // Zerodha's feed is the one that should be up
let ownTimer: any = null, kiteWatch: any = null;
const EXIT_CAUGHT = Symbol('kite ticker exit');
function kiteReconnectSoon(ms: number) {
  if (ownTimer) return;
  ownTimer = setTimeout(() => {
    ownTimer = null;
    if (!kiteWanted || !kiteTicker || ticker !== kiteTicker) return;
    try { if (!kiteTicker.connected()) kiteTicker.connect(); } catch (e: any) { console.error('[Ticker] reconnect failed:', e?.message || e); }
  }, ms);
  if (ownTimer.unref) ownTimer.unref();
}
function makeKiteTicker(apiKey: string, accessToken: string): any {
  const t: any = new KiteTicker({ api_key: apiKey, access_token: accessToken, ...(kiteRoot ? { root: kiteRoot } : {}) } as any);
  const lib = t.attemptReconnection.bind(t);
  t.attemptReconnection = () => {
    const realExit = process.exit; let wantedExit = false;
    (process as any).exit = () => { wantedExit = true; throw EXIT_CAUGHT; };
    try { lib(); } catch (e) { if (e !== EXIT_CAUGHT) throw e; } finally { (process as any).exit = realExit; }
    if (wantedExit) kiteReconnectSoon(1000);       // the library gave up; we do not
  };
  t.on('connect', () => {
    const tokens = Array.from(subscribedTokens);
    if (tokens.length) { t.subscribe(tokens); t.setMode(t.modeFull, tokens); }
  });
  t.on('ticks', (ticks: any[]) => { if (ticker === t) onTicks(ticks); });
  t.on('error', (e: any) => console.error('[Ticker] error:', e?.message || e));
  t.on('close', () => { console.log('[Ticker] closed'); if (kiteWanted && ticker === t) kiteReconnectSoon(300); });
  if (!kiteWatch) {
    kiteWatch = setInterval(() => { try { if (kiteWanted && kiteTicker && ticker === kiteTicker && !kiteTicker.connected()) kiteTicker.connect(); } catch (e) { /* next round */ } }, 10000);
    if (kiteWatch.unref) kiteWatch.unref();
  }
  return t;
}
function onTicks(ticks: any[]) {
  for (const t of ticks) {
    if (rawTap) { try { rawTap(t); } catch {} }
    const tick: LiveTick = { token: t.instrument_token, ltp: t.last_price, oi: t.oi,
      volume: t.volume_traded, change: t.change, ohlc: t.ohlc, ts: Date.now(),
      exTs: (() => { const v = t.exchange_timestamp || t.last_trade_time; const ms = v instanceof Date ? v.getTime() : v ? new Date(v).getTime() : NaN; return Number.isFinite(ms) ? ms : null; })() }
    latest.set(tick.token, tick);
    if (broadcaster) broadcaster(tick);
  }
}

export function startTicker(apiKey: string, accessToken: string, onTick: Broadcaster) {
  broadcaster = onTick;
  if (apiKey === 'dhan') {
    // Zerodha's feed is put down for Dhan's: auto-reconnect OFF first, so the
    // close that follows is ignored by the library (11 Nov 2026).
    kiteWanted = false;
    if (ticker && ticker === kiteTicker) { try { ticker.autoReconnect?.(false); } catch {} try { ticker.disconnect(); } catch {} }
    else if (ticker) { try { ticker.autoReconnect?.(false); } catch {} try { ticker.disconnect(); } catch {} }
    latest.clear();
    ticker = new DhanTicker(); tickerKind = 'dhan';
    ticker.autoReconnect(true, 50, 5);
    ticker.on('connect', () => {
      const tokens = Array.from(subscribedTokens);
      if (tokens.length) { ticker.subscribe(tokens); ticker.setMode(ticker.modeFull, tokens); }
    });
    const mine = ticker;
    ticker.on('ticks', (ticks: any[]) => { if (ticker === mine) onTicks(ticks); });
    ticker.on('error', (e: any) => console.error('[Ticker] error:', e?.message || e));
    ticker.on('close', () => console.log('[Ticker] closed'));
    ticker.connect();
    return;
  }
  // Zerodha
  if (ticker && ticker !== kiteTicker) { try { ticker.autoReconnect?.(false); } catch {} try { ticker.disconnect(); } catch {} }   // Dhan's, put down
  latest.clear();
  tickerKind = 'kite'; kiteWanted = true;
  if (!kiteTicker) {
    kiteTicker = makeKiteTicker(apiKey, accessToken); ticker = kiteTicker;
    kiteTicker.autoReconnect(true, 50, 5);
    kiteTicker.connect();
    return;
  }
  // The feed object already exists: give it the login and open its socket again.
  ticker = kiteTicker;
  kiteTicker.api_key = apiKey; kiteTicker.access_token = accessToken;
  kiteTicker.autoReconnect(true, 50, 5);
  let up = false; try { up = !!kiteTicker.connected(); } catch {}
  // disconnect() closes an open (or opening) socket; its 'close' then reconnects (above) with the new login.
  try { kiteTicker.disconnect(); } catch {}
  // Nothing was open: its 'close', if one comes (a socket still opening), reconnects; this is for when none does.
  if (!up) kiteReconnectSoon(1500);
}

export function setSubscriptions(tokens: number[]) {
  const next = new Set<number>(tokens.filter((t) => typeof t === 'number' && !Number.isNaN(t)));
  if (ticker && ticker.connected && ticker.connected()) {
    const toAdd = [...next].filter((t) => !subscribedTokens.has(t));
    const toRemove = [...subscribedTokens].filter((t) => !next.has(t));
    if (toAdd.length) { ticker.subscribe(toAdd); ticker.setMode(ticker.modeFull, toAdd); }
    if (toRemove.length) ticker.unsubscribe(toRemove);
  }
  subscribedTokens = next;
}
