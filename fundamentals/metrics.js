// Every figure the app shows or screens on, each with where it came from.
//
// kind: 'reported'  = a figure as Screener publishes it from company filings
//       'calc'      = worked out here from reported figures (formula in `how`)
//       'price'     = depends on the share price (end of day, not live)
//       'approx'    = worked out from Screener's grouped balance-sheet lines; close, not exact
// A value of null means NOT AVAILABLE (with `why`), never zero and never a guess.

const last = (a) => (a && a.length ? a[a.length - 1] : null);
const row = (t, ...names) => { if (!t) return null; for (const n of names) if (t.rows[n]) return t.rows[n]; return null; };
const fin = (x) => x !== null && x !== undefined && Number.isFinite(x);
const r1 = (n) => (fin(n) ? Math.round(n * 10) / 10 : null);
const r2 = (n) => (fin(n) ? Math.round(n * 100) / 100 : null);

function annualIdx(t) { return t ? t.dates.map((d, i) => (/TTM/i.test(d) ? -1 : i)).filter((i) => i >= 0) : []; }
function cagr(a, b, years) { return fin(a) && fin(b) && a > 0 && b > 0 && years > 0 ? (Math.pow(b / a, 1 / years) - 1) * 100 : null; }

function build(d, extra = {}) {
  const m = {};
  const put = (key, label, v, o = {}) => { m[key] = Object.assign({ label, v: fin(v) ? v : null, unit: '', kind: 'reported', period: '', src: 'Screener.in' }, o); if (m[key].v === null && !m[key].why) m[key].why = 'Not published by Screener for this company'; };

  const t = d.top || {}, g = d.growth || {};
  const isFin = !!(d.pl && (d.pl.rows['Financing Profit'] || d.pl.rows['Revenue']));
  const pl = d.pl, bs = d.bs, cf = d.cf, q = d.quarters;
  const ai = annualIdx(pl);
  const lastYear = ai.length ? pl.dates[ai[ai.length - 1]] : '';
  const hasTTM = pl && /TTM/i.test(last(pl.dates) || '');
  const ttm = hasTTM ? 'TTM' : lastYear;
  const bsDate = bs ? last(bs.dates) : '';
  const cfDate = cf ? last(cf.dates) : '';
  const today = (d.fetchedAt || new Date().toISOString()).slice(0, 10);
  const priceP = `Price of ${today}`;

  const sales = row(pl, 'Sales', 'Revenue'), np = row(pl, 'Net Profit'), eps = row(pl, 'EPS in Rs');
  const op = row(pl, 'Operating Profit'), oi = row(pl, 'Other Income'), int = row(pl, 'Interest'), dep = row(pl, 'Depreciation');
  const eqCap = row(bs, 'Equity Capital'), res = row(bs, 'Reserves'), bor = row(bs, 'Borrowings', 'Borrowing'), ta = row(bs, 'Total Assets');
  const equity = eqCap && res && fin(last(eqCap)) && fin(last(res)) ? last(eqCap) + last(res) : null;

  // ---- price and size
  put('price', 'Share price', t['Current Price'], { unit: '₹', kind: 'price', period: priceP });
  put('mcap', 'Market capitalisation', t['Market Cap'], { unit: '₹ Cr', kind: 'price', period: priceP });
  put('high52', '52-week high', t['52w High'], { unit: '₹', kind: 'price', period: priceP });
  put('low52', '52-week low', t['52w Low'], { unit: '₹', kind: 'price', period: priceP });

  // ---- profitability
  put('roe', 'Return on equity (ROE)', t.ROE, { unit: '%', period: lastYear });
  put('roce', 'Return on capital (ROCE)', isFin ? null : t.ROCE, { unit: '%', period: lastYear, why: isFin ? 'Not meaningful for a bank or lender' : undefined });
  put('opm', isFin ? 'Financing margin' : 'Operating margin', last(row(pl, 'OPM %', 'Financing Margin %')), { unit: '%', period: ttm });
  const npm = sales && np && last(sales) > 0 ? (last(np) / last(sales)) * 100 : null;
  put('npm', 'Net profit margin', r1(npm), { unit: '%', kind: 'calc', period: ttm, how: 'Net profit ÷ sales' });
  put('eps', 'Earnings per share (EPS)', last(eps), { unit: '₹', period: ttm });
  if (isFin) {
    const roa = ta && np && last(ta) > 0 ? (last(np) / last(ta)) * 100 : null;
    put('roa', 'Return on assets', r2(roa), { unit: '%', kind: 'calc', period: ttm, how: 'Net profit ÷ total assets' });
  }

  // ---- growth
  put('sales3', 'Sales growth, 3 years', g.sales?.['3 Years'], { unit: '% a year', period: `3 yrs to ${lastYear}` });
  put('sales5', 'Sales growth, 5 years', g.sales?.['5 Years'], { unit: '% a year', period: `5 yrs to ${lastYear}` });
  put('salesTTM', 'Sales growth, last 12 months', g.sales?.TTM, { unit: '%', period: 'TTM' });
  put('profit3', 'Profit growth, 3 years', g.profit?.['3 Years'], { unit: '% a year', period: `3 yrs to ${lastYear}` });
  put('profit5', 'Profit growth, 5 years', g.profit?.['5 Years'], { unit: '% a year', period: `5 yrs to ${lastYear}` });
  put('profitTTM', 'Profit growth, last 12 months', g.profit?.TTM, { unit: '%', period: 'TTM' });
  const epsA = eps ? ai.map((i) => eps[i]) : [];
  const e3 = epsA.length >= 4 ? cagr(epsA[epsA.length - 4], last(epsA), 3) : null;
  const e5 = epsA.length >= 6 ? cagr(epsA[epsA.length - 6], last(epsA), 5) : null;
  put('eps3', 'EPS growth, 3 years', r1(e3), { unit: '% a year', kind: 'calc', period: `3 yrs to ${lastYear}`, how: 'Compound growth of yearly EPS', why: 'Needs positive EPS at both ends of the period' });
  put('eps5', 'EPS growth, 5 years', r1(e5), { unit: '% a year', kind: 'calc', period: `5 yrs to ${lastYear}`, how: 'Compound growth of yearly EPS', why: 'Needs positive EPS at both ends of the period' });
  // latest quarter against the same quarter a year before
  const qs = row(q, 'Sales', 'Revenue'), qp = row(q, 'Net Profit');
  const qDate = q ? last(q.dates) : '';
  const yoy = (a) => (a && a.length >= 5 && a[a.length - 5] > 0 && fin(last(a)) ? ((last(a) / a[a.length - 5]) - 1) * 100 : null);
  put('qSales', 'Latest quarter sales vs last year', r1(yoy(qs)), { unit: '%', kind: 'calc', period: qDate });
  put('qProfit', 'Latest quarter profit vs last year', r1(yoy(qp)), { unit: '%', kind: 'calc', period: qDate, why: 'Needs a profit in the same quarter last year' });

  // ---- financial health
  const de = !isFin && fin(equity) && equity > 0 && bor ? last(bor) / equity : null;
  put('de', 'Debt to equity', r2(de), { unit: '×', kind: 'calc', period: bsDate, how: 'Borrowings ÷ (equity capital + reserves)', why: isFin ? 'Not meaningful for a bank or lender: borrowing is its business' : (fin(equity) && equity <= 0 ? 'Shareholders’ equity is negative' : undefined) });
  let ic = null, icWhy;
  if (!isFin && op && int) { const ebit = last(op) + (oi ? last(oi) || 0 : 0) - (dep ? last(dep) || 0 : 0); if (last(int) > 0.01) ic = ebit / last(int); else icWhy = 'The company pays no interest'; }
  put('icov', 'Interest cover', r1(ic), { unit: '×', kind: 'calc', period: ttm, how: '(Operating profit + other income − depreciation) ÷ interest', why: isFin ? 'Not meaningful for a bank or lender' : icWhy });
  put('cfo', 'Operating cash flow', isFin ? null : last(row(cf, 'Cash from Operating Activity')), { unit: '₹ Cr', period: cfDate, why: isFin ? 'Not meaningful for a bank or lender' : undefined });
  put('fcf', 'Free cash flow', isFin ? null : last(row(cf, 'Free Cash Flow')), { unit: '₹ Cr', period: cfDate, why: isFin ? 'Not meaningful for a bank or lender' : undefined });
  const cfo = row(cf, 'Cash from Operating Activity');
  let conv = null, n5 = 0;
  if (!isFin && cfo && np) { const npA = ai.map((i) => np[i]); n5 = Math.min(5, cfo.length, npA.length); const a = cfo.slice(-n5).reduce((x, y) => x + (y || 0), 0), b = npA.slice(-n5).reduce((x, y) => x + (y || 0), 0); if (n5 >= 3 && b > 0) conv = (a / b) * 100; }
  put('cashConv', 'Cash flow vs net profit', r1(conv) === null ? null : Math.round(conv), { unit: '%', kind: 'calc', period: n5 ? `${n5} yrs to ${cfDate}` : '', how: 'Operating cash flow ÷ net profit, summed over the period', why: isFin ? 'Not meaningful for a bank or lender' : 'Needs 3+ years and positive total profit' });
  if (isFin) {
    const lev = fin(equity) && equity > 0 && ta ? last(ta) / equity : null;
    put('leverage', 'Assets to equity', r1(lev), { unit: '×', kind: 'calc', period: bsDate, how: 'Total assets ÷ (equity capital + reserves)' });
  }
  // current ratio and cash, from the balance sheet's breakdown (fetched for the stock page only)
  const oa = extra.otherAssets, ol = extra.otherLiabilities, bb = extra.borrowings;
  const at = (o, k) => (o && o[k] && fin(o[k][bsDate]) ? o[k][bsDate] : null);
  let cr = null, cash = null;
  if (!isFin && oa && ol) {
    cash = at(oa, 'Cash Equivalents');
    const ca = ['Inventories', 'Trade receivables', 'Cash Equivalents', 'Loans n Advances', 'Other asset items'].reduce((s, k) => s + (at(oa, k) || 0), 0);
    const cl = ['Trade Payables', 'Advance from Customers', 'Other liability items'].reduce((s, k) => s + (at(ol, k) || 0), 0) + (at(bb, 'Short term Borrowings') || 0);
    if (ca > 0 && cl > 0) cr = ca / cl;
  }
  if ('otherAssets' in extra) put('currentRatio', 'Current ratio', r2(cr), { unit: '×', kind: 'approx', period: bsDate, how: 'Inventories, receivables, cash, advances and other assets ÷ payables, other liabilities and short-term borrowings. Screener groups some long-term items in with these, so read it as a guide.', why: isFin ? 'Not meaningful for a bank or lender' : 'Screener has no breakdown of this balance sheet' });

  // ---- valuation
  put('pe', 'P/E ratio', t['Stock P/E'], { unit: '×', kind: 'price', period: `${priceP}, earnings ${ttm}`, why: 'No positive earnings' });
  const pb = fin(t['Book Value']) && t['Book Value'] > 0 && fin(t['Current Price']) ? t['Current Price'] / t['Book Value'] : null;
  put('pb', 'Price to book (P/B)', r2(pb), { unit: '×', kind: 'price', period: `${priceP}, book value ${bsDate}`, how: 'Share price ÷ book value per share', why: 'Book value is zero or negative' });
  const gUse = fin(g.profit?.['3 Years']) && g.profit['3 Years'] > 0 ? g.profit['3 Years'] : (fin(g.profit?.['5 Years']) && g.profit['5 Years'] > 0 ? g.profit['5 Years'] : null);
  const peg = fin(t['Stock P/E']) && t['Stock P/E'] > 0 && gUse ? t['Stock P/E'] / gUse : null;
  put('peg', 'PEG ratio', r2(peg), { unit: '×', kind: 'price', period: priceP, how: 'P/E ÷ profit growth a year (3 years, or 5 if 3 is missing)', why: 'Needs positive earnings and positive profit growth' });
  let evE = null;
  if (!isFin && 'otherAssets' in extra && fin(t['Market Cap']) && bor && op) {
    const ebitda = last(op) + (oi ? last(oi) || 0 : 0);
    if (ebitda > 0) evE = (t['Market Cap'] + (last(bor) || 0) - (cash || 0)) / ebitda;
  }
  if ('otherAssets' in extra) put('evEbitda', 'EV / EBITDA', r1(evE), { unit: '×', kind: 'price', period: `${priceP}, earnings ${ttm}`, how: '(Market cap + borrowings − cash) ÷ (operating profit + other income)', why: isFin ? 'Not meaningful for a bank or lender' : 'Needs positive operating earnings' });
  put('divYield', 'Dividend yield', t['Dividend Yield'], { unit: '%', kind: 'price', period: priceP });
  put('payout', 'Dividend payout', last(ai.map((i) => (row(pl, 'Dividend Payout %') || [])[i])), { unit: '% of profit', period: lastYear });

  // ---- ownership and governance
  const shp = d.shareholding, shpDate = shp ? last(shp.dates) : '';
  const sr = (k) => (shp && shp.rows[k] ? shp.rows[k] : null);
  const prom = sr('Promoters');
  put('promoter', 'Promoter holding', prom ? last(prom) : (shp ? 0 : null), { unit: '%', period: shpDate, note: shp && !prom ? 'No promoter group: professionally run' : undefined });
  const pch = prom && prom.length >= 5 ? last(prom) - prom[prom.length - 5] : null;
  put('promoterChg', 'Promoter holding, change in 1 year', r2(pch), { unit: ' pts', kind: 'calc', period: prom && prom.length >= 5 ? `${shp.dates[shp.dates.length - 5]} to ${shpDate}` : '', why: prom ? 'Less than a year of shareholding history' : 'No promoter group' });
  put('fii', 'Foreign investors (FII)', sr('FIIs') ? last(sr('FIIs')) : null, { unit: '%', period: shpDate });
  put('dii', 'Domestic institutions (DII)', sr('DIIs') ? last(sr('DIIs')) : null, { unit: '%', period: shpDate });
  // Pledge: Screener's open page mentions it only when it is material.
  const pl1 = (d.cons || []).map((c) => /pledged\s+([\d.]+)\s*%/i.exec(c)).find(Boolean);
  put('pledge', 'Promoter pledge', pl1 ? Number(pl1[1]) : null, { unit: '% of their holding', period: shpDate, src: 'Screener.in (its warning note)', why: 'Screener’s open page states a pledge only when it is large enough to warn about. None is flagged here; the exact figure needs a Screener login.' });
  // Dilution: growth of paid-up equity capital over 3 years (bonus issues raise it too).
  const eA = eqCap || [];
  const dil = eA.length >= 4 && eA[eA.length - 4] > 0 ? ((last(eA) / eA[eA.length - 4]) - 1) * 100 : null;
  put('dilution', 'Change in equity capital', r1(dil), { unit: '%', kind: 'calc', period: eA.length >= 4 ? `${bs.dates[bs.dates.length - 4]} to ${bsDate}` : '', how: 'Change in paid-up equity capital. New shares for cash dilute holders; a bonus issue also raises it without diluting, so a rise needs a look at why.' });
  for (const [k, label] of [['auditor', 'Auditor qualifications or resignations'], ['rpt', 'Related-party transactions'], ['governance', 'Corporate governance concerns']]) {
    put(k, label, null, { src: '—', why: 'Not available: Screener does not publish this. It needs the annual report and exchange filings.' });
  }

  // ---- trading (from the chart feed, when fetched)
  if (extra.volume) {
    const v = extra.volume.filter((x) => fin(x[1]));
    const px = (extra.price || []).reduce((o, x) => { o[x[0]] = x[1]; return o; }, {});
    const avgV = v.length ? v.reduce((s, x) => s + x[1], 0) / v.length : null;
    const val = v.length ? v.reduce((s, x) => s + x[1] * (px[x[0]] || t['Current Price'] || 0), 0) / v.length / 1e7 : null;
    const del = v.filter((x) => x[2] && fin(x[2].delivery));
    put('avgVol', 'Average daily volume', avgV === null ? null : Math.round(avgV), { unit: ' shares', kind: 'price', period: `${v.length} trading days to ${v.length ? last(v)[0] : ''}` });
    put('avgValue', 'Average daily traded value', r2(val), { unit: '₹ Cr', kind: 'price', period: `${v.length} trading days to ${v.length ? last(v)[0] : ''}`, how: 'Daily volume × closing price, averaged' });
    put('delivery', 'Delivery share of volume', del.length ? Math.round(del.reduce((s, x) => s + x[2].delivery, 0) / del.length) : null, { unit: '%', kind: 'price', period: `${del.length} trading days` });
  }

  // ---- inputs for the score and the valuation (Phase 2)
  put('roe3', 'ROE, 3-year average', g.roe?.['3 Years'], { unit: '%', period: `3 yrs to ${lastYear}` });
  const opmRow = row(pl, 'OPM %');
  const opmA = opmRow ? ai.map((i) => opmRow[i]).filter(fin).slice(-5) : [];
  put('opmAvg5', 'Operating margin, 5-year average', opmA.length >= 3 ? r1(opmA.reduce((x, y) => x + y, 0) / opmA.length) : null, { unit: '%', kind: 'calc', period: `${opmA.length} yrs to ${lastYear}`, why: isFin ? 'Not meaningful for a bank or lender' : 'Fewer than 3 years of margins' });
  let deThen = null;
  if (!isFin && eqCap && res && bor && bor.length >= 4) { const i = bor.length - 4, e = (eqCap[i] || 0) + (res[i] || 0); if (e > 0 && fin(bor[i])) deThen = bor[i] / e; }
  put('deChg3', 'Debt to equity, change in 3 years', fin(de) && fin(deThen) ? r2(de - deThen) : null, { unit: '×', kind: 'calc', period: bs && bs.dates.length >= 4 ? `${bs.dates[bs.dates.length - 4]} to ${bsDate}` : '', why: isFin ? 'Not meaningful for a bank or lender' : 'Needs 3 years of balance sheets with positive equity' });
  const fcfA = (row(cf, 'Free Cash Flow') || []).filter(fin).slice(-5);
  put('fcfPos', 'Years with positive free cash flow', !isFin && fcfA.length >= 3 ? Math.round((fcfA.filter((x) => x > 0).length / fcfA.length) * 100) : null, { unit: `% of last ${fcfA.length}`, kind: 'calc', period: `to ${cfDate}`, why: isFin ? 'Not meaningful for a bank or lender' : 'Fewer than 3 years of cash flows' });
  put('ret1y', 'Share price, 1 year', g.price?.['1 Year'], { unit: '%', kind: 'price', period: priceP });
  if (extra.dma) {
    put('dma50', '50-day average price', extra.dma.dma50, { unit: '₹', kind: 'price', period: priceP });
    put('dma200', '200-day average price', extra.dma.dma200, { unit: '₹', kind: 'price', period: priceP });
  }
  if ('medPE' in extra) put('medPE', 'Its own median P/E, 5 years', extra.medPE, { unit: '×', kind: 'price', period: `5 yrs to ${today}`, why: 'No P/E history (too new, or loss-making)' });

  return { financial: isFin, metrics: m, periods: { year: lastYear, ttm, balanceSheet: bsDate, quarter: qDate, shareholding: shpDate, price: today } };
}

