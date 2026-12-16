// Say why before dying: a silent crash loop took the app down on 15 Dec 2026.
process.on('uncaughtException', (e) => { console.error('[fatal]', e); setTimeout(() => process.exit(1), 500); });
process.on('unhandledRejection', (e) => console.error('[unhandled]', e));
console.log('Fundamentals starting, node', process.version);
const express = require('express');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');
const scr = require('./screener');
const { analyse } = require('./analysis');
const { build, flat } = require('./metrics');
const scoring = require('./scoring');
const surveillance = require('./surveillance');
const { pennyRisk, behaviour } = require('./risk');
const { technical } = require('./technical');
const store = require('./db');
const crawl = require('./crawl');
const compression = require('compression');

const app = express();
app.use(compression());
app.use(express.json());

// Allow the NIFTY terminal (or any page) to embed this app in a frame.
app.use((req, res, next) => { res.removeHeader('X-Frame-Options'); next(); });

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(502).json({ error: e.message || 'Something went wrong' });
});

// Best buyer and seller, and the day's circuit limits, from the terminal's Kite
// session (its read-only /api/equity-depth). Only in market hours; never guessed.
const TERMINAL = (process.env.TERMINAL_URL || '').replace(/\/$/, '');
const depthCache = new Map();
async function liveDepth(sym) {
  if (!sym) return { why: 'Not an NSE share: no live quote' };
  if (!TERMINAL || !process.env.TERMINAL_KEY) return { why: 'Not connected to the terminal’s Kite feed' };
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000), m = ist.getUTCHours() * 60 + ist.getUTCMinutes(), wd = ist.getUTCDay();
  if (!(wd >= 1 && wd <= 5 && m >= 9 * 60 + 15 && m <= 15 * 60 + 30)) return { why: 'The market is closed: the spread is read live from Kite between 9:15 and 3:30' };
  const hit = depthCache.get(sym); if (hit && Date.now() - hit.t < 15000) return hit.v;
  let v;
  try {
    const r = await fetch(`${TERMINAL}/api/equity-depth?symbols=${encodeURIComponent(sym)}&key=${encodeURIComponent(process.env.TERMINAL_KEY)}`, { signal: AbortSignal.timeout(6000) });
    const j = await r.json(); const q = j && j.quotes && j.quotes[sym];
    if (!r.ok || !q) v = { why: (j && j.error) ? `Kite quote not available (${j.error})` : 'Kite has no quote for this share' };
    else {
      const depth = { bid: q.bid, ask: q.ask, ltp: q.ltp, upper: q.upper_circuit, lower: q.lower_circuit };
      if (!(q.bid > 0) !== !(q.ask > 0)) depth.oneSided = q.bid > 0 ? 'Buyers only, no sellers' : 'Sellers only, no buyers';
      if (!(q.bid > 0) && !(q.ask > 0)) v = { why: 'No buy or sell orders in the book right now' }; else v = { depth };
    }
  } catch (e) { v = { why: 'The terminal did not answer' }; }
  depthCache.set(sym, { t: Date.now(), v }); if (depthCache.size > 200) depthCache.delete(depthCache.keys().next().value);
  return v;
}

