// THE 100-POINT SCORE AND THE VALUATION VERDICT (Phase 2, 16 Dec 2026).
// Martin's spec: six weighted categories (20/20/20/15/15/10), configurable,
// every point explained, governance red flags and missing data CAP the score
// (growth can never buy them back), "not available" kept apart from "poor",
// lenders judged on lender measures, and never "undervalued" on P/E alone.
//
// Both functions take one flat record (metrics.flat) plus indPE (the industry's
// median P/E) and, on a stock's own page, peerPE (its closest competitors').
// Each measure is marked 0-100 on a straight line between a "0" level and a
// "100" level, printed beside it, so any mark can be checked by hand.

const fin = (x) => x !== null && x !== undefined && Number.isFinite(x);
const clamp = (v) => Math.max(0, Math.min(100, v));
const line = (v, zero, full) => (fin(v) ? clamp(((v - zero) / (full - zero)) * 100) : null);
const num = (v, d = 1) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-IN') : String(Math.round(v * 10 ** d) / 10 ** d));

const WEIGHTS = { p: 20, g: 20, h: 20, v: 15, m: 15, l: 10 };
const NAMES = { p: 'Profitability', g: 'Growth', h: 'Financial health', v: 'Valuation', m: 'Management and governance', l: 'Liquidity and price trend' };
const BANDS = [[80, 'Strong candidate'], [65, 'Worth researching'], [50, 'Needs caution'], [0, 'Avoid / investigate further']];
const band = (s) => (s == null ? 'Not enough data' : BANDS.find((b) => s >= b[0])[1]);
// A category with too little data to mark is counted at this, not left out:
// leaving it out would hand its weight to the categories that look good.
const NO_DATA_MARK = 40;

// One measure. zero/full are the levels that score 0 and 100.
function M(label, v, unit, zero, full, w, o = {}) {
  const pts = o.pts !== undefined ? o.pts : line(v, zero, full);
  const up = full > zero;
  return {
    label, w,
    value: o.text || (fin(v) ? num(v, o.d ?? 1) + unit : null),
    pts: pts == null ? null : Math.round(pts),
    scale: o.scale || `${num(zero, 2)}${unit} or ${up ? 'less' : 'more'} scores 0; ${num(full, 2)}${unit} or ${up ? 'more' : 'less'} scores 100`,
    why: pts == null ? (o.why || 'Not available from Screener') : undefined,
    note: o.note,
  };
}
function category(key, params, adj = 0, notes = []) {
  const all = params.reduce((s, p) => s + p.w, 0);
  const have = params.filter((p) => p.pts != null);
  const cov = all ? have.reduce((s, p) => s + p.w, 0) / all : 0;
  let score = null;
  if (cov >= 0.4) score = Math.round(clamp(have.reduce((s, p) => s + p.pts * p.w, 0) / have.reduce((s, p) => s + p.w, 0) + adj));
  else notes.push(`Too little data to mark this (counted as ${NO_DATA_MARK} out of 100, on the cautious side).`);
  return { key, name: NAMES[key], score, coverage: Math.round(cov * 100), params, notes };
}

