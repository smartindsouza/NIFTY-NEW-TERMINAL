// PENNY-STOCK RISK (Phase 4, 16 Dec 2026). A risk reading kept APART from the
// fundamental score: how likely a low-priced share is to trap the holder, not
// how good the business is. Points add up (more = riskier); some findings are
// "hard": they set the level to HIGH RISK or REJECT whatever the points and
// whatever the fundamental score says. A low share price is never treated as
// cheapness, and nothing here recommends a share.
const fin = (x) => x !== null && x !== undefined && Number.isFinite(x);
const n1 = (v, d = 1) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-IN') : String(Math.round(v * 10 ** d) / 10 ** d));

// From daily closes and volumes (oldest first): the unusual-trading flags.
function behaviour(price, volume) {
  const p = (price || []).map((x) => x[1]).filter(fin), v = (volume || []).map((x) => x[1]).filter(fin);
  if (p.length < 10) return null;
  const chg = []; for (let i = 1; i < p.length; i++) if (p[i - 1] > 0) chg.push((p[i] / p[i - 1] - 1) * 100);
  const last = chg.slice(-21);
  const bands = [2, 5, 10, 20];
  const circ = last.filter((c) => bands.some((b) => Math.abs(Math.abs(c) - b) <= 0.12)).length;
  const k = Math.min(21, p.length - 1);
  const mv = (p[p.length - 1] / p[p.length - 1 - k] - 1) * 100;
  let spike = null;
  if (v.length >= 10) { const s = v.slice().sort((a, b) => a - b), med = s[Math.floor(s.length / 2)]; const top = Math.max(...v.slice(-5)); if (med > 0) spike = top / med; }
  return { circDays: circ, mv1m: Math.round(mv), volSpike: spike === null ? null : Math.round(spike * 10) / 10, days: last.length };
}

