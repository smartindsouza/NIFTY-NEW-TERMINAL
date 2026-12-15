// End-to-end test of the Telegram signal trader with a FAKE Kite and FAKE
// Telegram messages — no network. Pretends it is Monday 10:05 IST.
//   npx tsx server/signal_trader.e2e.ts
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import express from 'express';

process.env.SIGNALS_PIN = '123456';
delete process.env.TELEGRAM_API_ID; delete process.env.TELEGRAM_BOT_TOKEN;
const { registerSignalTrader, signalOnTick, signalNoteManualRearm, signalManagedLevels, __test } = await import('./signal_trader');

const dbFile = path.join(os.tmpdir(), `sig-e2e-${Date.now()}.db`);
const db = new Database(dbFile);
db.exec('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)');

// ---------- fake world ----------
const price = new Map<string, number>();         // tradingsymbol -> ltp
const positions = new Map<string, number>();     // tradingsymbol -> qty
const orders: any[] = [];
const rules = new Map<string, any>();            // the premium_exit_rules stand-in
const log: string[] = [];
let fillMode: 'fill' | 'nofill' | 'reject' = 'fill';
let fillOnly: number | null = null;              // a BUY that fills only this much of what was asked
const SYM = 'NIFTY26O2722650CE', TOK = 111;
let fundsAvail: number | null = 50000;
let kiteIn = true;
let brokerNow = 'kite';
const kc: any = {
  async orderMargins(o: any[]) { return [{ total: o[0].price * o[0].quantity, charges: { total: 30 } }]; },
  async getMargins() { if (fundsAvail == null) throw new Error('rate limited'); return { equity: { available: { live_balance: fundsAvail } } }; },
  access_token: 'x',
  async getLTP(keys: string[]) { const o: any = {}; for (const k of keys) { const s = k.split(':')[1]; if (price.has(s)) o[k] = { last_price: price.get(s) }; } return o; },
  async placeOrder(_v: string, p: any) {
    if (fillMode === 'reject') throw new Error('Insufficient funds');
    const id = String(1000 + orders.length);
    const px = Math.min(p.price, price.get(p.tradingsymbol)!);
    const got = fillOnly != null && p.transaction_type === 'BUY' ? Math.min(fillOnly, p.quantity) : p.quantity;
    orders.push({ id, ...p, fillPx: px, filled: got, state: fillMode === 'fill' ? 'COMPLETE' : 'OPEN', at: Date.now() });
    if (fillMode === 'fill') positions.set(p.tradingsymbol, (positions.get(p.tradingsymbol) || 0) + (p.transaction_type === 'BUY' ? got : -p.quantity));
    return { order_id: id };
  },
  async getOrderHistory(id: string) {
    const o = orders.find(x => x.id === id);
    return [{ status: o.state, filled_quantity: o.state === 'COMPLETE' ? o.filled : 0, average_price: o.state === 'COMPLETE' ? o.fillPx : 0 }];
  },
  async cancelOrder(_v: string, id: string) { const o = orders.find(x => x.id === id); if (o.state === 'OPEN') o.state = 'CANCELLED'; },
  async getPositions() {
    return { net: [...positions].map(([s, q]) => ({ tradingsymbol: s, quantity: q, sell_price: q === 0 ? lastExitPx : 0 })) };
  },
};
let lastExitPx = 0;
let partialFail = false;
async function exitPosition(sym: string, reason: string) {
  const q = positions.get(sym) || 0;
  if (!q) return { ok: false, alreadyClosed: true };
  lastExitPx = price.get(sym)!;
  positions.set(sym, 0);
  orders.push({ id: 'X' + orders.length, tradingsymbol: sym, transaction_type: 'SELL', quantity: q, reason });
  const r = rules.get(sym); if (r && r.status === 'ACTIVE') r.status = 'CANCELLED';
  return { ok: true };
}
const app = express();
registerSignalTrader(app, {
  db, getKiteClient: () => kc, getLatestTick: () => undefined,
  findOption: async (u, strike, type) => (u === 'NIFTY' && strike === 22650 && type === 'CE')
    ? { tradingsymbol: SYM, instrument_token: TOK, exchange: 'NFO', lot_size: 65, expiry: '2026-10-27' } : null,
  refreshSubscriptions: () => { },
  armRule: (r) => { rules.set(r.tradingsymbol, { ...r, status: 'ACTIVE' }); log.push(`ARM sl=${r.sl}`); },
  setRuleSl: (s, sl) => { const r = rules.get(s); if (r?.status === 'ACTIVE') { r.sl = sl; log.push(`SL ${sl}`); } },
  setRuleTpOn: (s, on) => { const r = rules.get(s); if (r?.status === 'ACTIVE') { r.tpOn = on; log.push(`TP leg ${on ? 'on' : 'off'}`); } },
  ruleStatus: (s) => rules.get(s)?.status ?? null,
  exitPosition, journalOpen: () => log.push('JOURNAL'),
  exitPartial: async (sym, q, reason) => {
    if (partialFail) return { ok: false, error: 'broker said no' };
    const open = positions.get(sym) || 0; const qq = Math.min(q, open); if (!qq) return { ok: false, error: 'no open position' };
    positions.set(sym, open - qq); orders.push({ id: 'P' + orders.length, tradingsymbol: sym, transaction_type: 'SELL', quantity: qq, reason, partial: true });
    return { ok: true };
  },
  kiteLoggedInToday: () => kiteIn, isTradingDay: (d) => d !== '2026-10-27',
  broker: () => brokerNow,
});
// the existing exit engine, faked: SL touched → position flattened, rule DONE
function tick(ltp: number) {
  __test.clearPriceCache(); price.set(SYM, ltp); __test.clearPriceCache();
  signalOnTick(TOK, ltp);
  const r = rules.get(SYM);
  if (r && r.status === 'ACTIVE' && ltp <= r.sl) { r.status = 'DONE'; lastExitPx = ltp; positions.set(SYM, 0); log.push(`ENGINE EXIT @${ltp}`); }
  else if (r && r.status === 'ACTIVE' && r.tpOn && ltp >= r.tp) { r.status = 'DONE'; lastExitPx = ltp; positions.set(SYM, 0); log.push(`ENGINE TARGET @${ltp}`); }
}
// Monday 26 Oct 2026, 10:05 IST
__test.setClockOffset(Date.UTC(2026, 9, 26, 4, 35) - Date.now());
const now = () => Math.floor(Date.now() / 1000);
let msgId = 500;
const msg = (text: string, replyTo?: number) => ({ id: ++msgId, message: text, date: now(), replyTo: replyTo ? { replyToMsgId: replyTo } : undefined });
const CALL = '🟢 BUY NIFTY 22650 CE\n💰 Entry : ₹145 - ₹149\n📊 Intraday Trade ⭐ ⭐';
const LEVELS = '🎯 TP 1: ₹164\n🎯 TP 2: ₹179\n🎯 TP 3: ₹199\n🛑 Stop Loss: ₹130\n📝 Rationale: Retest\n⏳ Valid for: Intraday Only';
const settle = (ms = 50) => new Promise(r => setTimeout(r, ms));
const calls = () => db.prepare('SELECT status, reason FROM signal_calls ORDER BY id').all() as any[];
const trades = () => db.prepare('SELECT * FROM signal_trades ORDER BY id').all() as any[];
const events = () => (db.prepare('SELECT text FROM signal_events ORDER BY id').all() as any[]).map(e => e.text);
let n = 0; const ok = (name: string) => { n++; console.log('ok', name); };

