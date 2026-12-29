import fs from "node:fs";
import express from "express";
import path from "path";
import axios from 'axios';
import { placeExitToFill, type ExitResult } from "./server/exit_order";
import { createServer as createViteServer } from "vite";
import { WebSocketServer } from 'ws';
import * as http from 'http';
import * as zlib from 'zlib';
import cron from 'node-cron';
import Database from 'better-sqlite3';
import { generateSimulatedChain } from './server/simulate_data';
import { computeAnalytics } from './server/analytics_engine';
import { getTechnicalAnalysis, kiteDiagnostics, taFreshness } from './server/technical_analysis';
import { historyTailStats } from './server/history_tail';
import { kiteQueueStats } from './server/kite_queue';
import { sliceTa } from './src/lib/taDelta';
import { getKiteClient, getKiteUserId, generateSession, getLiveOptionChain, getKiteLoginUrl, searchInstruments, clearInstrumentsCache, getKiteReportData, getIndexFuturesTokens, getBseIndexToken, getOptionToken, getContractInfo, getOrderMargin, resolveOptionContract, getGiftNiftyInstrument, getNfoInstruments, findNearestExpiryOption } from './server/kite_service';
import { getHistoricalAnalytics } from './server/analytics_service';
import { runRsiBacktest } from './server/rsi_backtest';
import { getLiveSignal, runOptionConfirmBacktest, getAlertSignal } from './server/option_rsi';
import { ivAndDelta, bsThetaPerDay, impliedVol, bsPrice, bsDelta } from './server/options_math';
import { createTrailState, onPremiumTick, onSpotClose5m, onSpotClose1m, type TrailState, type TrailAction } from './server/trail_engine';
import { fetchLatestFlow, fetchHistoryMirror, fetchTrendlyneFlow, explain as explainFlow, type FlowDay } from './server/institutional_flow';
import { getGammaBlast } from './server/gamma_blast';
import { getPremiumPulse, getPremiumPulseBias } from './server/premium_pulse';
import { getFiiData, getCashFiiDii, warmFiiData } from './server/fii_service';
import { getFuturesHeatmap, warmHeatmapMembers } from './server/futures_heatmap';
import { registerGapScorecard, toISTString } from './server/gap_scorecard';
import { registerCalendar, isNseHoliday as calIsNseHoliday, holidayName } from './server/calendar_service';
import { registerMarketSnapshot } from './server/market_snapshot';
import { registerEquityDepth, registerFundamentalsNotify } from './server/equity_depth';
import { registerBias, getTodayBias } from './server/bias';
import { registerMorningBias } from './server/bias_morning';
import { registerBiasAi, askBiasAi, effectiveBiasAi } from './server/bias_ai';
import { candlesToday } from './server/reversal_watch';
import { guardIndicatorDoc, withHistory } from './server/indicator_doc';
import { registerSetupAlerts, pushSetupAlert } from './server/setup_alerts';
import { registerBreakCheck } from './server/break_check';
import { registerAppLock, internalHeaders } from './server/app_lock';
import { buildMarketSnapshot } from './server/market_snapshot';
// "Check bias" (on-demand Claude note). A CommonJS module: imported the ESM way
// its README gives, which works under both tsx (dev) and the esbuild bundle.
import biasCheck from './server/bias.cjs';
const { createBiasRouter } = biasCheck as any;
import { registerTriggers, armedTriggerTokens, onTickForTriggers, setTriggerGuard } from './server/triggers';
// Telegram channel calls → automatic 1-lot entries with the message's SL (23 Oct 2026).
import { registerReversalWatch } from './server/reversal_watch';
import { registerDhan, dhanConfigured } from './server/dhan_service';
import { buildDhanOrder, instrumentByKey } from './server/dhan_kite_adapter';
import { activeBroker, getDhanKite, startDhanTrial, endDhanTrial } from './server/kite_service';
import { registerChartRef, resolveChartRef } from './server/chart_ref';
import { lastUs30Source } from './server/us30';
import { registerTradeGuard, guardEntryBlock, guardOrderBlock, setGuardExempt } from './server/trade_guard';
import { registerJodi, jodiTokens, jodiOnTick, jodiManages, jodiExempt } from './server/jodi';
import { registerHLevelsFeed } from './server/h_levels_feed';
import { registerSignalTrader, signalOnTick, signalTokens, signalNoteManualRearm, signalManages, signalManagedLevels, signalNotify, signalPinOk } from './server/signal_trader';
import { registerDataBackup } from './server/data_backup';
import { startKiteWarmer } from './server/kite_keepalive';
import { isTradingDay as isTradingDayIst } from './server/calendar_service';
import { registerFamilyTrader, familyOnTick, familyTokens } from './server/family_trader';
import { currentLeg, needsLegAverage, closedLegs, legForRow } from './server/leg_average';
import { entryWallError } from './server/entry_wall';
import { registerResearchExport } from './server/research_export';
import { registerGoldenSweep } from './server/golden_sweep';
import { registerExpirySkew } from './server/expiry_skew';
import { registerFutRecorder } from './server/fut_recorder';
import { initTradeCharges, chargesForOrders, allocateRow, captureCapital, journalAccounts, ratesInfo, parseDetail, istDay as journalDay, type ExecOrder } from './server/trade_charges';
import { registerLatencyDiag, noteServerTick } from './server/latency_diag';
import { registerLeverage } from './server/leverage';
import { GAP_CONFIG } from './server/config/gapScorecard';
import { evaluateQuantSignals } from './server/quant_engine';
import { generateGamePlan } from './server/game_plan_service';

import { getLiveNews, rateLimitMiddleware, currentAIStatus } from './server/news_service';
import { startTicker, setSubscriptions, isTickerConnected, getLatestTick, currentTickerKind } from './server/ticker_service';
import { setDeltaFuturesToken, getDeltaFuturesToken, onFuturesTick, getDeltaSnapshot } from './server/delta_tracker';

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

const KITE_DATA_DIR = process.env.KITE_DATA_DIR || '.';
const db = new Database(`${KITE_DATA_DIR}/kite_session.db`);
// Premium-based auto-exit rules: the draggable SL/TP lines on the traded
// option's chart. One rule per symbol; the engine below watches option LTP and
// fires a real exit through closePositionBySymbol when a level is crossed.
// Daily journal of externally-supplied "H levels" (formula undisclosed).
// Stored dated for later reverse-engineering against price data.
// PER-INDEX H-LEVELS. The original table keyed rows by DATE alone, which was fine
// while NIFTY was the only chart — but Bank Nifty and SENSEX have their own levels,
// and on a shared date they would silently overwrite each other AND corrupt the
// NIFTY series that has been collecting since 23 Jul for the formula hunt.
//
// The rebuild is done as a NEW table rather than an ALTER, because the primary key
// itself has to change (sqlite cannot alter one in place). Existing rows are copied
// across and tagged NIFTY, which is what they are. The original table is left
// untouched as a backup — nothing is dropped.
db.exec(`CREATE TABLE IF NOT EXISTS h_levels_v2 (
  symbol TEXT NOT NULL, date TEXT NOT NULL, levels TEXT NOT NULL, note TEXT DEFAULT '',
  created_at INTEGER, updated_at INTEGER,
  PRIMARY KEY (symbol, date)
);`);
try {
  const already: any = db.prepare('SELECT COUNT(*) AS n FROM h_levels_v2').get();
  if (!already || already.n === 0) {
    const moved = db.prepare(`INSERT OR IGNORE INTO h_levels_v2 (symbol, date, levels, note, created_at, updated_at)
      SELECT 'NIFTY', date, levels, note, created_at, updated_at FROM h_levels`).run();
    if (moved && moved.changes) console.log(`[h-levels] migrated ${moved.changes} existing rows to NIFTY`);
  }
} catch (e) { console.error('[h-levels] migration skipped:', e); }

db.exec(`CREATE TABLE IF NOT EXISTS h_levels (
  date TEXT PRIMARY KEY, levels TEXT NOT NULL, note TEXT DEFAULT '',
  created_at INTEGER, updated_at INTEGER
);`);
db.exec(`CREATE TABLE IF NOT EXISTS premium_exit_rules (
  tradingsymbol TEXT PRIMARY KEY, exchange TEXT, side TEXT, qty INTEGER,
  entry REAL, sl REAL, tp REAL, status TEXT, attempts INTEGER DEFAULT 0,
  last_ltp REAL, detail TEXT, created_at INTEGER, updated_at INTEGER
);`);
// Tick engine: the armed contract's instrument token, resolved at arm time so
// the Kite ticker can stream it. Nullable — rules without a token still work
// through the 3s poll. ALTER throws if the column already exists; that's fine.
try { db.exec(`ALTER TABLE premium_exit_rules ADD COLUMN instrument_token INTEGER`); } catch (e) { /* column exists */ }
// Trailing-exit state (JSON) for rules armed with Martin's pullback method. NULL
// means the rule is a plain SL/TP and is evaluated exactly as before.
try { db.exec(`ALTER TABLE premium_exit_rules ADD COLUMN trail_state TEXT`); } catch (e) { /* column exists */ }

// WHOSE ACCOUNT. The app holds one Kite session at a time — the newest login
// wins — which is fine for handing the terminal to someone else, but until now
// nothing recorded which account a journal row or an exit rule belonged to. A
// second person's trades landed in the same journal, and worse, an exit rule
// armed on one account would have been acted on while another was logged in.
// Both are now stamped, rows are read back per account, and the watchers skip
// any rule that belongs to a different one.
try { db.exec(`ALTER TABLE trade_journal ADD COLUMN kite_user_id TEXT`); } catch (e) { /* column exists */ }
try { db.exec(`ALTER TABLE premium_exit_rules ADD COLUMN kite_user_id TEXT`); } catch (e) { /* column exists */ }
try { db.exec(`ALTER TABLE exit_rules ADD COLUMN kite_user_id TEXT`); } catch (e) { /* column exists */ }

// INDEPENDENT SL / TP SWITCHES. A rule can now run with only a stop, only a
// target, or neither. Default 1 (on), so every rule armed before this column
// existed behaves exactly as it did.
try { db.exec(`ALTER TABLE premium_exit_rules ADD COLUMN sl_on INTEGER DEFAULT 1`); } catch (e) { /* column exists */ }
try { db.exec(`ALTER TABLE premium_exit_rules ADD COLUMN tp_on INTEGER DEFAULT 1`); } catch (e) { /* column exists */ }

// POSITIONS RUN FREE. When the user removes SL/TP, the rule is cancelled — but
// the client arms the default -10%/+20% for any position with no active rule,
// the moment it sees the position. So a reload would silently re-arm the stop
// he just removed. This records the choice per position; the client checks it
// before auto-arming. Cleared when a new rule is deliberately armed, and keyed
// by the position's symbol and entry price so a NEW trade on the same contract
// is protected as normal.
db.exec(`CREATE TABLE IF NOT EXISTS premium_exit_free (
  tradingsymbol TEXT NOT NULL, entry REAL NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (tradingsymbol, entry)
)`);

// Institutional flow is LIVE ONLY, per Martin: no table, no stored snapshots.
// Each request fetches the latest published day; if no source answers, the
// screen says unavailable rather than showing an older day as if it were now.
// A short in-memory cache stops a re-render from re-fetching, and is cleared
// by a restart — it never outlives the process.
let flowLive: { at: number; day: FlowDay | null; source: string; reason: string | null } | null = null;
async function getLiveFlow(): Promise<{ day: FlowDay | null; source: string; reason: string | null }> {
  // 60s, not 5 minutes: the report changes once a day, but a WRONG day needs to
  // be correctable by pressing refresh rather than by waiting out a cache.
  if (flowLive && Date.now() - flowLive.at < 60 * 1000) return flowLive;
  const reasons: string[] = [];
  // BOTH sources are asked, then the NEWEST day wins. Preferring NSE simply
  // because it answered was wrong: it can be serving an older day than the
  // mirror already has — which is how a 03-Sep figure reached the screen when
  // 04-Sep was the last trading day. Whoever has the later date is right, and
  // NSE takes ties since it is the exchange itself.
  // THREE sources since 16 Dec 2026 (see A THIRD SOURCE in institutional_flow):
  // the newest day wins, and on a tie the order is NSE, the mirror, Trendlyne
  // (whose figures are rounded to a tenth of a crore).
  const [nse, mirror, tl] = await Promise.all([fetchLatestFlow(), fetchHistoryMirror(), fetchTrendlyneFlow()]);
  if (!nse.day) reasons.push(`nse:${nse.reason || 'unknown'}`);
  const newest = (days: FlowDay[]) => days.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0] || null;
  const mirrorLatest = newest(mirror.days);
  if (!mirrorLatest) reasons.push(`mirror:${mirror.reason || 'unknown'}`);
  const tlLatest = newest(tl.days);
  if (!tlLatest) reasons.push(`trendlyne:${tl.reason || 'unknown'}`);

  let chosen: FlowDay | null = null;
  let src = 'none';
  for (const [day, name] of [[nse.day, 'NSE'], [mirrorLatest, 'NSE figures via public mirror'], [tlLatest, 'NSE figures via Trendlyne (rounded)']] as Array<[FlowDay | null, string]>) {
    if (day && (!chosen || day.date > chosen.date)) { chosen = day; src = name; }
  }

  // SAID OUT LOUD WHEN THE EXCHANGE DID NOT ANSWER (16 Dec 2026). For a week
  // the screen showed 7 Dec from the mirror with nothing in the log: NSE's
  // failure was only reported when BOTH sources failed. It is logged now
  // whenever NSE gives no day, with what each address said.
  if (!nse.day) console.warn('[flow] NSE gave no day:', nse.reason, '| showing', chosen ? `${chosen.date} from ${src}` : 'nothing');
  if (chosen) { flowLive = { at: Date.now(), day: chosen, source: src, reason: null }; return flowLive; }
  flowLive = { at: Date.now(), day: null, source: 'none', reason: reasons.join('; ') };
  console.warn('[flow] unavailable:', flowLive.reason);
  return flowLive;
}

// Live TrailState per armed symbol. The DB copy is the durable one; this is the
// one the tick path mutates. Written back on every ACTION (a trail, a booking,
// the 70% move) — never per tick, since lastPrem is the only per-tick
// field and losing it across a restart just means one pullback's premium low
// is measured from the restart rather than the peak.
const trailStates = new Map<string, TrailState>();
function loadTrailState(row: any): void {
  if (!row || row.status !== 'ACTIVE' || !row.trail_state) { trailStates.delete(row?.tradingsymbol); return; }
  try { trailStates.set(row.tradingsymbol, JSON.parse(row.trail_state)); }
  catch (e) { console.error('[trail] bad trail_state for', row.tradingsymbol); trailStates.delete(row.tradingsymbol); }
}
function persistTrail(tradingsymbol: string, st: TrailState): void {
  try {
    db.prepare("UPDATE premium_exit_rules SET sl=?, tp=?, trail_state=?, updated_at=? WHERE tradingsymbol=?")
      .run(st.sl, st.tp, JSON.stringify(st), Date.now(), tradingsymbol);
  } catch (e) { console.error('[trail] persist failed', tradingsymbol, e); }
  // keep the tick-path mirror's sl/tp current too
  for (const [tok, r] of premiumRulesByToken) {
    if (r.tradingsymbol === tradingsymbol) { r.sl = st.sl; r.tp = st.tp; r.trail_state = JSON.stringify(st); premiumRulesByToken.set(tok, r); }
  }
}

// In-memory mirror of ACTIVE premium-exit rules, keyed by instrument token, so
// the tick handler can evaluate SL/TP in O(1) per tick without touching sqlite.
// The DB stays the source of truth; this map is rebuilt from it on start and
// kept in sync by arm / clear / fire below.
const premiumRulesByToken = new Map<number, any>();
function premiumRuleTokens(): number[] { return Array.from(premiumRulesByToken.keys()); }
function syncPremiumRuleInMemory(row: any | null, removeToken?: number | null) {
  if (removeToken) premiumRulesByToken.delete(removeToken);
  if (row && row.status === 'ACTIVE' && row.instrument_token) {
    premiumRulesByToken.set(Number(row.instrument_token), row);
  }
}
function loadActivePremiumRules() {
  premiumRulesByToken.clear();
  trailStates.clear();
  try {
    // THE SAFEGUARD. A rule armed on one account must never be acted on while
    // another is logged in — that would place exits on the wrong person's
    // positions. Rules with no account (armed before this column existed) are
    // still honoured, since they belong to whoever was using the app then.
    const activeUid = getKiteUserId();
    const rows: any[] = (db.prepare("SELECT * FROM premium_exit_rules WHERE status='ACTIVE'").all() as any[])
      .filter((r) => !r.kite_user_id || !activeUid || r.kite_user_id === activeUid);
    for (const r of rows) { syncPremiumRuleInMemory(r); loadTrailState(r); }
  } catch (e) { console.error('[premium-exit] load ACTIVE rules failed', e); }
}
loadActivePremiumRules();
// WAL lets readers and a writer work concurrently; busy_timeout makes writes wait
// instead of failing with "database is locked" (the two DB connections share one file).
try { db.pragma('journal_mode = WAL'); db.pragma('busy_timeout = 5000'); } catch (e) { console.error('DB pragma error', e); }
db.pragma('journal_mode = WAL');

// Simple Token Table
db.prepare(`
  CREATE TABLE IF NOT EXISTS kite_tokens (
    id INTEGER PRIMARY KEY,
    access_token TEXT,
    token_date TEXT
  )
`).run();

// Auto-exit rules (server-side stoploss/target watcher: spot levels + RSI levels)
db.prepare(`
  CREATE TABLE IF NOT EXISTS exit_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tradingsymbol TEXT,
    exchange TEXT,
    qty INTEGER,
    product TEXT,
    exit_side TEXT,
    spot_lower REAL,
    spot_upper REAL,
    spot_mode TEXT,
    rsi_lower REAL,
    rsi_upper REAL,
    timeframe TEXT,
    underlying_token TEXT,
    status TEXT,
    detail TEXT,
    created_at INTEGER
  )
`).run();

// Trade Journal (Phase 1 of AI analysis): every trade recorded with its market context,
// so Claude can later review them for patterns. Append-only history, separate from live positions.
db.prepare(`
  CREATE TABLE IF NOT EXISTS trade_journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tradingsymbol TEXT,
    exchange TEXT,
    option_type TEXT,
    strike REAL,
    side TEXT,
    qty INTEGER,
    product TEXT,
    entry_price REAL,
    entry_time INTEGER,
    entry_spot REAL,
    context TEXT,
    test_mode INTEGER DEFAULT 0,
    simulated INTEGER DEFAULT 0,
    status TEXT DEFAULT 'OPEN',
    exit_price REAL,
    exit_time INTEGER,
    exit_reason TEXT,
    pnl REAL,
    created_at INTEGER,
    updated_at INTEGER
  )
`).run();

// trade_journal predates the Kite import, so the column must be ADDED to the
// existing table — CREATE TABLE IF NOT EXISTS would silently do nothing here.
// kite_key is a deterministic fingerprint of one imported leg; the UNIQUE index
// is what actually makes re-importing idempotent (INSERT OR IGNORE alone would
// happily duplicate every row on the second run).
try { db.exec(`ALTER TABLE trade_journal ADD COLUMN kite_key TEXT`); }
catch (e) { /* already present */ }
// kite_user_id is also ALTERed in near the top of this file, but that runs BEFORE
// trade_journal is created — so on a brand new database (a fresh volume) it failed
// silently and the table came up without an owner column. Repeat it here, after
// the table exists. Ownership is load-bearing now, so it cannot be left to luck.
try { db.exec(`ALTER TABLE trade_journal ADD COLUMN kite_user_id TEXT`); }
catch (e) { /* already present */ }
// A row the user has corrected by hand. The Kite import rebuilds the day from the
// broker every few minutes, which would otherwise undo the correction on the next
// pass. Locked rows are neither deleted nor rewritten by it.
try { db.exec(`ALTER TABLE trade_journal ADD COLUMN locked INTEGER DEFAULT 0`); }
catch (e) { /* already present */ }
try { db.exec(`CREATE INDEX IF NOT EXISTS idx_trade_journal_owner_time ON trade_journal(kite_user_id, entry_time)`); }
catch (e) { console.error('[journal] owner index failed', e); }
try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_trade_journal_kite_key ON trade_journal(kite_key) WHERE kite_key IS NOT NULL`); }
catch (e) { console.error('[journal] kite_key index failed', e); }
// Charges and capital (16 Nov 2026): two more journal columns (charges,
// charges_detail) and the module's own tables — see server/trade_charges.ts.
// Here, not earlier, because it ALTERs trade_journal and that table must exist.
try { initTradeCharges({ db }); }
catch (e) { console.error('[journal] charges tables failed — the journal will show no charges', e); }


// Migration: add trailing-stop columns if they don't exist yet
for (const [col, def] of ([
  ['trail_enabled', 'INTEGER DEFAULT 0'],
  ['trail_candles', 'INTEGER DEFAULT 3'],
  ['target_price', 'REAL'],
  ['trail_dir', 'TEXT'],
  ['trail_active', 'INTEGER DEFAULT 0'],
  ['trail_stop', 'REAL'],
  ['stop_mode', "TEXT DEFAULT 'CLOSE'"],
  ['target_mode', "TEXT DEFAULT 'CLOSE'"],
  ['structure_stop', 'TEXT'],
] as [string, string][])) {
  try { db.prepare(`ALTER TABLE exit_rules ADD COLUMN ${col} ${def}`).run(); } catch (e) { /* column already exists */ }
}

// Generic synced-settings store. This app is single-user, so one row per key is
// shared by all of the user's logged-in devices (they all hit this same server +
// DB). Used for sidebar order, H-levels, and any future cross-device preference.
db.prepare(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at INTEGER
  )
`).run();

function getTodayAccessToken(): string | null {
  try {
    const today = new Date().toISOString().split('T')[0];
    const row = db.prepare('SELECT access_token FROM kite_tokens WHERE token_date = ? ORDER BY id DESC LIMIT 1').get(today) as any;
    return row?.access_token || null;
  } catch { return null; }
}

// Places the exit order and FOLLOWS IT UNTIL IT IS FILLED (server/exit_order.ts
// has the why: on 17 Nov an exit sat unfilled above a falling market and nothing
// looked at it again). SELL to close a long, BUY to cover a short.
async function placeKiteLimitExit(opts: { exchange: string; tradingsymbol: string; qty: number; product: string; side: string; }): Promise<ExitResult> {
  const kc = getKiteClient();
  // @ts-ignore
  if (!kc || !kc.access_token) return { ok: false, error: 'No active Kite session — cannot place exit order' };
  return placeExitToFill(opts, { kc, log: (line) => console.log(line) });
}

// ONE EXIT AT A TIME PER CONTRACT, AND EACH READS THE POSITION AFRESH. An exit
// reads what is open and then sells exactly that. Two of them at once — a
// second tap, or his Exit arriving while a target's half is being booked — would
// each read the same open quantity and each sell it, and the second sale is a
// short he never asked for. So they queue: the later one waits for the earlier
// one's order to be filled (or given up on), then reads the position as it is
// then — usually nothing, and it says "already closed" and sends nothing.
const exitQueue = new Map<string, Promise<unknown>>();
function withExitLock<T>(tradingsymbol: string, run: () => Promise<T>): Promise<T> {
  const before = exitQueue.get(tradingsymbol) || Promise.resolve();
  const mine = before.catch(() => {}).then(run);
  const tail = mine.catch(() => {});
  exitQueue.set(tradingsymbol, tail);
  tail.then(() => { if (exitQueue.get(tradingsymbol) === tail) exitQueue.delete(tradingsymbol); });
  return mine;
}

// Closes the ACTUAL open position for a symbol: reads its real product, quantity and
// direction from Kite and places a matching closing order. This guarantees the order
// flattens the position (no product mismatch, no accidental new short).
// ===== Trade Journal ownership =====
// Every read and write below is scoped to the Zerodha account that is logged in.
// Before this, the Kite import wrote rows with NO owner at all, the day-rebuild
// wiped every account's rows for the day, and the row fingerprint left the account
// out — so a second account's import overwrote the first's and the P&L totals were
// summed across both books.
function journalOwner(): string | null {
  const u = getKiteUserId();
  return u ? String(u) : null;
}

// Rows written before the owner column existed have NULL. They belong to whichever
// account was using the app first, so they are adopted by that account once and
// then filtered like everything else — no NULL fallback in the read path, which is
// what let a second account see the first account's history.
let legacyAdoptionDone = false;
function adoptLegacyJournalRows() {
  if (legacyAdoptionDone) return;
  try {
    const firstUid = (db.prepare(
      'SELECT kite_user_id AS u FROM trade_journal WHERE kite_user_id IS NOT NULL ORDER BY id ASC LIMIT 1'
    ).get() as any)?.u;
    if (!firstUid) return;                       // nobody stamped yet; try again later
    db.prepare('UPDATE trade_journal SET kite_user_id = ? WHERE kite_user_id IS NULL').run(firstUid);
    legacyAdoptionDone = true;
  } catch (e) { console.error('[journal] legacy adoption failed', e); }
}

// Readable contract names for the Excel export. Mirrors src/lib/optionName.ts —
// the workbook is read away from the app, so "NIFTY2692223350CE" is no use there.
const JOURNAL_UNDERLYING: Record<string, string> = {
  BANKNIFTY: 'BANK NIFTY', FINNIFTY: 'FIN NIFTY', MIDCPNIFTY: 'MIDCAP NIFTY',
  NIFTY: 'NIFTY', SENSEX: 'SENSEX', BANKEX: 'BANKEX',
};
const JOURNAL_MONTHS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
const JOURNAL_WEEKLY_MONTH: Record<string, number> = {
  '1':1,'2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'O':10,'N':11,'D':12,
};
function parseContractSymbol(tradingsymbol: string) {
  const ts = String(tradingsymbol || '').trim().toUpperCase();
  const m = ts.match(/^([A-Z]+?)(\d.*)(CE|PE)$/);
  if (!m) return null;
  const [, rawUnder, middle, type] = m;
  const underlying = JOURNAL_UNDERLYING[rawUnder] || rawUnder;
  // Monthly: the two leading digits are the YEAR, not a day.
  const monthly = middle.match(/^(\d{2})([A-Z]{3})(\d+)$/);
  if (monthly && JOURNAL_MONTHS.includes(monthly[2])) {
    return { underlying, strike: Number(monthly[3]), optionType: type, expiryLabel: `${monthly[2]} 20${monthly[1]}` };
  }
  const weekly = middle.match(/^(\d{2})([1-9OND])(\d{2})(\d+)$/);
  if (weekly) {
    const mon = JOURNAL_WEEKLY_MONTH[weekly[2]];
    if (mon) return { underlying, strike: Number(weekly[4]), optionType: type, expiryLabel: `${weekly[3]} ${JOURNAL_MONTHS[mon - 1]}` };
  }
  return null;
}
function contractName(tradingsymbol: string): string {
  const p = parseContractSymbol(tradingsymbol);
  if (!p || p.strike == null) return String(tradingsymbol || '');
  return `${p.underlying} ${p.strike} ${p.optionType}${p.expiryLabel ? ` ${p.expiryLabel}` : ''}`;
}

// IST day boundaries for a YYYY-MM-DD string. The journal is read by trading day,
// and the server runs in UTC, so every boundary has to be built explicitly.
function istDayStart(d: Date): number {
  const ist = new Date(d.getTime() + 5.5 * 3600000);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600000;
}
function journalRange(fromQ: any, toQ: any): { from: number; to: number } {
  const parseDay = (v: any): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - 5.5 * 3600000;
  };
  const fromDay = parseDay(fromQ);
  const toDay = parseDay(toQ);
  // Default: everything. The journal is meant to be a permanent record now, not
  // a view of the current day.
  const from = fromDay ?? 0;
  const to = (toDay ?? istDayStart(new Date())) + 24 * 3600000 - 1;
  return { from, to };
}

// ===== Trade Journal helpers (Phase 1) =====
function journalOpenTrade(o: {
  tradingsymbol: string; exchange?: string; side: string; qty: number; product?: string;
  entryPrice?: number; entrySpot?: number; optionType?: string; strike?: number;
  context?: any; testMode?: boolean; simulated?: boolean;
}) {
  try {
    const now = Date.now();
    // Stamp the Zerodha account this trade belongs to, so a second person
    // logging in gets their own journal rather than adding rows to Martin's.
    db.prepare(`INSERT INTO trade_journal
      (tradingsymbol, exchange, option_type, strike, side, qty, product, entry_price, entry_time, entry_spot, context, test_mode, simulated, status, created_at, updated_at, kite_user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'OPEN', ?, ?, ?)`)
      .run(
        o.tradingsymbol, o.exchange || 'NFO', o.optionType || null, (o.strike ?? null) as any,
        o.side, o.qty, o.product || 'MIS', (o.entryPrice ?? null) as any, now, (o.entrySpot ?? null) as any,
        o.context ? JSON.stringify(o.context) : null, o.testMode ? 1 : 0, o.simulated ? 1 : 0, now, now,
        getKiteUserId()
      );
  } catch (e) { console.error('[Journal] open insert failed', e); }
}

function journalCloseTrade(tradingsymbol: string, c: { exitPrice?: number; pnl?: number; reason?: string }) {
  try {
    const now = Date.now();
    // Close the most recent still-open row for this symbol (no-op if none — keeps double-close safe)
    // Scoped to the logged-in account: without this, exiting on one account closed
    // the other account's open row for the same symbol.
    const owner = journalOwner();
    const row = db.prepare(
      `SELECT id, side, qty, entry_price, test_mode, simulated FROM trade_journal WHERE tradingsymbol = ? AND status = 'OPEN'
         AND (kite_user_id = ? OR kite_user_id IS NULL)
       ORDER BY entry_time DESC LIMIT 1`
    ).get(tradingsymbol, owner) as any;
    if (!row) return;
    // THE ROW'S OWN P&L, not the contract's. The server's exit path passes Zerodha's
    // position pnl, which covers every trade in that contract today: traded twice,
    // the second row was given both trades' total (see EACH TRADE'S OWN EXIT AND
    // P&L in server/leg_average.ts). With the row's entry and an exit price known,
    // the P&L is worked out from those; the figure passed in is only the fallback.
    let pnl: number | null = (c.pnl ?? null) as any;
    const ep = Number(row.entry_price), xp = Number(c.exitPrice), q = Number(row.qty);
    if (ep > 0 && xp > 0 && q > 0) pnl = +(((String(row.side || 'BUY').toUpperCase() === 'SELL') ? ep - xp : xp - ep) * q).toFixed(2);
    db.prepare(`UPDATE trade_journal SET status='CLOSED', exit_price=?, exit_time=?, exit_reason=?, pnl=?, updated_at=? WHERE id=?`)
      .run((c.exitPrice ?? null) as any, now, c.reason || 'MANUAL', pnl as any, now, row.id);
    // The exit price recorded here is the last price seen as the order went in.
    // Once the order has filled, the row takes the real fill from Zerodha.
    if (!row.test_mode && !row.simulated) for (const ms of [6000, 30000]) setTimeout(() => { refineJournalFromFills().catch(() => {}); }, ms);
  } catch (e) { console.error('[Journal] close update failed', e); }
}

// TODAY'S CLOSED ROWS TAKE THEIR EXIT AND P&L FROM THE FILLS (23 Nov 2026). Every
// path that closes a row writes what it can see at that moment: the last price as
// the exit order goes in, or Zerodha's net position, which for a contract traded
// twice in a day is a blend of both trades. Zerodha's trade list has what really
// happened. Each such row is matched to its own finished trade there (same side
// and quantity, entered at the row's entry time) and corrected. Rows the Kite
// import wrote are already from the fills; hand-corrected (locked), test and
// practice rows are never touched. A row with no matching trade in the list is
// left exactly as it is.
const journalRefined = new Map<number, string>();   // row id -> what it was last settled as
async function refineJournalFromFills(): Promise<number> {
  const owner = journalOwner();
  const kc = getKiteClient();
  // @ts-ignore
  if (!owner || !kc || !kc.access_token) return 0;
  const now = Date.now();
  const ist = new Date(now + 5.5 * 3600000);
  const dayStart = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600000;
  const rows = (db.prepare(
    `SELECT * FROM trade_journal WHERE status='CLOSED' AND exit_time >= ? AND entry_time >= ? AND kite_user_id = ?
        AND test_mode = 0 AND simulated = 0 AND COALESCE(locked, 0) = 0 AND COALESCE(exit_reason, '') <> 'KITE'`
  ).all(dayStart, dayStart, owner) as any[]).filter((r) => journalRefined.get(r.id) !== `${r.exit_price}|${r.pnl}`);
  if (!rows.length) return 0;
  let fills: any[] = [];
  try { fills = (await kc.getTrades()) || []; } catch (e) { return 0; }
  let fixed = 0;
  const legsBySym = new Map<string, ReturnType<typeof closedLegs>>();
  for (const r of rows) {
    const sym = String(r.tradingsymbol);
    if (!legsBySym.has(sym)) legsBySym.set(sym, closedLegs(fills, sym));
    const leg = legForRow(legsBySym.get(sym)!, r);
    if (!leg) {
      // not in the trade list (yet): try again while the exit is fresh, then let it be
      if (now - Number(r.exit_time) > 10 * 60000) journalRefined.set(r.id, `${r.exit_price}|${r.pnl}`);
      continue;
    }
    if (Math.abs(Number(r.exit_price) - leg.exit) > 0.004 || Math.abs(Number(r.pnl) - leg.pnl) > 0.004 || r.exit_price == null || r.pnl == null) {
      try {
        db.prepare("UPDATE trade_journal SET exit_price=?, pnl=?, exit_time=?, updated_at=? WHERE id=? AND status='CLOSED'")
          .run(leg.exit, leg.pnl, leg.exitTime || r.exit_time, now, r.id);
        console.log(`[Journal] ${sym} row ${r.id}: exit ${r.exit_price} -> ${leg.exit}, P&L ${r.pnl} -> ${leg.pnl} (from Zerodha's fills)`);
        fixed++;
      } catch (e) { console.error('[Journal] refine update failed', r.id, e); continue; }
    }
    journalRefined.set(r.id, `${leg.exit}|${leg.pnl}`);
  }
  return fixed;
}

