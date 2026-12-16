// Reads public Screener.in pages and turns them into plain numbers.
const cheerio = require('cheerio');
const { ProxyAgent, fetch } = require('undici');

// Screener does not answer Railway's own IP range, so on Railway the requests go
// out through the same Bangalore proxy the terminal uses (HTTPS_PROXY,
// referenced from the terminal service). Locally there is no proxy.
const PROXY = process.env.SCREENER_PROXY || process.env.HTTPS_PROXY || '';
const dispatcher = PROXY ? new ProxyAgent(PROXY) : undefined;

const BASE = 'https://www.screener.in';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const cache = new Map(); // key -> {t, v}
const TTL = 6 * 60 * 60 * 1000;

// THE CRAWL'S PACE (16 Dec 2026). Screener refuses (429) an address that asks too
// much. Early on the first night 37 requests a minute ran clean for 1,900
// companies; after some 25,000 requests that night even 40 a minute was refused
// within a minute or two, so it counts over a long window as well. The crawl
// therefore goes gently: its requests (opts.fresh) take turns 3 s apart, 20 a
// minute, and it re-reads a company every third night, not every night (crawl.js).
// Someone using the app does not wait in that line: their few requests go
// straight out, with one retry if refused.
const GAP_MS = 3000;
let gate = Promise.resolve();
// Everyone waits this long more (the crawl calls it when Screener says slow down).
function hold(ms) { gate = gate.then(() => new Promise((z) => setTimeout(z, ms))); }
function slot() { const p = gate.then(() => new Promise((z) => setTimeout(z, GAP_MS))); gate = p; return p; }

async function get(url, opts = {}) {
  const hit = opts.fresh ? null : cache.get(url);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  if (opts.fresh) await slot();
  let r = await fetch(url, { dispatcher, signal: AbortSignal.timeout(20000), headers: { 'User-Agent': UA, Accept: 'text/html,application/json' } });
  // Someone waiting on a page gets one more try; the crawl has its own back-off.
  if (r.status === 429 && !opts.fresh) { await new Promise((z) => setTimeout(z, 2500)); r = await fetch(url, { dispatcher, signal: AbortSignal.timeout(20000), headers: { 'User-Agent': UA, Accept: 'text/html,application/json' } }); }
  if (r.status === 404) return null;
  if (!r.ok) { const e = new Error(`Screener returned ${r.status}`); e.status = r.status; throw e; }
  const v = await r.text();
  if (opts.fresh) return v; // the nightly crawl reads thousands of pages: never keep them
  cache.set(url, { t: Date.now(), v });
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return v;
}

const clean = (s) => (s || '').replace(/\s+/g, ' ').replace(/ /g, ' ').trim();

function num(s) {
  s = clean(s).replace(/[₹,%]/g, '').replace(/Cr\.?/g, '').trim();
  if (s === '' || s === '-' || s === '--') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

async function search(q) {
  const body = await get(`${BASE}/api/company/search/?q=${encodeURIComponent(q)}&v=3`);
  if (!body) return [];
  return JSON.parse(body)
    .filter((x) => x.url && x.url.startsWith('/company/'))
    .slice(0, 10)
    .map((x) => ({ name: x.name, path: x.url, symbol: x.url.split('/')[2] }));
}

function parseTable($, section) {
  const table = $(`section#${section} table.data-table`).first();
  if (!table.length) return null;
  const dates = [];
  table.find('thead th').each((i, th) => { if (i > 0) dates.push(clean($(th).text())); });
  const rows = {};
  const order = [];
  table.find('tbody tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (!tds.length) return;
    let name = clean($(tds[0]).text()).replace(/\s*\+$/, '').replace(/\s*-$/, '').trim();
    if (/^CFO\/EBITDA/.test(name)) name = 'CFO/EBITDA';
    if (!name || /^Raw PDF/i.test(name)) return;
    const vals = [];
    tds.each((i, td) => { if (i > 0) vals.push(num($(td).text())); });
    if (vals.every((v) => v === null)) return;
    rows[name] = vals;
    order.push(name);
  });
  return { dates, rows, order };
}

