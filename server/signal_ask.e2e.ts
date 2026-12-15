// End-to-end test of ASKED, NOT TAKEN (15 Dec 2026): with auto-trade OFF a
// channel call is put to Martin and bought only if he says yes. A FAKE Kite
// and FAKE Telegram messages, no network; it pretends to be Monday 10:05 IST.
//   npx tsx server/signal_ask.e2e.ts
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import express from 'express';

process.env.SIGNALS_PIN = '123456';
delete process.env.TELEGRAM_API_ID; delete process.env.TELEGRAM_BOT_TOKEN;
const { registerSignalTrader, signalOnTick, __test } = await import('./signal_trader');

const dbFile = path.join(os.tmpdir(), `sig-ask-e2e-${Date.now()}.db`);
const db = new Database(dbFile);
db.exec('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)');

// ---------- fake world: every NIFTY strike is listed, its token is its strike ----------
const symOf = (strike: number, type: string) => `NIFTY26O27${strike}${type}`;
const price = new Map<string, number>();
const positions = new Map<string, number>();
const orders: any[] = [];
const rules = new Map<string, any>();
const sent: any[] = [];                              // what went out on the app's live line
let loggedIn = true, brokerNow = 'kite', lastExitPx = 0;
const kc: any = {
  get access_token() { return loggedIn ? 'x' : ''; },
  async orderMargins(o: any[]) { return [{ total: o[0].price * o[0].quantity, charges: { total: 30 } }]; },
  async getMargins() { return { equity: { available: { live_balance: 500000 } } }; },
  async getLTP(keys: string[]) { const o: any = {}; for (const k of keys) { const s = k.split(':')[1]; if (price.has(s)) o[k] = { last_price: price.get(s) }; } return o; },
  async placeOrder(_v: string, p: any) {
    const id = String(1000 + orders.length);
    const px = Math.min(p.price, price.get(p.tradingsymbol)!);
    orders.push({ id, ...p, fillPx: px, at: Date.now() });
    positions.set(p.tradingsymbol, (positions.get(p.tradingsymbol) || 0) + (p.transaction_type === 'BUY' ? p.quantity : -p.quantity));
    return { order_id: id };
  },
  async getOrderHistory(id: string) { const o = orders.find(x => x.id === id); return [{ status: 'COMPLETE', filled_quantity: o.quantity, average_price: o.fillPx }]; },
  async cancelOrder() { },
  async getPositions() { return { net: [...positions].map(([s, q]) => ({ tradingsymbol: s, quantity: q, sell_price: q === 0 ? lastExitPx : 0 })) }; },
};
const app = express();
registerSignalTrader(app, {
  db, getKiteClient: () => kc, getLatestTick: () => undefined,
  findOption: async (u, strike, type) => (u === 'NIFTY' && strike >= 22000 && strike <= 23000
    ? { tradingsymbol: symOf(strike, type), instrument_token: strike, exchange: 'NFO', lot_size: 65, expiry: '2026-10-27' } : null),
  refreshSubscriptions: () => { },
  armRule: (r) => { rules.set(r.tradingsymbol, { ...r, status: 'ACTIVE' }); },
  setRuleSl: (s, sl) => { const r = rules.get(s); if (r?.status === 'ACTIVE') r.sl = sl; },
  setRuleTpOn: () => { },
  ruleStatus: (s) => rules.get(s)?.status ?? null,
  exitPosition: async (sym) => { const q = positions.get(sym) || 0; if (!q) return { ok: false, alreadyClosed: true }; lastExitPx = price.get(sym)!; positions.set(sym, 0); const r = rules.get(sym); if (r) r.status = 'CANCELLED'; return { ok: true }; },
  journalOpen: () => { },
  kiteLoggedInToday: () => loggedIn, isTradingDay: () => true,
  broker: () => brokerNow,
  broadcast: (d) => sent.push(d),
});
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as any).port}`;
const get = async (u: string) => (await fetch(base + u)).json() as Promise<any>;
const post = async (u: string, body: any) => (await fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;

const at = (h: number, m: number) => __test.setClockOffset(Date.UTC(2026, 9, 26, h - 6 + (m >= 30 ? 1 : 0), (m + 30) % 60) - Date.now());   // IST → UTC, Monday 26 Oct 2026
at(10, 5);
let msgId = 500;
const now = () => Math.floor(Date.now() / 1000);
const msg = (text: string, replyTo?: number) => ({ id: ++msgId, message: text, date: now(), replyTo: replyTo ? { replyToMsgId: replyTo } : undefined });
const CALL = (k: number) => `🟢 BUY NIFTY ${k} CE\n💰 Entry : ₹145 - ₹149\n📊 Intraday Trade ⭐ ⭐`;
const LEVELS = '🎯 TP 1: ₹164\n🎯 TP 2: ₹179\n🎯 TP 3: ₹199\n🛑 Stop Loss: ₹130\n📝 Rationale: Retest\n⏳ Valid for: Intraday Only';
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms));
const call = (id?: number): any => (id ? db.prepare('SELECT * FROM signal_calls WHERE id = ?').get(id) : db.prepare('SELECT * FROM signal_calls ORDER BY id DESC LIMIT 1').get());
const trades = () => db.prepare('SELECT * FROM signal_trades ORDER BY id').all() as any[];
const events = () => (db.prepare('SELECT text FROM signal_events ORDER BY id').all() as any[]).map(e => e.text);
const buys = () => orders.filter(o => o.transaction_type === 'BUY');
const setPx = (k: number, px: number) => { __test.clearPriceCache(); price.set(symOf(k, 'CE'), px); };
/** A call and its levels arrive for this strike; returns the call's id. */
async function arrive(k: number, px: number) {
  setPx(k, px);
  const a = msg(CALL(k)); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
  return call().id as number;
}
let n = 0; const ok = (name: string) => { n++; console.log('ok', name); };

__test.setSettings({ channelId: '42', channelTitle: 'Nifty Sensex VIP setups', mode: 'OFF', lots: 1, waitMin: 10 });

// 1) OFF: the call is put to him, and nothing is bought
let id = await arrive(22650, 147);
assert.equal(call(id).status, 'ASKING'); assert.equal(orders.length, 0);
assert.ok(call(id).ask_until > Date.now() + 9 * 60000 && call(id).ask_until <= Date.now() + 10 * 60000);
assert.deepEqual(sent.at(-1), { type: 'signal-ask', id });
assert.ok(events().some(e => /^asked \(auto-trade is OFF\)/.test(e)) && events().some(e => /TAKE THIS TRADE\? BUY NIFTY 22650 CE/.test(e) && /1 lot, NRML, bought at ₹151 or lower/.test(e)));
ok('OFF: the call is ASKING for 10 minutes, announced on the live line and on Telegram, no order');

// 2) what the pop-up reads
let j = await get('/api/signals/ask');
assert.equal(j.asks.length, 1);
assert.deepEqual({ id: j.asks[0].id, u: j.asks[0].underlying, k: j.asks[0].strike, t: j.asks[0].optionType, lo: j.asks[0].entryLow, hi: j.asks[0].entryHigh, sl: j.asks[0].sl, tps: j.asks[0].tps, cap: j.asks[0].cap, ltp: j.asks[0].ltp, lots: j.asks[0].lots, lot: j.asks[0].lotSize, prod: j.asks[0].product },
  { id, u: 'NIFTY', k: 22650, t: 'CE', lo: 145, hi: 149, sl: 130, tps: [164, 179, 199], cap: 151, ltp: 147, lots: 1, lot: 65, prod: 'NRML' });
assert.equal(j.brokerLoggedIn, true);
ok('GET /api/signals/ask: the call, its levels, the price now, the limit, the size');

// 3) a second of housekeeping does not take it by itself, and does not drop it
await __test.housekeeping(); await settle();
assert.equal(call(id).status, 'ASKING'); assert.equal(orders.length, 0);
ok('left alone, it stays a question');

// 4) Take in the app: bought as the app would have, with OFF still OFF
let r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, true, JSON.stringify(r)); assert.match(r.message, /Bought NIFTY 22650 CE/); assert.equal(r.status, 'ENTERED');
assert.equal(buys().length, 1);
assert.deepEqual({ p: buys()[0].price, q: buys()[0].quantity, t: buys()[0].order_type, prod: buys()[0].product, tag: buys()[0].tag }, { p: 151, q: 65, t: 'LIMIT', prod: 'NRML', tag: 'tgsignal' });
assert.deepEqual({ s: call(id).status, m: call(id).mode, a: call(id).asked }, { s: 'ENTERED', m: 'LIVE', a: 1 });
assert.deepEqual({ m: trades()[0].mode, e: trades()[0].entry, st: trades()[0].status }, { m: 'LIVE', e: 147, st: 'OPEN' });
assert.equal(rules.get(symOf(22650, 'CE')).sl, 130); assert.equal(__test.settings.mode, 'OFF');
assert.equal((await get('/api/signals/ask')).asks.length, 0);
ok('Take: LIMIT BUY at 149+2, 1 lot, LIVE trade, SL 130 armed; auto-trade is still OFF');

// 5) the ladder runs it although auto-trade is OFF
await __test.housekeeping(); await settle();
assert.equal(trades()[0].status, 'OPEN');
setPx(22650, 165); signalOnTick(22650, 165); await settle();
assert.equal(rules.get(symOf(22650, 'CE')).sl, 147);
ok('TP1 → SL to entry: the trade is managed like any channel trade');

// 6) a second answer does nothing
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, false); assert.match(r.error, /Already bought/); assert.equal(buys().length, 1);
ok('a second Take: "Already bought", no second order');

// 7) Skip
id = await arrive(22700, 147);
assert.equal(call(id).status, 'ASKING');
r = await post('/api/signals/ask', { id, take: false });
assert.equal(r.ok, true); assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /you chose not to take it \(app\)/); assert.equal(buys().length, 1);
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, false); assert.match(r.error, /Not open any more/); assert.equal(buys().length, 1);
ok('Skip: SKIPPED with the reason, and a Take after it is refused');

// 8) no answer in time
id = await arrive(22750, 147);
db.prepare('UPDATE signal_calls SET ask_until = ? WHERE id = ?').run(Date.now() - 1000, id);
assert.equal((await get('/api/signals/ask')).asks.length, 0);
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, false); assert.match(r.error, /Too late/); assert.equal(call(id).status, 'SKIPPED'); assert.equal(buys().length, 1);
id = await arrive(22800, 147);
db.prepare('UPDATE signal_calls SET ask_until = ? WHERE id = ?').run(Date.now() - 1000, id);
await __test.housekeeping(); await settle();
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /not answered within 10 min/); assert.equal(buys().length, 1);
ok('after its 10 minutes: a late Take is refused, and housekeeping closes an unanswered one');

// 9) Take while the price is above the limit: watched, bought when it comes back, only until the question would have closed
id = await arrive(22850, 156);
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, true); assert.equal(r.status, 'WATCHING'); assert.match(r.message, /bought if it comes back to ₹151 or lower/);
assert.equal(call(id).watch_until, call(id).ask_until); assert.equal(buys().length, 1);
setPx(22850, 152); await __test.housekeeping(); await settle(); assert.equal(call(id).status, 'WATCHING');
setPx(22850, 150.5); await __test.housekeeping(); await settle(700);
assert.equal(call(id).status, 'ENTERED'); assert.equal(buys().length, 2); assert.equal(trades().at(-1).entry, 150.5);
ok('Take above the limit: waits at 156 and 152, buys at 150.5');

// 10) Take, then the price never comes back
id = await arrive(22900, 156);
r = await post('/api/signals/ask', { id, take: true }); assert.equal(r.status, 'WATCHING');
db.prepare('UPDATE signal_calls SET watch_until = ? WHERE id = ?').run(Date.now() - 1000, id);
await __test.housekeeping(); await settle();
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /price never came into range/); assert.equal(buys().length, 2);
ok('taken but never in range: skipped at the end of its time, nothing bought');

// 11) price already at the SL when he says yes
id = await arrive(22950, 147);
setPx(22950, 129);
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, false); assert.match(r.error, /Not bought: price 129 is already at\/below the SL 130/); assert.equal(buys().length, 2);
ok('Take with the price at the SL: not bought, and he is told why');

// 12) broker not logged in: he is asked all the same, Take says so and leaves the question open
loggedIn = false;
id = await arrive(22600, 147);
assert.equal(call(id).status, 'ASKING');
j = await get('/api/signals/ask'); assert.equal(j.brokerLoggedIn, false); assert.equal(j.asks.length, 1);
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, false); assert.match(r.error, /Zerodha is not logged in today\. Log in, then tap Take again/); assert.equal(call(id).status, 'ASKING'); assert.equal(buys().length, 2);
loggedIn = true; setPx(22600, 147);
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, true); assert.equal(call(id).status, 'ENTERED'); assert.equal(buys().length, 3);
ok('not logged in: Take is refused with the reason and still open; after logging in it buys');

// 13) the Telegram buttons, from his own account only
__test.setOwner('777');
id = await arrive(22550, 147);
await __test.onBotUpdate({ callback_query: { id: 'q1', from: { id: 999 }, data: `take:${id}` } }); await settle();
assert.equal(call(id).status, 'ASKING'); assert.equal(buys().length, 3);
await __test.onBotUpdate({ callback_query: { id: 'q2', from: { id: 777 }, data: `take:${id}` } }); await settle();
assert.equal(call(id).status, 'ENTERED'); assert.equal(buys().length, 4); assert.ok(events().some(e => /taken by you \(Telegram\): NIFTY 22550 CE/.test(e)));
id = await arrive(22500, 147);
await __test.onBotUpdate({ callback_query: { id: 'q3', from: { id: 777 }, data: `pass:${id}` } }); await settle();
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /you chose not to take it \(Telegram\)/); assert.equal(buys().length, 4);
ok('Telegram buttons: a stranger is refused, his Take buys, his Skip skips');

// 14) both answers at once: one order
id = await arrive(22450, 147);
const both = await Promise.all([post('/api/signals/ask', { id, take: true }), __test.answerAsk(id, true, 'Telegram')]);
await settle(700);
assert.equal(buys().length, 5); assert.equal(both.filter(x => x.ok).length, 1); assert.equal(call(id).status, 'ENTERED');
ok('a tap in the app and one on Telegram together: one order, the other is told it is taken');

// 15) the day's cap and the Dhan hold are for what the app buys by itself
__test.setSettings({ maxTrades: 0 }); brokerNow = 'dhan';
id = await arrive(22400, 147);
assert.equal(call(id).status, 'ASKING');
r = await post('/api/signals/ask', { id, take: true });
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(call(id).status, 'ENTERED'); assert.equal(buys().length, 6);
__test.setSettings({ maxTrades: 3 }); brokerNow = 'kite';
ok('max trades 0 and the Dhan hold do not stop a call he took himself');

// 16) what cannot be traded is not asked about
const badLevels = '🎯 TP 1: ₹164\n🎯 TP 2: ₹179\n🎯 TP 3: ₹199\n🛑 Stop Loss: ₹150';      // SL above the entry
setPx(22350, 147);
let a = msg(CALL(22350)); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(badLevels, a.id), 'push'); await settle();
assert.equal(call().status, 'SKIPPED');
id = await arrive(22650, 147);                                   // still held from step 4
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /already holding/);
at(15, 5);
id = await arrive(22300, 147);
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /after the last entry time/);
at(8, 50);
id = await arrive(22250, 147);
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /market is not open/);
at(10, 5);
a = msg('🟢 BUY NIFTY 25000 CE\n💰 Entry : ₹145 - ₹149'); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.equal(call().status, 'SKIPPED'); assert.match(call().reason, /could not find/);
assert.equal(buys().length, 6); assert.equal((await get('/api/signals/ask')).asks.length, 0);
ok('a bad setup, a contract already held, after the last entry, before the open, an unlisted strike: skipped, not asked');

// 17) a question open at the last entry time is closed
id = await arrive(22200, 147);
assert.equal(call(id).status, 'ASKING');
at(15, 1); await __test.housekeeping(); await settle();
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /reached the last entry time/);
at(10, 5);
ok('still open at the last entry time: closed');

// 18) the calls he took count towards the day's cap once the app trades by itself again
__test.setSettings({ mode: 'LIVE' });
const asksBefore = sent.length;
id = await arrive(22175, 147); await settle(300);
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /already 3 trades today/); assert.equal(buys().length, 6);
ok('switched to LIVE after taking calls by hand: they are counted, and the cap of 3 holds');

// 19) LIVE and PRACTICE are as they were: no question, bought at once
__test.setSettings({ maxTrades: 20 });
id = await arrive(22150, 147); await settle(700);
assert.equal(call(id).status, 'ENTERED'); assert.equal(call(id).asked, null); assert.equal(buys().length, 7); assert.equal(sent.length, asksBefore);
__test.setSettings({ mode: 'PRACTICE' });
id = await arrive(22100, 147); await settle(300);
assert.equal(call(id).status, 'ENTERED'); assert.equal(buys().length, 7); assert.equal(trades().at(-1).mode, 'PRACTICE'); assert.equal(sent.length, asksBefore);
ok('LIVE buys by itself and PRACTICE pretends to, with no question, as before');

// 20) switched to OFF while a LIVE call is being watched: dropped as before; one he took is kept
__test.setSettings({ mode: 'LIVE' });
id = await arrive(22050, 156); assert.equal(call(id).status, 'WATCHING');
__test.setSettings({ mode: 'OFF' });
await __test.housekeeping(); await settle();
assert.equal(call(id).status, 'SKIPPED'); assert.match(call(id).reason, /auto-trade was switched OFF/);
ok('OFF still drops a call the app was watching by itself');

srv.close(); db.close(); try { fs.unlinkSync(dbFile); } catch { }
console.log(`\n${n} checks passed`);
process.exit(0);