assert.equal(__test.settings.lots, 1); ok('default lots for channel trades is 1 again (it was 2 from 2 to 16 Nov)');
__test.setSettings({ channelId: '42', channelTitle: 'Nifty Sensex VIP setups', mode: 'LIVE', lots: 1 });

// 1) OFF: nothing is traded by itself. Since 15 Dec 2026 he is asked instead of
// the call being skipped (ASKED, NOT TAKEN; its own test is signal_ask.e2e.ts);
// answered no here, which leaves the call skipped as it always was.
__test.setSettings({ mode: 'OFF' });
__test.clearPriceCache(); price.set(SYM, 147);
let a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.equal(calls().at(-1).status, 'ASKING'); assert.equal(orders.length, 0);
await __test.answerAsk((db.prepare('SELECT id FROM signal_calls ORDER BY id DESC LIMIT 1').get() as any).id, false, 'app');
assert.equal(calls().at(-1).status, 'SKIPPED'); assert.equal(orders.length, 0); ok('OFF: call recorded, asked about, skipped, no order');

// 2) LIVE, price in range → bought at once, SL armed from the message
__test.setSettings({ mode: 'LIVE' });
a = msg(CALL); await __test.handleMessage(a, 'push');
assert.equal(calls().at(-1).status, 'WAITING_LEVELS');
const t0 = Date.now();
await __test.handleMessage(msg(LEVELS, a.id), 'push');
await settle(700);
assert.equal(orders.length, 1);
assert.deepEqual({ p: orders[0].price, q: orders[0].quantity, t: orders[0].order_type, prod: orders[0].product, ex: orders[0].exchange },
  { p: 151, q: 65, t: 'LIMIT', prod: 'NRML', ex: 'NFO' });      // NRML by default (30 Nov 2026)
assert.equal(trades()[0].entry, 147); assert.equal(rules.get(SYM).sl, 130);
assert.ok(log.includes('ARM sl=130') && log.includes('JOURNAL'));
console.log(`   order sent ${orders[0].at - t0} ms after the TP/SL message; trade recorded and SL armed ${trades()[0].entry_at - t0} ms after`);
ok('in range: LIMIT BUY capped at 149+2, 1 lot (65), SL 130 armed, journaled');

// 3) duplicate message (push + poll) is ignored
await __test.handleMessage({ ...a }, 'poll'); assert.equal(orders.length, 1); ok('same message twice → handled once');

// 4) ladder through the exit engine — channel trades use the "double" rules (4 Nov 2026)
assert.equal(rules.get(SYM).tpOn, true); assert.equal(rules.get(SYM).tp, 294); ok('armed: SL 130 and the 2× entry target 294 on the exit engine');
tick(160); assert.equal(rules.get(SYM).sl, 130);
tick(164); await settle(300); assert.equal(rules.get(SYM).sl, 147); ok('TP1 → SL to entry 147');
// ONE LOT (16 Nov 2026): no half to sell — nothing sold, nothing recorded, and the buy alert never said "sell half"
assert.equal(orders.filter((o: any) => o.partial).length, 0); assert.equal(positions.get(SYM), 65);
assert.equal(trades()[0].part_status, null); assert.equal(trades()[0].part_qty, null);
assert.ok(events().some(e => /BOUGHT NIFTY 22650 CE[\s\S]*Rules: TP1 → SL to entry · TP3 → SL to TP1/.test(e)) && !events().some(e => /sell half|sold half|booked half/.test(e)));
ok('1 lot: TP1 sells nothing (no order, nothing recorded), and the alert says "TP1 → SL to entry" with no "sell half"');
tick(179); await settle(); assert.equal(rules.get(SYM).sl, 147); assert.ok(events().some(e => e.includes('TP2 hit — SL stays at entry'))); ok('TP2 → SL stays at entry 147');
tick(199); await settle(); assert.equal(rules.get(SYM).sl, 164); ok('TP3 → SL to TP1 164');
tick(260); await settle(); assert.equal(rules.get(SYM).sl, 164); ok('above TP3 the SL stays at TP1 (no trailing)');
assert.match(await __test.keep(trades()[0].id), /Not used/); ok('an old "Keep trailing" press does nothing');
tick(294); await settle();                           // the exit engine sells everything at 2× entry
await __test.housekeeping(); await __test.reconcileLive(); await settle();
assert.equal(trades()[0].status, 'CLOSED'); assert.equal(trades()[0].exit_price, 294); assert.match(trades()[0].exit_reason, /2× entry target 294 hit/);
assert.equal(trades()[0].pnl, (294 - 147) * 65); ok(`2× entry → everything sold by the exit engine, P&L +${(294 - 147) * 65}`);
assert.ok(events().some(e => e.includes('reached 2× entry'))); ok('alert: reached 2× entry');

// 5) price above range+2 → waits, then enters when it comes back
__test.clearPriceCache(); price.set(SYM, 155);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.equal(calls().at(-1).status, 'WATCHING'); assert.equal(orders.filter(o => o.transaction_type === 'BUY').length, 1);
__test.clearPriceCache(); price.set(SYM, 151.5); await __test.housekeeping(); await settle(); assert.equal(calls().at(-1).status, 'WATCHING');
__test.clearPriceCache(); price.set(SYM, 150.5); await __test.housekeeping(); await settle(800);
assert.equal(calls().at(-1).status, 'ENTERED'); assert.equal(trades().at(-1).entry, 150.5);
ok('155 waits, 151.5 still waits (>151), 150.5 enters');
// exit button
const r = await __test.closeTrade(trades().at(-1).id, 'Exit button (app)'); assert.ok(r.ok);
await __test.reconcileLive(); assert.equal(trades().at(-1).status, 'CLOSED'); ok('Exit button closes it');

