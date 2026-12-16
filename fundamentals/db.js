// The screener's own store: one record per stock, refreshed by the nightly crawl.
// A plain JSON file on the service's volume (DATA_DIR, /data on Railway), held in
// memory and written back every 30 seconds while it is changing. No native
// module: the first build used better-sqlite3 and the container crash-looped on
// Railway without a word (15 Dec 2026), which took the whole app down.
const path = require('path');
const fs = require('fs');
const os = require('os');

let dir = process.env.DATA_DIR || path.join(__dirname, 'data');
try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
catch (e) { console.error('[store] cannot write to', dir, '-', e.message, '- using a temporary folder; the list will not survive a restart'); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fund-')); }
const file = path.join(dir, 'stocks.json');

let data = { stocks: {}, meta: {} };
try { if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8')); }
catch (e) { console.error('[store] could not read', file, '-', e.message, '- starting empty'); }
data.stocks = data.stocks || {}; data.meta = data.meta || {};

let dirty = false;
function flush() {
  if (!dirty) return;
  dirty = false;
  try { fs.writeFileSync(file + '.tmp', JSON.stringify(data)); fs.renameSync(file + '.tmp', file); }
  catch (e) { console.error('[store] write failed:', e.message); }
}
setInterval(flush, 30000).unref();
process.on('SIGTERM', () => { flush(); process.exit(0); });
const touch = () => { dirty = true; };

module.exports = {
  // rows: { path, name, industry, json (the industry-list row, as text), at }
  upsertList(rows) {
    for (const r of rows) {
      const s = data.stocks[r.path] || (data.stocks[r.path] = { fail: 0 });
      s.name = r.name; s.industry = r.industry; s.list = JSON.parse(r.json); s.listAt = r.at;
    }
    touch();
  },
  saveDeep(p, flat) { const s = data.stocks[p]; if (!s) return; s.deep = flat; s.deepAt = new Date().toISOString(); s.fail = 0; touch(); },
  fail(p) { const s = data.stocks[p]; if (s) { s.fail = (s.fail || 0) + 1; touch(); } },
  all() { return Object.entries(data.stocks).map(([p, s]) => ({ path: p, name: s.name, industry: s.industry, list: s.list || {}, listAt: s.listAt, deep: s.deep || null, deepAt: s.deepAt || null })); },
  // Not read since `before`, never-read ones first, oldest next.
  get: (p) => data.stocks[p] || null,
  // A named object kept in the same file (watchlists, score history, alerts). Call touch() after changing it.
  obj(k, def) { if (!data[k] || typeof data[k] !== 'object') data[k] = def; return data[k]; },
  touch,
  todo(before, v) {
    return Object.entries(data.stocks).filter(([, s]) => (!s.deepAt || s.deepAt < before || !s.deep || s.deep.v !== v) && (s.fail || 0) < 4)
      .sort((a, b) => (a[1].deepAt || '').localeCompare(b[1].deepAt || '')).map(([p]) => p);
  },
  counts() {
    const v = Object.values(data.stocks), d = v.filter((s) => s.deepAt).map((s) => s.deepAt).sort();
    return { total: v.length, deep: d.length, oldest: d[0] || null, newest: d[d.length - 1] || null, listAt: v.reduce((m, s) => (s.listAt > m ? s.listAt : m), '') || null };
  },
  prune(before) { for (const p of Object.keys(data.stocks)) if (!data.stocks[p].listAt || data.stocks[p].listAt < before) delete data.stocks[p]; touch(); },
  meta: (k) => data.meta[k] ?? null,
  setMeta(k, v) { data.meta[k] = String(v); touch(); },
  flush,
};