function valuation(o) {
  const sig = [];
  const lossMaking = fin(o.eps) ? o.eps <= 0 : (o.deep && !fin(o.pe));
  const pe = fin(o.pe) && o.pe > 0 ? o.pe : null;
  const read = (v, cheap, rich, lowIsCheap = true) => (!fin(v) ? 'na' : lowIsCheap ? (v <= cheap ? 'cheap' : v >= rich ? 'rich' : 'fair') : (v >= cheap ? 'cheap' : v <= rich ? 'rich' : 'fair'));
  const rel = (base) => (pe && fin(base) && base > 0 ? pe / base : null);
  const pct = (r) => (r >= 1 ? `${Math.round((r - 1) * 100)}% above` : `${Math.round((1 - r) * 100)}% below`);

  const rInd = rel(o.indPE), rOwn = rel(o.medPE), rPeer = rel(o.peerPE);
  sig.push({ k: 'ind', label: 'P/E against its industry', value: rInd ? `${num(pe)} vs ${num(o.indPE)}` : null, read: read(rInd, 0.8, 1.25), note: rInd ? `${pct(rInd)} the industry’s median` : (pe ? 'No industry median available' : 'No positive earnings') });
  if (o.peerPE !== undefined) sig.push({ k: 'peer', label: 'P/E against closest competitors', value: rPeer ? `${num(pe)} vs ${num(o.peerPE)}` : null, read: read(rPeer, 0.8, 1.25), note: rPeer ? `${pct(rPeer)} the median of its nearest rivals by size` : 'Not available' });
  sig.push({ k: 'own', label: 'P/E against its own 5-year median', value: rOwn ? `${num(pe)} vs ${num(o.medPE)}` : null, read: read(rOwn, 0.8, 1.25), note: rOwn ? `${pct(rOwn)} its own usual level` : (pe ? 'No P/E history available' : 'No positive earnings') });
  sig.push({ k: 'peg', label: 'PEG (P/E ÷ profit growth)', value: fin(o.peg) ? num(o.peg, 2) : null, read: read(o.peg, 1, 2), note: fin(o.peg) ? (o.peg <= 1 ? 'The price is modest for the growth delivered' : o.peg >= 2 ? 'A high price for the growth delivered' : 'A fair-to-full price for the growth') : 'Needs positive earnings and positive profit growth' });

  // Intrinsic value: an ESTIMATE. Earnings per share grown for 5 years at the
  // slower of the 3- and 5-year profit growth (never above 15% a year), valued
  // at a normal P/E (the lower of its own and its industry's median, kept
  // between 8 and 25), brought back to today at 12% a year.
  let iv = null;
  const gs = [o.profit3, o.profit5].filter(fin);
  const anchors = [o.medPE, o.indPE].filter((x) => fin(x) && x > 0);
  if (pe && fin(o.eps) && o.eps > 0 && gs.length && anchors.length && fin(o.price) && o.price > 0) {
    const g = Math.max(0, Math.min(15, Math.min(...gs)));
    const exit = Math.max(8, Math.min(25, Math.min(...anchors)));
    const value = (o.eps * Math.pow(1 + g / 100, 5) * exit) / Math.pow(1.12, 5);
    iv = { value: Math.round(value * 100) / 100, mos: Math.max(-100, Math.round(((value - o.price) / value) * 100)), growth: g, exitPE: Math.round(exit * 10) / 10, eps: o.eps, discount: 12, years: 5 };
  }
  sig.push({ k: 'mos', label: 'Margin of safety (estimate)', value: iv ? (iv.mos <= -100 ? 'None' : `${iv.mos}%`) : null, read: iv ? read(iv.mos, 25, -25, false) : 'na', note: iv ? (iv.mos >= 0 ? `Price is ${iv.mos}% under the estimated value of ₹${num(iv.value)}` : `Price is ${Math.round((o.price / iv.value - 1) * 100)}% over the estimated value of ₹${num(iv.value)}`) : 'Needs positive earnings, a growth record and a P/E to anchor on' });

  const avail = sig.filter((s) => s.read !== 'na');
  const cheap = avail.filter((s) => s.read === 'cheap'), rich = avail.filter((s) => s.read === 'rich');
  const quality = fin(o.roe) && o.roe >= 10 && fin(o.profit3) && o.profit3 > 0 && !(fin(o.profitTTM) && o.profitTTM < -10);
  let verdict, explain;
  if (lossMaking && !pe) { verdict = 'Cannot be valued on earnings'; explain = 'The company is not making a profit, so price-to-earnings measures do not apply. A low share price says nothing about value here.'; }
  else if (avail.length < 2) { verdict = 'Not enough data'; explain = 'Fewer than two valuation measures are available, which is too little to judge.'; }
  else {
    const growthBased = cheap.some((s) => s.k === 'peg' || s.k === 'mos');
    if (cheap.length >= 2 && !rich.length && growthBased && quality) { verdict = 'Undervalued'; explain = `${cheap.length} of ${avail.length} measures point to a low price (${cheap.map((s) => s.label.replace(/ \(.*/, '')).join('; ')}), none to a high one, and the business behind it is sound: ROE ${num(o.roe)}% with profit growing.`; }
    else if ((rich.length >= 2 && !cheap.length) || rich.length >= 3) { verdict = 'Overvalued'; explain = `${rich.length} of ${avail.length} measures point to a high price (${rich.map((s) => s.label.replace(/ \(.*/, '')).join('; ')})${cheap.length ? '' : ', none to a low one'}.`; }
    else {
      verdict = 'Fairly valued';
      if (cheap.length >= 2 && !rich.length && !quality) explain = 'The ratios look cheap, but the business does not back it up (ROE under 10%, or profit not growing), so this is not called undervalued. A low price with weak earnings is often cheap for a reason.';
      else if (cheap.length >= 2 && !rich.length) explain = 'Cheap against other companies’ P/E, but not on its own growth (PEG) or estimated value, and a low P/E alone is not enough to call a stock undervalued.';
      else explain = `The measures are mixed or middling: ${cheap.length} low, ${rich.length} high, ${avail.length - cheap.length - rich.length} in line.`;
    }
  }
  return { verdict, explain, signals: sig, iv, lossMaking: !!lossMaking, ratios: { rInd, rOwn, rPeer } };
}

