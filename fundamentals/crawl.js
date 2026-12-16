// THE NIGHTLY CRAWL (15 Dec 2026). Martin chose it over a Screener login: the
// screener needs every stock's figures side by side, and Screener's own
// screening needs an account. So each night this reads
//   1. Screener's industry lists (about 330 pages): every listed company with
//      its price, P/E, market cap, yield, ROCE and latest-quarter growth;
//   2. each company's page (about 3,350) and its 30-day volume, from which
//      metrics.js works out the rest (ROE, growth, debt, holdings and so on).
// It goes out through the Bangalore proxy the terminal trades through, so it
// NEVER runs in market hours (09:00-15:45 IST, Mon-Fri): it pauses and resumes.
const scr = require('./screener');
const store = require('./db');
const { build, flat, FLAT_V } = require('./metrics');
const { behaviour } = require('./risk');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = { running: false, phase: 'idle', done: 0, total: 0, errors: 0, startedAt: null, finishedAt: store.meta('crawl_finished'), note: '' };

function istNow() { return new Date(Date.now() + 5.5 * 3600 * 1000); }
function marketHours() {
  const d = istNow(), day = d.getUTCDay(), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return day >= 1 && day <= 5 && mins >= 9 * 60 && mins <= 15 * 60 + 45;
}
async function waitForQuiet() {
  while (marketHours()) { state.note = 'Paused for market hours'; await sleep(5 * 60 * 1000); }
  state.note = '';
}

// Run fn over items, a few at a time, backing off when Screener says slow down.
// On a 429 the whole queue rests (2 minutes, then 4, up to 6), and the rest eases
// off again after every 40 pages that go through. The first version slept each
// worker up to 6 minutes and never eased off: one bad patch left the read at a
// crawl for the rest of the night (16 Dec 2026).
async function pool(items, workers, gapMs, fn) {
  let i = 0, slow = 0, okRun = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (i < items.length) {
      const it = items[i++];
      await waitForQuiet();
      for (let tryNo = 0; tryNo < 3; tryNo++) {
        try { await fn(it); if (++okRun % 40 === 0 && slow > 0) slow--; if (!slow) state.note = ''; break; } catch (e) {
          if (e.status === 429 || e.status === 403) { slow = Math.min(slow + 1, 3); state.slowdowns = (state.slowdowns || 0) + 1; state.note = `Screener asked to slow down (${e.status}), resting ${2 * slow} min`; scr.hold(120000 * slow); await sleep(120000 * slow); }
          else if (tryNo < 2) await sleep(3000);
          if (tryNo === 2) { state.errors++; store.fail(it.path || it); }
        }
      }
      state.done++;
      await sleep(gapMs);
    }
  }));
}

async function crawlLists() {
  state.phase = 'lists';
  const inds = await scr.industries();
  if (inds.length < 50) throw new Error('Screener industry list looks wrong: ' + inds.length);
  if (process.env.CRAWL_LIMIT) inds.length = Number(process.env.CRAWL_LIMIT); // for a local test only
  const started = new Date().toISOString();
  state.total = inds.length; state.done = 0;
  await pool(inds, 2, 50, async (ind) => {
    let page = 1, pages = 1;
    do {
      const r = await scr.industryPage(ind.path, page);
      pages = r.pages || 1;
      const at = new Date().toISOString();
      store.upsertList(r.rows.map((x) => ({ path: x.path, name: x.name, industry: ind.name, json: JSON.stringify(x), at })));
      page++;
      if (page <= pages) await sleep(600);
    } while (page <= pages);
  });
  // A company that has left every list for a week is dropped (delisted or merged).
  if (state.errors < 10) store.prune(new Date(Date.now() - 7 * 864e5).toISOString());
  store.setMeta('lists_at', started);
}

