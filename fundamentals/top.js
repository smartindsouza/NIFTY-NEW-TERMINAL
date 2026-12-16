// TOP OPPORTUNITIES (16 Dec 2026). Martin's spec: the ten most attractive stocks
// in each size band, ranked on INVESTMENT ATTRACTIVENESS (not the fundamental
// score alone), each with bear / base / bull return estimates and a risk score,
// after mandatory risk and data checks. Everything here is worked out from the
// screener's own records (the same figures, score, valuation and surveillance
// flags as the rest of the app), for every company, on every request: there is
// no hand-kept list. Nothing is a forecast anyone has promised: the returns are
// this model's arithmetic on stated assumptions.
const fin = (x) => x !== null && x !== undefined && Number.isFinite(x);
const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const line = (v, zero, full) => (fin(v) ? clamp(((v - zero) / (full - zero)) * 100) : null);
const r1 = (n) => (fin(n) ? Math.round(n * 10) / 10 : null);
const r2 = (n) => (fin(n) ? Math.round(n * 100) / 100 : null);
const n1 = (v, d = 1) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-IN') : String(Math.round(v * 10 ** d) / 10 ** d));
const med = (a) => { const v = a.filter(fin).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

// ---------------------------------------------------------------- projections
// Future price = future EPS × future P/E. Deliberately cautious: a first version
// let the P/E climb all the way to an industry average and produced base cases
// of 30-50% a year for low-P/E cyclicals, which no one should plan on.
//   Growth: the SLOWER of the 3- and 5-year profit growth, held to no more than
//   5 points above the best sales growth (profit cannot outrun sales for long),
//   then cut by 30% and capped at 15% a year, because past growth rarely lasts.
//   Bear = 40% of that less 2 points (floor −5%); bull = 130% plus 2 (cap 20%).
//   Starting EPS: the last 12 months', cut 15% when profit jumped 40%+ in that
//   year (a jump like that is often a peak, not a new level).
//   P/E: never picked by hand. "Normal" is the LOWER of the stock's own 5-year
//   median and its industry's median (kept between 6 and 35). Base: the P/E
//   moves towards normal (a third of the way in 1 year, three quarters in 3,
//   all the way in 5), but may rise at most 25% above today's; a P/E above
//   normal comes all the way down. Bear: towards 75% of normal and at least 15%
//   below today's. Bull: towards 115% of normal, at most 50% above today's.
//   Dividends: today's yield on today's price, growing with earnings, added up
//   and NOT reinvested.
const HORIZONS = [1, 3, 5], REVERT = { 1: 1 / 3, 3: 0.75, 5: 1 };
function project(o) {
  const pe = fin(o.pe) && o.pe > 0 ? o.pe : null;
  const anchors = [o.medPE, o.indPE].filter((x) => fin(x) && x > 0);
  const pg = [o.profit3, o.profit5].filter(fin), sg = [o.sales3, o.sales5].filter(fin);
  const miss = [];
  if (!(fin(o.eps) && o.eps > 0) || !pe) miss.push('positive earnings');
  if (!anchors.length) miss.push('a P/E history or industry P/E to anchor on');
  if (!pg.length) miss.push('a profit growth record');
  if (!(fin(o.price) && o.price > 0)) miss.push('a price');
  if (miss.length) return { ok: false, why: 'Insufficient data: needs ' + miss.join(', ') + '.' };
  let hist = Math.min(...pg);
  if (sg.length) hist = Math.min(hist, Math.max(...sg) + 5);
  const gBase = clamp(hist * 0.7, 0, 15);
  const g = { bear: Math.max(-5, gBase * 0.4 - 2), base: gBase, bull: Math.min(20, gBase * 1.3 + 2) };
  const normal = clamp(Math.min(...anchors), 6, 35);
  const target = { bear: Math.min(normal * 0.75, pe * 0.85), base: Math.min(normal, pe * 1.25), bull: Math.min(Math.max(normal * 1.15, pe), pe * 1.5) };
  const peak = fin(o.profitTTM) && o.profitTTM >= 40;
  const eps0 = o.eps * (peak ? 0.85 : 1);
  const dps0 = fin(o.divYield) && o.divYield > 0 ? (o.price * o.divYield) / 100 : 0;
  const out = { ok: true, asm: { growthHist: r1(hist), growth: { bear: r1(g.bear), base: r1(g.base), bull: r1(g.bull) }, normalPE: r1(normal), pe, ownMedPE: fin(o.medPE) && o.medPE > 0 ? o.medPE : null, indPE: fin(o.indPE) && o.indPE > 0 ? o.indPE : null, targetPE: { bear: r1(target.bear), base: r1(target.base), bull: r1(target.bull) }, eps: o.eps, eps0: r2(eps0), peak, price: o.price, divYield: o.divYield || 0 }, sc: {} };
  for (const k of ['bear', 'base', 'bull']) {
    out.sc[k] = {};
    for (const T of HORIZONS) {
      const f = k === 'bear' ? Math.max(REVERT[T], 0.6) : REVERT[T];
      const peT = pe + (target[k] - pe) * f;
      const epsT = eps0 * Math.pow(1 + g[k] / 100, T);
      const pT = epsT * peT;
      let div = 0; for (let t = 1; t <= T; t++) div += dps0 * Math.pow(1 + g[k] / 100, t);
      const fv = pT + div;
      out.sc[k][T] = { eps: r2(epsT), pe: r1(peT), price: r2(pT), gain: r1((pT / o.price - 1) * 100), div: r2(div), total: r1((fv / o.price - 1) * 100), cagr: r1((Math.pow(Math.max(fv, 0.0001) / o.price, 1 / T) - 1) * 100) };
    }
  }
  return out;
}

// ----------------------------------------------------------------------- risk
// Eight parts, each 0 (calm) to 100 (dangerous), from data we actually hold.
// Where a part is only a stand-in for the real thing, its note says so.
const RW = { valuation: 15, financial: 15, business: 10, earnings: 15, governance: 15, liquidity: 10, market: 10, industry: 10 };
const RNAME = { valuation: 'Valuation', financial: 'Financial', business: 'Business', earnings: 'Earnings', governance: 'Governance', liquidity: 'Liquidity', market: 'Market', industry: 'Industry' };
function riskOf(o, indStat) {
  const c = o.sc || {}, parts = {};
  const put = (k, v, note) => { parts[k] = { v: fin(v) ? Math.round(clamp(v)) : null, note }; };
  const anchors = [o.medPE, o.indPE].filter((x) => fin(x) && x > 0), normal = anchors.length ? clamp(Math.min(...anchors), 6, 35) : null;
  put('valuation', fin(c.v) ? 100 - c.v : null, fin(o.pe) && normal ? `P/E ${n1(o.pe)} against a normal ${n1(normal)} for it${o.val === 'O' ? ': a fall back to normal would cut the price' : ''}` : 'Valuation could not be measured');
  put('financial', fin(c.h) ? 100 - c.h : null, o.fin ? `A lender: assets ${fin(o.leverage) ? n1(o.leverage) + '×' : 'n/a'} its equity; bad-loan data is not available` : `Debt ${fin(o.de) ? n1(o.de, 2) + '× equity' : 'n/a'}${fin(o.icov) ? `, interest covered ${n1(o.icov)}×` : ''}${fin(o.cashConv) ? `, ${n1(o.cashConv, 0)}% of profit arriving as cash` : ''}`);
  put('business', fin(c.p) ? 100 - c.p : null, `Stand-in: how well the business earns (ROE ${fin(o.roe) ? n1(o.roe) + '%' : 'n/a'}${!o.fin && fin(o.opm) && fin(o.opmAvg5) ? `, margin ${n1(o.opm)}% vs ${n1(o.opmAvg5)}% usual` : ''}). Customer, product and competition risks are not in the data`);
  let e = 15; const ew = [];
  if (fin(o.profitTTM) && o.profitTTM < 0) { e += 25; ew.push(`profit down ${n1(-o.profitTTM, 0)}% over the last 12 months`); }
  if (fin(o.qProfit) && o.qProfit < 0) { e += 20; ew.push(`latest quarter’s profit down ${n1(-o.qProfit, 0)}% on last year`); }
  if (fin(o.profit3) && fin(o.profit5) && Math.abs(o.profit3 - o.profit5) > 20) { e += 15; ew.push(`uneven growth (${n1(o.profit3, 0)}% a year over 3 years, ${n1(o.profit5, 0)}% over 5)`); }
  if (!o.fin && fin(o.cashConv) && o.cashConv < 50) { e += 20; ew.push(`only ${n1(o.cashConv, 0)}% of profit arrives as cash`); }
  if (!fin(o.profit5)) { e += 10; ew.push('less than 5 years of profit history'); }
  put('earnings', e, ew.length ? ew.join('; ') : 'Profits have been steady');
  put('governance', fin(c.m) ? 100 - c.m : null, `${o.promoter ? `Promoters hold ${n1(o.promoter)}%${fin(o.promoterChg) && Math.abs(o.promoterChg) >= 0.5 ? ` (${o.promoterChg > 0 ? '+' : ''}${n1(o.promoterChg, 2)} pts in a year)` : ''}` : 'No promoter group'}${fin(o.pledge) ? `, ${n1(o.pledge)}% pledged` : ''}. Auditor and related-party issues are not in the data`);
  put('liquidity', fin(o.avgValue) && o.avgValue > 0 ? 100 - line(Math.log10(o.avgValue), Math.log10(0.05), Math.log10(20)) : null, fin(o.avgValue) ? `About ₹${o.avgValue >= 1 ? n1(o.avgValue) + ' Cr' : n1(o.avgValue * 100) + ' lakh'} traded a day` : 'No volume data');
  const swing = fin(o.high52) && fin(o.low52) && o.low52 > 0 ? (o.high52 / o.low52 - 1) * 100 : null;
  const below = fin(o.price) && fin(o.dma200) && o.dma200 > 0 ? (1 - o.price / o.dma200) * 100 : null;
  const mk = [line(swing, 30, 150), fin(below) ? line(below, -5, 25) : null].filter(fin);
  put('market', mk.length ? mk.reduce((a, b) => a + b, 0) / mk.length : null, `Stand-in for market sensitivity: ${fin(swing) ? `the price ranged ${n1(swing, 0)}% from low to high this year` : 'no range data'}${fin(below) && below > 0 ? `, and sits ${n1(below, 0)}% under its 200-day average` : ''}. No beta is available`);
  put('industry', indStat ? line(indStat.falling, 15, 60) : null, indStat ? `${n1(indStat.falling, 0)}% of the ${indStat.n} companies in ${o.ind} have falling profits over the last 12 months` : 'Too few companies in its industry to judge');
  let s = 0, w = 0; const have = Object.keys(RW).filter((k) => parts[k].v != null);
  for (const k of have) { s += parts[k].v * RW[k]; w += RW[k]; }
  let score = w >= 60 ? Math.round(s / w) : null;
  // One very bad part should not hide behind seven calm ones.
  const worst = have.length ? Math.max(...have.map((k) => parts[k].v)) : 0;
  if (score != null && worst >= 85) score = Math.max(score, 50);
  const cls = score == null ? 'Not assessed' : score < 30 ? 'Low' : score < 50 ? 'Moderate' : score < 70 ? 'High' : 'Very high';
  const top3 = have.slice().sort((a, b) => parts[b].v * RW[b] - parts[a].v * RW[a]).slice(0, 3).map((k) => ({ k, name: RNAME[k], v: parts[k].v, note: parts[k].note }));
  return { score, cls, parts, top3 };
}

// -------------------------------------------------------------- attractiveness
// What a buyer gets for today's price. The fundamental score asks "how good is
// the company"; this asks "how good is the purchase": less weight on quality,
// more on what is paid and on the return the model expects, with the bear case
// and the risk score pulling it down.
const AW = { quality: 15, growth: 15, health: 10, governance: 10, liquidity: 5, valuation: 20, ret: 20, downside: 5 };
function attract(o, pj, rk) {
  const c = o.sc || {};
  const p = { quality: c.p, growth: c.g, health: c.h, governance: c.m, liquidity: c.l, valuation: c.v, ret: pj.ok ? line(pj.sc.base[5].cagr, 0, 18) : null, downside: pj.ok ? line(pj.sc.bear[3].cagr, -15, 5) : null };
  let s = 0, w = 0; for (const k of Object.keys(AW)) { s += (fin(p[k]) ? p[k] : 35) * AW[k]; w += AW[k]; }
  let a = s / w;
  const pen = rk.score != null && rk.score > 40 ? (rk.score - 40) * 0.5 : 0;
  a = Math.min(a - pen, fin(o.scap) ? o.scap : 100);
  return { score: Math.round(clamp(a)), parts: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, fin(v) ? Math.round(v) : null])), penalty: Math.round(pen) };
}