function score(o) {
  const F = !!o.fin, cats = {}, caps = [];
  const cap = (max, why) => caps.push({ max, why });

  // ---- profitability
  if (F) {
    cats.p = category('p', [
      M('Return on equity', o.roe, '%', 5, 18, 50),
      M('Return on assets', o.roa, '%', 0.3, 1.8, 50, { d: 2 }),
    ], 0, ['Lender measures: ROCE and operating margin do not apply to a bank or finance company.']);
  } else {
    const mt = fin(o.opm) && fin(o.opmAvg5) ? o.opm - o.opmAvg5 : null;
    cats.p = category('p', [
      M('Return on equity', o.roe, '%', 5, 20, 30),
      M('Return on capital (ROCE)', o.roce, '%', 5, 22, 30),
      M('Net profit margin', o.npm, '%', 0, 15, 20),
      M('Operating margin vs its 5-year average', mt, ' pts', -5, 2, 20, { text: fin(mt) ? `${num(o.opm)}% vs ${num(o.opmAvg5)}%` : null, note: fin(mt) && mt < -3 ? 'Margins have slipped well below their usual level' : undefined }),
    ]);
  }

  // ---- growth
  const falling = fin(o.profitTTM) && o.profitTTM < 0 && fin(o.qProfit) && o.qProfit < 0;
  cats.g = category('g', [
    M('Sales growth, 5 years', o.sales5, '% a year', 0, 15, 20),
    M('Profit growth, 5 years', o.profit5, '% a year', 0, 18, 20),
    M('Sales growth, 3 years', o.sales3, '% a year', 0, 15, 15),
    M('Profit growth, 3 years', o.profit3, '% a year', 0, 18, 15),
    M('EPS growth, 3 years', o.eps3, '% a year', 0, 15, 10, { why: 'Needs positive EPS at both ends of the period' }),
    M('Profit growth, last 12 months', o.profitTTM, '%', -10, 15, 10),
    M('Latest quarter profit vs last year', o.qProfit, '%', -20, 20, 10, { why: 'Needs a profit in the same quarter last year' }),
  ], falling ? -15 : 0, falling ? ['15 points taken off: profit is falling both over the last 12 months and in the latest quarter.'] : []);

  // ---- financial health
  if (F) {
    cats.h = category('h', [
      M('Assets to equity (leverage)', o.leverage, '×', 14, 7, 60),
      M('Bad loans and capital adequacy', null, '', 0, 1, 40, { why: 'Not available: Screener does not publish NPA or capital ratios. Check the bank’s results.' }),
    ], 0, ['Lender measures: debt to equity, interest cover and cash conversion do not apply.']);
  } else {
    const noDebt = !fin(o.icov) && fin(o.de) && o.de < 0.05;
    cats.h = category('h', [
      M('Debt to equity', o.de, '×', 1.5, 0.2, 30, { d: 2 }),
      M('Interest cover', o.icov, '×', 1.5, 8, 25, noDebt ? { pts: 100, text: 'No real debt' } : {}),
      M('Profit turning into cash, 5 years', o.cashConv, '%', 30, 90, 25, { why: 'Needs 3+ years of figures and a positive total profit' }),
      M('Years with positive free cash flow', o.fcfPos, '% of last 5', 20, 100, 10),
      M('Change in debt to equity, 3 years', o.deChg3, '×', 0.5, 0, 10, { d: 2, note: fin(o.deChg3) && o.deChg3 > 0.3 ? 'Debt has been rising faster than equity' : undefined }),
    ]);
    if (o.deep && !fin(o.de) && fin(o.pb) === false) cap(49, 'Shareholders’ equity is zero or negative.');
    if (fin(o.de) && o.de > 3) cap(64, `Very heavy debt: ${num(o.de, 2)}× equity.`);
  }

  // ---- valuation
  const val = valuation(o);
  const lm = val.lossMaking && !(fin(o.pe) && o.pe > 0);
  const vp = (k, zero, full, w, x) => { const s = val.signals.find((q) => q.k === k); return M(s.label, x, '', zero, full, w, Object.assign({ text: s.value, scale: `${zero} or more scores 0; ${full} or less scores 100`, note: s.read === 'na' ? undefined : s.note }, lm && k !== 'mos' && k !== 'peg' ? { pts: 0, text: 'Loss-making', note: 'No earnings to value the price against' } : { why: s.note })); };
  cats.v = category('v', [
    vp('ind', 1.6, 0.6, 30, val.ratios.rInd),
    vp('own', 1.6, 0.6, 25, val.ratios.rOwn),
    vp('peg', 3, 0.8, 25, o.peg),
    M('Margin of safety (estimate)', val.iv ? val.iv.mos : null, '%', -50, 30, 20, { why: 'Needs positive earnings, a growth record and a P/E to anchor on' }),
  ], 0, [`Verdict: ${val.verdict}.`]);

  // ---- management and governance
  const noProm = o.promoter === 0;
  // Dilution: when profit grows faster than profit PER SHARE, the gap is new shares.
  const dil = fin(o.profit3) && fin(o.eps3) && o.profit3 > 0 && o.profit3 <= 60 && o.eps3 > 0 ? (Math.pow((1 + o.profit3 / 100) / (1 + o.eps3 / 100), 3) - 1) * 100 : null;
  const inst = fin(o.fii) || fin(o.dii) ? (o.fii || 0) + (o.dii || 0) : null;
  cats.m = category('m', [
    M('Promoter holding', noProm ? null : o.promoter, '%', 20, 55, 30, noProm ? { why: 'No promoter group: professionally run, so not marked' } : {}),
    M('Promoter holding, change in 1 year', o.promoterChg, ' pts', -5, 0, 30, { d: 2, why: noProm ? 'No promoter group' : 'Less than a year of shareholding history' }),
    M('Promoter pledge', o.pledge, '% of holding', 50, 0, 20, fin(o.pledge) ? {} : (o.deep ? { pts: 85, text: 'None flagged', note: 'Screener prints a pledge only when it is large. None is flagged, so this is marked 85, not 100.' } : {})),
    M('Institutions’ holding (FII + DII)', inst, '%', 0, 25, 10),
    M('New shares issued, 3 years (implied)', dil, '%', 60, 10, 10, { d: 0, why: 'Needs steady positive profit and EPS growth over 3 years to work out', scale: '60% more shares or worse scores 0; 10% or less scores 100. Worked out from profit growing faster than EPS, so bonus issues and splits do not count; it is rough (±7 points).' }),
  ], 0, ['Not in Screener’s data, so not marked: auditor qualifications or resignations, related-party transactions and other governance concerns. A clean mark here does not clear them.']);
  if (fin(o.pledge) && o.pledge >= 50) cap(49, `Promoters have pledged ${num(o.pledge)}% of their holding.`);
  else if (fin(o.pledge) && o.pledge >= 25) cap(64, `Promoters have pledged ${num(o.pledge)}% of their holding.`);
  if (fin(o.promoterChg) && o.promoterChg <= -5) cap(49, `Promoters cut their stake by ${num(-o.promoterChg, 2)} points in a year.`);
  else if (fin(o.promoterChg) && o.promoterChg <= -2) cap(64, `Promoters cut their stake by ${num(-o.promoterChg, 2)} points in a year.`);
  if (cats.m.score != null && cats.m.score < 30) cap(64, 'Weak ownership and governance marks.');

  // ---- liquidity and price trend
  const v200 = fin(o.price) && fin(o.dma200) && o.dma200 > 0 ? (o.price / o.dma200 - 1) * 100 : null;
  const cross = fin(o.dma50) && fin(o.dma200) && o.dma200 > 0 ? (o.dma50 / o.dma200 - 1) * 100 : null;
  cats.l = category('l', [
    M('Traded a day', o.avgValue, '', 0, 1, 40, { pts: fin(o.avgValue) && o.avgValue > 0 ? line(Math.log10(o.avgValue), Math.log10(0.05), Math.log10(5)) : (fin(o.avgValue) ? 0 : null), text: fin(o.avgValue) ? `₹${num(o.avgValue, 2)} Cr` : null, scale: '₹0.05 Cr a day or less scores 0; ₹5 Cr or more scores 100' }),
    M('Price against its 200-day average', v200, '%', -20, 10, 25),
    M('50-day average against 200-day', cross, '%', -10, 5, 15),
    M('Share price, 1 year', o.ret1y, '%', -30, 20, 20),
  ]);
  if (fin(o.avgValue) && o.avgValue < 0.05) cap(64, `Barely trades: about ₹${num(o.avgValue * 100, 1)} lakh a day. Hard to buy or sell.`);

  // ---- missing critical data
  const missing = [];
  if (!fin(o.roe)) missing.push('return on equity');
  if (!fin(o.profit3) && !fin(o.profit5)) missing.push('profit growth');
  if (!fin(o.sales3) && !fin(o.sales5)) missing.push('sales growth');
  if (!F && !fin(o.de)) missing.push('debt to equity');
  if (!fin(o.promoter)) missing.push('shareholding');
  const scorable = !!o.deep && missing.length < 3;
  if (scorable && missing.length) cap(64, `Key figures are missing (${missing.join(', ')}), so the score is held at 64 or less.`);

  const maxCap = caps.length ? Math.min(...caps.map((c) => c.max)) : 100;
  const out = { cats, caps, cap: maxCap, missing, scorable, financial: F, valuation: val, weights: WEIGHTS };
  out.raw = scorable ? overall(cats, WEIGHTS) : null;
  out.score = scorable ? Math.min(out.raw, maxCap) : null;
  out.band = band(out.score);
  if (!scorable) out.reason = o.deep ? `Not scored: too many key figures are missing (${missing.join(', ')}).` : 'Not scored yet: this company’s page has not been read.';
  // What helped and what hurt most, for the summary.
  const moves = [];
  for (const k of Object.keys(cats)) for (const p of cats[k].params) if (p.pts != null) moves.push({ cat: cats[k].name, label: p.label, value: p.value, pts: p.pts, pull: ((p.pts - 50) * p.w * WEIGHTS[k]) / 100 });
  moves.sort((a, b) => b.pull - a.pull);
  out.helped = moves.filter((m) => m.pts >= 67).slice(0, 4);
  out.hurt = moves.filter((m) => m.pts < 34).reverse().slice(0, 4);
  return out;
}

// The weighted total. A category with no mark counts as NO_DATA_MARK.
function overall(cats, weights) {
  let s = 0, w = 0;
  for (const k of Object.keys(weights)) { const c = cats[k]; s += (c && c.score != null ? c.score : NO_DATA_MARK) * weights[k]; w += weights[k]; }
  return w ? Math.round(s / w) : null;
}

module.exports = { score, valuation, overall, band, WEIGHTS, NAMES, BANDS, NO_DATA_MARK };