async function load(p) {
  const d = await scr.company(p);
  if (!d) return null;
  const peers = await scr.peers(d.industryPath, d.path.split('/')[2]).catch(() => []);
  const a = analyse(d, peers);
  // The balance sheet's breakdown (for the current ratio and cash) and 30 days of
  // volume. Any of them failing leaves that figure "not available", never a guess.
  const [oa, ol, bb, ch] = await Promise.all([
    scr.schedule(d.id, 'Other Assets', d.consolidated).catch(() => null),
    scr.schedule(d.id, 'Other Liabilities', d.consolidated).catch(() => null),
    scr.schedule(d.id, 'Borrowings', d.consolidated).catch(() => null),
    scr.chart(d.id, 'Price-DMA50-DMA200-Volume', 30).catch(() => null),
  ]);
  const peh = await scr.chart(d.id, 'Price to Earning-Median PE', 1825).catch(() => null);
  const lastOf = (x) => (x && x.length ? x[x.length - 1][1] : null);
  const medPE = peh ? lastOf(peh['Median PE']) : null;
  const fund = build(d, Object.assign({ otherAssets: oa, otherLiabilities: ol, borrowings: bb, medPE }, ch ? { volume: ch.Volume, price: ch.Price, dma: { dma50: lastOf(ch.DMA50), dma200: lastOf(ch.DMA200) } } : {}));
  // The score and the valuation, from the same flat record the screener uses.
  const o = flat(d, fund); o.deep = 1;
  const row = universe().rows.find((r) => r.p === d.path);
  const sym = d.path.split('/')[2];
  o.indPE = row && row.indPE != null ? row.indPE : (a.peerMedianPE != null ? Math.round(a.peerMedianPE * 10) / 10 : null);
  // Closest competitors: the five nearest in market cap on the industry's list.
  const others = peers.filter((x) => x.symbol !== sym && x['Market Capitalization'] > 0);
  const near = others.sort((x, y) => Math.abs(Math.log(x['Market Capitalization'] / (o.mcap || 1))) - Math.abs(Math.log(y['Market Capitalization'] / (o.mcap || 1)))).slice(0, 5);
  const pp = near.map((x) => x['Price to Earning']).filter((x) => x > 0 && x < 500);
  o.peerPE = pp.length >= 3 ? Math.round(median(pp) * 10) / 10 : null;
  const sc = scoring.score(o);
  // Penny-stock risk: its own reading, apart from the score (Phase 4).
  const nse = d.nse || null;
  const sv = surveillance.lookup(nse);
  const dq = await liveDepth(nse);
  const risk = pennyRisk(o, sv, { beh: ch ? behaviour(ch.Price, ch.Volume) : null, depth: dq.depth, depthWhy: dq.why });
  risk.live = dq.depth || null;
  const peHist = peh && peh['Price to Earning'] ? { dates: peh['Price to Earning'].map((x) => x[0]), pe: peh['Price to Earning'].map((x) => x[1]), median: medPE } : null;
  return { data: d, analysis: a, peers, fund, score: sc, risk, peHist, rivals: near.map((x) => x.name), rivalPaths: near.map((x) => x.path), indPESource: row && row.indPE != null ? 'all companies in the industry' : 'the industry’s largest companies' };
}

app.get('/api/search', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  res.json(await scr.search(q));
}));

app.get('/api/stock', wrap(async (req, res) => {
  const p = String(req.query.path || req.query.symbol || '').trim();
  if (!p) return res.status(400).json({ error: 'Give a stock' });
  const out = await load(p);
  if (!out) return res.status(404).json({ error: 'Stock not found' });
  res.json(out);
}));