// Journal rows are closed by the two paths that exit THROUGH this app. Exit in
// Kite directly — or let a position square off anywhere else — and the row stays
// OPEN forever, which is how five trades came to be listed as open with nothing
// actually held. This reconciles the journal against the broker: Zerodha is the
// authority on what is open, and the journal follows it.
//
// Numbers are never invented. Zerodha keeps same-day closed positions in the net
// book with quantity 0 and real average prices, so those rows close with a true
// exit price and P&L. A row whose symbol is absent from the book entirely (an
// earlier day, already rolled off) is still closed — it is provably not open —
// but with a null price and an honest reason rather than a fabricated figure.
let lastJournalReconcile = 0;
async function reconcileJournalWithBroker(force = false): Promise<{ closed: number; checked: number; reason?: string }> {
  if (!force && Date.now() - lastJournalReconcile < 60 * 1000) {
    // Still settle today's closed rows against the fills: it asks Zerodha nothing
    // unless a row is waiting, and the journal is about to be read.
    try { await refineJournalFromFills(); } catch (e) {}
    return { closed: 0, checked: 0, reason: 'throttled' };
  }
  lastJournalReconcile = Date.now();
  const kc = getKiteClient();
  // @ts-ignore
  if (!kc || !kc.access_token) return { closed: 0, checked: 0, reason: 'no_kite_session' };
  let net: any[] = [];
  try {
    const positions = await kc.getPositions();
    net = (positions && positions.net) || [];
  } catch (e: any) {
    return { closed: 0, checked: 0, reason: 'positions_unavailable' };
  }
  const bySymbol = new Map<string, any>();
  for (const p of net) bySymbol.set(String(p.tradingsymbol), p);

  // A just-placed entry may not be in the book yet; leave the last two minutes
  // alone so reconciliation cannot close a trade that is still being opened.
  const cutoff = Date.now() - 2 * 60 * 1000;
  // Only this account's rows: the broker book being read belongs to the logged-in
  // account, and it says nothing about anyone else's open trades.
  const owner = journalOwner();
  const open: any[] = db.prepare(
    "SELECT * FROM trade_journal WHERE status='OPEN' AND entry_time < ? AND (kite_user_id = ? OR kite_user_id IS NULL)"
  ).all(cutoff, owner) as any[];
  let closed = 0;
  for (const row of open) {
    // Simulated and test rows are not broker trades; the book can say nothing
    // about them and closing them here would be wrong.
    if (row.test_mode || row.simulated) continue;
    const pos = bySymbol.get(String(row.tradingsymbol));
    if (pos && Math.abs(Number(pos.quantity) || 0) > 0) continue;      // genuinely still open
    let exitPrice: number | null = null;
    let pnl: number | null = null;
    let reason = 'RECONCILED_NOT_IN_BOOK';
    if (pos) {
      const long = String(row.side || 'BUY').toUpperCase() !== 'SELL';
      // The net position's sell price and pnl are this row's ONLY when the contract
      // was traded once today. Traded twice, they are a blend of both trades (23
      // Nov: exit 186.30 and +2,255.50 on a trade that lost 796.25), so they are
      // left empty here and filled from the fills just below. Empty is honest;
      // the blend was a confident wrong number.
      const q = Math.abs(Number(row.qty) || 0);
      const once = Number(pos.buy_quantity) === q && Number(pos.sell_quantity) === q && !(Number(pos.overnight_quantity) || 0);
      const px = long ? Number(pos.sell_price) : Number(pos.buy_price);
      if (once && Number.isFinite(px) && px > 0) exitPrice = +px.toFixed(2);
      if (once && Number.isFinite(Number(pos.pnl))) pnl = +Number(pos.pnl).toFixed(2);
      reason = 'RECONCILED_CLOSED_AT_BROKER';
    }
    try {
      db.prepare("UPDATE trade_journal SET status='CLOSED', exit_price=?, exit_time=?, exit_reason=?, pnl=?, updated_at=? WHERE id=? AND status='OPEN'")
        .run(exitPrice as any, Date.now(), reason, pnl as any, Date.now(), row.id);
      closed++;
    } catch (e) { console.error('[Journal] reconcile update failed', row.id, e); }
  }
  if (closed) console.log(`[Journal] reconciled ${closed} row(s) the broker shows as not open`);
  try { await refineJournalFromFills(); } catch (e) {}
  return { closed, checked: open.length };
}

