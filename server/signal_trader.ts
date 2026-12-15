// TELEGRAM SIGNAL AUTO-TRADER (23 Oct 2026, Martin's request).
//
// Reads ONE Telegram channel as Martin's own account, turns each NIFTY/SENSEX
// BUY call into a 1-lot entry inside the posted range, and manages the stop with
// the ladder in signal_ladder.ts. This is the first thing in the app that places
// an ENTRY order without a tap, so every gate below fails closed: anything not
// understood, late, outside the range or outside the session is SKIPPED and
// reported, never guessed at.
//
// THE FLOW
//   call message  → contract resolved (nearest expiry, exact strike), token streamed
//   levels message (a reply to the call, or within 3 min of it)
//                 → validated → WATCHING: buy when LTP ≤ entryHigh + allowance
//                   and LTP > SL, within `waitMin` minutes, else skip
//   order         → LIMIT BUY at entryHigh + allowance (fills at the ask, never
//                   above the cap); cancelled if not filled in 20 s
//   filled        → premium_exit_rules armed with the message's SL (TP leg OFF:
//                   there is no target exit) — the existing tick engine exits
//   ladder        → TP1: SL→entry · TP2: SL→TP1 · TP3: SL→TP2 + ask Exit/Keep
//   15:15 IST     → square-off of anything still open (calls are intraday only)
//
// Martin said there is NO daily rupee limit — the message's SL is the risk — but
// "max 2 to 3 trades a day", so maxTrades (default 3) caps entries per day.
//
// If he moves the SL on the chart himself, the app hands the trade to him: the
// ladder stops and his chart rule is in charge (signalNoteManualRearm).
//
// WITH AUTO-TRADE OFF HE IS ASKED (15 Dec 2026): see ASKED, NOT TAKEN, below.

import crypto from 'node:crypto';
import express from 'express';
import { TelegramClient, Api, sessions, password as tgPassword } from 'telegram';
import { parseSignalMessage, validateSetup, type ParsedCall, type ParsedLevels } from './signal_parser';
import { createLadder, onLadderPrice, keepTrailing, setTrailing, heldForHim, type LadderState, type LadderAction } from './signal_ladder';

export interface SignalDeps {
  db: any;
  getKiteClient: () => any;
  getLatestTick: (token: number) => { ltp: number; ts: number } | undefined;
  findOption: (u: 'NIFTY' | 'SENSEX', strike: number, type: 'CE' | 'PE', todayIst: string) =>
    Promise<{ tradingsymbol: string; instrument_token: number; exchange: string; lot_size: number; expiry: string } | null>;
  refreshSubscriptions: () => void;
  armRule: (r: { tradingsymbol: string; exchange: string; qty: number; entry: number; sl: number; tp: number; token: number | null; tpOn?: boolean }) => void;
  setRuleSl: (tradingsymbol: string, sl: number) => void;
  setRuleTpOn?: (tradingsymbol: string, on: boolean) => void;
  ruleStatus: (tradingsymbol: string) => string | null;
  exitPosition: (tradingsymbol: string, reason: string) => Promise<{ ok: boolean; error?: string; alreadyClosed?: boolean }>;
  // TP1 half-booking (2 Nov 2026): sell part of the position, capped at what is open.
  exitPartial?: (tradingsymbol: string, qty: number, reason: string) => Promise<{ ok: boolean; error?: string }>;
  // Trade guard (11 Nov 2026, server/trade_guard.ts): Martin's own daily rules.
  // Applies to MY ORDER entries only — Telegram channel trades keep their own limits.
  guardEntryBlock?: (opts?: { ignoreTime?: boolean }) => Promise<string | null>;
  journalOpen: (o: any) => void;
  // the 09:10 readiness message
  kiteLoggedInToday: () => boolean;
  // Which broker the app is on ('kite' | 'dhan') — the Dhan hold below.
  broker?: () => string;
  // The app's live line to every open copy of it (15 Dec 2026): a call he is
  // being asked about is announced on it, so the pop-up is up at once.
  broadcast?: (data: any) => void;
  isTradingDay: (dateIst: string) => boolean;
}

type Mode = 'OFF' | 'PRACTICE' | 'LIVE';
interface Settings {
  mode: Mode; lots: number | 'MAX'; maxLotsCap: number; maxTrades: number; allowAbove: number; waitMin: number;
  lastEntry: string; squareOff: string; channelId: string | null; channelTitle: string | null;
  // The broker the app was on when LIVE was last chosen (see heldOnDhan).
  liveBroker?: string;
  // Trailing SL for NEW channel trades (27 Nov 2026). Each open trade also has
  // its own switch (ladder.trailOff), which is what the ladder actually reads.
  trailSl: boolean;
  // NRML OR MIS (30 Nov 2026). Martin, asking for the switch in ScalperX: "I need
  // this for telegram trades as well. Also keep telegram trades as NRML by
  // default." Until now every Telegram buy was MIS. The exit sells whatever
  // product the position was bought as, so nothing else needs to know.
  product: 'NRML' | 'MIS';
}
const DEFAULTS: Settings = {
  mode: 'OFF', lots: 1, maxLotsCap: 20, maxTrades: 3, allowAbove: 2, waitMin: 10,
  lastEntry: '15:00', squareOff: '15:15', channelId: null, channelTitle: null,
  trailSl: true,      // as before: a saved setting without it keeps trailing
  product: 'NRML',    // his words: "keep telegram trades as NRML by default"; it applies to the saved rules too
};

// ---------- clock (IST) ----------
let clockOffsetMs = 0;                 // test harness only: pretend it is market time
const istParts = (ms = Date.now() + clockOffsetMs) => {
  const d = new Date(ms + 5.5 * 3600000);
  return { date: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes(), day: d.getUTCDay() };
};
const hm = (s: string) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
const fmtIst = (ms: number) => new Date(ms + 5.5 * 3600000).toISOString().slice(11, 16);
const tick05 = (x: number) => Math.floor(x / 0.05 + 1e-6) * 0.05;
const r2 = (x: number) => Math.round(x * 100) / 100;
const rs = (x: number) => `₹${r2(x).toLocaleString('en-IN')}`;

let D: SignalDeps;
let settings: Settings = { ...DEFAULTS };

// ---------- persistence ----------
function initTables() {
  D.db.exec(`CREATE TABLE IF NOT EXISTS signal_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT, msg_id INTEGER, levels_msg_id INTEGER,
    day TEXT, received_at INTEGER, raw TEXT, underlying TEXT, strike REAL, option_type TEXT,
    entry_low REAL, entry_high REAL, sl REAL, tp1 REAL, tp2 REAL, tp3 REAL,
    tradingsymbol TEXT, exchange TEXT, token INTEGER, lot_size INTEGER, expiry TEXT,
    status TEXT, reason TEXT, mode TEXT, watch_until INTEGER, updated_at INTEGER,
    UNIQUE(chat_id, msg_id))`);
  // MY ORDER (26 Oct): Martin's own orders run through the same engine as the
  // channel's calls. source = 'telegram' | 'manual'; for a manual order the
  // trigger direction (price must rise or fall to the entry) and the lots asked
  // for are stored with it.
  for (const col of ["source TEXT DEFAULT 'telegram'", 'trigger_dir TEXT', 'lots_req TEXT'])
    try { D.db.exec(`ALTER TABLE signal_calls ADD COLUMN ${col}`); } catch { /* exists */ }
  // ASKED, NOT TAKEN (15 Dec 2026): until when the question is open, and
  // whether his answer was yes (asked = 1 is a call he took himself).
  for (const col of ['ask_until INTEGER', 'asked INTEGER'])
    try { D.db.exec(`ALTER TABLE signal_calls ADD COLUMN ${col}`); } catch { /* exists */ }
  D.db.exec(`CREATE TABLE IF NOT EXISTS signal_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT, call_id INTEGER, day TEXT, mode TEXT,
    tradingsymbol TEXT, exchange TEXT, token INTEGER, qty INTEGER, entry REAL, entry_at INTEGER,
    order_id TEXT, ladder TEXT, status TEXT, last_ltp REAL, exit_price REAL, exit_at INTEGER,
    exit_reason TEXT, pnl REAL, updated_at INTEGER)`);
  // TP1 HALF-BOOKING (2 Nov 2026): how much was sold at TP1 and at what price.
  // part_status is written BEFORE the order goes out, so a restart or a second
  // tick can never book the half twice.
  for (const col of ['part_qty INTEGER', 'part_px REAL', 'part_status TEXT', 'part_at INTEGER'])
    try { D.db.exec(`ALTER TABLE signal_trades ADD COLUMN ${col}`); } catch { /* exists */ }
  D.db.exec(`CREATE TABLE IF NOT EXISTS signal_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, day TEXT, text TEXT)`);
  // APP NOTICES (16 Dec 2026): every message the app sends Martin on Telegram,
  // kept so the Notifications page can list them as System messages. Martin: "I
  // don't find any breaker blocks or SS reversal notifications as well as system
  // messages. There is only order confirmation." signal_events holds these too,
  // but mixed with the trader's own working notes, which are not for him.
  D.db.exec(`CREATE TABLE IF NOT EXISTS app_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, text TEXT)`);
}
/** App notices since a time, newest first (the Notifications page). */
export function appNotices(since: number, limit = 200): { id: number; at: number; text: string }[] {
  try { return D.db.prepare('SELECT id, at, text FROM app_notices WHERE at > ? ORDER BY at DESC LIMIT ?').all(since, limit); }
  catch { return []; }
}
const getKV = (k: string): any => {
  try { const r = D.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : null; }
  catch { return null; }
};
const setKV = (k: string, v: any) => {
  D.db.prepare('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(k, JSON.stringify(v), Date.now());
};
// ONE LOT IS ALLOWED AGAIN (16 Nov 2026, Martin: "bring back the single lot for
// telegram auto trade. When 1 lot is purchased drop the 50% booking option when
// TP is reached. Let it book 50% only when more than 1 lots are bought.")
//
// From 2 Nov channel trades were at least 2 lots, so that half could be booked
// at TP1: a saved "1" was raised to 2 when the app loaded, the server refused
// anything below 2, and "Max possible" skipped a call the funds could only buy
// one lot of. That floor is gone, here and in the three places that leaned on
// it. A trade of one lot has no half to sell, so at TP1 it only moves its SL to
// the entry (bookHalfAtTp1 has always stood down below two lots); everything
// else in the rules is the same whatever the size.
//
// A setting already saved is NOT changed by this: the 2 that the old floor wrote
// over his 1 stays 2 until he picks 1 on the page. How many lots the next call
// buys is his to set, behind his PIN, and not something a deploy should move.
function loadSettings() {
  settings = { ...DEFAULTS, ...(getKV('signals_settings') || {}) };
  // Only what cannot be traded at all is put right: a missing or zero count.
  if (settings.lots !== 'MAX' && !(Number(settings.lots) >= 1)) settings.lots = 1;
}
function saveSettings() { setKV('signals_settings', settings); }

function logEvent(text: string) {
  console.log('[signals]', text);
  try { D.db.prepare('INSERT INTO signal_events (at, day, text) VALUES (?, ?, ?)').run(Date.now(), istParts().date, text); } catch { }
}

// ---------- notifications: bot (with buttons) → Saved Messages → log only ----------
const BOT = () => process.env.TELEGRAM_BOT_TOKEN || '';
async function botCall(method: string, body: any): Promise<any> {
  if (!BOT()) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT()}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(method === 'getUpdates' ? 40000 : 10000),
    });
    return await r.json();
  } catch (e: any) { return { ok: false, description: e?.message || String(e) }; }
}
// A button either calls back into the app (data) or opens a page (url).
type Btn = { text: string; data?: string; url?: string };
async function notify(text: string, buttons?: Btn[]) {
  logEvent(text.replace(/\n/g, ' · '));
  try {
    D.db.prepare('INSERT INTO app_notices (at, text) VALUES (?, ?)').run(Date.now(), text);
    D.db.prepare('DELETE FROM app_notices WHERE at < ?').run(Date.now() - 30 * 86400000);   // a month is plenty
  } catch { }
  const chat = getKV('signals_bot_chat');
  if (BOT() && chat) {
    const r = await botCall('sendMessage', {
      chat_id: chat, text, disable_web_page_preview: true,
      ...(buttons?.length ? { reply_markup: { inline_keyboard: [buttons.map(b => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))] } } : {}),
    });
    if (r?.ok) return;
  }
  // No bot linked: Martin's own Saved Messages, so an alert is never silently lost.
  try { if (tg && tgLoggedIn) await tg.sendMessage('me', { message: `[NIFTY app] ${text}` }); } catch { }
}

// ---------- Telegram user client (reads the channel as Martin) ----------
let tg: TelegramClient | null = null;
let tgLoggedIn = false;
let tgMe: { id: string; name: string } | null = null;
let tgStatus = 'not started';
let pendingLogin: { phone: string; hash: string } | null = null;
let channelEntity: any = null;
let handlerAdded = false;
let channelResolvedAt = 0;
let lastUpdateAt = 0;            // any update from Telegram: the push stream is alive
let lastChannelPushAt = 0;       // a new message in the chosen channel arrived by push
const seen = new Set<string>();         // `${chat}:${msg}` already handled (push and poll race)
const recentMsgs: { at: number; text: string; parsed: string }[] = [];