// 6) max trades per day (2 entered so far) + 3rd allowed, 4th skipped
__test.setSettings({ maxTrades: 2 });
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.match(calls().at(-1).reason, /already 2 trades/); ok('max trades per day respected');
__test.setSettings({ maxTrades: 3 });

// 7) levels message NOT a reply → attaches to the newest waiting call
__test.clearPriceCache(); price.set(SYM, 146);
await __test.handleMessage(msg(CALL), 'push'); await __test.handleMessage(msg(LEVELS), 'push'); await settle(800);
assert.equal(calls().at(-1).status, 'ENTERED'); ok('TP/SL message without reply-link still pairs with the call');

// 8) chart default arriving right after the fill is replaced; a later chart drag hands over
rules.get(SYM).sl = 131.5; signalNoteManualRearm(SYM); assert.equal(rules.get(SYM).sl, 130); ok('chart default within 15 s → message SL restored');
db.prepare('UPDATE signal_trades SET entry_at = ? WHERE id = ?').run(Date.now() - 60000, trades().at(-1).id);
signalNoteManualRearm(SYM); assert.equal(trades().at(-1).status, 'MANUAL');
tick(170); await settle(); assert.equal(rules.get(SYM).sl, 130); ok('later chart change → hands-off, ladder stops');
await exitPosition(SYM, 'x'); await __test.reconcileLive(); assert.equal(trades().at(-1).status, 'CLOSED');

// 9) unfilled order is cancelled and reported; rejection reported
fillMode = 'nofill'; __test.setSettings({ maxTrades: 10 }); __test.clearPriceCache(); price.set(SYM, 147);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push');
await settle(21500);
assert.equal(calls().at(-1).status, 'FAILED'); assert.equal(orders.at(-1).state, 'CANCELLED'); ok('no fill in 20 s → cancelled, reported');
fillMode = 'reject';
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.equal(calls().at(-1).status, 'FAILED'); assert.match(calls().at(-1).reason, /Insufficient/); ok('rejected order reported');
fillMode = 'fill';

// 10) skips: below SL, bad levels, unknown strike, old message, levels never arrive
__test.clearPriceCache(); price.set(SYM, 128);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.match(calls().at(-1).reason, /below the SL/); ok('price already under SL → skipped');
__test.clearPriceCache(); price.set(SYM, 147);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS.replace('130', '150'), a.id), 'push'); await settle();
assert.match(calls().at(-1).reason, /not below/); ok('SL above entry → skipped');
a = msg(CALL.replace('22650', '22700')); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.match(calls().at(-1).reason, /could not find/); ok('unknown contract → skipped');
const before = calls().length;
await __test.handleMessage({ id: ++msgId, message: CALL, date: now() - 600 }, 'poll'); assert.equal(calls().length, before); ok('10-minute-old call ignored');
await __test.handleMessage(msg('Good morning traders 🌞'), 'push'); await __test.handleMessage(msg('TP 1 done ✅'), 'push'); assert.equal(calls().length, before); ok('chatter ignored');

// 11) practice mode: no orders, ladder + SL simulated
__test.setSettings({ mode: 'PRACTICE' });
const nOrders = orders.length;
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.equal(orders.length, nOrders); assert.equal(trades().at(-1).mode, 'PRACTICE');
tick(165); tick(140); await settle();
assert.equal(trades().at(-1).status, 'CLOSED'); assert.equal(trades().at(-1).exit_price, 140);
ok('practice: no order placed; TP1 then SL at entry → closed at 140');

// 12) square-off at 15:15
__test.setSettings({ mode: 'LIVE' }); __test.clearPriceCache(); price.set(SYM, 147);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle(800);
assert.equal(trades().at(-1).status, 'OPEN');
__test.setClockOffset(Date.UTC(2026, 9, 26, 9, 46) - Date.now());   // 15:16 IST
await __test.housekeeping(); await __test.reconcileLive();
assert.equal(trades().at(-1).status, 'CLOSED'); assert.match(trades().at(-1).exit_reason, /square-off/); ok('15:15 square-off');
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle();
assert.match(calls().at(-1).reason, /last entry/); ok('no new entries after 15:00');

// 12b) MAX lots: sized from funds, capped, falls back to 1 lot
__test.setClockOffset(Date.UTC(2026, 9, 26, 5, 0) - Date.now());   // 10:30 IST
__test.setSettings({ lots: 'MAX', maxLotsCap: 20, maxTrades: 99 }); __test.clearPriceCache(); price.set(SYM, 147);
const buysBefore = orders.filter(o => o.transaction_type === 'BUY').length;
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle(800);
let lastBuy = orders.filter(o => o.transaction_type === 'BUY').at(-1);
assert.equal(orders.filter(o => o.transaction_type === 'BUY').length, buysBefore + 1);
assert.equal(lastBuy.quantity, 5 * 65);                         // 50,000 x 0.985 / (151 x 65 + 30) = 5.01 -> 5
assert.ok(events().some(e => e.includes('MAX: ₹50,000 available'))); ok('MAX: ₹50,000 → 5 lots (325), note in the alert');
await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
fundsAvail = 10_000_000; __test.clearPriceCache(); price.set(SYM, 147);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle(800);
lastBuy = orders.filter(o => o.transaction_type === 'BUY').at(-1); assert.equal(lastBuy.quantity, 20 * 65); ok('MAX: big balance capped at 20 lots');
await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
fundsAvail = 5000; __test.clearPriceCache(); price.set(SYM, 147);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle(800);
assert.match(calls().at(-1).reason, /not enough funds/); ok('MAX: not enough for 1 lot → skipped, no order');
fundsAvail = null; __test.clearPriceCache(); price.set(SYM, 147);
a = msg(CALL); await __test.handleMessage(a, 'push'); await __test.handleMessage(msg(LEVELS, a.id), 'push'); await settle(800);
lastBuy = orders.filter(o => o.transaction_type === 'BUY').at(-1); assert.equal(lastBuy.quantity, 65);
assert.ok(events().some(e => /MAX sizing failed \(rate limited\) — bought 1 lot/.test(e))); ok('MAX: funds unreadable → 1 lot, said so (2 lots while 2 was the minimum)');
await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
__test.setSettings({ lots: 1 });

