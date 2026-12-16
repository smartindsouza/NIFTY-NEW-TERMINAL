// TECHNICAL ANALYSIS (Phase 5, 16 Dec 2026). Kept apart from the fundamentals:
// its own view on the stock's page, and none of it feeds the valuation. All
// from Screener's end-of-day closing prices: daily for one year, weekly for
// five. There are no intraday highs and lows in that feed, so support and
// resistance are read from closes, and say so.
const scr = require('./screener');
const fin = (x) => x !== null && x !== undefined && Number.isFinite(x);
const r2 = (n) => (fin(n) ? Math.round(n * 100) / 100 : null);
const r1 = (n) => (fin(n) ? Math.round(n * 10) / 10 : null);
const NIFTY_ID = 1272594; // Screener's id for the Nifty 50 index

function ema(a, n) { const k = 2 / (n + 1), out = []; let e = null; a.forEach((v, i) => { if (i < n - 1) { out.push(null); return; } if (e === null) e = a.slice(0, n).reduce((x, y) => x + y, 0) / n; else e = v * k + e * (1 - k); out.push(e); }); return out; }
function rsi(c, n = 14) { // Wilder's
  const out = c.map(() => null); if (c.length <= n) return out;
  let g = 0, l = 0; for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n; out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(d, 0)) / n; l = (l * (n - 1) + Math.max(-d, 0)) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  return out;
}
function macd(c) {
  const e12 = ema(c, 12), e26 = ema(c, 26);
  const line = c.map((_, i) => (e12[i] != null && e26[i] != null ? e12[i] - e26[i] : null));
  const start = line.findIndex((x) => x != null);
  const sig = c.map(() => null);
  if (start >= 0) ema(line.slice(start), 9).forEach((v, i) => { sig[start + i] = v; });
  return { line, signal: sig, hist: line.map((v, i) => (v != null && sig[i] != null ? v - sig[i] : null)) };
}
const ret = (c, n) => (c.length > n && c[c.length - 1 - n] > 0 ? (c[c.length - 1] / c[c.length - 1 - n] - 1) * 100 : null);

// Turning points in the closes (highest or lowest close within 5 sessions either side),
// grouped when within 1.5% of each other. More touches = a level the price has respected.
function levels(c, price) {
  const w = 5, pts = [];
  for (let i = w; i < c.length - w; i++) { const seg = c.slice(i - w, i + w + 1); if (c[i] === Math.max(...seg)) pts.push(c[i]); else if (c[i] === Math.min(...seg)) pts.push(c[i]); }
  pts.sort((a, b) => a - b);
  const groups = [];
  for (const p of pts) { const g = groups[groups.length - 1]; if (g && p / g.lo - 1 <= 0.015) { g.sum += p; g.n++; } else groups.push({ lo: p, sum: p, n: 1 }); }
  const lv = groups.map((g) => ({ level: r2(g.sum / g.n), touches: g.n }));
  return {
    support: lv.filter((x) => x.level < price * 0.995).slice(-2).reverse().map((x) => Object.assign(x, { away: r1((x.level / price - 1) * 100) })),
    resistance: lv.filter((x) => x.level > price * 1.005).slice(0, 2).map((x) => Object.assign(x, { away: r1((x.level / price - 1) * 100) })),
  };
}

let niftyCache = { t: 0, v: null };
async function nifty() {
  if (niftyCache.v && Date.now() - niftyCache.t < 3 * 3600 * 1000) return niftyCache.v;
  const [d, w] = await Promise.all([scr.chart(NIFTY_ID, 'Price', 365), scr.chart(NIFTY_ID, 'Price', 1825)]);
  const v = { daily: d ? d.Price : null, weekly: w ? w.Price : null };
  if (v.daily) niftyCache = { t: Date.now(), v };
  return v;
}
// Index closes lined up to the stock's dates (last known close on or before each date).
function align(dates, series) {
  if (!series) return null;
  let j = 0, last = null; const out = [];
  for (const d of dates) { while (j < series.length && series[j][0] <= d) { last = series[j][1]; j++; } out.push(last); }
  return out;
}

