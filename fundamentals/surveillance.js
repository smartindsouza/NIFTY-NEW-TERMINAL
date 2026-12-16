// EXCHANGE SURVEILLANCE (Phase 4, 16 Dec 2026). NSE's own published lists, read
// once a day: ASM (additional surveillance, long and short term), GSM (graded
// surveillance), ESM (enhanced surveillance, for small companies), suspended
// shares, and each share's series and price band. Matched to a stock by its NSE
// symbol. BSE's lists refuse automated reads (403), so a BSE-only share shows
// "not available", never "clear".
const { ProxyAgent, fetch } = require('undici');
const store = require('./db');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PROXY = process.env.SCREENER_PROXY || process.env.HTTPS_PROXY || '';
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6 };
const stageNo = (s) => { const m = /Stage\s+([IV]+)/i.exec(String(s || '')); return m ? ROMAN[m[1].toUpperCase()] || 1 : 1; };

let S = null;
try { S = JSON.parse(store.meta('surv') || 'null'); } catch { S = null; }
const state = { at: S ? S.at : null, error: null, via: S ? S.via : null };

async function readAll(dispatcher) {
  const opt = (h = {}) => ({ dispatcher, signal: AbortSignal.timeout(25000), headers: Object.assign({ 'User-Agent': UA, 'Accept-Language': 'en-US,en' }, h) });
  const home = await fetch('https://www.nseindia.com/reports/asm', opt({ Accept: 'text/html' }));
  if (!home.ok) throw new Error('NSE home ' + home.status);
  const base = new URL(home.url).origin;
  const cookie = (home.headers.getSetCookie ? home.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  const api = async (name) => { const r = await fetch(`${base}/api/${name}`, opt({ Accept: 'application/json', Referer: `${base}/reports/asm`, Cookie: cookie })); if (!r.ok) throw new Error(`NSE ${name} ${r.status}`); return r.json(); };
  const file = async (name) => { const r = await fetch(`https://nsearchives.nseindia.com/content/equities/${name}`, opt()); if (!r.ok) throw new Error(`NSE ${name} ${r.status}`); return r.text(); };
  const asmJ = await api('reportASM'), gsmJ = await api('reportGSM');
  const esmJ = await api('reportESM').catch(() => null);
  const out = { at: new Date().toISOString(), asm: {}, gsm: {}, esm: esmJ ? {} : null, susp: null, sec: null };
  for (const x of (asmJ.longterm?.data || [])) out.asm[x.symbol] = { term: 'L', stage: stageNo(x.asmSurvIndicator) };
  for (const x of (asmJ.shortterm?.data || [])) if (!out.asm[x.symbol]) out.asm[x.symbol] = { term: 'S', stage: stageNo(x.asmSurvIndicator) };
  for (const x of gsmJ) { const m = /GSM\s*-?\s*([0IV]+)\b/i.exec(x.survCode || ''); out.gsm[x.symbol] = { stage: m ? (m[1] === '0' ? 0 : ROMAN[m[1].toUpperCase()] || 0) : 0, ibc: /IBC/i.test(x.survCode || '') ? 1 : 0, desc: x.survCode }; }
  if (esmJ) for (const x of esmJ) out.esm[x.symbol] = { stage: stageNo(x.esmSurvIndicator) };
  if (Object.keys(out.asm).length < 5) throw new Error('NSE ASM list looks empty');
  try { out.susp = {}; for (const l of (await file('suspension.csv')).split(/\r?\n/).slice(1)) { const c = l.split(','); if (c[0]) out.susp[c[0].trim()] = (c[c.length - 1] || '').trim(); } } catch { out.susp = null; }
  try { out.sec = {}; for (const l of (await file('sec_list.csv')).split(/\r?\n/).slice(1)) { const c = l.split(','); if (c[0]) out.sec[c[0].trim()] = [c[1], c[3]]; } } catch { out.sec = null; }
  return out;
}

async function refresh() {
  for (const [via, d] of [['direct', undefined], ['proxy', PROXY ? new ProxyAgent(PROXY) : null]]) {
    if (d === null) continue;
    try { S = await readAll(d); S.via = via; store.setMeta('surv', JSON.stringify(S)); Object.assign(state, { at: S.at, error: null, via }); console.log('[surveillance] read via', via, Object.keys(S.asm).length, 'ASM', Object.keys(S.gsm).length, 'GSM'); return; }
    catch (e) { state.error = `${via}: ${e.message}`; console.error('[surveillance]', via, e.message); }
  }
}
// At start-up if older than 20 hours, then every day at 08:40 IST, once NSE has posted the day's lists.
function schedule() {
  if (!S || Date.now() - new Date(S.at).getTime() > 20 * 3600 * 1000) setTimeout(refresh, 8000);
  setInterval(() => { const d = new Date(Date.now() + 5.5 * 3600 * 1000); if (d.getUTCHours() === 8 && d.getUTCMinutes() === 40) refresh(); }, 60 * 1000);
}
// What the lists say about one NSE symbol. available:false = nothing known (no lists, or not an NSE share).
function lookup(sym) {
  if (!S) return { available: false, why: 'NSE’s surveillance lists could not be read' };
  if (!sym || /^\d+$/.test(sym)) return { available: false, why: 'Listed on BSE only: BSE’s surveillance lists cannot be read automatically' };
  const sec = S.sec ? S.sec[sym] : undefined;
  if (S.sec && !sec && !S.asm[sym] && !S.gsm[sym] && !(S.susp && S.susp[sym])) return { available: false, why: 'Not found on NSE’s list of traded shares (it may be BSE-only)' };
  return { available: true, at: S.at, asm: S.asm[sym] || null, gsm: S.gsm[sym] || null, esm: S.esm ? S.esm[sym] || null : undefined, suspended: S.susp ? (S.susp[sym] || null) : undefined, series: sec ? sec[0] : null, band: sec ? sec[1] : null };
}
module.exports = { refresh, schedule, lookup, status: () => Object.assign({ counts: S ? { asm: Object.keys(S.asm).length, gsm: Object.keys(S.gsm).length, esm: S.esm ? Object.keys(S.esm).length : null, suspended: S.susp ? Object.keys(S.susp).length : null, shares: S.sec ? Object.keys(S.sec).length : null } : null }, state) };
