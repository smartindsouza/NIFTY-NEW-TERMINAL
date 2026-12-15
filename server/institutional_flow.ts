import axios from 'axios';

// ============================================================================
// INSTITUTIONAL FLOW — daily FII/FPI and DII CASH-market activity, in ₹ crore.
//
// Not the same dataset as fii_service.ts, which reads F&O participant OI (long
// and short CONTRACTS). This is the cash market's rupee value: bought, sold and
// net per category, which is the headline figure quoted every evening.
//
// SOURCE. NSE's own report, the same numbers the exchange publishes. It needs a
// cookie handshake first — a bare request is refused — so the homepage is
// fetched to collect cookies and they are replayed on the data call, with
// browser headers. The cookie is reused until it fails rather than fetched per
// request.
//
// WHY IT IS STORED. NSE serves only the latest day at this endpoint, so history
// only exists if we keep it. Every successful fetch is written to SQLite keyed
// by date, which also means a day already captured survives NSE later blocking
// or changing the feed — the screen keeps working on what it already has.
//
// Provisional by nature: NSE publishes these as provisional after the close and
// they can be revised. Stored rows are therefore UPDATED on re-fetch, not
// ignored, so a revision replaces the provisional figure.
// ============================================================================

export type FlowSide = { buy: number; sell: number; net: number };
export type FlowDay = {
  date: string;            // ISO yyyy-mm-dd
  displayDate: string;     // as published, e.g. "04-Sep-2026"
  fii: FlowSide;
  dii: FlowSide;
  combinedBuy: number;
  combinedSell: number;
  combinedNet: number;
};

// NSE MOVED, AND THE HANDSHAKE BECAME THE FAILURE (16 Dec 2026). Martin: "Why is
// the flow screen showing the data for 7th December. Why is it not updating. I
// need it to update everyday without fail". Two things had gone wrong at once:
//  - NSE now answers this report at www.nseindia.in (the .com address replies
//    301 to it), and there it answers a plain request, no cookie needed. But
//    the homepage, which this file fetched first to collect a cookie, is now
//    refused with 403; with no cookie the code returned "no_cookie_from_nse"
//    and never asked for the report at all.
//  - so every day came from the public mirror below, and that stopped being
//    updated after 7 Dec. Nothing on screen said which source had failed.
// Now the report is asked for whether or not there is a cookie, at the new
// address first and the old one second; a cookie is collected from whatever
// the homepage replies (a 403 still sets one) and is only an extra. A refusal
// at one address moves on to the other rather than ending the attempt.
const NSE_HOSTS = ['https://www.nseindia.in', 'https://www.nseindia.com'];
const NSE_PATH = '/api/fiidiiTradeReact';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const cookieJars = new Map<string, { jar: string; at: number }>();

async function ensureCookie(host: string, force = false): Promise<string | null> {
  const have = cookieJars.get(host);
  if (!force && have && Date.now() - have.at < 20 * 60 * 1000) return have.jar;
  try {
    const r = await axios.get(host, {
      timeout: 10000,
      validateStatus: () => true,      // a refused homepage still hands out cookies
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html,application/xhtml+xml' },
    });
    const set = (r.headers as any)?.['set-cookie'];
    if (Array.isArray(set) && set.length) {
      const jar = set.map((c: string) => c.split(';')[0]).join('; ');
      cookieJars.set(host, { jar, at: Date.now() });
      return jar;
    }
  } catch (e) { /* the report is asked for without one */ }
  return null;
}

const num = (v: any): number => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** "04-Sep-2026" -> "2026-09-04". Returns null if it cannot be parsed, so a
 *  changed date format is visible rather than silently stored under a bad key. */