function parseRanges($) {
  const out = {};
  $('table.ranges-table').each((_, t) => {
    const title = clean($(t).find('th').first().text());
    const key = /Sales/i.test(title) ? 'sales' : /Profit/i.test(title) ? 'profit' : /Price/i.test(title) ? 'price' : /Equity/i.test(title) ? 'roe' : title;
    const o = {};
    $(t).find('tr').each((_, tr) => {
      const tds = $(tr).find('td');
      if (tds.length === 2) o[clean($(tds[0]).text()).replace(':', '')] = num($(tds[1]).text());
    });
    out[key] = o;
  });
  return out;
}

function parseCompany(html, path) {
  const $ = cheerio.load(html);
  const top = {};
  $('#top-ratios li').each((_, li) => {
    const name = clean($(li).find('.name').text());
    const nums = $(li).find('.number').map((_, n) => num($(n).text())).get();
    if (name === 'High / Low') { top['52w High'] = nums[0] ?? null; top['52w Low'] = nums[1] ?? null; }
    else top[name] = nums[0] ?? null;
  });
  const list = (sel) => $(sel).map((_, li) => clean($(li).text())).get().filter(Boolean);
  const sector = clean($('a[title="Sector"]').first().text()) || clean($('a[title="Broad Sector"]').first().text());
  const industryA = $('a[title="Industry"]').first();
  const sym = path.split('/')[2];
  const bse = clean($('a[href*="bseindia.com"]').first().text()).replace(/BSE:\s*/, '');
  const nse = clean($('a[href*="nseindia.com"]').first().text()).replace(/NSE:\s*/, '');
  const data = {
    id: $('[data-company-id]').first().attr('data-company-id') || null,
    fetchedAt: new Date().toISOString(),
    name: clean($('h1').first().text()),
    symbol: nse || sym,
    bse, nse,
    path,
    url: BASE + path,
    consolidated: /consolidated/.test(path),
    about: clean($('.company-profile .about').first().text()).slice(0, 1200),
    sector,
    broadIndustry: clean($('a[title="Broad Industry"]').first().text()),
    industry: clean(industryA.text()),
    industryPath: industryA.attr('href') || null,
    top,
    pros: list('section#analysis .pros li'),
    cons: list('section#analysis .cons li'),
    growth: parseRanges($),
    quarters: parseTable($, 'quarters'),
    pl: parseTable($, 'profit-loss'),
    bs: parseTable($, 'balance-sheet'),
    cf: parseTable($, 'cash-flow'),
    ratios: parseTable($, 'ratios'),
    shareholding: (() => {
      const t = $('#quarterly-shp table.data-table').first();
      if (!t.length) return null;
      const dates = [];
      t.find('thead th').each((i, th) => { if (i > 0) dates.push(clean($(th).text())); });
      const rows = {};
      t.find('tbody tr').each((_, tr) => {
        const tds = $(tr).find('td');
        const name = clean($(tds[0]).text()).replace(/\s*\+$/, '');
        if (!name || /No\. of Shareholders/i.test(name)) return;
        rows[name] = tds.map((i, td) => (i > 0 ? num($(td).text()) : undefined)).get().filter((v) => v !== undefined);
      });
      return { dates, rows };
    })(),
  };
  return data;
}

async function company(pathOrSymbol, opts = {}) {
  let path = pathOrSymbol.startsWith('/company/') ? pathOrSymbol : `/company/${encodeURIComponent(pathOrSymbol.toUpperCase())}/consolidated/`;
  let html = await get(BASE + path, opts);
  let data = html && parseCompany(html, path);
  // Consolidated page can be empty for companies without subsidiaries: fall back to standalone.
  if (!data || !data.pl || !Object.keys(data.pl.rows).length) {
    const sp = path.replace('consolidated/', '');
    if (sp !== path) {
      const h2 = await get(BASE + sp, opts);
      if (h2) { const d2 = parseCompany(h2, sp); if (d2.pl && Object.keys(d2.pl.rows).length) data = d2; }
    }
  }
  if (!data || !data.name) return null;
  return data;
}