// ------------------------------------------------------------------ eligibility
// Mandatory checks, before any ranking. Stricter for small and micro caps.
const MIN_TRADED = { L: 5, M: 5, S: 1, X: 0.25 }; // ₹ Cr a day
function excluded(o, sv, pj, rk, today) {
  const big = o.band === 'L' || o.band === 'M';
  if (!o.deep) return ['data', 'Its page has not been read'];
  if (!o.scorable || o.score == null) return ['data', 'Too many key figures are missing to score it'];
  if (o.at && (new Date(today) - new Date(o.at)) / 864e5 > 10) return ['data', `Figures last read ${o.at}: too old`];
  if (!pj.ok) return ['data', pj.why];
  if (sv && sv.available) {
    if (sv.suspended) return ['risk', 'Trading is suspended on NSE'];
    if (sv.gsm) return ['risk', 'On NSE’s graded surveillance (GSM) list'];
    if (sv.asm && sv.asm.term === 'L' && sv.asm.stage >= 2) return ['risk', `On NSE’s long-term ASM list, stage ${sv.asm.stage}`];
    if (sv.esm && (sv.esm.stage >= 2 || !big)) return ['risk', `On NSE’s enhanced surveillance (ESM) list, stage ${sv.esm.stage}`];
    if (sv.asm && !big) return ['risk', 'On NSE’s additional surveillance (ASM) list'];
    if (sv.series && /^(BE|BZ|ST|SZ)$/.test(sv.series)) return ['risk', `Trade-for-trade series ${sv.series}`];
  } else if (!big) return ['data', 'Not on NSE’s list of traded shares, so its surveillance status cannot be checked'];
  if (fin(o.scap) && o.scap <= 49) return ['risk', 'A serious red flag caps its score at 49'];
  if (!big && fin(o.scap) && o.scap < 100) return ['risk', 'A red flag or missing key figure caps its score'];
  if (!fin(o.avgValue)) return ['data', 'No trading-volume data'];
  if (o.avgValue < MIN_TRADED[o.band]) return ['risk', `Trades under ₹${MIN_TRADED[o.band]} Cr a day: too thin for its size band`];
  if (o.band === 'X' && !(o.mcap >= 100)) return ['risk', 'Market cap under ₹100 Cr'];
  if (!big && !o.fin && fin(o.de) && o.de > 1.5) return ['risk', `Debt ${n1(o.de, 2)}× equity: too high for a small company`];
  if (!big && o.promoter > 0 && o.promoter < 25) return ['risk', `Promoters hold only ${n1(o.promoter)}%`];
  if (!big && fin(o.promoterChg) && o.promoterChg <= -2) return ['risk', 'Promoters have been selling'];
  if (rk.score == null) return ['data', 'Risk could not be assessed'];
  if (rk.cls === 'Very high') return ['risk', `Risk score ${rk.score}: very high`];
  if (!big && rk.score >= 60) return ['risk', `Risk score ${rk.score}: too high for a small company`];
  return null;
}