// ---- the screener's universe: one compact row per stock ----
let uniCache = { t: 0, v: null };
const median = (a) => { const v = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
function universe() {
  if (uniCache.v && Date.now() - uniCache.t < 2 * 60 * 1000) return uniCache.v;
  const rows = [];
  for (const r of store.all()) {
    const l = r.list, d = r.deep;
    const o = Object.assign({ n: r.name, p: r.path, s: r.path.split('/')[2], sec: '', fin: 0 }, d || {});
    o.ind = r.industry || o.ind || '';
    // The industry list is read first each night, so its price-based figures are the fresher ones.
    const take = (k, v) => { if (v !== null && v !== undefined) o[k] = v; else if (!(k in o)) o[k] = null; };
    take('price', l['Current Price']); take('mcap', l['Market Capitalization']); take('pe', l['Price to Earning']);
    take('divYield', l['Dividend yield']); if (!o.fin) take('roce', l['Return on capital employed']);
    take('qSalesL', l['YOY Quarterly sales growth']); take('qProfitL', l['YOY Quarterly profit growth']);
    if (o.qSales == null) o.qSales = o.qSalesL ?? null; if (o.qProfit == null) o.qProfit = o.qProfitL ?? null;
    delete o.qSalesL; delete o.qProfitL;
    o.deep = d ? 1 : 0; o.at = (r.deepAt || r.listAt || '').slice(0, 10);
    rows.push(o);
  }
  // Size bands. SEBI's rule for funds: the 100 largest are large caps, the next 150 mid caps,
  // the rest small caps. "Micro" here is a small cap under ₹1,000 Cr.
  rows.sort((a, b) => (b.mcap || 0) - (a.mcap || 0));
  rows.forEach((o, i) => { o.rank = i + 1; o.cap = o.mcap == null ? '' : i < 100 ? 'L' : i < 250 ? 'M' : o.mcap >= 1000 ? 'S' : 'X'; });
  const byInd = {};
  for (const o of rows) if (o.pe > 0 && o.pe < 500) (byInd[o.ind] = byInd[o.ind] || []).push(o.pe);
  for (const o of rows) { const a = byInd[o.ind]; o.indPE = a && a.length >= 3 ? Math.round(median(a) * 10) / 10 : null; }
  for (const o of rows) {
    if (!o.deep) { o.score = null; continue; }
    const sc = scoring.score(o);
    o.sc = {}; for (const k of Object.keys(sc.cats)) o.sc[k] = sc.cats[k].score;
    o.cap =2 > 3 ? 0 : o.cap; o.scap = sc.cap; o.scorable = sc.scorable ? 1 : 0; o.score = sc.score;
    o.val = { Undervalued: 'U', 'Fairly valued': 'F', Overvalued: 'O' }[sc.valuation.verdict] || '';
    o.mos = sc.valuation.iv ? sc.valuation.iv.mos : null;
  }
  // Penny risk for every share at ₹100 or under (the exchange flags apply even to unread ones).
  const RK = { 'NOT ASSESSED': null, LOW: 1, MODERATE: 2, HIGH: 3, REJECT: 4 };
  for (const o of rows) {
    if (!(o.price > 0 && o.price <= 100)) continue;
    const r = pennyRisk(o, surveillance.lookup(/^\d+$/.test(o.s) ? null : o.s));
    o.risk = RK[r.level]; o.rpts = r.assessed ? r.points : null; o.rwhy = r.hard.length ? r.hard[0].why : '';
  }
  const v = { rows, surveillance: surveillance.status(), status: crawl.status(), weights: scoring.WEIGHTS, noData: scoring.NO_DATA_MARK };
  uniCache = { t: Date.now(), v };
  return v;
}
app.get('/api/universe', (req, res) => res.json(universe()));

// ---- COMPARE (Phase 3): the same record and the same score for each company ----
async function recordFor(p, fallbackIndPE) {
  const row = universe().rows.find((r) => r.p === p);
  let o;
  if (row && row.deep && row.yr) o = Object.assign({}, row);
  else {
    o = await crawl.readFlat(p, {});
    if (!o) return null;
    o.deep = 1; o.indPE = row && row.indPE != null ? row.indPE : (fallbackIndPE ?? null);
    if (row && row.ind) o.ind = row.ind;
  }
  const sc = scoring.score(o);
  const cats = {}; for (const k of Object.keys(sc.cats)) cats[k] = sc.cats[k].score;
  const pick = (ks) => Object.fromEntries(ks.map((k) => [k, o[k] ?? null]));
  return Object.assign({ n: o.n, p: o.p, s: o.s, ind: o.ind, fin: o.fin ? 1 : 0, cons: /\/consolidated\//.test(o.p) ? 1 : 0, yr: o.yr || '', qd: o.qd || '', bsd: o.bsd || '' },
    pick(['qSales', 'qProfit', 'price', 'mcap', 'pe', 'pb', 'peg', 'roe', 'roce', 'roa', 'opm', 'npm', 'sales3', 'profit3', 'sales5', 'profit5', 'de', 'leverage', 'icov', 'cashConv', 'promoter', 'promoterChg', 'pledge', 'divYield', 'avgValue']),
    { score: sc.score, sc: cats, scap: sc.cap, scorable: sc.scorable ? 1 : 0, caps: sc.caps.map((c) => c.why), val: sc.valuation.verdict, mos: sc.valuation.iv ? sc.valuation.iv.mos : null });
}
app.get('/api/compare', wrap(async (req, res) => {
  const paths = [...new Set(String(req.query.paths || '').split(',').map((x) => x.trim()).filter((x) => x.startsWith('/company/')))].slice(0, 6);
  if (paths.length < 2) return res.status(400).json({ error: 'Pick at least two companies' });
  const out = [], failed = [];
  let ind0 = null;
  for (const p of paths) { // one at a time: Screener slows a burst down
    try { const r = await recordFor(p, ind0); if (r) { out.push(r); if (ind0 == null) ind0 = universe().rows.find((x) => x.p === p)?.indPE ?? null; } else failed.push(p); }
    catch (e) { console.error('[compare]', p, e.message); failed.push(p); }
  }
  res.json({ rows: out, failed });
}));
// ---- TOP OPPORTUNITIES: ranked afresh from the whole list on every request ----
const topRank = require('./top');
const topCache = new Map();
app.get('/api/top', wrap(async (req, res) => {
  const micro = [500, 1000, 2500, 5000].includes(Number(req.query.micro)) ? Number(req.query.micro) : 1000;
  const hit = topCache.get(micro);
  if (hit && Date.now() - hit.t < 2 * 60 * 1000) return res.json(hit.v);
  const u = universe();
  const t = topRank.build(u.rows, surveillance.lookup, { micro });
  // Yesterday's (or the last recorded day's) ranks, to show who moved. Recorded once a day at the standard threshold.
  const H = store.obj('topHist', {});
  const days = Object.keys(H).sort(), prevDay = days.filter((d) => d < t.asOf).pop();
  if (micro === 1000 && t.stats.eligible > 50) {
    H[t.asOf] = Object.fromEntries(Object.entries(t.bands).map(([k, a]) => [k, a.slice(0, 20).map((x) => [x.p, x.attr, x.fund, x.risk])]));
    for (const d of days.slice(0, Math.max(0, days.length - 400))) delete H[d];
    store.touch();
  }
  if (prevDay && micro === 1000) for (const k of Object.keys(t.bands)) { const pr = (H[prevDay][k] || []).map((x) => x[0]); t.bands[k].forEach((x, i) => { const j = pr.indexOf(x.p); x.prev = j < 0 ? (i < 10 ? 'new' : null) : j + 1; }); }
  t.prevDay = micro === 1000 ? prevDay || null : null;
  t.tracked = Object.keys(H).length;
  t.pricesAt = u.status.listAt || null; t.readThrough = u.status.newest || null; t.surveillanceAt = surveillance.status().at || null; t.stocks = u.rows.length;
  topCache.set(micro, { t: Date.now(), v: t });
  res.json(t);
}));

// ---- WATCHLISTS, HISTORY, ALERTS (Phase 6) ----
const watch = require('./watch')({
  store, recordFor, surveillance, universe,
  // A fresh read of one watched stock, kept in the nightly store too.
  refresh: async (p) => { const f = await crawl.readFlat(p, {}); if (f && store.get(p)) { store.saveDeep(p, f); uniCache.t = 0; } },
});
app.get('/api/watch', (req, res) => res.json(watch.view()));
app.post('/api/watch', wrap(async (req, res) => { const r = await watch.act(req.body || {}); if (r.error) return res.status(400).json(r); res.json(r); }));
app.get('/api/history', (req, res) => res.json(watch.history(String(req.query.path || ''))));

// ---- TECHNICALS (Phase 5): price behaviour only, apart from the fundamentals ----
app.get('/api/technical', wrap(async (req, res) => {
  const p = String(req.query.path || '').trim();
  if (!p.startsWith('/company/')) return res.status(400).json({ error: 'Give a stock' });
  const t = await technical(p);
  if (!t) return res.status(404).json({ error: 'Stock not found' });
  res.json(t);
}));
app.get('/api/crawl/status', (req, res) => res.json(crawl.status()));
app.get('/api/surveillance/status', (req, res) => res.json(surveillance.status()));

const verdictCache = new Map();
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';

function compact(t, n = 6) {
  if (!t) return null;
  const k = t.dates.length;
  const out = { columns: t.dates.slice(-n) };
  for (const name of Object.keys(t.rows)) out[name] = t.rows[name].slice(Math.max(0, k - n));
  return out;
}

app.post('/api/verdict', wrap(async (req, res) => {
  if (!client) return res.status(503).json({ error: 'AI verdict is off: ANTHROPIC_API_KEY is not set on the server.' });
  const p = String(req.body.path || '').trim();
  const hit = verdictCache.get(p);
  if (hit && Date.now() - hit.t < 6 * 3600 * 1000) return res.json(hit.v);
  const out = await load(p);
  if (!out) return res.status(404).json({ error: 'Stock not found' });
  const { data: d, analysis: a, peers } = out;
  const facts = {
    company: d.name, industry: d.industry, broadIndustry: d.broadIndustry, about: d.about,
    keyNumbers: d.top, growthCAGR: d.growth,
    score: { outOf100: out.score.score, band: out.score.band, heldDownBy: out.score.caps.map((c) => c.why), categories: Object.values(out.score.cats).map((c) => ({ name: c.name, score: c.score, measures: c.params.map((p) => ({ measure: p.label, value: p.value, marks: p.pts, unavailable: p.why })) })) },
    valuation: { verdict: out.score.valuation.verdict, why: out.score.valuation.explain, measures: out.score.valuation.signals.map((x) => ({ measure: x.label, value: x.value, reads: x.read, note: x.note })), intrinsicValueEstimate: out.score.valuation.iv },
    quarterly: compact(d.quarters, 8), annualPL: compact(d.pl, 7), balanceSheet: compact(d.bs, 5),
    cashFlow: compact(d.cf, 5), ratios: compact(d.ratios, 5), shareholding: compact(d.shareholding, 5),
    peers: peers.slice(0, 8).map((x) => ({ name: x.name, pe: x['Price to Earning'], mcapCr: x['Market Capitalization'], roce: x['Return on capital employed'], qtrSalesGrowth: x['YOY Quarterly sales growth'], qtrProfitGrowth: x['YOY Quarterly profit growth'] })),
    screenerPros: d.pros, screenerCons: d.cons,
  };
  const msg = await client.messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: 'The score, its caps and the valuation verdict in the data are computed by fixed rules: explain and use them, do not contradict or re-rate them. You are a careful equity research analyst for Indian listed companies. All money figures are in Rs crore unless noted. Use only the data given; do not invent numbers or news. Write for a smart non-specialist in plain English, short sentences, no jargon without a quick explanation. Do not tell the reader to buy or sell. Reply with JSON only, no code fences.',
    messages: [{
      role: 'user',
      content: `Fundamental data:\n${JSON.stringify(facts)}\n\nReturn JSON with exactly these keys:\n` +
        'Keep every point under 25 words. Plain text inside the strings, no markdown.\n' +
        '{"summary": "2-3 sentence overall picture of the business and its numbers",\n' +
        '"strengths": ["3-5 short points, each citing a number"],\n' +
        '"risks": ["3-5 short points, each citing a number"],\n' +
        '"valuation": "2 sentences: cheap, fair or expensive versus its growth, history and peers, and why",\n' +
        '"watch": ["2-3 things to check in the next results"],\n' +
        '"rating": "one of: Strong, Good, Average, Weak"}',
    }],
  });
  const text = msg.content.map((b) => b.text || '').join('').trim().replace(/^```(json)?|```$/g, '');
  let v;
  try { v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { v = null; }
  if (!v || typeof v.summary !== 'string') {
    console.error('verdict not JSON', msg.stop_reason, text.slice(0, 300));
    return res.status(502).json({ error: 'The AI answer came back garbled. Tap the stock again to retry.' });
  }
  v.model = MODEL;
  verdictCache.set(p, { t: Date.now(), v });
  res.json(v);
}));

app.get('/health', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
app.use((req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const port = process.env.PORT || 3000;
app.listen(port, () => { console.log('Fundamentals app on', port); if (process.env.NO_CRAWL !== '1') { crawl.schedule(); surveillance.schedule(); watch.schedule(); } });
