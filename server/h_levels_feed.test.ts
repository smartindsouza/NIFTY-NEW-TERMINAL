import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { parseTagText, checkSet, colourOf, symbolFor } from './h_levels_reader';
import { fileLevels } from './h_levels_feed';

// Readings the OCR really produced on the channel's screenshots (Nov–Dec 2026).
assert.equal(parseTagText('26,486.00'), 26486);
assert.equal(parseTagText('325,644.00'), 25644);   // stray mark in front
assert.equal(parseTagText('25644.00'), 25644);     // comma missed
assert.equal(parseTagText('24.782.00'), 24782);    // comma read as a dot
assert.equal(parseTagText('56,848.'), null);       // digits lost: refuse, never guess
assert.equal(parseTagText(''), null);
// Tag colours as sampled from the pictures; the teal price tag is not a level.
assert.equal(colourOf(247, 68, 72), 'red'); assert.equal(colourOf(246, 179, 30), 'orange');
assert.equal(colourOf(74, 152, 76), 'green'); assert.equal(colourOf(15, 140, 124), null);
assert.equal(colourOf(255, 255, 255), null);
assert.equal(symbolFor([26486, 25973, 25450, 25043, 24547, 23917]), 'NIFTY');
assert.equal(symbolFor([64000, 61679, 59853, 58560, 56848, 55931]), 'BANKNIFTY');
const T = (colour: any, value: number, centreFill = 1) => ({ colour, value, x0: 0, x1: 0, y0: 0, y1: 0, lineFill: 1, centreFill });
const ok = checkSet([T('red', 26486), T('red', 25973), T('orange', 25450), T('orange', 25043), T('green', 24547), T('green', 23917)]);
assert.ok(ok.ok && ok.symbol === 'NIFTY' && ok.levels.join() === '26486,25973,25450,25043,24547,23917');
// 27 Nov: a red price tag (25,884.50) beside the 25,875 level — the whole-number one on its line wins.
const pr = checkSet([T('red', 26500), T('red', 25884.5, 0.3), T('red', 25875), T('orange', 25330), T('orange', 24782), T('green', 24361), T('green', 23992)]);
assert.ok(pr.ok && pr.levels.join() === '26500,25875,25330,24782,24361,23992');
assert.equal(checkSet([T('red', 26486), T('orange', 25450), T('orange', 25043), T('green', 24547), T('green', 23917)]).ok, false);
assert.equal(checkSet([T('red', 26486), T('red', 25973), T('orange', 26450), T('orange', 25043), T('green', 24547), T('green', 23917)]).ok, false); // out of order

// Filing: fills the journal and the chart's levels, but never replaces levels he typed.
const db = new Database(':memory:');
db.exec(`CREATE TABLE h_levels_v2 (symbol TEXT NOT NULL, date TEXT NOT NULL, levels TEXT NOT NULL, note TEXT DEFAULT '', created_at INTEGER, updated_at INTEGER, PRIMARY KEY (symbol, date));
         CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);`);
const L = [26486, 25973, 25450, 25043, 24547, 23917];
assert.deepEqual(fileLevels(db, '2026-12-14', 'NIFTY', L, '08:02'), { saved: true, text: 'saved' });
assert.equal(JSON.parse((db.prepare("SELECT value FROM app_settings WHERE key='h_levels'").get() as any).value).join(), L.join());
assert.match((db.prepare("SELECT note FROM h_levels_v2 WHERE symbol='NIFTY'").get() as any).note, /^auto from Telegram/);
assert.equal(fileLevels(db, '2026-12-14', 'NIFTY', L, '08:30').saved, true);                       // its own row: updated
fileLevels(db, '2026-12-14', 'BANKNIFTY', [64000, 61679, 59853, 58560, 56848, 55931], '08:02');
assert.ok(db.prepare("SELECT 1 FROM app_settings WHERE key='h_levels_BANKNIFTY'").get());
db.prepare("INSERT INTO h_levels_v2 VALUES ('NIFTY','2026-12-15',?, 'auto from chart indicator', 0, 0)").run(JSON.stringify([1, 2, 3, 4, 5, 6]));
const kept = fileLevels(db, '2026-12-15', 'NIFTY', L, '08:02');
assert.equal(kept.saved, false); assert.match(kept.text, /kept yours/);
assert.equal((db.prepare("SELECT levels FROM h_levels_v2 WHERE date='2026-12-15'").get() as any).levels, '[1,2,3,4,5,6]');
console.log('h levels feed: all checks passed');