export function toIsoDate(display: string): string | null {
  const m = String(display || '').trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return null;
  const months: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
  const mm = months[m[2].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
}

/** Shape NSE's rows into one day. Categories arrive as "FII/FPI *" and "DII **". */
export function parseFiiDii(rows: any[]): { day: FlowDay | null; reason?: string } {
  if (!Array.isArray(rows) || rows.length === 0) return { day: null, reason: 'empty_response' };
  const pick = (needle: string) =>
    rows.find((r) => String(r?.category || '').toUpperCase().replace(/[^A-Z]/g, '').includes(needle));
  const fiiRow = pick('FII') || pick('FPI');
  const diiRow = pick('DII');
  if (!fiiRow || !diiRow) return { day: null, reason: 'category_missing' };
  const display = String(fiiRow.date || diiRow.date || '').trim();
  const iso = toIsoDate(display);
  if (!iso) return { day: null, reason: `unparsable_date:${display}`.slice(0, 60) };
  const side = (r: any): FlowSide => {
    const buy = num(r.buyValue), sell = num(r.sellValue);
    // Trust NSE's own net when present; fall back to the subtraction.
    const net = r.netValue !== undefined && r.netValue !== null && String(r.netValue).trim() !== ''
      ? num(r.netValue) : +(buy - sell).toFixed(2);
    return { buy, sell, net };
  };
  const fii = side(fiiRow), dii = side(diiRow);
  return {
    day: {
      date: iso, displayDate: display, fii, dii,
      combinedBuy: +(fii.buy + dii.buy).toFixed(2),
      combinedSell: +(fii.sell + dii.sell).toFixed(2),
      combinedNet: +(fii.net + dii.net).toFixed(2),
    },
  };
}

/** One plain-English line, the same reading Martin's reference screen gives. */
export function explain(d: FlowDay): string {
  const fiiBuying = d.fii.net >= 0, diiBuying = d.dii.net >= 0;
  const cr = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
  if (fiiBuying && diiBuying) return 'Both foreign and domestic institutions were net buyers.';
  if (!fiiBuying && !diiBuying) return 'Both foreign and domestic institutions were net sellers.';
  if (!fiiBuying && diiBuying) {
    return d.combinedNet >= 0
      ? `FIIs sold ${cr(d.fii.net)}, but stronger DII buying kept the combined institutional flow positive.`
      : `DIIs bought ${cr(d.dii.net)}, but heavier FII selling left the combined flow negative.`;
  }
  return d.combinedNet >= 0
    ? `DIIs sold ${cr(d.dii.net)}, but stronger FII buying kept the combined institutional flow positive.`
    : `FIIs bought ${cr(d.fii.net)}, but heavier DII selling left the combined flow negative.`;
}

/** Fetch the latest published day. Each address is asked plainly first, then
 *  once more with a cookie from its homepage; the first that gives a day wins.
 *  The reason returned names what every attempt said, so a failure can be read. */
export async function fetchLatestFlow(): Promise<{ day: FlowDay | null; reason?: string }> {
  const reasons: string[] = [];
  for (const host of NSE_HOSTS) {
    const tag = host.replace('https://www.', '');
    for (let attempt = 0; attempt < 2; attempt++) {
      const cookie = attempt === 0 ? (cookieJars.get(host)?.jar ?? null) : await ensureCookie(host, true);
      if (attempt === 1 && !cookie) { reasons.push(`${tag}:no_cookie`); break; }
      try {
        const r = await axios.get(host + NSE_PATH, {
          timeout: 12000,
          headers: {
            'User-Agent': UA, Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9', Referer: `${host}/reports/fii-dii`,
            ...(cookie ? { Cookie: cookie } : {}),
          },
        });
        const parsed = parseFiiDii(r.data);
        if (parsed.day) return parsed;
        reasons.push(`${tag}:${parsed.reason || 'no_day'}`);
        break;                                   // it answered; a cookie will not change the answer
      } catch (e: any) {
        const status = e?.response?.status ?? null;
        reasons.push(`${tag}:${status === 401 || status === 403 ? `blocked_${status}`
          : status === 429 ? 'rate_limited_429'
          : e?.code === 'ECONNABORTED' ? 'timeout'
          : status ? `http_${status}` : (e?.code || 'network_error')}`);
        if (!(status === 401 || status === 403)) break;   // only a refusal is worth a cookie
      }
    }
  }
  return { day: null, reason: reasons.join(', ') || 'unreachable' };
}


// ---------------------------------------------------------------------------
// HISTORY MIRROR. NSE's own endpoint serves only the latest day and, as the
// existing FII/DII page already found, is unreachable from the server. This
// is a public, cron-maintained mirror of the same NSE figures with months of
// history. Verified on 7 Sep 2026: its 04-Sep row matches NSE's published
// FII 13,857.58 / 16,969.52 and DII 19,254.19 / 10,324.07 exactly.
//
// It is a third-party mirror, and that is stated on screen — but every row it
// provides is checked against NSE's own figures whenever the direct fetch does
// succeed, and NSE wins on any disagreement, so the mirror can add history but
// never override the exchange.
// ---------------------------------------------------------------------------
const MIRROR_URL = 'https://raw.githubusercontent.com/MrChartist/fii-dii-data/main/data/history.json';

export async function fetchHistoryMirror(): Promise<{ days: FlowDay[]; reason?: string }> {
  try {
    const r = await axios.get(MIRROR_URL, { timeout: 15000, headers: { 'User-Agent': UA, Accept: 'application/json' } });
    const rows: any[] = Array.isArray(r.data) ? r.data : [];
    if (!rows.length) return { days: [], reason: 'mirror_empty' };
    const days: FlowDay[] = [];
    for (const row of rows) {
      const iso = toIsoDate(String(row?.date || ''));
      if (!iso) continue;
      const fii: FlowSide = { buy: num(row.fii_buy), sell: num(row.fii_sell), net: row.fii_net != null ? num(row.fii_net) : +(num(row.fii_buy) - num(row.fii_sell)).toFixed(2) };
      const dii: FlowSide = { buy: num(row.dii_buy), sell: num(row.dii_sell), net: row.dii_net != null ? num(row.dii_net) : +(num(row.dii_buy) - num(row.dii_sell)).toFixed(2) };
      // A row with no cash figures at all is not a trading day we can show.
      if (fii.buy === 0 && fii.sell === 0 && dii.buy === 0 && dii.sell === 0) continue;
      days.push({
        date: iso, displayDate: String(row.date), fii, dii,
        combinedBuy: +(fii.buy + dii.buy).toFixed(2),
        combinedSell: +(fii.sell + dii.sell).toFixed(2),
        combinedNet: +(fii.net + dii.net).toFixed(2),
      });
    }
    return { days };
  } catch (e: any) {
    const status = e?.response?.status ?? null;
    return { days: [], reason: status ? `mirror_http_${status}` : (e?.code || 'mirror_network_error') };
  }
}


// ---------------------------------------------------------------------------
// A THIRD SOURCE (16 Dec 2026; "I need it to update everyday without fail").
// With the mirror above gone quiet, NSE alone stood between the screen and a
// stale day. Trendlyne's FII/DII page carries the last month of the same
// provisional cash figures inside the page itself, one row a day:
//   ["2026-12-15", FII buy, FII sell, FII net, DII net, DII sell, DII buy, ...]
// Checked against NSE on 15 Dec 2026: 16772.6 / 15704.4 / 1068.2 and
// -2476.0 / 14033.6 / 11557.6 against NSE's 16772.64 / 15704.44 / 1068.2 and
// -2475.95 / 14033.55 / 11557.6. It is rounded to a tenth of a crore, so it is
// only ever used when it has a LATER day than NSE and the mirror, and the
// screen names it as the source.
// ---------------------------------------------------------------------------
const TRENDLYNE_URL = 'https://trendlyne.com/macro-data/fii-dii/latest/cash-pastmonth/';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseTrendlyne(html: string): FlowDay[] {
  // ONLY THE DAILY TABLE. The page holds monthly and yearly tables in the same
  // shape, their rows dated by month-end ("2026-12-31" with the month's
  // total), and one of those read as a day would be the newest "day" there
  // is. The daily table is the one that opens with "Last 30 Days"; it is
  // read up to the end of its own list, and nothing dated after today counts.
  const all = String(html || '').replace(/&quot;/g, '"');
  // Several daily tables open with "Last 30 Days" (the summary across cash
  // and F&O comes first); the cash one is the list whose heading row ends
  // with "DII Gross Purchase".
  const head = all.indexOf('DII Gross Purchase');
  const at = head < 0 ? -1 : all.indexOf('"Last 30 Days"', head);
  if (at < 0 || at - head > 400) return [];
  const end = all.indexOf(']]', at);
  const text = all.slice(at, end < 0 ? at + 20000 : end + 2);
  const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);   // IST
  const days = new Map<string, FlowDay>();
  const n = '(-?\\d+(?:\\.\\d+)?)';
  const re = new RegExp(`\\["(\\d{4})-(\\d{2})-(\\d{2})",\\s*${n},\\s*${n},\\s*${n},\\s*${n},\\s*${n},\\s*${n}`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const [, y, mo, d] = m;
    const v = m.slice(4, 10).map(Number);
    const fii: FlowSide = { buy: v[0], sell: v[1], net: v[2] };
    const dii: FlowSide = { buy: v[5], sell: v[4], net: v[3] };
    // The row must add up as a cash day does, or it is some other table's.
    if (!(fii.buy > 0 && fii.sell > 0 && dii.buy > 0 && dii.sell > 0)) continue;
    if (Math.abs(fii.buy - fii.sell - fii.net) > 1 || Math.abs(dii.buy - dii.sell - dii.net) > 1) continue;
    const iso = `${y}-${mo}-${d}`;
    if (days.has(iso) || iso > today) continue;
    days.set(iso, {
      date: iso, displayDate: `${d}-${MON[Number(mo) - 1] || mo}-${y}`, fii, dii,
      combinedBuy: +(fii.buy + dii.buy).toFixed(2),
      combinedSell: +(fii.sell + dii.sell).toFixed(2),
      combinedNet: +(fii.net + dii.net).toFixed(2),
    });
  }
  return [...days.values()];
}

export async function fetchTrendlyneFlow(): Promise<{ days: FlowDay[]; reason?: string }> {
  try {
    const r = await axios.get(TRENDLYNE_URL, { timeout: 15000, responseType: 'text', headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } });
    const days = parseTrendlyne(String(r.data || ''));
    return days.length ? { days } : { days: [], reason: 'trendlyne_no_rows' };
  } catch (e: any) {
    const status = e?.response?.status ?? null;
    return { days: [], reason: status ? `trendlyne_http_${status}` : (e?.code || 'trendlyne_network_error') };
  }
}