function thesis(o, pj, rk) {
  const t = [];
  if (o.fin) { if (fin(o.roe)) t.push(`ROE ${n1(o.roe)}%${fin(o.roa) ? ` and return on assets ${n1(o.roa, 2)}%` : ''}`); }
  else if (fin(o.roe) && fin(o.roce)) t.push(`ROE ${n1(o.roe)}% and ROCE ${n1(o.roce)}%`);
  if (fin(o.profit5) && fin(o.sales5)) t.push(`sales up ${n1(o.sales5, 0)}% and profit ${n1(o.profit5, 0)}% a year over 5 years`);
  else if (fin(o.profit3)) t.push(`profit up ${n1(o.profit3, 0)}% a year over 3 years`);
  if (!o.fin && fin(o.de)) t.push(o.de < 0.1 ? 'almost no debt' : `debt ${n1(o.de, 2)}× equity`);
  if (!o.fin && fin(o.cashConv) && o.cashConv >= 80) t.push(`${n1(o.cashConv, 0)}% of profit arriving as cash`);
  const a = pj.asm;
  const v = `P/E ${n1(a.pe)} against ${a.ownMedPE ? `its own 5-year median of ${n1(a.ownMedPE)}` : ''}${a.ownMedPE && a.indPE ? ' and ' : ''}${a.indPE ? `${n1(a.indPE)} for its industry` : ''}`;
  const vw = { U: 'Undervalued', F: 'Fairly valued', O: 'Overvalued' }[o.val] || 'Valuation unclear';
  return `${t.join('; ').replace(/^./, (x) => x.toUpperCase())}. ${vw}: ${v}. The base case assumes earnings grow ${n1(a.growth.base)}% a year and the P/E settles at ${n1(a.targetPE.base)}${a.peak ? ', starting from earnings cut 15% because last year’s jump may be a peak' : ''}.`;
}