async function peers(industryPath, selfSymbol) {
  if (!industryPath) return [];
  const html = await get(`${BASE}${industryPath}?sort=market+capitalization&order=desc`);
  if (!html) return [];
  const $ = cheerio.load(html);
  const t = $('table.data-table').first();
  const heads = [];
  t.find('tr').first().find('th').each((_, th) => heads.push(clean($(th).attr('data-tooltip') || $(th).text())));
  const out = [];
  t.find('tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 4) return;
    const a = $(tds[1]).find('a').first();
    const row = { name: clean(a.text()), path: a.attr('href') || '' };
    row.symbol = row.path.split('/')[2] || '';
    tds.each((i, td) => { if (i > 1) row[heads[i]] = num($(td).text()); });
    if (row.name) out.push(row);
  });
  const top = out.slice(0, 12);
  const self = out.find((r) => r.symbol === selfSymbol);
  if (self && !top.includes(self)) top.push(self);
  return top;
}

// ---- for the screener's nightly crawl ----

// Every industry Screener lists, with its company count.
async function industries() {
  const html = await get(`${BASE}/market/`, { fresh: true });
  const $ = cheerio.load(html || '');
  const out = [];
  $('table.data-table tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 4) return;
    const a = $(tds[1]).find('a').first();
    out.push({ name: clean(a.text()), path: a.attr('href'), count: num($(tds[2]).text()) || 0, medianPE: num($(tds[5]).text()) });
  });
  return out;
}

// One page (25 rows) of an industry's company list.
async function industryPage(industryPath, page) {
  const html = await get(`${BASE}${industryPath}?page=${page}`, { fresh: true });
  if (!html) return { rows: [], pages: 0 };
  const $ = cheerio.load(html);
  const t = $('table.data-table').first();
  const heads = [];
  t.find('tr').first().find('th').each((_, th) => heads.push(clean($(th).attr('data-tooltip') || $(th).text())));
  const rows = [];
  t.find('tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 4) return;
    const a = $(tds[1]).find('a').first();
    const row = { name: clean(a.text()), path: a.attr('href') || '' };
    tds.each((i, td) => { if (i > 1) row[heads[i]] = num($(td).text()); });
    if (row.name && row.path.startsWith('/company/')) rows.push(row);
  });
  const m = /page\s+\d+\s+of\s+(\d+)/i.exec($.root().text());
  return { rows, pages: m ? Number(m[1]) : 1 };
}

// Daily price / volume / moving averages / P-E history from Screener's chart feed.
async function chart(id, q, days, opts = {}) {
  if (!id) return null;
  const body = await get(`${BASE}/api/company/${id}/chart/?q=${encodeURIComponent(q).replace(/%20/g, '+')}&days=${days}`, opts);
  if (!body) return null;
  const out = {};
  for (const d of JSON.parse(body).datasets || []) out[d.metric] = d.values.map((v) => [v[0], Number(v[1]), v[2] || null]);
  return out;
}

// The breakdown behind a balance-sheet line (e.g. what "Other Assets" holds).
async function schedule(id, parent, consolidated, opts = {}) {
  if (!id) return null;
  const body = await get(`${BASE}/api/company/${id}/schedules/?parent=${encodeURIComponent(parent).replace(/%20/g, '+')}&section=balance-sheet${consolidated ? '&consolidated=' : ''}`, opts).catch(() => null);
  if (!body) return null;
  try {
    const j = JSON.parse(body), out = {};
    for (const k of Object.keys(j)) { out[k] = {}; for (const d of Object.keys(j[k])) out[k][d] = num(j[k][d]); }
    return out;
  } catch { return null; }
}

module.exports = { search, company, peers, industries, industryPage, chart, schedule, hold };