// o: the flat record (+ deep flag). sv: surveillance.lookup(). x: page-only extras { beh, depth }.
function pennyRisk(o, sv, x = {}) {
  const checks = [], hard = [];
  let pts = 0;
  const add = (label, value, p, status, note) => { checks.push({ label, value, pts: p, status, note }); pts += p || 0; };
  const na = (label, why) => checks.push({ label, value: null, pts: 0, status: 'na', note: why });
  const HARD = (level, why) => hard.push({ level, why });
  const beh = x.beh || (fin(o.circDays) || fin(o.mv1m) ? { circDays: o.circDays, mv1m: o.mv1m, volSpike: o.volSpike } : null);

  // size and liquidity
  if (fin(o.mcap)) add('Market capitalisation', `₹${n1(o.mcap, 0)} Cr`, o.mcap < 50 ? 10 : o.mcap < 200 ? 6 : o.mcap < 500 ? 3 : 0, o.mcap < 50 ? 'bad' : o.mcap < 500 ? 'warn' : 'ok', o.mcap < 50 ? 'Tiny company: easy for a few traders to move' : o.mcap < 500 ? 'Small company' : 'Large enough not to be moved easily');
  else na('Market capitalisation', 'Not available');
  if (fin(o.avgValue)) {
    const lakh = o.avgValue * 100;
    add('Traded a day (1-month average)', o.avgValue >= 1 ? `₹${n1(o.avgValue, 1)} Cr` : `₹${n1(lakh, 1)} lakh`, o.avgValue < 0.05 ? 15 : o.avgValue < 0.25 ? 10 : o.avgValue < 1 ? 5 : 0, o.avgValue < 0.25 ? 'bad' : o.avgValue < 1 ? 'warn' : 'ok', o.avgValue < 0.05 ? 'Hardly trades: you may not be able to sell' : o.avgValue < 1 ? 'Thin trading: a sale of any size will move the price' : 'Trades enough to get in and out');
    if (o.avgValue < 0.01) HARD('REJECT', `Almost no trading: about ₹${n1(lakh, 2)} lakh a day.`);
    else if (o.avgValue < 0.05) HARD('HIGH', `Insufficient liquidity: about ₹${n1(lakh, 1)} lakh traded a day.`);
  } else na('Traded a day (1-month average)', o.deep ? 'No volume data from Screener' : 'This company’s page has not been read yet');
  if (fin(o.avgVol)) add('Shares traded a day', n1(o.avgVol, 0), 0, 'ok', '1-month average'); 
  const dp = x.depth;
  if (dp && fin(dp.bid) && fin(dp.ask) && dp.bid > 0 && dp.ask > 0) { const sp = ((dp.ask - dp.bid) / ((dp.ask + dp.bid) / 2)) * 100; add('Bid-ask spread (live, Kite)', `${n1(sp, 2)}%`, sp > 3 ? 8 : sp > 1 ? 4 : 0, sp > 3 ? 'bad' : sp > 1 ? 'warn' : 'ok', `Best buyer ₹${dp.bid}, best seller ₹${dp.ask}. A wide gap is a cost you pay on every trade`); }
  else if (dp && dp.oneSided) { add('Bid-ask spread (live, Kite)', dp.oneSided, 8, 'bad', 'Only one side of the market has orders: typical of a share locked at its circuit limit'); }
  else na('Bid-ask spread', x.depthWhy || 'Shown on the stock’s own page during market hours, from the terminal’s Kite feed');

  // owners
  if (fin(o.promoter)) {
    if (o.promoter > 0) add('Promoter holding', `${n1(o.promoter)}%`, o.promoter < 20 ? 4 : 0, o.promoter < 20 ? 'warn' : 'ok', o.promoter < 20 ? 'Promoters own little of it' : 'Promoters hold a meaningful stake');
    if (fin(o.promoterChg)) { add('Promoter holding, change in 1 year', `${o.promoterChg >= 0 ? '+' : ''}${n1(o.promoterChg, 2)} pts`, o.promoterChg <= -5 ? 10 : o.promoterChg <= -2 ? 6 : 0, o.promoterChg <= -5 ? 'bad' : o.promoterChg <= -2 ? 'warn' : 'ok', o.promoterChg <= -2 ? 'Promoters have been selling' : Math.abs(o.promoterChg) >= 5 ? 'A sudden rise: check why' : 'Steady'); if (o.promoterChg <= -5) HARD('HIGH', `Promoters cut their stake by ${n1(-o.promoterChg, 2)} points in a year.`); }
  } else na('Promoter holding and trend', 'Not available');
  if (fin(o.pledge)) { add('Promoter pledge', `${n1(o.pledge)}% of their holding`, o.pledge >= 50 ? 12 : o.pledge >= 25 ? 8 : 4, o.pledge >= 25 ? 'bad' : 'warn', 'Pledged shares can be sold by the lender if the price falls'); if (o.pledge >= 50) HARD('HIGH', `Promoters have pledged ${n1(o.pledge)}% of their holding.`); }
  else if (o.deep) add('Promoter pledge', 'None flagged', 0, 'ok', 'Screener prints a pledge only when it is large; the exact figure is not available');
  else na('Promoter pledge', 'This company’s page has not been read yet');

  // the business
  if (!o.fin) {
    if (fin(o.de)) add('Debt to equity', `${n1(o.de, 2)}×`, o.de > 2 ? 8 : o.de > 1 ? 4 : 0, o.de > 2 ? 'bad' : o.de > 1 ? 'warn' : 'ok', o.de > 1 ? 'Heavy borrowing for its size' : 'Borrowing is under control');
    else if (o.deep && !fin(o.pb)) { add('Debt to equity', 'Negative equity', 10, 'bad', 'Losses have wiped out shareholders’ funds'); HARD('HIGH', 'Shareholders’ equity is zero or negative.'); }
    else na('Debt to equity', 'Not available');
  }
  if (fin(o.sales3) || fin(o.profit3)) { const bad = (fin(o.sales3) && o.sales3 < 0) && (!fin(o.profit3) || o.profit3 < 0); add('Sales and profit growth, 3 years', `${fin(o.sales3) ? n1(o.sales3, 0) + '%' : '—'} / ${fin(o.profit3) ? n1(o.profit3, 0) + '%' : '—'} a year`, bad ? 6 : 0, bad ? 'bad' : 'ok', bad ? 'The business is shrinking' : 'Not shrinking'); }
  else na('Sales and profit growth', 'Not available');
  if (fin(o.eps)) add('Earnings', o.eps > 0 ? 'Profitable' : 'Loss-making', o.eps > 0 ? 0 : 6, o.eps > 0 ? 'ok' : 'bad', o.eps > 0 ? `EPS ₹${n1(o.eps, 2)} over the last 12 months` : 'Losing money over the last 12 months');
  if (!o.fin) {
    if (fin(o.fcfPos)) add('Free cash flow', `Positive in ${n1(o.fcfPos, 0)}% of the last 5 years`, o.fcfPos <= 20 ? 8 : o.fcfPos <= 40 ? 4 : 0, o.fcfPos <= 20 ? 'bad' : o.fcfPos <= 40 ? 'warn' : 'ok', o.fcfPos <= 20 ? 'Persistently burning cash' : 'Generates cash in most years');
    else na('Operating and free cash flow', 'Fewer than 3 years of cash flows');
  }
  if (fin(o.dilution)) add('Equity capital, change in 3 years', `${o.dilution >= 0 ? '+' : ''}${n1(o.dilution, 0)}%`, o.dilution > 100 ? 6 : o.dilution > 30 ? 3 : 0, o.dilution > 100 ? 'bad' : o.dilution > 30 ? 'warn' : 'ok', o.dilution > 30 ? 'Many more shares in issue. A bonus or split is harmless; repeated share sales dilute holders. Check which' : 'No large issue of new shares');
  else na('Equity dilution', 'Not available');

  // exchange surveillance
  if (sv && sv.available) {
    const when = `NSE list of ${String(sv.at).slice(0, 10)}`;
    if (sv.suspended) { add('Trading status', 'Suspended', 20, 'bad', `Suspended on NSE since ${sv.suspended}`); HARD('REJECT', `Trading in the share is suspended on NSE (since ${sv.suspended}).`); }
    else if (sv.suspended === null) add('Trading status', 'Not suspended', 0, 'ok', when);
    else na('Trading suspension', 'NSE’s suspension list could not be read');
    if (sv.gsm) { const g = sv.gsm; add('GSM (graded surveillance)', g.ibc ? 'Insolvency (IBC) + GSM' : `Stage ${g.stage}`, g.stage >= 1 || g.ibc ? 20 : 10, 'bad', `${g.desc}. ${when}. GSM is for companies whose price is not backed by their finances`); if (g.ibc) HARD('REJECT', 'The company is in insolvency proceedings (IBC) and under graded surveillance.'); else if (g.stage >= 2) HARD('REJECT', `NSE graded surveillance (GSM) stage ${g.stage}: trading is restricted.`); else HARD('HIGH', `NSE graded surveillance (GSM) stage ${g.stage}.`); }
    else add('GSM (graded surveillance)', 'Not on the list', 0, 'ok', when);
    if (sv.asm) { const a = sv.asm, long = a.term === 'L'; add('ASM (additional surveillance)', `${long ? 'Long-term' : 'Short-term'}, stage ${a.stage}`, long && a.stage >= 2 ? 12 : 8, long && a.stage >= 2 ? 'bad' : 'warn', `${when}. ASM is applied after unusual price or volume moves; higher stages mean tighter trading limits`); if (long && a.stage >= 2) HARD('HIGH', `NSE additional surveillance (ASM), long-term stage ${a.stage}.`); }
    else add('ASM (additional surveillance)', 'Not on the list', 0, 'ok', when);
    if (sv.esm) { add('ESM (enhanced surveillance)', `Stage ${sv.esm.stage}`, sv.esm.stage >= 2 ? 10 : 6, sv.esm.stage >= 2 ? 'bad' : 'warn', `${when}. ESM applies to very small companies with volatile prices${sv.esm.stage >= 2 ? '; stage II trades only once a week' : ''}`); if (sv.esm.stage >= 2) HARD('HIGH', 'NSE enhanced surveillance (ESM) stage II: trades only in a weekly auction window.'); }
    else if (sv.esm === null) add('ESM (enhanced surveillance)', 'Not on the list', 0, 'ok', when);
    if (sv.series) { const t2t = /^(BE|BZ|ST|SZ)$/.test(sv.series), z = /Z$/.test(sv.series); add('Trading restrictions', `Series ${sv.series}${sv.band ? `, price band ${sv.band}${/\d/.test(sv.band) ? '%' : ''}` : ''}`, z ? 8 : t2t ? 6 : (sv.band === '2' || sv.band === '5') ? 2 : 0, z ? 'bad' : t2t || sv.band === '2' || sv.band === '5' ? 'warn' : 'ok', z ? 'Z series: the company has not met listing rules. Delivery only, no intraday' : t2t ? 'Trade-for-trade: delivery only, no intraday' : (sv.band === '2' || sv.band === '5') ? 'A tight daily price limit, usually set after volatile trading' : 'Normal trading'); if (z) HARD('HIGH', `Traded in the ${sv.series} series: the company has not met listing rules.`); }
  } else { na('NSE surveillance (ASM, GSM, ESM), suspension and trading restrictions', (sv && sv.why) || 'Not available'); }

  // unusual trading
  if (beh) {
    if (fin(beh.mv1m)) add('Price move, 1 month', `${beh.mv1m >= 0 ? '+' : ''}${beh.mv1m}%`, Math.abs(beh.mv1m) >= 40 ? 6 : Math.abs(beh.mv1m) >= 25 ? 3 : 0, Math.abs(beh.mv1m) >= 40 ? 'bad' : Math.abs(beh.mv1m) >= 25 ? 'warn' : 'ok', Math.abs(beh.mv1m) >= 25 ? 'An abnormal move for one month: find the reason before trading' : 'No abnormal move');
    if (fin(beh.volSpike)) add('Volume spike', `${n1(beh.volSpike)}× its usual day`, beh.volSpike >= 8 ? 4 : beh.volSpike >= 4 ? 2 : 0, beh.volSpike >= 8 ? 'bad' : beh.volSpike >= 4 ? 'warn' : 'ok', 'Busiest of the last 5 days against the month’s typical day');
    if (fin(beh.circDays)) add('Days ending at a circuit limit', `${beh.circDays} of the last ${beh.days || 21}`, beh.circDays >= 5 ? 8 : beh.circDays >= 3 ? 5 : 0, beh.circDays >= 5 ? 'bad' : beh.circDays >= 3 ? 'warn' : 'ok', 'Days the close moved by almost exactly 2, 5, 10 or 20%: a sign of the share being locked at its limit. Worked out from closing prices, so approximate');
  } else na('Abnormal price moves, volume spikes and repeated circuits', o.deep ? 'Not read yet for this company: open its page' : 'This company’s page has not been read yet');
  na('Auditor qualifications or resignations', 'Not available: not in Screener’s or NSE’s data. Check the annual report and exchange announcements');

  pts = Math.min(100, pts);
  const assessed = !!o.deep || hard.length > 0;
  let level = pts >= 45 ? 'HIGH' : pts >= 25 ? 'MODERATE' : 'LOW';
  if (hard.some((h) => h.level === 'REJECT')) level = 'REJECT';
  else if (hard.length) level = 'HIGH';
  if (!assessed) level = 'NOT ASSESSED';
  return { level, points: pts, hard, checks, assessed, missing: checks.filter((c) => c.status === 'na').length };
}
module.exports = { pennyRisk, behaviour };