function closePositionBySymbol(tradingsymbol: string, reason: string = 'MANUAL'): Promise<{ ok: boolean; orderId?: string; error?: string; alreadyClosed?: boolean }> {
  return withExitLock(tradingsymbol, () => closePositionBySymbolNow(tradingsymbol, reason));
}
async function closePositionBySymbolNow(tradingsymbol: string, reason: string): Promise<{ ok: boolean; orderId?: string; error?: string; alreadyClosed?: boolean }> {
  try {
    const kc = getKiteClient();
    // @ts-ignore
    if (!kc || !kc.access_token) return { ok: false, error: 'No active Kite session — please log in to Zerodha today.' };
    let positions: any;
    // Timed, as an entry is (see HOW LONG AN ORDER TAKES): reading the position, then the exit order through to its fill.
    const tExit = Date.now();
    try { positions = await kc.getPositions(); } catch (e: any) { return { ok: false, error: 'Could not read positions: ' + (e?.message || e) }; }
    const tRead = Date.now() - tExit;
    const net = (positions && positions.net) || [];
    const pos = net.find((p: any) => p.tradingsymbol === tradingsymbol && p.quantity !== 0);
    if (!pos) return { ok: false, alreadyClosed: true, error: `No open position found for ${tradingsymbol} on ${activeBroker() === 'dhan' ? 'Dhan' : 'Zerodha'} (it may already be closed).` };
    const qty = Math.abs(pos.quantity);
    const side = pos.quantity > 0 ? 'SELL' : 'BUY'; // long -> sell to close; short -> buy to close
    const tSend = Date.now();
    const exitResult = await placeKiteLimitExit({ exchange: pos.exchange || 'NFO', tradingsymbol, qty, product: pos.product || 'NRML', side });
    try { console.log(`[order-timing] EXIT ${tradingsymbol} (${reason}): positions ${tRead}ms, order to fill ${Date.now() - tSend}ms | total ${Date.now() - tExit}ms | ${exitResult.ok ? 'ok' : 'failed'}`); } catch (e) {}
    if (exitResult.ok) {
      // Record the close in the trade journal (Kite's own last price + P&L for this leg)
      journalCloseTrade(tradingsymbol, { exitPrice: pos.last_price, pnl: pos.pnl, reason });
    }
    return exitResult;
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

// ===== Premium-exit shared core (used by BOTH the tick path and the 3s poll) =====
// One evaluation, one fire path, one atomic claim — the tick handler and the
// poll can race freely and at most ONE exit order can ever result.
function evalPremiumRule(rule: any, ltp: number): 'SL' | 'TARGET' | null {
  const long = rule.side === 'BUY';
  // A switched-off leg can never fire. Explicit 0 only: a missing column reads
  // as on, which is the behaviour every existing rule was armed with.
  const slOn = rule.sl_on !== 0, tpOn = rule.tp_on !== 0;
  const hitSl = slOn && (long ? ltp <= rule.sl : ltp >= rule.sl);
  const hitTp = tpOn && (long ? ltp >= rule.tp : ltp <= rule.tp);
  return hitSl ? 'SL' : hitTp ? 'TARGET' : null;
}

// Ticks arrive many times a second; sqlite doesn't need every one. last_ltp is a
// display/debug field — 1 write/sec per symbol keeps it fresh without hammering.
const lastRuleLtpWriteAt = new Map<string, number>();
function persistRuleLtpThrottled(tradingsymbol: string, ltp: number) {
  const now = Date.now();
  if ((lastRuleLtpWriteAt.get(tradingsymbol) || 0) > now - 1000) return;
  lastRuleLtpWriteAt.set(tradingsymbol, now);
  try { db.prepare("UPDATE premium_exit_rules SET last_ltp=?, updated_at=? WHERE tradingsymbol=?").run(ltp, now, tradingsymbol); } catch (e) {}
}

const premiumExitBusy = new Set<string>();
async function firePremiumExit(tradingsymbol: string, reason: string): Promise<void> {
  if (premiumExitBusy.has(tradingsymbol)) return;
  premiumExitBusy.add(tradingsymbol);
  try {
    // Atomic claim: only ONE caller can move ACTIVE → TRIGGERED. Everyone else
    // sees changes === 0 and walks away order-free. On top of this,
    // closePositionBySymbol re-verifies the position live on Zerodha, so even a
    // logic bug here could at worst place one flattening order, never an entry.
    const claim = db.prepare("UPDATE premium_exit_rules SET status='TRIGGERED', detail=?, updated_at=? WHERE tradingsymbol=? AND status='ACTIVE'")
      .run(reason, Date.now(), tradingsymbol);
    if (claim.changes === 0) return;
    const row: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
    console.log(`[premium-exit] ${reason} -> exiting ${tradingsymbol}`);
    try {
      const result = await closePositionBySymbol(tradingsymbol, reason);
      if (result.ok || result.alreadyClosed) {
        db.prepare("UPDATE premium_exit_rules SET status='DONE', detail=?, updated_at=? WHERE tradingsymbol=?")
          .run(reason + (result.alreadyClosed ? ' | position was already closed' : ' | exit placed'), Date.now(), tradingsymbol);
        syncPremiumRuleInMemory(null, row?.instrument_token ? Number(row.instrument_token) : null);
      } else {
        const attempts = (row?.attempts || 0) + 1;
        const nextStatus = attempts >= 3 ? 'ERROR' : 'ACTIVE';
        db.prepare("UPDATE premium_exit_rules SET status=?, attempts=?, detail=?, updated_at=? WHERE tradingsymbol=?")
          .run(nextStatus, attempts, reason + ' | exit FAILED: ' + (result.error || 'rejected'), Date.now(), tradingsymbol);
        console.error(`[premium-exit] exit failed for ${tradingsymbol} (attempt ${attempts}):`, result.error);
        const fresh: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
        syncPremiumRuleInMemory(nextStatus === 'ACTIVE' ? fresh : null, row?.instrument_token ? Number(row.instrument_token) : null);
      }
    } catch (e: any) {
      db.prepare("UPDATE premium_exit_rules SET status='ACTIVE', attempts=attempts+1, detail=?, updated_at=? WHERE tradingsymbol=?")
        .run(reason + ' | exit threw: ' + (e?.message || e), Date.now(), tradingsymbol);
      const fresh: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
      syncPremiumRuleInMemory(fresh, row?.instrument_token ? Number(row.instrument_token) : null);
    }
  } finally {
    premiumExitBusy.delete(tradingsymbol);
  }
}

// Partial exit for the TP1 half-booking. Same broker path as a full exit but a
// caller-supplied quantity, capped at what Zerodha actually reports open.
// Idempotence lives in the trail state: tp1Done is set and PERSISTED before the
// order goes out, so a restart or a racing poll cannot book the half twice.
const partialExitBusy = new Set<string>();
function closePartialBySymbol(tradingsymbol: string, qty: number, reason: string): Promise<{ ok: boolean; error?: string }> {
  if (partialExitBusy.has(tradingsymbol)) return Promise.resolve({ ok: false, error: 'partial exit already in flight' });
  partialExitBusy.add(tradingsymbol);
  return withExitLock(tradingsymbol, () => closePartialBySymbolNow(tradingsymbol, qty, reason));
}
async function closePartialBySymbolNow(tradingsymbol: string, qty: number, reason: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const kc = getKiteClient();
    // @ts-ignore
    if (!kc || !kc.access_token) return { ok: false, error: 'No active Kite session' };
    const positions = await kc.getPositions();
    const pos = ((positions && positions.net) || []).find((p: any) => p.tradingsymbol === tradingsymbol && p.quantity !== 0);
    if (!pos) return { ok: false, error: 'no open position' };
    const open = Math.abs(pos.quantity);
    const q = Math.min(qty, open);
    if (q <= 0) return { ok: false, error: 'nothing to exit' };
    const side = pos.quantity > 0 ? 'SELL' : 'BUY';
    console.log(`[trail] ${reason} -> partial exit ${q}/${open} ${tradingsymbol}`);
    return await placeKiteLimitExit({ exchange: pos.exchange || 'NFO', tradingsymbol, qty: q, product: pos.product || 'NRML', side });
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  } finally {
    partialExitBusy.delete(tradingsymbol);
  }
}

// Execute what the engine decided. State is persisted FIRST so that whatever
// happens to the broker call, the decision is not made twice.
async function applyTrailActions(tradingsymbol: string, st: TrailState, actions: TrailAction[], source: string): Promise<void> {
  if (!actions.length) return;
  persistTrail(tradingsymbol, st);
  // The switches gate EXITS — the only actions that place an order. The engine
  // still computes internally (a stop still tightens at 70%, which only matters
  // if the stop is on), but a disabled leg can never close any part of the trade.
  let slOn = true, tpOn = true;
  try {
    const f: any = db.prepare('SELECT sl_on, tp_on FROM premium_exit_rules WHERE tradingsymbol = ?').get(tradingsymbol);
    if (f) { slOn = f.sl_on !== 0; tpOn = f.tp_on !== 0; }
  } catch (e) { /* on doubt, both on — protection is the safer default */ }
  const isStopExit = (r: string) => r === 'SL' || r === 'SL_AT_COST';
  const isTargetExit = (r: string) => r === 'TARGET' || r === 'TARGET_TP2';
  actions = actions.filter((a: any) => {
    if (a.type === 'EXIT_ALL' && isStopExit(a.reason) && !slOn) return false;
    if (a.type === 'EXIT_ALL' && isTargetExit(a.reason) && !tpOn) return false;
    if (a.type === 'EXIT_PARTIAL' && !tpOn) return false;
    return true;
  });
  for (const a of actions) {
    if (a.type === 'SET_SL' || a.type === 'SET_TP') {
      console.log(`[trail] ${tradingsymbol} ${a.type} ${a.type === 'SET_SL' ? a.sl : a.tp} (${a.reason}, ${source})`);
      try { db.prepare("UPDATE premium_exit_rules SET detail=?, updated_at=? WHERE tradingsymbol=?").run(`${a.reason}: SL ${st.sl} TP ${st.tp}`, Date.now(), tradingsymbol); } catch (e) {}
    } else if (a.type === 'EXIT_PARTIAL') {
      const r = await closePartialBySymbol(tradingsymbol, a.qty, a.reason);
      try { db.prepare("UPDATE premium_exit_rules SET detail=?, updated_at=? WHERE tradingsymbol=?").run(r.ok ? `TP1 half booked (${a.qty})` : `TP1 half FAILED: ${r.error}`, Date.now(), tradingsymbol); } catch (e) {}
      if (!r.ok) console.error('[trail] partial exit failed', tradingsymbol, r.error);
    } else if (a.type === 'EXIT_ALL') {
      await firePremiumExit(tradingsymbol, `${a.reason} @ ${st.lastPrem} (${source}, trail)`);
      trailStates.delete(tradingsymbol);
    }
  }
}

// SENSEX options get the same pullback structure from the SENSEX index tick.
// A separate copy of feedSpotForTrails (below) with its own bars, so the NIFTY
// path is byte-for-byte what was verified; each only touches its own symbols.
let sxBar1m: { key: number; close: number } | null = null;
let sxBar5m: { key: number; close: number } | null = null;
const isSensexOptionSymbol = (sym: string) => /^SENSEX\d/.test(String(sym || '').toUpperCase());
function feedSensexSpotForTrails(ltp: number, tsSec: number): void {
  if (!(ltp > 0) || trailStates.size === 0) { sxBar1m = { key: Math.floor(tsSec / 60), close: ltp }; sxBar5m = { key: Math.floor(tsSec / 300), close: ltp }; return; }
  const k1 = Math.floor(tsSec / 60), k5 = Math.floor(tsSec / 300);
  const closed5 = sxBar5m && sxBar5m.key !== k5 ? sxBar5m.close : null;
  const closed1 = sxBar1m && sxBar1m.key !== k1 ? sxBar1m.close : null;
  if (sxBar5m && sxBar5m.key === k5) sxBar5m.close = ltp; else sxBar5m = { key: k5, close: ltp };
  if (sxBar1m && sxBar1m.key === k1) sxBar1m.close = ltp; else sxBar1m = { key: k1, close: ltp };
  if (closed5 === null && closed1 === null) return;
  for (const [sym, st] of trailStates) {
    if (!isSensexOptionSymbol(sym)) continue;
    try {
      const acts: TrailAction[] = [];
      if (closed5 !== null) acts.push(...onSpotClose5m(st, closed5));
      if (closed1 !== null) acts.push(...onSpotClose1m(st, closed1));
      if (acts.length) void applyTrailActions(sym, st, acts, 'spot').catch(e => console.error('[trail] sensex spot apply failed', e));
    } catch (e) { console.error('[trail] sensex spot feed error', sym, e); }
  }
}

// Spot candles for the pullback structure, built from the real NIFTY index tick.
// Closed-bar semantics: a bar's close is emitted when the first tick of the NEXT
// bar arrives. 5m is processed before 1m at a shared boundary so the pullback
// that a 5m close opens cannot be "broken" by the 1m close of the same price.
let spotBar1m: { key: number; close: number } | null = null;
let spotBar5m: { key: number; close: number } | null = null;
const isNiftyOptionSymbol = (sym: string) => /^NIFTY\d/.test(String(sym || '').toUpperCase());
function feedSpotForTrails(ltp: number, tsSec: number): void {
  if (!(ltp > 0) || trailStates.size === 0) { spotBar1m = { key: Math.floor(tsSec / 60), close: ltp }; spotBar5m = { key: Math.floor(tsSec / 300), close: ltp }; return; }
  const k1 = Math.floor(tsSec / 60), k5 = Math.floor(tsSec / 300);
  const closed5 = spotBar5m && spotBar5m.key !== k5 ? spotBar5m.close : null;
  const closed1 = spotBar1m && spotBar1m.key !== k1 ? spotBar1m.close : null;
  if (spotBar5m && spotBar5m.key === k5) spotBar5m.close = ltp; else spotBar5m = { key: k5, close: ltp };
  if (spotBar1m && spotBar1m.key === k1) spotBar1m.close = ltp; else spotBar1m = { key: k1, close: ltp };
  if (closed5 === null && closed1 === null) return;
  for (const [sym, st] of trailStates) {
    if (!isNiftyOptionSymbol(sym)) continue;      // spot structure is NIFTY-only; other underlyings keep 70% + TP1
    try {
      const acts: TrailAction[] = [];
      if (closed5 !== null) acts.push(...onSpotClose5m(st, closed5));
      if (closed1 !== null) acts.push(...onSpotClose1m(st, closed1));
      if (acts.length) void applyTrailActions(sym, st, acts, 'spot').catch(e => console.error('[trail] spot apply failed', e));
    } catch (e) { console.error('[trail] spot feed error', sym, e); }
  }
}

async function startServer() {
  const app = express();

  // Server-Timing on every /api response: how many milliseconds the request spent
  // INSIDE this server (which includes the Kite round trip through the Bangalore
  // proxy). The browser subtracts it from its own measured duration to get the
  // pure network time between the phone and Railway. Without this split, a slow
  // call cannot be blamed on the right leg.
  app.use('/api', (req, res, next) => {
    const t0 = process.hrtime.bigint();
    let stamped = false;
    const stamp = () => {
      if (stamped || res.headersSent) return;
      stamped = true;
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      try { res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`); } catch (e) {}
    };
    const origWriteHead = res.writeHead.bind(res);
    (res as any).writeHead = (...args: any[]) => { stamp(); return (origWriteHead as any)(...args); };
    next();
  });

  // GZIP JSON RESPONSES. The chart's /api/ta payload is thousands of candles plus
  // indicator arrays — hundreds of KB of highly repetitive JSON — and it crosses
  // the link on every reload and every index or timeframe switch. Text like this
  // compresses to roughly a tenth of its size, so this is the single biggest
  // change available to how fast the chart feels.
  //
  // Written against Node's built-in zlib rather than the `compression` package on
  // purpose: package-lock.json is committed, and adding a dependency without
  // regenerating the lock is how a deploy fails at install time. No new dependency
  // can do that.
  //
  // Compression is ASYNC so a large payload never blocks the event loop — the same
  // loop is carrying the tick feed and the exit engine, and stalling it to save a
  // few milliseconds of transfer would be a bad trade.
  app.use((req, res, next) => {
    if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return next();
    const originalJson = res.json.bind(res);
    (res as any).json = (body: any) => {
      let raw: Buffer;
      try { raw = Buffer.from(JSON.stringify(body)); }
      catch (e) { return originalJson(body); }
      // Below a couple of KB the headers cost more than the saving.
      if (raw.length < 2048 || res.headersSent || res.getHeader('Content-Encoding')) {
        return originalJson(body);
      }
      zlib.gzip(raw, { level: 6 }, (err, gz) => {
        if (err || res.headersSent) { try { originalJson(body); } catch (e) {} return; }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        res.end(gz);
      });
      return res;
    };
    next();
  });

  // THE PASSCODE LOCK (29 Dec 2026, server/app_lock.ts): in front of every route
  // below it, and of the live socket. Nothing under /api may be registered above.
  const appLock = registerAppLock(app, {
    db, pinOk: signalPinOk, pinConfigured: () => !!process.env.SIGNALS_PIN,
    onNewPasscode: () => { for (const c of wss.clients) c.close(4401, 'locked'); },
  });
  // Whether anything is open, yes or no and nothing more: read before a deploy,
  // so a restart never lands on a running trade. No contract, size or money in it.
  app.get('/api/flat', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const r = await axios.get(`http://127.0.0.1:${PORT}/api/positions-live`, { timeout: 15000, proxy: false, headers: internalHeaders() });
      const known = r.data?.success === true && Array.isArray(r.data.positions);
      res.json({ known, flat: known ? r.data.positions.every((p: any) => !Number(p.quantity)) : null });
    } catch (e) { res.json({ known: false, flat: null }); }
  });

  const server = http.createServer(app);
  
  // Setup WS Server
  const wss = new WebSocketServer({ server, path: '/api/ws', verifyClient: ({ req }: any) => appLock.allowed(req) });

  wss.on('connection', (ws) => {
    ws.on('message', (message) => {
      try {
        const parsed = JSON.parse(message.toString());
        if (parsed.type === 'subscribe') {
          (ws as any).subscribedSymbol = parsed.symbol;
          console.log(`[WS Server] Client subscribed to dynamic symbols: ${parsed.symbol}`);
          ws.send(JSON.stringify({ type: 'subscribed', symbol: parsed.symbol }));
        }
      } catch (err) {
        console.error("WS parse error:", err);
      }
    });
    ws.send(JSON.stringify({ type: 'connected' }));
  });

  // Session end is 15:40 IST since 3 Aug 2026 (SEBI CAS extended the equity
  // derivatives segment by 10 minutes). This gate feeds the auto-exit watcher
  // loops below — with the old 15:30 bound, stop/target/trailing protection
  // was DEAD for the final 10 minutes of every session while NIFTY options
  // kept trading. Clock-only on purpose; holidays are handled upstream.
  function isNSEMarketOpen(): boolean {
    const now = new Date();
    const istMs = now.getTime() + (5.5 * 60 * 60 * 1000);
    const ist = new Date(istMs);
    const day = ist.getUTCDay();
    if (day === 0 || day === 6) return false;
    const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 40;
  }

  // The synthetic-tick fallback that lived here (1s fake ticks to every chart
  // client whenever the Kite ticker was down — last known spot for NIFTY and a
  // hardcoded 22100 for anything else) is deliberately GONE. Fabricated prices
  // on a real-money screen are worse than a stalled chart: a stalled chart is
  // visibly stale, a fake feed looks alive. When the ticker drops, clients now
  // get heartbeats only, the live candle stops advancing, and the freshness
  // machinery tells the truth about tick age.

  // Keep-alive heartbeat so reverse proxy doesn't kill idle connections
  setInterval(() => {
    wss.clients.forEach((client) => {
      if (client.readyState === 1) { // 1 = OPEN
        client.send(JSON.stringify({ type: 'heartbeat', timestamp: Date.now() }));
      }
    });
  // Every 10 s (it was 30): the phone now treats a line that has said nothing for
  // 25 s as dead and opens a new one (src/hooks/useWebSocket.ts), and with a
  // heartbeat this often a quiet market can never look like a dead line.
  }, 10000);

let latestSpot = 22000;
let lastRealSpotTickAt = 0; // ms timestamp of the last REAL spot tick (for watcher safety)
let latestChainData: any = null;
let latestAnalytics: any = null;
// When the last REAL (non-simulated) NIFTY chain arrived, and how often a failed
// fetch was answered by holding it instead of a simulated chain (Oct 14 2026).
let latestRealChainAt = 0;
let chainFallbacks = 0;
let chainLastFallbackAt = 0;

// ===== SENSEX (BSE/BFO) support =====
// The SENSEX index token streams ALWAYS (one token — powers the index chart's
// live candle). The SENSEX option-chain cache + its option tokens only refresh
// while someone is actually using SENSEX (chain page / chart / open ticket),
// signalled by /api/option-chain?symbol=SENSEX hits — keeps the ticker set and
// Kite quote calls small when Martin is trading NIFTY as usual.
let sensexIndexToken: number | null = null;
// GIFT NIFTY (NSE IX). Reference chart only — nothing in this app trades it.
let giftNiftyToken: number | null = null;
let latestSensexChainData: any = null;
let latestSensexAnalytics: any = null;
let latestSensexChainAt = 0;
let sensexActiveUntil = 0;
// Bank Nifty was never on the live feed at all — not the index, not its options —
// so its chart only moved on the 15s poll while NIFTY ticked every second. Same
// activity-window pattern as SENSEX: the index is always streamed (one token is
// free), the option tokens only while a Bank Nifty chart is actually in use.
const BANKNIFTY_TOKEN = 260105;
// Whatever contract a chart is CURRENTLY showing, streamed on demand. The chain
// sets only cover the default expiry's strikes, so a chart opened on anything
// outside that window (another expiry, a far strike) had no live feed at all and
// crawled along on the 15s poll. A chart says what it is watching and the token
// is streamed while it keeps saying so.
const watchedTokens = new Map<number, number>(); // token -> expires at
function activeWatchedTokens(): number[] {
  const now = Date.now();
  for (const [tok, exp] of watchedTokens) if (exp < now) watchedTokens.delete(tok);
  return Array.from(watchedTokens.keys());
}
let bankActiveUntil = 0;
// Bank Nifty's chain from the ten-second loop, kept as SENSEX's is, so that the
// chart, the option chain and the cards are answered from it (18 Nov 2026; see
// /api/option-chain). Until then the loop read it and threw it away, and every
// request read the broker again.
let latestBankChainData: any = null;
let latestBankChainAt = 0;
// The funds, shared for a moment between everyone asking (see /api/margins).
const MARGINS_SHARE_MS = 2000;
let marginsKept: { at: number; body: any } | null = null;
let marginsInFlight: Promise<any> | null = null;
let marginsTouchedAt = 0;
const marginsTouched = () => { marginsTouchedAt = Date.now(); };
let lastBankChainTokens: number[] = [];
let lastNiftyChainTokens: number[] = [256265];
let lastSensexChainTokens: number[] = [];

// One place computes the full ticker subscription set. setSubscriptions REPLACES
// the set on the Kite ticker, so every caller must go through this union or it
// would silently unsubscribe someone else's tokens.
function pushTickerSubscriptions() {
  const all = new Set<number>(lastNiftyChainTokens);
  if (sensexIndexToken) all.add(sensexIndexToken);
  if (giftNiftyToken) all.add(giftNiftyToken);
  all.add(BANKNIFTY_TOKEN);
  for (const t of activeWatchedTokens()) all.add(t);
  // Without this an armed trigger would sit waiting for ticks that never arrive.
  for (const t of armedTriggerTokens()) all.add(t);
  for (const t of lastSensexChainTokens) all.add(t);
  for (const t of lastBankChainTokens) all.add(t);
  for (const t of premiumRuleTokens()) all.add(t);
  // Telegram-call contracts: streamed from the moment the call is read, so the
  // price is live by the time its TP/SL message lands.
  for (const t of signalTokens()) all.add(t);
  // Second account (wife): the same channel contracts, while she watches or holds one.
  for (const t of familyTokens()) all.add(t);
  // A Jodi's two options, from the moment it is saved (server/jodi.ts): it is
  // entered and managed on their live prices.
  for (const t of jodiTokens()) all.add(t);
  setSubscriptions(Array.from(all));
}

async function refreshData() {
  try {
    // A failed Kite fetch comes back as a SIMULATED chain (random OI around
    // 22,000). It used to replace the real one, so for that 10s cycle the OI
    // zones, PCR and the Home screen decision were built from random numbers —
    // the decision flipped bullish/bearish for no market reason. Now a failed
    // fetch HOLDS the last real chain (up to 5 min) with the live spot price;
    // only after that does the simulated chain show, and it is flagged isMock
    // so the Home screen pauses its decision instead of trusting it.
    const freshChain: any = await getLiveOptionChain('NSE:NIFTY 50');
    if (freshChain && !freshChain.isMock) {
      latestChainData = freshChain;
      latestRealChainAt = Date.now();
    } else if (latestChainData && !latestChainData.isMock && Date.now() - latestRealChainAt < 5 * 60 * 1000) {
      chainFallbacks++; chainLastFallbackAt = Date.now();
      latestChainData = { ...latestChainData, spot: latestSpot > 0 ? latestSpot : latestChainData.spot, staleSec: Math.round((Date.now() - latestRealChainAt) / 1000) };
    } else {
      latestChainData = freshChain;
    }
    if (latestChainData) {
      const tokens: number[] = [256265];
      for (const k of (latestChainData.strikes || [])) {
        if (latestChainData.ceData?.[k]?.instrument_token) tokens.push(latestChainData.ceData[k].instrument_token);
        if (latestChainData.peData?.[k]?.instrument_token) tokens.push(latestChainData.peData[k].instrument_token);
      }
      // Also subscribe the front-month NIFTY future so the delta tracker gets its
      // ticks (the index itself has no volume). Best-effort; ignore failures.
      try {
        const futs = await getIndexFuturesTokens('NIFTY');
        if (futs && futs.length) {
          const front = [...futs].sort((a, b) => a.expiry.localeCompare(b.expiry))[0];
          if (front?.token) { setDeltaFuturesToken(front.token); tokens.push(front.token); }
        }
      } catch (e) { /* delta is optional; don't break the feed */ }
      lastNiftyChainTokens = tokens;

      // SENSEX side: resolve the index token once (24h-cached downstream), and
      // refresh the SENSEX chain only inside the activity window. Best-effort —
      // a SENSEX failure must never break the NIFTY feed.
      // GIFT NIFTY: resolve once and keep it subscribed. Best-effort — NSE IX is
      // a separate segment and an account without it must not break the feed.
      try {
        if (!giftNiftyToken) {
          const gift = await getGiftNiftyInstrument();
          if (gift?.token) giftNiftyToken = gift.token;
        }
      } catch (e) { /* reference chart only */ }

      try {
        if (!sensexIndexToken) sensexIndexToken = await getBseIndexToken('SENSEX');
        if (Date.now() < sensexActiveUntil) {
          const sx = await getLiveOptionChain('BSE:SENSEX');
          if (sx && !sx.isMock) {
            latestSensexChainData = sx;
            latestSensexAnalytics = computeAnalytics(sx);
            latestSensexChainAt = Date.now();
            const stok: number[] = [];
            for (const k of (sx.strikes || [])) {
              if (sx.ceData?.[k]?.instrument_token) stok.push(sx.ceData[k].instrument_token);
              if (sx.peData?.[k]?.instrument_token) stok.push(sx.peData[k].instrument_token);
            }
            lastSensexChainTokens = stok;
          }
        } else if (lastSensexChainTokens.length) {
          lastSensexChainTokens = []; // idle: drop SENSEX option tokens from the ticker
        }
      } catch (e) { /* SENSEX is optional; NIFTY feed continues */ }

      // Bank Nifty chain: streamed only while a Bank Nifty chart is in use, so an
      // idle user is not paying for ~100 extra tokens on the feed.
      try {
        if (Date.now() < bankActiveUntil) {
          const bn = await getLiveOptionChain('NSE:NIFTY BANK');
          if (bn && !bn.isMock) {
            latestBankChainData = bn;
            latestBankChainAt = Date.now();
            const btok: number[] = [];
            for (const k of (bn.strikes || [])) {
              if (bn.ceData?.[k]?.instrument_token) btok.push(bn.ceData[k].instrument_token);
              if (bn.peData?.[k]?.instrument_token) btok.push(bn.peData[k].instrument_token);
            }
            lastBankChainTokens = btok;
          }
        } else if (lastBankChainTokens.length) {
          lastBankChainTokens = [];
        }
      } catch (e) { /* Bank Nifty is optional; the NIFTY feed continues */ }

      pushTickerSubscriptions();

      if (latestChainData.isMock) {
        // Random walk for mock data so candlesticks aren't flat
        latestSpot = latestSpot + (Math.random() * 6 - 3);
        latestChainData.spot = latestSpot;
      } else {
        latestSpot = latestChainData.spot;
      }
      latestAnalytics = computeAnalytics(latestChainData);
    }
  } catch (e) {
    console.error("Error refreshing data:", e);
  }
}

  // Broadcast function
  // Price-age measurement: every tick message carries the exchange time of the
  // tick being handled and the moment the server sent it (server/latency_diag.ts).
  // Extra fields only; nothing that reads these messages relies on them.
  let currentTickExTs: number | null = null;
  const broadcast = (data: any) => {
    if (data && (data.type === 'tick' || data.type === 'optionTick')) { data.srvTs = Date.now(); data.exTs = currentTickExTs; }
    wss.clients.forEach((client) => {
      if (client.readyState === 1) { // OPEN
        client.send(JSON.stringify(data));
      }
    });
  };

function connectTicker() {
  // Broker move (11 Nov 2026): on Dhan the same handler below is fed by Dhan's
  // live feed (server/dhan_ticker.ts via ticker_service).
  const onDhan = activeBroker() === 'dhan';
  const apiKey = onDhan ? 'dhan' : process.env.KITE_API_KEY;
  const token = onDhan ? 'dhan' : getTodayAccessToken();
  if (!apiKey || !token) return;
  startTicker(apiKey, token, (tick) => {
    currentTickExTs = tick.exTs ?? null;
    try { noteServerTick(tick.token, tick.exTs ?? null, tick.ts); } catch (e) {}
    if (tick.token === 256265) {
      latestSpot = tick.ltp;
      lastRealSpotTickAt = Date.now();
      try { feedSpotForTrails(tick.ltp, Math.floor(Date.now() / 1000)); } catch (e) {}
      const ts = Math.floor(Date.now() / 1000);
      broadcast({ type: 'tick', symbol: 'NSE:NIFTY 50', price: tick.ltp, timestamp: ts,
        candle: { time: ts, open: tick.ltp, high: tick.ltp, low: tick.ltp, close: tick.ltp } });
      // An order armed at a level ON THE INDEX (a line on the spot chart) is
      // judged on the index's own ticks. Orders armed in an option's premium
      // carry the option's token and never match here.
      try { onTickForTriggers(tick.token, tick.ltp); } catch (e) {}
    } else if (tick.token === BANKNIFTY_TOKEN) {
      // Bank Nifty index tick → same live-candle shape the chart consumes. Like
      // SENSEX, deliberately does NOT touch latestSpot: every scorecard, watcher
      // and exit rule in this app runs on the NIFTY number.
      const ts = Math.floor(Date.now() / 1000);
      broadcast({ type: 'tick', symbol: 'NSE:NIFTY BANK', price: tick.ltp, timestamp: ts,
        candle: { time: ts, open: tick.ltp, high: tick.ltp, low: tick.ltp, close: tick.ltp } });
      try { onTickForTriggers(tick.token, tick.ltp); } catch (e) {}       // levels armed on this index
    } else if (giftNiftyToken && tick.token === giftNiftyToken) {
      // GIFT NIFTY tick → the same live-candle shape the chart consumes. Like
      // SENSEX it deliberately does NOT touch latestSpot: every watcher, exit
      // rule and scorecard here runs on the NIFTY number, and GIFT is a
      // USD-denominated offshore future that would corrupt all of them.
      const ts = Math.floor(Date.now() / 1000);
      broadcast({ type: 'tick', symbol: 'NSEIX:GIFT NIFTY', price: tick.ltp, timestamp: ts,
        candle: { time: ts, open: tick.ltp, high: tick.ltp, low: tick.ltp, close: tick.ltp } });
    } else if (sensexIndexToken && tick.token === sensexIndexToken) {
      // SENSEX index tick → same live-candle shape the chart consumes for NIFTY.
      // Deliberately does NOT touch latestSpot/lastRealSpotTickAt — those are the
      // NIFTY numbers every existing watcher and scorecard runs on.
      try { feedSensexSpotForTrails(tick.ltp, Math.floor(Date.now() / 1000)); } catch (e) {}
      const ts = Math.floor(Date.now() / 1000);
      broadcast({ type: 'tick', symbol: 'BSE:SENSEX', price: tick.ltp, timestamp: ts,
        candle: { time: ts, open: tick.ltp, high: tick.ltp, low: tick.ltp, close: tick.ltp } });
      try { onTickForTriggers(tick.token, tick.ltp); } catch (e) {}       // levels armed on this index
    } else if (tick.token === getDeltaFuturesToken()) {
      // Front-month future: update the delta (pressure) proxy. Also broadcast the
      // option tick shape is irrelevant here; the future isn't shown as an option.
      onFuturesTick({ token: tick.token, ltp: tick.ltp, volume: tick.volume, ts: Date.now() });
    } else {
      // PRIMARY premium-exit path: evaluate the armed rule (if any) on the very
      // tick that crossed the level — this is the expiry-day seatbelt. The 3s
      // REST poll below stays alive as the fallback net; the atomic claim inside
      // firePremiumExit makes the two paths race-safe.
      // Telegram-signal ladder first, so a stop it raises on this tick is the
      // stop the exit check below sees.
      try { signalOnTick(tick.token, tick.ltp); } catch (e) {}
      // Second account: her own ladder and exits, on her own Zerodha (server/family_trader.ts).
      try { familyOnTick(tick.token, tick.ltp); } catch (e) {}
      // Jodi (server/jodi.ts): the pair is judged on the tick of either leg.
      try { jodiOnTick(tick.token, tick.ltp); } catch (e) {}
      const rule = premiumRulesByToken.get(tick.token);
      if (rule && typeof tick.ltp === 'number' && tick.ltp > 0) {
        persistRuleLtpThrottled(rule.tradingsymbol, tick.ltp);
        const st = trailStates.get(rule.tradingsymbol);
        if (st) {
          // Trailing rule: the engine owns SL/TP/booking decisions.
          const acts = onPremiumTick(st, tick.ltp);
          if (acts.length) void applyTrailActions(rule.tradingsymbol, st, acts, 'tick').catch((e) =>
            console.error('[trail] tick apply failed', e?.message || e));
        } else {
          const hit = evalPremiumRule(rule, tick.ltp);
          if (hit) {
            const reason = `PREMIUM ${hit} @ ${tick.ltp} (tick)`;
            void firePremiumExit(rule.tradingsymbol, reason).catch((e) =>
              console.error('[premium-exit] tick fire failed', e?.message || e));
          }
        }
      }
      broadcast({ type: 'optionTick', token: tick.token, ltp: tick.ltp, oi: tick.oi, volume: tick.volume });
      // Price triggers are evaluated on the same tick that feeds the charts.
      try { onTickForTriggers(tick.token, tick.ltp); } catch (e) {}
    }
  });
}

refreshData();
connectTicker();
// Broker watchdog (11 Nov 2026): when the active broker changes (Zerodha session
// gone → Dhan, or a manual switch), restart the live feed on the right one.
setInterval(() => {
  try {
    const want = activeBroker();
    if (currentTickerKind() !== want && (want === 'dhan' ? dhanConfigured() : !!getTodayAccessToken())) {
      console.log(`[broker] live feed switching to ${want}`);
      connectTicker();
    }
  } catch (e) { /* never crash the server */ }
}, 60000);

// One-time best-effort: rules armed before this deploy have no instrument_token
// yet — resolve them so the tick engine covers them too (poll covers them either
// way). Runs once at boot; needs a live Kite session, silently skips without one.
(async () => {
  try {
    const rows: any[] = db.prepare("SELECT * FROM premium_exit_rules WHERE status='ACTIVE' AND instrument_token IS NULL").all() as any[];
    for (const r of rows) {
      const tok = await getOptionToken(r.exchange || 'NFO', r.tradingsymbol);
      if (tok) {
        db.prepare("UPDATE premium_exit_rules SET instrument_token=?, updated_at=? WHERE tradingsymbol=?").run(tok, Date.now(), r.tradingsymbol);
        const fresh: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(r.tradingsymbol);
        syncPremiumRuleInMemory(fresh);
      }
    }
    if (rows.length) pushTickerSubscriptions();
  } catch (e) { /* backfill is optional */ }
})();

// Broadcast the futures delta (pressure) snapshot to all clients every 2s.
setInterval(() => {
  try {
    const snap = getDeltaSnapshot();
    if (snap.token) broadcast({ type: 'delta', ...snap });
  } catch (e) { /* ignore */ }
}, 2000);

  // ===== Auto-Exit Watcher: server-side stoploss/target on spot levels + RSI =====
  const lastClosedCandleByTf: Record<string, number> = {};

  async function triggerRuleExit(rule: any, reason: string) {
    // Atomic claim prevents double-firing across overlapping loops
    const claim = db.prepare("UPDATE exit_rules SET status='TRIGGERING', detail=? WHERE id=? AND status='ACTIVE'").run(reason, rule.id);
    if (claim.changes === 0) return;
    const result = await closePositionBySymbol(rule.tradingsymbol, `AUTO: ${reason}`);
    if (result.ok) {
      db.prepare("UPDATE exit_rules SET status='TRIGGERED', detail=? WHERE id=?").run(`${reason} | exit order ${result.orderId}`, rule.id);
      console.log(`[ExitWatcher] EXITED ${rule.tradingsymbol}: ${reason} (order ${result.orderId})`);
    } else if (result.alreadyClosed) {
      db.prepare("UPDATE exit_rules SET status='CANCELLED', detail=? WHERE id=?").run(`${reason} | position already closed, rule auto-cancelled`, rule.id);
      console.log(`[ExitWatcher] Rule auto-cancelled (already closed): ${rule.tradingsymbol}`);
    } else {
      db.prepare("UPDATE exit_rules SET status='ERROR', detail=? WHERE id=?").run(`${reason} | FAILED: ${result.error}`, rule.id);
      console.error(`[ExitWatcher] EXIT FAILED ${rule.tradingsymbol}: ${result.error}`);
    }
  }

  // Fast loop (2s): live TOUCH triggers — stop, target activation, and trailing-stop exits whose mode is TOUCH
  setInterval(async () => {
    try {
      if (!isNSEMarketOpen()) return; // only act during live market hours
      if (!latestSpot || latestSpot <= 0) return;
      if (Date.now() - lastRealSpotTickAt > 30000) return; // require a fresh real tick (no stale/sim spot)
      const activeUid2 = getKiteUserId();
      const rules = (db.prepare("SELECT * FROM exit_rules WHERE status='ACTIVE'").all() as any[])
        .filter((r) => !r.kite_user_id || !activeUid2 || r.kite_user_id === activeUid2);
      for (const r of rules) {
        let hit = '';
        const dir = r.trail_dir as ('LONG' | 'SHORT' | null);
        const stopMode = r.stop_mode || r.spot_mode || 'CLOSE';
        const targetMode = r.target_mode || r.spot_mode || 'CLOSE';
        if (!dir) {
          // Legacy rule (no direction): both lines are hard touch stops when spot_mode = TOUCH
          if ((r.spot_mode || 'CLOSE') === 'TOUCH') {
            if (r.spot_lower && latestSpot <= r.spot_lower) hit = `Spot ${latestSpot.toFixed(2)} hit lower ${r.spot_lower}`;
            else if (r.spot_upper && latestSpot >= r.spot_upper) hit = `Spot ${latestSpot.toFixed(2)} hit upper ${r.spot_upper}`;
          }
          if (hit) await triggerRuleExit(r, hit);
          continue;
        }
        const stopLevel = dir === 'LONG' ? r.spot_lower : r.spot_upper;
        if (!r.trail_active) {
          if (stopMode === 'TOUCH' && stopLevel) {
            if (dir === 'LONG' && latestSpot <= stopLevel) hit = `Spot ${latestSpot.toFixed(2)} touched stop ${stopLevel}`;
            if (dir === 'SHORT' && latestSpot >= stopLevel) hit = `Spot ${latestSpot.toFixed(2)} touched stop ${stopLevel}`;
          }
          if (!hit && r.target_price && targetMode === 'TOUCH') {
            const reached = (dir === 'LONG' && latestSpot >= r.target_price) || (dir === 'SHORT' && latestSpot <= r.target_price);
            if (reached) {
              if (r.trail_enabled) {
                db.prepare("UPDATE exit_rules SET trail_active=1 WHERE id=? AND trail_active=0").run(r.id);
                r.trail_active = 1; // trail level gets set on the next candle close
                console.log(`[ExitWatcher] Target touched ${r.target_price} for ${r.tradingsymbol} — trailing armed`);
              } else {
                hit = `Target ${r.target_price} touched`;
              }
            }
          }
        } else if (stopMode === 'TOUCH' && r.trail_stop) {
          if (dir === 'LONG' && latestSpot <= r.trail_stop) hit = `Spot ${latestSpot.toFixed(2)} touched trailing stop ${r.trail_stop}`;
          if (dir === 'SHORT' && latestSpot >= r.trail_stop) hit = `Spot ${latestSpot.toFixed(2)} touched trailing stop ${r.trail_stop}`;
        }
        if (hit) await triggerRuleExit(r, hit);
      }
    } catch (e) { /* keep watcher alive */ }
  }, 2000);

  // JOURNAL AUTO-CAPTURE. Zerodha's trade list only ever covers the CURRENT day,
  // so a day the app is never opened is a day lost from the record forever. This
  // pulls the day's fills on a timer through the session and once after the close,
  // which is what makes the journal a permanent history rather than a live view.
  // The import is a per-account rebuild of the day, so running it repeatedly is
  // harmless — it cannot double-count.
  setInterval(() => {
    try {
      const ist = new Date(Date.now() + 5.5 * 3600000);
      const d = ist.getUTCDay();
      if (d === 0 || d === 6) return;
      const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
      if (mins < 9 * 60 + 15 || mins > 15 * 60 + 55) return;
      if (!journalOwner()) return;                       // nobody logged in
      fetch(`http://127.0.0.1:${PORT}/api/journal/import-kite`, { method: 'POST', headers: internalHeaders() })
        .catch(() => {});
    } catch (e) { /* never let the timer throw */ }
  }, 5 * 60 * 1000);

  // Slow loop (15s): candle-close triggers — close-mode stop/target, trailing init+ratchet+exit, and RSI
  setInterval(async () => {
    try {
      if (!isNSEMarketOpen()) return; // only act during live market hours
      const activeUid2 = getKiteUserId();
      const rules = (db.prepare("SELECT * FROM exit_rules WHERE status='ACTIVE'").all() as any[])
        .filter((r) => !r.kite_user_id || !activeUid2 || r.kite_user_id === activeUid2);
      if (!rules.length) return;
      const timeframes = Array.from(new Set(rules.map(r => String(r.timeframe || '5'))));
      for (const tf of timeframes) {
        let ta: any;
        try { ta = await getTechnicalAnalysis(latestSpot, parseInt(tf, 10) || 5, '256265', 'NIFTY 50'); } catch { continue; }
        const candles = ta?.candles;
        if (!candles || candles.length < 2) continue;
        const closed = candles[candles.length - 2]; // last fully-closed candle
        const closedTime = new Date(closed.time).getTime();
        if (lastClosedCandleByTf[tf] === closedTime) continue; // already evaluated this candle
        lastClosedCandleByTf[tf] = closedTime;
        const closePrice = closed.close;
        const closeRsi = closed.rsi14;
        for (const r of rules.filter(rr => String(rr.timeframe || '5') === tf)) {
          let hit = '';
          const dir = r.trail_dir as ('LONG' | 'SHORT' | null);
          const stopMode = r.stop_mode || r.spot_mode || 'CLOSE';
          const targetMode = r.target_mode || r.spot_mode || 'CLOSE';
          const N = r.trail_candles || 3;
          const win = candles.slice(Math.max(0, candles.length - 1 - N), candles.length - 1); // last N closed candles
          const lows = win.map((c: any) => c.low).filter((x: any) => typeof x === 'number');
          const highs = win.map((c: any) => c.high).filter((x: any) => typeof x === 'number');
          const lowestLow = lows.length ? Math.min(...lows) : null;
          const highestHigh = highs.length ? Math.max(...highs) : null;

          if (!dir) {
            // Legacy rule: both lines are hard close stops when spot_mode = CLOSE
            if ((r.spot_mode || 'CLOSE') === 'CLOSE') {
              if (r.spot_lower && closePrice <= r.spot_lower) hit = `Candle closed ${closePrice} below lower ${r.spot_lower}`;
              else if (r.spot_upper && closePrice >= r.spot_upper) hit = `Candle closed ${closePrice} above upper ${r.spot_upper}`;
            }
          } else {
            const stopLevel = dir === 'LONG' ? r.spot_lower : r.spot_upper;
            if (!r.trail_active) {
              if (stopMode === 'CLOSE' && stopLevel) {
                if (dir === 'LONG' && closePrice <= stopLevel) hit = `Candle closed ${closePrice} below stop ${stopLevel}`;
                if (dir === 'SHORT' && closePrice >= stopLevel) hit = `Candle closed ${closePrice} above stop ${stopLevel}`;
              }
              if (!hit && r.target_price && targetMode === 'CLOSE') {
                const reached = (dir === 'LONG' && closePrice >= r.target_price) || (dir === 'SHORT' && closePrice <= r.target_price);
                if (reached) {
                  if (r.trail_enabled) {
                    const initStop = dir === 'LONG' ? lowestLow : highestHigh;
                    db.prepare("UPDATE exit_rules SET trail_active=1, trail_stop=? WHERE id=?").run(initStop, r.id);
                    r.trail_active = 1; r.trail_stop = initStop;
                    console.log(`[ExitWatcher] Target closed ${r.target_price} for ${r.tradingsymbol} — trailing activated, trail=${initStop}`);
                  } else {
                    hit = `Target ${r.target_price} reached on close`;
                  }
                }
              }
            }
            if (!hit && r.trail_active) {
              // initialise the trail level if it was armed via a TOUCH target in the fast loop
              if (r.trail_stop === null || r.trail_stop === undefined) {
                const initStop = dir === 'LONG' ? lowestLow : highestHigh;
                if (initStop !== null) { db.prepare("UPDATE exit_rules SET trail_stop=? WHERE id=?").run(initStop, r.id); r.trail_stop = initStop; }
              }
              if (r.trail_stop !== null && r.trail_stop !== undefined) {
                let newStop = r.trail_stop;
                if (dir === 'LONG' && lowestLow !== null) newStop = Math.max(r.trail_stop, lowestLow);
                if (dir === 'SHORT' && highestHigh !== null) newStop = Math.min(r.trail_stop, highestHigh);
                if (newStop !== r.trail_stop) { db.prepare("UPDATE exit_rules SET trail_stop=? WHERE id=?").run(newStop, r.id); r.trail_stop = newStop; }
                if (stopMode === 'CLOSE') {
                  if (dir === 'LONG' && closePrice < r.trail_stop) hit = `Trailing stop: closed ${closePrice} below ${N}-candle trail ${r.trail_stop}`;
                  if (dir === 'SHORT' && closePrice > r.trail_stop) hit = `Trailing stop: closed ${closePrice} above ${N}-candle trail ${r.trail_stop}`;
                }
              }
            }
          }

          // Structure stop (opt-in): auto-exit when the candle CLOSES beyond a
          // dynamic reference — session VWAP, or today's opening-range low/high.
          // LONG exits below the ref; SHORT exits above it.
          if (!hit && r.structure_stop && dir) {
            let ref: number | null = null;
            let label = '';
            if (r.structure_stop === 'VWAP') {
              ref = (typeof ta.vwap === 'number' ? ta.vwap : null);
              label = 'VWAP';
            } else if (r.structure_stop === 'OR' && ta.openingRange) {
              ref = dir === 'LONG' ? ta.openingRange.low : ta.openingRange.high;
              label = dir === 'LONG' ? 'opening-range low' : 'opening-range high';
            }
            if (typeof ref === 'number' && ref > 0) {
              if (dir === 'LONG' && closePrice < ref) hit = `Closed ${closePrice} below ${label} ${ref.toFixed(1)}`;
              if (dir === 'SHORT' && closePrice > ref) hit = `Closed ${closePrice} above ${label} ${ref.toFixed(1)}`;
            }
          }

          if (!hit && typeof closeRsi === 'number') {
            if (r.rsi_lower && closeRsi <= r.rsi_lower) hit = `RSI ${closeRsi.toFixed(1)} reached ${r.rsi_lower} on close`;
            else if (r.rsi_upper && closeRsi >= r.rsi_upper) hit = `RSI ${closeRsi.toFixed(1)} reached ${r.rsi_upper} on close`;
          }
          if (hit) await triggerRuleExit(r, hit);
        }
      }
    } catch (e) { /* keep watcher alive */ }
  }, 15000);

  // Schedule updates every 30 seconds
  cron.schedule('*/10 * * * * *', async () => {
    await refreshData();
    const now = new Date();
    broadcast({ 
      type: 'heartbeat', 
      timestamp: now.toISOString(),
      data: {
        spot: latestSpot,
        analytics: latestAnalytics
      }
    });
  });

  // ===== Auto-Exit Rules API =====
  // Live position data straight from Kite — real avg fill price, real LTP, Zerodha's own P&L
  // Every open tab polls this, and each call costs TWO broker requests
  // (getPositions + getQuote). A short shared cache collapses all of them into at
  // most one broker round trip per window, so N tabs cost the same as one and a
  // burst of callers cannot walk us into a 429 — which, on a broker, would mean
  // being unable to EXIT a position. In-flight requests are shared rather than
  // queued, so simultaneous callers all ride the same promise.
  let posCache: { at: number; p: Promise<any> } | null = null;
  const POSITIONS_CACHE_MS = 1500;
  // Today's fills, read only when a position was re-entered, and reused for 10 s
  // unless the day's traded quantities change (a new fill always refetches).
  let fillsCache: { key: string; at: number; fills: any[] } | null = null;
  async function openLegAverages(kc: any, open: any[]): Promise<Map<string, number>> {
    const outMap = new Map<string, number>();
    const need = open.filter((p: any) => { try { return needsLegAverage(p); } catch (e) { return false; } });
    if (!need.length) return outMap;
    try {
      const key = need.map((p: any) => `${p.tradingsymbol}:${p.day_buy_quantity}:${p.day_sell_quantity}:${p.quantity}`).join('|');
      let fills: any[];
      if (fillsCache && fillsCache.key === key && Date.now() - fillsCache.at < 10000) fills = fillsCache.fills;
      else { fills = (await kc.getTrades()) || []; fillsCache = { key, at: Date.now(), fills }; }
      for (const p of need) {
        const leg = currentLeg(fills, p.tradingsymbol);
        // Use it only when the replay lands exactly on the quantity Zerodha holds.
        if (leg.qty === Number(p.quantity) && leg.avg > 0) outMap.set(p.tradingsymbol, leg.avg);
      }
    } catch (e: any) { console.error('[positions] open-leg average failed, using Zerodha average:', e?.message || e); }
    return outMap;
  }
  app.get('/api/positions-live', async (_req, res) => {
    try {
      if (posCache && Date.now() - posCache.at < POSITIONS_CACHE_MS) {
        try { return res.json(await posCache.p); } catch (e) { posCache = null; }
      }
      const fresh = (async () => {
      const kc = getKiteClient();
      // @ts-ignore
      if (!kc || !kc.access_token) return { success: false, error: 'No active Kite session' };
      const positions = await kc.getPositions();
      const net = (positions && positions.net) || [];
      const open = net.filter((p: any) => p.quantity !== 0);
      // getPositions() last_price is often stale / previous close — pull a LIVE quote per symbol instead
      const instruments = open.map((p: any) => `${p.exchange}:${p.tradingsymbol}`);
      let quotes: any = {};
      if (instruments.length > 0) {
        try { quotes = await kc.getQuote(instruments); } catch (e) { quotes = {}; }
      }
      // Zerodha's OWN P&L formula, so this matches the Kite app by construction:
      //     pnl = (sell_value − buy_value) + quantity × last_price
      // The previous version used (ltp − average_price) × quantity, which silently
      // DROPS the realised component. Identical for an untouched position, but wrong
      // the moment a leg is partially closed or the same strike is traded twice in a
      // day — turning a few rupees of tick jitter into a solidly wrong number.
      const legPnl = (p: any, ltp: number) => {
        const bv = Number(p.buy_value), sv = Number(p.sell_value);
        if (isFinite(bv) && isFinite(sv)) return (sv - bv) + (Number(p.quantity) || 0) * ltp * (Number(p.multiplier) || 1);
        return (ltp - p.average_price) * p.quantity;   // fallback if Kite omits the values
      };
      const ltpFor = (p: any) => {
        const q = quotes[`${p.exchange}:${p.tradingsymbol}`];
        return (q && q.last_price > 0) ? q.last_price : (p.last_price || p.average_price);
      };
      // A contract traded, exited and traded again today: Zerodha's average is
      // blended across both trades, which put the second trade's automatic SL a
      // couple of points from the price (30 Oct). Replace it with the average of
      // the trade that is open NOW, from today's fills (server/leg_average.ts).
      // Fetched only when such a position exists; on any doubt Zerodha's own
      // figure is kept.
      const legAvg = await openLegAverages(kc, open);
      const out = open.map((p: any) => {
        const ltp = ltpFor(p);
        const bv = Number(p.buy_value), sv = Number(p.sell_value);
        const own = legAvg.get(p.tradingsymbol);
        return {
          tradingsymbol: p.tradingsymbol,
          instrument_token: p.instrument_token,
          quantity: p.quantity,               // signed by Kite: + long, − short
          product: p.product,
          average_price: own ?? p.average_price,   // the OPEN trade's entry (see above)
          kite_average_price: p.average_price,
          last_price: ltp,
          // pnl_base lets the CLIENT recompute P&L against a live tick using the
          // exact same formula: pnl = pnl_base + quantity × ltp. That is what makes
          // the banner update continuously instead of stepping every 3 seconds.
          pnl_base: (isFinite(bv) && isFinite(sv)) ? Math.round((sv - bv) * 100) / 100 : null,
          multiplier: Number(p.multiplier) || 1,
          pnl: Math.round(legPnl(p, ltp) * 100) / 100,
        };
      });
      // Day net P&L = the same formula summed over EVERY net position, including
      // ones already closed today (for those, quantity is 0 and the formula reduces
      // to pure realised). Summing legPnl avoids the double-count that adding a
      // separate realised total to these figures would now produce.
      const netPnl = Math.round(net.reduce((sum: number, p: any) => sum + legPnl(p, ltpFor(p)), 0) * 100) / 100;
      // Zerodha's per-position `realised` field came back 0 on a day with closed
      // trades (confirmed against netPnl, which Martin verified matches the Kite
      // app), so it cannot be trusted here. Derive realised the same way netPnl is
      // derived — from buy/sell values — instead of from that field:
      //   • a fully closed leg (quantity 0) is pure realised;
      //   • a partially closed leg has realised on the quantity no longer held,
      //     which is exactly legPnl evaluated at the position's own average price.
      // Falls back to the reported field only when the values are missing.
      const realisedTotal = net.reduce((sum: number, p: any) => {
        const bv = Number(p.buy_value), sv = Number(p.sell_value);
        if (!isFinite(bv) || !isFinite(sv)) return sum + (p.realised || 0);
        const qty = Number(p.quantity) || 0;
        if (qty === 0) return sum + (sv - bv);
        return sum + legPnl(p, Number(p.average_price) || 0);
      }, 0);
      const openUnrealised = out.reduce((s: number, o: any) => s + (o.pnl || 0), 0);
      return {
        success: true,
        positions: out,
        netPnl,
        realisedPnl: Math.round(realisedTotal * 100) / 100,
        openPnl: Math.round(openUnrealised * 100) / 100,
      };
      })();
      posCache = { at: Date.now(), p: fresh };
      const payload = await fresh.catch((e: any) => { posCache = null; return { success: false, error: e?.message || String(e) }; });
      return res.json(payload);
    } catch (e: any) {
      posCache = null;
      return res.json({ success: false, error: e?.message || String(e) });
    }
  });

  // --- Synced settings (shared across all of the user's devices) ---
  // GET  /api/settings/:key  -> { value }  (value is null when unset)
  // PUT  /api/settings/:key  body { value } -> { ok }
  app.get('/api/settings/:key', (req, res) => {
    try {
      const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(req.params.key) as any;
      if (!row) return res.json({ value: null });
      let value: any = null;
      try { value = JSON.parse(row.value); } catch { value = row.value; }
      return res.json({ value });
    } catch (e: any) {
      return res.status(500).json({ value: null, error: e?.message || 'settings read failed' });
    }
  });

  app.put('/api/settings/:key', express.json({ limit: '256kb' }), (req, res) => {
    try {
      let value = (req.body && typeof req.body === 'object' && 'value' in req.body) ? req.body.value : req.body;
      // The shared indicator settings are not written as they come: see
      // THE SHARED INDICATOR SETTINGS ARE GUARDED WHERE THEY ARE KEPT, in
      // server/indicator_doc.ts.
      if (req.params.key === 'chart_indicators') {
        const read = (k: string) => { try { const r: any = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : null; } catch (e) { return null; } };
        const current = read('chart_indicators');
        const seed = String(req.get('x-indicator-seed') || '') === '1';
        const g = guardIndicatorDoc(current, value, seed);
        if (g.refused || g.unsetDropped) console.warn(`[indicators] ${g.refused ? 'REFUSED a send that would replace ' + g.replaced + ' values at once' : 'accepted'}${g.unsetDropped ? `; ${g.unsetDropped} "unset" dropped (values kept)` : ''}${seed ? ' [whole set, deliberate]' : ''}`);
        if (g.refused) return res.json({ ok: true, refused: true, replaced: g.replaced });   // ok: an old page must not keep trying
        const hist = withHistory(read('chart_indicators_hist'), guardIndicatorDoc(current, {}, false).doc, Date.now(), seed);
        if (hist) db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run('chart_indicators_hist', JSON.stringify(hist), Date.now());
        value = g.doc;
      }
      const serialized = JSON.stringify(value);
      db.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(req.params.key, serialized, Date.now());
      return res.json({ ok: true });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: e?.message || 'settings write failed' });
    }
  });

  // ===== Premium-based auto-exit (draggable SL/TP lines on the option chart) =====
  // set: validates the position live on Zerodha, then arms/updates the rule.
  app.post('/api/premium-exit/set', express.json(), async (req, res) => {
    // A deliberate re-arm ends "running free" for this contract.
    try { if (req.body?.tradingsymbol) db.prepare('DELETE FROM premium_exit_free WHERE tradingsymbol = ?').run(req.body.tradingsymbol); } catch (e) {}
    try {
      const { tradingsymbol, sl, tp, entry, trail, trailTp, slOn, tpOn, optionType: optTypeIn } = req.body || {};
      // The chart's AUTOMATIC default (-10%/+20%) never replaces a stop the
      // Telegram auto-trader is managing: answer with the managed rule instead.
      // Only a deliberate change (drag, TP & SL editor) hands such a trade over.
      // ...nor is it put on a leg of a Jodi (server/jodi.ts): a Jodi's legs are
      // sold by the Jodi's own rules — half price, the combined SL and target —
      // and a -10% stop on one leg would end the trade the Jodi is there to run.
      // A stop he sets on a leg himself (a drag, the editor) is still armed.
      if (req.body?.source === 'auto' && tradingsymbol && jodiManages(String(tradingsymbol))) {
        console.log(`[premium-exit] ${tradingsymbol} is a leg of a Jodi; ignored the chart's automatic default`);
        return res.json({ success: true, kept: true, jodi: true, rule: null });
      }
      if (req.body?.source === 'auto' && tradingsymbol && signalManages(String(tradingsymbol))) {
        const kept: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
        console.log(`[premium-exit] kept the Telegram rule for ${tradingsymbol}; ignored the chart's automatic default`);
        const kv = kept ? managedView(kept) : null;
        return res.json({ success: true, kept: true, rule: kv ? { tradingsymbol, side: kv.side, entry: kv.entry, sl: kv.sl, tp: kv.tp, status: kv.status, tp_on: kv.tp_on, managed: kv.managed || null } : null });
      }
      const slOnN = slOn === false ? 0 : 1, tpOnN = tpOn === false ? 0 : 1;
      const slN = Number(sl), tpN = Number(tp);
      if (!tradingsymbol || !isFinite(slN) || !isFinite(tpN) || slN <= 0 || tpN <= 0) {
        return res.status(400).json({ success: false, error: 'Missing tradingsymbol / sl / tp' });
      }
      const kc = getKiteClient();
      // @ts-ignore
      if (!kc || !kc.access_token) return res.json({ success: false, error: 'No active Kite session — please log in to Zerodha today.' });
      let positions: any;
      try { positions = await kc.getPositions(); } catch (e: any) { return res.json({ success: false, error: 'Could not read positions: ' + (e?.message || e) }); }
      const pos = ((positions && positions.net) || []).find((p: any) => p.tradingsymbol === tradingsymbol && p.quantity !== 0);
      if (!pos) return res.json({ success: false, noPosition: true, error: `No open position for ${tradingsymbol} on Zerodha.` });
      // SENSEX (BFO) auto SL/TP enabled 21 Oct 2026 at Martin's request, same as
      // NIFTY. The July guard that refused BFO arms is gone: the exit order, the
      // position check and the 3s poll all use the position's own exchange, the
      // tick path streams the BFO contract by token, and the trailing engine reads
      // SENSEX's own index price for delta and pullbacks (below / feedSensexSpot…).
      const side = pos.quantity > 0 ? 'BUY' : 'SELL';
      const long = side === 'BUY';
      // Orientation sanity: a long option exits DOWN at SL and UP at target.
      if (long ? !(slN < tpN) : !(slN > tpN)) {
        return res.json({ success: false, error: long ? 'For a long option, SL must be below TARGET.' : 'For a short option, SL must be above TARGET.' });
      }
      const entryPx = Number(entry) > 0 ? Number(entry) : (pos.average_price || 0);
      // THE ENTRY IS A WALL UNTIL TP1 (30 Oct 2026, Martin): before the first
      // target is reached the target may not be set below the entry (mirrored for
      // a short). Since 13 Nov 2026 the STOP may cross the entry to lock profit,
      // provided the live premium is still beyond it — see server/entry_wall.ts.
      // The chart stops the lines in the same places; this refuses anything that
      // gets past it.
      if (entryPx > 0 && req.body?.source !== 'auto') {
        const pt: any = trailStates.get(tradingsymbol);
        const tp1Hit = !!(pt && Math.abs(Number(pt.entry) - entryPx) < 0.01 && (pt.tp1Done || Number(pt.rung) > 1));
        const wall = entryWallError({ long, entry: entryPx, sl: slN, tp: tpN, slOn: !!slOnN, tpOn: !!tpOnN, tp1Hit,
          // The live tick when the ticker has one — getPositions' last_price can lag
          // by seconds, and this is the price the stop is being placed against.
          ltp: Number(getLatestTick(pos.instrument_token)?.ltp) || Number(pos.last_price) || null });
        if (wall) return res.json({ success: false, error: wall, entryWall: true });
      }
      // Resolve the contract's instrument token so the ticker can stream it (the
      // tick engine's primary path). null is fine — the 3s poll covers the rule.
      let ruleToken: number | null = null;
      try { ruleToken = await getOptionToken(pos.exchange || 'NFO', tradingsymbol); } catch (e) { ruleToken = null; }
      // TRAILING EXIT (Martin's pullback method). Built here, at arm time, from
      // the position's real quantity and lot size. Re-arming an already-trailing
      // rule with new SL/TP keeps its progress (tp1Done, costMoved) but
      // adopts the new levels — a drag on the chart must not reset the booking.
      let trailJson: string | null = null;
      if (trail === true || trail === 'true') {
        try {
          const info = await getContractInfo(tradingsymbol);
          const lotSize = Number(info?.lot_size) || 75;
          const optionType: 'CE' | 'PE' = (String(optTypeIn || info?.instrument_type || (tradingsymbol.endsWith('PE') ? 'PE' : 'CE')).toUpperCase() === 'PE') ? 'PE' : 'CE';
          const risk = Math.abs(entryPx - slN);
          // Minimum pullback: a quarter of the risk, translated to spot points via
          // delta. Delta from the option's own live premium; 0.5 if unsolvable.
          // The option's OWN underlying: NIFTY's price was used for every contract,
          // which for a SENSEX option (strike ~74,000 vs spot ~22,000) gives a
          // meaningless delta. NIFTY options are unchanged (latestSpot).
          const isNifty = isNiftyOptionSymbol(tradingsymbol);
          const isSensex = isSensexOptionSymbol(tradingsymbol);
          const underSpot = isSensex ? (sensexIndexToken ? (getLatestTick(sensexIndexToken)?.ltp || 0) : 0) : latestSpot;
          let delta = 0.5;
          try {
            if (info?.strike && info?.expiry && underSpot > 0 && pos.last_price > 0) {
              const expMs = new Date(info.expiry + 'T15:40:00+05:30').getTime();
              const T = Math.max(0.15, (expMs - Date.now()) / 86400000) / 365;
              const iv = impliedVol(optionType, underSpot, Number(info.strike), T, 0.065, pos.last_price);
              if (iv) delta = Math.abs(bsDelta(optionType, underSpot, Number(info.strike), T, 0.065, iv)) || 0.5;
            }
          } catch (e) { delta = 0.5; }
          const minPullbackSpot = +(0.25 * risk / Math.max(0.15, delta)).toFixed(2);
          const prev = trailStates.get(tradingsymbol);
          const st = createTrailState({
            side, optionType, entry: entryPx, sl: slN, tp: tpN,
            qty: Math.abs(pos.quantity), lotSize, minPullbackSpot,
            spotNow: isNifty && latestSpot > 0 ? latestSpot : (isSensex && underSpot > 0 ? underSpot : null),
            // Absent means ON, so an older client cannot silently disable the
            // ladder; the switch has to be turned off deliberately.
            trailTp: trailTp !== false && trailTp !== 'false',
          });
          if (prev && prev.entry === entryPx) {
            // A DRAG DEFINES THE LEVELS. The dragged SL and TP become SL1 and TP1
            // outright — the half books at the target now on the chart, and the
            // 70% mark is measured to that target. This previously carried tp1
            // and origReward from the ORIGINAL arm, so moving the lines changed
            // what was drawn but not what the engine acted on: the half would
            // still have booked at the old 1:2 target. That is the behaviour
            // Martin hit mid-trade, and it is why st.tp1 is deliberately NOT
            // carried over here.
            //
            // Only PROGRESS carries: a half already booked stays booked, and a
            // stop already moved to cost is not re-triggered. Re-arming must
            // never un-book quantity that has actually been sold.
            st.tp1Done = prev.tp1Done; st.costMoved = prev.costMoved;
            st.qtyRemaining = prev.qtyRemaining; st.lastPrem = prev.lastPrem;
            // Ladder progress carries too, so a drag mid-ladder does not send the
            // runner back to rung 1 and re-book a half that is already sold.
            st.rung = prev.rung; st.prevTp = prev.prevTp;
            // st.tp1 / origRisk / origReward come from THIS arm, i.e. the dragged
            // levels — createTrailState already set them from slN and tpN above.
          }
          trailJson = JSON.stringify(st);
          console.log(`[trail] ARMED ${tradingsymbol} ${optionType} lot=${lotSize} minPullback=${minPullbackSpot} delta=${delta.toFixed(2)} spotStructure=${isNifty ? 'on (NIFTY)' : isSensex ? 'on (SENSEX)' : 'off'}`);
        } catch (e: any) {
          console.error('[trail] could not build trail state, arming as plain SL/TP:', e?.message || e);
          trailJson = null;
        }
      }
      // The rule records the account it was armed on; the watchers refuse to act
      // on it while a different account is logged in.
      db.prepare(`INSERT INTO premium_exit_rules (tradingsymbol, exchange, side, qty, entry, sl, tp, status, attempts, last_ltp, detail, instrument_token, trail_state, created_at, updated_at, kite_user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0, NULL, '', ?, ?, ?, ?, ?)
        ON CONFLICT(tradingsymbol) DO UPDATE SET exchange=excluded.exchange, side=excluded.side, qty=excluded.qty,
          entry=excluded.entry, sl=excluded.sl, tp=excluded.tp, status='ACTIVE', attempts=0, detail='',
          instrument_token=excluded.instrument_token, trail_state=excluded.trail_state, updated_at=excluded.updated_at,
          kite_user_id=excluded.kite_user_id`)
        .run(tradingsymbol, pos.exchange || 'NFO', side, Math.abs(pos.quantity), entryPx, slN, tpN, ruleToken, trailJson, Date.now(), Date.now(), getKiteUserId());
      // Switches written separately so the long upsert above stays exactly as it was.
      db.prepare('UPDATE premium_exit_rules SET sl_on = ?, tp_on = ? WHERE tradingsymbol = ?').run(slOnN, tpOnN, tradingsymbol);
      const armedRow: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
      syncPremiumRuleInMemory(armedRow);
      loadTrailState(armedRow);
      pushTickerSubscriptions(); // stream the armed contract right away (don't wait for the 10s refresh)
      console.log(`[premium-exit] ARMED ${tradingsymbol} side=${side} entry=${entryPx} sl=${slN} tp=${tpN} token=${ruleToken ?? 'unresolved (poll only)'}`);
      // A Telegram-signal trade re-armed from the chart is handed to Martin (or,
      // in its first seconds, the chart's default is replaced by the message's SL).
      try { signalNoteManualRearm(tradingsymbol); } catch (e) {}
      return res.json({ success: true, rule: { tradingsymbol, side, entry: entryPx, sl: slN, tp: tpN, status: 'ACTIVE' } });
    } catch (e: any) {
      console.error('[premium-exit set]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Is this position deliberately running without a stop?
  app.get('/api/premium-exit/free', (req, res) => {
    try {
      const sym = String(req.query.tradingsymbol || ''), entry = Number(req.query.entry);
      if (!sym || !Number.isFinite(entry)) return res.json({ free: false });
      const row = db.prepare('SELECT 1 FROM premium_exit_free WHERE tradingsymbol = ? AND ABS(entry - ?) < 0.001').get(sym, entry);
      // A leg of a Jodi runs free of the chart's automatic SL / TP for as long as
      // the Jodi is managing it (server/jodi.ts): the chart asks here before it
      // arms its default, and draws no SL / TP lines for a position that is free.
      return res.json({ free: !!row || jodiManages(sym), jodi: jodiManages(sym) || undefined });
    } catch (e: any) { return res.json({ free: false }); }
  });

  // A Telegram-managed trade's rule row has its target leg OFF (the ladder has no
  // target exit). The chart is shown the ladder instead: the live SL and the NEXT
  // target (TP1, TP2, then TP3) as the target line, marked managed so a drag goes
  // to /api/signals/levels and the label reads TP1/TP2/TP3. Display only — the
  // row itself is not changed, so nothing that fires exits sees a target.
  const managedView = (row: any) => {
    if (!row) return row;
    let m: any = null;
    try { m = signalManagedLevels(String(row.tradingsymbol)); } catch (e) { m = null; }
    if (!m) return row;
    return { ...row, sl: m.sl, tp: m.nextTp ?? row.tp, tp_on: m.nextTp != null ? 1 : 0, managed: m };
  };
  app.get('/api/premium-exit/get', (req, res) => {
    try {
      const sym = String(req.query.tradingsymbol || '');
      if (!sym) return res.json({ rule: null });
      const row: any = db.prepare("SELECT * FROM premium_exit_rules WHERE tradingsymbol=?").get(sym);
      if (!row || row.status !== 'ACTIVE') return res.json({ rule: null });
      let trailSummary: any = null;
      const st = trailStates.get(sym);
      if (st) trailSummary = { tp1: st.tp1, tp1Done: st.tp1Done, costMoved: st.costMoved,
        qtyRemaining: st.qtyRemaining, rung: st.rung, trailTp: st.trailTp };
      return res.json({ rule: managedView({ ...row, trail: trailSummary }) });
    } catch (e: any) { return res.status(500).json({ rule: null, error: e?.message || String(e) }); }
  });

  app.post('/api/premium-exit/clear', express.json(), (req, res) => {
    try {
      const { tradingsymbol } = req.body || {};
      if (!tradingsymbol) return res.status(400).json({ success: false, error: 'Missing tradingsymbol' });
      const prevRow: any = db.prepare("SELECT instrument_token FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
      db.prepare("UPDATE premium_exit_rules SET status='CANCELLED', updated_at=? WHERE tradingsymbol=? AND status='ACTIVE'").run(Date.now(), tradingsymbol);
      syncPremiumRuleInMemory(null, prevRow?.instrument_token ? Number(prevRow.instrument_token) : null);
      trailStates.delete(tradingsymbol);
      // Remember the position runs free, so a reload does not re-arm defaults.
      const entry = Number(req.body?.entry);
      if (Number.isFinite(entry) && entry > 0) {
        db.prepare('INSERT OR REPLACE INTO premium_exit_free (tradingsymbol, entry, at) VALUES (?, ?, ?)').run(tradingsymbol, entry, Date.now());
      }
      return res.json({ success: true });
    } catch (e: any) { return res.status(500).json({ success: false, error: e?.message || String(e) }); }
  });

  // FALLBACK watcher: every 3s, batch-fetch LTP over REST for all ACTIVE rules.
  // The tick path above is the primary trigger (reacts within the tick that
  // crossed the level — the expiry-day seatbelt); this poll is the net under it
  // for rules with no resolved token, WS disconnects, or missed ticks. Both
  // paths funnel into firePremiumExit, whose atomic ACTIVE→TRIGGERED claim
  // guarantees at most one exit order no matter who sees the cross first.
  setInterval(async () => {
    try {
      const rules: any[] = db.prepare("SELECT * FROM premium_exit_rules WHERE status='ACTIVE'").all() as any[];
      if (!rules.length) return;
      const kc = getKiteClient();
      // @ts-ignore
      if (!kc || !kc.access_token) return;
      const keys = rules.map(r => `${r.exchange || 'NFO'}:${r.tradingsymbol}`);
      let ltpMap: any = {};
      try { ltpMap = await kc.getLTP(keys); } catch { return; }
      for (const r of rules) {
        const k = `${r.exchange || 'NFO'}:${r.tradingsymbol}`;
        const ltp = ltpMap && ltpMap[k] && ltpMap[k].last_price;
        if (typeof ltp !== 'number' || ltp <= 0) continue;
        try { db.prepare("UPDATE premium_exit_rules SET last_ltp=?, updated_at=? WHERE tradingsymbol=?").run(ltp, Date.now(), r.tradingsymbol); } catch (e) {}
        const st = trailStates.get(r.tradingsymbol);
        if (st) {
          const acts = onPremiumTick(st, ltp);
          if (acts.length) await applyTrailActions(r.tradingsymbol, st, acts, 'poll');
          continue;
        }
        const hit = evalPremiumRule(r, ltp);
        if (!hit) continue;
        const reason = `PREMIUM ${hit} @ ${ltp} (poll)`;
        await firePremiumExit(r.tradingsymbol, reason);
      }
    } catch (e) { /* the watcher must never crash the server */ }
  }, 3000);

  app.post('/api/exit-position', express.json(), async (req, res) => {
    marginsTouched(); res.on('finish', marginsTouched);      // the funds change with it: see /api/margins
    try {
      const { tradingsymbol, reason } = req.body || {};
      if (!tradingsymbol) return res.status(400).json({ success: false, error: 'Missing tradingsymbol' });
      const result = await closePositionBySymbol(tradingsymbol, reason || 'MANUAL');
      // A manual exit disarms any premium SL/TP rule for the symbol.
      if (result.ok || result.alreadyClosed) {
        try {
          const prevRow: any = db.prepare("SELECT instrument_token FROM premium_exit_rules WHERE tradingsymbol=?").get(tradingsymbol);
          db.prepare("UPDATE premium_exit_rules SET status='CANCELLED', updated_at=? WHERE tradingsymbol=? AND status='ACTIVE'").run(Date.now(), tradingsymbol);
          syncPremiumRuleInMemory(null, prevRow?.instrument_token ? Number(prevRow.instrument_token) : null);
        } catch (e) {}
      }
      if (result.ok) return res.json({ success: true, orderId: result.orderId });
      return res.json({ success: false, error: result.error, alreadyClosed: !!result.alreadyClosed });
    } catch (e: any) {
      console.error('[exit-position]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.post('/api/exit-rules', express.json(), (req, res) => {
    try {
      const { tradingsymbol, exchange, qty, product, positionSide, spotLower, spotUpper, spotMode, rsiLower, rsiUpper, timeframe } = req.body;
      if (!tradingsymbol || !qty) return res.status(400).json({ success: false, error: 'Missing tradingsymbol or qty' });
      const { trailEnabled, trailCandles, targetPrice, trailDir, stopMode, targetMode, structureStop } = req.body || {};
      const exitSide = String(positionSide).toUpperCase() === 'BUY' ? 'SELL' : 'BUY';
      const sMode = (stopMode === 'TOUCH' ? 'TOUCH' : 'CLOSE');
      const tMode = (targetMode === 'TOUCH' ? 'TOUCH' : 'CLOSE');
      const structStop = (structureStop === 'VWAP' || structureStop === 'OR') ? structureStop : null;
      db.prepare("UPDATE exit_rules SET status='CANCELLED' WHERE tradingsymbol=? AND status='ACTIVE'").run(tradingsymbol);
      const info = db.prepare(`INSERT INTO exit_rules
        (tradingsymbol, exchange, qty, product, exit_side, spot_lower, spot_upper, spot_mode, rsi_lower, rsi_upper, timeframe, underlying_token, status, detail, created_at, trail_enabled, trail_candles, target_price, trail_dir, trail_active, trail_stop, stop_mode, target_mode, structure_stop)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'ACTIVE', '', ?, ?,?,?,?, 0, NULL, ?, ?, ?)`).run(
          tradingsymbol, exchange || 'NFO', parseInt(qty, 10), product || 'MIS', exitSide,
          spotLower || null, spotUpper || null, sMode,
          rsiLower || null, rsiUpper || null, String(timeframe || '5'), '256265', Math.floor(Date.now() / 1000),
          trailEnabled ? 1 : 0, parseInt(trailCandles, 10) || 3, targetPrice || null, (trailDir === 'SHORT' ? 'SHORT' : (trailDir === 'LONG' ? 'LONG' : null)),
          sMode, tMode, structStop
        );
      const kc = getKiteClient();
      // @ts-ignore
      const armed = !!(kc && kc.access_token);
      return res.json({ success: true, id: Number(info.lastInsertRowid), armed });
    } catch (e: any) {
      console.error('[exit-rules POST]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // ===== Trade Journal endpoints (Phase 1) =====
  // List journaled trades (most recent first). Optional ?status=OPEN|CLOSED and ?limit=N.
  // Pull the day's REAL fills from Zerodha into the journal, so trades taken in
  // the Kite app appear alongside trades taken here. Kite is the source of truth:
  // each fill carries its own order_id, and (order_id, trade_id) is UNIQUE, so
  // re-running this is idempotent — it can never double-count a trade.
  //
  // Buys and sells for the same symbol are paired FIFO into one journal row, so a
  // round trip shows as a single CLOSED trade with a real P&L rather than two
  // disconnected legs. An unmatched buy stays OPEN.
  app.post('/api/journal/import-kite', express.json(), async (_req, res) => {
    try {
      adoptLegacyJournalRows();
      const owner = journalOwner();
      if (!owner) return res.json({ success: false, error: 'No active Kite session — log in to Zerodha first.' });
      const kc = getKiteClient();
      // @ts-ignore
      if (!kc || !kc.access_token) return res.json({ success: false, error: 'No active Kite session — log in to Zerodha first.' });
      let trades: any[] = [];
      try { trades = await kc.getTrades(); } catch (e: any) {
        return res.json({ success: false, error: 'Could not read trades from Zerodha: ' + (e?.message || e) });
      }
      if (!Array.isArray(trades) || trades.length === 0) return res.json({ success: true, imported: 0, note: 'Zerodha reported no fills today.' });

      // Kite returns 'YYYY-MM-DD HH:MM:SS' with NO timezone, and it is IST. The
      // server runs in UTC, so new Date(v) read it as UTC and the browser then
      // rendered it in IST — applying the +5:30 offset a second time. A 09:52 am
      // fill displayed as 3:22 pm. Pin the zone explicitly.
      const ts = (t: any) => {
        const v = t.fill_timestamp || t.exchange_timestamp || t.timestamp;
        if (!v) return Date.now();
        // The kiteconnect library has ALREADY parsed these into Date objects. The
        // string path below turned one into "Fri Sep 18 2026 ..." + "+05:30",
        // which is not a date, so every fill fell through to Date.now() — which
        // is why every trade showed the import time (10:58) as its entry and exit.
        // The kiteconnect library turns "2026-09-18 09:27:32" into a Date with
        // `new Date(str)`. A zoneless, space-separated string is read as the
        // SERVER's local time — and this server runs in UTC — so a 09:27 IST fill
        // became 09:27 UTC, which renders as 14:57 IST. Every morning trade showed
        // an afternoon time. Kite's wall clock is always IST, so the components
        // are re-read and re-anchored to IST. Using the LOCAL getters makes this
        // independent of whatever zone the server happens to run in.
        if (v instanceof Date) {
          const ms = Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(),
                              v.getHours(), v.getMinutes(), v.getSeconds(), v.getMilliseconds())
                     - 5.5 * 3600000;
          return isFinite(ms) ? ms : Date.now();
        }
        if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
        let str = String(v).trim();
        if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(str)) str = str.replace(' ', 'T') + '+05:30';
        const ms = new Date(str).getTime();
        return isFinite(ms) ? ms : Date.now();
      };
      const sorted = [...trades].sort((a, b) => ts(a) - ts(b));

      const now = Date.now();
      const istNow = new Date(now + 5.5 * 3600000);
      const dayStart = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - 5.5 * 3600000;

      // OVERNIGHT POSITIONS. Kite's trade list only has TODAY's fills. A position
      // carried in from yesterday (NRML) is not in it, so the first sell of the day
      // looked like a fresh short, the next buy "closed" that short at a profit,
      // and the leftover appeared as an OPEN short that does not exist. The book
      // is seeded with each carried quantity at Kite's previous close — the same
      // basis Kite uses for the day's P&L on that position — so the pairing and
      // the P&L line up with the Kite app.
      //
      // Where the journal already HOLDS the entry — a BTST bought through the app
      // or imported yesterday sits as an OPEN row with its real price and time —
      // that row IS the lot: the trade closes on that row, so it reads "entered
      // Thursday 101.25, exited Friday 104.70" rather than a synthetic row dated
      // today. Kite's previous close is only the fallback for a carried quantity
      // the journal never saw (a trade placed in the Kite app on a day nothing
      // was imported).
      const openLots: Record<string, any[]> = {};
      const priorRowIds: number[] = [];   // rows re-issued below; deleted before the rewrite
      try {
        const posResp: any = await kc.getPositions();
        const net: any[] = Array.isArray(posResp?.net) ? posResp.net : [];
        // Journal rows from earlier days that are still open, or that were CLOSED
        // TODAY by anything — not only by an earlier run of this import.
        //
        // It used to require the import's own "carried" marker on a row closed
        // today. But the app's exit path also closes rows, and it records Kite's
        // last traded price at the moment the exit order is PLACED — which in the
        // first minute of the session is still yesterday's close. Martin's BTST
        // (bought 23 Sep at 121.30, sold 24 Sep at 40.40) was closed that way at
        // 106.60, lacked the marker, so the import did not recognise it as the
        // carried lot: it estimated a second entry at the previous close and
        // split one trade into two rows. The total was right; the story was not.
        //
        // A row entered before today and closed today IS a carried position being
        // closed today, so it is treated as the lot and re-paired against today's
        // real fills — replacing a stale exit with the actual one. Only rows that
        // match a real overnight quantity are ever consumed, so nothing else moves.
        const prior = db.prepare(
          `SELECT * FROM trade_journal
            WHERE kite_user_id = ? AND entry_time < ? AND test_mode = 0 AND simulated = 0
              AND (status = 'OPEN' OR exit_time >= ?)
            ORDER BY entry_time ASC`
        ).all(owner, dayStart, dayStart) as any[];
        for (const p of net) {
          const oq = Number(p.overnight_quantity) || 0;
          if (!oq || !p.tradingsymbol) continue;
          const side = oq > 0 ? 'BUY' : 'SELL';
          let remaining = Math.abs(oq);
          const book = (openLots[p.tradingsymbol] = openLots[p.tradingsymbol] || []);
          for (const r of prior) {
            if (remaining <= 0) break;
            if (r.tradingsymbol !== p.tradingsymbol || String(r.side).toUpperCase() !== side) continue;
            if (!(Number(r.entry_price) > 0)) continue;
            const take = Math.min(remaining, Number(r.qty) || 0);
            if (take <= 0) continue;
            let ctx: any = null; try { ctx = r.context ? JSON.parse(r.context) : null; } catch {}
            book.push({
              side, qty: take, price: Number(r.entry_price), when: Number(r.entry_time),
              product: r.product || p.product || 'NRML',
              orderId: `PRIOR:${r.id}`, tradeId: null, carried: true,
              priorCtx: ctx, priorEntrySpot: r.entry_spot ?? null,
              // What the entry was charged on the day it was bought, if the
              // journal priced it then — a carried lot must not have its entry
              // re-priced at today's rates.
              priorCharges: { detail: parseDetail(r.charges_detail), qty: Number(r.qty) || 0 },
            });
            priorRowIds.push(r.id);
            remaining -= take;
          }
          if (remaining > 0) {
            const basis = Number(p.close_price) > 0 ? Number(p.close_price) : Number(p.average_price) || 0;
            if (basis > 0) book.push({
              side, qty: remaining, price: basis,
              when: dayStart + (9 * 60 + 15) * 60000, product: p.product || 'NRML',
              orderId: 'OVERNIGHT', tradeId: null, carried: true, basisIsClose: true,
            });
          }
        }
      } catch (e) { console.error('[journal import-kite] positions read failed (overnight seeding skipped)', e); }

      // FIFO pair per symbol.
      const rows: any[] = [];
      for (const t of sorted) {
        const sym = t.tradingsymbol; if (!sym) continue;
        const side = String(t.transaction_type || '').toUpperCase();
        let qty = Number(t.quantity) || 0; if (qty <= 0) continue;
        const price = Number(t.average_price ?? t.price) || 0;
        const when = ts(t);
        const key = `${sym}`;
        const book = openLots[key] || (openLots[key] = []);
        // Does this fill close existing opposite lots?
        while (qty > 0 && book.length && book[0].side !== side) {
          const lot = book[0];
          const take = Math.min(qty, lot.qty);
          const pnl = lot.side === 'BUY' ? (price - lot.price) * take : (lot.price - price) * take;
          rows.push({ sym, side: lot.side, qty: take, entry: lot.price, entryTime: lot.when, exit: price, exitTime: when,
                      product: lot.product, status: 'CLOSED', pnl, orderId: lot.orderId, carried: !!lot.carried,
                      priorCtx: lot.priorCtx || null, priorEntrySpot: lot.priorEntrySpot ?? null, basisIsClose: !!lot.basisIsClose,
                      // Which order closed this piece: an exit taken in two parts
                      // is two orders and two brokerages, and one sell order can
                      // close two entries — the charges follow the orders.
                      exitOrderId: String(t.order_id || ''), exchange: t.exchange || null, priorCharges: lot.priorCharges || null });
          lot.qty -= take; qty -= take;
          if (lot.qty <= 0) book.shift();
        }
        if (qty > 0) book.push({ side, qty, price, when, product: t.product || 'MIS', orderId: t.order_id, tradeId: t.trade_id, exchange: t.exchange || null });
      }
      // Anything left unmatched is still open.
      for (const key of Object.keys(openLots)) {
        for (const lot of openLots[key]) {
          rows.push({ sym: key, side: lot.side, qty: lot.qty, entry: lot.price, entryTime: lot.when,
                      exit: null, exitTime: null, product: lot.product, status: 'OPEN', pnl: null, orderId: lot.orderId, carried: !!lot.carried,
                      priorCtx: lot.priorCtx || null, priorEntrySpot: lot.priorEntrySpot ?? null, basisIsClose: !!lot.basisIsClose,
                      exitOrderId: null, exchange: lot.exchange || null, priorCharges: lot.priorCharges || null });
        }
      }

      // AGGREGATE to one row per ENTRY ORDER. Chunks of one order filling at five
      // paise apart collapse into one trade. But two separate round trips in the
      // same strike stay two rows: the old key (symbol + side) merged them into a
      // single "BUY 1755" that was never placed, with blended prices nobody paid.
      type Agg = { sym: string; side: string; qty: number; entryQP: number; exitQP: number;
                   entryTime: number; exitTime: number | null; product: string; status: string; pnl: number;
                   orderId: string; carried: boolean; priorCtx: any; priorEntrySpot: number | null; basisIsClose: boolean;
                   exits: Map<string, number>; exchange: string | null; priorCharges: any };
      const aggs = new Map<string, Agg>();
      for (const r of rows) {
        const oid = String(r.orderId || 'NA');
        const k = `${r.sym}|${r.status}|${r.side}|${oid}`;
        const a = aggs.get(k) || { sym: r.sym, side: r.side, qty: 0, entryQP: 0, exitQP: 0,
                                   entryTime: r.entryTime, exitTime: null, product: r.product, status: r.status, pnl: 0,
                                   orderId: oid, carried: !!r.carried, priorCtx: r.priorCtx || null,
                                   priorEntrySpot: r.priorEntrySpot ?? null, basisIsClose: !!r.basisIsClose,
                                   exits: new Map<string, number>(), exchange: r.exchange || null, priorCharges: r.priorCharges || null };
        a.qty += r.qty;
        a.entryQP += r.entry * r.qty;                       // quantity-weighted, so the
        if (r.exit != null) a.exitQP += r.exit * r.qty;     // average price is the real one
        a.entryTime = Math.min(a.entryTime, r.entryTime);   // first fill in
        if (r.exitTime != null) a.exitTime = Math.max(a.exitTime ?? 0, r.exitTime);  // last fill out
        a.pnl += r.pnl || 0;
        if (r.exitOrderId) a.exits.set(r.exitOrderId, (a.exits.get(r.exitOrderId) || 0) + r.qty);
        aggs.set(k, a);
      }

      // CHARGES (16 Nov 2026). Each executed order is priced by Zerodha's own
      // calculator (server/trade_charges.ts) and its charges are shared among the
      // journal rows it opened or closed, by quantity. Done HERE — before the
      // day's rows are wiped below — because it waits on the broker, and the
      // window in which today's rows are missing from the table must not grow.
      // It cannot fail the import: with no answer the journal falls back to the
      // formula and says the figure is an estimate.
      let priced = new Map<string, any>();
      try {
        const byOrder = new Map<string, ExecOrder & { value: number }>();
        for (const t of sorted) {
          const oid = String(t.order_id || ''); const q = Number(t.quantity) || 0; const px = Number(t.average_price ?? t.price) || 0;
          const side = String(t.transaction_type || '').toUpperCase();
          if (!oid || q <= 0 || px <= 0 || (side !== 'BUY' && side !== 'SELL') || !t.tradingsymbol) continue;
          const o = byOrder.get(oid) || { order_id: oid, exchange: String(t.exchange || 'NFO'), tradingsymbol: String(t.tradingsymbol), transaction_type: side as 'BUY' | 'SELL',
                                          product: String(t.product || 'MIS'), quantity: 0, average_price: 0, value: 0 };
          o.quantity += q; o.value += q * px; o.average_price = o.value / o.quantity;
          byOrder.set(oid, o);
        }
        priced = await chargesForOrders(kc, owner, Array.from(byOrder.values()).map(({ value, ...o }) => o), journalDay(now));
      } catch (e) { console.error('[journal import-kite] charges unavailable (rows will be estimated)', e); }
      // The day's opening balance, once the session is under way (and the day's
      // pay-ins kept current). Its own try/catch inside; never throws.
      await captureCapital(kc, owner);

      // /(\d+)(CE|PE)$/ is GREEDY: on NIFTY2692223300CE it swallowed the expiry
      // too and stored 2692223300 as the strike. parseContractSymbol splits the
      // expiry from the strike properly; the old regex stays as the fallback for
      // a symbol shaped in some way it does not recognise.
      const parse = (sym: string) => {
        const p = parseContractSymbol(sym);
        if (p && p.strike != null) return { strike: p.strike, optionType: p.optionType };
        const m = /(\d{4,6})(CE|PE)$/.exec(sym || '');
        return m ? { strike: Number(m[1]), optionType: m[2] } : { strike: null, optionType: null };
      };

      // REBUILD, don't accumulate. Kite's trade list is the full truth for the day,
      // so previously imported rows for today are cleared and rewritten. The first
      // version only ever INSERTED, so a lot imported while still open left a stale
      // OPEN row behind forever — which is why closed positions kept showing OPEN,
      // and why the same symbol appeared open at two different quantities.
      // Only auto-imported rows are touched; anything hand-entered is left alone.
      // Scoped to THIS account: unscoped, importing on one account erased the
      // other account's day, which is a large part of why the journal read wrong
      // after the client-ID swap.
      // Hand-corrected rows are left exactly as they are, and the fingerprints they
      // occupy are not re-inserted below. Zerodha cannot supply a BTST's true entry
      // price — its trade list is today only — so a correction has to outlive the
      // rebuild or it is undone within five minutes.
      const lockedKeys = new Set(
        (db.prepare(`SELECT kite_key AS k FROM trade_journal WHERE locked = 1 AND kite_user_id = ? AND kite_key IS NOT NULL`)
          .all(owner) as any[]).map((r) => String(r.k))
      );
      const wipe = db.prepare(
        `DELETE FROM trade_journal WHERE kite_key IS NOT NULL AND entry_time >= ? AND kite_user_id = ? AND locked = 0`
      ).run(dayStart, owner);
      // Carried-in rows are re-issued from their lots below, with their original
      // entry date and price and today's exit.
      if (priorRowIds.length) {
        const delPrior = db.prepare(`DELETE FROM trade_journal WHERE id = ? AND kite_user_id = ? AND locked = 0`);
        for (const id of priorRowIds) delPrior.run(id, owner);
      }

      // Rows this app wrote itself when it placed the order describe the SAME
      // trades the broker is now reporting, at the price the app expected rather
      // than the fill, with the exit stamped from a position snapshot. Kept
      // alongside the import they doubled every trade with worse numbers. They
      // are replaced — but the market context captured at entry (spot, RSI,
      // S/R, PDH/PDL) is the one thing only the app knows, so it is carried
      // over to the broker's row for that symbol.
      const appRows = db.prepare(
        `SELECT id, tradingsymbol, context, entry_spot FROM trade_journal
          WHERE kite_key IS NULL AND kite_user_id = ? AND entry_time >= ? AND test_mode = 0 AND simulated = 0`
      ).all(owner, dayStart) as any[];
      const contextBySym = new Map<string, any>();
      const entrySpotBySym = new Map<string, number>();
      const importedSyms = new Set(Array.from(aggs.values()).map((a) => a.sym));
      const delApp = db.prepare(`DELETE FROM trade_journal WHERE id = ?`);
      for (const r of appRows) {
        if (!importedSyms.has(r.tradingsymbol)) continue;   // broker never saw it; leave it
        try { const c = r.context ? JSON.parse(r.context) : null; if (c && !contextBySym.has(r.tradingsymbol)) contextBySym.set(r.tradingsymbol, c); } catch {}
        // The index level at entry is the app's own observation — the broker never
        // reports it — so it must survive being replaced by the broker's row.
        if (Number(r.entry_spot) > 0 && !entrySpotBySym.has(r.tradingsymbol)) entrySpotBySym.set(r.tradingsymbol, Number(r.entry_spot));
        delApp.run(r.id);
      }

      // For trades taken in the Kite app the index level at entry was never
      // recorded here, so it is read back from NIFTY's own 1-minute history: the
      // candle covering each fill. One call for the whole day, then a lookup per
      // trade. If history is unavailable the column simply stays empty.
      const spotByMinute = new Map<number, number>();
      try {
        const first = Math.min(...Array.from(aggs.values()).map((a) => a.entryTime));
        if (Number.isFinite(first)) {
          const fromMs = Math.min(first, dayStart + (9 * 60 + 15) * 60000);
          const toIST = (ms: number) => {
            const x = new Date(ms + 5.5 * 3600000); const p = (n: number) => String(n).padStart(2, '0');
            return `${x.getUTCFullYear()}-${p(x.getUTCMonth() + 1)}-${p(x.getUTCDate())} ${p(x.getUTCHours())}:${p(x.getUTCMinutes())}:${p(x.getUTCSeconds())}`;
          };
          const candles: any[] = (await kc.getHistoricalData(256265, 'minute', toIST(fromMs - 60000), toIST(now))) || [];
          for (const c of candles) {
            const t = new Date(c.date).getTime();
            if (!isFinite(t)) continue;
            spotByMinute.set(Math.floor(t / 60000), Number(c.close));
          }
        }
      } catch (e) { console.error('[journal import-kite] spot history unavailable', e); }
      const spotAt = (ms: number | null): number | null => {
        if (!ms || !spotByMinute.size) return null;
        const m0 = Math.floor(ms / 60000);
        for (let d = 0; d <= 5; d++) {                 // nearest minute within five
          if (spotByMinute.has(m0 - d)) return spotByMinute.get(m0 - d)!;
          if (spotByMinute.has(m0 + d)) return spotByMinute.get(m0 + d)!;
        }
        return null;
      };

      let imported = 0;
      const ins = db.prepare(`INSERT OR REPLACE INTO trade_journal
        (tradingsymbol, exchange, option_type, strike, side, qty, product, entry_price, entry_time, context,
         test_mode, simulated, status, exit_price, exit_time, exit_reason, pnl, created_at, updated_at, kite_key, kite_user_id, entry_spot,
         charges, charges_detail)
        VALUES (?,?,?,?,?,?,?,?,?,?,0,0,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const a of aggs.values()) {
        if (a.qty <= 0) continue;
        const key = `${owner}|${a.carried ? a.entryTime : dayStart}|${a.sym}|${a.status}|${a.side}|${a.orderId}`;
        if (lockedKeys.has(key)) continue;          // corrected by hand; leave it alone
        const { strike, optionType } = parse(a.sym);
        const entryAvg = Math.round((a.entryQP / a.qty) * 100) / 100;
        const exitAvg = a.status === 'CLOSED' ? Math.round((a.exitQP / a.qty) * 100) / 100 : null;
        // A carried lot keeps the context captured when it was actually entered;
        // basisIsClose flags the fallback where the entry is Kite's previous close
        // rather than a price this account paid.
        const appCtx = a.priorCtx || contextBySym.get(a.sym);
        const ctx = { ...(appCtx || {}), source: a.priorCtx?.source || 'KITE_IMPORT',
                      ...(a.carried ? { carried: true } : {}), ...(a.basisIsClose ? { basisIsClose: true } : {}) };
        // This row's share of its orders' charges. null (nothing stored) leaves
        // the journal to estimate it when read.
        let cost: { total: number; detail: any } | null = null;
        try {
          cost = allocateRow({
            sym: a.sym, exchange: a.exchange, side: a.side, qty: a.qty, entryAvg, exitAvg, status: a.status,
            entryOrderId: /^(PRIOR:|OVERNIGHT$|NA$)/.test(a.orderId) ? null : a.orderId,
            entryDay: journalDay(a.entryTime), exitDay: a.exitTime ? journalDay(a.exitTime) : null,
            exits: a.exits, prior: a.priorCharges,
          }, priced);
        } catch (e) { console.error('[journal import-kite] charge allocation failed for', a.sym, e); }
        ins.run(
          a.sym, 'NFO', optionType, strike, a.side, a.qty, a.product, entryAvg, a.entryTime,
          JSON.stringify(ctx), a.status, exitAvg, a.exitTime,
          a.status === 'CLOSED' ? 'KITE' : null, a.status === 'CLOSED' ? Math.round(a.pnl * 100) / 100 : null,
          now, now,
          // The account is PART of the fingerprint. Without it, two accounts
          // trading the same strike on the same day produced the same key and
          // INSERT OR REPLACE silently overwrote one book with the other. The
          // entry order id keeps two round trips in one strike as two rows.
          key,
          owner,
          a.priorEntrySpot ?? entrySpotBySym.get(a.sym) ?? spotAt(a.entryTime) ?? null,
          cost ? cost.total : null, cost ? JSON.stringify(cost.detail) : null
        );
        imported++;
      }
      return res.json({ success: true, imported, replaced: wipe.changes, fills: trades.length });

    } catch (e: any) {
      console.error('[journal import-kite]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // NO CORRECTING BY HAND, NO DELETING (27 Nov 2026). Martin: "Remove the correct
  // price and delete buttons from the trade journal. I want it to be precisely
  // extracted from kite and keep the records without deletions".
  // PATCH /api/journal/:id let a row's prices be typed in and LOCKED it against
  // the next import (written for a position carried in from an earlier day,
  // whose entry Zerodha's list of today's trades does not have); DELETE removed
  // a row outright, for any account, with no check. The buttons are gone from
  // the Journal, and both routes now refuse, so nothing — an old copy of the
  // app still open, another screen, a script — can alter or remove a record.
  // Rows corrected before this stay as they are (still locked): what he typed
  // then is not thrown away by a release. Rows are still WRITTEN by the app
  // (a trade opened and closed) and rebuilt from Zerodha by Import.
  app.patch('/api/journal/:id', (_req, res) => res.status(403).json({ success: false, error: 'Journal prices come from Zerodha and are not corrected by hand.' }));

  // Excel export of the journal. Defaults to TODAY; ?from=&to= (YYYY-MM-DD, IST)
  // widens it. Scoped to the logged-in account like every other journal read.
  app.get('/api/journal/export.xlsx', async (req, res) => {
    try {
      adoptLegacyJournalRows();
      const uid = journalOwner();
      if (!uid) return res.status(401).json({ success: false, error: 'No active Kite session — log in to Zerodha first.' });

      const today = istDayStart(new Date());
      const todayStr = new Date(today + 5.5 * 3600000).toISOString().slice(0, 10);
      const { from, to } = journalRange(req.query.from ?? todayStr, req.query.to ?? todayStr);

      const rows = db.prepare(
        `SELECT * FROM trade_journal WHERE kite_user_id = ? AND entry_time >= ? AND entry_time <= ?
         ORDER BY entry_time ASC`
      ).all(uid, from, to) as any[];

      const ist = (ms: number | null) => {
        if (!ms) return '';
        return new Date(ms + 5.5 * 3600000).toISOString().replace('T', ' ').slice(0, 19);
      };

      const ExcelJS = await import('exceljs');
      const wb = new ExcelJS.default.Workbook();
      wb.creator = 'NIFTY Quant Terminal';
      wb.created = new Date();
      const ws = wb.addWorksheet('Trades', { views: [{ state: 'frozen', ySplit: 1 }] });

      ws.columns = [
        { header: 'Date (IST)',      key: 'date',     width: 12 },
        { header: 'Contract',        key: 'sym',      width: 26 },
        { header: 'Strike',          key: 'strike',   width: 9 },
        { header: 'Type',            key: 'otype',    width: 7 },
        { header: 'Expiry',          key: 'expiry',   width: 11 },
        { header: 'Side',            key: 'side',     width: 7 },
        { header: 'Qty',             key: 'qty',      width: 8 },
        { header: 'Product',         key: 'product',  width: 9 },
        { header: 'Entry',           key: 'entry',    width: 10 },
        { header: 'Entry time',      key: 'etime',    width: 20 },
        { header: 'Exit',            key: 'exit',     width: 10 },
        { header: 'Exit time',       key: 'xtime',    width: 20 },
        { header: 'Held (min)',      key: 'held',     width: 11 },
        { header: 'Points',          key: 'points',   width: 10 },
        { header: 'P&L',             key: 'pnl',      width: 12 },
        // Charges, what is left of the P&L after them, and the account balance
        // once the trade was closed (server/trade_charges.ts). "Charges from"
        // says whether the figure is Zerodha's own calculation or an estimate.
        { header: 'Charges',         key: 'charges',  width: 10 },
        { header: 'Net P&L',         key: 'net',      width: 12 },
        { header: 'Capital after',   key: 'capital',  width: 14 },
        { header: 'Charges from',    key: 'csrc',     width: 13 },
        { header: 'Status',          key: 'status',   width: 9 },
        { header: 'Exit reason',     key: 'reason',   width: 22 },
        { header: 'Entry spot',      key: 'espot',    width: 11 },
        { header: 'Source',          key: 'source',   width: 14 },
        { header: 'Account',         key: 'acct',     width: 10 },
        // The raw Zerodha symbol stays, last, for cross-checking against Kite.
        { header: 'Kite symbol',     key: 'raw',      width: 22 },
      ];
      ws.getRow(1).font = { bold: true };

      let acct: ReturnType<typeof journalAccounts> | null = null;
      try { acct = journalAccounts(uid, from, to); } catch (e) { console.error('[journal export] charges/capital unavailable', e); }
      const perDay = new Map<string, { closed: number; gross: number; charges: number }>();
      let realised = 0, wins = 0, losses = 0, chargesTotal = 0;
      for (const r of rows) {
        const cost = acct?.byId.get(r.id);
        const ctx = (() => { try { return r.context ? JSON.parse(r.context) : null; } catch { return null; } })();
        const points = (r.exit_price != null && r.entry_price != null)
          ? (String(r.side).toUpperCase() === 'BUY' ? r.exit_price - r.entry_price : r.entry_price - r.exit_price)
          : null;
        const held = (r.exit_time && r.entry_time) ? Math.round((r.exit_time - r.entry_time) / 60000) : null;
        // Every charge run up counts, including the entry of a trade still open
        // — the same rule as the journal page, so each day adds up: opened with
        // + net = left.
        const dk = ist(r.entry_time).slice(0, 10);
        const dd = perDay.get(dk) || { closed: 0, gross: 0, charges: 0 };
        chargesTotal += cost?.charges ?? 0; dd.charges += cost?.charges ?? 0;
        if (r.status === 'CLOSED' && typeof r.pnl === 'number') {
          realised += r.pnl;
          if (r.pnl > 0) wins++; else if (r.pnl < 0) losses++;
          dd.closed++; dd.gross += r.pnl;
        }
        perDay.set(dk, dd);
        const parsed = parseContractSymbol(r.tradingsymbol);
        ws.addRow({
          date: ist(r.entry_time).slice(0, 10),
          sym: contractName(r.tradingsymbol),
          // Parsed first: rows imported before the greedy-regex fix hold the
          // expiry digits glued onto the strike (2692223300 for a 23300 strike).
          strike: parsed?.strike ?? r.strike ?? null,
          otype: r.option_type || parsed?.optionType || null,
          expiry: parsed?.expiryLabel || null,
          raw: r.tradingsymbol,
          side: r.side, qty: r.qty,
          product: r.product,
          entry: r.entry_price, etime: ist(r.entry_time),
          exit: r.exit_price, xtime: ist(r.exit_time),
          held, points: points == null ? null : Math.round(points * 100) / 100,
          pnl: r.pnl, status: r.status, reason: r.exit_reason,
          charges: cost?.charges ?? null, net: cost?.net ?? null, capital: cost?.capitalAfter ?? null,
          csrc: cost?.chargesSrc === 'note' ? 'Zerodha (settled)' : cost?.chargesSrc === 'zerodha' ? 'Zerodha' : cost?.chargesSrc ? 'Estimate' : '',
          // entry_spot is the column; ctx.spot is where the app's own capture
          // landed on older rows. Either is the same observation.
          espot: r.entry_spot ?? (typeof ctx?.spot === 'number' ? ctx.spot : null),
          source: r.simulated ? 'SIMULATED' : r.test_mode ? 'TEST' : (ctx?.source || 'APP'),
          acct: r.kite_user_id || '',
        });
      }

      for (const key of ['entry', 'exit', 'points', 'espot']) ws.getColumn(key).numFmt = '0.00';
      for (const key of ['pnl', 'net']) ws.getColumn(key).numFmt = '#,##0.00;[Red]-#,##0.00';
      for (const key of ['charges', 'capital']) ws.getColumn(key).numFmt = '#,##0.00';

      // A summary sheet, so the totals do not have to be re-derived by hand.
      const sum = wb.addWorksheet('Summary');
      sum.columns = [{ header: 'Metric', key: 'k', width: 24 }, { header: 'Value', key: 'v', width: 22 }];
      sum.getRow(1).font = { bold: true };
      const closed = rows.filter((r) => r.status === 'CLOSED').length;
      sum.addRows([
        { k: 'Account', v: uid },
        { k: 'From (IST)', v: ist(from).slice(0, 10) },
        { k: 'To (IST)', v: ist(to).slice(0, 10) },
        { k: 'Trades', v: rows.length },
        { k: 'Closed', v: closed },
        { k: 'Open', v: rows.length - closed },
        { k: 'Wins', v: wins },
        { k: 'Losses', v: losses },
        { k: 'Win rate', v: closed ? `${Math.round((wins / closed) * 100)}%` : '—' },
        { k: 'Realised P&L', v: Math.round(realised * 100) / 100 },
        { k: 'Charges', v: Math.round(chargesTotal * 100) / 100 },
        { k: 'Net P&L after charges', v: Math.round((realised - chargesTotal) * 100) / 100 },
        { k: 'Note', v: 'Charges are brokerage, STT, exchange and SEBI fees, stamp duty and GST. Where the Trades sheet says Zerodha they are Zerodha\'s own calculation for each order; otherwise an estimate at the rates in force that day.' },
      ]);
      // Formatted by NAME. This used to be sum.getCell('B10'), which is the Win
      // rate row — Realised P&L sits on row 11 — so the money format had been
      // landing on a percentage and the P&L had none.
      sum.eachRow((row) => {
        const k = String(row.getCell(1).value || '');
        if (k === 'Realised P&L' || k === 'Net P&L after charges') row.getCell(2).numFmt = '#,##0.00;[Red]-#,##0.00';
        if (k === 'Charges') row.getCell(2).numFmt = '#,##0.00';
      });

      // One line per trading day: what the day made after charges, and — for days
      // Zerodha's opening balance was recorded — what the account opened with and
      // what was left.
      const dayWs = wb.addWorksheet('Days', { views: [{ state: 'frozen', ySplit: 1 }] });
      dayWs.columns = [
        { header: 'Date (IST)',     key: 'date',    width: 12 },
        { header: 'Closed trades',  key: 'closed',  width: 13 },
        { header: 'P&L',            key: 'gross',   width: 12 },
        { header: 'Charges',        key: 'charges', width: 10 },
        { header: 'Net P&L',        key: 'net',     width: 12 },
        { header: 'Opened with',    key: 'opening', width: 14 },
        { header: 'Funds added',    key: 'added',   width: 12 },
        { header: 'Withdrawn',      key: 'out',     width: 11 },
        { header: 'Left',           key: 'left',    width: 14 },
        { header: 'In open trades', key: 'inopen',  width: 14 },
        { header: 'Back from carried positions', key: 'carried', width: 26 },
      ];
      dayWs.getRow(1).font = { bold: true };
      const dayKeys = Array.from(new Set([...perDay.keys(), ...Object.keys(acct?.days || {})])).sort();
      for (const dk of dayKeys) {
        const dd = perDay.get(dk); const cap = acct?.days?.[dk];
        dayWs.addRow({
          date: dk, closed: dd?.closed ?? 0,
          gross: dd ? Math.round(dd.gross * 100) / 100 : null, charges: dd ? Math.round(dd.charges * 100) / 100 : null,
          net: dd ? Math.round((dd.gross - dd.charges) * 100) / 100 : null,
          opening: cap?.opening ?? null, added: cap?.added || null, out: cap?.withdrawn || null, left: cap?.left ?? null, inopen: cap?.inOpen || null,
          carried: cap?.carriedIn || null,
        });
      }
      for (const key of ['gross', 'net']) dayWs.getColumn(key).numFmt = '#,##0.00;[Red]-#,##0.00';
      for (const key of ['charges', 'opening', 'added', 'out', 'left', 'inopen', 'carried']) dayWs.getColumn(key).numFmt = '#,##0.00';

      const fname = `trades_${uid}_${ist(from).slice(0, 10)}_to_${ist(to).slice(0, 10)}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      const buf = await wb.xlsx.writeBuffer();
      return res.end(Buffer.from(buf as any));
    } catch (e: any) {
      console.error('[journal export]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Who is logged in. The app holds one Kite session at a time, so this is the
  // account every order, rule and journal row currently belongs to.
  app.get('/api/kite-user', (_req, res) => {
    res.json({ success: true, userId: getKiteUserId() });
  });

  app.get('/api/journal', async (req, res) => {
    try {
      // Correct the book before reading it, so opening the screen is what fixes a
      // stale OPEN row rather than the user having to notice and act.
      try { await reconcileJournalWithBroker(String(req.query.reconcile || '') === '1'); } catch (e) {}
      adoptLegacyJournalRows();
      const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : null;
      const limit = Math.min(parseInt(String(req.query.limit || '2000'), 10) || 2000, 20000);
      const uid = journalOwner();
      // No session means no way to know whose book to show. Showing the last
      // account's trades to whoever opens the page is exactly the mix-up being
      // fixed here, so it returns nothing and says why.
      if (!uid) return res.json({ success: true, trades: [], note: 'Log in to Zerodha to see your journal.' });
      const { from, to } = journalRange(req.query.from, req.query.to);
      const where: string[] = ['kite_user_id = ?', 'entry_time >= ?', 'entry_time <= ?'];
      const args: any[] = [uid, from, to];
      if (status === 'OPEN' || status === 'CLOSED') { where.push('status = ?'); args.push(status); }
      const rows = db.prepare(
        `SELECT * FROM trade_journal WHERE ${where.join(' AND ')} ORDER BY entry_time DESC LIMIT ?`
      ).all(...args, limit);
      // Charges, net P&L and the balance after each trade (server/trade_charges.ts).
      // Worked out over every row entered OR closed in the range, not only the
      // rows being returned, so a status filter cannot drop a trade from the
      // running balance. If it fails the journal still loads, without them.
      let acct: ReturnType<typeof journalAccounts> | null = null;
      try { acct = journalAccounts(uid, from, to); } catch (e) { console.error('[journal GET] charges/capital unavailable', e); }
      const trades = (rows as any[]).map((r) => {
        const { charges_detail, ...rest } = r;
        const a = acct?.byId.get(r.id);
        return { ...rest, context: r.context ? JSON.parse(r.context) : null,
                 charges: a?.charges ?? null, charges_src: a?.chargesSrc ?? null, charges_breakdown: a?.breakdown ?? null,
                 charges_orders: a?.orders ?? null, net_pnl: a?.net ?? null, capital_after: a?.capitalAfter ?? null };
      });
      let rates: any = null; try { rates = ratesInfo(); } catch { }
      return res.json({ success: true, trades, accountId: uid, from, to, days: acct?.days || {}, rates });
    } catch (e: any) {
      console.error('[journal GET]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Client-driven close (e.g. "Exit All", which closes via opposite orders rather than the
  // server-side close path). Safe to call repeatedly — only the latest OPEN row is updated.
  app.post('/api/journal/close', express.json(), (req, res) => {
    try {
      const { tradingsymbol, exitPrice, pnl, reason } = req.body || {};
      if (!tradingsymbol) return res.status(400).json({ success: false, error: 'Missing tradingsymbol' });
      journalCloseTrade(tradingsymbol, { exitPrice, pnl, reason: reason || 'MANUAL' });
      return res.json({ success: true });
    } catch (e: any) {
      console.error('[journal close]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // See NO CORRECTING BY HAND, NO DELETING above.
  app.delete('/api/journal/:id', (_req, res) => res.status(403).json({ success: false, error: 'The journal keeps every trade: rows are not deleted.' }));

  app.get('/api/exit-rules', (_req, res) => {
    try {
      const rows = db.prepare("SELECT * FROM exit_rules WHERE status IN ('ACTIVE','TRIGGERING','TRIGGERED','ERROR') ORDER BY id DESC LIMIT 50").all();
      const kc = getKiteClient();
      // @ts-ignore
      const armed = !!(kc && kc.access_token);
      return res.json({ success: true, rules: rows, armed });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.delete('/api/exit-rules/:id', (req, res) => {
    try {
      db.prepare("UPDATE exit_rules SET status='CANCELLED' WHERE id=? AND status='ACTIVE'").run(req.params.id);
      return res.json({ success: true });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Keep the chart combinations a user actually switches between WARM. Cold, a
  // single switch costs three sequential Kite fetches (candles + two futures
  // pulls for volume) over the slow link to Bangalore — that is the 5-6 second
  // wait. Warm, the same request is served from the 60s cache in milliseconds.
  // Runs only during market hours; failures are silent because this is a comfort
  // feature and must never disturb anything that matters.
  let sensexPrewarmToken: string | null = null;
  setInterval(async () => {
    try {
      const x = new Date(Date.now() + 5.5 * 3600 * 1000);
      const day = x.getUTCDay(), min = x.getUTCHours() * 60 + x.getUTCMinutes();
      if (day === 0 || day === 6) return;
      if (min < 550 || min > 935) return;           // ~09:10 to ~15:35 IST
      const kc: any = getKiteClient();
      if (!kc || !kc.access_token) return;

      const combos: Array<{ tf: number; token: string; symbol: string }> = [
        { tf: 1, token: '256265', symbol: 'NIFTY 50' },
        { tf: 3, token: '256265', symbol: 'NIFTY 50' },
        { tf: 5, token: '256265', symbol: 'NIFTY 50' },
        { tf: 15, token: '256265', symbol: 'NIFTY 50' },
        { tf: 5, token: '260105', symbol: 'NIFTY BANK' },
        { tf: 15, token: '260105', symbol: 'NIFTY BANK' },
      ];
      if (!sensexPrewarmToken) {
        try { const t = await getBseIndexToken('SENSEX'); if (t) sensexPrewarmToken = String(t); } catch (e) {}
      }
      if (sensexPrewarmToken) {
        combos.push({ tf: 5, token: sensexPrewarmToken, symbol: 'BSE:SENSEX' });
        combos.push({ tf: 15, token: sensexPrewarmToken, symbol: 'BSE:SENSEX' });
      }
      // Sequential on purpose: firing six Kite calls at once through one proxy is
      // exactly the traffic spike that made the outages worse.
      for (const c of combos) {
        try { await getTechnicalAnalysis(latestSpot, c.tf, c.token, c.symbol, { pri: 2 }); } catch (e) {}   // background: never ahead of a chart on screen
        await new Promise(r => setTimeout(r, 300));
      }
    } catch (e) { /* comfort feature — never let it surface */ }
  }, 45000);

  // A chart declares the contract it is showing; we stream it for the next 2
  // minutes and it re-declares while it stays open. Read-only with respect to
  // trading — it only widens the tick subscription.
  // Contract details for a symbol the user is looking at. Read-only; it places
  // nothing. Exists so an order can be built with the REAL lot size and exchange
  // rather than values inferred from the symbol.
  // Margin for an order the user is CONSIDERING. Read-only; places nothing.
  app.post('/api/order-margin', express.json(), async (req, res) => {
    try {
      const b = req.body || {};
      // BOTH SIDES IN ONE ASK (19 Nov 2026). ScalperX shows what a buy and a
      // sell of the option on its chart each need, and asked twice for it —
      // so three options looked at within fifteen seconds (a tap on each of
      // three of its new pills) was six requests and the app's own
      // high-frequency warning. `both` answers the two together.
      if (b.both) {
        const one = (side: 'BUY' | 'SELL') => getOrderMargin({
          tradingsymbol: String(b.tradingsymbol || '').toUpperCase(), exchange: String(b.exchange || 'NFO'), transaction_type: side,
          quantity: parseInt(String(b.quantity), 10) || 0, product: String(b.product || 'NRML').toUpperCase(), price: parseFloat(String(b.price)) || 0,
        }).then((x: any) => (x && Number.isFinite(Number(x.total)) ? Number(x.total) : null)).catch(() => null);
        const [buy, sell] = await Promise.all([one('BUY'), one('SELL')]);
        return res.json({ both: true, buy, sell });
      }
      const m = await getOrderMargin({
        tradingsymbol: String(b.tradingsymbol || '').toUpperCase(),
        exchange: String(b.exchange || 'NFO'),
        transaction_type: String(b.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
        quantity: parseInt(String(b.quantity), 10) || 0,
        product: String(b.product || 'NRML').toUpperCase(),
        price: parseFloat(String(b.price)) || 0,
      });
      if (!m) return res.status(503).json({ error: 'margin unavailable from Kite right now' });
      res.json(m);
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });

  // One contract, resolved from the cached instrument file — no chain, no quotes.
  app.get('/api/resolve-option', async (req, res) => {
    try {
      const underlying = String(req.query.underlying || '').toUpperCase();
      const expiry = String(req.query.expiry || '');
      const strike = parseFloat(String(req.query.strike || ''));
      const type = String(req.query.type || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE';
      if (!underlying || !expiry || !(strike > 0)) {
        return res.status(400).json({ error: 'underlying, expiry and strike required' });
      }
      const c = await resolveOptionContract(underlying, expiry, strike, type as 'CE' | 'PE');
      if (!c) return res.status(404).json({ error: 'no listed contract for that expiry and strike' });
      res.json(c);
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });

  // PREMIUM <-> SPOT MAP. The exit rule is, and stays, a PREMIUM rule. This is a
  // read-only translator so the same rule can be SHOWN and DRAGGED on the spot
  // chart: it answers "what index level makes this option worth X right now?"
  // and the reverse.
  //
  // Method: back the option's implied vol out of its OWN live premium at the
  // live spot, then hold that vol and the time-to-expiry fixed and solve
  // bsPrice(spot) = target by bisection. Calibrating on the live premium is
  // what makes the map exact AT THIS MOMENT — feed it the current premium and
  // it returns the current spot, by construction.
  //
  // It is NOT a fixed relationship. Volatility moves and theta bleeds, so the
  // spot level that corresponds to a given premium DRIFTS during the day; the
  // client re-asks continuously rather than caching an answer. Monotonicity
  // makes bisection safe: a call is strictly increasing in spot, a put strictly
  // decreasing, so a bracket that straddles the target contains exactly one root.
  app.get('/api/premium-spot-map', async (req, res) => {
    try {
      const ts = String(req.query.tradingsymbol || '').trim().toUpperCase();
      if (!ts) return res.status(400).json({ error: 'tradingsymbol required' });
      const c = await getContractInfo(ts);
      if (!c || !c.strike || !c.expiry) return res.status(404).json({ error: 'contract not found' });

      const under = ts.replace(/\d.*$/, '');
      const spotToken = under === 'BANKNIFTY' ? 260105
        : under === 'NIFTY' ? 256265
        : (under === 'SENSEX' && sensexIndexToken) ? sensexIndexToken : null;
      const spotTick = spotToken ? getLatestTick(spotToken) : null;
      const spot = spotTick?.ltp || (under === 'NIFTY' ? latestSpot : 0);
      const optTick = getLatestTick(Number(c.instrument_token));
      const premium = optTick?.ltp || 0;
      // No live prices means no honest map. Say so rather than inventing one —
      // the client draws nothing when this fails.
      if (!(spot > 0) || !(premium > 0)) {
        return res.status(503).json({ error: 'no live prices for this contract yet' });
      }

      const type: 'CE' | 'PE' = c.instrument_type === 'PE' ? 'PE' : 'CE';
      const strike = Number(c.strike);
      const expMs = new Date(c.expiry + 'T15:40:00+05:30').getTime();
      const daysLeft = Math.max(0.15, (expMs - Date.now()) / 86400000);
      const T = daysLeft / 365;
      const r = 0.065;   // same rate the analytics endpoint uses

      const iv = impliedVol(type, spot, strike, T, r, premium);
      if (!iv) return res.status(503).json({ error: 'implied vol not solvable for this contract right now' });

      // spot -> premium is a direct evaluation.
      const priceAt = (S: number) => bsPrice(type, S, strike, T, r, iv);

      // premium -> spot by bisection on a bracket grown outward from live spot.
      // Returns null when the target is unreachable at ANY spot (a premium below
      // a deep-ITM option's intrinsic floor, say) rather than clamping to an
      // edge, because a line at a fabricated level is the failure mode this
      // whole endpoint exists to avoid.
      const spotFor = (target: number): number | null => {
        if (!(target > 0)) return null;
        const up = type === 'CE';                       // premium rises with spot for a call
        let lo = spot, hi = spot;
        for (let i = 0; i < 60; i++) {
          const span = spot * 0.004 * (i + 1);          // widen ~0.4% at a time, to ~24%
          lo = Math.max(1, spot - span); hi = spot + span;
          const pLo = priceAt(lo), pHi = priceAt(hi);
          const bracketed = up ? (pLo <= target && pHi >= target) : (pHi <= target && pLo >= target);
          if (bracketed) {
            for (let k = 0; k < 80; k++) {
              const mid = (lo + hi) / 2;
              const pm = priceAt(mid);
              const tooLow = up ? pm < target : pm > target;
              if (tooLow) lo = mid; else hi = mid;
            }
            return +(((lo + hi) / 2).toFixed(2));
          }
        }
        return null;
      };

      const nums = (v: any) => String(v || '').split(',').map(x => parseFloat(x)).filter(n => Number.isFinite(n));
      const premiums = nums(req.query.premium);
      const spots = nums(req.query.spot);

      res.json({
        tradingsymbol: c.tradingsymbol, type, strike, expiry: c.expiry,
        spot: +spot.toFixed(2), premium: +premium.toFixed(2),
        iv: +(iv * 100).toFixed(1),
        delta: +bsDelta(type, spot, strike, T, r, iv).toFixed(3),
        daysLeft: +daysLeft.toFixed(2),
        // premium[i] -> the spot that produces it; null where unreachable
        spotFor: premiums.map(p => spotFor(p)),
        // spot[i] -> the premium it produces
        premiumFor: spots.map(S => +priceAt(S).toFixed(2)),
      });
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });

  // WHY IS MY CALL FALLING ON AN UP DAY? This answers it with numbers rather than
  // sympathy: how far the index still has to travel, what the position loses per
  // day purely to time, and where it actually breaks even. Read-only.
  app.get('/api/option-analytics', async (req, res) => {
    try {
      const ts = String(req.query.tradingsymbol || '').trim().toUpperCase();
      if (!ts) return res.status(400).json({ error: 'tradingsymbol required' });
      const c = await getContractInfo(ts);
      if (!c || !c.strike || !c.expiry) return res.status(404).json({ error: 'contract not found' });

      // Underlying spot: taken from the live feed we already carry.
      const under = ts.replace(/\d.*$/, '');
      const spotToken = under === 'BANKNIFTY' ? 260105
        : under === 'NIFTY' ? 256265
        : (under === 'SENSEX' && sensexIndexToken) ? sensexIndexToken : null;
      const spotTick = spotToken ? getLatestTick(spotToken) : null;
      const spot = spotTick?.ltp || (under === 'NIFTY' ? latestSpot : 0);
      const optTick = getLatestTick(Number(c.instrument_token));
      const premium = optTick?.ltp || 0;
      if (!(spot > 0) || !(premium > 0)) {
        return res.status(503).json({ error: 'no live prices for this contract yet' });
      }

      const type = c.instrument_type === 'PE' ? 'PE' : 'CE';
      const strike = Number(c.strike);
      // Days to expiry, counted to the close of the expiry day, floored at a few
      // hours so an expiry-day option does not divide by zero.
      const expMs = new Date(c.expiry + 'T15:40:00+05:30').getTime(); // CAS-era F&O close
      const daysLeft = Math.max(0.15, (expMs - Date.now()) / 86400000);
      const T = daysLeft / 365;
      const r = 0.065;

      const { iv, delta } = ivAndDelta(type as 'CE' | 'PE', spot, strike, T, r, premium);
      const theta = iv ? bsThetaPerDay(type as 'CE' | 'PE', spot, strike, T, r, iv) : null;

      const intrinsic = type === 'CE' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
      const timeValue = Math.max(0, premium - intrinsic);
      const breakeven = type === 'CE' ? strike + premium : strike - premium;
      const moveNeeded = type === 'CE' ? breakeven - spot : spot - breakeven;
      const lot = Number(c.lot_size) || 0;

      res.json({
        tradingsymbol: c.tradingsymbol, type, strike, expiry: c.expiry, lotSize: lot,
        spot: +spot.toFixed(2), premium: +premium.toFixed(2),
        daysLeft: +daysLeft.toFixed(2),
        inTheMoney: intrinsic > 0,
        intrinsic: +intrinsic.toFixed(2),
        // The part of the price that is pure hope — it goes to ZERO at expiry.
        timeValue: +timeValue.toFixed(2),
        timeValuePct: premium > 0 ? +(100 * timeValue / premium).toFixed(1) : null,
        breakeven: +breakeven.toFixed(2),
        moveNeeded: +moveNeeded.toFixed(2),
        iv: iv ? +(iv * 100).toFixed(1) : null,
        delta: delta ? +delta.toFixed(3) : null,
        thetaPerDay: theta ? +theta.toFixed(2) : null,
        thetaPerDayRupees: theta && lot ? Math.round(theta * lot) : null,
        thetaPctPerDay: theta && premium > 0 ? +(100 * Math.abs(theta) / premium).toFixed(1) : null,
      });
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });

  app.get('/api/contract-info', async (req, res) => {
    try {
      const ts = String(req.query.tradingsymbol || '').trim().toUpperCase();
      if (!ts) return res.status(400).json({ error: 'tradingsymbol required' });
      const info = await getContractInfo(ts);
      if (!info) return res.status(404).json({ error: `contract ${ts} not found in the instrument master` });
      res.json(info);
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });

  app.get('/api/ticker/watch', (req, res) => {
    try {
      const tok = parseInt(String(req.query.token || ''), 10);
      if (!tok || !isFinite(tok)) return res.status(400).json({ ok: false, error: 'token required' });
      const wasNew = !watchedTokens.has(tok);
      watchedTokens.set(tok, Date.now() + 2 * 60 * 1000);
      if (wasNew) pushTickerSubscriptions();
      res.json({ ok: true, token: tok, watching: activeWatchedTokens().length });
    } catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
  });

  // Is a given contract actually on the live feed? Answers the question directly
  // instead of leaving "it feels slow" to guesswork.
  app.get('/api/ticker/status', (req, res) => {
    try {
      const tok = req.query.token ? parseInt(String(req.query.token), 10) : null;
      const all = new Set<number>(lastNiftyChainTokens);
      if (sensexIndexToken) all.add(sensexIndexToken);
      all.add(BANKNIFTY_TOKEN);
      for (const t of lastSensexChainTokens) all.add(t);
      for (const t of lastBankChainTokens) all.add(t);
      for (const t of activeWatchedTokens()) all.add(t);
      res.json({
        tickerConnected: isTickerConnected(),
        subscribedCount: all.size,
        niftyChain: lastNiftyChainTokens.length,
        sensexChain: lastSensexChainTokens.length,
        bankChain: lastBankChainTokens.length,
        watchedOnDemand: activeWatchedTokens().length,
        // The whole point: for each contract a chart asked for, is it on the feed
        // and WHEN did a tick last arrive? A fresh age means the server has the
        // data and any lag is on the client; a null or stale age means the
        // contract simply is not trading. No token hunting required.
        watched: activeWatchedTokens().map((t) => {
          const lt = getLatestTick(t);
          return {
            token: t,
            isSubscribed: all.has(t),
            ltp: lt?.ltp ?? null,
            lastTickAgoSec: lt?.ts ? +((Date.now() - lt.ts) / 1000).toFixed(1) : null,
          };
        }),
        ...(tok ? { token: tok, isSubscribed: all.has(tok), lastTick: getLatestTick(tok) || null } : {}),
      });
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });

  // THE CANDLES FOR A CHART. Three things a caller may add (4 Dec 2026; the why is
  // in src/lib/taDelta.ts and server/kite_queue.ts):
  //   since=<unix s>  it already holds every candle before that moment: send
  //                   only the ones from then on, with the count of the whole
  //                   list and a fingerprint of the part it is expected to hold
  //   bars=<n>        a first picture: the newest n only (and, for a chart never
  //                   asked for today, a quick first copy — see QUICK FIRST COPY)
  //   pri=main|bg     the chart on screen (first in line to Zerodha, waits for
  //                   fresh candles) or background work (last in line, takes the
  //                   copy in memory while a fresh one is fetched)
  // With none of them it answers exactly as it always has. TA_DELTA=0 in the
  // environment switches the first two off: every answer is then the whole list,
  // and the app carries on as before this change, only slower.
  const taDeltaOn = process.env.TA_DELTA !== '0';
  const taSlow: any[] = [];
  app.get('/api/ta', async (req, res) => {
    const t0 = Date.now();
    const timeframe = req.query.timeframe ? parseInt(req.query.timeframe as string) : 5;
    const token = req.query.token as string || "256265";
    const symbol = req.query.symbol as string || "NIFTY 50";
    const pri = req.query.pri === 'main' ? 0 : req.query.pri === 'bg' ? 2 : 1;
    const bars = taDeltaOn ? Math.max(0, Math.min(20000, parseInt(String(req.query.bars || '0'), 10) || 0)) : 0;
    const since = taDeltaOn ? Math.max(0, parseInt(String(req.query.since || '0'), 10) || 0) : 0;
    try {
      const data = await getTechnicalAnalysis(latestSpot, timeframe, token, symbol, { pri, quick: bars > 0 });
      res.json(taDeltaOn ? sliceTa(data, { since, bars }) : data);
      // A slow answer is written down, with what it was: the next time "the chart
      // took long to load" the log says which chart, how long, and for whom.
      const ms = Date.now() - t0;
      if (ms >= 1200) {
        const row = { at: t0, ms, symbol, tf: timeframe, pri, bars, since: since ? 1 : 0, candles: Array.isArray((data as any)?.candles) ? (data as any).candles.length : 0, partial: !!(data as any)?.partial };
        taSlow.push(row); if (taSlow.length > 200) taSlow.shift();
        console.log(`[ta-slow] ${ms} ms ${symbol} ${timeframe}m pri=${pri}${bars ? ` bars=${bars}` : ''}${since ? ' since' : ''} candles=${row.candles}${row.partial ? ' (quick first copy)' : ''}`);
      }
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed to fetch TA" });
    }
  });

  // Example API routes
  // Why are the newest candles missing? One tap, small answer — see taFreshness.
  // Where the US30 chart's candles came from last (Zerodha or the Yahoo fallback).
  app.get('/api/us30/source', (_req, res) => { res.json(lastUs30Source); });

  app.get('/api/ta/freshness', async (req, res) => {
    try {
      const tf = parseInt(String(req.query.timeframe || '5'), 10) || 5;
      const token = String(req.query.token || '256265');
      res.json(await taFreshness(tf, token));
    } catch (e: any) {
      res.status(500).json({ error: e?.message || String(e) });
    }
  });

  app.get('/api/healthz', (req, res) => {
    res.json({ status: "ok" });
  });

  app.get('/api/server-ip', async (req, res) => {
    try {
      const ipRes = await fetch("https://api.ipify.org?format=json");
      const ipObj = await ipRes.json() as any;
      res.json({ ip: ipObj?.ip || "unknown" });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to fetch server IP", details: err.message });
    }
  });

  app.get('/api/diagnostics', (req, res) => {
    res.json({
      requestCountPerMinute: kiteDiagnostics.requestCountPerMinute,
      lastRequestTime: kiteDiagnostics.lastRequestTime,
      cacheHits: kiteDiagnostics.cacheHits,
      cacheMisses: kiteDiagnostics.cacheMisses,
      error429Count: kiteDiagnostics.error429Count,
      endpoints: Object.fromEntries(kiteDiagnostics.endpoints),
      // How often a failed fetch was covered by holding real data (since restart)
      dataFallbacks: {
        chainHeld: chainFallbacks, chainLastHeldAt: chainLastFallbackAt || null,
        chainRealAgeSec: latestRealChainAt ? Math.round((Date.now() - latestRealChainAt) / 1000) : null,
        taHeld: kiteDiagnostics.taFallbacks, taLastHeldAt: kiteDiagnostics.taLastFallbackAt || null,
        taPlaceholderServed: kiteDiagnostics.taMockServed,
      },
      // Chart history: how many fetches brought the whole window back (once a
      // day per chart and interval) and how many only today's candles, with the
      // candles each kind carried — see server/history_tail.ts.
      historyTail: historyTailStats(),
      // The line to Zerodha (server/kite_queue.ts): how many calls of each class
      // went, and how long they waited for their turn. And the slow answers.
      kiteQueue: kiteQueueStats(),
      taSlow: taSlow.slice(-40),
    });
  });

  // ---- Proxy health: hardened check + 24/7 monitor with an outage log ----
  // Orders (incl. the auto SL/TP engine) MUST egress via the whitelisted
  // Bangalore proxy, so its health is trading-critical. The old check asked ONE
  // IP-echo service once with a 4s timeout — a hiccup at that service faked a
  // red light. Now: two independent services, tried in turn, and a server-side
  // monitor every 60s that records every RED<->GREEN transition with IST
  // timestamps, so an outage report is data instead of a mystery.
  const proxyBootAt = Date.now();
  const proxyHealth: {
    alive: boolean | null; lastCheck: number; egressIp: string | null; detail: string;
    transitions: Array<{ ts: number; alive: boolean; detail: string }>;
  } = { alive: null, lastCheck: 0, egressIp: null, detail: '', transitions: [] };

  async function checkProxyOnce(): Promise<{ alive: boolean; egressIp: string | null; expectedIp: string | null; detail: string }> {
    const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
    let expectedIp: string | null = null;
    try { expectedIp = new URL(proxyUrl).hostname; } catch (e) {}
    const services = ['https://api.ipify.org', 'https://checkip.amazonaws.com'];
    let lastErr = '';
    for (const url of services) {
      try {
        // 12s, not 5s: the Railway(US) -> Bangalore round trip is ~250ms and
        // congests in bursts. A 5s ceiling reported a merely SLOW proxy as DEAD
        // (the logged ECONNABORTED was our own client aborting, and the proxy's
        // own log showed zero errors during those windows).
        const r = await axios.get(url, { timeout: 12000 });
        const egressIp = String(r.data || '').trim();
        if (egressIp) {
          const alive = !!expectedIp && egressIp === expectedIp;
          return { alive, egressIp, expectedIp, detail: alive ? 'ok' : `egress ${egressIp} ≠ expected ${expectedIp} — traffic is BYPASSING the proxy` };
        }
      } catch (e: any) {
        lastErr = `${url.replace('https://', '')}: ${String((e && (e.code || e.message)) || e)}`;
      }
    }
    return { alive: false, egressIp: null, expectedIp, detail: `proxy unreachable — both IP checks failed (${lastErr})` };
  }

  setInterval(async () => {
    try {
      const r = await checkProxyOnce();
      const prev = proxyHealth.alive;
      proxyHealth.alive = r.alive; proxyHealth.lastCheck = Date.now();
      proxyHealth.egressIp = r.egressIp; proxyHealth.detail = r.detail;
      if (prev === null || prev !== r.alive) {
        proxyHealth.transitions.push({ ts: Date.now(), alive: r.alive, detail: r.detail });
        if (proxyHealth.transitions.length > 100) proxyHealth.transitions.splice(0, proxyHealth.transitions.length - 100);
        console.log(`[proxy-monitor] ${r.alive ? 'GREEN' : 'RED'} — ${r.detail}`);
      }
    } catch (e) { /* the monitor must never crash the server */ }
  }, 60000);

  app.get('/api/diagnostics/proxy', async (_req, res) => {
    const r = await checkProxyOnce();
    res.json({
      ...r,
      monitor: {
        watchingSince: toISTString(proxyBootAt) + ' IST (server start — log resets on restart)',
        lastBackgroundCheck: proxyHealth.lastCheck ? toISTString(proxyHealth.lastCheck) + ' IST' : 'not yet',
        transitions: proxyHealth.transitions.slice(-20).map(t => ({
          at: toISTString(t.ts) + ' IST', became: t.alive ? 'GREEN' : 'RED', detail: t.detail,
        })),
      },
    });
  });

  app.get('/api/instruments/search', async (req, res) => {
    const query = req.query.q as string || '';
    if (query.length < 2) {
      return res.json([]);
    }
    // Each index's last tick, so a typed strike is given to the index it is a
    // strike of (see server/instrument_search.ts). No tick, no price: the
    // search then goes by the strikes each index lists.
    const last = (token: number | null | undefined) => { const p = token ? Number(getLatestTick(Number(token))?.ltp) : 0; return p > 0 ? p : undefined; };
    const results = await searchInstruments(query, { NIFTY: last(256265), BANKNIFTY: last(BANKNIFTY_TOKEN), SENSEX: last(sensexIndexToken) });
    res.json(results);
  });

  // THE PRICE BESIDE EACH SEARCH RESULT (11 Dec 2026). Martin: "can you show the
  // price of the stock and option in the search list as well". The search page
  // asks for the rows it shows, at most 20, as "EXCHANGE|TRADINGSYMBOL|token"
  // joined by commas (a pipe, because a symbol can hold "&" or "-" but never a
  // pipe). Each is answered from the live tick if the ticker carries that token,
  // then from a 5-second cache, and whatever is left in ONE batched getLTP call:
  // the broker's quote endpoint is rate-limited, and the page asks again every
  // few seconds while the search is open. Rows the broker does not know are left
  // out, and the page shows no price for them. A missing broker session answers
  // with what the ticks and the cache have, never an error.
  const searchLtpCache = new Map<string, { p: number; at: number }>();
  app.get('/api/instruments/ltp', async (req, res) => {
    const items = String(req.query.k || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
    const out: Record<string, number> = {};
    const need: string[] = [];
    const now = Date.now();
    for (const it of items) {
      const [ex, sym, tok] = it.split('|');
      if (!ex || !sym) continue;
      const key = `${ex}:${sym}`;
      const tick = tok ? Number(getLatestTick(Number(tok))?.ltp) : 0;
      if (tick > 0) { out[key] = tick; continue; }
      const c = searchLtpCache.get(key);
      if (c && now - c.at < 5000) { out[key] = c.p; continue; }
      need.push(key);
    }
    if (need.length) {
      const kc: any = getKiteClient();
      if (kc && kc.access_token) {
        try {
          const m: any = await kc.getLTP(need);
          for (const k of need) {
            const p = Number(m?.[k]?.last_price);
            if (p > 0) { out[k] = p; searchLtpCache.set(k, { p, at: now }); }
          }
        } catch (e) { /* no prices this time; the page asks again */ }
      }
    }
    if (searchLtpCache.size > 500) searchLtpCache.clear();
    res.json(out);
  });

  app.get('/api/news/live', rateLimitMiddleware, async (req, res) => {
    try {
      const news = await getLiveNews();
      return res.json({ news, aiStatus: currentAIStatus });
    } catch (err: any) {
      console.error("Endpoint error in /api/news/live:", err);
      return res.status(500).json({ error: "Failed to fetch live NIFTY-relevant high-impact news." });
    }
  });

  app.get('/api/analytics', (req, res) => {
    res.json(latestAnalytics);
  });

  app.get('/api/delta', (req, res) => {
    try { res.json({ success: true, ...getDeltaSnapshot() }); }
    catch (e: any) { res.json({ success: false, error: e?.message || String(e) }); }
  });

  // Market-context sidebar: Indian indices (live from Kite) + US index futures
  // (near-real-time from Yahoo's free endpoint, with a graceful "unavailable"
  // fallback if the server can't reach it). Cached ~5s to stay light.
  // Approximate market open/closed check: minutes-of-day windows per weekday
  // (0=Sun..6=Sat) evaluated in the exchange's own timezone. Regular sessions
  // only — exchange holidays are not tracked.
  function marketOpenNow(tz: string, schedule: Record<number, Array<[number, number]>>): boolean {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
      }).formatToParts(new Date());
      const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
      const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      const dow = dayMap[get('weekday')] ?? -1;
      const mins = (parseInt(get('hour'), 10) % 24) * 60 + parseInt(get('minute'), 10);
      return (schedule[dow] || []).some(([a, b]) => mins >= a && mins < b);
    } catch { return false; }
  }

  let marketContextCache: { at: number; data: any } | null = null;

  // Yahoo's chart meta carries chartPreviousClose for CASH indices but not for
  // continuous futures (ES=F, NQ=F, YM=F). The old fallback chain ended at
  // regularMarketPrice, so prev === price and every future reported exactly
  // +0.00% — the Dow cash index right beneath them showing a real move is what
  // made it obvious. Daily bars carry the prior session's close; it changes once
  // a day, so it is cached 30 minutes and fetched only for symbols that need it.
  const prevCloseCache = new Map<string, { at: number; value: number }>();
  async function fetchPrevClose(sym: string, currentPx?: number): Promise<number | null> {
    const hit = prevCloseCache.get(sym);
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.value;
    try {
      const r = await axios.get(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`,
        { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } }
      );
      const res0 = r.data?.chart?.result?.[0];
      const closes: any[] = (res0?.indicators?.quote?.[0]?.close || []).filter((x: any) => typeof x === 'number');
      // Three ways out, in order of correctness. The DAILY response often carries
      // chartPreviousClose even when the intraday one does not; failing that the
      // bar before the in-progress one; failing that the oldest bar returned,
      // which is at least a real prior close rather than today's own price.
      const candidates: Array<number | null | undefined> = [
        res0?.meta?.chartPreviousClose,
        closes.length >= 2 ? closes[closes.length - 2] : null,
        closes.length >= 1 ? closes[0] : null,
      ];
      // Same rule as the caller: a "previous close" identical to the current
      // price tells us nothing and must not be accepted as one.
      const prev = candidates.find((v) => typeof v === 'number' && v > 0
        && (typeof currentPx !== 'number' || Math.abs(v - currentPx) > 1e-9)) as number | undefined;
      if (typeof prev === 'number' && prev > 0) {
        prevCloseCache.set(sym, { at: Date.now(), value: prev });
        return prev;
      }
      console.warn('[market-context] no prior close for', sym, '- daily bars returned', closes.length);
    } catch (e) { /* fall through to the caller's own fallback */ }
    return null;
  }
  // Institutional flow — the latest published FII/DII cash-market day, live.
  app.get('/api/institutional-flow', async (req, res) => {
    try {
      if (String(req.query.force || '') === '1') flowLive = null;
      const { day, source, reason } = await getLiveFlow();
      res.json({
        success: true,
        latest: day,
        explanation: day ? explainFlow(day) : null,
        source,
        reason,                      // set only when unavailable
        fetchedAt: flowLive?.at ?? Date.now(),
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e?.message || String(e), latest: null });
    }
  });

  // ==========================================================================
  // CAS PROBE. Discovery, not the feature. During the closing auction (15:15 to
  // 15:36 IST) this samples two candidate sources every 5s and records exactly
  // what each returns, so the indicative-close strip can be built on facts:
  //   (a) Kite Connect getQuote for NIFTY 50 and its five heaviest constituents
  //       — does the API carry the indicative/imbalance fields Kite web shows?
  //   (b) zerodha.com/cas — a public page; does it expose a JSON source?
  // Nothing here is displayed to the user beyond a summary line; the raw
  // samples sit behind /api/cas-probe for one session's inspection.
  // ==========================================================================
  const casProbe: { samples: any[]; summary: any; startedAt: number | null } = { samples: [], summary: null, startedAt: null };

  // Samples are kept in memory and ALSO written to disk. Friday's capture proved
  // the fields exist but every sample returned was from 15:35, after the auction
  // had matched — imbalance 0, indicative equal to last price. The question that
  // matters is whether those fields MOVE during collection, 15:15 to 15:30, and
  // only early samples answer it. A deploy would also have wiped the lot.
  const CAS_DB_PATH = `${process.env.KITE_DATA_DIR || '.'}/cas_probe.db`;
  // THE TEST IS OVER (19 Dec 2026). Martin: "Delete the cas test data". Its
  // samples had grown to 80 MB on a 500 MB volume that had already filled once
  // (18 Dec). The file is deleted on start and the probe no longer samples; the
  // /api/cas-probe route stays and answers that nothing is being collected.
  let casDb: any = null;
  for (const n of ['', '-wal', '-shm']) {
    try { if (fs.existsSync(CAS_DB_PATH + n)) { const sz = fs.statSync(CAS_DB_PATH + n).size; fs.rmSync(CAS_DB_PATH + n, { force: true }); console.log(`[cas] deleted the test data ${CAS_DB_PATH}${n} (${Math.round(sz / 1048576)} MB)`); } } catch (e) { console.error('[cas] could not delete', CAS_DB_PATH + n, (e as any)?.message || e); }
  }

  const istHHMM = (ms: number) => {
    const d = new Date(ms + 5.5 * 3600000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };
  const CAS_PROBE_SYMS = ['NSE:NIFTY 50', 'NSE:RELIANCE', 'NSE:HDFCBANK', 'NSE:ICICIBANK', 'NSE:INFY', 'NSE:TCS'];
  function inCasWindow(): boolean {
    const ist = new Date(Date.now() + 5.5 * 3600000);
    const d = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return d >= 1 && d <= 5 && m >= 15 * 60 + 15 && m < 15 * 60 + 36;
  }
  function summariseCasProbe() {
    const keySet = new Set<string>();
    const interesting = new Set<string>();
    let quoteOk = 0, quoteFail = 0, pageOk = 0, pageJson = 0, pageFail = 0;
    const urls = new Set<string>();
    for (const smp of casProbe.samples) {
      if (smp.quote?.error) quoteFail++; else if (smp.quote) {
        quoteOk++;
        for (const sym of Object.keys(smp.quote)) {
          const walk = (o: any, prefix: string) => {
            if (!o || typeof o !== 'object') return;
            for (const k of Object.keys(o)) {
              const path = prefix ? `${prefix}.${k}` : k;
              keySet.add(path);
              if (/indic|imbal|refer|auction|cas|equilib/i.test(k)) interesting.add(path);
              if (typeof o[k] === 'object' && !Array.isArray(o[k])) walk(o[k], path);
            }
          };
          walk(smp.quote[sym], '');
        }
      }
      if (smp.page) {
        if (smp.page.error) pageFail++; else {
          pageOk++;
          if (smp.page.isJson) pageJson++;
          for (const u of (smp.page.urls || [])) urls.add(u);
        }
      }
    }
    return {
      samples: casProbe.samples.length,
      quote: { ok: quoteOk, fail: quoteFail, keys: [...keySet].sort(), interestingKeys: [...interesting] },
      page: { ok: pageOk, json: pageJson, fail: pageFail, candidateUrls: [...urls].slice(0, 20) },
    };
  }
  async function casProbeTick() {
    if (!inCasWindow()) return;
    if (casProbe.samples.length >= 300) return;
    if (!casProbe.startedAt) casProbe.startedAt = Date.now();
    const smp: any = { at: Date.now() };
    try {
      const kc = getKiteClient();
      // @ts-ignore
      smp.quote = (kc && kc.access_token) ? await kc.getQuote(CAS_PROBE_SYMS) : { error: 'no_kite_session' };
    } catch (e: any) { smp.quote = { error: e?.message || String(e) }; }
    try {
      const r = await axios.get('https://zerodha.com/cas', { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json, text/html' } });
      const ct = String(r.headers?.['content-type'] || '');
      const body = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
      // any API-looking URLs the page references are the leads for the real source
      const urls = Array.from(new Set((body.match(/https?:\/\/[^"'\s<>]+(?:api|cas|json)[^"'\s<>]*/gi) || []))).slice(0, 20);
      smp.page = { status: r.status, contentType: ct, isJson: ct.includes('json'), length: body.length, urls,
                   head: body.slice(0, 400) };
    } catch (e: any) { smp.page = { error: e?.response?.status || e?.code || e?.message }; }
    casProbe.samples.push(smp);
    if (casDb) {
      try { casDb.prepare('INSERT INTO cas_samples (at, ist, payload) VALUES (?, ?, ?)')
              .run(smp.at, istHHMM(smp.at), JSON.stringify(smp.quote || {})); } catch (e) { /* disk trouble must not stop sampling */ }
    }
    casProbe.summary = summariseCasProbe();
  }
  // Not started any more (19 Dec 2026, the test is over — see above).
  void casProbeTick;

  app.get('/api/cas-probe', (req, res) => {
    // Minute-by-minute movement of the three auction fields across the window —
    // the shape of the answer, without dumping 252 full payloads. ?raw=HH:MM
    // returns the full quote for one minute if a shape needs inspecting.
    const want = String(req.query.raw || '');
    let rows: any[] = [];
    try {
      rows = casDb
        ? casDb.prepare('SELECT at, ist, payload FROM cas_samples ORDER BY id ASC').all() as any[]
        : casProbe.samples.map((x: any) => ({ at: x.at, ist: istHHMM(x.at), payload: JSON.stringify(x.quote || {}) }));
    } catch (e) { rows = []; }

    if (want) {
      const hit = rows.find((r) => r.ist === want);
      return res.json({ ist: want, sample: hit ? JSON.parse(hit.payload) : null, available: [...new Set(rows.map(r => r.ist))] });
    }

    // One row per minute (the first sample of each), reduced to the fields in question.
    const byMinute = new Map<string, any>();
    for (const r of rows) {
      if (byMinute.has(r.ist)) continue;
      let q: any = {};
      try { q = JSON.parse(r.payload); } catch (e) { continue; }
      const line: any = { ist: r.ist };
      for (const sym of Object.keys(q)) {
        const d = q[sym] || {};
        const short = sym.replace('NSE:', '');
        line[short] = {
          last: d.last_price ?? null,
          ind: d.indicative_close_price ?? null,
          ref: d.reference_limit_price ?? null,
          imb: d.total_imbalance_qty ?? null,
          // the two facts the Friday capture could not settle
          indMovesVsLast: (d.indicative_close_price != null && d.last_price != null)
            ? +(d.indicative_close_price - d.last_price).toFixed(2) : null,
        };
      }
      byMinute.set(r.ist, line);
    }
    const timeline = [...byMinute.values()];
    const anyImbalance = timeline.some(l => Object.values(l).some((v: any) => v && typeof v === 'object' && Number(v.imb) > 0));
    const anyDivergence = timeline.some(l => Object.values(l).some((v: any) => v && typeof v === 'object' && Math.abs(Number(v.indMovesVsLast || 0)) > 0.01));
    res.json({
      startedAt: casProbe.startedAt,
      persisted: !!casDb,
      totalSamples: rows.length,
      // THE ANSWER: did the auction fields carry live information during the window?
      verdict: { anyImbalance, anyDivergence },
      summary: casProbe.summary || summariseCasProbe(),
      timeline,
    });
  });

  // THE SIDEBAR'S FIGURES ARE NEVER WAITED FOR (20 Nov 2026). Martin: "the
  // list loads freshly everytime I open it". Building this answer means asking
  // Yahoo for about a dozen quotes, which takes six to seven seconds; the cache
  // held it for five, so every other request — and the first one from a phone
  // that has just opened the app — waited the whole seven seconds while the
  // list read "Loading…". Now a request is answered at once from the last
  // answer (up to ten minutes old; each row carries its own time), and a fresh
  // one is built behind it, one at a time. Only the very first request after
  // the server starts waits.
  let mcInFlight: Promise<any> | null = null;
  const refreshMarketContext = (): Promise<any> => {
    if (!mcInFlight) {
      mcInFlight = new Promise((resolve) => {
        marketContextHandler(null, { json: (d: any) => { resolve(d); return d; } }).catch((e: any) => resolve({ success: false, error: String(e?.message || e) }));
      }).finally(() => { mcInFlight = null; });
    }
    return mcInFlight;
  };
  app.get('/api/market-context', async (_req, res) => {
    const c = marketContextCache;
    if (c && Date.now() - c.at < 5000) return res.json(c.data);
    if (c && Date.now() - c.at < 10 * 60000) { void refreshMarketContext(); return res.json(c.data); }
    res.json(await refreshMarketContext());
  });
  const marketContextHandler = async (_req: any, res: any) => {
    try {
      const indian: any[] = [];
      const us: any[] = [];
      const uk: any[] = [];
      const globalMkts: any[] = [];

      // --- Indian indices via Kite ---
      const kc = getKiteClient();
      // @ts-ignore
      const hasKite = kc && kc.access_token;
      // Symbols verified against the Kite instrument dump (exchange NSE, segment
      // INDICES) rather than guessed. Note NIFTY OIL AND GAS / NIFTY HEALTHCARE
      // do NOT exist there, so they're deliberately not listed.
      // All of these are fetched in ONE batched getQuote call, so extra rows cost
      // no additional broker API calls.
      // Regular-session windows (minutes-of-day, 0=Sun..6=Sat) in each exchange's
      // own timezone. Defined once and reused for both the per-row tags and the
      // section pills so the two can never disagree. Holidays aren't tracked.
      const NSE_SCHED: Record<number, Array<[number, number]>> = {
        // 555-940 = 09:15-15:40: CAS-era derivatives close (3 Aug 2026).
        1: [[555, 940]], 2: [[555, 940]], 3: [[555, 940]], 4: [[555, 940]], 5: [[555, 940]],
      };
      const LSE_SCHED: Record<number, Array<[number, number]>> = {
        1: [[480, 990]], 2: [[480, 990]], 3: [[480, 990]], 4: [[480, 990]], 5: [[480, 990]],
      };
      // CME Globex: Sun 18:00 -> Fri 17:00 ET with a daily 17:00-18:00 halt
      const CME_GLOBEX: Record<number, Array<[number, number]>> = {
        0: [[1080, 1440]],
        1: [[0, 1020], [1080, 1440]],
        2: [[0, 1020], [1080, 1440]],
        3: [[0, 1020], [1080, 1440]],
        4: [[0, 1020], [1080, 1440]],
        5: [[0, 1020]],
      };
      const indOpenNow = marketOpenNow('Asia/Kolkata', NSE_SCHED);
      const ukOpenNow = marketOpenNow('Europe/London', LSE_SCHED);
      const usOpenNow = marketOpenNow('America/New_York', CME_GLOBEX);

      const IND = [
        // Broad
        { key: 'BANKNIFTY', label: 'Bank Nifty', sym: 'NSE:NIFTY BANK' },
        { key: 'FINNIFTY', label: 'Fin Nifty', sym: 'NSE:NIFTY FIN SERVICE' },
        { key: 'MIDCAP100', label: 'Midcap 100', sym: 'NSE:NIFTY MIDCAP 100' },
        { key: 'SMLCAP100', label: 'Smallcap 100', sym: 'NSE:NIFTY SMLCAP 100' },
        { key: 'MICROCAP250', label: 'Microcap 250', sym: 'NSE:NIFTY MICROCAP250' },
        // Sectors
        { key: 'AUTO', label: 'Auto', sym: 'NSE:NIFTY AUTO' },
        { key: 'COMMODITIES', label: 'Commodities', sym: 'NSE:NIFTY COMMODITIES' },
        { key: 'CONSUMPTION', label: 'Consumption', sym: 'NSE:NIFTY CONSUMPTION' },
        { key: 'ENERGY', label: 'Energy', sym: 'NSE:NIFTY ENERGY' },
        { key: 'FMCG', label: 'FMCG', sym: 'NSE:NIFTY FMCG' },
        { key: 'INFRA', label: 'Infra', sym: 'NSE:NIFTY INFRA' },
        { key: 'IT', label: 'IT', sym: 'NSE:NIFTY IT' },
        { key: 'MEDIA', label: 'Media', sym: 'NSE:NIFTY MEDIA' },
        { key: 'METAL', label: 'Metal', sym: 'NSE:NIFTY METAL' },
        { key: 'PHARMA', label: 'Pharma', sym: 'NSE:NIFTY PHARMA' },
        { key: 'PSUBANK', label: 'PSU Bank', sym: 'NSE:NIFTY PSU BANK' },
        { key: 'PVTBANK', label: 'Private Bank', sym: 'NSE:NIFTY PVT BANK' },
        { key: 'REALTY', label: 'Realty', sym: 'NSE:NIFTY REALTY' },
        // Volatility / BSE
        { key: 'VIX', label: 'India VIX', sym: 'NSE:INDIA VIX' },
        { key: 'SENSEX', label: 'Sensex', sym: 'BSE:SENSEX' },
      ];
      // GIFT NIFTY heads the list (18 Nov 2026). Martin moved it, and US30, out
      // of the chart's index menu: "Remove the US 30 and Gift nifty from this
      // list and move it to global market sidebar". Its contract is resolved
      // from Zerodha's NSE IX list (never guessed) and rides the same one quote;
      // tapping the row opens the chart's own GIFT NIFTY chart. US30 is the
      // "Dow Fut" row under US.
      try {
        const gift = hasKite ? await getGiftNiftyInstrument() : null;
        IND.unshift({ key: 'GIFT', label: 'GIFT Nifty', sym: gift?.symbol ? `NSEIX:${gift.symbol}` : 'NSEIX:GIFT NIFTY' });
      } catch (e) { IND.unshift({ key: 'GIFT', label: 'GIFT Nifty', sym: 'NSEIX:GIFT NIFTY' }); }
      if (hasKite) {
        try {
          const q = await kc.getQuote(IND.map(i => i.sym));
          for (const i of IND) {
            const d = q?.[i.sym];
            if (d && typeof d.last_price === 'number') {
              // THE CHANGE IS AGAINST THE PREVIOUS CLOSE (18 Nov 2026). Zerodha's
              // net_change is 0 for a future (GIFT Nifty's row said 0.00% all
              // day — Martin: "Gift nifty percentage shows 0% in the side bar");
              // its ohlc.close is the previous close for futures and indices
              // alike. net_change is only the fallback when there is no close.
              const hasClose = Number(d.ohlc?.close) > 0;
              const prevClose = hasClose ? Number(d.ohlc.close) : (d.last_price - (d.net_change || 0));
              const chg = hasClose ? d.last_price - prevClose : (d.net_change ?? 0);
              const chgPct = prevClose ? (chg / prevClose) * 100 : 0;
              indian.push({
                key: i.key, label: i.label, price: d.last_price,
                change: +chg.toFixed(2), changePct: +chgPct.toFixed(2),
                available: true,
              });
            } else {
              indian.push({ key: i.key, label: i.label, available: false });
            }
          }
        } catch (e) {
          for (const i of IND) indian.push({ key: i.key, label: i.label, available: false });
        }
      } else {
        for (const i of IND) indian.push({ key: i.key, label: i.label, available: false, reason: 'no_kite_session' });
      }

      // --- US index futures via Yahoo (free, may be blocked from some IPs) ---
      // Futures trade nearly 24h and are what matters for tomorrow's Indian gap;
      // the CASH indices are frozen at last night's US close. Both are listed so
      // the two can never be mistaken for each other (they legitimately disagree
      // overnight: the index shows yesterday's move, futures show right now).
      // Isolated below: whatever happened above (Kite session, an index lookup)
      // must not prevent the US, UK and global sections from being attempted.
      const usFailures: string[] = [];
      const US = [
        { key: 'SPX', label: 'S&P 500 Fut', sym: 'ES=F' },
        { key: 'NDX', label: 'Nasdaq Fut', sym: 'NQ=F' },
        { key: 'DJI', label: 'Dow Fut', sym: 'YM=F' },
        { key: 'DJI_IDX', label: 'Dow Jones (index)', sym: '^DJI' },
      ];
      await Promise.all(US.map(async (u) => {
        try {
          const r = await axios.get(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(u.sym)}?interval=5m&range=1d`,
            { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } }
          );
          const result = r.data?.chart?.result?.[0];
          const meta = result?.meta;
          if (meta && typeof meta.regularMarketPrice === 'number') {
            // THE BUG, found by comparing against Yahoo's own page: it shows
            // ES=F at 7,722.00 -32.75 (-0.42%) while this panel showed 7,722 at
            // +0.00%. The price was right, so the FEED was never the problem —
            // the reference was. For these futures the chart meta returns a
            // previous close EQUAL to regularMarketPrice, which passed every
            // "is it a positive number" check and then subtracted to exactly
            // zero. A reference identical to the current price is not a
            // reference; it is rejected here so the next candidate is tried.
            const px = meta.regularMarketPrice;
            const usable = (v: any) => typeof v === 'number' && v > 0 && Math.abs(v - px) > 1e-9;
            let prev: number | null = usable(meta.chartPreviousClose) ? meta.chartPreviousClose
                                    : usable(meta.previousClose) ? meta.previousClose : null;
            // prevSrc records WHICH reference produced the change, so a flat
            // reading stays diagnosable from the payload rather than guessed at.
            let prevSrc = prev !== null ? 'meta' : '';
            if (!prevSrc) { const d = await fetchPrevClose(u.sym, px); prev = usable(d) ? d : null; prevSrc = prev !== null ? 'daily' : ''; }
            if (!prevSrc) { prev = px; prevSrc = 'price'; }
            const chg = px - (prev as number);
            const chgPct = prev ? (chg / (prev as number)) * 100 : 0;
            // sparkline: intraday closes (compact)
            const closesRaw: any[] = result?.indicators?.quote?.[0]?.close || [];
            const spark = closesRaw.filter((x) => typeof x === 'number');
            const sparkTrim = spark.length > 40 ? spark.filter((_, idx) => idx % Math.ceil(spark.length / 40) === 0) : spark;
            us.push({
              key: u.key, label: u.label, price: +meta.regularMarketPrice.toFixed(2),
              change: +chg.toFixed(2), changePct: +chgPct.toFixed(2), prevSrc, prev: +Number(prev).toFixed(2),
              spark: sparkTrim.map((v) => +v.toFixed(2)),
              asOf: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now(),
              available: true, open: usOpenNow,
            });
          } else {
            // A 200 with no price means the response SHAPE changed, which is a
            // different problem from being blocked — say which.
            us.push({ key: u.key, label: u.label, available: false, open: usOpenNow, reason: 'no_price_in_response' });
          }
        } catch (e: any) {
          // The reason was being thrown away, so a blocked IP, a timeout and a
          // changed API were all indistinguishable — the row just went blank.
          // Yahoo now gates much of its API behind a cookie+crumb handshake and
          // blocks datacenter ranges, which is what a cloud host looks like, so
          // this failing on the server while working in a browser is expected
          // rather than mysterious. Recorded per row and logged once per cycle.
          const status = e?.response?.status ?? null;
          const reason = status === 401 || status === 403 ? `blocked_by_yahoo_${status}`
            : status === 429 ? 'rate_limited_429'
            : e?.code === 'ECONNABORTED' ? 'timeout'
            : status ? `http_${status}` : (e?.code || 'network_error');
          usFailures.push(`${u.key}:${reason}`);
          us.push({ key: u.key, label: u.label, available: false, open: usOpenNow, reason });
        }
      }));
      // keep US in declared order
      us.sort((a, b) => US.findIndex(x => x.key === a.key) - US.findIndex(x => x.key === b.key));
      if (usFailures.length) console.warn('[global-markets] US feed unavailable:', usFailures.join(', '));

      // --- UK indices via Yahoo (same free feed as US) ---
      const UK = [
        { key: 'FTSE', label: 'FTSE 100', sym: '^FTSE' },
        { key: 'FTMC', label: 'FTSE 250', sym: '^FTMC' },
      ];
      await Promise.all(UK.map(async (u) => {
        try {
          const r = await axios.get(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(u.sym)}?interval=5m&range=1d`,
            { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } }
          );
          const result = r.data?.chart?.result?.[0];
          const meta = result?.meta;
          if (meta && typeof meta.regularMarketPrice === 'number') {
            // THE BUG, found by comparing against Yahoo's own page: it shows
            // ES=F at 7,722.00 -32.75 (-0.42%) while this panel showed 7,722 at
            // +0.00%. The price was right, so the FEED was never the problem —
            // the reference was. For these futures the chart meta returns a
            // previous close EQUAL to regularMarketPrice, which passed every
            // "is it a positive number" check and then subtracted to exactly
            // zero. A reference identical to the current price is not a
            // reference; it is rejected here so the next candidate is tried.
            const px = meta.regularMarketPrice;
            const usable = (v: any) => typeof v === 'number' && v > 0 && Math.abs(v - px) > 1e-9;
            let prev: number | null = usable(meta.chartPreviousClose) ? meta.chartPreviousClose
                                    : usable(meta.previousClose) ? meta.previousClose : null;
            // prevSrc records WHICH reference produced the change, so a flat
            // reading stays diagnosable from the payload rather than guessed at.
            let prevSrc = prev !== null ? 'meta' : '';
            if (!prevSrc) { const d = await fetchPrevClose(u.sym, px); prev = usable(d) ? d : null; prevSrc = prev !== null ? 'daily' : ''; }
            if (!prevSrc) { prev = px; prevSrc = 'price'; }
            const chg = px - (prev as number);
            const chgPct = prev ? (chg / (prev as number)) * 100 : 0;
            uk.push({
              key: u.key, label: u.label, price: +meta.regularMarketPrice.toFixed(2),
              change: +chg.toFixed(2), changePct: +chgPct.toFixed(2),
              asOf: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now(),
              available: true, open: ukOpenNow,
            });
          } else {
            uk.push({ key: u.key, label: u.label, available: false, open: ukOpenNow });
          }
        } catch (e) {
          uk.push({ key: u.key, label: u.label, available: false, open: ukOpenNow });
        }
      }));
      // keep UK in declared order
      uk.sort((a, b) => UK.findIndex(x => x.key === a.key) - UK.findIndex(x => x.key === b.key));

      // --- Global indices & commodities via Yahoo (same free feed) ---
      // Per-market sessions: these don't share one schedule (HK breaks for lunch,
      // KOSPI differs, metals/energy run nearly 24h on Globex), so each row
      // carries its own open/closed rather than a single section-level pill.
      const GLOBAL: Array<{ key: string; label: string; sym: string; tz: string; sched: Record<number, Array<[number, number]>> }> = [
        // HKEX 09:30-12:00 & 13:00-16:00 HKT, Mon-Fri
        { key: 'HSI', label: 'Hang Seng', sym: '^HSI', tz: 'Asia/Hong_Kong', sched: {
          1: [[570, 720], [780, 960]], 2: [[570, 720], [780, 960]], 3: [[570, 720], [780, 960]],
          4: [[570, 720], [780, 960]], 5: [[570, 720], [780, 960]],
        } },
        // KRX 09:00-15:30 KST, Mon-Fri
        { key: 'KOSPI', label: 'KOSPI', sym: '^KS11', tz: 'Asia/Seoul', sched: {
          1: [[540, 930]], 2: [[540, 930]], 3: [[540, 930]], 4: [[540, 930]], 5: [[540, 930]],
        } },
        { key: 'GOLD', label: 'Gold', sym: 'GC=F', tz: 'America/New_York', sched: CME_GLOBEX },
        { key: 'SILVER', label: 'Silver', sym: 'SI=F', tz: 'America/New_York', sched: CME_GLOBEX },
        // Two crude benchmarks, labelled so they cannot be confused. WTI is the
        // NYMEX contract; Brent is the international benchmark India's import
        // basket tracks, so it is the one that moves domestic fuel and the
        // rupee. BZ=F is Yahoo's NYMEX-listed Brent contract, hence the same
        // CME schedule.
        { key: 'OIL', label: 'WTI Crude', sym: 'CL=F', tz: 'America/New_York', sched: CME_GLOBEX },
        { key: 'BRENT', label: 'Brent Crude', sym: 'BZ=F', tz: 'America/New_York', sched: CME_GLOBEX },
      ];
      await Promise.all(GLOBAL.map(async (g) => {
        // Session status comes from the clock, so it's still honest even if the
        // price feed is unreachable.
        const isOpen = marketOpenNow(g.tz, g.sched);
        try {
          const r = await axios.get(
            `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(g.sym)}?interval=5m&range=1d`,
            { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } }
          );
          const result = r.data?.chart?.result?.[0];
          const meta = result?.meta;
          if (meta && typeof meta.regularMarketPrice === 'number') {
            // THE BUG, found by comparing against Yahoo's own page: it shows
            // ES=F at 7,722.00 -32.75 (-0.42%) while this panel showed 7,722 at
            // +0.00%. The price was right, so the FEED was never the problem —
            // the reference was. For these futures the chart meta returns a
            // previous close EQUAL to regularMarketPrice, which passed every
            // "is it a positive number" check and then subtracted to exactly
            // zero. A reference identical to the current price is not a
            // reference; it is rejected here so the next candidate is tried.
            const px = meta.regularMarketPrice;
            const usable = (v: any) => typeof v === 'number' && v > 0 && Math.abs(v - px) > 1e-9;
            let prev: number | null = usable(meta.chartPreviousClose) ? meta.chartPreviousClose
                                    : usable(meta.previousClose) ? meta.previousClose : null;
            // prevSrc records WHICH reference produced the change, so a flat
            // reading stays diagnosable from the payload rather than guessed at.
            let prevSrc = prev !== null ? 'meta' : '';
            if (!prevSrc) { const d = await fetchPrevClose(g.sym, px); prev = usable(d) ? d : null; prevSrc = prev !== null ? 'daily' : ''; }
            if (!prevSrc) { prev = px; prevSrc = 'price'; }
            const chg = px - (prev as number);
            const chgPct = prev ? (chg / (prev as number)) * 100 : 0;
            globalMkts.push({
              key: g.key, label: g.label, price: +meta.regularMarketPrice.toFixed(2),
              change: +chg.toFixed(2), changePct: +chgPct.toFixed(2),
              asOf: meta.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now(),
              available: true, open: isOpen,
            });
          } else {
            globalMkts.push({ key: g.key, label: g.label, available: false, open: isOpen });
          }
        } catch (e) {
          globalMkts.push({ key: g.key, label: g.label, available: false, open: isOpen });
        }
      }));
      // keep GLOBAL in declared order
      globalMkts.sort((a, b) => GLOBAL.findIndex(x => x.key === a.key) - GLOBAL.findIndex(x => x.key === b.key));

      // Open/closed per market group (regular weekday sessions in each exchange's
      // timezone; holidays not tracked). Minutes-of-day windows, 0=Sun..6=Sat.
      const status = { indian: indOpenNow, uk: ukOpenNow, us: usOpenNow };

      // ZERODHA'S OWN PRICE WHERE IT HAS THE SAME MARKET, LIVE (18 Nov 2026).
      // Martin: "most of the global indices shows 10 mins old etc. even though
      // market is open ... Try using market data from Zerodha whenever
      // available to avoid this delay". The free feed is 10 to 15 minutes
      // behind. Zerodha lists three of these markets as indices of its own —
      // the Dow (US30), the FTSE 100 (UK100) and the Hang Seng — found in its
      // instrument list, never guessed (server/chart_ref.ts, as the charts
      // are). One quote for the three; a row takes Zerodha's price only when
      // that quote is fresh (stamped within 5 minutes), so a market that is
      // shut keeps the feed's last figure and its age. The futures rows (S&P,
      // Nasdaq, Dow Fut) and the commodities have no Zerodha equivalent of the
      // same thing (its commodities are MCX contracts in rupees) and stay on
      // the feed.
      if (hasKite) {
        try {
          const want: Array<[any[], string]> = [[us, 'DJI_IDX'], [uk, 'FTSE'], [globalMkts, 'HSI']];
          const refs = await Promise.all(want.map(([, k]) => resolveChartRef(k).catch(() => null)));
          const syms = refs.map((r) => (r?.available ? `${r.exchange}:${r.tradingsymbol}` : null));
          const ask = syms.filter(Boolean) as string[];
          const q: any = ask.length ? await kc.getQuote(ask) : {};
          const stampMs = (v: any) => {
            if (!v) return 0;
            if (v instanceof Date) return v.getTime();
            const t = String(v);
            // "2026-11-18 12:20:01" is IST with no zone written.
            const ms = /[zZ]|[+-]\d\d:?\d\d$/.test(t) ? Date.parse(t) : Date.parse(t.replace(' ', 'T') + '+05:30');
            return Number.isFinite(ms) ? ms : 0;
          };
          want.forEach(([rows, key], i) => {
            const d = syms[i] ? q?.[syms[i] as string] : null;
            const row = rows.find((m: any) => m.key === key);
            if (!d || !row || !(Number(d.last_price) > 0)) return;
            let at = Math.max(stampMs(d.timestamp), stampMs(d.last_trade_time));
            // Zerodha's library hands the stamp over as a Date built from IST
            // clock time as if it were UTC — five and a half hours ahead (the
            // first live answer had the Hang Seng's figure "-330 minutes old",
            // and a stamp in the future passes any freshness test). Put back.
            if (at > Date.now() + 60 * 1000) at -= 5.5 * 3600 * 1000;
            if (!at || Date.now() - at > 5 * 60 * 1000) return;
            // The previous close is the feed's own (its price less its change):
            // the same reference the row had a moment ago, so only the price
            // gets fresher. Zerodha's ohlc.close for these indices is not that
            // close (the Hang Seng came out -1.12% against the feed's -2.1%
            // at the same price); it is used only where the feed has none.
            const feedPrev = Number(row.price) > 0 && Number.isFinite(Number(row.change)) ? Number(row.price) - Number(row.change) : 0;
            const prev = feedPrev > 0 ? feedPrev : Number(row.prev) > 0 ? Number(row.prev) : Number(d.ohlc?.close) > 0 ? Number(d.ohlc.close) : null;
            if (!prev) return;
            row.price = d.last_price; row.prev = prev;
            row.change = +(d.last_price - prev).toFixed(2);
            row.changePct = +(((d.last_price - prev) / prev) * 100).toFixed(2);
            row.asOf = at; row.available = true; row.src = 'kite'; delete row.reason; delete row.prevSrc;
          });
        } catch (e) { /* the feed's figures stand */ }
      }

      const payload = { success: true, indian, us, uk, global: globalMkts, status, ts: Date.now() };
      marketContextCache = { at: Date.now(), data: payload };
      res.json(payload);
    } catch (e: any) {
      // A throw anywhere in this handler used to return EMPTY arrays for every
      // section — and the UI shows "Loading…" for an empty array, so the whole
      // panel just sat there reading nothing, forever, with no clue why. One
      // failing section must not blank the others, and an empty section must
      // never be silent. Rows are rebuilt as unavailable, carrying the error.
      const msg = e?.message || String(e);
      console.error('[market-context] handler failed:', msg);
      const dead = (rows: Array<[string, string]>) =>
        rows.map(([key, label]) => ({ key, label, available: false, reason: `server_error: ${msg}`.slice(0, 80) }));
      res.json({
        success: false, error: msg,
        indian: dead([['NIFTY', 'NIFTY 50'], ['BANKNIFTY', 'BANK NIFTY'], ['SENSEX', 'SENSEX']]),
        us: dead([['SPX', 'S&P 500 Fut'], ['NDX', 'Nasdaq Fut'], ['DJI', 'Dow Fut'], ['DJI_IDX', 'Dow Jones (index)']]),
        uk: dead([['FTSE', 'FTSE 100'], ['FTMC', 'FTSE 250']]),
        global: [],
      });
    }
  };

  app.get('/api/option-chain', async (req, res) => {
    const symbol = req.query.symbol as string || 'NIFTY 50';
    const spotParam = req.query.spot as string;
    const expiryParam = req.query.expiry as string;
    // withAnalytics=1 folds the chain analytics (PCR, max pain, zones…) into the
    // same response — lets the OI Data page serve any underlying with ONE query.
    const withAnalytics = req.query.withAnalytics === '1';
    const isSensex = symbol === 'SENSEX' || symbol === 'BSE:SENSEX';

    // Any SENSEX request keeps the server-side SENSEX loop alive for 2 minutes:
    // refreshData refreshes the SENSEX chain cache every 10s and streams its
    // option tokens while this window is open, then drops them when idle.
    if (isSensex) sensexActiveUntil = Date.now() + 2 * 60 * 1000;
    if (symbol === 'NIFTY BANK' || symbol === 'BANKNIFTY') bankActiveUntil = Date.now() + 2 * 60 * 1000;

    // SENSEX fast-path: the ticket polls this endpoint every 1.5s for the live
    // premium — serving the 10s server cache instead of a fresh Kite quote batch
    // per hit is what keeps that poll inside rate limits (mirrors NIFTY's path).
    // THE HINT OF THE SPOT PRICE NO LONGER SENDS A REQUEST TO THE BROKER (18 Nov
    // 2026). The chart sends its own last price with every read (?spot=), and
    // this fast path stood aside for it — so a SENSEX chart read the broker
    // afresh every ten seconds, two quote requests each time, beside the loop
    // doing the very same read: 1.1 to 2.9 seconds a request on the live app
    // instead of a few milliseconds. The hint only shapes a SIMULATED chain;
    // a real one quotes the index itself. So it is not looked at here.
    if (isSensex && !expiryParam && latestSensexChainData && (Date.now() - latestSensexChainAt < 30 * 1000)) {
      return res.json(withAnalytics ? { ...latestSensexChainData, analytics: latestSensexAnalytics } : latestSensexChainData);
    }
    // Bank Nifty, the same way: the loop's copy while it is fresh.
    const isBank = symbol === 'NIFTY BANK' || symbol === 'BANKNIFTY';
    if (isBank && !expiryParam && latestBankChainData && (Date.now() - latestBankChainAt < 30 * 1000)) {
      return res.json(withAnalytics ? { ...latestBankChainData, analytics: computeAnalytics(latestBankChainData) } : latestBankChainData);
    }

    if (symbol !== 'NIFTY 50' || expiryParam || !latestChainData) {
      const forcedSpot = spotParam ? parseFloat(spotParam) : undefined;
      let spotSymbol = symbol;
      if (symbol === "NIFTY BANK" || symbol === "BANKNIFTY") {
        spotSymbol = "NSE:NIFTY BANK";
      } else if (isSensex) {
        spotSymbol = "BSE:SENSEX";
      } else if (symbol === "BANKEX" || symbol === "BSE:BANKEX") {
        spotSymbol = "BSE:BANKEX";
      } else if (!symbol.includes(":")) {
        spotSymbol = `NSE:${symbol}`;
      }
      try {
        const chain = await getLiveOptionChain(spotSymbol, forcedSpot, expiryParam);
        // Seed the SENSEX cache from a default-shaped request so the very next
        // hit (e.g. the ticket's 1.5s poll) is already served from cache.
        if (isSensex && !expiryParam && chain && !chain.isMock) {
          latestSensexChainData = chain;
          latestSensexAnalytics = computeAnalytics(chain);
          latestSensexChainAt = Date.now();
        }
        if (isBank && !expiryParam && chain && !chain.isMock) {
          latestBankChainData = chain;
          latestBankChainAt = Date.now();
        }
        return res.json(withAnalytics ? { ...chain, analytics: computeAnalytics(chain) } : chain);
      } catch (e) {
        console.error(`Error fetching dynamic option chain for ${symbol}:`, e);
        return res.status(500).json({ error: "Failed to generate option chain" });
      }
    }

    res.json(withAnalytics ? { ...latestChainData, analytics: latestAnalytics } : latestChainData);
  });

  // Index instrument token for the chart switcher (e.g. ?symbol=SENSEX → BSE
  // index token from Zerodha's instrument dump — never hardcoded).
  app.get('/api/index-token', async (req, res) => {
    try {
      const symbol = String(req.query.symbol || '').toUpperCase();
      if (symbol === 'NIFTY 50' || symbol === 'NIFTY') return res.json({ symbol, token: 256265 });
      if (symbol === 'GIFT' || symbol === 'GIFT NIFTY' || symbol === 'GIFTNIFTY') {
        const gift = await getGiftNiftyInstrument();
        // Null token rather than a fallback: the client must show "unavailable"
        // instead of silently drawing NIFTY candles under a GIFT NIFTY label.
        return res.json({ symbol: 'GIFT NIFTY', token: gift?.token ?? null, contract: gift?.symbol ?? null });
      }
      const token = await getBseIndexToken(symbol);
      return res.json({ symbol, token });
    } catch (e: any) {
      return res.status(500).json({ error: e?.message || String(e) });
    }
  });

  // Overnight Gap Scorecard: direction prediction + strike advisor + accuracy
  // tracking (tables, endpoints and IST crons live in server/gap_scorecard.ts).
  // Official NSE trading-holiday calendar (auto-refreshed daily) — feeds the
  // H-levels prompt, the journal guard and the gap-scorecard crons.
  registerCalendar(app, db);
  registerTriggers(app, db);
  registerLeverage(app);

  registerGapScorecard(app, db);

  // Read-only market snapshot for the external 09:32 IST analysis (SNAPSHOT_API_KEY).
  registerMarketSnapshot(app);
  // Read-only best bid/ask for the Fundamentals app's penny-risk card (same key).
  try { registerEquityDepth(app); } catch (e) { console.error('[equity-depth] failed to start', e); }
  // The Fundamentals app's watchlist alerts, sent by this app's Telegram bot (same key).
  try { registerFundamentalsNotify(app); } catch (e) { console.error('[fundamentals-notify] failed to start', e); }
  try { registerChartRef(app); } catch (e) { console.error('[chart-ref] failed to start', e); }
  try { registerDhan(app, { db }); } catch (e) { console.error('[dhan] failed to start', e); }
  // Exercise the Dhan stand-in WITHOUT switching the app to it (step 2 checks).
  app.get('/api/dhan/test', async (req, res) => {
    const k = getDhanKite(); const what = String(req.query.what || 'quote');
    try {
      if (what === 'broker') return res.json({ active: activeBroker(), feed: currentTickerKind() });
      if (what === 'trial') {
        // 30-minute whole-app trial on Dhan, refused during market hours (09:00–15:45 IST weekdays).
        const ist = new Date(Date.now() + 5.5 * 3600e3); const m = ist.getUTCHours() * 60 + ist.getUTCMinutes(); const wd = ist.getUTCDay();
        if (req.query.stop) { endDhanTrial(); return res.json({ trial: false, active: activeBroker() }); }
        if (wd >= 1 && wd <= 5 && m >= 540 && m < 945) return res.status(403).json({ error: 'trial is only allowed outside market hours' });
        startDhanTrial(Math.min(30, Number(req.query.min || 30))); return res.json({ trial: true, active: activeBroker() });
      }
      if (what === 'feed') {
        // A separate, short-lived Dhan feed connection (Dhan allows 5): subscribe
        // NIFTY, Bank Nifty and one option for a few seconds and report the ticks.
        const { DhanTicker } = await import('./server/dhan_ticker');
        const t = new DhanTicker(); const got: any[] = []; const errs: string[] = [];
        t.on('ticks', (x: any[]) => got.push(...x)); t.on('error', (e: any) => errs.push([e?.code, e?.message, ...(e?.errors || []).map((x: any) => `${x.code} ${x.address || ''}:${x.port || ''} ${x.message}`)].filter(Boolean).join(' | ')));
        t.on('connect', () => t.subscribe([256265, 260105, Number(req.query.opt || 0)].filter(Boolean)));
        t.autoReconnect(false); await t.connect();
        await new Promise(r => setTimeout(r, Number(req.query.ms || 6000)));
        const connected = t.connected(); t.disconnect();
        const last: Record<string, any> = {}; for (const x of got) last[x.instrument_token] = x;
        return res.json({ connected, ticks: got.length, errors: errs, last });
      }
      if (what === 'instruments') {
        const all = await k.getInstruments(); const nfo = all.filter((r: any) => r.exchange === 'NFO' && r.name === 'NIFTY');
        const exps = [...new Set(nfo.map((r: any) => (r.expiry instanceof Date ? r.expiry.toISOString().slice(0, 10) : '')))].sort().slice(0, 4);
        return res.json({ total: all.length, nifty_index: all.find((r: any) => r.instrument_token === 256265), nfo_nifty: nfo.length, expiries: exps,
          sample: nfo.filter((r: any) => r.instrument_type !== 'FUT').slice(0, 3).map((r: any) => ({ t: r.instrument_token, s: r.tradingsymbol, e: r.expiry, k: r.strike, lot: r.lot_size, tick: r.tick_size })),
          futs: nfo.filter((r: any) => r.instrument_type === 'FUT').map((r: any) => r.tradingsymbol) });
      }
      if (what === 'quote') return res.json(await k.getQuote(['NSE:NIFTY 50', 'NSE:NIFTY BANK', 'NSE:INDIA VIX', String(req.query.sym || '')].filter(Boolean)));
      if (what === 'hist') {
        const tok = Number(req.query.token || 256265), iv = String(req.query.interval || '5minute'), days = Number(req.query.days || 2);
        const c = await k.getHistoricalData(tok, iv, new Date(Date.now() - days * 86400e3), new Date());
        return res.json({ n: c.length, first: c[0], last: c.slice(-3) });
      }
      if (what === 'account') {
        const [p, m, o] = await Promise.all([k.getPositions(), k.getMargins(), k.getOrders()]);
        return res.json({ positions: p.net.length, funds: m.equity.net, orders: o.length });
      }
      // Step 3 check (11 Nov 2026): the exact Dhan order body for ONE lot of the
      // nearest NIFTY option at a strike (default: nearest 50 to spot), plus Dhan's
      // margin for it. Builds the order, NEVER sends it — no order endpoint is called.
      if (what === 'order-dry') {
        const opt = await findNearestExpiryOption('NIFTY', Number(req.query.strike) || Math.round((latestSpot || 25000) / 50) * 50,
          String(req.query.type || 'CE').toUpperCase() === 'PE' ? 'PE' : 'CE', new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
        if (!opt) return res.status(404).json({ error: 'no contract' });
        await k.getInstruments('NFO');
        const row: any = instrumentByKey(`${opt.exchange}:${opt.tradingsymbol}`);
        if (!row) return res.status(404).json({ error: `Dhan has no ${opt.exchange}:${opt.tradingsymbol}` });
        const price = Number(req.query.price) || 100;
        const body = buildDhanOrder({ transaction_type: 'BUY', quantity: opt.lot_size, product: 'MIS', order_type: 'LIMIT', price, validity: 'DAY' }, row, '(client id)', 'dry-run');
        const mg = await k.orderMargins([{ exchange: opt.exchange, tradingsymbol: opt.tradingsymbol, transaction_type: 'BUY', product: 'MIS', order_type: 'LIMIT', quantity: opt.lot_size, price }]);
        return res.json({ contract: opt.tradingsymbol, expiry: opt.expiry, lot: opt.lot_size, wouldSend: body, margin: mg[0]?.total, charges: mg[0]?.charges?.total, sent: false });
      }
      res.status(400).json({ error: 'what = broker|instruments|quote|hist|account|order-dry' });
    } catch (e: any) { res.status(500).json({ error: e?.message || String(e) }); }
  });
  // Reversal watch (11 Nov 2026): alert-only structure watch on every open option
  // position — see server/reversal_watch.ts. Never touches an order.
  try {
    registerReversalWatch(app, express, {
      db,
      // No exitPosition: the Structure SL was removed on 3 Dec 2026 ("It should
      // exit either by SL or manually by me") — this watch can no longer sell.
      isAutoTrade: (sym: string) => signalManages(sym) || jodiManages(sym),
      getKiteClient,
      getGift: async () => { const g: any = await getGiftNiftyInstrument(); return g?.token ? { token: Number(g.token) } : null; },
      getBseIndexToken: async (n: string) => { const t: any = await getBseIndexToken(n); return t ? Number(t) : null; },
      notify: (text: string) => signalNotify(text),
    });
  } catch (e) { console.error('[reversal-watch] failed to start — trading unaffected', e); }
  // Armed orders are handed the guard's check only once the guard itself has
  // started: if it did not, they go on unguarded, exactly as they were.
  try { registerTradeGuard(app, express, { db, getKiteClient }); setTriggerGuard(guardOrderBlock); } catch (e) { console.error('[guard] failed to start — orders are unaffected', e); }
  // JODI (27 Nov 2026, server/jodi.ts): a pair of options bought together and
  // managed as one trade. Its buys go through this server's own /api/orders
  // WITHOUT the journal flag, which is what the Trade Guard reads as "an
  // opening order" — Martin chose "Ignore Trade Guard" for Jodi — and its exits
  // through closePositionBySymbol, like every other exit here.
  try {
    registerJodi(app, express, {
      db, getKiteClient,
      placeBuy: async (o) => {
        try {
          const r = await axios.post(`http://127.0.0.1:${process.env.PORT || 3000}/api/orders`,
            { action: 'BUY', tradingsymbol: o.tradingsymbol, exchange: o.exchange, quantity: o.quantity, product: o.product, order_type: 'MARKET' },
            { timeout: 15000, proxy: false, headers: internalHeaders() });
          const d = r.data || {};
          if (d.success === false) return { ok: false, error: d.error || 'order rejected' };
          return { ok: true, orderId: d.orderId || d.order_id };
        } catch (e: any) { return { ok: false, error: e?.response?.data?.error || e?.message || String(e) }; }
      },
      exitPosition: (sym: string, reason: string) => closePositionBySymbol(sym, reason),
      notify: (text: string) => signalNotify(text),
      liveTick: (token: number) => { const t = getLatestTick(token); return t && t.ltp > 0 ? { ltp: t.ltp, at: t.ts } : null; },
      resubscribe: () => { try { pushTickerSubscriptions(); } catch (e) {} },
      journalOpen: (o) => journalOpenTrade({ tradingsymbol: o.tradingsymbol, exchange: o.exchange, side: 'BUY', qty: o.qty, product: o.product, entryPrice: o.entryPrice,
        optionType: o.tradingsymbol.endsWith('PE') ? 'PE' : 'CE', context: { strategy: 'JODI' }, testMode: o.practice }),
    });
    setGuardExempt(jodiExempt);
  } catch (e) { console.error('[jodi] failed to start — everything else is unaffected', e); }
  // Today's Bias: the 09:33 IST note posted by the scheduled task (same key).
  const biasStore = registerBias(app, db, {
    // NIFTY's completed 15-minute candles of today, for the bias's reversal
    // (see THE BIAS REVERSES… in server/bias.ts). The same reader the
    // Structure SL uses.
    niftyCandles15: async (now: number) => {
      const kc: any = getKiteClient();
      if (!kc || !kc.access_token) return [];
      return (await candlesToday(kc, 256265, now, 15)).map((k: any) => ({ t: k.t, c: k.c }));
    },
    // One day's 15-minute candles, for scoring each note after the close
    // (EVERY NOTE IS SCORED… in server/bias.ts).
    niftyCandlesDay: async (date: string) => {
      const kc: any = getKiteClient();
      if (!kc || !kc.access_token) return [];
      const raw: any[] = (await kc.getHistoricalData(256265, '15minute', `${date} 09:15:00`, `${date} 15:30:00`)) || [];
      const open = Date.parse(`${date}T09:15:00+05:30`), close = Date.parse(`${date}T15:30:00+05:30`);
      return raw.map((r: any) => ({ t: new Date(r.date).getTime(), c: +r.close }))
        .filter((x) => x.t >= open && x.t + 15 * 60000 <= Math.min(close, Date.now()));
    },
  });

  // TELEGRAM SIGNAL AUTO-TRADER. Everything it does to an open position goes
  // through the same premium_exit_rules row, tick path and exit function as a
  // chart-armed stop — it only decides WHERE the stop is.
  // A full copy of the data folder, once, behind the PIN: taken before the server
  // is moved to another region (27 Nov 2026; see server/data_backup.ts). To be
  // taken out again in the release after the move.
  registerDataBackup(app, { dataDir: KITE_DATA_DIR, pinOk: signalPinOk, pinConfigured: () => !!process.env.SIGNALS_PIN });
  registerHLevelsFeed(app, { db, isTradingDay: (d: string) => !calIsNseHoliday(d) });
  registerSignalTrader(app, {
    db,
    broadcast,
    getKiteClient,
    getLatestTick,
    findOption: findNearestExpiryOption,
    refreshSubscriptions: () => pushTickerSubscriptions(),
    armRule: ({ tradingsymbol, exchange, qty, entry, sl, tp, token, tpOn }) => {
      try { db.prepare('DELETE FROM premium_exit_free WHERE tradingsymbol = ?').run(tradingsymbol); } catch (e) {}
      // TP leg OFF: these trades have no target exit; the ladder raises the stop.
      // trail_state NULL: the pullback engine must not book a half or move it.
      db.prepare(`INSERT INTO premium_exit_rules (tradingsymbol, exchange, side, qty, entry, sl, tp, status, attempts, last_ltp, detail, instrument_token, trail_state, created_at, updated_at, kite_user_id)
        VALUES (?, ?, 'BUY', ?, ?, ?, ?, 'ACTIVE', 0, NULL, 'Telegram signal', ?, NULL, ?, ?, ?)
        ON CONFLICT(tradingsymbol) DO UPDATE SET exchange=excluded.exchange, side='BUY', qty=excluded.qty,
          entry=excluded.entry, sl=excluded.sl, tp=excluded.tp, status='ACTIVE', attempts=0, detail='Telegram signal',
          instrument_token=excluded.instrument_token, trail_state=NULL, updated_at=excluded.updated_at,
          kite_user_id=excluded.kite_user_id`)
        .run(tradingsymbol, exchange, qty, entry, sl, tp, token, Date.now(), Date.now(), getKiteUserId());
      // TP leg: off for the classic ladder (no target exit); ON for channel trades
      // under the "double" rules, where tp is the 2 × entry target (4 Nov 2026).
      db.prepare('UPDATE premium_exit_rules SET sl_on = 1, tp_on = ? WHERE tradingsymbol = ?').run(tpOn ? 1 : 0, tradingsymbol);
      const row: any = db.prepare('SELECT * FROM premium_exit_rules WHERE tradingsymbol = ?').get(tradingsymbol);
      syncPremiumRuleInMemory(row);
      loadTrailState(row);                       // clears any trail state a chart default left behind
      pushTickerSubscriptions();
      console.log(`[signals] ARMED ${tradingsymbol} qty=${qty} entry=${entry} sl=${sl} ${tpOn ? `target ${tp} (TP leg on)` : '(TP leg off)'}`);
    },
    // The 2 × entry target leg of a Telegram trade, on or off (30 Nov 2026): off
    // while that trade's trailing SL is off, so nothing is sold at 2 × entry
    // until he sells it. The SL leg is not touched.
    setRuleTpOn: (tradingsymbol, on) => {
      const r = db.prepare("UPDATE premium_exit_rules SET tp_on = ?, updated_at = ? WHERE tradingsymbol = ? AND status = 'ACTIVE'").run(on ? 1 : 0, Date.now(), tradingsymbol);
      if (!r.changes) return;
      const row: any = db.prepare('SELECT * FROM premium_exit_rules WHERE tradingsymbol = ?').get(tradingsymbol);
      syncPremiumRuleInMemory(row);
      console.log(`[signals] ${tradingsymbol}: 2x target leg ${on ? 'ON' : 'OFF'}`);
    },
    setRuleSl: (tradingsymbol, sl) => {
      const r = db.prepare("UPDATE premium_exit_rules SET sl = ?, detail = ?, updated_at = ? WHERE tradingsymbol = ? AND status = 'ACTIVE'")
        .run(sl, `Telegram ladder: SL ${sl}`, Date.now(), tradingsymbol);
      if (!r.changes) return;
      for (const [tok, rule] of premiumRulesByToken) {
        if (rule.tradingsymbol === tradingsymbol) { rule.sl = sl; premiumRulesByToken.set(tok, rule); }
      }
    },
    ruleStatus: (tradingsymbol) => {
      const r: any = db.prepare('SELECT status FROM premium_exit_rules WHERE tradingsymbol = ?').get(tradingsymbol);
      return r ? String(r.status) : null;
    },
    exitPosition: async (tradingsymbol, reason) => {
      // Same as the app's own Exit (POST /api/exit-position): close, then disarm.
      const result = await closePositionBySymbol(tradingsymbol, reason);
      if (result.ok || result.alreadyClosed) {
        try {
          const prevRow: any = db.prepare('SELECT instrument_token FROM premium_exit_rules WHERE tradingsymbol=?').get(tradingsymbol);
          db.prepare("UPDATE premium_exit_rules SET status='CANCELLED', updated_at=? WHERE tradingsymbol=? AND status='ACTIVE'").run(Date.now(), tradingsymbol);
          syncPremiumRuleInMemory(null, prevRow?.instrument_token ? Number(prevRow.instrument_token) : null);
        } catch (e) {}
      }
      return result;
    },
    journalOpen: (o) => journalOpenTrade(o),
    // TP1 half-booking: the same capped partial exit the trailing engine uses.
    exitPartial: (tradingsymbol, qty, reason) => closePartialBySymbol(tradingsymbol, qty, reason),
    guardEntryBlock,
    // The 09:10 readiness message: today's real (not simulated) Kite session and
    // the NSE calendar's trading days.
    broker: () => activeBroker(),
    kiteLoggedInToday: () => {
      // On Dhan "logged in" means Dhan is set up; it logs itself in by TOTP.
      if (activeBroker() === 'dhan') return dhanConfigured();
      try {
        const row: any = db.prepare('SELECT access_token, token_date FROM kite_tokens ORDER BY id DESC LIMIT 1').get();
        return !!row && row.access_token !== 'simulated_session_token' && row.token_date === new Date().toISOString().split('T')[0];
      } catch (e) { return false; }
    },
    isTradingDay: (d) => !calIsNseHoliday(d),
  });
  // Price-age measurement (diagnostic only).
  try { registerLatencyDiag(app, express); } catch (e) { console.error('[latency] not registered', e); }
  // A line to Zerodha is kept open through market hours (server/kite_keepalive.ts):
  // one small read every 15 s, on a trading day, 9:00 AM to 3:35 PM India time.
  try {
    startKiteWarmer(() => getKiteClient(), () => {
      const d = new Date(Date.now() + 5.5 * 3600000); const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
      if (mins < 9 * 60 || mins > 15 * 60 + 35) return false;
      try { return isTradingDayIst(d.toISOString().slice(0, 10)); } catch (e) { return d.getUTCDay() !== 0 && d.getUTCDay() !== 6; }
    });
  } catch (e) { console.error('[keepalive] warmer not started', e); }
  // Golden-zone Swap-Sweep: WATCH-ONLY alerts and a live record (no orders).
  // ONLY TWO MARKET ALERTS (20 Nov 2026). Martin: "Remove all the alerts which are
  // currently getting a delivered. I just want a breaker block alert and Swap sweep
  // reversal indicator alert". The Golden Sweep and Expiry Skew pages keep working and
  // keep their own logs and lists; they no longer send to Telegram.
  const quietNotify = (who: string) => (t: string) => { console.log(`[${who}] (not sent: market alerts are off) ${String(t).replace(/\n/g, ' · ').slice(0, 200)}`); };
  try { registerGoldenSweep(app, { db, notify: quietNotify('golden-sweep') }); } catch (e) { console.error('[golden-sweep] not registered', e); }
  try { registerSetupAlerts(app, { db, getKiteClient, notify: (t: string) => signalNotify(t) }); } catch (e) { console.error('[setup-alerts] not registered', e); }
  // THE 3-SIGN BREAK CHECK (23 Dec 2026). Martin: "Ok build the 3 sign check". A third
  // market alert, by his own ask, and a paper record of every break of a 50-point NIFTY
  // level (server/break_check.ts has the five-year test it rests on, and why it is
  // paper only). It is handed the database, the option lookup and the alert road, and
  // nothing that can place or change an order.
  try {
    registerBreakCheck(app, {
      db, getKiteClient, pushAlert: pushSetupAlert, isTradingDay: (d: string) => isTradingDayIst(d), zerodha: () => activeBroker() === 'kite',
      findOption: (strike, type, today) => findNearestExpiryOption('NIFTY', strike, type, today),
    });
  } catch (e) { console.error('[break-check] not registered — the rest of the app is unaffected', e); }
  // EXPIRY SKEW (14 Nov 2026): Martin's own option-chain indicator, PRACTICE ONLY.
  // It is handed the database and the alert sender and nothing else — no order
  // function, no exit function — so it cannot trade even by mistake. See
  // server/expiry_skew.ts for why it is on test rather than live.
  try { registerExpirySkew(app, { db, notify: quietNotify('skew') }); } catch (e) { console.error('[skew] not registered — the rest of the app is unaffected', e); }
  // NIFTY futures feed recorder: keeps the feed so a footprint can be judged on
  // evidence. Records only; its own database file.
  try { registerFutRecorder(app); } catch (e) { console.error('[fut-rec] not registered — the rest of the app is unaffected', e); }
  // NIFTY 50 history for offline research (read-only index candles).
  try { registerResearchExport(app); } catch (e) { console.error('[research] export not registered', e); }
  // SECOND ACCOUNT (wife's Zerodha): follows the channel's calls with its own
  // login, tables and exits. Inert until FAMILY_KITE_API_KEY is set and her mode
  // is switched on. It reads prices from this app's feed and never touches
  // kite_tokens, premium_exit_rules or the journal.
  try {
    registerFamilyTrader(app, {
      db, getLatestTick, getMartinKite: getKiteClient, getMartinUserId: getKiteUserId,
      findOption: findNearestExpiryOption, refreshSubscriptions: () => pushTickerSubscriptions(),
    });
  } catch (e) { console.error('[family] failed to start — the rest of the app is unaffected', e); }
  // "Check bias" button: GET /api/bias (latest note) and POST /api/bias/run (fresh
  // note now). POST /api/bias stays with registerBias above (database storage).
  // The snapshot is built in-process (no HTTP hop) by the same function as
  // /api/market-snapshot. No key on these two: the app itself has no login, so a
  // key in the page would be public anyway — the router's 60 s cooldown, "no new
  // candle" reuse and daily cap (BIAS_DAILY_CAP, default 60) bound the cost.
  app.use(createBiasRouter({
    handlePost: false,
    auth: (_req: any, _res: any, next: any) => next(),
    // THE CARD'S REFRESH BUTTON (16 Dec 2026). Martin, with the card reading
    // "Bias note couldn't run — terminal's Zerodha (Kite) login not ready for
    // today": "I need a refresh button so that I can run it now." The morning
    // note is written once by a scheduled task; when that fails there was no
    // second chance from the app. The button asks this router for a fresh
    // read with store:true, and a read that came out ok is put in daily_bias
    // through the same validation as the scheduled note, so the card, the
    // alert, the history and the reversal rule all see it as today's note.
    storeNote: (note: any) => biasStore.store({
      date: note.date, generated_at: note.generated_at, status: note.status, bias: note.bias, confidence: note.confidence,
      headline: note.headline, summary: note.summary, levels: note.levels, gap: note.gap, factors: note.factors, us30: note.us30, error: note.error,
      model: note.model ?? null,
    }),
    getScheduled: () => getTodayBias(db),
    // The chart's bias button asks the AI chosen on the Today's bias card.
    ask: (q: any) => askBiasAi(effectiveBiasAi(db), q),
    getSnapshot: async () => (await buildMarketSnapshot({
      kc: getKiteClient(), getGift: getGiftNiftyInstrument, getNfo: getNfoInstruments, nowMs: Date.now(),
    })).body,
  }));

  // Which AI writes the bias (the card's dropdown), and the 9:32 morning note
  // written by it (16 Dec 2026, server/bias_ai.ts and server/bias_morning.ts).
  registerBiasAi(app, db, express.json({ limit: '10kb' }));
  registerMorningBias(app, {
    db,
    store: biasStore.store,
    getSnapshot: async () => (await buildMarketSnapshot({
      kc: getKiteClient(), getGift: getGiftNiftyInstrument, getNfo: getNfoInstruments, nowMs: Date.now(),
    })).body,
  });

  // Gap Risk Gauge: pre-close estimate of EXPECTED OVERNIGHT MAGNITUDE (not direction).
  // Combines India VIX with the nearest-expiry ATM straddle (the option market's own
  // expected-move number). Direction is deliberately not predicted.
  app.get('/api/gap-risk', async (req, res) => {
    try {
      const chain = latestChainData;
      let spot: number | null = chain?.spot ?? (latestSpot || null);
      let atmStrike: number | null = null;
      let straddle: number | null = null;
      let impliedMovePct: number | null = null;
      let expiry: string | null = chain?.expiryDate ?? null;

      if (chain && Array.isArray(chain.strikes) && chain.strikes.length && spot) {
        // ATM = strike nearest to spot
        atmStrike = chain.strikes.reduce((best: number, s: number) =>
          Math.abs(s - (spot as number)) < Math.abs(best - (spot as number)) ? s : best, chain.strikes[0]);
        const ce = chain.ceData?.[atmStrike as number];
        const pe = chain.peData?.[atmStrike as number];
        const ceLtp = (ce && ce.ltp > 0) ? ce.ltp : 0;
        const peLtp = (pe && pe.ltp > 0) ? pe.ltp : 0;
        if (ceLtp > 0 && peLtp > 0) {
          straddle = +(ceLtp + peLtp).toFixed(2);
          impliedMovePct = +((straddle / (spot as number)) * 100).toFixed(3);
        }
      }

      // India VIX (live quote via Kite, if logged in)
      let vix: number | null = null;
      try {
        const kc = getKiteClient();
        // @ts-ignore
        if (kc && kc.access_token) {
          const q = await kc.getQuote(['NSE:INDIA VIX']);
          const v = q?.['NSE:INDIA VIX']?.last_price;
          if (typeof v === 'number' && v > 0) vix = +v.toFixed(2);
        }
      } catch (e) { /* VIX optional */ }

      return res.json({ success: true, spot, atmStrike, straddle, impliedMovePct, expiry, vix, asOf: Date.now() });
    } catch (e: any) {
      console.error('[gap-risk]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Premium responsiveness: realized ₹/point vs theoretical delta + intraday IV trend
  app.get('/api/premium-pulse', async (req, res) => {
    try {
      const side = String(req.query.side) === 'PE' ? 'PE' : 'CE';
      const w = parseInt(String(req.query.window));
      const result = await getPremiumPulse(latestChainData, { side, window: isNaN(w) ? undefined : w });
      return res.json(result);
    } catch (e: any) {
      console.error('[premium-pulse]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Premium Pulse direction lean: CE vs PE premium behaviour → bullish/bearish bias
  app.get('/api/premium-pulse/bias', async (req, res) => {
    try {
      const result = await getPremiumPulseBias(latestChainData);
      return res.json(result);
    } catch (e: any) {
      console.error('[premium-pulse/bias]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // AI Market Read: Claude synthesises the already-computed indicators into a plain-English
  // read (bias label + reasoning + risks). Commentary only — never a trade signal. Requires
  // ANTHROPIC_API_KEY in the environment (set it in Railway). Uses Node's built-in fetch.
  app.post('/api/ai-read', express.json({ limit: '256kb' }), async (req, res) => {
    try {
      const key = process.env.ANTHROPIC_API_KEY;
      if (!key) {
        return res.status(503).json({ success: false, error: 'AI read not configured — add ANTHROPIC_API_KEY in your Railway variables.' });
      }
      const snapshot = req.body?.snapshot;
      if (!snapshot || typeof snapshot !== 'object') {
        return res.status(400).json({ success: false, error: 'No market snapshot provided.' });
      }
      // Whitelist models so the client can't request arbitrary ones.
      const requested = String(req.body?.model || '');
      const model = requested === 'claude-haiku-4-5' ? 'claude-haiku-4-5' : 'claude-sonnet-4-6';

      const system = [
        'You are a markets analyst embedded in a NIFTY options trading dashboard.',
        'You are given a snapshot of ALREADY-COMPUTED indicators (RSI, ADX, VWAP/EMA, recent candles, the OI chain with CE/PE buildup, and a premium-pulse bias). Your job is to INTERPRET and SYNTHESISE them into one coherent read.',
        'Hard rules:',
        '- Do NOT predict a price target or future price. Do NOT give buy/sell/entry/exit instructions, position sizing, or anything that reads as a trade recommendation. This is commentary, not financial advice.',
        '- Stay strictly grounded in the numbers provided. If the data is thin or conflicting, say so and lean towards NEUTRAL / low confidence.',
        '- Be concise and concrete. Tie every point to a specific value in the snapshot.',
        'Respond with ONLY a JSON object (no markdown, no backticks, no preamble) with exactly these keys:',
        '{"bias": one of "BULLISH"|"MILD BULLISH"|"NEUTRAL"|"MILD BEARISH"|"BEARISH", "confidence": one of "low"|"medium"|"high", "summary": a single plain-English sentence, "reasoning": array of 2-4 short strings, "risks": array of 1-3 short strings describing what would invalidate this read or what to watch}.',
      ].join('\n');

      const userContent = 'Current market snapshot (NIFTY options):\n\n' + JSON.stringify(snapshot) + '\n\nReturn the JSON read now.';

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 30000);
      let apiResp: any;
      try {
        apiResp = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 700,
            system,
            messages: [{ role: 'user', content: userContent }],
          }),
          signal: ac.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!apiResp.ok) {
        const detail = await apiResp.text().catch(() => '');
        console.error('[ai-read] provider error', apiResp.status, detail.slice(0, 500));
        const msg = apiResp.status === 401
          ? 'AI provider rejected the API key (check ANTHROPIC_API_KEY).'
          : `AI provider error (${apiResp.status}).`;
        return res.status(502).json({ success: false, error: msg });
      }

      const data: any = await apiResp.json();
      const text = (data?.content || [])
        .filter((b: any) => b?.type === 'text')
        .map((b: any) => b.text)
        .join('\n')
        .trim();

      let parsed: any = null;
      try {
        parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
      } catch { /* fall through to raw */ }

      if (parsed && typeof parsed === 'object') {
        return res.json({ success: true, ...parsed, asOf: Date.now(), model });
      }
      return res.json({ success: true, raw: text, asOf: Date.now(), model });
    } catch (e: any) {
      const aborted = e?.name === 'AbortError';
      console.error('[ai-read]', e);
      return res.status(aborted ? 504 : 500).json({ success: false, error: aborted ? 'AI read timed out.' : (e?.message || String(e)) });
    }
  });

  // Gamma blast monitor: expiry-day convexity + directional catalyst
  app.get('/api/gamma-blast', async (req, res) => {
    try {
      const mp = parseFloat(String(req.query.movePct));
      const result = await getGammaBlast(latestChainData, { movePct: isNaN(mp) ? undefined : mp });
      return res.json(result);
    } catch (e: any) {
      console.error('[gamma-blast]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // Option value: decompose premium into intrinsic + time value across strikes around ATM
  app.get('/api/option-value', (req, res) => {
    try {
      const chain = latestChainData;
      if (!chain || !chain.spot || !Array.isArray(chain.strikes) || !chain.strikes.length) {
        return res.json({ success: false, error: 'Option chain not loaded yet (needs Kite login + market hours).' });
      }
      const spot: number = chain.spot;
      const strikes: number[] = [...chain.strikes].sort((a: number, b: number) => a - b);
      const atm = strikes.reduce((b, s) => (Math.abs(s - spot) < Math.abs(b - spot) ? s : b), strikes[0]);
      const ai = strikes.indexOf(atm);
      const step = ai + 1 < strikes.length ? strikes[ai + 1] - atm : (ai > 0 ? atm - strikes[ai - 1] : 50);
      const moneyness = (type: 'CE' | 'PE', strike: number) => {
        if (strike === atm) return 'ATM';
        if (type === 'CE') return spot > strike ? 'ITM' : 'OTM';
        return strike > spot ? 'ITM' : 'OTM';
      };
      // Time to expiry in years (NIFTY options expire 15:40 IST = 10:10 UTC, CAS era)
      const r = 0.065;
      let T = 0;
      if (chain.expiryDate) {
        const exp = new Date(chain.expiryDate);
        const expMs = Date.UTC(exp.getUTCFullYear(), exp.getUTCMonth(), exp.getUTCDate(), 10, 10, 0);
        T = Math.max((expMs - Date.now()) / (365 * 24 * 3600 * 1000), 0.5 / (365 * 24));
      }
      const side = (ltp: any, intrinsic: number, type: 'CE' | 'PE', strike: number) => {
        if (ltp == null || ltp <= 0) return null;
        const tv = Math.max(0, ltp - intrinsic);
        const { iv, delta } = T > 0 ? ivAndDelta(type, spot, strike, T, r, ltp) : { iv: null, delta: null };
        return {
          ltp: +ltp.toFixed(2), intrinsic: +intrinsic.toFixed(2), timeValue: +tv.toFixed(2),
          tvPct: +((tv / ltp) * 100).toFixed(0), moneyness: moneyness(type, strike),
          iv: iv != null ? +(iv * 100).toFixed(1) : null,
          delta: delta != null ? +delta.toFixed(2) : null,
        };
      };
      const rows = strikes.filter((s) => Math.abs(s - atm) <= 3 * step).map((strike) => ({
        strike,
        atm: strike === atm,
        ce: side(chain.ceData?.[strike]?.ltp, Math.max(0, spot - strike), 'CE', strike),
        pe: side(chain.peData?.[strike]?.ltp, Math.max(0, strike - spot), 'PE', strike),
      }));
      return res.json({ success: true, spot: +spot.toFixed(2), atmStrike: atm, step, expiry: chain.expiryDate ?? null, rows, asOf: Date.now() });
    } catch (e: any) {
      console.error('[option-value]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // RSI zone-oscillator strategy backtest (signal tested on the NIFTY index, in points).
  app.get('/api/backtest/rsi', async (req, res) => {
    try {
      const q = req.query;
      const num = (v: any, d: number) => { const n = parseFloat(String(v)); return isNaN(n) ? d : n; };
      const result = await runRsiBacktest({
        days: num(q.days, 60),
        rsiPeriod: num(q.rsiPeriod, 14),
        obLow: num(q.obLow, 60), obHigh: num(q.obHigh, 65),
        osLow: num(q.osLow, 38), osHigh: num(q.osHigh, 40),
        deepOb: num(q.deepOb, 70), deepOs: num(q.deepOs, 30),
        useStop: q.useStop === 'true' || q.useStop === '1',
        slMode: typeof q.slMode === 'string' ? q.slMode : undefined,
        timeframe: typeof q.timeframe === 'string' ? q.timeframe : undefined,
        useDivergence: q.useDiv === 'true' || q.useDiv === '1',
        divWindow: num(q.divWindow, 7),
        noEntryAfter: typeof q.noEntryAfter === 'string' ? q.noEntryAfter : '',
        exitAtCutoff: q.exitAtCutoff === 'true' || q.exitAtCutoff === '1',
      });
      return res.json(result);
    } catch (e: any) {
      console.error('[backtest/rsi]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // LIVE: current index signal + ATM CE/PE RSI confirmation
  app.get('/api/signal/live', async (req, res) => {
    try {
      const t = parseFloat(String(req.query.threshold));
      const result = await getLiveSignal(isNaN(t) ? 40 : t);
      return res.json(result);
    } catch (e: any) {
      console.error('[signal/live]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // LIVE ALERT: crossover + RSI divergence (≤W candles) on the latest closed 5-min candle
  app.get('/api/signal/alert', async (req, res) => {
    try {
      const dw = parseInt(String(req.query.divWindow));
      const result = await getAlertSignal({ divWindow: isNaN(dw) ? 5 : dw });
      return res.json(result);
    } catch (e: any) {
      console.error('[signal/alert]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  // BACKTEST (recent window): index signal + option-RSI confirmation + real option P&L
  app.get('/api/backtest/rsi-option', async (req, res) => {
    try {
      const q = req.query;
      const num = (v: any, d: number) => { const n = parseFloat(String(v)); return isNaN(n) ? d : n; };
      const result = await runOptionConfirmBacktest({
        optionDays: num(q.optionDays, 12),
        deepOb: num(q.deepOb, 70), deepOs: num(q.deepOs, 30),
        threshold: num(q.threshold, 40),
        useStop: q.useStop === 'true' || q.useStop === '1',
        slMode: typeof q.slMode === 'string' ? q.slMode : undefined,
        timeframe: typeof q.timeframe === 'string' ? q.timeframe : undefined,
        useDivergence: q.useDiv === 'true' || q.useDiv === '1',
        divWindow: num(q.divWindow, 7),
        noEntryAfter: typeof q.noEntryAfter === 'string' ? q.noEntryAfter : '',
        exitAtCutoff: q.exitAtCutoff === 'true' || q.exitAtCutoff === '1',
        requireOptionRsi: q.reqOptRsi !== 'false' && q.reqOptRsi !== '0',
      });
      return res.json(result);
    } catch (e: any) {
      console.error('[backtest/rsi-option]', e);
      return res.status(500).json({ success: false, error: e?.message || String(e) });
    }
  });

  app.get('/api/historical-analytics', async (req, res) => {
    const data = await getHistoricalAnalytics();
    res.json(data);
  });

  app.get('/api/quant-engine', async (req, res) => {
    // Generate deterministic quant engine signals based on current analytics
    const rsi = latestAnalytics?.rsi ?? 52;
    const trend = latestAnalytics?.priceBias ?? "up";
    const pcr = latestAnalytics?.pcr ?? 1.05;
    
    // Calculate ATM IV based percentile
    const curIv = latestAnalytics?.atmIv ?? 14.2;
    const ivPercentile = Math.max(10, Math.min(95, parseFloat((((curIv - 10) / 10) * 100).toFixed(1)))) || 55.4;

    // FII factor: only included when REAL NSE data is available. When the fetch
    // fails or returns UNAVAILABLE, pass null — evaluateQuantSignals skips the
    // FII rules entirely rather than scoring a fabricated default ratio.
    let fiiLongRatio: number | null = null;
    try {
      const fiiResult = await getFiiData();
      if (fiiResult && fiiResult.status === "SUCCESS" && fiiResult.data && typeof fiiResult.data.fiiLongRatio === 'number') {
        fiiLongRatio = fiiResult.data.fiiLongRatio;
      }
    } catch (e) {}

    const inputs = { rsi, trend, pcr, ivPercentile, fiiLongRatio };
    const signals = evaluateQuantSignals(inputs);
    res.json(signals);
  });

  app.post('/api/generate-game-plan', express.json(), async (req, res) => {
    try {
      const { alerts } = req.body;
      if (!alerts || !Array.isArray(alerts)) {
        return res.status(400).json({ error: "Invalid alerts array" });
      }
      const plan = await generateGamePlan(alerts);
      res.json({ gamePlan: plan });
    } catch (err: any) {
      console.error("Error generating game plan:", err);
      res.status(500).json({ error: err.message || "Internal server error" });
    }
  });

  // ---- H-levels journal (manual daily entry; analysis comes later) ----
  app.post('/api/h-levels', express.json(), (req, res) => {
    try {
      const { date, levels, note } = req.body || {};
      const d = String(date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ ok: false, error: 'date must be YYYY-MM-DD' });
      // Never journal non-trading days: weekends + listed NSE holidays.
      const wd = new Date(d + 'T00:00:00Z').getUTCDay();
      if (wd === 0 || wd === 6) return res.json({ ok: false, skipped: true, error: 'weekend — market closed, not journaled' });
      if (calIsNseHoliday(d)) return res.json({ ok: false, skipped: true, error: `${holidayName(d) || 'NSE holiday'} — market closed, not journaled` });
      const arr = Array.isArray(levels) ? levels.map(Number).filter((v: number) => isFinite(v)) : [];
      if (!arr.length) return res.status(400).json({ ok: false, error: 'levels must be a non-empty number array' });
      // Symbol defaults to NIFTY so anything older that omits it keeps working.
      const sym = String((req.body && req.body.symbol) || 'NIFTY').toUpperCase().trim() || 'NIFTY';
      db.prepare(`INSERT INTO h_levels_v2 (symbol, date, levels, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, date) DO UPDATE SET levels = excluded.levels, note = excluded.note, updated_at = excluded.updated_at`)
        .run(sym, d, JSON.stringify(arr), String(note || ''), Date.now(), Date.now());
      res.json({ ok: true, symbol: sym, date: d, count: arr.length });
    } catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
  });
  app.get('/api/h-levels', (req, res) => {
    try {
      const limit = Math.min(500, parseInt(String(req.query.limit || '200'), 10) || 200);
      const symQ = req.query.symbol ? String(req.query.symbol).toUpperCase().trim() : null;
      const rows = ((symQ
        ? db.prepare('SELECT * FROM h_levels_v2 WHERE symbol = ? ORDER BY date DESC LIMIT ?').all(symQ, limit)
        : db.prepare('SELECT * FROM h_levels_v2 ORDER BY date DESC LIMIT ?').all(limit)) as any[])
        .map(r => ({ date: r.date, levels: JSON.parse(r.levels), note: r.note || '' }));
      res.json({ rows });
    } catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
  });
  app.delete('/api/h-levels/:date', (req, res) => {
    try {
      const sym = String((req.query.symbol as string) || 'NIFTY').toUpperCase().trim();
      db.prepare('DELETE FROM h_levels_v2 WHERE symbol = ? AND date = ?').run(sym, String(req.params.date));
      res.json({ ok: true, symbol: sym });
    }
    catch (e: any) { res.status(500).json({ ok: false, error: e?.message || String(e) }); }
  });

  app.get('/api/fii-cash', async (_req, res) => {
    try { res.json(await getCashFiiDii()); }
    catch (e: any) { res.status(500).json({ unavailable: true, error: e?.message || String(e) }); }
  });

  // Kept by the service and read again behind the answer (see THE PARTICIPANT OI
  // FIGURES ARE KEPT in server/fii_service.ts); read once now, as the server starts.
  warmFiiData();
  // The home page's futures heatmap (server/futures_heatmap.ts): every stock
  // future of an expiry, with the day's change and OI change, and which index
  // and sector chips each belongs to. Kept 5 s; the member lists are read now.
  warmHeatmapMembers();
  app.get('/api/futures-heatmap', async (req, res) => {
    try {
      const exp = typeof req.query.expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.expiry) ? req.query.expiry : undefined;
      res.json(await getFuturesHeatmap(exp));
    } catch (e: any) {
      res.json({ ok: false, error: e?.message || 'Futures heatmap unavailable', expiries: [], expiry: null, index: [], sector: [], rows: [], asOf: Date.now(), oiBase: null });
    }
  });
  app.get('/api/fii-dii', async (req, res) => {
    const fiiData = await getFiiData();
    res.json(fiiData);
  });

  app.get('/api/reports', async (req, res) => {
    try {
      const reportData = await getKiteReportData();
      res.json(reportData);
    } catch (err: any) {
      console.error("Error in GET /api/reports:", err);
      res.status(500).json({ error: "Failed to fetch option report book data" });
    }
  });

  app.post('/api/orders', express.json(), async (req, res) => {
    marginsTouched(); res.on('finish', marginsTouched);      // the funds change with it: see /api/margins
    // HOW LONG AN ORDER TAKES, STEP BY STEP (27 Nov 2026). Martin: "Also can you
    // make the order placement like entry and exit much more quicker compared to
    // Zerodha's own kite app where it places order instantly". Before anything
    // is changed in this path it is measured: one line per order in the log,
    // with the time each step took (the guard's check, the price lookup when
    // the phone sent none, the broker's own placeOrder call) and the total.
    // Timing only: nothing about what is sent, or when, is different.
    const tOrder = Date.now(); const steps: string[] = [];
    const lap = (name: string, from: number) => { steps.push(`${name} ${Date.now() - from}ms`); };
    res.on('finish', () => { try { console.log(`[order-timing] ${String(req.body?.action || '')} ${String(req.body?.tradingsymbol || '')}: ${steps.join(', ') || 'no broker call'} | total ${Date.now() - tOrder}ms | status ${res.statusCode}`); } catch (e) {} });
    try {
      const { 
        action, // BUY/SELL
        tradingsymbol,
        exchange,
        quantity,
        product, // MIS/NRML
        price,
        test_mode // boolean flag for testing
      } = req.body;
      const order_type = req.body.order_type || req.body.orderType || 'MARKET';

      if (!tradingsymbol || !quantity) {
        return res.status(400).json({ success: false, error: "Missing tradingsymbol or quantity" });
      }

      // TRADE GUARD (11 Nov 2026, server/trade_guard.ts). Only an OPENING order —
      // the ticket and Quick Trade send journal:true; Exit All and every exit path
      // do not — and only a real one (test mode places nothing). Exits are never
      // checked, so the guard can never trap him in a position.
      if (req.body?.journal === true && !test_mode) {
        const tG = Date.now();
        const g = await guardEntryBlock();
        lap('guard', tG);
        if (g) return res.status(403).json({ success: false, guard: true, error: g });
      }

      // Kite Connect rejects plain MARKET orders ("Market orders without market
      // protection are not allowed via API"). So we ALWAYS submit a LIMIT order,
      // priced at the live price with a small buffer (above market for a BUY,
      // below for a SELL) so it fills almost immediately, rounded to the NSE
      // option tick size of 0.05 which Kite also requires.
      const incomingType = String(order_type || "MARKET").toUpperCase();
      const isBuy = String(action).toUpperCase() === "BUY";
      const fullSymbol = `${exchange || "NFO"}:${tradingsymbol}`;

      // Base price: use the price the client sent if valid, otherwise fetch the
      // current live price from Kite so the user never has to type one.
      let basePrice = parseFloat(price);
      if (!basePrice || isNaN(basePrice) || basePrice <= 0) {
        try {
          const quoteClient = getKiteClient();
          // @ts-ignore
          if (quoteClient && quoteClient.access_token) {
            const tQ = Date.now();
            const q = await quoteClient.getQuote([fullSymbol]);
            lap('quote', tQ);
            basePrice = q?.[fullSymbol]?.last_price;
          }
        } catch (e) {
          console.error(`[Order API] Failed to fetch live price for ${fullSymbol}:`, e);
        }
      }

      if (!basePrice || isNaN(basePrice) || basePrice <= 0) {
        return res.status(400).json({ success: false, error: "Could not determine a live price to place the order. Please try again." });
      }

      // Explicit LIMIT order: use the user's price as-is. MARKET: buffer it 0.5%.
      const buffer = incomingType === "LIMIT" ? 1 : (isBuy ? 1.005 : 0.995);
      const limitPrice = parseFloat((Math.round((basePrice * buffer) / 0.05) * 0.05).toFixed(2));

      const payloadObj: any = {
        exchange: exchange || "NFO",
        tradingsymbol: tradingsymbol,
        transaction_type: action,
        quantity: parseInt(quantity, 10),
        product: product || "MIS",
        order_type: "LIMIT",
        price: limitPrice,
        validity: "DAY"
      };

      console.log(`[Order API] POST /api/orders request payload:`, JSON.stringify(req.body));
      console.log(`[Order API] Built Kite place_order payload:`, JSON.stringify(payloadObj));

      // Trade-journal entry capture (Phase 1). Only when the client explicitly flags this as an
      // opening trade (`journal: true`), so closing orders (e.g. "Exit All") are never mis-recorded
      // as new entries. Fully isolated in try/catch so it can never affect order placement.
      const recordJournalEntry = (simulated: boolean, testMode: boolean) => {
        try {
          if (!req.body || !req.body.journal) return;
          const ctx = req.body.context || {};
          const sym = String(tradingsymbol);
          const ot = ctx.optionType || (sym.endsWith('PE') ? 'PE' : sym.endsWith('CE') ? 'CE' : undefined);
          journalOpenTrade({
            tradingsymbol, exchange, side: action, qty: parseInt(String(quantity), 10), product,
            entryPrice: basePrice, entrySpot: (typeof ctx.spot === 'number' ? ctx.spot : latestSpot),
            optionType: ot, strike: (typeof ctx.strike === 'number' ? ctx.strike : undefined),
            context: ctx, testMode, simulated,
          });
        } catch (e) { console.error('[Journal] entry capture failed', e); }
      };

      if (test_mode) {
        const testResponse = {
          success: true,
          simulated: false,
          test_mode: true,
          message: "Test mode: Payload built successfully but not submitted to Kite.",
          orderId: "TEST-ORDER-ID",
          kitePayload: payloadObj,
          exchange_order_id: null,
          status: 'TEST_SUCCESS'
        };
        console.log(`[Order API] POST /api/orders response payload:`, JSON.stringify(testResponse));
        recordJournalEntry(false, true);
        return res.json(testResponse);
      }

      const kc = getKiteClient();
      // @ts-ignore
      if (kc && kc.access_token) {
        try {
          const tP = Date.now();
          let orderResponse: any;
          try { orderResponse = await kc.placeOrder("regular", payloadObj); } finally { lap('placeOrder', tP); }
          
          let orderId = typeof orderResponse === 'string' ? orderResponse : (orderResponse as any).order_id;
          let exchangeOrderId = typeof orderResponse === 'object' ? (orderResponse as any).exchange_order_id : null;
          let status = typeof orderResponse === 'object' ? (orderResponse as any).status : 'SUCCESS';

          const responsePayload = { 
            success: true, 
            orderId, 
            exchange_order_id: exchangeOrderId,
            status,
            rawResponse: orderResponse,
            message: `Placed order ${orderId} successfully on ${activeBroker() === 'dhan' ? 'Dhan' : 'Kite'}.` 
          };
          console.log(`[Order API] POST /api/orders success response:`, JSON.stringify(responsePayload));
          recordJournalEntry(false, false);
          return res.json(responsePayload);
        } catch (kiteErr: any) {
          console.error("[Order API] Kite error placing order:", kiteErr);
          
          const errMsg = kiteErr.message || "";
          // Check if this is an IP restriction, permission exception, or other blocking error
          const isIPPermissionError = errMsg.includes("No IPs configured") || 
                                      errMsg.includes("PermissionException") || 
                                      (kiteErr.status === "error" && kiteErr.error_type === "PermissionException") ||
                                      (kiteErr.kiteDetails && kiteErr.kiteDetails.error_type === "PermissionException");
          
          const isMarketClosed = errMsg.includes("closed") || errMsg.includes("Market is closed");
          
          let serverIp = "unknown";
          try {
            const ipRes = await fetch("https://api.ipify.org?format=json");
            const ipObj = await ipRes.json() as any;
            if (ipObj && ipObj.ip) {
              serverIp = ipObj.ip;
            }
          } catch (ipErr) {
            console.warn("Could not fetch server public IP:", ipErr);
          }

          let enhancedError = errMsg;
          if (isIPPermissionError) {
            enhancedError = `No IPs configured: Please whitelist this server's public IP (${serverIp}) in your Kite Developer Console to place real trades. (Detail: ${errMsg})`;
          } else if (isMarketClosed) {
            enhancedError = `Market Closed: Could not place order on exchange. (Detail: ${errMsg})`;
          }

          const responsePayload = {
            success: false,
            error: enhancedError,
            publicIp: serverIp,
            message: enhancedError
          };
          console.log(`[Order API] POST /api/orders failed:`, JSON.stringify(responsePayload));
          return res.status(400).json(responsePayload);
        }
      } else {
        // Simulated execution
        const orderId = "SIM-ORD-" + Math.floor(100000 + Math.random() * 900000);
        const responsePayload = { 
          success: true, 
          orderId, 
          simulated: true,
          exchange_order_id: null,
          status: 'SIMULATED',
          message: `Order for ${quantity} qty of ${tradingsymbol} (${action}) placed successfully (Simulated mode).`
        };
        console.log(`[Order API] POST /api/orders response payload:`, JSON.stringify(responsePayload));
        recordJournalEntry(true, false);
        return res.json(responsePayload);
      }
    } catch (err: any) {
      console.error("[Order API] Error processing order request:", err);
      const errorResponse = { success: false, error: err.message || "Failed to process order" };
      console.log(`[Order API] POST /api/orders catch error response:`, JSON.stringify(errorResponse));
      res.status(500).json(errorResponse);
    }
  });

  app.get('/api/auth/status', (req, res) => {
    // On Dhan the app is connected whenever Dhan's login works (automatic TOTP).
    if (activeBroker() === 'dhan') return res.json({ status: dhanConfigured() ? 'connected' : 'disconnected', simulated: false, broker: 'dhan' });
    try {
      const row = db.prepare('SELECT * FROM kite_tokens ORDER BY id DESC LIMIT 1').get() as any;
      if (row) {
        if (row.access_token === 'simulated_session_token') {
          return res.json({ status: 'connected', simulated: true });
        }
        const today = new Date().toISOString().split('T')[0];
        if (row.token_date === today) {
          return res.json({ status: 'connected', simulated: false });
        }
      }
      return res.json({ status: 'disconnected', loginUrl: getKiteLoginUrl() });
    } catch (e: any) {
      console.error("Error reading auth status:", e);
      return res.json({ status: 'disconnected', error: e.message, loginUrl: getKiteLoginUrl() });
    }
  });

  // ONE READ OF THE FUNDS FOR EVERYONE ASKING AT ONCE (18 Nov 2026). Every chart
  // on screen asks for the funds every 15 s — two on the desktop's split view,
  // and the journal's funds screen besides — and each ask was its own request
  // to Zerodha. The answer is kept for MARGINS_SHARE_MS and a read on its way
  // is waited for, so asks that land together cost one. An order placed or a
  // position closed through this app makes the kept answer old at once
  // (marginsTouched), so the funds read after a trade are never the funds from
  // before it. This is what lets /api/margins off the app's frequency warning
  // (SERVER_CACHED_ENDPOINTS in src/lib/apiInterceptor.ts names it).
  app.get('/api/margins', async (req, res) => {
    try {
      const kc = getKiteClient();
      // @ts-ignore
      if (kc && kc.access_token) {
        if (marginsKept && marginsKept.at > marginsTouchedAt && Date.now() - marginsKept.at < MARGINS_SHARE_MS) return res.json(marginsKept.body);
        const startedAt = Date.now();
        if (!marginsInFlight) marginsInFlight = Promise.resolve(kc.getMargins()).finally(() => { marginsInFlight = null; });
        const margins: any = await marginsInFlight;
        const balance = margins?.equity?.net ?? margins?.equity?.available?.cash ?? 0;
        const body = {
          success: true,
          live: true,
          balance: typeof balance === 'string' ? parseFloat(balance) : balance,
          margins
        };
        // Kept as of when the read was ASKED for: a read that began before an
        // order went in is older than the order however late it answers.
        marginsKept = { at: startedAt, body };
        return res.json(body);
      }
      return res.json({
        success: true,
        live: false,
        balance: 150000.00
      });
    } catch (err: any) {
      console.error("Error fetching Kite margins:", err);
      return res.status(500).json({
        success: false,
        error: err.message || "Failed to fetch margins",
        live: false
      });
    }
  });

  app.post('/api/instruments/refresh', async (req, res) => {
    try {
      clearInstrumentsCache();
      // rebuild/refetch latest option lookup table immediately
      await refreshData();
      return res.json({
        success: true,
        message: "Latest Kite instruments list refetched and rebuilt successfully."
      });
    } catch (err: any) {
      console.error("Error refreshing instruments:", err);
      return res.status(500).json({
        success: false,
        error: err.message || "Failed to refresh instruments"
      });
    }
  });

  app.get('/api/diagnostics/kite', (req, res) => {
    try {
      const apiKey = process.env.KITE_API_KEY;
      let hasAccessToken = false;
      try {
        const today = new Date().toISOString().split('T')[0];
        const row = db.prepare('SELECT access_token FROM kite_tokens WHERE token_date = ? ORDER BY id DESC LIMIT 1').get(today) as any;
        if (row && row.access_token) {
          hasAccessToken = true;
        }
      } catch (e) {}

      res.json({
        kiteApiKeysConfigured: !!apiKey,
        kiteAccessTokenPresent: hasAccessToken
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/orders/margins', express.json(), async (req, res) => {
    try {
      console.log("[Margin API Backend] Step 3: Backend receives request:", JSON.stringify(req.body));
      
      const client = getKiteClient();
      if (!client) {
        return res.status(500).json({ success: false, statusCode: 500, error: 'Kite Client failed to initialize', responseBody: null });
      }
      
      const orderParams = req.body;
      const params = [{
        exchange: orderParams.exchange || 'NFO',
        tradingsymbol: orderParams.tradingsymbol,
        transaction_type: orderParams.transaction_type,
        variety: orderParams.variety || 'regular',
        product: orderParams.product,
        order_type: orderParams.order_type,
        quantity: typeof orderParams.quantity === 'number' ? orderParams.quantity : parseInt(orderParams.quantity, 10),
        price: orderParams.price ? parseFloat(orderParams.price) : 0,
        trigger_price: orderParams.trigger_price ? parseFloat(orderParams.trigger_price) : 0,
      }];

      console.log("[Margin API Backend] Step 4: Backend calls Kite Margin API with payload:", JSON.stringify(params));
      
      const margins = await client.orderMargins(params);
      
      console.log("[Margin API Backend] Step 5: Kite response received:", JSON.stringify(margins));
      
      if (margins && margins.length > 0) {
        return res.json({ success: true, statusCode: 200, error: null, responseBody: margins[0] });
      } else {
        return res.status(500).json({ success: false, statusCode: 500, error: 'Empty response from Kite', responseBody: null });
      }
    } catch (err: any) {
      console.error("[Margin API] Error fetching margin:", err.message);
      let statusCode = 500;
      if (err.status) statusCode = err.status;
      else if (err.message?.includes('403') || err.message?.includes('Token is invalid')) statusCode = 403;
      else if (err.message?.includes('401')) statusCode = 401;
      else if (err.message?.includes('429')) statusCode = 429;
      
      return res.status(statusCode).json({ 
        success: false, 
        statusCode, 
        error: err.message || 'Failed to fetch margin', 
        responseBody: null 
      });
    }
  });



  app.get('/api/auth/callback', async (req, res) => {
    try {
      const { request_token } = req.query;
      if (typeof request_token === 'string') {
        const token = await generateSession(request_token);
        if (token) {
          connectTicker();
          return res.redirect('/kite-login?status=success');
        }
      }
      return res.redirect('/kite-login?status=error&message=No+token+received');
    } catch (err: any) {
      console.error("Error in GET /api/auth/callback:", err);
      return res.redirect(`/kite-login?status=error&message=${encodeURIComponent(err.message || "Failed to authenticate with Zerodha Kite API")}`);
    }
  });

  app.post('/api/auth/manual', express.json(), async (req, res) => {
    try {
      const { request_token } = req.body;
      if (!request_token || typeof request_token !== 'string') {
        return res.status(400).json({ success: false, error: "Request token is missing or invalid" });
      }
      
      const token = await generateSession(request_token);
      if (token) {
        connectTicker();
        return res.json({ success: true });
      } else {
        return res.status(400).json({ success: false, error: "Kite returned an empty session. Please verify your API key and secret are correct and valid." });
      }
    } catch (err: any) {
      console.error("Error in POST /api/auth/manual:", err);
      return res.status(400).json({ success: false, error: err.message || "Failed to authenticate with Zerodha Kite." });
    }
  });

  app.post('/api/auth/simulate', (req, res) => {
    try {
      const today = new Date().toISOString().split('T')[0];
      // Clean up previous tokens
      db.prepare('DELETE FROM kite_tokens').run();
      db.prepare('INSERT INTO kite_tokens (access_token, token_date) VALUES (?, ?)').run('simulated_session_token', today);
      res.json({ success: true, message: "Simulated sandbox session activated." });
    } catch (err: any) {
      console.error("Error activating simulation:", err);
      res.status(500).json({ error: err.message || "Failed to activate simulated session" });
    }
  });

  app.post('/api/auth/disconnect', (req, res) => {
    try {
      db.prepare('DELETE FROM kite_tokens').run();
      res.json({ success: true, message: "Disconnected successfully." });
    } catch (err: any) {
      console.error("Error disconnecting:", err);
      res.status(500).json({ error: err.message || "Failed to disconnect session" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // THE BUILD'S OWN FILES ARE KEPT BY THE PHONE (17 Nov 2026), part of making
    // the first open quicker. Everything was sent "max-age=0", so on every open
    // the phone asked again for the app's code, its styles and each page's piece
    // — a round trip each (0.4-0.5 s from here to the live app) — before
    // anything could run. The files under /assets are named by their contents
    // (index-DEMmAcpL.js): a new build gives new names, so a file once fetched
    // can be kept for good ("immutable"). The page itself (index.html), which
    // names them, is still asked for every time, so a deploy is picked up as
    // before. A name that is not there falls through as it always did.
    app.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '365d' }));
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(console.error);
