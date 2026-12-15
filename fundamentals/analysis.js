// Scorecard: each check is rated green / amber / red with a plain-English note.

const last = (a) => (a && a.length ? a[a.length - 1] : null);
const row = (t, ...names) => {
  if (!t) return null;
  for (const n of names) if (t.rows[n]) return t.rows[n];
  return null;
};
const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);
const avg = (a) => { const v = a.filter((x) => x !== null && x !== undefined); return v.length ? sum(v) / v.length : null; };
const median = (a) => { const v = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const r1 = (n) => (n === null || n === undefined ? null : Math.round(n * 10) / 10);

function rate(v, good, ok, higherIsBetter = true) {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'na';
  if (higherIsBetter) return v >= good ? 'g' : v >= ok ? 'a' : 'r';
  return v <= good ? 'g' : v <= ok ? 'a' : 'r';
}

// Annual columns of P&L without the TTM column.
function annual(t) {
  if (!t) return { dates: [], idx: [] };
  const idx = t.dates.map((d, i) => (/TTM/i.test(d) ? -1 : i)).filter((i) => i >= 0);
  return { dates: idx.map((i) => t.dates[i]), idx };
}
const pick = (vals, idx) => (vals ? idx.map((i) => vals[i]) : []);

function analyse(d, peerList) {
  const fin = !!(d.pl && (d.pl.rows['Financing Profit'] || d.pl.rows['Revenue']));
  const checks = [];
  const add = (key, label, value, status, note) => checks.push({ key, label, value, status, note });

  const g = d.growth || {};
  const sales5 = g.sales?.['5 Years'] ?? g.sales?.['3 Years'];
  const prof5 = g.profit?.['5 Years'] ?? g.profit?.['3 Years'];
  const salesWord = fin ? 'Revenue' : 'Sales';

  add('sales', `${salesWord} growth (5 yr)`, sales5 != null ? `${sales5}% a year` : '—', rate(sales5, 12, 7),
    sales5 == null ? 'Not enough history.' : sales5 >= 12 ? 'The business is growing fast.' : sales5 >= 7 ? 'Steady, but not fast growth.' : 'Growth is slow — barely beating inflation.');

  add('profit', 'Profit growth (5 yr)', prof5 != null ? `${prof5}% a year` : '—', rate(prof5, 12, 7),
    prof5 == null ? 'Not enough history.' : prof5 >= 12 ? 'Profits are compounding well.' : prof5 >= 7 ? 'Profits are growing moderately.' : 'Profits have grown slowly or fallen.');

  const roe3 = g.roe?.['3 Years'] ?? d.top.ROE;
  add('roe', 'Return on equity (3 yr avg)', roe3 != null ? `${roe3}%` : '—', rate(roe3, 15, 10),
    roe3 == null ? '' : roe3 >= 15 ? 'Earns a high return on shareholders’ money.' : roe3 >= 10 ? 'Average return on shareholders’ money.' : 'Low return on shareholders’ money.');

  const pa = annual(d.pl);
  const np = pick(row(d.pl, 'Net Profit'), pa.idx);
  const eqCap = row(d.bs, 'Equity Capital');
  const reserves = row(d.bs, 'Reserves');
  const borrow = row(d.bs, 'Borrowings', 'Borrowing');
  const totalAssets = row(d.bs, 'Total Assets');
  const equityLatest = eqCap && reserves ? last(eqCap) + last(reserves) : null;

  if (!fin) {
    add('roce', 'Return on capital (ROCE)', d.top.ROCE != null ? `${d.top.ROCE}%` : '—', rate(d.top.ROCE, 15, 10),
      d.top.ROCE == null ? '' : d.top.ROCE >= 15 ? 'Uses all its capital (equity + debt) efficiently.' : d.top.ROCE >= 10 ? 'Capital is used reasonably well.' : 'Capital earns a weak return.');

    const de = equityLatest ? last(borrow) / equityLatest : null;
    add('debt', 'Debt to equity', de != null ? de.toFixed(2) : '—', rate(de, 0.5, 1, false),
      de == null ? '' : de < 0.1 ? 'Almost debt-free.' : de <= 0.5 ? 'Comfortable debt level.' : de <= 1 ? 'Moderate debt — keep an eye on it.' : 'Heavy debt compared with its own money.');

    const op = row(d.pl, 'Operating Profit'), oi = row(d.pl, 'Other Income'), int = row(d.pl, 'Interest');
    const ebit = op ? last(op) + (oi ? last(oi) : 0) : null;
    const intLast = int ? last(int) : null;
    let ic = null;
    if (ebit != null && intLast != null) ic = intLast <= 0.01 ? 999 : ebit / intLast;
    add('interest', 'Interest cover', ic == null ? '—' : ic >= 999 ? 'No interest' : `${ic.toFixed(1)}×`, rate(ic, 5, 2),
      ic == null ? '' : ic >= 999 ? 'Pays no interest.' : ic >= 5 ? 'Earnings cover interest many times over.' : ic >= 2 ? 'Interest is covered, but not by a big margin.' : 'Earnings barely cover interest — risky.');

    const ca = annual(d.cf);
    const cfoAll = row(d.cf, 'Cash from Operating Activity') || [];
    const n = Math.min(5, cfoAll.length, np.length);
    const cfo5 = sum(cfoAll.slice(-n)), np5 = sum(np.slice(-n));
    const conv = n && np5 > 0 ? cfo5 / np5 : null;
    add('cash', 'Profit turning into cash (5 yr)', conv != null ? `${Math.round(conv * 100)}%` : '—', rate(conv, 0.8, 0.5),
      conv == null ? 'Profits were negative, so this can’t be judged.' : conv >= 0.8 ? 'Reported profits are backed by real cash.' : conv >= 0.5 ? 'Only part of the profit shows up as cash.' : 'Profits are not turning into cash — a warning sign.');

    const opm = pick(row(d.pl, 'OPM %'), pa.idx);
    const opmTTM = last(row(d.pl, 'OPM %'));
    const opmAvg = avg(opm.slice(-6, -1));
    const diff = opmTTM != null && opmAvg != null ? opmTTM - opmAvg : null;
    add('margin', 'Operating margin trend', opmTTM != null ? `${opmTTM}% (5-yr avg ${r1(opmAvg)}%)` : '—', diff == null ? 'na' : diff >= 0 ? 'g' : diff >= -3 ? 'a' : 'r',
      diff == null ? '' : diff >= 0 ? 'Margins are at or above their usual level.' : diff >= -3 ? 'Margins slightly below their usual level.' : 'Margins have fallen noticeably.');
  } else {
    const roa = totalAssets && np.length ? (last(np) / last(totalAssets)) * 100 : null;
    add('roa', 'Return on assets', roa != null ? `${roa.toFixed(2)}%` : '—', rate(roa, 1.5, 0.9),
      roa == null ? '' : roa >= 1.5 ? 'Very profitable lender for its size.' : roa >= 0.9 ? 'Normal profitability for a lender.' : 'Low profit on its loan book.');
    const lev = equityLatest && totalAssets ? last(totalAssets) / equityLatest : null;
    add('leverage', 'Assets to equity (leverage)', lev != null ? `${lev.toFixed(1)}×` : '—', rate(lev, 8, 12, false),
      lev == null ? '' : lev <= 8 ? 'Well capitalised.' : lev <= 12 ? 'Normal leverage for a bank/lender.' : 'Highly leveraged — thin capital cushion.');
  }

  // Valuation
  const pe = d.top['Stock P/E'];
  const peerPEs = (peerList || []).filter((p) => p.symbol !== d.path.split('/')[2]).map((p) => p['Price to Earning']).filter((x) => x > 0 && x < 500);
  const medPE = median(peerPEs);
  const rel = pe > 0 && medPE ? pe / medPE : null;
  add('pe', 'P/E vs industry', pe ? `${pe} vs ${medPE ? r1(medPE) : '—'}` : 'Loss-making', pe > 0 ? (rel == null ? 'na' : rel <= 0.9 ? 'g' : rel <= 1.3 ? 'a' : 'r') : 'r',
    !(pe > 0) ? 'No positive earnings, so P/E can’t be used.' : rel == null ? 'No peer comparison available.' : rel <= 0.9 ? 'Cheaper than its industry peers.' : rel <= 1.3 ? 'Priced roughly in line with peers.' : 'Expensive compared with peers.');

  const peg = pe > 0 && prof5 > 0 ? pe / prof5 : null;
  add('peg', 'PEG (P/E ÷ profit growth)', peg != null ? peg.toFixed(2) : '—', rate(peg, 1, 2, false),
    peg == null ? 'Needs positive earnings and growth.' : peg <= 1 ? 'Price looks reasonable for the growth.' : peg <= 2 ? 'Paying a fair-to-full price for the growth.' : 'Price is high for the growth delivered.');

  // Promoters
  const shp = d.shareholding;
  const prom = shp && shp.rows['Promoters'];
  if (prom && prom.length) {
    const now = last(prom), before = prom[Math.max(0, prom.length - 5)];
    const ch = now - before;
    add('promoter', 'Promoter holding', `${now}% (${ch >= 0 ? '+' : ''}${r1(ch)} in 1 yr)`, ch < -2 ? 'r' : now >= 50 && ch >= -0.5 ? 'g' : 'a',
      ch < -2 ? 'Promoters have been selling stake.' : now >= 50 && ch >= -0.5 ? 'Promoters own a large, stable stake.' : 'Promoter stake is modest or edging down.');
  } else {
    add('promoter', 'Promoter holding', 'None', 'na', 'No promoter group — professionally run company.');
  }

  // Latest quarter momentum (YoY)
  const q = d.quarters;
  const qs = row(q, 'Sales', 'Revenue'), qp = row(q, 'Net Profit');
  if (qs && qs.length >= 5 && qp) {
    const sg = qs[qs.length - 5] ? ((last(qs) / qs[qs.length - 5]) - 1) * 100 : null;
    const pgBase = qp[qp.length - 5];
    const pg = pgBase > 0 ? ((last(qp) / pgBase) - 1) * 100 : null;
    const st = pg == null ? 'na' : pg >= 10 && sg >= 5 ? 'g' : pg >= 0 ? 'a' : 'r';
    add('quarter', `Latest quarter (${last(q.dates)}) vs last year`, `${salesWord} ${sg != null ? (sg >= 0 ? '+' : '') + Math.round(sg) + '%' : '—'}, profit ${pg != null ? (pg >= 0 ? '+' : '') + Math.round(pg) + '%' : '—'}`, st,
      st === 'g' ? 'Recent results are strong.' : st === 'a' ? 'Recent results are flat to modest.' : st === 'r' ? 'Profit fell in the latest quarter.' : '');
  }

  const rated = checks.filter((c) => c.status !== 'na');
  const pts = rated.reduce((s, c) => s + (c.status === 'g' ? 2 : c.status === 'a' ? 1 : 0), 0);
  const score = rated.length ? Math.round((pts / (rated.length * 2)) * 100) : null;
  const verdict = score == null ? '—' : score >= 70 ? 'Strong' : score >= 50 ? 'Mixed' : 'Weak';

  // Chart series (annual)
  const years = pa.dates.map((x) => x.replace(/^Mar 20/, "'").replace(/^(\w{3}) 20(\d\d)$/, "$1 '$2"));
  const ratiosA = d.ratios;
  const series = {
    years,
    sales: pick(row(d.pl, 'Sales', 'Revenue'), pa.idx),
    profit: np,
    eps: pick(row(d.pl, 'EPS in Rs'), pa.idx),
    opm: fin ? pick(row(d.pl, 'Financing Margin %'), pa.idx) : pick(row(d.pl, 'OPM %'), pa.idx),
    roce: ratiosA ? { years: ratiosA.dates, values: row(ratiosA, 'ROCE %', 'ROE %') || [], label: ratiosA.rows['ROCE %'] ? 'ROCE %' : 'ROE %' } : null,
    cash: d.cf ? { years: d.cf.dates, cfo: row(d.cf, 'Cash from Operating Activity') || [], fcf: row(d.cf, 'Free Cash Flow') || [] } : null,
    debt: d.bs && !fin ? { years: d.bs.dates, borrow: borrow || [], equity: (eqCap || []).map((v, i) => v + ((reserves || [])[i] || 0)) } : null,
    shareholding: shp,
  };

  return { financial: fin, checks, score, verdict, peerMedianPE: medPE, series };
}

module.exports = { analyse };
