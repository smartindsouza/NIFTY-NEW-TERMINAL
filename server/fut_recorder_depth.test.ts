// The 5-level book (11 Dec 2026): levels 2-5 and order counts are kept, and an
// existing table from before is widened, not replaced.   npx tsx server/fut_recorder_depth.test.ts
import assert from 'node:assert/strict';
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';
import Database from 'better-sqlite3';
process.env.KITE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'futdepth-'));
const { __test } = await import('./fut_recorder');
const FUT = 13579; const now = Date.parse('2026-12-14T10:00:00+05:30');
Object.assign(__test.env, { now: () => now, token: () => FUT, kind: () => 'kite', tradingDay: () => true });
// an old-style table with a row in it
const file = path.join(process.env.KITE_DATA_DIR!, 'old.db');
const old = new Database(file);
old.exec(`CREATE TABLE fut_ticks (id INTEGER PRIMARY KEY, ts INTEGER, ex_ts INTEGER, ltt INTEGER, ltp INTEGER, ltq INTEGER, vol INTEGER, bid INTEGER, bid_q INTEGER, ask INTEGER, ask_q INTEGER, tbq INTEGER, tsq INTEGER, oi INTEGER);
  CREATE TABLE fut_days (day TEXT PRIMARY KEY, token INTEGER);`);
old.prepare('INSERT INTO fut_ticks (ts, ltp) VALUES (?, ?)').run(now - 1000, 2500000); old.close();
__test.openStore(file);
const lv = (p: number, q: number, o: number) => ({ price: p, quantity: q, orders: o });
__test.tap({ instrument_token: FUT, last_price: 25000, last_traded_quantity: 65, volume_traded: 1000, total_buy_quantity: 1, total_sell_quantity: 1, oi: 1,
  exchange_timestamp: new Date(now), last_trade_time: new Date(now),
  depth: { buy: [lv(24999.5, 130, 2), lv(24999, 650, 9), lv(24998.5, 65, 1), lv(24998, 1300, 20), lv(24997.5, 195, 3)],
           sell: [lv(25000.5, 195, 3), lv(25001, 260, 4), lv(25001.5, 65, 1), lv(25002, 3250, 41), lv(25002.5, 130, 2)] } });
const r = __test.dayRows('2026-12-14');
assert.equal(r.rows.length, 2, 'old row kept beside the new one');
const row = Object.fromEntries(__test.COLS.map((c: string, i: number) => [c, r.rows[1][i]]));
assert.deepEqual([row.bid_o, row.ask_o, row.bid2, row.bid2_q, row.bid2_o, row.ask4, row.ask4_q, row.ask4_o, row.bid5, row.ask5_o],
  [2, 3, 2499900, 650, 9, 2500200, 3250, 41, 2499750, 2]);
const oldRow = Object.fromEntries(__test.COLS.map((c: string, i: number) => [c, r.rows[0][i]]));
assert.equal(oldRow.bid2, null); assert.equal(oldRow.ltp, 2500000);
console.log('fut_recorder depth: all checks passed');