async function technical(path) {
  const d = await scr.company(path);
  if (!d || !d.id) return null;
  const [dy, wk, nf] = await Promise.all([
    scr.chart(d.id, 'Price-DMA50-DMA200-Volume', 365).catch(() => null),
    scr.chart(d.id, 'Price-DMA50-DMA200-Volume', 1825).catch(() => null),
    nifty().catch(() => ({ daily: null, weekly: null })),
  ]);
  if (!dy || !dy.Price || dy.Price.length < 30) return { name: d.name, path: d.path, error: 'Not enough price history: fewer than 30 trading days on record.' };
  const dates = dy.Price.map((x) => x[0]), c = dy.Price.map((x) => x[1]);
  const col = (o, k, ds) => { const m = new Map((o[k] || []).map((x) => [x[0], x])); return ds.map((t) => (m.has(t) ? m.get(t)[1] : null)); };
  const d50 = col(dy, 'DMA50', dates), d200 = col(dy, 'DMA200', dates), vol = col(dy, 'Volume', dates);
  const deliv = (() => { const m = new Map((dy.Volume || []).map((x) => [x[0], x[2] && x[2].delivery])); return dates.map((t) => (fin(m.get(t)) ? m.get(t) : null)); })();
  const R = rsi(c), M = macd(c);
  const n = c.length, price = c[n - 1], last = (a) => a[a.length - 1];
  const hi = Math.max(...c), lo = Math.min(...c);

  // trend
  const a50 = last(d50), a200 = last(d200), a200was = d200[Math.max(0, n - 21)];
  let trend = 'Sideways', trendWhy;
  if (fin(a50) && fin(a200)) {
    const rising = fin(a200was) && a200 > a200was * 1.002, falling = fin(a200was) && a200 < a200was * 0.998;
    if (price > a50 && a50 > a200) { trend = 'Uptrend'; trendWhy = 'Price is above its 50-day average, which is above the 200-day average' + (rising ? ', and the 200-day average is rising.' : falling ? ', though the 200-day average is still falling.' : '.'); }
    else if (price < a50 && a50 < a200) { trend = 'Downtrend'; trendWhy = 'Price is below its 50-day average, which is below the 200-day average' + (falling ? ', and the 200-day average is falling.' : rising ? ', though the 200-day average is still rising.' : '.'); }
    else if (price > a200 && a50 < a200) { trend = 'Recovering'; trendWhy = 'Price is back above its 200-day average, but the 50-day average has not crossed above it yet.'; }
    else if (price < a200 && a50 > a200) { trend = 'Weakening'; trendWhy = 'Price has slipped below its 200-day average, though the 50-day average is still above it.'; }
    else trendWhy = 'Price and its two averages are not lined up either way.';
  } else trendWhy = 'Too little history for a 200-day average.';

  // MACD crossover: sessions since the line last crossed its signal
  let cross = null;
  for (let i = n - 1; i > 0; i--) { if (M.hist[i] == null || M.hist[i - 1] == null) break; if (Math.sign(M.hist[i]) !== Math.sign(M.hist[i - 1]) && M.hist[i] !== 0) { cross = { ago: n - 1 - i, up: M.hist[i] > 0 }; break; } }

  // volume
  const v = vol.filter(fin), v20 = v.slice(-20), v60 = v.slice(-80, -20);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const av20 = avg(v20), av60 = avg(v60);
  let upV = 0, dnV = 0; for (let i = n - 20; i < n; i++) if (i > 0 && fin(vol[i])) { if (c[i] > c[i - 1]) upV += vol[i]; else if (c[i] < c[i - 1]) dnV += vol[i]; }
  const dl = deliv.filter(fin).slice(-20);

  // relative strength against the Nifty 50
  const nd = align(dates, nf.daily);
  const wkDates = wk && wk.Price ? wk.Price.map((x) => x[0]) : [], wc = wk && wk.Price ? wk.Price.map((x) => x[1]) : [];
  const nw = align(wkDates, nf.weekly);
  const rsRow = (label, s, ix, k) => { const a = ret(s, k), b = ix ? ret(ix.filter(fin), Math.min(k, ix.filter(fin).length - 1)) : null; const okB = ix && ix[ix.length - 1 - k] != null ? ret(ix, k) : null; return { label, stock: r1(a), nifty: r1(okB), diff: fin(a) && fin(okB) ? r1(a - okB) : null }; };
  const rs = [rsRow('1 month', c, nd, 21), rsRow('3 months', c, nd, 63), rsRow('6 months', c, nd, 126), rsRow('1 year', c, nd, n - 1)];
  if (wc.length > 150) rs.push(rsRow('3 years', wc, nw, 156));
  if (wc.length > 255) rs.push(rsRow('5 years', wc, nw, wc.length - 1));

  const rv = last(R), mh = last(M.hist);
  const reads = {
    rsi: !fin(rv) ? null : rv >= 70 ? 'Overbought: it has risen fast and often pauses or pulls back from here' : rv <= 30 ? 'Oversold: it has fallen fast and often steadies or bounces from here' : rv >= 55 ? 'Buyers have the upper hand' : rv <= 45 ? 'Sellers have the upper hand' : 'Neutral',
    macd: !fin(mh) ? null : (mh > 0 ? 'Above its signal line: momentum is up' : 'Below its signal line: momentum is down') + (cross ? `. It crossed ${cross.up ? 'up' : 'down'} ${cross.ago === 0 ? 'today' : cross.ago + ' sessions ago'}` : ''),
    volume: !fin(av20) || !fin(av60) || !av60 ? null : (av20 / av60 >= 1.5 ? 'Trading has picked up sharply' : av20 / av60 >= 1.15 ? 'Trading is picking up' : av20 / av60 <= 0.7 ? 'Trading has dried up' : 'Trading is about normal') + (upV + dnV > 0 ? `; ${Math.round((upV / (upV + dnV)) * 100)}% of the last 20 sessions’ volume came on up days` : ''),
  };
  return {
    name: d.name, path: d.path, asOf: last(dates), source: 'Screener.in end-of-day closes',
    price, high52: r2(hi), low52: r2(lo), fromHigh: r1((price / hi - 1) * 100), fromLow: r1((price / lo - 1) * 100),
    dma50: r2(a50), dma200: r2(a200), vs50: fin(a50) ? r1((price / a50 - 1) * 100) : null, vs200: fin(a200) ? r1((price / a200 - 1) * 100) : null,
    rsi: r1(rv), macd: { line: r2(last(M.line)), signal: r2(last(M.signal)), hist: r2(mh), cross },
    trend, trendWhy, reads,
    volume: { avg20: av20 ? Math.round(av20) : null, avg60: av60 ? Math.round(av60) : null, ratio: av20 && av60 ? r2(av20 / av60) : null, upShare: upV + dnV > 0 ? Math.round((upV / (upV + dnV)) * 100) : null, delivery: dl.length ? Math.round(avg(dl)) : null },
    levels: levels(c, price), rs,
    daily: { dates, close: c, dma50: d50, dma200: d200, volume: vol, rsi: R.map(r1), macd: M.line.map(r2), signal: M.signal.map(r2), hist: M.hist.map(r2), nifty: nd },
    weekly: wc.length ? { dates: wkDates, close: wc, dma50: col(wk, 'DMA50', wkDates), dma200: col(wk, 'DMA200', wkDates), volume: col(wk, 'Volume', wkDates), nifty: nw } : null,
  };
}
module.exports = { technical, rsi, macd, ema, levels };