// The few numbers the screener's list needs, in short keys (one row per stock).
const FLAT = ['price', 'mcap', 'pe', 'pb', 'peg', 'roe', 'roce', 'opm', 'npm', 'sales3', 'sales5', 'salesTTM', 'profit3', 'profit5', 'profitTTM', 'eps3', 'eps5', 'qSales', 'qProfit', 'de', 'icov', 'cashConv', 'cfo', 'fcf', 'divYield', 'promoter', 'promoterChg', 'fii', 'dii', 'pledge', 'dilution', 'avgVol', 'avgValue', 'high52', 'low52', 'eps', 'roa', 'leverage', 'roe3', 'opmAvg5', 'deChg3', 'fcfPos', 'ret1y', 'dma50', 'dma200', 'medPE'];
const FLAT_V = 2; // bump when a field is added: the crawl then re-reads every stock
function flat(d, built) {
  const o = { n: d.name, p: d.path, s: d.nse || d.bse || d.path.split('/')[2], ind: d.industry || '', sec: d.sector || d.broadIndustry || '', fin: built.financial ? 1 : 0, v: FLAT_V, yr: built.periods.year, qd: built.periods.quarter, bsd: built.periods.balanceSheet };
  for (const k of FLAT) o[k] = built.metrics[k] ? built.metrics[k].v : null;
  return o;
}

module.exports = { build, flat, FLAT, FLAT_V };