const lastOf = (a) => (a && a.length ? a[a.length - 1][1] : null);
// One company's flat record. The crawl reads fresh pages; the comparison (o.fresh
// false) may use pages read in the last 6 hours.
async function readFlat(p, o = { fresh: true }) {
  const d = await scr.company(p, o);
  if (!d) return null;
  const stop = (e) => { if (e.status === 429 || e.status === 403) throw e; return null; }; // otherwise the figure stays unavailable
  const ch = await scr.chart(d.id, 'Price-DMA50-DMA200-Volume', 30, o).catch(stop);
  // A 5-year median P/E moves slowly: the crawl reads it once a week, not every night.
  const prev = store.get(p)?.deep;
  let medPE = prev?.medPE ?? null, medPEAt = prev?.medPEAt || null;
  if (!medPEAt || Date.now() - new Date(medPEAt).getTime() > 7 * 864e5) {
    const pe = await scr.chart(d.id, 'Price to Earning-Median PE', 1825, o).catch(stop);
    if (pe) { medPE = lastOf(pe['Median PE']); medPEAt = new Date().toISOString(); }
  }
  const b = build(d, Object.assign({ medPE }, ch ? { volume: ch.Volume, price: ch.Price, dma: { dma50: lastOf(ch.DMA50), dma200: lastOf(ch.DMA200) } } : {}));
  const f = flat(d, b); f.medPEAt = medPEAt;
  // Unusual-trading flags for the penny-risk reading, from the same 30 days.
  const beh = ch ? behaviour(ch.Price, ch.Volume) : null;
  if (beh) { f.circDays = beh.circDays; f.mv1m = beh.mv1m; f.volSpike = beh.volSpike; }
  return f;
}
async function deepOne(p) {
  const f = await readFlat(p);
  if (!f) { store.fail(p); return; }
  store.saveDeep(p, f);
}

async function run(opts = {}) {
  if (state.running) return;
  Object.assign(state, { running: true, errors: 0, done: 0, total: 0, startedAt: new Date().toISOString(), note: '' });
  try {
    await waitForQuiet();
    // The lists take ten minutes; a restart (every deploy) within 12 hours of the last read skips them.
    const la = store.meta('lists_at');
    if (opts.all || !la || Date.now() - new Date(la).getTime() > 12 * 3600 * 1000 || !store.counts().total) await crawlLists();
    state.phase = 'companies';
    // Everything not read in the last three nights, never-read ones first.
    const todo = store.todo(opts.all ? '9999' : new Date(Date.now() - 68 * 3600 * 1000).toISOString(), FLAT_V); // every third night: results change quarterly, and prices come from the lists nightly
    // Watched stocks are re-read every night, ahead of the rest (Phase 6).
    const wl = store.obj('watch', {}).lists || [];
    const day = new Date(Date.now() - 20 * 3600 * 1000).toISOString();
    const pri = [...new Set(wl.flatMap((l) => l.paths || []))].filter((p) => { const r = store.get(p); return r && (!r.deepAt || r.deepAt < day) && !todo.includes(p); });
    todo.unshift(...pri);
    state.total = todo.length; state.done = 0;
    // Screener answers 429 above roughly 3 requests a second; this runs at about 1.3 (two a company).
    await pool(todo, 2, 50, deepOne); // paced by screener.js's one queue
    state.finishedAt = new Date().toISOString();
    store.setMeta('crawl_finished', state.finishedAt);
  } catch (e) {
    console.error('[crawl] stopped:', e);
    state.note = 'Stopped: ' + e.message;
  } finally {
    state.running = false; state.phase = 'idle';
  }
}

// Each night at 01:30 IST; and at start-up if the store is empty or a night was missed.
function schedule() {
  const c = store.counts();
  const stale = !state.finishedAt || Date.now() - new Date(state.finishedAt).getTime() > 30 * 3600 * 1000;
  if (!c.total || stale) setTimeout(() => run(), 5000);
  setInterval(() => {
    const d = istNow();
    if (d.getUTCHours() === 1 && d.getUTCMinutes() >= 30 && d.getUTCMinutes() <= 32) run();
  }, 60 * 1000);
}

function status() { const c = store.counts(); return Object.assign({}, state, { stocks: c.total, deep: c.deep || 0, oldest: c.oldest, newest: c.newest, listAt: c.listAt }); }

module.exports = { run, schedule, status, readFlat };