// 12b2) a burst of ticks while watching places exactly ONE order
{
  __test.setClockOffset(Date.UTC(2026, 9, 26, 5, 10) - Date.now());
  __test.setSettings({ lots: 1, maxTrades: 99 }); __test.clearPriceCache(); price.set(SYM, 160);
  const before = orders.filter(o => o.transaction_type === 'BUY').length;
  const a2 = msg(CALL); await __test.handleMessage(a2, 'push'); await __test.handleMessage(msg(LEVELS, a2.id), 'push'); await settle();
  assert.equal(calls().at(-1).status, 'WATCHING');
  __test.clearPriceCache(); price.set(SYM, 148);
  for (let k = 0; k < 6; k++) signalOnTick(TOK, 148);
  await Promise.all([__test.housekeeping(), __test.housekeeping()]);
  for (let k = 0; k < 6; k++) signalOnTick(TOK, 148);
  await settle(900);
  assert.equal(orders.filter(o => o.transaction_type === 'BUY').length, before + 1);
  assert.equal(calls().at(-1).status, 'ENTERED'); ok('burst of ticks + loop while watching → exactly one order');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
}

// 12d) MY ORDER — Martin's own entry/SL/TPs, taken when the level is reached
{
  const srv = app.listen(0); const port = (srv.address() as any).port;
  const api = async (path: string, body?: any) => (await fetch(`http://127.0.0.1:${port}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  __test.setClockOffset(Date.UTC(2026, 9, 26, 6, 0) - Date.now());       // 11:30 IST
  __test.setSettings({ lots: 1, maxTrades: 0 });                           // channel cap used up: must not block my orders
  const buys = () => orders.filter(o => o.transaction_type === 'BUY');
  // preview
  __test.clearPriceCache(); price.set(SYM, 140);
  const pv = await api('/api/signals/manual/preview?u=NIFTY&strike=22650&type=CE');
  assert.equal(pv.ok, true); assert.equal(pv.tradingsymbol, SYM); assert.equal(pv.ltp, 140); ok('preview: contract, lot size and live price');
  // armed ABOVE the market: waits, fires when the premium rises to it
  const b0 = buys().length;
  let r = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22650, optionType: 'CE', entry: 145, sl: 130, tp1: 160, tp2: 170, tp3: 185, lots: 2 });
  assert.equal(r.ok, true); assert.equal(r.direction, 'up'); assert.equal(buys().length, b0); ok('armed above the price (140 < 145): direction up, no order yet');
  const r2 = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22650, optionType: 'CE', entry: 150, sl: 130, tp1: 160, tp2: 170, tp3: 185, lots: 1 });
  assert.equal(r2.ok, false); assert.match(r2.error, /already has an order/); ok('second order on the same contract refused');
  __test.clearPriceCache(); price.set(SYM, 144); signalOnTick(TOK, 144); await settle(300); assert.equal(buys().length, b0); ok('144: not yet');
  __test.clearPriceCache(); price.set(SYM, 145.5); signalOnTick(TOK, 145.5); await settle(900);
  assert.equal(buys().length, b0 + 1); assert.equal(buys().at(-1).quantity, 2 * 65); assert.equal(buys().at(-1).price, 147);
  assert.equal(rules.get(SYM).sl, 130); ok('145.5: fired — 2 lots, LIMIT 147 (entry + 2), SL 130 armed; channel cap ignored');
  tick(160); await settle(); assert.equal(rules.get(SYM).sl, 145.5); ok('TP1 160 → SL to entry, same ladder as the channel trades');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  // armed BELOW the market: fires when the premium falls to it
  __test.clearPriceCache(); price.set(SYM, 150);
  r = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22650, optionType: 'CE', entry: 146, sl: 130, tp1: 160, tp2: 170, tp3: 185, lots: 1 });
  assert.equal(r.direction, 'down');
  __test.clearPriceCache(); price.set(SYM, 147); signalOnTick(TOK, 147); await settle(300); assert.equal(buys().length, b0 + 1);
  __test.clearPriceCache(); price.set(SYM, 145.8); signalOnTick(TOK, 145.8); await settle(900);
  assert.equal(buys().length, b0 + 2); ok('armed below (150 > 146): 147 waits, 145.8 fires');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  // cancel
  __test.clearPriceCache(); price.set(SYM, 140);
  r = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22650, optionType: 'CE', entry: 150, sl: 130, tp1: 160, tp2: 170, tp3: 185, lots: 1 });
  const c = await api('/api/signals/manual/cancel', { id: r.id }); assert.equal(c.ok, true);
  __test.clearPriceCache(); price.set(SYM, 150.5); signalOnTick(TOK, 150.5); await settle(500); assert.equal(buys().length, b0 + 2); ok('cancelled order never fires');
  // bad input
  r = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22650, optionType: 'CE', entry: 150, sl: 155, tp1: 160, tp2: 170, tp3: 185, lots: 1 });
  assert.match(r.error, /not below/); ok('SL above entry refused');
  r = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22700, optionType: 'CE', entry: 150, sl: 140, tp1: 160, tp2: 170, tp3: 185, lots: 1 });
  assert.match(r.error, /not listed/); ok('unknown strike refused');
  const list = await api('/api/signals/manual'); assert.equal(list.orders.length, 3); ok('list shows today\'s 3 orders');
  srv.close();
  __test.setSettings({ maxTrades: 3 });
}

// 12e) CHART DRAGS on a managed trade (Quick Trade on): the ladder keeps running
{
  __test.setClockOffset(Date.UTC(2026, 9, 26, 6, 30) - Date.now());       // 12:00 IST
  __test.setSettings({ mode: 'LIVE', lots: 1, maxTrades: 99 }); __test.clearPriceCache(); price.set(SYM, 147);
  const a3 = msg(CALL); await __test.handleMessage(a3, 'push'); await __test.handleMessage(msg(LEVELS, a3.id), 'push'); await settle(900);
  const tr = trades().at(-1); assert.equal(tr.status, 'OPEN');
  const lv = (x: any) => __test.setManagedLevels(SYM, x);
  let r: any = await lv({ sl: 150 });
  assert.equal(r.ok, false); assert.match(r.error, /below the current price/); ok('drag: SL above the price refused');
  tick(152); await settle();
  r = await lv({ sl: 149 }); assert.equal(r.ok, false); assert.match(r.error, /above your entry \(147\) until TP1/); ok('drag: SL above the entry refused before TP1 (price 152, SL 149)');
  r = await lv({ sl: 147 }); assert.equal(r.ok, true); ok('drag: SL exactly at the entry allowed');
  r = await lv({ sl: 138 }); assert.equal(r.ok, true); assert.equal(rules.get(SYM).sl, 138); assert.equal(r.nextTp, 164); assert.equal(r.tpIndex, 1);
  ok('drag: SL 130 → 138 reaches the exit engine; next target TP1 164');
  r = await lv({ tp: 185 }); assert.equal(r.ok, false); assert.match(r.error, /below TP2/); ok('drag: TP1 above TP2 refused');
  r = await lv({ tp: 160 }); assert.equal(r.ok, true); assert.equal(r.nextTp, 160); ok('drag: TP1 164 → 160');
  tick(159); await settle(); assert.equal(rules.get(SYM).sl, 138);
  tick(160); await settle(); assert.equal(rules.get(SYM).sl, 147); ok('ladder kept running: the dragged TP1 160 moves the SL to entry 147');
  assert.equal(trades().at(-1).status, 'OPEN'); ok('a drag does not hand the trade over (still OPEN, not MANUAL)');
  r = await lv({ sl: 165 }); assert.equal(r.ok, false); ok('drag: SL above the price refused (price 160)');
  tick(170); await settle();
  r = await lv({ sl: 168 }); assert.equal(r.ok, true); assert.equal(rules.get(SYM).sl, 168);
  tick(179); await settle(); assert.equal(rules.get(SYM).sl, 168); ok('a dragged SL above the next rung is kept (TP2 would lift only to 160)');
  tick(199); await settle(); assert.equal(rules.get(SYM).sl, 168); ok('TP3 → SL to TP1 (160), but the dragged 168 is higher and is kept');
  r = await lv({ tp: 230 }); assert.equal(r.ok, false); assert.match(r.error, /target is now 2× entry/); ok('after TP3: the 2× target cannot be dragged');
  r = await lv({ sl: 185 }); assert.equal(r.ok, true); tick(219); await settle(); assert.equal(rules.get(SYM).sl, 185); ok('after TP3 a dragged SL 185 stays put (no trailing)');
  await __test.closeTrade(tr.id, 'x'); await __test.reconcileLive();
  r = await lv({ sl: 150 }); assert.equal(r.ok, false); assert.match(r.error, /not being managed/); ok('closed trade: drag refused');
}

// 12f) HALF AT TP1 (2 Nov 2026) — ONLY WITH 2 OR MORE LOTS; ONE LOT ALLOWED AGAIN (16 Nov 2026)
{
  const srv = app.listen(0); const port = (srv.address() as any).port;
  const api = async (path: string, body?: any) => (await fetch(`http://127.0.0.1:${port}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  let r: any = await api('/api/signals/settings', { pin: '123456', lots: 1 });
  assert.equal(r.settings.lots, 1); ok('settings: 1 lot is accepted again (it was raised to 2)');
  r = await api('/api/signals/settings', { pin: '123456', lots: 0 }); assert.equal(r.settings.lots, 1); ok('settings: 0 lots is not a size — 1');
  r = await api('/api/signals/settings', { pin: '123456', lots: 3 }); assert.equal(r.settings.lots, 3);
  __test.setClockOffset(Date.UTC(2026, 9, 26, 7, 0) - Date.now());        // 12:30 IST
  for (const [lots, wantHalf] of [[2, 65], [3, 65], [4, 130]] as [number, number][]) {
    __test.setSettings({ mode: 'LIVE', lots, maxTrades: 99 }); __test.clearPriceCache(); price.set(SYM, 147);
    const a5 = msg(CALL); await __test.handleMessage(a5, 'push'); await __test.handleMessage(msg(LEVELS, a5.id), 'push'); await settle(900);
    const tr = trades().at(-1); assert.equal(tr.qty, lots * 65);
    tick(160); await settle(); assert.equal(orders.filter((o: any) => o.partial).length, lots === 2 ? 0 : [2, 3].includes(lots) ? 1 : 2);
    tick(164); await settle(300);
    const part = orders.filter((o: any) => o.partial).at(-1);
    assert.equal(part.quantity, wantHalf); assert.equal(rules.get(SYM).sl, 147);
    assert.equal(positions.get(SYM), lots * 65 - wantHalf);
    const row = trades().at(-1); assert.equal(row.part_status, 'DONE'); assert.equal(row.part_qty, wantHalf);
    tick(165); tick(170); await settle(); assert.equal(orders.filter((o: any) => o.partial && o.tradingsymbol === SYM).length, lots === 2 ? 1 : lots === 3 ? 2 : 3);
    ok(`${lots} lots: TP1 sells ${wantHalf / 65} lot (${wantHalf} qty) once, SL to entry, the rest stays on`);
    await __test.closeTrade(tr.id, 'x'); await __test.reconcileLive();
  }
  // a gap straight through TP1 and TP2 still books the half only once
  __test.setSettings({ lots: 2 }); __test.clearPriceCache(); price.set(SYM, 147);
  let a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  const before = orders.filter((o: any) => o.partial).length;
  tick(181); await settle(300);
  assert.equal(orders.filter((o: any) => o.partial).length, before + 1); assert.equal(rules.get(SYM).sl, 147); ok('gap through TP1 and TP2: half sold once, SL at entry (TP2 moves nothing)');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  // broker refuses the half: alert, full position stays, never retried into a double sale
  partialFail = true; __test.clearPriceCache(); price.set(SYM, 147);
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  tick(165); await settle(300); tick(166); await settle(200);
  assert.equal(trades().at(-1).part_status, 'FAILED'); assert.equal(positions.get(SYM), 130);
  assert.ok(events().some((e: string) => /selling half FAILED/.test(e))); ok('half refused by the broker: alert, full position kept, not retried');
  partialFail = false;
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  // MAX sizing: funds for only 1 lot → one lot is bought (it was skipped while 2 was the minimum),
  // and that one lot sells nothing at TP1
  __test.setSettings({ lots: 'MAX' as any }); fundsAvail = 12000; __test.clearPriceCache(); price.set(SYM, 147);
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  assert.equal(calls().at(-1).status, 'ENTERED'); assert.equal(trades().at(-1).qty, 65);
  const pm = orders.filter((o: any) => o.partial).length;
  tick(165); await settle(300); tick(166); await settle(200);
  assert.equal(orders.filter((o: any) => o.partial).length, pm); assert.equal(positions.get(SYM), 65); assert.equal(trades().at(-1).part_status, null);
  assert.equal(rules.get(SYM).sl, 147); ok('MAX with funds for 1 lot: 1 lot bought; at TP1 nothing sold, SL to entry');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  fundsAvail = 50000;
  // a 2-lot order that only half fills is a 1-lot trade: nothing to sell at TP1, and the alert does not say it will
  __test.setSettings({ mode: 'LIVE', lots: 2, maxTrades: 99 }); fillOnly = 65; __test.clearPriceCache(); price.set(SYM, 147);
  const evHalf = events().length;
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  fillOnly = null;
  assert.equal(orders.filter(o => o.transaction_type === 'BUY').at(-1).quantity, 130); assert.equal(trades().at(-1).qty, 65);
  const bought = events().slice(evHalf).find((e: string) => /BOUGHT/.test(e)) || '';
  assert.match(bought, /Only 65 of 130 filled/); assert.match(bought, /Rules: TP1 → SL to entry/); assert.doesNotMatch(bought, /sell half/);
  const ph = orders.filter((o: any) => o.partial).length;
  tick(165); await settle(300);
  assert.equal(orders.filter((o: any) => o.partial).length, ph); assert.equal(positions.get(SYM), 65); assert.equal(rules.get(SYM).sl, 147);
  ok('2 lots asked, 1 filled: a 1-lot trade — the alert says so, nothing sold at TP1');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  // and with both lots filled the alert still promises the half, as it did
  __test.clearPriceCache(); price.set(SYM, 147); const evTwo = events().length;
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  assert.match(events().slice(evTwo).find((e: string) => /BOUGHT/.test(e)) || '', /Rules: TP1 → sell half, SL to entry/); ok('2 lots filled: the alert says "TP1 → sell half, SL to entry"');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  // practice, one lot, all the way: nothing booked at TP1, P&L is one piece
  __test.setSettings({ mode: 'PRACTICE', lots: 1 }); __test.clearPriceCache(); price.set(SYM, 147);
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  const evBefore = events().length;
  tick(164); await settle(300); assert.equal(JSON.parse(trades().at(-1).ladder).sl, 147); assert.equal(trades().at(-1).part_status, null);
  assert.ok(!events().slice(evBefore).some((e: string) => /booked half|sold half/.test(e)));
  tick(199); await settle(200); tick(294); await settle(400);
  const p1 = trades().at(-1); assert.equal(p1.status, 'CLOSED'); assert.equal(p1.qty, 65); assert.match(p1.exit_reason, /2× entry target 294/);
  assert.equal(p1.pnl, (294 - 147) * 65); ok(`practice, 1 lot to the end: nothing booked at TP1, all out at 2× (294) → P&L +${p1.pnl}`);
  // practice: half booked on paper, P&L splits both parts
  __test.setSettings({ mode: 'PRACTICE', lots: 2 }); __test.clearPriceCache(); price.set(SYM, 147);
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  tick(164); await settle(300); tick(147); await settle(300);
  const pr = trades().at(-1); assert.equal(pr.status, 'CLOSED'); assert.equal(pr.part_qty, 65);
  assert.equal(pr.pnl, (164 - 147) * 65 + (147 - 147) * 65); ok(`practice: half booked at 164, rest out at entry → P&L +${pr.pnl}`);
  // practice, all the way: half at TP1, SL to TP1 at TP3, the rest out at 2× entry
  __test.setSettings({ mode: 'PRACTICE', lots: 2 }); __test.clearPriceCache(); price.set(SYM, 147);
  a6 = msg(CALL); await __test.handleMessage(a6, 'push'); await __test.handleMessage(msg(LEVELS, a6.id), 'push'); await settle(900);
  tick(164); await settle(300); tick(199); await settle(200);
  assert.equal(JSON.parse(trades().at(-1).ladder).sl, 164);
  tick(294); await settle(400);
  const pd = trades().at(-1); assert.equal(pd.status, 'CLOSED'); assert.match(pd.exit_reason, /2× entry target 294/);
  assert.equal(pd.pnl, (164 - 147) * 65 + (294 - 147) * 65); ok(`practice to the end: half at 164, rest at 2× (294) → P&L +${pd.pnl}`);
  // My Order (manual) trades are not split
  __test.setSettings({ mode: 'LIVE', lots: 2, maxTrades: 99 }); __test.clearPriceCache(); price.set(SYM, 140);
  const mo = await api('/api/signals/manual', { underlying: 'NIFTY', strike: 22650, optionType: 'CE', entry: 145, sl: 130, tp1: 160, tp2: 170, tp3: 185, lots: 2 });
  assert.equal(mo.ok, true); __test.clearPriceCache(); price.set(SYM, 145.5); signalOnTick(TOK, 145.5); await settle(900);
  const pb = orders.filter((o: any) => o.partial).length; tick(161); await settle(300);
  assert.equal(orders.filter((o: any) => o.partial).length, pb); ok('My Order trades are not split at TP1');
  tick(171); await settle(); assert.equal(rules.get(SYM).sl, 160); assert.ok(!rules.get(SYM).tpOn); ok('My Order keeps the classic ladder: TP2 → SL to TP1, no 2× target');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  srv.close();
}

// 12g) DHAN HOLD (11 Nov 2026): LIVE chosen on Zerodha does not trade on Dhan
// until LIVE is picked again while the app is on Dhan.
{
  const srv = app.listen(0); const port = (srv.address() as any).port;
  const api = async (path: string, body?: any) => (await fetch(`http://127.0.0.1:${port}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  __test.setClockOffset(Date.UTC(2026, 9, 28, 7, 30) - Date.now());        // Wed 28 Oct 13:00 IST (a fresh day: no trades yet)
  let r: any = await api('/api/signals/settings', { pin: '123456', mode: 'LIVE', lots: 2, maxTrades: 99 });
  assert.equal(r.settings.liveBroker, 'kite'); ok('LIVE chosen on Zerodha is remembered as kite');
  brokerNow = 'dhan';
  r = await api('/api/signals/status'); assert.equal(r.broker, 'dhan'); assert.equal(r.dhanHold, true); ok('status reports the Dhan hold');
  const before = orders.length; __test.clearPriceCache(); price.set(SYM, 147);
  const ah = msg(CALL); await __test.handleMessage(ah, 'push'); await __test.handleMessage(msg(LEVELS, ah.id), 'push'); await settle(900);
  assert.equal(orders.length, before); assert.equal(calls().at(-1).status, 'SKIPPED'); assert.match(calls().at(-1).reason, /pick Live again/);
  ok('on Dhan with LIVE from Zerodha: channel call skipped, no order');
  r = await api('/api/signals/settings', { pin: '123456', mode: 'LIVE' });
  assert.equal(r.settings.liveBroker, 'dhan'); r = await api('/api/signals/status'); assert.equal(r.dhanHold, false);
  __test.clearPriceCache(); price.set(SYM, 147);
  const ag = msg(CALL); await __test.handleMessage(ag, 'push'); await __test.handleMessage(msg(LEVELS, ag.id), 'push'); await settle(900);
  assert.ok(orders.length > before, 'an order after re-picking LIVE'); assert.equal(trades().at(-1).mode, 'LIVE');
  ok('LIVE picked again on Dhan: the next call is bought');
  await __test.closeTrade(trades().at(-1).id, 'x'); await __test.reconcileLive();
  brokerNow = 'kite';
  srv.close();
}

// 12h) TRAILING SL SWITCH (27 Nov 2026): off in the Rules for new trades, and on/off
// on an open trade at any time. Off: the stop never moves by itself; the targets,
// the chart drag and the 2× entry exit still work. On again: it catches up.
{
  const srv = app.listen(0); const port = (srv.address() as any).port;
  const api = async (path: string, body?: any) => (await fetch(`http://127.0.0.1:${port}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  __test.setClockOffset(Date.UTC(2026, 9, 29, 5, 0) - Date.now());         // Thu 29 Oct 10:30 IST
  let r: any = await api('/api/signals/settings', { trailSl: false });
  assert.equal(r.ok, false); ok('the Rules switch needs the PIN');
  r = await api('/api/signals/settings', { pin: '123456', mode: 'LIVE', lots: 1, trailSl: false });
  assert.equal(r.settings.trailSl, false); assert.equal(__test.settings.mode, 'LIVE'); ok('trailing SL off saved for new trades');
  __test.clearPriceCache(); price.set(SYM, 147);
  const at = msg(CALL); await __test.handleMessage(at, 'push'); await __test.handleMessage(msg(LEVELS, at.id), 'push'); await settle(900);
  const tr = () => trades().at(-1); const id = tr().id;
  assert.equal(tr().status, 'OPEN'); assert.equal(JSON.parse(tr().ladder).trailOff, true);
  assert.ok(events().some(e => /BOUGHT[\s\S]*Trailing SL is OFF and it is NRML — the app will not sell it[\s\S]*Only its SL ₹130 or you/.test(e))); ok('bought with trailing off; the buy alert says so');
  tick(165); await settle(300);
  assert.equal(rules.get(SYM).sl, 130); assert.ok(events().some(e => e.includes('TP1 hit — trailing SL is off, SL stays'))); ok('TP1 → the SL stays at 130 (and the alert says why)');
  assert.equal(signalManagedLevels(SYM)?.trailOff, true); assert.equal(signalManagedLevels(SYM)?.nextTp, 179); ok('the chart still gets the next TP line (TP2 179) and is told the SL is fixed');
  r = await api('/api/signals/levels', { tradingsymbol: SYM, sl: 140 });
  assert.equal(r.ok, true); assert.equal(rules.get(SYM).sl, 140); ok('a drag of the SL line moves it (130 → 140)');
  tick(200); await settle(300); assert.equal(rules.get(SYM).sl, 140); ok('TP3 → still 140, where he put it');
  r = await api('/api/signals/trail', { id, on: true });
  assert.equal(r.ok, true); assert.equal(r.trailOff, false); assert.equal(rules.get(SYM).sl, 164); ok('switched ON after TP3 → SL catches up to TP1 164 at once');
  __test.setOwner('777');
  await __test.onBotUpdate({ update_id: 2, callback_query: { id: 'q2', from: { id: 777 }, data: `trail:${id}` } });
  assert.equal(JSON.parse(tr().ladder).trailOff, true); assert.equal(rules.get(SYM).sl, 164); ok('the Telegram button turns it off again; the SL stays at 164');
  r = await api('/api/signals/trail', { id, on: false }); assert.match(r.message, /already off/); ok('pressing off twice changes nothing');
  r = await api('/api/signals/status'); assert.equal(r.trades.find((x: any) => x.id === id).ladder.trailOff, true); ok('the page sees the switch state');
  // 2 × ENTRY WITH TRAILING OFF (30 Nov 2026): nothing is sold; it is his to sell.
  assert.equal(rules.get(SYM).tpOn, false); ok('with trailing off the exit engine\'s 2× target leg is off too');
  tick(294); await settle(); await __test.housekeeping(); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'OPEN'); assert.equal(positions.get(SYM), 65); assert.equal(rules.get(SYM).status, 'ACTIVE');
  assert.ok(events().some(e => e.includes('2× entry reached — trailing SL is off, nothing is sold'))); ok('2× entry reached with trailing off: nothing sold, said once');
  tick(310); await settle(); tick(296); await settle(); assert.equal(tr().status, 'OPEN'); assert.equal(events().filter(e => e.includes('2× entry reached — trailing')).length, 1); ok('and still his above it; the note is not repeated');
  r = await api('/api/signals/trail', { id, on: true });
  assert.equal(rules.get(SYM).tpOn, true); ok('switched back on: the 2× target leg is on again');
  tick(296); await settle(); await __test.housekeeping(); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'CLOSED'); assert.equal(tr().exit_price, 296); assert.match(tr().exit_reason, /2× entry target 294 hit/); ok('and with the price already past 2× the next tick sells everything, as the rule says');
  r = await api('/api/signals/trail', { id, on: true }); assert.equal(r.ok, false); ok('a closed trade has no switch');
  r = await api('/api/signals/settings', { pin: '123456', trailSl: true }); assert.equal(r.settings.trailSl, true);
  __test.clearPriceCache(); price.set(SYM, 147);
  const au = msg(CALL); await __test.handleMessage(au, 'push'); await __test.handleMessage(msg(LEVELS, au.id), 'push'); await settle(900);
  assert.equal(JSON.parse(tr().ladder).trailOff, undefined); tick(165); await settle(300); assert.equal(rules.get(SYM).sl, 147);
  ok('back on in the Rules: the next trade trails as before (TP1 → SL to entry 147)');
  await __test.closeTrade(tr().id, 'x'); await __test.reconcileLive();
  // NRML / MIS in the Rules (30 Nov 2026): NRML unless he chooses MIS; needs the PIN like the other rules
  const lastBuy = () => orders.filter((o: any) => o.transaction_type === 'BUY').at(-1);
  assert.equal(__test.settings.product, 'NRML'); assert.equal(lastBuy().product, 'NRML');
  r = await api('/api/signals/settings', { product: 'MIS' }); assert.equal(r.ok, false);
  r = await api('/api/signals/settings', { pin: '123456', product: 'MIS' }); assert.equal(r.settings.product, 'MIS');
  __test.clearPriceCache(); price.set(SYM, 147);
  const am = msg(CALL); await __test.handleMessage(am, 'push'); await __test.handleMessage(msg(LEVELS, am.id), 'push'); await settle(900);
  assert.equal(tr().status, 'OPEN'); assert.equal(lastBuy().product, 'MIS'); ok('MIS chosen in the Rules: the next buy is MIS');
  await __test.closeTrade(tr().id, 'x'); await __test.reconcileLive();
  r = await api('/api/signals/settings', { pin: '123456', product: 'XYZ' }); assert.equal(r.settings.product, 'MIS'); ok('anything but NRML or MIS is ignored');
  r = await api('/api/signals/settings', { pin: '123456', product: 'NRML' }); assert.equal(r.settings.product, 'NRML');

  // HIS TO SELL (30 Nov 2026): "never exit a NRML trade when it's off. MIS trades will of course exit as per the brokers rule".
  const buy = async () => { __test.clearPriceCache(); price.set(SYM, 147); const m = msg(CALL); await __test.handleMessage(m, 'push'); await __test.handleMessage(msg(LEVELS, m.id), 'push'); await settle(900); return tr().id; };
  const sells = () => orders.filter((o: any) => o.transaction_type === 'SELL').length;
  // NRML, trailing off, 2 lots
  r = await api('/api/signals/settings', { pin: '123456', product: 'NRML', trailSl: false, lots: 2 });
  __test.setClockOffset(Date.UTC(2026, 9, 29, 6, 0) - Date.now());         // Thu 29 Oct 11:30 IST
  let hid = await buy(); const s0 = sells();
  assert.equal(tr().qty, 130); assert.deepEqual([JSON.parse(tr().ladder).product, JSON.parse(tr().ladder).trailOff], ['NRML', true]); assert.equal(rules.get(SYM).tpOn, false);
  assert.ok(events().some(e => /BOUGHT[\s\S]*Trailing SL is OFF and it is NRML — the app will not sell it/.test(e))); ok('NRML, trailing off, 2 lots: bought, and the alert says the app will not sell it');
  tick(165); await settle(400); assert.equal(tr().part_status, null); assert.equal(positions.get(SYM), 130); assert.equal(sells(), s0); ok('TP1 with 2 lots: no half is sold');
  tick(200); await settle(300); tick(294); await settle(300); tick(320); await settle(300); assert.equal(tr().status, 'OPEN'); assert.equal(sells(), s0); assert.equal(rules.get(SYM).sl, 130); ok('TP3, 2× entry and beyond: nothing sold, SL still the message\'s 130');
  __test.setClockOffset(Date.UTC(2026, 9, 29, 9, 46) - Date.now());         // 15:16 IST
  await __test.housekeeping(); await settle(300); await __test.housekeeping(); await settle(300);
  assert.equal(tr().status, 'OPEN'); assert.equal(positions.get(SYM), 130); assert.equal(sells(), s0);
  assert.equal(events().filter(e => e.includes('was NOT squared off at 15:15')).length, 1); ok('3:15 PM: NOT squared off; he is told once');
  __test.setClockOffset(Date.UTC(2026, 9, 30, 4, 45) - Date.now());         // Fri 30 Oct 10:15 IST — the next day
  await __test.housekeeping(); await settle(300); tick(250); await settle(300);
  assert.equal(tr().status, 'OPEN'); assert.equal(tr().id, hid); assert.equal(sells(), s0); assert.equal(signalManagedLevels(SYM)?.trailOff, true); ok('the next morning it is still open and still on the chart');
  r = await api('/api/signals/levels', { tradingsymbol: SYM, sl: 200 }); assert.equal(r.ok, true); assert.equal(rules.get(SYM).sl, 200); ok('he drags the SL line to 200');
  tick(199); await settle(); await __test.housekeeping(); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'CLOSED'); assert.match(tr().exit_reason, /SL 200 hit/); ok('the SL he set is what sells it');
  // NRML, trailing off, then his own Exit
  hid = await buy(); tick(165); await settle(300);
  r = await api('/api/signals/exit', { id: hid }); await settle(600); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'CLOSED'); ok('his own Exit sells it at any time');
  // MIS, trailing off: the afternoon square-off still applies
  r = await api('/api/signals/settings', { pin: '123456', product: 'MIS', trailSl: false, lots: 1 });
  __test.setClockOffset(Date.UTC(2026, 9, 30, 6, 0) - Date.now());
  hid = await buy(); assert.equal(JSON.parse(tr().ladder).product, 'MIS'); tick(294); await settle(300); assert.equal(tr().status, 'OPEN');
  __test.setClockOffset(Date.UTC(2026, 9, 30, 9, 46) - Date.now()); await __test.housekeeping(); await settle(400); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'CLOSED'); assert.match(tr().exit_reason, /square-off/); ok('MIS with trailing off: nothing sold at 2×, but squared off at 3:15 PM');
  // NRML, trailing ON: as before
  r = await api('/api/signals/settings', { pin: '123456', product: 'NRML', trailSl: true, lots: 1 });
  __test.setClockOffset(Date.UTC(2026, 9, 30, 6, 30) - Date.now());
  hid = await buy(); assert.equal(rules.get(SYM).tpOn, true);
  __test.setClockOffset(Date.UTC(2026, 9, 30, 9, 46) - Date.now()); await __test.housekeeping(); await settle(400); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'CLOSED'); assert.match(tr().exit_reason, /square-off/); ok('NRML with trailing ON: the rules and the 3:15 PM square-off as before');
  // switching trailing off on an open NRML trade puts it in his hands from then on
  __test.setClockOffset(Date.UTC(2026, 10, 2, 6, 0) - Date.now());           // Mon 2 Nov 11:30 IST
  hid = await buy(); r = await api('/api/signals/trail', { id: hid, on: false });
  assert.match(events().find(e => e.includes('Trailing SL is OFF for')) || '', /NRML\)\. The app will not sell it/);
  __test.setClockOffset(Date.UTC(2026, 10, 2, 9, 46) - Date.now()); await __test.housekeeping(); await settle(400);
  assert.equal(tr().status, 'OPEN'); ok('trailing switched off on an open NRML trade: from then on it is not squared off either');
  r = await api('/api/signals/trail', { id: hid, on: true }); await __test.housekeeping(); await settle(400); await __test.reconcileLive(); await settle();
  assert.equal(tr().status, 'CLOSED'); ok('switched back on after 3:15 PM: the square-off applies again and closes it');
  srv.close();
}

// 13) bot: only the owner may press buttons
__test.setOwner('777');
await __test.onBotUpdate({ update_id: 1, callback_query: { id: 'q', from: { id: 1 }, data: `exit:${trades().at(-1).id}` } });
ok('stranger button press refused (no crash, no exit)');

console.log(`\n${n} passed`);
fs.rmSync(dbFile, { force: true });
process.exit(0);
