// The screener's own store: one row per stock, refreshed by the nightly crawl.
// A SQLite file on the service's volume (DATA_DIR, /data on Railway).
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dir, { recursive: true });
const db = new Database(path.join(dir, 'fundamentals.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS stocks (
  path TEXT PRIMARY KEY,          -- Screener path, e.g. /company/TCS/consolidated/
  name TEXT NOT NULL,
  industry TEXT,                  -- from the industry list
  list_json TEXT,                 -- the row from Screener's industry list
  list_at TEXT,
  deep_json TEXT,                 -- metrics.flat(): figures worked out from the company page
  deep_at TEXT,
  fail_count INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
`);

const q = {
  upList: db.prepare(`INSERT INTO stocks (path, name, industry, list_json, list_at) VALUES (@path, @name, @industry, @json, @at)
    ON CONFLICT(path) DO UPDATE SET name=@name, industry=@industry, list_json=@json, list_at=@at`),
  upDeep: db.prepare(`UPDATE stocks SET deep_json=@json, deep_at=@at, fail_count=0 WHERE path=@path`),
  fail: db.prepare(`UPDATE stocks SET fail_count=fail_count+1 WHERE path=?`),
  all: db.prepare(`SELECT path, name, industry, list_json, list_at, deep_json, deep_at FROM stocks`),
  todo: db.prepare(`SELECT path FROM stocks WHERE (deep_at IS NULL OR deep_at < ?) AND fail_count < 4 ORDER BY deep_at IS NOT NULL, deep_at`),
  counts: db.prepare(`SELECT COUNT(*) total, SUM(deep_json IS NOT NULL) deep, MIN(deep_at) oldest, MAX(deep_at) newest, MAX(list_at) listAt FROM stocks`),
  prune: db.prepare(`DELETE FROM stocks WHERE list_at < ?`),
  getMeta: db.prepare(`SELECT v FROM meta WHERE k=?`),
  setMeta: db.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`),
};

module.exports = {
  db,
  upsertList: db.transaction((rows) => { for (const r of rows) q.upList.run(r); }),
  saveDeep: (path, flat) => q.upDeep.run({ path, json: JSON.stringify(flat), at: new Date().toISOString() }),
  fail: (p) => q.fail.run(p),
  all: () => q.all.all(),
  todo: (before) => q.todo.all(before).map((r) => r.path),
  counts: () => q.counts.get(),
  prune: (before) => q.prune.run(before),
  meta: (k) => q.getMeta.get(k)?.v ?? null,
  setMeta: (k, v) => q.setMeta.run(k, String(v)),
};