function build(rows, lookup, opts = {}) {
  const micro = fin(opts.micro) && opts.micro > 0 ? opts.micro : 1000;
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  // industry backdrop: share of companies with falling 12-month profit
  const ind = {};
  for (const o of rows) if (o.deep && fin(o.profitTTM) && o.ind) { const x = ind[o.ind] || (ind[o.ind] = { n: 0, f: 0 }); x.n++; if (o.profitTTM < 0) x.f++; }
  const indStat = (name) => { const x = ind[name]; return x && x.n >= 5 ? { n: x.n, falling: (x.f / x.n) * 100 } : null; };
  const all = [], stats = { analysed: 0, eligible: 0, excludedRisk: 0, excludedData: 0, highAttr: 0, bands: {} };
  for (const src of rows) {
    if (!fin(src.mcap)) continue;
    stats.analysed++;
    const o = Object.assign({}, src);
    // AMFI's method: the 100 largest are large caps, the next 150 mid caps, the rest small caps.
    // (AMFI ranks on six months' average market cap; this uses the latest.) Micro = a small cap under the threshold.
    o.band = o.rank <= 100 ? 'L' : o.rank <= 250 ? 'M' : o.mcap >= micro ? 'S' : 'X';
    const pj = project(o), rk = riskOf(o, indStat(o.ind));
    const sv = lookup(/^\d+$/.test(o.s || '') ? null : o.s);
    const ex = excluded(o, sv, pj, rk, today);
    const b = stats.bands[o.band] || (stats.bands[o.band] = { analysed: 0, eligible: 0, excludedRisk: 0, excludedData: 0 });
    b.analysed++;
    if (ex) { if (ex[0] === 'risk') { stats.excludedRisk++; b.excludedRisk++; } else { stats.excludedData++; b.excludedData++; } continue; }
    const at = attract(o, pj, rk);
    stats.eligible++; b.eligible++; if (at.score >= 70) stats.highAttr++;
    all.push({
      n: o.n, p: o.p, s: o.s, band: o.band, sec: o.sec, ind: o.ind, fin: o.fin ? 1 : 0, price: o.price, mcap: o.mcap, pe: o.pe, pb: o.pb, roe: o.roe, roce: o.roce, sales3: o.sales3, sales5: o.sales5, profit3: o.profit3, profit5: o.profit5, profitTTM: o.profitTTM, qSales: o.qSales, qProfit: o.qProfit, de: o.de, divYield: o.divYield, avgValue: o.avgValue,
      fund: o.score, sc: o.sc, val: o.val, mos: o.mos, attr: at.score, aparts: at.parts, apen: at.penalty, risk: rk.score, rcls: rk.cls, rparts: rk.parts, risks: rk.top3, pj, thesis: thesis(o, pj, rk), at: o.at, qd: o.qd, yr: o.yr,
    });
  }
  all.sort((a, b) => b.attr - a.attr || a.risk - b.risk);
  const bands = {}; for (const k of ['L', 'M', 'S', 'X']) bands[k] = all.filter((x) => x.band === k).slice(0, 40);
  // ---- lists by style: each has its own rule and its own order
  const top = (f, s, why) => all.filter(f).sort(s).slice(0, 10).map((x) => Object.assign({}, x, { why: why(x) }));
  const c5 = (x) => x.pj.sc.base[5].cagr;
  const styles = [
    { k: 'overall', name: 'Best overall', rule: 'The ten highest Investment Attractiveness scores across every size band.', list: top(() => true, (a, b) => b.attr - a.attr, (x) => `Attractiveness ${x.attr}, risk ${x.risk}`) },
    { k: 'value', name: 'Best value', rule: 'Valuation mark 70+ and a margin of safety of 10%+ on the app’s value estimate, with a sound business (profitability mark 50+). Ordered by margin of safety.', list: top((x) => x.sc.v >= 70 && x.mos >= 10 && x.sc.p >= 50, (a, b) => b.mos - a.mos, (x) => `Margin of safety ${x.mos}%, P/E ${n1(x.pe)} vs normal ${n1(x.pj.asm.normalPE)}`) },
    { k: 'growth', name: 'Best growth', rule: 'Sales and profit both up 15%+ a year over 3 years, the last 12 months still growing, and the latest quarter not falling. Ordered by growth mark, then attractiveness.', list: top((x) => x.sales3 >= 15 && x.profit3 >= 15 && x.profitTTM > 0 && !(x.qProfit < 0), (a, b) => b.sc.g - a.sc.g || b.attr - a.attr, (x) => `Sales +${n1(x.sales3, 0)}%, profit +${n1(x.profit3, 0)}% a year over 3 years`) },
    { k: 'quality', name: 'Best quality', rule: 'Profitability 80+, financial health 80+ and governance 70+ out of 100, whatever the price. Ordered by the three added together.', list: top((x) => x.sc.p >= 80 && x.sc.h >= 80 && x.sc.m >= 70, (a, b) => (b.sc.p + b.sc.h + b.sc.m) - (a.sc.p + a.sc.h + a.sc.m), (x) => `Profitability ${x.sc.p}, health ${x.sc.h}, governance ${x.sc.m}${x.val === 'O' ? ' (but priced high)' : ''}`) },
    { k: 'dividend', name: 'Best dividend', rule: 'Dividend yield 2.5%+, profit not shrinking over 5 years, financial health 60+. Ordered by yield.', list: top((x) => x.divYield >= 2.5 && x.profit5 >= 0 && x.sc.h >= 60, (a, b) => b.divYield - a.divYield, (x) => `Yield ${n1(x.divYield, 2)}%, health ${x.sc.h}`) },
    { k: 'small', name: 'Best small caps', rule: 'Small caps with low or moderate risk only, ordered by the base-case 5-year return (not by attractiveness, so it differs from the Small Cap tab).', list: top((x) => x.band === 'S' && x.risk < 50, (a, b) => c5(b) - c5(a), (x) => `Base case ${sgn(c5(x))}% a year over 5 years, risk ${x.risk}`) },
    { k: 'micro', name: 'Best micro caps', rule: 'Micro caps with low or moderate risk and at least ₹1 Cr traded a day (four times the tab’s minimum), ordered by attractiveness.', list: top((x) => x.band === 'X' && x.risk < 50 && x.avgValue >= 1, (a, b) => b.attr - a.attr, (x) => `Attractiveness ${x.attr}, ₹${n1(x.avgValue)} Cr traded a day`) },
    { k: 'turn', name: 'Possible turnarounds', rule: 'Weak past, better present: profit grew under 5% a year over 3 years, but the last 12 months are up and the latest quarter’s sales and profit are both up 15%+. These carry more risk than the other lists.', list: top((x) => (x.profit3 == null || x.profit3 < 5) && x.profitTTM > 0 && x.qProfit >= 15 && x.qSales >= 15, (a, b) => b.qProfit - a.qProfit, (x) => `Latest quarter: sales +${n1(x.qSales, 0)}%, profit +${n1(x.qProfit, 0)}%`) },
  ];
  return { asOf: today, micro, stats, bands, styles, minTraded: MIN_TRADED, weights: AW, riskWeights: RW };
}
const sgn = (v) => (v > 0 ? '+' : '') + n1(v);

module.exports = { build, project, riskOf, attract, excluded };