const apiCreds = () => {
  const apiId = Number(process.env.TELEGRAM_API_ID || 0), apiHash = process.env.TELEGRAM_API_HASH || '';
  return apiId && apiHash ? { apiId, apiHash } : null;
};

async function tgConnect(): Promise<void> {
  const c = apiCreds();
  if (!c) { tgStatus = 'TELEGRAM_API_ID / TELEGRAM_API_HASH not set in Railway'; return; }
  if (tg) return;
  const saved = getKV('signals_tg_session') || '';
  tg = new TelegramClient(new sessions.StringSession(saved), c.apiId, c.apiHash, { connectionRetries: 10, autoReconnect: true });
  try { (tg as any).setLogLevel?.('error'); } catch { }
  tgStatus = 'connecting';
  try {
    await Promise.race([tg.connect(), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out after 30 s')), 30000))]);
  } catch (e: any) {
    // Left for the 60 s retry in housekeeping, so a Telegram blip at boot does
    // not leave the reader dead until the next deploy.
    tgStatus = `could not connect (${e?.message || e}) — retrying`;
    const dead = tg; tg = null;
    try { await (dead as any).destroy(); } catch { }
    return;
  }
  tgLoggedIn = saved ? await tg.checkAuthorization().catch(() => false) : false;
  tgStatus = tgLoggedIn ? 'connected' : 'connected, not logged in';
  if (tgLoggedIn) await afterLogin();
}

async function afterLogin() {
  if (!tg) return;
  const me: any = await tg.getMe();
  tgMe = { id: String(me.id), name: [me.firstName, me.lastName].filter(Boolean).join(' ') || me.username || 'you' };
  setKV('signals_owner_id', tgMe.id);
  await tg.getDialogs({ limit: 300 });            // fills the entity cache so the channel resolves after a restart
  await resolveChannel();
  if (!handlerAdded) { tg.addEventHandler((u: any) => { void onUpdate(u); }); handlerAdded = true; }
}

async function resolveChannel() {
  channelEntity = null;
  if (!tg || !settings.channelId) return;
  try {
    // From the dialog list, not getEntity(id): GramJS ids are big-integer
    // objects, and the dialog carries the access hash the channel needs.
    const ds: any[] = await tg.getDialogs({ limit: 300 });
    channelEntity = ds.find(d => String(d.entity?.id) === settings.channelId)?.entity || null;
    if (!channelEntity) { logEvent('the chosen channel is not in your Telegram chats any more'); return; }
    // Whatever is already in the channel is history: mark it seen so neither a
    // restart nor the first poll can act on an old call.
    const last: any[] = await tg.getMessages(channelEntity, { limit: 100 });
    for (const m of last) seen.add(`${settings.channelId}:${m.id}`);
    // Show some on the page (history, never traded) — proof that the channel is
    // readable and how the parser reads its real messages: the newest 8, plus the
    // newest 6 calls / TP-SL messages among the last 100 (the channel posts many
    // price updates between calls, which the newest 8 alone would be).
    recentMsgs.length = 0;
    const rows = last.map(m => { const p = parseSignalMessage(String(m.message || '')); return { at: Number(m.date || 0) * 1000, text: String(m.message || '').slice(0, 160), parsed: p ? p.kind : 'ignored' }; });
    const pick = new Set([...rows.slice(0, 8), ...rows.filter(r => r.parsed !== 'ignored').slice(0, 6)]);
    for (const r of rows) if (pick.has(r)) recentMsgs.push(r);
    channelResolvedAt = Date.now();
  } catch (e: any) { logEvent(`could not open the channel: ${e?.message || e}`); }
}

const msgChannelId = (m: any): string | null => {
  const p = m?.peerId;
  if (p && p.channelId != null) return String(p.channelId);
  return null;
};

async function onUpdate(u: any) {
  try {
    lastUpdateAt = Date.now();
    if (!(u instanceof Api.UpdateNewChannelMessage)) return;
    const m: any = u.message;
    if (msgChannelId(m) !== settings.channelId) return;
    lastChannelPushAt = Date.now();
    await handleMessage(m, 'push');
  } catch (e: any) { console.error('[signals] update error', e?.message || e); }
}

/** Safety net under the push updates, which Telegram does not guarantee for
 *  big channels: every 4 s in session, read the newest messages. The `seen`
 *  set makes push and poll race-safe. */
async function pollChannel() {
  if (!tg || !tgLoggedIn || !channelEntity) return;
  const t = istParts();
  if (t.day === 0 || t.day === 6 || t.mins < 9 * 60 + 10 || t.mins > hm(settings.squareOff)) return;
  try {
    const msgs: any[] = await tg.getMessages(channelEntity, { limit: 5 });
    for (const m of msgs.slice().reverse()) await handleMessage(m, 'poll');
  } catch (e: any) { /* FloodWait or a blip: the next poll retries */ }
}

// ---------- calls ----------
async function handleMessage(m: any, via: string) {
  const key = `${settings.channelId}:${m.id}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (seen.size > 2000) { const first = seen.values().next().value; if (first) seen.delete(first); }
  const text = String(m.message || '');
  const ageSec = Math.floor(Date.now() / 1000) - Number(m.date || 0);
  const p = parseSignalMessage(text);
  recentMsgs.unshift({ at: Date.now(), text: text.slice(0, 160), parsed: p ? p.kind : 'ignored' });
  recentMsgs.length = Math.min(recentMsgs.length, 25);
  if (!p) return;
  // A message older than 3 minutes is history (a restart, a backlog): never traded.
  if (ageSec > 180) { logEvent(`ignored a ${p.kind} message ${Math.round(ageSec / 60)} min old (${via})`); return; }

  if (p.kind === 'CALL') {
    const callId = insertCall(m, p.call, text);
    if (!callId) return;
    void prepareContract(callId);
    if (p.levels) await completeCall(callId, p.levels, m.id);
    else logEvent(`call received: BUY ${p.call.underlying} ${p.call.strike} ${p.call.optionType} ${p.call.entryLow}-${p.call.entryHigh} — waiting for TP/SL`);
    return;
  }
  // LEVELS: the call it replies to, else the newest call still waiting (≤3 min).
  const replyTo = Number(m.replyTo?.replyToMsgId || 0);
  let row: any = replyTo ? D.db.prepare("SELECT * FROM signal_calls WHERE chat_id = ? AND msg_id = ?").get(settings.channelId, replyTo) : null;
  if (!row) row = D.db.prepare("SELECT * FROM signal_calls WHERE chat_id = ? AND status = 'WAITING_LEVELS' AND received_at > ? ORDER BY id DESC LIMIT 1")
    .get(settings.channelId, Date.now() - 180000);
  if (!row) { logEvent('TP/SL message with no call to attach it to — ignored'); return; }
  if (row.status !== 'WAITING_LEVELS') return;
  await completeCall(row.id, p.levels, m.id);
}

function insertCall(m: any, c: ParsedCall, raw: string): number | null {
  try {
    const r = D.db.prepare(`INSERT OR IGNORE INTO signal_calls (chat_id, msg_id, day, received_at, raw, underlying, strike, option_type,
      entry_low, entry_high, status, mode, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'WAITING_LEVELS', ?, ?)`)
      .run(settings.channelId, m.id, istParts().date, Date.now(), raw.slice(0, 1000), c.underlying, c.strike, c.optionType,
        c.entryLow, c.entryHigh, settings.mode, Date.now());
    return r.changes ? Number(r.lastInsertRowid) : null;
  } catch (e) { console.error('[signals] insert call', e); return null; }
}

const callContract = new Map<number, Promise<boolean>>();
function prepareContract(callId: number): Promise<boolean> {
  if (callContract.has(callId)) return callContract.get(callId)!;
  const p = (async () => {
    const c: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(callId);
    const opt = await D.findOption(c.underlying, c.strike, c.option_type, istParts().date).catch(() => null);
    if (!opt || !opt.lot_size) return false;
    D.db.prepare('UPDATE signal_calls SET tradingsymbol=?, exchange=?, token=?, lot_size=?, expiry=?, updated_at=? WHERE id=?')
      .run(opt.tradingsymbol, opt.exchange, opt.instrument_token, opt.lot_size, opt.expiry, Date.now(), callId);
    watchTokens.add(opt.instrument_token);
    D.refreshSubscriptions();                     // stream it now, so the price is live when the levels land
    // MAX lots: size now, from the call alone (the cap is entry-high + allowance),
    // so the funds check is finished before the TP/SL message even arrives.
    if (settings.lots === 'MAX') presize({ ...c, tradingsymbol: opt.tradingsymbol, exchange: opt.exchange, lot_size: opt.lot_size });
    return true;
  })();
  callContract.set(callId, p);
  return p;
}

function setCall(id: number, status: string, reason: string | null = null) {
  D.db.prepare('UPDATE signal_calls SET status=?, reason=?, updated_at=? WHERE id=?').run(status, reason, Date.now(), id);
}
// DHAN HOLD (11 Nov 2026). Auto-trade was set to LIVE while the app traded on
// Zerodha. The move to Dhan switches orders to a different broker overnight, and
// Martin's plan is to prove Dhan orders with one manual lot first. So channel
// trades do not go LIVE on Dhan until LIVE is chosen again while the app is on
// Dhan — re-picking LIVE is the go-ahead, no new switch to learn. Until then the
// call is skipped with the reason, and the 09:10 message says so. "My Order"
// (his own manual order through this engine) is not held.
const heldOnDhan = () => D?.broker?.() === 'dhan' && settings.liveBroker !== 'dhan';
const brokerName = () => (D?.broker?.() === 'dhan' ? 'Dhan' : 'Zerodha');

async function skip(id: number, reason: string, quiet = false) {
  setCall(id, 'SKIPPED', reason);
  const c: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(id);
  const what = c ? `${c.underlying} ${c.strike} ${c.option_type}` : 'call';
  if (!quiet) await notify(`⏭ SKIPPED ${what}: ${reason}`);
  else logEvent(`skipped ${what}: ${reason}`);
}

// The day's cap is on the CHANNEL's calls; Martin's own orders do not use it up.
// A TRADE THAT REACHED TP1 IS NOT COUNTED (9 Dec 2026). Martin: "The telegram
// auto trade should take maximum 3 trades provided the stoploss is hit below the
// entry. If the SL is hit at entry after TP1 is hit then don't count them as
// under max trade taken for the day." Once TP1 is reached the ladder's SL sits
// at entry or higher, so that trade can no longer close below its entry: it
// leaves the count the moment TP1 is hit (ladder stage >= 1). What still counts
// is a trade that never reached TP1: one closed at its SL below entry, or one
// still open. That morning a SENSEX trade hit TP1, came back to entry and closed
// at -Rs19, and it used one of the three, so the fourth call (1:05 PM) was skipped.
const tradesToday = () => (D.db.prepare(`SELECT COUNT(*) AS n FROM signal_trades t JOIN signal_calls c ON c.id = t.call_id
  WHERE t.day = ? AND t.mode = ? AND COALESCE(c.source, 'telegram') = 'telegram'
    AND COALESCE(json_extract(t.ladder, '$.stage'), 0) < 1`).get(istParts().date, settings.mode) as any).n as number;

async function completeCall(callId: number, lv: ParsedLevels, levelsMsgId: number) {
  D.db.prepare('UPDATE signal_calls SET sl=?, tp1=?, tp2=?, tp3=?, levels_msg_id=?, updated_at=? WHERE id=?')
    .run(lv.sl, lv.tps[0], lv.tps[1], lv.tps[2], levelsMsgId, Date.now(), callId);
  const c: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(callId);
  emitCall(callId);
  const call: ParsedCall = { underlying: c.underlying, strike: c.strike, optionType: c.option_type, entryLow: c.entry_low, entryHigh: c.entry_high };
  const label = `${call.underlying} ${call.strike} ${call.optionType} · entry ${call.entryLow}-${call.entryHigh} · SL ${lv.sl} · TP ${lv.tps.join('/')}`;

  if (settings.mode === 'OFF') return askHim(callId, call, lv, label);
  const bad = validateSetup(call, lv);
  if (bad) return skip(callId, bad);
  const t = istParts();
  if (t.day === 0 || t.day === 6 || t.mins < 9 * 60 + 15) return skip(callId, 'market is not open');
  if (t.mins > hm(settings.lastEntry)) return skip(callId, `after the last entry time (${settings.lastEntry})`);
  if (tradesToday() >= settings.maxTrades) return skip(callId, `already ${settings.maxTrades} trades today`);
  if (settings.mode === 'LIVE') {
    if (heldOnDhan()) return skip(callId, 'LIVE was chosen on Zerodha — on Dhan, channel trades wait until you pick Live again in the app (after your 1-lot test)');
    const kc = D.getKiteClient();
    if (!kc || !kc.access_token) return skip(callId, `${brokerName()} is not logged in today`);
  }
  const ready = await prepareContract(callId);
  if (!ready) return skip(callId, `could not find the ${call.underlying} ${call.strike} ${call.optionType} contract`);
  const fresh: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(callId);
  const open = D.db.prepare("SELECT 1 FROM signal_trades WHERE tradingsymbol = ? AND status IN ('OPEN','MANUAL')").get(fresh.tradingsymbol);
  if (open) return skip(callId, 'already holding this contract from an earlier call');

  D.db.prepare("UPDATE signal_calls SET status='WATCHING', mode=?, watch_until=?, updated_at=? WHERE id=?")
    .run(settings.mode, Date.now() + settings.waitMin * 60000, Date.now(), callId);
  if (fresh.token) watchingTokens.set(fresh.token, [...(watchingTokens.get(fresh.token) || []), callId]);
  if (!sizing.has(callId) || Date.now() - sizing.get(callId)!.at > 60000) presize(fresh);
  logEvent(`${settings.mode === 'LIVE' ? '' : '[practice] '}call complete: ${label} — watching for price ≤ ${r2(call.entryHigh + settings.allowAbove)}`);
  await checkWatching(callId);                    // try at once: speed matters
}

// ---------- ASKED, NOT TAKEN (auto-trade OFF) ----------
// Martin, 15 Dec 2026: "Whenever telegram auto trade is off I want a pop up
// notification asking whether to take the trade or not instead of taking them
// automatically". Until now OFF meant every call was recorded and skipped in
// silence: he had to be watching the channel himself, find the contract and
// buy it by hand, with none of the ladder behind it.
//
// With auto-trade OFF a complete call (the call and its TP/SL) is now put to
// him: status ASKING, open for the same `waitMin` minutes a call is watched
// for when the app trades by itself. It is announced three ways, since the
// entry range does not wait for him: on the app's live line (the pop-up is up
// at once in any open copy), on Telegram with Take and Skip buttons (which
// reaches the phone when the app is closed), and to any copy that asks
// (GET /api/signals/ask), which is how a copy opened afterwards finds it.
//
// NOTHING IS BOUGHT UNTIL HE SAYS YES. Take makes it an ordinary LIVE watch
// with `asked` set: it buys as the app would have (the same price rule, the
// same LIMIT at entry-high + allowance, the lots and NRML/MIS of the
// settings, the same SL and ladder), watching only until the moment the
// question would have closed, so a late yes never chases a call past its ten
// minutes. Skip, or no answer in time, is SKIPPED with the reason.
//
// Only a call that could be traded is asked about. A bad setup, a closed
// market, a call after the last entry time, a contract that cannot be found
// or one already held is skipped quietly, as every call was before: a
// question he cannot say yes to is noise. The broker not being logged in is
// not one of those: he is asked, and Take tells him to log in and tap again.
const tellApp = (id: number) => { try { D.broadcast?.({ type: 'signal-ask', id }); } catch { } };
const lotsText = () => (settings.lots === 'MAX' ? `max lots (up to ${settings.maxLotsCap})` : `${settings.lots} lot${settings.lots === 1 ? '' : 's'}`);
async function askHim(callId: number, call: ParsedCall, lv: ParsedLevels, label: string) {
  const bad = validateSetup(call, lv);
  if (bad) return skip(callId, bad, true);
  const t = istParts();
  if (t.day === 0 || t.day === 6 || t.mins < 9 * 60 + 15) return skip(callId, 'market is not open', true);
  if (t.mins > hm(settings.lastEntry)) return skip(callId, `after the last entry time (${settings.lastEntry})`, true);
  const ready = await prepareContract(callId);
  if (!ready) return skip(callId, `could not find the ${call.underlying} ${call.strike} ${call.optionType} contract`, true);
  const c: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(callId);
  const open = D.db.prepare("SELECT 1 FROM signal_trades WHERE tradingsymbol = ? AND status IN ('OPEN','MANUAL')").get(c.tradingsymbol);
  if (open) return skip(callId, 'already holding this contract from an earlier call', true);
  const until = Date.now() + settings.waitMin * 60000;
  D.db.prepare("UPDATE signal_calls SET status='ASKING', ask_until=?, updated_at=? WHERE id=?").run(until, Date.now(), callId);
  logEvent(`asked (auto-trade is OFF): ${label}`);
  tellApp(callId);
  const ltp = await priceOf(c.token, c.exchange, c.tradingsymbol);
  await notify(`❓ TAKE THIS TRADE? BUY ${c.underlying} ${c.strike} ${c.option_type} (${c.expiry})\n` +
    `Entry ${rs(c.entry_low)} - ${rs(c.entry_high)}${ltp != null ? ` · now ${rs(ltp)}` : ''}\nSL ${rs(lv.sl)} · TP1 ${rs(lv.tps[0])} · TP2 ${rs(lv.tps[1])} · TP3 ${rs(lv.tps[2])}\n` +
    `Auto-trade is OFF, so nothing is bought unless you tap Take: ${lotsText()}, ${tradeProduct()}, bought at ${rs(r2(c.entry_high + settings.allowAbove))} or lower. Open for ${settings.waitMin} min.`,
    [{ text: '✅ Take', data: `take:${callId}` }, { text: '⏭ Skip', data: `pass:${callId}` }]);
}

// WHAT IT COSTS NOW, FOR THE POP-UP. An open pop-up asks every second and a
// half, and that must not become a broker call every second and a half: the
// app's own frequency warning came up over the first pop-up drawn ("called 6
// times in the last 15 seconds"), and it would have been right. The price is
// the live tick (the contract is on the feed from the moment the call
// arrives); only when the feed has been silent for 5 s is the broker asked,
// and then once per contract in 3 s at most, with the last answer given in
// between. On that footing the endpoint is on the warning's list of ones that
// cannot earn a 429 (SERVER_CACHED_ENDPOINTS, src/lib/apiInterceptor.ts).
const askRestAt = new Map<number, number>();
async function askPrice(c: any): Promise<number | null> {
  const t = D.getLatestTick(c.token);
  if (t && Date.now() - t.ts < 5000 && t.ltp > 0) return t.ltp;
  if ((askRestAt.get(c.token) || 0) > Date.now() - 3000) return restLtp.get(c.token) ?? null;
  askRestAt.set(c.token, Date.now());
  return priceOf(c.token, c.exchange, c.tradingsymbol);
}

/** His answer to a call he was asked about, from the app's pop-up or the
 *  Telegram buttons. The row is read and moved on with nothing awaited in
 *  between, so two answers arriving together (a tap in the app and one on
 *  Telegram) cannot both be acted on: the second finds it answered. */
async function answerAsk(id: number, take: boolean, via: string): Promise<{ ok: boolean; error?: string; message?: string; status?: string }> {
  const c: any = D.db.prepare("SELECT * FROM signal_calls WHERE id = ? AND COALESCE(source, 'telegram') = 'telegram'").get(id);
  if (!c) return { ok: false, error: 'No such call.' };
  if (c.status !== 'ASKING') {
    return { ok: false, status: c.status, error: c.status === 'ENTERED' ? 'Already bought.' : c.status === 'WATCHING' || c.status === 'ORDERED' ? 'Already taken: it is being bought.'
      : c.status === 'SKIPPED' ? `Not open any more (${c.reason || 'skipped'}).` : 'Not open any more.' };
  }
  const what = `${c.underlying} ${c.strike} ${c.option_type}`;
  const done = (r: { ok: boolean; error?: string; message?: string }) => { tellApp(id); return { ...r, status: (D.db.prepare('SELECT status FROM signal_calls WHERE id = ?').get(id) as any)?.status }; };
  if (!take) { await skip(id, `you chose not to take it (${via})`, true); return done({ ok: true, message: `Skipped ${what}.` }); }
  if (Date.now() > Number(c.ask_until || 0)) { await skip(id, `not answered within ${settings.waitMin} min`, true); return done({ ok: false, error: `Too late: this call was open for ${settings.waitMin} minutes.` }); }
  if (istParts().mins > hm(settings.lastEntry)) { await skip(id, 'reached the last entry time', true); return done({ ok: false, error: `It is past the last entry time (${settings.lastEntry}).` }); }
  const kc = D.getKiteClient();
  // Left open: he can log in and tap Take again while the question stands.
  if (!kc || !kc.access_token) return { ok: false, status: 'ASKING', error: `${brokerName()} is not logged in today. Log in, then tap Take again.` };
  if (D.db.prepare("SELECT 1 FROM signal_trades WHERE tradingsymbol = ? AND status IN ('OPEN','MANUAL')").get(c.tradingsymbol)) {
    await skip(id, 'already holding this contract from an earlier call', true);
    return done({ ok: false, error: `You already hold ${c.tradingsymbol}.` });
  }
  // LIVE whatever the switch says: a yes is a real order, and OFF is why he was asked.
  D.db.prepare("UPDATE signal_calls SET status='WATCHING', mode='LIVE', asked=1, watch_until=?, updated_at=? WHERE id=?").run(Number(c.ask_until), Date.now(), id);
  if (c.token) watchingTokens.set(c.token, [...(watchingTokens.get(c.token) || []), id]);
  const fresh: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(id);
  if (!sizing.has(id) || Date.now() - sizing.get(id)!.at > 60000) presize(fresh);
  const cap = r2(c.entry_high + settings.allowAbove);
  logEvent(`taken by you (${via}): ${what} — watching for price ≤ ${cap}`);
  await checkWatching(id);                        // try at once: speed matters
  const now: any = D.db.prepare('SELECT status, reason FROM signal_calls WHERE id = ?').get(id);
  if (now?.status === 'ENTERED') return done({ ok: true, message: `Bought ${what}.` });
  if (now?.status === 'WATCHING') {
    // Said on Telegram too when the answer came from there: the app shows it itself.
    const msg = `Taking ${what}: it is above ${rs(cap)} now, and is bought if it comes back to ${rs(cap)} or lower by ${fmtIst(Number(c.ask_until))}.`;
    if (via === 'Telegram') void notify(`👍 ${msg}`);
    return done({ ok: true, message: msg });
  }
  return done({ ok: false, error: `Not bought: ${now?.reason || now?.status || 'unknown'}.` });
}

// ---------- prices ----------
const watchTokens = new Set<number>();
// Contracts the My Order form is previewing. Kept apart from watchTokens and
// dropped 30 s after the form stops asking, so stepping the strike up and down
// does not leave a dozen unused contracts on the live feed for the rest of the day.
const previewTokens = new Map<number, number>();
const lastRestAt = new Map<number, number>();
const restLtp = new Map<number, number>();
async function priceOf(token: number, exchange: string, tradingsymbol: string): Promise<number | null> {
  const t = D.getLatestTick(token);
  if (t && Date.now() - t.ts < 3000 && t.ltp > 0) return t.ltp;
  if ((lastRestAt.get(token) || 0) > Date.now() - 500) return restLtp.get(token) ?? null;
  lastRestAt.set(token, Date.now());
  try {
    const kc = D.getKiteClient();
    if (!kc || !kc.access_token) return null;
    const k = `${exchange}:${tradingsymbol}`;
    const q = await kc.getLTP([k]);
    const v = q?.[k]?.last_price;
    if (typeof v === 'number' && v > 0) { restLtp.set(token, v); return v; }
  } catch { }
  return null;
}

// ---------- entry ----------
const entering = new Set<number>();
// token -> calls currently WATCHING for their price (rebuilt by housekeeping)
const watchingTokens = new Map<number, number[]>();
async function checkWatching(callId: number) {
  // The whole check is one critical section per call: ticks, the 1 s loop and
  // the first check can all arrive together, and only one may ever reach enter().
  if (entering.has(callId)) return;
  entering.add(callId);
  try {
    const c: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(callId);
    if (!c || c.status !== 'WATCHING') return;
    if (c.source === 'manual') return await checkManual(c);
    // A call he said yes to is his own decision: OFF does not take it back.
    if (settings.mode === 'OFF' && !c.asked) return skip(callId, 'auto-trade was switched OFF', true);
    if (Date.now() > c.watch_until) return skip(callId, `price never came into range within ${settings.waitMin} min`);
    if (istParts().mins > hm(settings.lastEntry)) return skip(callId, 'reached the last entry time');
    const ltp = await priceOf(c.token, c.exchange, c.tradingsymbol);
    if (ltp == null) return;
    const cap = r2(c.entry_high + settings.allowAbove);
    if (ltp <= c.sl) return skip(callId, `price ${ltp} is already at/below the SL ${c.sl}`);
    if (ltp > cap) return;                          // keep watching
    await enter(c, ltp, cap);
  } finally { entering.delete(callId); }
}

// MY ORDER trigger: the entry is a LEVEL. Armed below the market it fires when
// the premium falls to it; armed above, when the premium rises to it — the same
// rule as the chart's price triggers. On firing it buys with a LIMIT at entry +
// the allowance (2 points by default), so a fast move never pays more than that.
// Valid until the last entry time today; skipped if the premium is at the SL.
async function checkManual(c: any) {
  const t = istParts();
  if (t.mins > hm(settings.lastEntry)) return skip(c.id, `not triggered by ${settings.lastEntry} — cancelled`);
  if (t.day === 0 || t.day === 6 || t.mins < 9 * 60 + 15) return;   // armed early: waits for the open
  const ltp = await priceOf(c.token, c.exchange, c.tradingsymbol);
  if (ltp == null) return;
  if (ltp <= c.sl) return skip(c.id, `price ${ltp} reached the SL ${c.sl} before the entry`);
  const entry = c.entry_high, cap = r2(entry + settings.allowAbove);
  const fired = c.trigger_dir === 'up' ? ltp >= entry && ltp <= cap : ltp <= entry;
  if (!fired) return;
  await enter(c, ltp, cap);
}

// MAX LOTS (Martin, 23 Oct): as many lots as the funds allow, sized the way the
// trigger engine sizes at fire time (server/triggers.ts): Zerodha's own margin
// calculator prices ONE lot exactly as the order will be priced (LIMIT at the
// cap, MIS) with charges, and the largest whole number of lots that fits in
// 98.5% of the live balance is bought. Never more than maxLotsCap (default 20,
// at most 25): 25 lots stays under the exchange's single-order freeze for both
// NIFTY (25 x 65 = 1,625) and SENSEX (25 x 20 = 500), so one order is enough.
// Sized when the TP/SL message lands (pre-sized, so the buy itself waits on
// nothing) and again only if that answer is over a minute old. If the funds
// cannot be read, 1 lot is bought and the alert says so — a failed sizing step
// must not cost the trade, and must not guess big.
const sizing = new Map<number, { at: number; p: Promise<{ lots: number; note: string | null }> }>();
const tradeProduct = (): 'NRML' | 'MIS' => (settings.product === 'MIS' ? 'MIS' : 'NRML');
async function sizeMaxLots(c: any, cap: number): Promise<{ lots: number; note: string | null }> {
  const ceiling = Math.max(1, Math.min(25, Math.round(settings.maxLotsCap || 20)));
  try {
    const kc = D.getKiteClient();
    if (!kc || !kc.access_token) return { lots: 1, note: 'MAX sizing: Zerodha not logged in — bought 1 lot' };
    const [mg, funds] = await Promise.all([
      kc.orderMargins([{ exchange: c.exchange, tradingsymbol: c.tradingsymbol, transaction_type: 'BUY', variety: 'regular',
        product: tradeProduct(), order_type: 'LIMIT', quantity: c.lot_size, price: r2(tick05(cap)), trigger_price: 0 }]),
      kc.getMargins(),
    ]);
    const perLot = Number(mg?.[0]?.total) + (Number(mg?.[0]?.charges?.total) || 0);
    const available = Number(funds?.equity?.available?.live_balance ?? funds?.equity?.net);
    if (!(perLot > 0) || !isFinite(available)) return { lots: 1, note: 'MAX sizing: could not read funds — bought 1 lot' };
    const fit = Math.floor((available * 0.985) / perLot);
    const lots = Math.min(ceiling, fit);
    const note = `MAX: ₹${Math.round(available).toLocaleString('en-IN')} available, ₹${Math.round(perLot).toLocaleString('en-IN')} a lot at ${r2(tick05(cap))}` +
      (fit > ceiling ? ` → capped at ${ceiling} lots` : ` → ${lots} lot${lots === 1 ? '' : 's'}`);
    return { lots, note };
  } catch (e: any) {
    return { lots: 1, note: `MAX sizing failed (${e?.message || e}) — bought 1 lot` };
  }
}
function presize(c: any) {
  if (c.source === 'manual' ? c.lots_req !== 'MAX' : settings.lots !== 'MAX') return;
  sizing.set(c.id, { at: Date.now(), p: sizeMaxLots(c, r2(c.entry_high + settings.allowAbove)) });
}

async function enter(c: any, ltp: number, cap: number) {
  let lots = 1, sizeNote: string | null = null;
  const manual = c.source === 'manual';
  const want: number | 'MAX' = manual ? (c.lots_req === 'MAX' ? 'MAX' : Math.max(1, Math.min(25, Number(c.lots_req) || 1))) : settings.lots;
  if (want === 'MAX') {
    let s = sizing.get(c.id);
    if (!s || Date.now() - s.at > 60000) { presize(c); s = sizing.get(c.id)!; }
    ({ lots, note: sizeNote } = await s.p);
    sizing.delete(c.id);
    if (lots < 1) return skip(c.id, `not enough funds for 1 lot (${sizeNote})`);
    // (2-16 Nov: funds for only one lot skipped a channel call, and funds that
    // could not be read bought two — both because two was the minimum. With one
    // lot allowed again, one lot is bought in either case, as before 2 Nov: a
    // sizing hiccup never costs the trade, and never guesses big.)
  } else lots = want;
  const qty = lots * c.lot_size;
  const mode: Mode = c.mode === 'LIVE' ? 'LIVE' : 'PRACTICE';
  // The day's cap and the Dhan hold are limits on what the app buys WITHOUT
  // him; a call he was asked about and took (c.asked) is his own tap, as a My
  // Order is, and neither stops it.
  const byHim = manual || !!c.asked;
  if (!byHim && tradesToday() >= settings.maxTrades) return skip(c.id, `already ${settings.maxTrades} trades today`);
  if (manual && D.guardEntryBlock) { const g = await D.guardEntryBlock(); if (g) return skip(c.id, g); }
  setCall(c.id, 'ORDERED');
  let fillPx = ltp, filledQty = qty, orderId: string | null = null;

  if (mode === 'LIVE' && !byHim && heldOnDhan()) return skip(c.id, 'LIVE was chosen on Zerodha — on Dhan, channel trades wait until you pick Live again in the app (after your 1-lot test)');
  if (mode === 'LIVE') {
    const kc = D.getKiteClient();
    try {
      const resp = await kc.placeOrder('regular', {
        exchange: c.exchange, tradingsymbol: c.tradingsymbol, transaction_type: 'BUY', quantity: qty,
        product: tradeProduct(), order_type: 'LIMIT', price: r2(tick05(cap)), validity: 'DAY', tag: 'tgsignal',
      });
      orderId = typeof resp === 'string' ? resp : resp?.order_id;
    } catch (e: any) {
      setCall(c.id, 'FAILED', e?.message || String(e));
      return notify(`❌ ORDER REJECTED ${c.tradingsymbol}: ${e?.message || e}`);
    }
    // Wait for the fill (≤ 20 s), then cancel whatever is left.
    let st: any = null;
    // Checked every 250 ms: a marketable limit normally fills on the first look.
    for (let i = 0; i < 80; i++) {
      await new Promise(r => setTimeout(r, 250));
      try { const h = await kc.getOrderHistory(orderId); st = h?.[h.length - 1]; } catch { continue; }
      if (st && ['COMPLETE', 'REJECTED', 'CANCELLED'].includes(st.status)) break;
    }
    if (st && st.status !== 'COMPLETE' && st.status !== 'REJECTED' && st.status !== 'CANCELLED') {
      try { await kc.cancelOrder('regular', orderId); } catch { }
      try { const h = await kc.getOrderHistory(orderId); st = h?.[h.length - 1] || st; } catch { }
    }
    filledQty = Number(st?.filled_quantity || 0);
    fillPx = Number(st?.average_price || 0);
    if (!(filledQty > 0) || !(fillPx > 0)) {
      setCall(c.id, 'FAILED', st?.status_message || st?.status || 'not filled');
      return notify(`❌ NOT FILLED ${c.tradingsymbol} (limit ${r2(tick05(cap))}): ${st?.status_message || st?.status || 'no fill in 20 s'} — skipped`);
    }
  }

  // Channel trades use the "double" rules (4 Nov 2026): TP1 → SL to entry, TP3 →
  // SL to TP1, everything out at 2 × entry. My Order keeps the classic ladder.
  const ladder = createLadder(fillPx, c.sl, [c.tp1, c.tp2, c.tp3], manual ? 'classic' : 'double');
  // The rules' default applies to channel trades; My Order keeps trailing unless
  // its own switch is turned off on the trade.
  if (!manual && settings.trailSl === false) ladder.trailOff = true;
  ladder.product = tradeProduct();           // what it was bought as: see heldForHim
  const ins = D.db.prepare(`INSERT INTO signal_trades (call_id, day, mode, tradingsymbol, exchange, token, qty, entry, entry_at, order_id, ladder, status, last_ltp, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?, 'OPEN', ?, ?)`)
    .run(c.id, istParts().date, mode, c.tradingsymbol, c.exchange, c.token, filledQty, fillPx, Date.now(), orderId, JSON.stringify(ladder), fillPx, Date.now());
  const tradeId = Number(ins.lastInsertRowid);
  setCall(c.id, 'ENTERED');
  if (mode === 'LIVE') {
    // SL armed straight away through the existing premium-exit engine. Classic:
    // TP leg off. Double: the TP leg is the 2 × entry target, so the engine sells
    // everything on the very tick it is reached (tick path + 3 s poll).
    try { D.armRule({ tradingsymbol: c.tradingsymbol, exchange: c.exchange, qty: filledQty, entry: fillPx, sl: c.sl,
      tp: ladder.rules === 'double' ? ladder.target! : c.tp3, tpOn: ladder.rules === 'double' && !ladder.trailOff, token: c.token }); }
    catch (e: any) { await notify(`🚨 BOUGHT ${c.tradingsymbol} but the SL could NOT be armed (${e?.message || e}). Put a stop at ${rs(c.sl)} in Kite NOW.`); }
    try { D.journalOpen({ tradingsymbol: c.tradingsymbol, exchange: c.exchange, side: 'BUY', qty: filledQty, product: tradeProduct(), entryPrice: fillPx,
      optionType: c.option_type, strike: c.strike, context: { source: manual ? 'my-order' : 'telegram', channel: manual ? null : settings.channelTitle, entryRange: [c.entry_low, c.entry_high], sl: c.sl, tps: [c.tp1, c.tp2, c.tp3] } }); } catch { }
  }
  openTrades.set(tradeId, ladder);
  await notify(`${manual ? '🧾 MY ORDER — ' : ''}${mode === 'LIVE' ? '✅ BOUGHT' : '🧪 PRACTICE BUY'} ${c.underlying} ${c.strike} ${c.option_type} (${c.expiry})\n` +
    `${filledQty} qty (${Math.round(filledQty / c.lot_size)} lot${filledQty / c.lot_size === 1 ? '' : 's'}) @ ${rs(fillPx)}\nSL ${rs(c.sl)} · TP1 ${rs(c.tp1)} · TP2 ${rs(c.tp2)} · TP3 ${rs(c.tp3)}` +
    // "sell half" is said only when there is a half to sell: two or more lots
    // actually FILLED, which is what bookHalfAtTp1 goes by at TP1.
    (ladder.rules === 'double' && !ladder.trailOff ? `\nRules: TP1 → ${filledQty >= 2 * c.lot_size ? 'sell half, ' : ''}SL to entry · TP3 → SL to TP1 · all out at 2× entry ${rs(ladder.target!)}` : '') +
    (ladder.trailOff ? (heldForHim(ladder) ? `\nTrailing SL is OFF and it is NRML — the app will not sell it (no TP1 half, no 2× entry, no ${settings.squareOff} square-off). Only its SL ${rs(c.sl)} or you.`
      : `\nTrailing SL is OFF — the SL stays at ${rs(c.sl)} until you move it, and nothing is sold at 2× entry. MIS: the ${settings.squareOff} square-off still applies.`) : '') +
    `\n${tradeProduct()}` +
    (sizeNote ? `\n${sizeNote}` : '') + (filledQty < qty ? `\nOnly ${filledQty} of ${qty} filled — the rest was cancelled.` : ''),
    [{ text: '🚪 Exit now', data: `exit:${tradeId}` }, trailButton(tradeId, ladder)]);
}

// ---------- open trades: ladder, exits, square-off ----------
const openTrades = new Map<number, LadderState>();
function loadOpenTrades() {
  openTrades.clear();
  const rows: any[] = D.db.prepare("SELECT * FROM signal_trades WHERE status = 'OPEN'").all();
  for (const r of rows) { try { openTrades.set(r.id, JSON.parse(r.ladder)); watchTokens.add(r.token); } catch { } }
}
const tradeRow = (id: number): any => D.db.prepare('SELECT * FROM signal_trades WHERE id = ?').get(id);
function saveLadder(id: number, st: LadderState, ltp?: number) {
  D.db.prepare('UPDATE signal_trades SET ladder=?, last_ltp=COALESCE(?, last_ltp), updated_at=? WHERE id=?').run(JSON.stringify(st), ltp ?? null, Date.now(), id);
}

async function applyLadder(id: number, acts: LadderAction[]) {
  if (!acts.length) return;
  const t = tradeRow(id), st = openTrades.get(id);
  if (!t || !st) return;
  saveLadder(id, st);
  // Every stop move reaches the exit engine BEFORE any message goes out: a gap
  // through two targets must not leave the second raise waiting on Telegram.
  if (t.mode === 'LIVE' && t.status === 'OPEN') D.setRuleSl(t.tradingsymbol, st.sl);
  if (st.stage >= 1 && !t.part_status && !heldForHim(st)) await bookHalfAtTp1(id, t, st);      // NRML with trailing off: nothing is sold for him
  for (const a of acts) {
    if (a.type === 'SET_SL') {
      await notify(`🔼 ${t.tradingsymbol}: ${a.reason} → SL ${rs(a.sl)}`, [{ text: '🚪 Exit now', data: `exit:${id}` }]);
    } else if (a.type === 'NOTE') {
      await notify(`ℹ️ ${t.tradingsymbol}: ${a.reason} (${rs(st.sl)})`, [{ text: '🚪 Exit now', data: `exit:${id}` }]);
    } else if (a.type === 'TARGET') {
      await notify(`🏆 ${t.tradingsymbol} reached 2× entry (${rs(a.target)}) — selling everything left.`);
      if (t.mode !== 'LIVE') void closeTrade(id, `2× entry target ${a.target} hit`, a.target, true);
      else {
        // LIVE: the exit engine's TP leg is this same target and sells on the tick.
        // Only if the rule is somehow still ACTIVE 5 s later does the app sell
        // itself — never at the same moment, so two sell orders cannot race.
        setTimeout(() => {
          try { if (D.ruleStatus(t.tradingsymbol) === 'ACTIVE' && openTrades.has(id)) void closeTrade(id, `2× entry target ${a.target} hit`, undefined, true); } catch { }
        }, 5000);
      }
    } else if (a.type === 'TP3_TRAILING' && st.trailOff) {
      await notify(`🎯 TP3 reached on ${t.tradingsymbol}. Trailing SL is off — the SL stays at ${rs(st.sl)} until you move it.`,
        [{ text: '🚪 Exit now', data: `exit:${id}` }, trailButton(id, st)]);
    } else if (a.type === 'TP3_TRAILING') {
      await notify(`🎯 TP3 reached on ${t.tradingsymbol}. SL is now at TP2 (${rs(st.sl)}) and trailing is ON — it steps up ${rs(st.tps[2] - st.tps[1])} behind the price.\nTap Exit to book it now.`,
        [{ text: '🚪 Exit now', data: `exit:${id}` }]);
    }
  }
}

// TP1 → SELL HALF (2 Nov 2026, Martin: "whenever target 1 is hit exit 50%").
// Channel trades only (not My Order), and only when the trade holds 2+ lots:
// half the lots, rounded down to whole lots (2 → 1, 3 → 1, 4 → 2). The rest
// stays on with the ladder as before (SL to entry at TP1, TP1 at TP2, trailing
// after TP3). Recorded BEFORE the order goes out, so it can only happen once.
// ONE LOT (allowed again from 16 Nov): nothing is sold at TP1 — "book 50% only
// when more than 1 lots are bought" — and nothing is recorded, so the trade's
// P&L is worked out as one piece. It goes by the lots the trade HOLDS, so a
// two-lot order that only half filled is a one-lot trade here.
async function bookHalfAtTp1(id: number, t: any, st: LadderState) {
  const c: any = D.db.prepare('SELECT source, lot_size FROM signal_calls WHERE id = ?').get(t.call_id);
  if (!c || (c.source && c.source !== 'telegram')) return;
  const lot = Number(c.lot_size) || 0, lots = lot ? Math.floor(t.qty / lot) : 0;
  if (lots < 2) return;
  const half = Math.floor(lots / 2) * lot;
  const claim = D.db.prepare("UPDATE signal_trades SET part_status='SENT', part_qty=?, part_at=?, updated_at=? WHERE id=? AND part_status IS NULL")
    .run(half, Date.now(), Date.now(), id);
  if (!claim.changes) return;
  const px = (await priceOf(t.token, t.exchange, t.tradingsymbol)) ?? st.tps[0];
  if (t.mode !== 'LIVE') {
    D.db.prepare("UPDATE signal_trades SET part_status='DONE', part_px=? WHERE id=?").run(px, id);
    return void notify(`💰 (practice) TP1 hit on ${t.tradingsymbol} — booked half: ${half} qty (${half / lot} lot) @ ${rs(px)}. The rest rides with SL at entry.`);
  }
  const r = D.exitPartial ? await D.exitPartial(t.tradingsymbol, half, 'TG TP1 half') : { ok: false, error: 'partial exit not available' };
  if (r.ok) {
    D.db.prepare("UPDATE signal_trades SET part_status='DONE', part_px=? WHERE id=?").run(px, id);
    await notify(`💰 TP1 hit on ${t.tradingsymbol} — sold half: ${half} qty (${half / lot} lot) at about ${rs(px)}. ${t.qty - half} qty rides on with SL at entry ${rs(st.sl)}.`,
      [{ text: '🚪 Exit the rest', data: `exit:${id}` }]);
  } else {
    D.db.prepare("UPDATE signal_trades SET part_status='FAILED' WHERE id=?").run(id);
    await notify(`⚠️ TP1 hit on ${t.tradingsymbol} but selling half FAILED (${r.error}). Sell ${half} qty in Kite if you want it booked — the full ${t.qty} qty is still on with SL at entry.`,
      [{ text: '🚪 Exit all now', data: `exit:${id}` }]);
  }
}

const closing = new Set<number>();
const lastCloseTry = new Map<number, number>();
async function closeTrade(id: number, reason: string, pxHint?: number, automatic = false) {
  if (closing.has(id)) return { ok: false, error: 'already closing' };
  // An automatic retry (square-off) waits 20 s after a failure, so a broker
  // outage produces one alert every 20 s, not one a second.
  if (automatic && (lastCloseTry.get(id) || 0) > Date.now() - 20000) return { ok: false, error: 'retrying shortly' };
  lastCloseTry.set(id, Date.now());
  closing.add(id);
  try {
    const t = tradeRow(id);
    if (!t || !['OPEN', 'MANUAL', 'CLOSING'].includes(t.status)) return { ok: false, error: 'trade is not open' };
    if (t.mode === 'LIVE') {
      const r = await D.exitPosition(t.tradingsymbol, `TG ${reason}`);
      if (!r.ok && !r.alreadyClosed) { await notify(`⚠️ EXIT FAILED ${t.tradingsymbol}: ${r.error}. Exit it in Kite!`); return r; }
      // exit price and P&L are filled in by the reconcile loop from the broker book
      D.db.prepare("UPDATE signal_trades SET status='CLOSING', exit_reason=?, updated_at=? WHERE id=?").run(reason, Date.now(), id);
    } else {
      const px = pxHint ?? (await priceOf(t.token, t.exchange, t.tradingsymbol)) ?? t.last_ltp;
      finishTrade(id, px, reason);
    }
    openTrades.delete(id);
    return { ok: true };
  } finally { closing.delete(id); }
}
function finishTrade(id: number, px: number | null, reason: string) {
  const t = tradeRow(id);
  const pq = t.part_status === 'DONE' ? Number(t.part_qty) || 0 : 0;
  const pnl = px == null ? null
    : (t.mode !== 'LIVE' && pq > 0 && t.part_px != null) ? r2((t.part_px - t.entry) * pq + (px - t.entry) * (t.qty - pq))
    : r2((px - t.entry) * t.qty);    // live: px is Zerodha's average of ALL sells of this trade, half included
  D.db.prepare("UPDATE signal_trades SET status='CLOSED', exit_price=?, exit_at=?, exit_reason=COALESCE(exit_reason, ?), pnl=?, updated_at=? WHERE id=?")
    .run(px, Date.now(), reason, pnl, Date.now(), id);
  openTrades.delete(id);
  void notify(`🏁 CLOSED ${t.mode === 'LIVE' ? '' : '(practice) '}${t.tradingsymbol} @ ${px != null ? rs(px) : '?'} — ${reason}` +
    (pnl != null ? `\nP&L ${pnl >= 0 ? '+' : ''}${rs(pnl)} (before charges)` : ''));
}

/** Called on every option tick (server.ts). Cheap when nothing is open. */
export function signalOnTick(token: number, ltp: number) {
  if (!(ltp > 0)) return;
  // A call waiting for its price is checked on the very tick, not on the next
  // 1-second housekeeping pass.
  if (watchingTokens.size && watchingTokens.has(token)) {
    for (const id of watchingTokens.get(token)!) void checkWatching(id).catch(() => { });
  }
  if (!openTrades.size) return;
  for (const [id, st] of openTrades) {
    const t = tradeRow(id);
    if (!t || t.token !== token || t.status !== 'OPEN') continue;
    const acts = onLadderPrice(st, ltp);
    if (acts.length) void applyLadder(id, acts);
    if (t.mode === 'PRACTICE' && ltp <= st.sl) void closeTrade(id, `SL ${st.sl} hit`, ltp);
  }
}

/** The 1 s housekeeping loop: entries being watched, ladder fallback when ticks
 *  are missing, live exits detected from the rule / broker, and square-off. */
let hkBusy = false;
let warmedFor = '';
async function housekeeping() {
  if (hkBusy) return;
  hkBusy = true;
  try { await housekeepingInner(); } finally { hkBusy = false; }
}
let lastConnectTry = 0;
// (A morning "Log in to Zerodha" button lived here, 25-26 Oct 2026. Martin found
// logging in through it clumsy and asked for it to go; he logs in as before. The
// 09:10 readiness message below still says when Zerodha is not logged in.)

let lastResolveTry = 0;
// MORNING READINESS (09:10 on trading days, while auto-trade is on): one message
// that says either "ready" or exactly what is not — so a problem is found before
// the first call, not by a call being missed.
function readinessTick(t: ReturnType<typeof istParts>) {
  if (settings.mode === 'OFF' || t.day === 0 || t.day === 6 || t.mins < 9 * 60 + 10 || t.mins > 15 * 60) return;
  try { if (!D.isTradingDay(t.date)) return; } catch { }
  const st = getKV('signals_ready_check') || {};
  if (st.date === t.date) return;
  setKV('signals_ready_check', { date: t.date, at: Date.now() });
  const problems: string[] = [];
  if (!tgLoggedIn) problems.push('Telegram is not logged in (Setup, step 2)');
  else if (!channelEntity) problems.push(`the channel "${settings.channelTitle || '?'}" could not be opened`);
  let kiteOk = false; try { kiteOk = D.kiteLoggedInToday(); } catch { }
  if (settings.mode === 'LIVE' && !kiteOk) problems.push(`${brokerName()} is not logged in`);
  if (settings.mode === 'LIVE' && heldOnDhan()) problems.push('LIVE was chosen on Zerodha — on Dhan, channel trades are held until you pick Live again in the app (after your 1-lot test)');
  const size = settings.lots === 'MAX' ? `max lots (up to ${settings.maxLotsCap})` : `${settings.lots} lot${settings.lots === 1 ? '' : 's'}`;
  if (problems.length) void notify(`⚠️ Auto-trade is ${settings.mode} but NOT ready:\n• ${problems.join('\n• ')}`);
  else void notify(`✅ Auto-trade ready (${settings.mode}): reading "${settings.channelTitle}", ${brokerName()} logged in, ${size}, max ${settings.maxTrades} trades.`);
}

async function housekeepingInner() {
  const t = istParts();
  try { readinessTick(t); } catch (e) { console.error('[signals] readiness', e); }
  let pruned = false;
  for (const [tok, at] of previewTokens) if (Date.now() - at > 30000) { previewTokens.delete(tok); pruned = true; }
  if (pruned) D.refreshSubscriptions();
  if (tg && tgLoggedIn && settings.channelId && !channelEntity && Date.now() - lastResolveTry > 60000) {
    lastResolveTry = Date.now();
    void resolveChannel();
  }
  if (!tg && apiCreds() && Date.now() - lastConnectTry > 60000) {
    lastConnectTry = Date.now();
    void tgConnect().catch((e: any) => { tgStatus = `error: ${e?.message || e}`; });
  }
  // Load both contract files before the open, so the first call of the day does
  // not wait on a multi-megabyte download.
  if (t.mins >= 9 * 60 && warmedFor !== t.date && t.day >= 1 && t.day <= 5) {
    warmedFor = t.date;
    // Yesterday's watched contracts leave the live feed; open trades stay.
    watchTokens.clear();
    for (const [id] of openTrades) { const r = tradeRow(id); if (r) watchTokens.add(r.token); }
    D.refreshSubscriptions();
    void D.findOption('NIFTY', 0, 'CE', t.date).catch(() => { });
    void D.findOption('SENSEX', 0, 'CE', t.date).catch(() => { });
  }
  // watched calls
  const watching = D.db.prepare("SELECT id, token FROM signal_calls WHERE status='WATCHING'").all() as any[];
  watchingTokens.clear();
  for (const c of watching) { if (c.token) watchingTokens.set(c.token, [...(watchingTokens.get(c.token) || []), c.id]); }
  for (const c of watching) await checkWatching(c.id);
  // a question he did not answer in time
  for (const c of D.db.prepare("SELECT id FROM signal_calls WHERE status='ASKING' AND ask_until < ?").all(Date.now()) as any[]) {
    await skip(c.id, `not answered within ${settings.waitMin} min`, true);
    tellApp(c.id);
  }
  // expire calls whose levels never came
  for (const c of D.db.prepare("SELECT id FROM signal_calls WHERE status='WAITING_LEVELS' AND received_at < ?").all(Date.now() - 180000) as any[])
    await skip(c.id, 'the TP/SL message never arrived (3 min)', settings.mode === 'OFF');
  // open trades
  for (const [id, st] of openTrades) {
    const tr = tradeRow(id);
    if (!tr) { openTrades.delete(id); continue; }
    const tick = D.getLatestTick(tr.token);
    if (!tick || Date.now() - tick.ts > 3000) {
      const px = await priceOf(tr.token, tr.exchange, tr.tradingsymbol);
      if (px != null) signalOnTick(tr.token, px);
    }
    if (tr.mode === 'LIVE') {
      const rs_ = D.ruleStatus(tr.tradingsymbol);
      if (rs_ && rs_ !== 'ACTIVE') {          // the engine exited (SL), or the rule was cleared elsewhere
        D.db.prepare("UPDATE signal_trades SET status='CLOSING', exit_reason=COALESCE(exit_reason, ?), updated_at=? WHERE id=?")
          // TRIGGERED is the engine's stop exit in flight, DONE the same exit placed —
          // both are the SL. Anything else (CANCELLED) was cleared elsewhere.
          .run(rs_ === 'DONE' || rs_ === 'TRIGGERED'
            ? (st.rules === 'double' && !st.trailOff && st.target && (st.targetHit || (D.getLatestTick(tr.token)?.ltp ?? 0) >= st.target) ? `2× entry target ${st.target} hit` : `SL ${st.sl} hit`)
            : `rule ${rs_.toLowerCase()}`, Date.now(), id);
        openTrades.delete(id);
      }
    }
  }
  // square-off
  if (t.mins >= hm(settings.squareOff) && t.mins < 15 * 60 + 40) {
    // An NRML trade with its trailing SL off is not squared off: it is his to sell (heldForHim). Said once a day.
    for (const id of Array.from(openTrades.keys())) {
      const st = openTrades.get(id)!;
      if (heldForHim(st)) {
        if (st.heldNoted !== t.date) { st.heldNoted = t.date; saveLadder(id, st); const tr = tradeRow(id); logEvent(`${tr?.tradingsymbol}: NRML with trailing SL off — not squared off at ${settings.squareOff}`);
          void notify(`🕒 ${tr?.tradingsymbol} is NRML with trailing SL off, so it was NOT squared off at ${settings.squareOff}. It stays open (overnight too) until its SL ${rs(st.sl)} is hit or you sell it.`, [{ text: '🚪 Exit now', data: `exit:${id}` }, trailButton(id, st)]); }
        continue;
      }
      await closeTrade(id, `intraday square-off ${settings.squareOff}`, undefined, true);
    }
    for (const r of D.db.prepare("SELECT id FROM signal_trades WHERE status='MANUAL'").all() as any[]) await closeTrade(r.id, `intraday square-off ${settings.squareOff}`, undefined, true);
  }
  if (t.mins > hm(settings.lastEntry)) for (const c of D.db.prepare("SELECT id, status FROM signal_calls WHERE status IN ('WAITING_LEVELS','WATCHING','ASKING')").all() as any[]) {
    await skip(c.id, 'reached the last entry time', true);
    if (c.status === 'ASKING') tellApp(c.id);
  }
}

/** Live trades marked CLOSING are finished from the broker's own book, so the
 *  exit price and P&L are Zerodha's numbers, not ours. Every 5 s. */
const stuckWarned = new Set<number>();
async function reconcileLive() {
  const rows: any[] = D.db.prepare("SELECT * FROM signal_trades WHERE mode='LIVE' AND status IN ('CLOSING','MANUAL')").all();
  if (!rows.length) return;
  const kc = D.getKiteClient();
  if (!kc || !kc.access_token) return;
  let net: any[] = [];
  try { net = (await kc.getPositions())?.net || []; } catch { return; }
  for (const r of rows) {
    const p = net.find((x: any) => x.tradingsymbol === r.tradingsymbol);
    if (p && Number(p.quantity) !== 0) {                  // still open
      if (r.status === 'CLOSING' && Date.now() - r.updated_at > 60000 && !stuckWarned.has(r.id)) {
        stuckWarned.add(r.id);
        await notify(`⚠️ ${r.tradingsymbol} is STILL OPEN a minute after the exit was sent. Check Kite and exit it there.`, [{ text: '🚪 Try exit again', data: `exit:${r.id}` }]);
      }
      continue;
    }
    const px = p && Number(p.sell_price) > 0 ? Number(p.sell_price) : null;
    finishTrade(r.id, px, r.exit_reason || 'closed');
  }
}

// ---------- hooks used by server.ts ----------
export function signalTokens(): number[] { return Array.from(new Set([...watchTokens, ...previewTokens.keys()])); }

/** Is this contract an open LIVE Telegram trade whose stop the app manages? */
export function signalManages(tradingsymbol: string): boolean {
  if (!D) return false;
  for (const [id] of openTrades) {
    const t = tradeRow(id);
    if (t?.tradingsymbol === tradingsymbol && t.mode === 'LIVE' && t.status === 'OPEN') return true;
  }
  return false;
}

/** Martin re-armed SL/TP on the chart for a contract the app is managing: hand
 *  it over. His rule is now in charge; the ladder stops moving the stop. */
// CHART EDITS THAT KEEP THE LADDER RUNNING (30 Oct 2026, Martin). With Quick
// Trade on he can drag a Telegram trade's SL line and its NEXT target line on
// the option chart (or their spot mirrors). Asked what should happen, he chose:
// the dragged SL becomes the stop and the ladder carries on from there, and the
// target line is the next TP of the ladder (TP1, then TP2, then TP3), which the
// drag moves. So a drag no longer hands the trade over — that remains only for
// the TP & SL editor, which re-arms the whole rule (signalNoteManualRearm).
// The ladder only ever RAISES a stop, so a stop he has put above the next rung
// is kept when that rung is reached, and a lower one is lifted as before.
function managedTrade(tradingsymbol: string): { id: number; t: any; st: LadderState } | null {
  if (!D) return null;
  for (const [id, st] of openTrades) {
    const t = tradeRow(id);
    if (t?.tradingsymbol === tradingsymbol && t.mode === 'LIVE' && t.status === 'OPEN') return { id, t, st };
  }
  return null;
}
/** What the chart should draw for a managed trade: the live SL and the next target. */
export function signalManagedLevels(tradingsymbol: string) {
  const m = managedTrade(tradingsymbol);
  if (!m) return null;
  const idx = m.st.stage < 3 ? m.st.stage : null;          // 0 → TP1, 1 → TP2, 2 → TP3, null after TP3
  // double rules: after TP3 the line on the chart is the 2 × entry target (shown as TARGET)
  const after3 = m.st.rules === 'double' ? (m.st.target ?? null) : null;
  return { id: m.id, sl: m.st.sl, nextTp: idx == null ? after3 : (m.st.tps as number[])[idx], tpIndex: idx == null ? null : idx + 1,
    stage: m.st.stage, trailing: m.st.decision === 'KEEP' && !m.st.trailOff, trailOff: !!m.st.trailOff, source: tradeCallSource(m.t.call_id) };
}
const tradeCallSource = (callId: number) => {
  try { return (D.db.prepare('SELECT source FROM signal_calls WHERE id = ?').get(callId) as any)?.source || 'telegram'; } catch { return 'telegram'; }
};
async function setManagedLevels(tradingsymbol: string, b: { sl?: any; tp?: any }) {
  const m = managedTrade(tradingsymbol);
  if (!m) return { ok: false, error: 'This trade is not being managed by Telegram Auto-Trade.' };
  const ltp = await priceOf(m.t.token, m.t.exchange, m.t.tradingsymbol);
  const st = openTrades.get(m.id);                         // re-read: a tick may have moved it while we waited
  if (!st) return { ok: false, error: 'That trade has just closed.' };
  const said: string[] = [];
  if (b.sl !== undefined && b.sl !== null) {
    const sl = r2(tick05(Number(b.sl) + 0.025));
    if (!(sl > 0)) return { ok: false, error: 'Bad SL.' };
    if (ltp != null && sl >= ltp) return { ok: false, error: `SL must be below the current price (${ltp}).` };
    // The entry is a wall until TP1 (Martin, 30 Oct): the ladder itself moves the
    // stop to the entry at TP1; before that a drag may not put it above.
    if (st.stage < 1 && sl > st.entry) return { ok: false, error: `SL can't be above your entry (${st.entry}) until TP1 is hit.` };
    const nextTp = st.stage < 3 ? (st.tps as number[])[st.stage] : null;
    if (nextTp != null && sl >= nextTp) return { ok: false, error: `SL must be below the next target (${nextTp}).` };
    st.sl = sl;
    said.push(`SL → ${rs(sl)}`);
  }
  if (b.tp !== undefined && b.tp !== null) {
    if (st.stage >= 3) return { ok: false, error: st.rules === 'double'
      ? `TP3 has been reached — the target is now 2× entry (${st.target}), which does not move.`
      : 'TP3 has been reached — the stop now trails by itself; there is no target left to move.' };
    const i = st.stage, tp = r2(tick05(Number(b.tp) + 0.025));
    const floor = Math.max(st.sl, i === 0 ? st.entry : (st.tps as number[])[i - 1]);
    if (!(tp > floor)) return { ok: false, error: `TP${i + 1} must be above ${i === 0 ? 'the entry' : `TP${i}`} and the SL (${r2(floor)}).` };
    if (i < 2 && tp >= (st.tps as number[])[i + 1]) return { ok: false, error: `TP${i + 1} must stay below TP${i + 2} (${(st.tps as number[])[i + 1]}).` };
    if (ltp != null && tp <= ltp) return { ok: false, error: `TP${i + 1} must be above the current price (${ltp}).` };
    (st.tps as number[])[i] = tp;
    said.push(`TP${i + 1} → ${rs(tp)}`);
  }
  if (!said.length) return { ok: false, error: 'Nothing to change.' };
  saveLadder(m.id, st);
  D.setRuleSl(tradingsymbol, st.sl);
  void notify(`✋ ${tradingsymbol}: you moved ${said.join(', ')} on the chart. The ladder carries on from there${st.stage < 3 ? ` (next: TP${st.stage + 1} ${rs((st.tps as number[])[st.stage])})` : ''}.`,
    [{ text: '🚪 Exit now', data: `exit:${m.id}` }]);
  return { ok: true, ...signalManagedLevels(tradingsymbol) };
}

export function signalNoteManualRearm(tradingsymbol: string) {
  if (!D) return;
  for (const [id, st] of openTrades) {
    const t = tradeRow(id);
    if (t?.tradingsymbol === tradingsymbol && t.mode === 'LIVE') {
      // In the first 15 s this is the chart's automatic -10%/+20% default
      // landing just after the fill (it arms any position it sees with no rule),
      // not Martin. The message's SL wins: re-arm it.
      if (Date.now() - t.entry_at < 15000) {
        D.armRule({ tradingsymbol, exchange: t.exchange, qty: t.qty, entry: t.entry, sl: st.sl,
          tp: st.rules === 'double' ? st.target! : st.tps[2], tpOn: st.rules === 'double' && !st.trailOff, token: t.token });
        logEvent(`${tradingsymbol}: the chart's default SL/TP arrived just after the fill — replaced with the message's SL ${st.sl}`);
        continue;
      }
      D.db.prepare("UPDATE signal_trades SET status='MANUAL', updated_at=? WHERE id=?").run(Date.now(), id);
      openTrades.delete(id);
      void notify(`✋ You changed the SL/TP of ${tradingsymbol} on the chart — the app has stopped moving its stop. Your chart levels are in charge now (15:15 square-off still applies).`);
    }
  }
}

// ---------- the trailing SL switch on an open trade (27 Nov 2026) ----------
// Off: the ladder stops moving the stop and he moves the SL line himself; the
// TP lines, TP1's half, the 2 × entry exit and the square-off are unchanged.
// On again: the stop catches up with the targets already reached (upwards only).
// No PIN, like Exit and the chart drags: it only ever concerns a trade already open.
function trailButton(id: number, st: LadderState) {
  return st.trailOff ? { text: '📈 Trailing SL on', data: `trail:${id}` } : { text: '✋ Trailing SL off', data: `trail:${id}` };
}
async function setTrail(id: number, on: boolean): Promise<{ ok: boolean; error?: string; message?: string; trailOff?: boolean }> {
  const st = openTrades.get(id), t = tradeRow(id);
  if (!st || !t || t.status !== 'OPEN') return { ok: false, error: 'That trade is not open (or the chart has taken it over).' };
  if (!!st.trailOff === !on) return { ok: true, message: on ? 'Trailing SL is already on.' : 'Trailing SL is already off.', trailOff: !!st.trailOff };
  const acts = setTrailing(st, on);
  saveLadder(id, st);
  logEvent(`${t.tradingsymbol}: trailing SL switched ${on ? 'ON' : 'OFF'}`);
  // The 2 × entry sale goes with the switch (30 Nov 2026): off with it, back on with it.
  if (t.mode === 'LIVE' && st.rules === 'double') { try { D.setRuleTpOn?.(t.tradingsymbol, on); } catch { } }
  // A catch-up raise reaches the exit engine before any message goes out.
  await applyLadder(id, acts);
  await notify(on
    ? `📈 Trailing SL is ON for ${t.tradingsymbol}.${acts.length ? '' : ` SL ${rs(st.sl)}.`}`
    : heldForHim(st)
      ? `✋ Trailing SL is OFF for ${t.tradingsymbol} (NRML). The app will not sell it: no half at TP1, nothing at 2× entry, no ${settings.squareOff} square-off. It stays open until its SL ${rs(st.sl)} is hit (move the SL line yourself) or you sell it.`
      : `✋ Trailing SL is OFF for ${t.tradingsymbol} (MIS). The SL stays at ${rs(st.sl)} — move the SL line on the chart yourself. Nothing is sold at 2× entry. The ${settings.squareOff} square-off still applies to MIS.`,
    [{ text: '🚪 Exit now', data: `exit:${id}` }, trailButton(id, st)]);
  return { ok: true, message: on ? `Trailing SL on — SL ${rs(st.sl)}` : `Trailing SL off — SL stays at ${rs(st.sl)}`, trailOff: !!st.trailOff };
}

async function keep(id: number) {
  const st = openTrades.get(id);
  if (!st) return 'That trade is no longer open.';
  if (st.stage < 3) return 'TP3 has not been reached yet.';
  if (st.rules === 'double') return 'Not used for channel trades: the SL sits at TP1 after TP3 and everything is sold at 2× entry.';
  if (st.decision === 'KEEP') return 'Already trailing.';
  const acts = keepTrailing(st);
  saveLadder(id, st);
  await notify(`📈 Keeping ${tradeRow(id).tradingsymbol} — SL trails up in steps of ${rs(st.tps[2] - st.tps[1])} above TP3. Now SL ${rs(st.sl)}.`);
  await applyLadder(id, acts);
  return 'Keeping it — trailing.';
}

// ---------- bot polling (buttons, /start) ----------
let botOffset = 0;
let botUser: string | null = null;
async function botLoop() {
  for (;;) {
    if (!BOT()) { await new Promise(r => setTimeout(r, 30000)); continue; }
    if (!botUser) { const me = await botCall('getMe', {}); botUser = me?.ok ? me.result.username : null; }
    const r = await botCall('getUpdates', { offset: botOffset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
    if (!r?.ok) { await new Promise(res => setTimeout(res, 5000)); continue; }
    for (const u of r.result || []) {
      botOffset = u.update_id + 1;
      try { await onBotUpdate(u); } catch (e: any) { console.error('[signals] bot update', e?.message || e); }
    }
  }
}
async function onBotUpdate(u: any) {
  const owner = getKV('signals_owner_id');
  const from = String(u.message?.from?.id || u.callback_query?.from?.id || '');
  // Only Martin's own Telegram account (learned at login) may use the bot.
  if (!owner || from !== String(owner)) {
    if (u.message) await botCall('sendMessage', { chat_id: u.message.chat.id, text: owner ? 'This bot is private.' : 'Log in to Telegram on the app\'s Signals page first, then press Start again.' });
    if (u.callback_query) await botCall('answerCallbackQuery', { callback_query_id: u.callback_query.id, text: 'Not allowed' });
    return;
  }
  if (u.message) {
    setKV('signals_bot_chat', u.message.chat.id);
    await botCall('sendMessage', { chat_id: u.message.chat.id, text: `✅ Linked. NIFTY app alerts will come here.\nAuto-trade is ${settings.mode}${settings.channelTitle ? ` on "${settings.channelTitle}"` : ''}.` });
    return;
  }
  const q = u.callback_query;
  const [act, idS] = String(q.data || '').split(':');
  const id = Number(idS);
  let answer = '…';
  if (act === 'exit') { const r = await closeTrade(id, 'Exit button (Telegram)'); answer = r.ok ? 'Exiting…' : (r.error || 'failed'); }
  else if (act === 'keep') answer = await keep(id);
  else if (act === 'trail') { const st = openTrades.get(id); const r = await setTrail(id, !!st?.trailOff); answer = r.ok ? (r.message || 'Done') : (r.error || 'failed'); }
  else if (act === 'take' || act === 'pass') { const r = await answerAsk(id, act === 'take', 'Telegram'); answer = (r.ok ? r.message : r.error) || (r.ok ? 'Done' : 'failed'); }
  else if (act === 'cancel') {
    const c: any = D.db.prepare("SELECT status FROM signal_calls WHERE id = ? AND source = 'manual'").get(id);
    if (c?.status === 'WATCHING') { await skip(id, 'cancelled by you'); answer = 'Order cancelled.'; }
    else answer = c?.status === 'ENTERED' ? 'Already bought — use Exit.' : 'Not waiting any more.';
  }
  else {
    for (const fn of buttonListeners) {
      try { const r = await fn(act, id); if (r) { answer = r; break; } } catch (e: any) { answer = e?.message || 'failed'; }
    }
  }
  await botCall('answerCallbackQuery', { callback_query_id: q.id, text: answer });
}

// ---------- HTTP API ----------
function pinOk(given: any): boolean {
  const want = String(process.env.SIGNALS_PIN || '');
  if (!want) return false;
  const a = Buffer.from(String(given ?? '')), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const needPin = (req: any, res: any) => {
  if (!process.env.SIGNALS_PIN) { res.status(403).json({ ok: false, error: 'Set SIGNALS_PIN in Railway first.' }); return false; }
  if (!pinOk(req.body?.pin)) { res.status(401).json({ ok: false, error: 'Wrong PIN.' }); return false; }
  return true;
};

export function registerSignalTrader(app: any, deps: SignalDeps) {
  D = deps;
  initTables();
  loadSettings();
  loadOpenTrades();
  deps.refreshSubscriptions();
  const json = express.json({ limit: '20kb' });

  app.get('/api/signals/status', (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const day = istParts().date;
    const calls = D.db.prepare('SELECT * FROM signal_calls WHERE day = ? ORDER BY id DESC').all(day);
    const trades = D.db.prepare("SELECT * FROM signal_trades WHERE day = ? OR status IN ('OPEN','MANUAL','CLOSING') ORDER BY id DESC").all(day)
      .map((t: any) => ({ ...t, ladder: (() => { try { return JSON.parse(t.ladder); } catch { return null; } })() }));
    const events = D.db.prepare('SELECT at, text FROM signal_events WHERE day = ? ORDER BY id DESC LIMIT 60').all(day);
    res.json({
      settings, pinConfigured: !!process.env.SIGNALS_PIN, broker: D?.broker?.() || 'kite', dhanHold: heldOnDhan(),
      telegram: { apiConfigured: !!apiCreds(), status: tgStatus, loggedIn: tgLoggedIn, me: tgMe?.name || null, awaitingCode: !!pendingLogin,
        channelOpen: !!channelEntity, channelOpenedAt: channelResolvedAt || null, lastUpdateAt: lastUpdateAt || null, lastChannelPushAt: lastChannelPushAt || null },
      bot: { configured: !!BOT(), username: botUser, linked: !!getKV('signals_bot_chat') },
      tradesToday: tradesToday(), calls, trades, events, recentMessages: recentMsgs.slice(0, 15),
      kite: { loggedInToday: (() => { try { return D.kiteLoggedInToday(); } catch { return false; } })() },
    });
  });

  app.post('/api/signals/settings', json, (req: any, res: any) => {
    const b = req.body || {};
    // Switching OFF needs no PIN: anyone must be able to stop it.
    if (b.mode === 'OFF' && Object.keys(b).every(k => k === 'mode' || k === 'pin')) {
      settings.mode = 'OFF'; saveSettings(); logEvent('auto-trade switched OFF'); return res.json({ ok: true, settings });
    }
    if (!needPin(req, res)) return;
    const num = (v: any, lo: number, hi: number, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
    if (b.mode && ['OFF', 'PRACTICE', 'LIVE'].includes(b.mode)) {
      if (b.mode !== 'OFF' && !settings.channelId) return res.json({ ok: false, error: 'Pick the channel first.' });
      settings.mode = b.mode;
      if (b.mode === 'LIVE') settings.liveBroker = D?.broker?.() || 'kite';
    }
    if (b.lots !== undefined) settings.lots = String(b.lots).toUpperCase() === 'MAX' ? 'MAX' : Math.round(num(b.lots, 1, 25, settings.lots === 'MAX' ? 1 : settings.lots));
    if (b.maxLotsCap !== undefined) settings.maxLotsCap = Math.round(num(b.maxLotsCap, 1, 25, settings.maxLotsCap));
    if (b.maxTrades !== undefined) settings.maxTrades = Math.round(num(b.maxTrades, 1, 10, settings.maxTrades));
    if (b.allowAbove !== undefined) settings.allowAbove = num(b.allowAbove, 0, 20, settings.allowAbove);
    if (b.waitMin !== undefined) settings.waitMin = num(b.waitMin, 0, 60, settings.waitMin);
    if (typeof b.lastEntry === 'string' && /^\d{2}:\d{2}$/.test(b.lastEntry)) settings.lastEntry = b.lastEntry;
    if (typeof b.squareOff === 'string' && /^\d{2}:\d{2}$/.test(b.squareOff)) settings.squareOff = b.squareOff;
    if (b.trailSl !== undefined) settings.trailSl = b.trailSl !== false && b.trailSl !== 'false';
    if (b.product === 'NRML' || b.product === 'MIS') settings.product = b.product;
    saveSettings();
    logEvent(`settings: ${settings.mode}, ${settings.lots === 'MAX' ? `MAX lots (cap ${settings.maxLotsCap})` : `${settings.lots} lot`}, max ${settings.maxTrades}/day, +${settings.allowAbove} above range, wait ${settings.waitMin} min, trailing SL ${settings.trailSl === false ? 'off' : 'on'} for new trades, ${tradeProduct()}`);
    res.json({ ok: true, settings });
  });

  app.post('/api/signals/tg/send-code', json, async (req: any, res: any) => {
    if (!needPin(req, res)) return;
    try {
      await tgConnect();
      if (!tg) return res.json({ ok: false, error: tgStatus });
      const phone = String(req.body?.phone || '').replace(/[^\d+]/g, '');
      if (!/^\+\d{8,15}$/.test(phone)) return res.json({ ok: false, error: 'Enter the phone number with country code, e.g. +971…' });
      const r = await tg.sendCode(apiCreds()!, phone);
      pendingLogin = { phone, hash: r.phoneCodeHash };
      res.json({ ok: true, viaApp: r.isCodeViaApp });
    } catch (e: any) { res.json({ ok: false, error: e?.errorMessage || e?.message || String(e) }); }
  });

  app.post('/api/signals/tg/sign-in', json, async (req: any, res: any) => {
    if (!needPin(req, res)) return;
    if (!tg || !pendingLogin) return res.json({ ok: false, error: 'Request a code first.' });
    const code = String(req.body?.code || '').replace(/\D/g, '');
    const pw = String(req.body?.password || '');
    try {
      try {
        await tg.invoke(new Api.auth.SignIn({ phoneNumber: pendingLogin.phone, phoneCodeHash: pendingLogin.hash, phoneCode: code }));
      } catch (e: any) {
        if (e?.errorMessage !== 'SESSION_PASSWORD_NEEDED') throw e;
        if (!pw) return res.json({ ok: false, needPassword: true, error: 'Your Telegram has a 2-step password — enter it too.' });
        const info = await tg.invoke(new Api.account.GetPassword());
        await tg.invoke(new Api.auth.CheckPassword({ password: await tgPassword.computeCheck(info, pw) }));
      }
      setKV('signals_tg_session', (tg.session as any).save());
      pendingLogin = null; tgLoggedIn = true; tgStatus = 'connected';
      await afterLogin();
      logEvent(`Telegram logged in as ${tgMe?.name}`);
      res.json({ ok: true, me: tgMe?.name });
    } catch (e: any) { res.json({ ok: false, error: e?.errorMessage || e?.message || String(e) }); }
  });

  app.post('/api/signals/tg/logout', json, async (req: any, res: any) => {
    if (!needPin(req, res)) return;
    settings.mode = 'OFF'; saveSettings();
    try { if (tg && tgLoggedIn) await tg.invoke(new Api.auth.LogOut()); } catch { }
    try { await tg?.disconnect(); } catch { }
    tg = null; tgLoggedIn = false; tgMe = null; channelEntity = null; handlerAdded = false; tgStatus = 'logged out';
    setKV('signals_tg_session', ''); setKV('signals_owner_id', null);
    logEvent('Telegram logged out; auto-trade OFF');
    res.json({ ok: true });
  });

  app.post('/api/signals/tg/channels', json, async (req: any, res: any) => {
    if (!needPin(req, res)) return;
    if (!tg || !tgLoggedIn) return res.json({ ok: false, error: 'Log in to Telegram first.' });
    try {
      const ds: any[] = await tg.getDialogs({ limit: 300 });
      const list = ds.filter(d => d.isChannel || d.isGroup).map(d => ({ id: String(d.entity?.id), title: d.title, broadcast: !!d.entity?.broadcast }));
      res.json({ ok: true, channels: list });
    } catch (e: any) { res.json({ ok: false, error: e?.message || String(e) }); }
  });

  app.post('/api/signals/channel', json, async (req: any, res: any) => {
    if (!needPin(req, res)) return;
    const id = String(req.body?.id || ''), title = String(req.body?.title || '').slice(0, 120);
    if (!/^\d+$/.test(id)) return res.json({ ok: false, error: 'Bad channel id' });
    settings.channelId = id; settings.channelTitle = title; saveSettings();
    await resolveChannel();
    logEvent(`channel set: ${title}`);
    res.json({ ok: true, settings });
  });

  app.post('/api/signals/exit', json, async (req: any, res: any) => {
    const r = await closeTrade(Number(req.body?.id), 'Exit button (app)');
    res.json(r);
  });
  // Chart drags on a managed trade (Quick Trade on): move the SL or the next TP.
  app.post('/api/signals/levels', json, async (req: any, res: any) => {
    try { res.json(await setManagedLevels(String(req.body?.tradingsymbol || ''), { sl: req.body?.sl, tp: req.body?.tp })); }
    catch (e: any) { res.json({ ok: false, error: e?.message || String(e) }); }
  });
  app.post('/api/signals/trail', json, async (req: any, res: any) => {
    try { res.json(await setTrail(Number(req.body?.id), req.body?.on !== false && req.body?.on !== 'false')); }
    catch (e: any) { res.json({ ok: false, error: e?.message || String(e) }); }
  });
  app.post('/api/signals/keep', json, async (req: any, res: any) => {
    res.json({ ok: true, message: await keep(Number(req.body?.id)) });
  });
  // ---------- ASKED, NOT TAKEN: what the app's pop-up reads and answers ----------
  // No PIN, as My Order has none: the PIN guards switching automatic trading
  // on, and this is one order he taps for himself.
  app.get('/api/signals/ask', async (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rows = D.db.prepare("SELECT * FROM signal_calls WHERE status='ASKING' AND ask_until > ? ORDER BY id").all(Date.now()) as any[];
      const kc = D.getKiteClient();
      const asks = [];
      for (const c of rows) asks.push({
        id: c.id, underlying: c.underlying, strike: c.strike, optionType: c.option_type, expiry: c.expiry, tradingsymbol: c.tradingsymbol,
        entryLow: c.entry_low, entryHigh: c.entry_high, sl: c.sl, tps: [c.tp1, c.tp2, c.tp3], cap: r2(c.entry_high + settings.allowAbove),
        ltp: c.token ? await askPrice(c) : null, askedAt: c.updated_at, askUntil: c.ask_until,
        lots: settings.lots, maxLotsCap: settings.maxLotsCap, lotSize: c.lot_size, product: tradeProduct(),
      });
      res.json({ ok: true, now: Date.now(), asks, channel: settings.channelTitle, broker: brokerName(), brokerLoggedIn: !!(kc && kc.access_token) });
    } catch (e: any) { res.json({ ok: false, error: e?.message || String(e), asks: [] }); }
  });
  app.post('/api/signals/ask', json, async (req: any, res: any) => {
    try { res.json(await answerAsk(Number(req.body?.id), req.body?.take === true, 'app')); }
    catch (e: any) { res.json({ ok: false, error: e?.message || String(e) }); }
  });
  // ---------- MY ORDER (Martin's own entry / SL / TP1-3, taken when triggered) ----------
  const resolveOpt = async (u: any, strike: any, type: any) => {
    const und = String(u || '').toUpperCase() === 'SENSEX' ? 'SENSEX' : 'NIFTY';
    const k = Math.round(Number(strike)), ot = String(type || '').toUpperCase() === 'PE' ? 'PE' : 'CE';
    if (!(k > 0)) return { error: 'Enter the strike price.' };
    const kc = D.getKiteClient();
    if (!kc || !kc.access_token) return { error: 'Zerodha is not logged in today.' };
    const opt = await D.findOption(und, k, ot, istParts().date).catch(() => null);
    if (!opt) return { error: `${und} ${k} ${ot} is not listed (check the strike).` };
    const ltp = await priceOf(opt.instrument_token, opt.exchange, opt.tradingsymbol);
    return { und, strike: k, type: ot, opt, ltp };
  };
  app.get('/api/signals/manual/preview', async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const r: any = await resolveOpt(req.query.u, req.query.strike, req.query.type);
      if (r.error) return res.json({ ok: false, error: r.error });
      const fresh = !previewTokens.has(r.opt.instrument_token) && !watchTokens.has(r.opt.instrument_token);
      previewTokens.set(r.opt.instrument_token, Date.now());                 // live price while the form is open
      if (fresh) D.refreshSubscriptions();
      res.json({ ok: true, tradingsymbol: r.opt.tradingsymbol, expiry: r.opt.expiry, lotSize: r.opt.lot_size, ltp: r.ltp });
    } catch (e: any) { res.json({ ok: false, error: e?.message || String(e) }); }
  });
  app.get('/api/signals/manual', (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const rows = D.db.prepare(`SELECT c.*, t.status AS trade_status, t.entry AS fill, t.exit_price, t.pnl, t.id AS trade_id
      FROM signal_calls c LEFT JOIN signal_trades t ON t.call_id = c.id
      WHERE c.source = 'manual' AND c.day = ? ORDER BY c.id DESC`).all(istParts().date);
    res.json({ ok: true, orders: rows, allowAbove: settings.allowAbove, lastEntry: settings.lastEntry });
  });
  app.post('/api/signals/manual', json, async (req: any, res: any) => {
    try {
      const b = req.body || {};
      const r: any = await resolveOpt(b.underlying, b.strike, b.optionType);
      if (r.error) return res.json({ ok: false, error: r.error });
      const entry = Number(b.entry), sl = Number(b.sl), tps = [Number(b.tp1), Number(b.tp2), Number(b.tp3)] as [number, number, number];
      if (![entry, sl, ...tps].every(x => Number.isFinite(x) && x > 0)) return res.json({ ok: false, error: 'Fill in entry, SL, TP1, TP2 and TP3.' });
      const bad = validateSetup({ underlying: r.und, strike: r.strike, optionType: r.type, entryLow: entry, entryHigh: entry }, { tps, sl });
      if (bad) return res.json({ ok: false, error: bad });
      if (istParts().mins > hm(settings.lastEntry)) return res.json({ ok: false, error: `It is past the last entry time (${settings.lastEntry}).` });
      if (r.ltp == null) return res.json({ ok: false, error: 'No live price for this option yet — try again in a moment.' });
      // Arming before the guard's start time is fine (it can fire after); a day
      // already at its trade or loss limit is refused now rather than at fill time.
      if (D.guardEntryBlock) { const g = await D.guardEntryBlock({ ignoreTime: true }); if (g) return res.json({ ok: false, error: g, guard: true }); }
      const busy = D.db.prepare(`SELECT 1 FROM signal_calls c LEFT JOIN signal_trades t ON t.call_id = c.id
        WHERE c.tradingsymbol = ? AND (c.status IN ('WATCHING','ORDERED') OR t.status IN ('OPEN','MANUAL','CLOSING'))`).get(r.opt.tradingsymbol);
      if (busy) return res.json({ ok: false, error: `${r.opt.tradingsymbol} already has an order or open trade here.` });
      const lotsReq = String(b.lots).toUpperCase() === 'MAX' ? 'MAX' : String(Math.max(1, Math.min(25, Math.round(Number(b.lots) || 1))));
      const dir = r.ltp < entry ? 'up' : 'down';
      const now = Date.now();
      const ins = D.db.prepare(`INSERT INTO signal_calls (chat_id, msg_id, day, received_at, raw, underlying, strike, option_type, entry_low, entry_high,
        sl, tp1, tp2, tp3, tradingsymbol, exchange, token, lot_size, expiry, status, reason, mode, watch_until, updated_at, source, trigger_dir, lots_req)
        VALUES ('manual', ?, ?, ?, 'my order', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WATCHING', NULL, 'LIVE', ?, ?, 'manual', ?, ?)`)
        .run(-now, istParts().date, now, r.und, r.strike, r.type, entry, entry, sl, tps[0], tps[1], tps[2],
          r.opt.tradingsymbol, r.opt.exchange, r.opt.instrument_token, r.opt.lot_size, r.opt.expiry, now + 24 * 3600e3, now, dir, lotsReq);
      const id = Number(ins.lastInsertRowid);
      watchTokens.add(r.opt.instrument_token); D.refreshSubscriptions();
      watchingTokens.set(r.opt.instrument_token, [...(watchingTokens.get(r.opt.instrument_token) || []), id]);
      const c: any = D.db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(id);
      presize(c);
      const how = dir === 'up' ? `when it RISES to ${entry} (now ${r.ltp})` : `when it FALLS to ${entry} (now ${r.ltp})`;
      await notify(`🧾 MY ORDER armed: BUY ${r.und} ${r.strike} ${r.type} (${r.opt.expiry}) ${lotsReq === 'MAX' ? 'max lots' : `${lotsReq} lot${lotsReq === '1' ? '' : 's'}`}\nBuys ${how}, limit ${r2(entry + settings.allowAbove)}\nSL ${rs(sl)} · TP1 ${rs(tps[0])} · TP2 ${rs(tps[1])} · TP3 ${rs(tps[2])}`,
        [{ text: '✖ Cancel order', data: `cancel:${id}` }]);
      await checkWatching(id);                       // the level may already be met
      res.json({ ok: true, id, direction: dir, ltp: r.ltp, tradingsymbol: r.opt.tradingsymbol });
    } catch (e: any) { res.json({ ok: false, error: e?.message || String(e) }); }
  });
  app.post('/api/signals/manual/cancel', json, async (req: any, res: any) => {
    const id = Number(req.body?.id);
    const c: any = D.db.prepare("SELECT * FROM signal_calls WHERE id = ? AND source = 'manual'").get(id);
    if (!c) return res.json({ ok: false, error: 'No such order.' });
    if (c.status !== 'WATCHING') return res.json({ ok: false, error: c.status === 'ENTERED' ? 'Already bought — use Exit on the trade.' : 'Not waiting any more.' });
    await skip(id, 'cancelled by you');
    res.json({ ok: true });
  });

  app.post('/api/signals/test-alert', json, async (req: any, res: any) => {
    if (!needPin(req, res)) return;
    await notify('🔔 Test alert from your NIFTY app. Buttons and trade alerts will arrive here.');
    res.json({ ok: true, linked: !!getKV('signals_bot_chat') });
  });

  // background
  lastConnectTry = Date.now();
  void tgConnect().catch((e: any) => { tgStatus = `error: ${e?.message || e}`; console.error('[signals] connect', e); });
  void botLoop();
  setInterval(() => { void housekeeping().catch(e => console.error('[signals] housekeeping', e)); }, 1000);
  setInterval(() => { void pollChannel(); }, 3000);
  setInterval(() => { void reconcileLive().catch(() => { }); }, 5000);
  console.log('[signals] registered: /api/signals/*');
}

// exported for the end-to-end test harness
// ---------- SECOND ACCOUNT HOOKS (26 Oct 2026) ----------
// Martin's wife's Zerodha account follows the channel's calls (server/family_trader.ts).
// These hooks only HAND OUT what this engine already has — a complete call, the
// timing settings, the clock, the alert channel, the PIN check, and bot buttons it
// does not itself use. Nothing here changes how Martin's own calls are traded:
// listeners run on the next turn of the event loop, after Martin's path has started,
// and any error inside one is caught and logged here.
const callListeners: ((callId: number) => void | Promise<void>)[] = [];
const buttonListeners: ((act: string, id: number) => Promise<string | null>)[] = [];
function emitCall(callId: number) {
  for (const fn of callListeners) {
    setImmediate(() => {
      try { void Promise.resolve(fn(callId)).catch((e: any) => console.error('[signals] call listener', e?.message || e)); }
      catch (e: any) { console.error('[signals] call listener', e?.message || e); }
    });
  }
}
export function onSignalCall(fn: (callId: number) => void | Promise<void>) { callListeners.push(fn); }
export function onSignalButton(fn: (act: string, id: number) => Promise<string | null>) { buttonListeners.push(fn); }
export function signalTiming() { return { allowAbove: settings.allowAbove, waitMin: settings.waitMin, lastEntry: settings.lastEntry, squareOff: settings.squareOff, channelTitle: settings.channelTitle }; }
export function signalNowMs() { return Date.now() + clockOffsetMs; }
/** The logged-in Telegram client, shared with the H levels reader (13 Dec 2026),
 *  which reads a second channel with the same login. null when not logged in. */
export function signalTgClient(): TelegramClient | null { return tg && tgLoggedIn ? tg : null; }
export function signalNotify(text: string, buttons?: { text: string; data?: string; url?: string }[]) { return notify(text, buttons); }
export function signalPinOk(given: any) { return pinOk(given); }

export const __test = {
  handleMessage, housekeeping, reconcileLive, closeTrade, keep, onBotUpdate, setManagedLevels, answerAsk,
  get settings() { return settings; }, setSettings(s: Partial<Settings>) { settings = { ...settings, ...s }; },
  setClockOffset(ms: number) { clockOffsetMs = ms; }, clearPriceCache() { lastRestAt.clear(); restLtp.clear(); }, setOwner(id: string) { setKV('signals_owner_id', id); },
};
