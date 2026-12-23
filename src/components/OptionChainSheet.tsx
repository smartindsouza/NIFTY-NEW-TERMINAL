import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LoadingBars } from '@/components/ui/loading-bars';
import { lockPageScroll } from '../lib/scrollLock';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { navigate } from 'wouter/use-browser-location';
import { ChevronsUpDown, LineChart, ShoppingBasket, X } from 'lucide-react';
import { toast } from 'sonner';
import { addWsMessageListener } from '../hooks/useWebSocket';
import { optionGreeks, yearsToExpiry, type Greeks } from '../lib/optionGreeks';
import { jodiBasket, useJodiBasket, basketFull, basketCount, LIST_MAX, type BasketLeg } from '../lib/jodiBasket';

// THE OPTION CHAIN IS LEMONN'S (17 Nov 2026). Martin: "I also want to completely
// redesign the option chain screen same as in the lemon app. So remove the
// option chain screen already present in my app completely and redesign it as
// shown in the videos with the Greeks button and horizontal inward scrolling
// when Greeks are enabled. I also want the option strike chart to open/selected
// for scalp pro when I tap in the strike price in the option chain."
// Everything below is measured off his recording of Lemonn's chain (1290 x 2796,
// three pixels to the point):
//   - a sheet that comes up over what is on screen, from 152pt down;
//   - a row of controls 54pt tall — All, the expiry, and the Greeks switch in
//     an outlined pill at the right;
//   - a line of four facts 36pt tall: the trend, PCR, Max Pain, ATM IV;
//   - the table: Strike is a column 88pt wide down the middle, a shade lighter
//     than the rest, and never moves. Rows are 54pt. With Greeks off each side
//     is one column, the price with its change on the day under it. With
//     Greeks on each side is eight columns of half the width — LTP, OI, IV,
//     Delta, Gamma, Vega, Theta, Rho, counting outward from the Strike — two of
//     them in view, and the two sides slide TOWARDS each other under the Strike
//     as a finger drags either of them: "inward";
//   - cells in the money are a shade of blue; a thin bar along the foot of each
//     row, out from the Strike, is that strike's open interest against the
//     largest on its side (calls red, puts green); the strike everyone is
//     hurt most at carries "Max Pain", the strikes with most put and call open
//     interest "OI Support" and "OI Resistance";
//   - between the last strike under the index and the first above it, a white
//     pill with the index and its change on the day.
// The broker gives prices and open interest; the implied volatility and the
// Greeks are worked out here, by the model Lemonn's own figures fit (see
// lib/optionGreeks).
// A TAP ON A PRICE OPENS THAT OPTION IN SCALPPRO: anything on the call side of
// a row is its Call, anything on the put side its Put. The strike itself opens
// the one that is out of the money — the Call above the index, the Put below.

const STRIKE_W = 88, ROW_H = 54, SPOT_H = 43;
// THE DESKTOP'S CHAIN (18 Nov 2026). Martin: "option chain is missing in the
// desktop version. Re work the option chain ... in the desktop version to fit
// the desktop screen. Option chain does not need the Greeks button in desktop.
// Show it with the Greeks". On a screen 1,024px wide or more the sheet fills
// the screen bar a margin, and every column is in view at once — the eight of
// each side, counting outward from the Strike, as the phone shows them two at
// a time — so there is no Greeks switch, no "All" jump list and nothing to
// slide. Rows are a little shorter (more strikes in view), the Strike column a
// little wider (its tags), and the index is named, since nothing else on the
// sheet says which chain it is. A phone, even held sideways, is not this wide
// and keeps the sheet exactly as it was.
export const WIDE_CHAIN_QUERY = '(min-width: 1024px)';
const WIDE = { strikeW: 104, rowH: 46, spotH: 40, minCol: 58 };
// ACCENT MODE reaches these through --am-red / --am-green, set on <html> only
// while the mode is on (src/index.css); off, the fallback is the colour as it
// always was. They are inline styles, which the mode's Tailwind remap cannot
// touch (Martin, 11 Dec 2026: "Accent mode on doesn't change the color of the
// OI bar"). Use them only where CSS reads them (style), not in SVG attributes
// or by appending hex alpha.
const GREEN = 'var(--am-green, #2EA068)', RED = 'var(--am-red, #E24556)', BLUE = 'var(--primary)', TREND_BLUE = 'var(--primary)';
const SIDE_COLS = ['ltp', 'oi', 'iv', 'delta', 'gamma', 'vega', 'theta', 'rho'] as const;
type Col = typeof SIDE_COLS[number];
const HEAD: Record<Col, [string, string]> = {
  ltp: ['Call LTP', 'Put LTP'], oi: ['Call OI', 'Put OI'], iv: ['IV', 'IV'], delta: ['Call Delta', 'Put Delta'],
  gamma: ['Gamma', 'Gamma'], vega: ['Vega', 'Vega'], theta: ['Theta', 'Theta'], rho: ['Rho', 'Rho'],
};
const JUMPS: [string, number][] = [['All', 0], ['IV', 2], ['Delta', 3], ['Gamma', 4], ['Vega', 5], ['Theta', 6], ['Rho', 6]];

type Leg = { strikePrice: number; ltp: number; chgLtp?: number | null; oi?: number | null; chgOi?: number | null; tradingsymbol?: string; instrument_token?: string | number; lot_size?: number; exchange?: string; expiry?: string };
type Chain = { spot: number; spotToken?: number | string; strikes: number[]; ceData: Record<string, Leg>; peData: Record<string, Leg>; expiryDate: string; expiries: string[]; analytics?: any };
type Cell = { main: string; sub?: string; tone?: 'up' | 'down' };

const inr = (v: number) => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pctText = (v: number) => `${Math.abs(v).toFixed(2)}%`;
/** Open interest, which the server gives in lakhs. */
const oiText = (lakh: number) => (lakh >= 100 ? `${(lakh / 100).toFixed(1)}Cr` : lakh >= 1 ? `${lakh.toFixed(1)}L` : `${(lakh * 100).toFixed(1)}K`);
const expiryText = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
  return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]}` : '—';
};

function cellOf(col: Col, leg: Leg | undefined, ltp: number, g: Greeks | null): Cell {
  if (!leg) return { main: '—' };
  if (col === 'ltp') {
    if (!(ltp > 0)) return { main: '—' };
    const prev = Number(leg.ltp) - (Number(leg.chgLtp) || 0);            // yesterday's close: from the quote as it was read, whatever has ticked since
    const chg = prev > 0 ? ((ltp - prev) / prev) * 100 : NaN;
    return { main: inr(ltp), sub: Number.isFinite(chg) ? pctText(chg) : undefined, tone: chg < 0 ? 'down' : 'up' };
  }
  if (col === 'oi') {
    const oi = Number(leg.oi);
    if (!(oi > 0)) return { main: '—' };
    const prev = oi - (Number(leg.chgOi) || 0);
    const chg = leg.chgOi !== null && leg.chgOi !== undefined && prev > 0 ? (Number(leg.chgOi) / prev) * 100 : NaN;
    return { main: oiText(oi), sub: Number.isFinite(chg) ? pctText(chg) : undefined, tone: chg < 0 ? 'down' : 'up' };
  }
  if (!g) return { main: '—' };
  return { main: col === 'iv' ? g.iv.toFixed(2) : g[col].toFixed(4) };
}

/**
 * WHAT THE SHEET OPENS ON (17 Nov 2026): an index and an expiry (YYYY-MM-DD),
 * either left out. ScalpPro's names open it: the index's name on that index,
 * the option's name on the option's own index and expiry, so the strikes he
 * sees beside it are the ones he can swap it for. Left out, the index is the
 * chart's and the expiry the nearest, as before.
 */
export interface ChainStart { underlying?: string; expiry?: string;
  /** Opened to pick a Jodi's two options (Strategy > Jodi): the basket starts on. See lib/jodiBasket. */
  basket?: boolean }

// `token` is the index's own, for its daily candles when the chain does not say which it is.
const underlyingOf = (asked?: string): { symbol: string | null; ta: string; name: string; token: number } => {
  let u = String(asked || '').toUpperCase();
  if (u !== 'NIFTY' && u !== 'BANKNIFTY' && u !== 'NIFTY BANK' && u !== 'SENSEX') u = '';
  if (!u) try { u = String(localStorage.getItem('chartUnderlying') || '').toUpperCase(); } catch (e) {}
  if (u === 'SENSEX') return { symbol: 'SENSEX', ta: 'BSE:SENSEX', name: 'SENSEX', token: 265 };
  if (u === 'BANKNIFTY' || u === 'NIFTY BANK') return { symbol: 'NIFTY BANK', ta: 'NSE:NIFTY BANK', name: 'BANKNIFTY', token: 260105 };
  return { symbol: null, ta: 'NSE:NIFTY 50', name: 'NIFTY', token: 256265 };
};

/** THE BASKET'S OPTIONS GO ONTO THE CHART LIST (27 Nov 2026; lib/jodiBasket has
 *  what he asked for). All of them, at once: written to the session's list (for
 *  a chart page that mounts later) and announced to the one that is up, as a
 *  single option picked on the phone is. The chart on screen is not changed and
 *  no order is placed. The list holds ten: over that the oldest give way. */
export function addOptionsToChartList(legs: BasketLeg[]) {
  const entries = legs.filter((l) => l?.tradingsymbol && l?.instrument_token)
    .map((l) => ({ tradingsymbol: l.tradingsymbol, instrument_token: String(l.instrument_token), exchange: l.exchange, ...(l.lot_size ? { lot_size: l.lot_size } : {}) }));
  if (!entries.length) return 0;
  try {
    const raw = JSON.parse(sessionStorage.getItem('openOptionCharts') || '[]');
    const kept = (Array.isArray(raw) ? raw : []).filter((c: any) => !entries.some((e) => e.tradingsymbol === c?.tradingsymbol));
    sessionStorage.setItem('openOptionCharts', JSON.stringify([...kept, ...entries].slice(-LIST_MAX)));
  } catch (e) {}
  for (const entry of entries) { try { window.dispatchEvent(new CustomEvent('terminal:add-option', { detail: entry })); } catch (e) {} }
  try { toast(`${entries.length} option${entries.length === 1 ? '' : 's'} added to the chart's options`, { duration: 2500 }); } catch (e) {}
  if (window.location.pathname !== '/advanced-chart') navigate('/advanced-chart');
  return entries.length;
}

/** Hands an option to ScalpPro: written to the session first (a chart mounting later starts from it), then announced. */
export function openInScalpPro(leg: Leg, type: 'CE' | 'PE', name: string) {
  if (!leg?.tradingsymbol || !leg?.instrument_token) return false;
  const instr = {
    tradingsymbol: leg.tradingsymbol, instrument_token: String(leg.instrument_token), exchange: leg.exchange || 'NFO',
    lot_size: leg.lot_size, instrument_type: type, strike: leg.strikePrice, expiry: leg.expiry, name,
  };
  // On a desktop there is no ScalperX (ChartWorkspace shows the two halves at
  // 768px and wider): the option opens in the split view's option half, and
  // ScalperX's flag is not left set behind it.
  let desk = false;
  try { desk = window.matchMedia('(min-width: 768px)').matches; } catch (e) {}
  // ON THE PHONE, OUTSIDE SCALPERX, IT IS ADDED TO THE CHART PAGE'S LIST ONLY
  // (22 Nov 2026). Martin: "I want the options to be just added to list in the
  // chart screen instead of opening in Split View. In the scalperX let it open
  // in Split View as well as add to list." So ScalperX is not opened and the
  // chart on screen is not changed: the contract goes on the session's list
  // (read by a chart page that mounts later) and is announced to the one that
  // is up (see AN OPTION PICKED IN THE CHAIN JOINS THIS LIST in AdvancedChart).
  // With ScalperX already open it opens there, as before. The desktop is as it was.
  let inScalp = false;
  try { inScalp = sessionStorage.getItem('scalpPro') === '1'; } catch (e) {}
  if (!desk && !inScalp) {
    const entry = { tradingsymbol: instr.tradingsymbol, instrument_token: instr.instrument_token, exchange: instr.exchange, ...(instr.lot_size ? { lot_size: instr.lot_size } : {}) };
    try {
      const raw = JSON.parse(sessionStorage.getItem('openOptionCharts') || '[]');
      const list = Array.isArray(raw) ? raw : [];
      if (!list.some((c: any) => c?.tradingsymbol === entry.tradingsymbol)) sessionStorage.setItem('openOptionCharts', JSON.stringify([...list, entry]));
    } catch (e) {}
    // AND ITS CHART OPENS AT ONCE (2 Dec 2026). Martin: "When I select a strike
    // price from the option chart, not basket. It doesn't open the chart
    // immediately but just adds it to the list of charts. I want it to open
    // the particular option chart immediately after I select a Put/Call." So a
    // plain tap still puts it on the list, and now the chart page also turns
    // to it (open: true below; the session's selectedInstrument is for a chart
    // page that is not mounted yet and starts from it). Still the chart page,
    // not ScalperX — that part of 22 Nov stands. The basket is untouched: its
    // options are only added, as he said.
    try { sessionStorage.setItem('selectedInstrument', JSON.stringify(entry)); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('terminal:add-option', { detail: { ...entry, open: true } })); } catch (e) {}
    if (window.location.pathname !== '/advanced-chart') navigate('/advanced-chart');
    return true;
  }
  try { sessionStorage.setItem('selectedInstrument', JSON.stringify(instr)); if (!desk) sessionStorage.setItem('scalpPro', '1'); } catch (e) {}
  try { window.dispatchEvent(new CustomEvent('terminal:open-option', { detail: instr })); } catch (e) {}
  if (!desk) try { window.dispatchEvent(new CustomEvent('terminal:scalp', { detail: true })); } catch (e) {}
  if (window.location.pathname !== '/advanced-chart') navigate('/advanced-chart');
  return true;
}

export function OptionChainView({ onPicked, start, wide = false, onClose, onIndex }: { onPicked?: () => void; start?: ChainStart; wide?: boolean; onClose?: () => void;
  /** Given where the screen behind offers no way to change the index (ScalperX, other pages): the chain shows its own index list. */
  onIndex?: (underlying: 'NIFTY' | 'SENSEX' | 'BANKNIFTY') => void }) {
  const under = useMemo(() => underlyingOf(start?.underlying), []);
  const strikeW = wide ? WIDE.strikeW : STRIKE_W, rowH = wide ? WIDE.rowH : ROW_H, spotH = wide ? WIDE.spotH : SPOT_H;
  // An expiry the server no longer lists (an option kept past its day) is not
  // an error: the server answers with the nearest, and the menu shows that.
  const [expiry, setExpiry] = useState<string>(() => (/^\d{4}-\d{2}-\d{2}/.test(String(start?.expiry || '')) ? String(start?.expiry).slice(0, 10) : ''));
  // OFF EACH TIME THE CHAIN OPENS (12 Dec 2026). Martin: "keep the Greeks
  // button off by default". It remembered the last setting (localStorage
  // 'chainGreeks'), so once he had turned it on, every chain opened on the
  // Greeks. It now opens on the prices every time; the switch still shows the
  // Greeks for as long as that chain is open.
  const [greeks, setGreeks] = useState<boolean>(false);
  const [menu, setMenu] = useState<null | 'expiry' | 'all' | 'index'>(null);

  const { data: chain } = useQuery<Chain>({
    queryKey: ['option-chain-sheet', under.symbol, expiry],
    queryFn: async () => {
      const p = new URLSearchParams({ withAnalytics: '1' });
      if (under.symbol) p.set('symbol', under.symbol);
      if (expiry) p.set('expiry', expiry);
      const r = await fetch(`/api/option-chain?${p.toString()}`);
      if (!r.ok) throw new Error('chain unavailable');
      return r.json();
    },
    refetchInterval: 5000,
  });
  // The index's close of the day before, for the change in the pill: the daily candles the chart itself uses.
  const { data: prevClose } = useQuery<number | null>({
    queryKey: ['option-chain-prev-close', under.ta],
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const r = await fetch(`/api/ta?timeframe=1440&token=${under.token}&symbol=${encodeURIComponent(under.ta)}`);
      if (!r.ok) return null;
      const cs: any[] = (await r.json())?.candles || [];
      if (cs.length < 2) return null;
      // The newest daily candle is today's once today has traded, and the one
      // before it is then the close the change is measured from. Only in the
      // first minutes of a session, with today's candle not yet in the daily
      // series, is the newest one itself that close.
      const secs = (t: any) => (typeof t === 'number' ? (t > 1e12 ? t / 1000 : t) : Date.parse(String(t)) / 1000);
      const istDay = (s: number) => Math.floor((s + 19800) / 86400);
      const now = Date.now() / 1000, mins = Math.floor(((now + 19800) % 86400) / 60);
      const last = cs[cs.length - 1];
      const inSession = mins >= 9 * 60 && mins <= 15 * 60 + 30;
      const prev = istDay(secs(last.time)) < istDay(now) && inSession ? last : cs[cs.length - 2];
      return Number(prev?.close) || null;
    },
  });

  // Prices that tick between two reads of the chain.
  const ticks = useRef(new Map<string, number>());
  const [, setTickN] = useState(0);
  useEffect(() => {
    let due = false;
    const unsub = addWsMessageListener((msg: any) => {
      if (!msg || msg.type !== 'optionTick' || msg.token == null || !(Number(msg.ltp) > 0)) return;
      ticks.current.set(String(msg.token), Number(msg.ltp));
      if (!due) { due = true; setTimeout(() => { due = false; setTickN((n) => n + 1); }, 400); }
    });
    return () => { unsub(); };
  }, []);

  // THE INDEX, LIVE (4 Dec 2026). Martin: "In the option chain the spot price does
  // not update live." The pill took the index from the chain's own answer, read
  // every five seconds, so it sat still between reads and lagged the header (his
  // screenshot: 25,596.40 in the pill, 25,588.95 at the top). The index's own
  // ticks — the same 'tick' messages the chart and the header run on — now move
  // it as they come. A tick from the last 15 seconds always wins: the chain's own
  // figure is the server's reading from a moment before it answered, and letting
  // it in whenever a read landed made the pill jump back for a beat. If the live
  // feed goes quiet for 15 seconds, the chain's reading takes over again.
  const [liveSpot, setLiveSpot] = useState<{ p: number; at: number } | null>(null);
  useEffect(() => {
    let last = 0, pending: { p: number; at: number } | null = null, timer: any = null;
    const unsub = addWsMessageListener((msg: any) => {
      if (!msg || msg.type !== 'tick' || msg.symbol !== under.ta || !(Number(msg.price) > 0)) return;
      pending = { p: Number(msg.price), at: Date.now() };
      // at most four repaints a second: the chain is a big table
      const wait = Math.max(0, 250 - (Date.now() - last));
      if (!timer) timer = setTimeout(() => { timer = null; last = Date.now(); if (pending) setLiveSpot(pending); }, wait);
    });
    return () => { unsub(); if (timer) clearTimeout(timer); };
  }, [under.ta]);

  const strikes = useMemo(() => [...(chain?.strikes || [])].sort((a, b) => a - b), [chain?.strikes]);
  const spot = liveSpot && Date.now() - liveSpot.at < 15000 ? liveSpot.p : (Number(chain?.spot) || 0);
  const below = strikes.filter((k) => k <= spot).length;           // rows above the pill
  const ltpOf = (leg?: Leg) => (leg ? (ticks.current.get(String(leg.instrument_token)) ?? Number(leg.ltp)) || 0 : 0);
  const years = chain?.expiryDate ? yearsToExpiry(chain.expiryDate, Date.now()) : NaN;
  const greeksOf = (leg: Leg | undefined, k: number, isCall: boolean) => (leg && spot > 0 && years > 0 ? optionGreeks(spot, k, years, ltpOf(leg), isCall) : null);

  const maxOi = useMemo(() => {
    let ce = 0, pe = 0;
    for (const k of strikes) { ce = Math.max(ce, Number(chain?.ceData?.[k]?.oi) || 0); pe = Math.max(pe, Number(chain?.peData?.[k]?.oi) || 0); }
    return { ce, pe };
  }, [chain, strikes]);
  const a = chain?.analytics || {};
  // BESIDE THE STRIKE, NOT UNDER IT (15 Dec 2026). Martin, with a row carrying
  // both labels: "that particular option strike price is pushed a little
  // upward. I don't want that to happen. Show the max pain and OI
  // resistance/support at the right or left of the price. Let max pain be MP
  // and OI resistance or support be OI RES and OI SUP respectively." The labels
  // sat under the strike in its own column, so a labelled strike stood higher
  // than its neighbours (and a row with two shrank its pill to fit). They now
  // hang off the column's edges at the row's middle, over the empty inner edge
  // of each side: MP to the left, the OI wall to the right, so the two never
  // meet and every strike stands at the same height. They take no taps.
  // With the Greeks on (and on the desktop) the cell beside the strike is half
  // as wide and its price would be under the label, so there the label is a
  // size smaller and sits in the row's top corner, above the price.
  const tags = (k: number): [string, string, 'l' | 'r', string][] => {
    const out: [string, string, 'l' | 'r', string][] = [];
    if (Number(a.maxPain) === k) out.push(['MP', BLUE, 'l', 'Max Pain']);
    if (Number(a.supportZone?.strikePrice) === k) out.push(['OI SUP', GREEN, 'r', 'OI Support']);
    if (Number(a.resistanceZone?.strikePrice) === k) out.push(['OI RES', RED, 'r', 'OI Resistance']);
    // Support and resistance on one strike: one each side, MP (if there too) gives way.
    if (out.filter((t) => t[2] === 'r').length === 2) { out.find((t) => t[0] === 'OI SUP')![2] = 'l'; return out.filter((t) => t[0] !== 'MP'); }
    return out;
  };
  const atmIv = (() => {
    if (!strikes.length || !(spot > 0)) return null;
    const atm = strikes.reduce((x, y) => (Math.abs(y - spot) < Math.abs(x - spot) ? y : x), strikes[0]);
    const c = greeksOf(chain?.ceData?.[atm], atm, true), p = greeksOf(chain?.peData?.[atm], atm, false);
    const vs = [c?.iv, p?.iv].filter((v): v is number => typeof v === 'number');
    return vs.length ? vs.reduce((x, y) => x + y, 0) / vs.length : null;
  })();
  const bias = String(a.marketBias || '');
  const trend = /bull/i.test(bias) ? { text: bias, color: GREEN } : /bear/i.test(bias) ? { text: bias, color: RED } : { text: bias || 'Sideways', color: TREND_BLUE };
  const dayChg = prevClose && spot > 0 ? ((spot - prevClose) / prevClose) * 100 : null;

  // ── the width, and the slide ──
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => setW(el.clientWidth);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sideW = Math.max(0, (w - strikeW) / 2);
  // Wide, every column is shown, whatever the phone's switch was last left at.
  const allCols = wide || greeks;
  const cols: Col[] = allCols ? [...SIDE_COLS] : ['ltp'];
  // Wide: an eighth of the side each, never narrower than a price needs — below
  // that the sides slide as the phone's do (a window only just 1,024 wide).
  const colW = wide ? Math.max(WIDE.minCol, sideW / SIDE_COLS.length) : greeks ? sideW / 2 : sideW;
  const maxSlide = Math.max(0, cols.length * colW - sideW);
  // How far the sides have slid inward, in px. Kept out of React while a finger
  // is on it: the four strips are moved directly, sixty times a second.
  const slide = useRef(0);
  const strips = useRef<{ callHead: HTMLDivElement | null; putHead: HTMLDivElement | null; callBody: HTMLDivElement | null; putBody: HTMLDivElement | null }>({ callHead: null, putHead: null, callBody: null, putBody: null });
  const place = (to: number, glide: boolean) => {
    const o = Math.min(maxSlide, Math.max(0, to));
    slide.current = o;
    const s = strips.current;
    for (const [el, x] of [[s.callHead, -(maxSlide - o)], [s.callBody, -(maxSlide - o)], [s.putHead, -o], [s.putBody, -o]] as [HTMLDivElement | null, number][]) {
      if (!el) continue;
      const at = x.toFixed(2);
      if (el.dataset.at === at) continue;                           // where it is, or on its way there: left alone
      el.dataset.at = at;
      el.style.transition = glide ? 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none';
      el.style.transform = `translate3d(${x}px, 0, 0)`;
    }
  };
  // Greeks switched, or the sheet a different width: back to the first two columns.
  useLayoutEffect(() => { place(0, false); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [allCols, w]);
  // A strip that has only just been put on the page (the rows arrive after the
  // heading does) starts where the others are.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { place(slide.current, false); });

  const drag = useRef<{ x: number; y: number; from: number; side: 1 | -1; on: boolean; t: number; lastX: number; v: number } | null>(null);
  const dragged = useRef(0);
  const onDown = (e: React.PointerEvent) => {
    if (!allCols || maxSlide <= 0 || !boxRef.current) return;
    const r = boxRef.current.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x > sideW && x < sideW + strikeW) return;                   // the Strike column does not slide
    drag.current = { x: e.clientX, y: e.clientY, from: slide.current, side: x <= sideW ? 1 : -1, on: false, t: e.timeStamp, lastX: e.clientX, v: 0 };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      d.on = true;
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch (err) {}
    }
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (e.clientX - d.lastX) / dt; d.t = e.timeStamp; d.lastX = e.clientX;
    place(d.from + d.side * dx, false);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.on) return;
    dragged.current = Date.now();
    // Comes to rest on a column; a flick carries it one further the way it was going.
    const flick = Math.abs(d.v) > 0.35 ? Math.sign(d.v) * d.side * 0.5 : 0;
    place(Math.round(slide.current / colW + flick) * colW, true);
  };

  // ── the rows, and where the list opens ──
  const listRef = useRef<HTMLDivElement | null>(null);
  const opened = useRef('');
  const introRan = useRef(false);
  const introTimers = useRef<any[]>([]);
  useEffect(() => () => { introTimers.current.forEach(clearTimeout); }, []);
  // The top of the chain (its buttons, the three facts, the column names and
  // the cross) is on the page from the first draw, so it comes in then; the
  // rows come in when there are rows, which is the same moment if the chain
  // was already loaded. See THE CHAIN COMES UP FROM BELOW, ALL AT ONCE.
  useLayoutEffect(() => { intro('head'); }, []);
  useLayoutEffect(() => {
    const el = listRef.current;
    const key = `${chain?.expiryDate || ''}`;
    if (!el || !strikes.length || opened.current === key) return;
    opened.current = key;
    // A WHOLE ROW AT THE TOP (Martin, 15 Dec 2026, a picture of the chain just
    // opened: "the top most strike price shown sits half behind its top card.
    // Fix it to show it fully"). The list opened with the index's pill exactly
    // in its middle, which leaves the top at any point of a row: the first
    // strike was cut by the column names above it, its prices half gone. The
    // top now comes to rest on the nearest row's edge, so the first row is
    // whole; the index stays within half a row of the middle.
    // The list must then keep still by itself: the browser's scroll anchoring
    // (overflow-anchor, on the list below) moved it by a part of a row each
    // time the index crossed a strike and its pill hopped a row, which cut
    // the top row again a second after opening.
    const centre = Math.max(0, below * rowH + spotH / 2 - el.clientHeight / 2);
    el.scrollTop = rowTop(Math.min(strikes.length - 1, Math.round(centre / rowH)));
    if (!introRan.current) { introRan.current = true; markRowsOnScreen(boxRef.current); intro('rows'); }
  }, [strikes.length, below, chain?.expiryDate]);
  // THE CHAIN COMES UP FROM BELOW, ALL AT ONCE (Martin, 15 Dec 2026, with a
  // slowed recording of the chain and one of the journal: "it arrives side
  // ways and closes with downwards movement. I don't want that. I want the
  // animation that was used in the journal screen ... The chain elements
  // appear from below [and] with the already existing pop in effect without
  // any delay like the journal screen"). Since 14 Dec the chain built itself
  // the way another app's does: each strike's pill stretched out sideways from
  // a dot, its number was written in from the left, the OI bars grew outward,
  // row after row 40ms apart, after a 360ms wait. All of that is gone. What is
  // on screen now does what a trade does in the journal as it comes up over
  // the bottom bar: it rises from below, fading in and growing from nine
  // tenths of its size with the journal's small overshoot; and what is a
  // button (the strikes' pills, the index's pill, the labels, the cross, the
  // buttons along the top) pops from six tenths, as the journal's buttons do.
  // Everything starts in the same frame. The CSS is "THE CHAIN COMES UP FROM
  // BELOW" in index.css.
  //
  // HELD, THEN STARTED AFTER THE FIRST PAINT. In his recording the sheet's
  // old slide up is not there at all: the chart stands still for a few frames
  // and the chain is then whole, in one frame. The phone was busy drawing the
  // chain for longer than the slide lasted, and an animation's clock runs
  // while nothing is being painted. So nothing here starts with the draw: the
  // parts are held unseen (data-chain-pre-*) from before the first paint, and
  // the animation is switched on (data-chain-go-*) two frames later, when the
  // phone has painted and is free; the marks come off when it has run, so
  // nothing that changes later (a price tick, a new label, another expiry)
  // replays it. The timer is for a page that is given no frames (a tab in the
  // background): the chain must never be left held. Not at all for a phone
  // asking for reduced motion (the CSS is in a no-preference query too).
  function intro(part: 'head' | 'rows') {
    const box = boxRef.current;
    if (!box) return;
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) {}
    const pre = part === 'head' ? 'chainPreHead' : 'chainPreRows';
    const go = part === 'head' ? 'chainGoHead' : 'chainGoRows';
    box.dataset[pre] = '';
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      box.dataset[go] = '';
      delete box.dataset[pre];
      // The rows' strikes, bars and figures come in one row after another (see
      // THE STRIKES, BARS AND FIGURES BUILD THEMSELVES in index.css): the last
      // of fifteen starts 840ms in and takes 700 more.
      introTimers.current.push(setTimeout(() => { delete box.dataset[go]; }, part === 'rows' ? 1700 : 900));
    };
    try { requestAnimationFrame(() => requestAnimationFrame(start)); } catch (e) {}
    introTimers.current.push(setTimeout(start, 500));
  }
  const rowTop = (i: number) => i * rowH + (i >= below ? spotH : 0);
  const total = strikes.length * rowH + (strikes.length ? spotH : 0);

  // THE BASKET (27 Nov 2026; lib/jodiBasket has what he asked for). With it on,
  // a tap on a price puts that option on the Jodi list instead of opening its
  // chart — the chain stays open, and the foot of the sheet shows the list.
  const basket = useJodiBasket();
  const listMode = basket.mode === 'list';
  const pick = (k: number, type: 'CE' | 'PE') => {
    if (Date.now() - dragged.current < 350) return;                 // the end of a slide is not a tap
    if (menu) return;                                               // a tap with a menu open only puts the menu away
    const leg = (type === 'CE' ? chain?.ceData : chain?.peData)?.[k];
    if (basket.on) {
      if (!leg?.tradingsymbol || !leg?.instrument_token) return;
      if (listMode && (basket.items || []).length >= LIST_MAX && !(basket.items || []).some((x) => x.tradingsymbol === leg.tradingsymbol)) {
        try { toast(`The list is full (${LIST_MAX}). Take one off to add another.`, { duration: 2500 }); } catch (e) {}
        return;
      }
      jodiBasket.tap({ type, tradingsymbol: leg.tradingsymbol, instrument_token: String(leg.instrument_token), exchange: leg.exchange || (under.name === 'SENSEX' ? 'BFO' : 'NFO'),
        lot_size: leg.lot_size, strike: k, expiry: leg.expiry || chain?.expiryDate, underlying: under.name, ltp: ltpOf(leg) });
      return;
    }
    if (leg && openInScalpPro(leg, type, under.name)) onPicked?.();
  };
  const inBasket = (k: number, put: boolean) => {
    if (listMode) { const sym = (put ? chain?.peData : chain?.ceData)?.[k]?.tradingsymbol; return basket.on && !!sym && (basket.items || []).some((x) => x.tradingsymbol === sym); }
    const b = put ? basket.PE : basket.CE; return !!b && basket.on && b.strike === k && b.underlying === under.name && String(b.expiry || '').slice(0, 10) === String(chain?.expiryDate || '').slice(0, 10); };
  const basketLtp = (b: { instrument_token: string; ltp: number } | null) => (b ? (ticks.current.get(String(b.instrument_token)) ?? b.ltp) || 0 : 0);

  const headCell = (c: Col, put: boolean) => (
    <div key={c} className="shrink-0 flex items-center justify-center text-[12px] leading-none text-foreground/60 whitespace-nowrap" style={{ width: colW }}>{HEAD[c][put ? 1 : 0]}</div>
  );
  const bodyCell = (c: Col, cell: Cell) => (
    <div key={c} className={`shrink-0 flex flex-col items-center justify-center ${wide ? 'gap-[5px]' : 'gap-[6px]'} whitespace-nowrap`} style={{ width: colW, height: rowH }}>
      <span data-chain-main="" className={`${colW < 64 ? 'text-[11px]' : 'text-[12px]'} leading-none text-foreground/85 tabular-nums`}>{cell.main}</span>
      {cell.sub && <span data-chain-sub="" className="text-[10px] leading-none tabular-nums" style={{ color: cell.tone === 'down' ? RED : GREEN }}>{cell.sub}</span>}
    </div>
  );
  const side = (put: boolean) => (
    <div className="relative overflow-hidden" style={{ width: sideW, height: total }}>
      {strikes.map((k, i) => {
        const leg = (put ? chain?.peData : chain?.ceData)?.[k];
        const itm = put ? k > spot : k < spot;
        const max = put ? maxOi.pe : maxOi.ce;
        const len = max > 0 ? Math.min(1, (Number(leg?.oi) || 0) / max) * sideW : 0;
        return (
          <div key={k} data-chain-cell={put ? 'pe' : 'ce'} data-in-basket={inBasket(k, put) ? '' : undefined} onClick={() => pick(k, put ? 'PE' : 'CE')}
            className={`absolute inset-x-0 border-b border-foreground/[0.07] ${inBasket(k, put) ? 'bg-primary/25 shadow-[inset_0_0_0_1.5px_var(--primary)]' : itm ? 'bg-primary/[0.08]' : ''} ${wide ? 'cursor-pointer hover:bg-foreground/[0.05]' : ''}`} style={{ top: rowTop(i), height: rowH }}>
            {len > 1 && <div data-chain-oi="" className="absolute bottom-[-1px] h-[2px] rounded-full z-[1]" style={{ width: len, transformOrigin: put ? 'left' : 'right', ...(put ? { left: 0, background: `linear-gradient(to right, color-mix(in srgb, ${GREEN} 33%, transparent), ${GREEN})` } : { right: 0, background: `linear-gradient(to left, color-mix(in srgb, ${RED} 33%, transparent), ${RED})` }) }} />}
          </div>
        );
      })}
      <div ref={(el) => { strips.current[put ? 'putBody' : 'callBody'] = el; }} className="absolute left-0 top-0 pointer-events-none will-change-transform" style={{ width: cols.length * colW }}>
        {strikes.map((k, i) => {
          const leg = (put ? chain?.peData : chain?.ceData)?.[k];
          const g = allCols ? greeksOf(leg, k, !put) : null;
          const ltp = ltpOf(leg);
          return (
            <div key={k} data-chain-row="" className="absolute left-0 flex" style={{ top: rowTop(i), height: rowH }}>
              {(put ? cols : [...cols].reverse()).map((c) => bodyCell(c, cellOf(c, leg, ltp, g)))}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div ref={boxRef} data-chain="" className="relative flex flex-col h-full min-h-0 bg-background text-foreground select-none" onClick={() => menu && setMenu(null)}>
      {/* controls */}
      <div className="shrink-0 h-[54px] flex items-center pl-4 pr-[17px] bg-card">
        {wide ? (
          <span data-chain="index" className="text-[14px] leading-none font-semibold">{under.name === 'BANKNIFTY' ? 'BANK NIFTY' : under.name === 'NIFTY' ? 'NIFTY 50' : under.name}<span className="ml-2 font-normal text-foreground/60">Option Chain</span></span>
        ) : (
          <button type="button" data-chain="all" disabled={!greeks} onClick={(e) => { e.stopPropagation(); setMenu(menu === 'all' ? null : 'all'); }}
            className={`flex items-center gap-1 text-[12px] leading-none ${greeks ? 'text-foreground/85' : 'text-foreground/45'}`}>
            All{greeks && <ChevronsUpDown size={11} strokeWidth={2.4} />}
          </button>
        )}
        <span data-chain-divider="" className="mx-[10px] h-[18px] w-px bg-foreground/20" aria-hidden="true" />
        {/* THE CHAIN'S OWN INDEX LIST (27 Nov 2026). Martin, with ScalperX's chain
            on screen: "Also in the scalper X screen option chain there is no index
            selector. Add that to the screen as well". On the phone's chart page
            the chain leaves the header's index tab in use (THE TOP STAYS IN USE);
            ScalperX and the other pages have no such tab, so there the index is
            chosen here. It changes the chain only: the charts behind stay. The
            word "Expiry:" gives its room to it — the date beside says what it is. */}
        {!wide && onIndex && (
          <>
            {/* A PILL, IN THE ACCENT (27 Nov 2026, the same evening). Martin, of the
                plain "NIFTY" with its arrow: "Also show the Index drop down list
                in a pill shaped button like the Greeks button. Make it little
                wider and highlight it in accent color". The Greeks button's own
                height and round ends, with the accent for its outline, tint and
                words, and more room each side of the name. */}
            <button type="button" data-chain="index-pick" aria-haspopup="listbox" aria-expanded={menu === 'index'} onClick={(e) => { e.stopPropagation(); setMenu(menu === 'index' ? null : 'index'); }}
              className="shrink-0 h-[29px] pl-[13px] pr-[11px] flex items-center gap-[7px] rounded-full border border-primary bg-primary/10 text-primary text-[12px] leading-none whitespace-nowrap active:opacity-70">
              <span className="font-semibold">{under.name === 'BANKNIFTY' ? 'BANK NIFTY' : under.name}</span>
              <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true"><path d="M0 0h8L4 5z" fill="currentColor" /></svg>
            </button>
            <span className="w-[10px] shrink-0" aria-hidden="true" />
          </>
        )}
        <button type="button" data-chain="expiry" onClick={(e) => { e.stopPropagation(); setMenu(menu === 'expiry' ? null : 'expiry'); }} className="flex items-center gap-1 text-[12px] leading-none">
          {!(onIndex && !wide) && <span className="text-foreground/60">Expiry:</span>}<span className="font-semibold">{expiryText(chain?.expiryDate || '')}</span>
          <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true"><path d="M0 0h8L4 5z" fill="currentColor" /></svg>
        </button>
        {/* The basket button (27 Nov 2026): on, a tap on a price adds that option to
            the list — the Jodi's two when the chain was opened for a Jodi, otherwise
            up to ten for the chart's list of options (data-basket-mode says which). */}
        <button type="button" data-chain="basket" data-basket-mode={listMode ? 'list' : 'jodi'} role="switch" aria-checked={basket.on} aria-label={listMode ? "Basket: add options to the chart's list" : 'Basket: add options to the Jodi list'} title={listMode ? "Basket: add options to the chart's list" : 'Basket: add options to the Jodi list'}
          onClick={(e) => { e.stopPropagation(); jodiBasket.toggle(); }}
          className={`ml-auto h-[29px] px-[9px] flex items-center gap-[5px] rounded-full border text-[12px] leading-none ${basket.on ? 'border-primary text-primary bg-primary/10' : 'border-foreground/20 text-foreground/70'}`}>
          <ShoppingBasket size={15} strokeWidth={2} />{basket.on && <span className="font-semibold tabular-nums">{basketCount(basket)}/{listMode ? LIST_MAX : 2}</span>}
        </button>
        {wide ? (
          onClose && (
            <button type="button" data-chain="close" aria-label="Close the option chain" title="Close (Esc)" onClick={onClose}
              className="ml-3 h-8 w-8 flex items-center justify-center rounded-full text-foreground/70 hover:bg-foreground/10 hover:text-foreground">
              <X size={18} />
            </button>
          )
        ) : (
          <>
          <button type="button" data-chain="greeks" role="switch" aria-checked={greeks} onClick={() => setGreeks((v) => !v)}
            className="ml-[8px] h-[29px] pl-[9px] pr-[8px] flex items-center gap-[7px] rounded-full border border-foreground/20 text-[12px] leading-none text-foreground/70">
            Greeks
            <span className="relative h-3 w-[22px] rounded-full transition-colors" style={{ background: greeks ? BLUE : 'rgba(128,128,128,0.35)' }}>
              <span className="absolute top-[2px] h-2 w-2 rounded-full bg-white transition-[left]" style={{ left: greeks ? 12 : 2 }} />
            </span>
          </button>
          {/* The cross that stood here, beside Greeks (18 Nov), is at the foot of
              the screen now: see THE CROSS AT THE FOOT OF THE SCREEN. */}
          </>
        )}
      </div>
      {menu && (
        <div data-chain-menu={menu} className="absolute z-20 top-[46px] max-h-[60%] overflow-y-auto rounded-xl border border-foreground/15 bg-card py-1 shadow-2xl" style={{ left: menu === 'all' ? 10 : wide ? 190 : menu === 'expiry' && onIndex ? 120 : 44 }} onClick={(e) => e.stopPropagation()}>
          {menu === 'index'
            ? ([['NIFTY', 'NIFTY 50'], ['SENSEX', 'SENSEX'], ['BANKNIFTY', 'BANK NIFTY']] as const).map(([k, label]) => (
              <button key={k} type="button" data-chain-index={k} onClick={() => { setMenu(null); if (k !== under.name) onIndex?.(k); }} className={`block w-full px-4 h-9 text-left text-[13px] whitespace-nowrap ${k === under.name ? 'font-semibold text-foreground' : 'text-foreground/70'}`}>{label}</button>
            ))
            : menu === 'expiry'
            ? (chain?.expiries || []).map((d) => (
              <button key={d} type="button" onClick={() => { setExpiry(d); setMenu(null); }} className={`block w-full px-4 h-9 text-left text-[13px] ${d.slice(0, 10) === (chain?.expiryDate || '').slice(0, 10) ? 'font-semibold text-foreground' : 'text-foreground/70'}`}>{expiryText(d)}</button>
            ))
            : JUMPS.map(([name, col]) => (
              <button key={name} type="button" onClick={() => { place(col * colW, true); setMenu(null); }} className="block w-full px-4 h-9 text-left text-[13px] text-foreground/80">{name}</button>
            ))}
        </div>
      )}
      {/* the three facts. Max Pain was a fourth until Martin (14 Dec 2026):
          "Pls remove the max pain text and its value from here. Since it's
          already shown in the option chain" (its strike carries the label). */}
      <div data-chain-rise="head" className="shrink-0 h-9 flex items-center gap-[9px] px-[14px] border-b border-foreground/15 text-[11px] leading-none whitespace-nowrap overflow-hidden">
        <span className="flex items-center gap-[6px] font-semibold" style={{ color: trend.color }}><LineChart size={15} strokeWidth={2.2} />{trend.text}</span>
        <span className="text-foreground/50">•</span>
        <span><span className="text-foreground/60">PCR: </span>{Number.isFinite(Number(a.pcr)) ? Number(a.pcr).toFixed(2) : '—'}</span>
        <span className="text-foreground/50">•</span>
        <span><span className="text-foreground/60">ATM IV: </span>{atmIv !== null ? atmIv.toFixed(2) : '—'}</span>
      </div>
      {/* the table: only up and down is the browser's to scroll; sideways is the slide */}
      <div className="flex-1 min-h-0 flex flex-col" style={{ touchAction: 'pan-y' }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div data-chain-rise="head" className="shrink-0 h-10 flex border-b border-foreground/[0.07]">
          <div className="overflow-hidden" style={{ width: sideW }}><div ref={(el) => { strips.current.callHead = el; }} className="flex h-full will-change-transform" style={{ width: cols.length * colW }}>{[...cols].reverse().map((c) => headCell(c, false))}</div></div>
          <div data-chain-strikecol="" className="shrink-0 flex items-center justify-center bg-card text-[12px] leading-none font-semibold" style={{ width: strikeW }}>Strike</div>
          <div className="overflow-hidden" style={{ width: sideW }}><div ref={(el) => { strips.current.putHead = el; }} className="flex h-full will-change-transform" style={{ width: cols.length * colW }}>{cols.map((c) => headCell(c, true))}</div></div>
        </div>
        {/* The list is a scroller of its own, so it must say for itself that only
            up and down is the browser's: what its parent says stops at it. */}
        <div ref={listRef} data-chain="list" className="flex-1 min-h-0 overflow-y-auto overscroll-contain" style={{ touchAction: 'pan-y', overflowAnchor: 'none', paddingBottom: !wide && onClose ? (basket.on ? 62 : 'calc(64px + env(safe-area-inset-bottom))') : undefined }}>
          {!strikes.length
            ? <LoadingBars variant="list" rows={8} className="px-4 py-4" label="Loading the option chain" />
            : (
              <div className="relative flex" style={{ height: total }}>
                {side(false)}
                <div data-chain-strikecol="" className="relative z-[1] shrink-0 bg-card" style={{ width: strikeW, height: total }}>
                  {strikes.map((k, i) => {
                    const t = tags(k);
                    return (
                      <div key={k} data-chain-strike={k} onClick={() => pick(k, k >= spot ? 'CE' : 'PE')}
                        className={`absolute inset-x-0 flex items-center justify-center border-b border-foreground/[0.07] ${wide ? 'cursor-pointer hover:bg-foreground/[0.05]' : ''}`} style={{ top: rowTop(i), height: rowH }}>
                        <span data-chain-strike-num="" className="text-[12px] leading-none font-semibold text-foreground/95 tabular-nums"><span data-chain-strike-txt="">{k.toLocaleString('en-IN')}</span></span>
                        {t.map(([name, color, at, full]) => <span key={name} data-chain-tag={at} title={full} aria-label={full} className={`absolute ${wide || greeks ? 'top-[1px] h-[10px] text-[8px]' : 'top-1/2 -mt-[7px] h-[14px] text-[9px]'} ${at === 'l' ? 'right-full mr-[3px]' : 'left-full ml-[3px]'} z-[2] pointer-events-none px-[4px] flex items-center rounded-[4px] leading-none font-semibold tracking-[0.02em] text-white whitespace-nowrap`} style={{ background: color }}>{name}</span>)}
                      </div>
                    );
                  })}
                </div>
                {side(true)}
                {/* the index, between the strikes on either side of it */}
                <div data-chain-rise="rows" className="absolute inset-x-0 z-[3] pointer-events-none" style={{ top: below * rowH, height: spotH }}>
                  <div className="absolute inset-x-0 top-1/2 h-px bg-foreground/20" />
                  <div data-chain="spot" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-7 px-[9px] flex items-center gap-[6px] rounded-lg bg-foreground text-background text-[12px] leading-none font-semibold tabular-nums whitespace-nowrap">
                    {spot.toFixed(2)}
                    {/* READABLE ON THE PILL IN EVERY THEME (12 Dec 2026). Martin: "the
                      current price texts at the center of the option chain is not
                      visible as the color is same as its background when accent
                      mode is on". Accent mode paints --am-green in the accent, a
                      pale lime on a dark theme, and the pill is the text colour
                      (near white there), so "0.79%" vanished. The green or red is
                      now mixed half-way to the page's background, which is the
                      pill's opposite in every theme: darker on a light pill,
                      lighter on a dark one, and still green or red. */}
                    {dayChg !== null && (
                      <span className="flex items-center gap-[3px]" style={{ color: `color-mix(in oklab, ${dayChg < 0 ? RED : GREEN} 55%, var(--background))` }}>
                        <svg width="8" height="7" viewBox="0 0 8 7" aria-hidden="true" style={{ transform: dayChg < 0 ? 'rotate(180deg)' : undefined }}><path d="M4 0l4 7H0z" fill="currentColor" /></svg>
                        {pctText(dayChg)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
        </div>
      </div>
      {/* THE CROSS AT THE FOOT OF THE SCREEN (27 Nov 2026). Martin: "Move the close
          button in option chain screen all the way to the bottom of the screen
          for better reachability" — and, a minute before, "as a floating icon".
          On the phone the cross beside Greeks, at the very top of the sheet,
          was the far end of the screen from his thumb. It floats now over the
          foot of the table, in the middle (over the strike column, which takes
          no taps, so no price is covered), above the basket's bar when that is
          up; the table's last rows scroll clear of it. A tap above the sheet,
          where there is anything above it, still closes it too. The desktop's
          wide chain keeps its cross at the top right. */}
      {!wide && onClose && (
        <div className="relative h-0 shrink-0 z-10">
          <button type="button" data-chain="close" data-chain-close="foot" aria-label="Close the option chain" onClick={(e) => { e.stopPropagation(); onClose(); }}
            className={`absolute left-1/2 -translate-x-1/2 h-11 w-11 flex items-center justify-center rounded-full border border-foreground/25 bg-card text-foreground shadow-[0_4px_14px_rgba(0,0,0,0.35)] active:bg-foreground/10 ${basket.on ? 'bottom-[10px]' : 'bottom-[calc(12px+env(safe-area-inset-bottom))]'}`}>
            <X size={20} />
          </button>
        </div>
      )}
      {/* THE JODI LIST, while the basket is on: the two options picked, what they
          cost together now, and Done — which closes the chain, as its own cross
          does, and with a Call and a Put on the list that opens the Jodi card. */}
      {/* THE CHART LIST'S BASKET (the chain opened any other way): up to ten
          options in a row that slides sideways, and "Add" — which closes the
          chain and puts them all on the chart's list of options. */}
      {basket.on && listMode && (
        <div data-chain="basket-list" data-basket-mode="list" className="shrink-0 flex items-center gap-2 px-3 py-2 border-t border-foreground/15 bg-card pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <div className="flex-1 min-w-0">
            {!(basket.items || []).length
              ? <div className="text-[12px] leading-snug text-foreground/60">Tap prices to add options to the chart's list (up to {LIST_MAX}).</div>
              : (
                <div className="flex items-center gap-[6px] overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ touchAction: 'pan-x' }}>
                  {(basket.items || []).map((b) => (
                    <span key={b.tradingsymbol} data-basket-item={b.tradingsymbol} className="shrink-0 h-[26px] pl-[9px] pr-[3px] flex items-center gap-[5px] rounded-full border border-primary/50 text-[12px] leading-none whitespace-nowrap">
                      <span className="font-semibold tabular-nums">{b.underlying !== under.name ? `${b.underlying} ` : ''}{b.strike} {b.type}</span>
                      <button type="button" aria-label={`Remove ${b.strike} ${b.type} from the list`} onClick={(e) => { e.stopPropagation(); jodiBasket.removeItem(b.tradingsymbol); }} className="h-[22px] w-[22px] flex items-center justify-center rounded-full text-foreground/55 active:bg-foreground/10"><X size={13} /></button>
                    </span>
                  ))}
                </div>
              )}
          </div>
          <button type="button" data-basket="done" disabled={!(basket.items || []).length} onClick={(e) => { e.stopPropagation(); onClose?.(); }}
            className={`shrink-0 h-9 px-4 rounded-full text-[13px] font-semibold whitespace-nowrap ${(basket.items || []).length ? 'bg-primary text-primary-foreground active:opacity-80' : 'bg-foreground/10 text-foreground/40'}`}>{(basket.items || []).length ? `Add ${(basket.items || []).length}` : 'Add'}</button>
        </div>
      )}
      {basket.on && !listMode && (
        <div data-chain="basket-list" className="shrink-0 flex items-center gap-2 px-3 py-2 border-t border-foreground/15 bg-card pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <div className="flex-1 min-w-0">
            {!basket.CE && !basket.PE
              ? <div className="text-[12px] leading-snug text-foreground/60">Jodi list: tap one Call and one Put.</div>
              : (
                <>
                  <div className="flex flex-wrap items-center gap-[6px]">
                    {([basket.CE, basket.PE] as const).map((b) => b && (
                      <span key={b.type} data-basket-leg={b.type} className="h-[26px] pl-[9px] pr-[3px] flex items-center gap-[5px] rounded-full border border-primary/50 text-[12px] leading-none whitespace-nowrap">
                        <span className="font-semibold tabular-nums">{b.strike} {b.type}</span><span className="text-foreground/60 tabular-nums">{basketLtp(b) > 0 ? basketLtp(b).toFixed(2) : '—'}</span>
                        <button type="button" aria-label={`Remove ${b.strike} ${b.type} from the Jodi list`} onClick={(e) => { e.stopPropagation(); jodiBasket.remove(b.type); }} className="h-[22px] w-[22px] flex items-center justify-center rounded-full text-foreground/55 active:bg-foreground/10"><X size={13} /></button>
                      </span>
                    ))}
                  </div>
                  <div className="mt-[5px] text-[11px] leading-none text-foreground/60">
                    {basketFull(basket)
                      ? <>Combined now <span data-basket="combined" className="font-semibold text-foreground tabular-nums">{(basketLtp(basket.CE) + basketLtp(basket.PE)).toFixed(2)}</span></>
                      : `Now tap one ${basket.CE ? 'Put' : 'Call'}.`}
                  </div>
                </>
              )}
          </div>
          <button type="button" data-basket="done" disabled={!basketFull(basket)} onClick={(e) => { e.stopPropagation(); onClose?.(); }}
            className={`shrink-0 h-9 px-4 rounded-full text-[13px] font-semibold ${basketFull(basket) ? 'bg-primary text-primary-foreground active:opacity-80' : 'bg-foreground/10 text-foreground/40'}`}>Done</button>
        </div>
      )}
    </div>
  );
}

function useWideChain() {
  const [wide, setWide] = useState(() => { try { return window.matchMedia(WIDE_CHAIN_QUERY).matches; } catch (e) { return false; } });
  useEffect(() => {
    let mq: MediaQueryList;
    try { mq = window.matchMedia(WIDE_CHAIN_QUERY); } catch (e) { return; }
    const on = (e: MediaQueryListEvent) => setWide(e.matches);
    if (mq.addEventListener) mq.addEventListener('change', on); else mq.addListener(on as any);
    return () => { if (mq.removeEventListener) mq.removeEventListener('change', on); else mq.removeListener(on as any); };
  }, []);
  return wide;
}

/** WHICH ROWS ARE ON SCREEN. The chain has eighty-odd strikes and five pieces
 *  to each (a tinted cell and a line of figures either side, and the strike),
 *  of which a dozen rows can be seen. Only those are marked (data-chain-in)
 *  to rise in as the chain opens and to shrink away as it closes: four
 *  hundred pieces each animated on a layer of its own, nearly all of them out
 *  of sight, is the stutter Martin had on 14 Dec ("the option chain and chart
 *  icon animations are not smooth"). Read first, then written, so the page is
 *  laid out once. 160 further down than the list's foot: over the chart the
 *  sheet is first drawn at its fallback height and is then measured against
 *  the tabs above it, which makes the list some 60 taller a moment after the
 *  rows are marked, and the row or two that brings into view stood on the
 *  empty card while every other row was still waiting to come in. */
function markRowsOnScreen(box: HTMLElement | null) {
  const list = box?.querySelector<HTMLElement>("[data-chain='list']");
  if (!box || !list) return;
  const lr = list.getBoundingClientRect();
  const on = [...box.querySelectorAll<HTMLElement>('[data-chain-cell], [data-chain-strike], [data-chain-row]')]
    .filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > lr.top - 8 && r.top < lr.bottom + 160; });
  // --r is the row's place counted down from the first one marked, for the
  // one-after-another build of its strike, bars and figures.
  const tops = on.map((el) => el.getBoundingClientRect().top);
  const top0 = tops.length ? Math.min(...tops) : 0;
  const rh = on.length ? on[0].getBoundingClientRect().height || 54 : 54;
  box.querySelectorAll('[data-chain-in]').forEach((el) => el.removeAttribute('data-chain-in'));
  on.forEach((el, j) => { el.setAttribute('data-chain-in', ''); el.style.setProperty('--r', String(Math.min(14, Math.max(0, Math.round((tops[j] - top0) / rh))))); });
}

/** THE CHART'S BUTTONS POP BACK IN AS THE CHAIN GOES (Martin, 14 Dec 2026,
 *  with the chain's opening video: "Also add similar animation to the buttons in
 *  the chart screen when they appear as the option chain is closed"). As the
 *  sheet starts to go, the phone chart's row of five squircles and its Option
 *  Chain | ScalperX pills are counted left to right (--k, for the stagger) and
 *  body[data-chain-closing] is set for as long as their pop runs; the pop itself
 *  is CSS ("...AND THE CHART'S BUTTONS POP BACK", index.css). They are under the
 *  sheet when it starts, so going small there is never seen (the sheet fades
 *  away over them since 15 Dec, where it used to slide down off them). The
 *  timer is not the sheet's: it outlives the sheet, which is gone after 300ms. */
let chainClosingTimer: any = null;
function popChartButtons() {
  try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) {}
  // Counted in the order they are seen, a row at a time and left to right: the
  // page's order is not that (the row of five is put in place with flex order).
  const els = [...document.querySelectorAll<HTMLElement>("[data-bar-sq], [data-bar='chain'], [data-bar='scalp']")]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0)
    .sort((a, b) => Math.round(a.r.top / 24) - Math.round(b.r.top / 24) || a.r.left - b.r.left);
  els.forEach(({ el }, i) => el.style.setProperty('--k', String(i)));
  const k = els.length;
  document.body.dataset.chainClosing = '';
  clearTimeout(chainClosingTimer);
  chainClosingTimer = setTimeout(() => { delete document.body.dataset.chainClosing; }, 800 + k * 50);
}

/** The chain as a sheet over whatever is on screen; a tap above it, or a price picked, puts it away.
 *  On a desktop screen (WIDE_CHAIN_QUERY) it is the screen, bar a margin, with every column shown. */
export function OptionChainSheet({ onClose, start }: { onClose: () => void; start?: ChainStart }) {
  const wide = useWideChain();
  // THE PAGE BEHIND STAYS PUT (18 Nov 2026). Martin: "The screen behind the
  // option chain also scrolls behind. Disable it." A finger that reached the
  // end of the chain's list, or landed on the dimmed part, scrolled the chart
  // page under it. While the sheet is up the page does not scroll — the same
  // lock the Market Context sidebar uses.
  useEffect(() => {
    // The counted lock (see ONE LOCK, COUNTED in lib/scrollLock): it is let go, not "put back as it was".
    return lockPageScroll(true);
  }, []);
  // CLOSING: on a phone the chain goes out first and is taken away when it has
  // gone (see chain-sheet-out in index.css). Anywhere that does not run — the
  // desktop, a phone asking for reduced motion — it closes at once. A strike
  // picked from the chain closes at once too: the screen is changing under
  // it. The animation's own end is the close (onAnimationEnd), so the sheet is
  // never taken away part of the way; the timer is for one that never reports
  // its end.
  // IT GOES WHERE IT STANDS (Martin, 15 Dec 2026: the chain "closes with
  // downwards movement. I don't want that"). The sheet slid down off the
  // screen. Now what is on it shrinks a little and fades, as the journal's
  // rows do when they go behind the bottom bar, and the card fades after
  // them, with nothing moving down. The rows on screen are marked first (the
  // list has been scrolled since it opened), for the reason given at
  // markRowsOnScreen.
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef<any>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const leave = () => {
    if (leaveTimer.current) return;
    let slide = false;
    try { slide = window.innerWidth < 768 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    if (!slide) { onClose(); return; }
    try { markRowsOnScreen(sheetRef.current?.querySelector<HTMLElement>("[data-chain='']") || null); } catch (e) {}
    setLeaving(true);
    leaveTimer.current = setTimeout(onClose, 700);
  };
  useEffect(() => () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); }, []);
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') leaveRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // THE TOP STAYS IN USE ON THE PHONE'S CHART (18 Nov 2026). Martin, with the
  // chain open over the chart: "Show the top part which is dimmed so that option
  // chain can be changed for sensex and bank nifty from the same screen". The
  // sheet starts 152pt down and the dark layer covered the header above it — a
  // tap there closed the chain. On the chart page of a phone there is no dark
  // layer and nothing over the header: the index tab and its list work, and the
  // chain shows whichever index is chosen there (since 23 Dec 2026 from the
  // chain's own list on that tab, see ITS OWN LIST below; before that it was the
  // chart's index it followed). The cross beside Greeks closes it. Anywhere
  // else — another page, the desktop — it is as it was: dimmed, a tap outside
  // closes.
  const [openTop] = useState(() => {
    try { return !wide && window.innerWidth < 768 && window.location.pathname === '/advanced-chart' && sessionStorage.getItem('scalpPro') !== '1'; } catch (e) { return false; }
  });
  const [follow, setFollow] = useState<ChainStart | undefined>(() => ({ ...start, underlying: underlyingOf(start?.underlying).name }));
  useEffect(() => {
    if (!openTop) return;
    const on = (e: any) => {
      const u = String(e?.detail || '').toUpperCase();
      if (u !== 'NIFTY' && u !== 'BANKNIFTY' && u !== 'SENSEX') return;
      // The expiry asked for was the first index's; the new one starts at its nearest.
      // Compared with what the sheet was ASKED for, never with underlyingOf() of
      // nothing: that reads the saved index, which the chart has just changed.
      setFollow((f) => (f?.underlying && underlyingOf(f.underlying).name === u ? f : { underlying: u }));
    };
    // ITS OWN LIST, NOT THE CHART'S (23 Dec 2026). Martin: "the spot chart drop down
    // list from the chart screen and option screen are connected or one and the same.
    // I want a different list for the chart screen and option chain." Until now the
    // chain followed the chart's index (terminal:chart-underlying), so choosing SENSEX
    // for the chain from the tab above it also moved the spot chart to SENSEX: NIFTY
    // spot with a SENSEX option could not be set up from here. While the chain is up
    // the tab above it is now the CHAIN's tab: it carries the chain's index and lists
    // only the three indices a chain exists for (the chart's list also holds his
    // stocks), and a choice there arrives as terminal:chain-underlying and changes
    // this sheet only. The chart behind keeps its own index and its own list. It
    // still opens on the chart's index, as he asked on 19 Nov ("I switched to nifty
    // and tried to open option chain. But it's still shows option chain for Sensex").
    window.addEventListener('terminal:chain-underlying', on as any);
    return () => window.removeEventListener('terminal:chain-underlying', on as any);
  }, [openTop]);
  // The tab above is told which index the chain is on, and when it has gone
  // (terminal:chain-state; body[data-chain-index] for a chart that mounts later).
  const chainName = underlyingOf(follow?.underlying).name;
  useEffect(() => {
    if (!openTop) return;
    const say = (open: boolean) => { try { window.dispatchEvent(new CustomEvent('terminal:chain-state', { detail: open ? { open: true, underlying: chainName } : { open: false } })); } catch (e) {} };
    if (leaving) { delete document.body.dataset.chainIndex; say(false); return; }
    document.body.dataset.chainIndex = chainName; say(true);
    return () => { delete document.body.dataset.chainIndex; say(false); };
  }, [openTop, leaving, chainName]);
  // The index list hangs from the header down over the sheet's first rows, so
  // while the chain is up it is lifted above the sheet (it is under it otherwise).
  useEffect(() => {
    if (!openTop) return;
    const st = document.createElement('style');
    // NO OPTIONS TAB OVER THE CHAIN (27 Nov 2026). Martin, with the chain up under
    // the two tabs: "When in the option chain do not show the options tab". The
    // top stays in use for the INDEX (to change the chain's index); the option
    // tab beside it did nothing for the chain. Hidden, not removed: it keeps its
    // half of the row, so the index tab does not change width, and it is back
    // the moment the chain closes.
    // SLIDES DOWN, AS FOR SEARCH (12 Dec 2026). Martin: "Let the option tab
    // slide down when the option chain is opened. Same as how it slides down
    // when the search bar is opened." It was simply hidden. It now sinks out of
    // sight behind the card's body with the search's own move (src/index.css,
    // body[data-chain-open]), and rises again as the chain starts to go down
    // (the effect below), not after it has gone.
    // SHOWN AGAIN, AND BOTH LISTS IN FRONT (Martin, 14 Dec 2026, two pictures:
    // "The dropdown list of the spot and option hides behind the option chart
    // screen. Also show the option tab in the option chain screen instead of
    // sliding it down"). The option tab now stays where it is while the chain
    // is up (the slide is gone from index.css), so its list is lifted with the
    // index's. Lifting them was not enough on its own: the chart page is a
    // layer of its own (isolation, for the card's shade behind its blocks), and
    // nothing inside a layer can come in front of what is in front of the
    // layer, so the sheet (150) covered both lists whatever their own number.
    // While the chain is up the page is no layer (body[data-chain-open] in
    // index.css); the shade it was a layer for is not drawn then.
    st.textContent = ':is([data-index-menu],[data-opt-menu]){z-index:160}';
    document.head.appendChild(st);
    // An option chosen from that tab (its name, or a row of its list) is the
    // option's chart, which is under the chain: the chain goes to show it.
    // The list's own arrow and the cross on a row leave the chain up.
    const onPick = (e: Event) => {
      const t = e.target as Element | null;
      if (!t?.closest) return;
      const name = t.closest("[data-ctab='opt'][data-head-tab='off'] button:has([data-head='name'])");
      const row = t.closest('[data-opt-menu] > div > button:first-child');
      if (name || row) leaveRef.current();
    };
    document.addEventListener('click', onPick, true);
    return () => { try { st.remove(); } catch (e) {} document.removeEventListener('click', onPick, true); };
  }, [openTop]);
  useEffect(() => {
    if (!openTop) return;
    if (leaving) { delete document.body.dataset.chainOpen; popChartButtons(); return; }
    delete document.body.dataset.chainClosing;
    document.body.dataset.chainOpen = '1';
    return () => { delete document.body.dataset.chainOpen; };
  }, [openTop, leaving]);
  // Asked for again while it is up (another index's name tapped behind it): it
  // goes to what was asked, as it did when `start` was shown directly.
  const firstStart = useRef(true);
  useEffect(() => {
    if (firstStart.current) { firstStart.current = false; return; }
    if (!openTop) setFollow({ ...start, underlying: underlyingOf(start?.underlying).name });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);
  // Off the phone's chart page the chain has its own index list (onIndex below),
  // which sets the same `follow` the header's tab does there.
  const shown = wide ? start : follow;
  // SQUARE TOP CORNERS OVER THE CHART (18 Nov 2026). Martin, with dark wedges at
  // both top corners in the light theme: "Make the top corner edges of the
  // option chain card pointed instead of curved so that these dark areas around
  // the corners are fixed". The rounded corners left a little of what was behind
  // showing, and the sheet's dark upward shadow filled it. Over the chart the
  // sheet now meets the price line square, with no shadow; elsewhere (dimmed,
  // desktop) it keeps its rounded corners.
  // NO STRIP OF CHART BETWEEN THE PRICE AND THE SHEET (18 Nov 2026). Martin,
  // marking it in red: "There appears to be a small gap here ... Fill that up".
  // The sheet began 152pt down whatever was above it, and on his phone the price
  // line ends a few points higher: a sliver of the chart showed between them.
  // With the top in use the sheet begins where the price line ends, measured
  // (and again if the screen changes); the layer behind its rounded corners is
  // the price line's own colour.
  // INSIDE THE NIFTY 50 CARD (12 Dec 2026). Martin, with the chain up under the
  // chart's tabs: "show it within the card style but with the nifty 50 tab above
  // it". It ran the full width of the screen in a block of its own under the
  // price row. It is now the rest of that card's body: the same left and right
  // edges as the price row (measured, with the top), the body's colour, the
  // card's 34px corners at its foot, and the page's own colour round it, so the
  // tab, the price and the chain read as one folder card.
  const [topPx, setTopPx] = useState<number | null>(null);
  const [sidePx, setSidePx] = useState<{ l: number; r: number } | null>(null);
  // THE PAGE GOES BACK TO THE TOP AS THE CHAIN COMES UP (Martin, 14 Dec 2026, a
  // picture of the chain opened with the chart page scrolled down: "When the
  // option chain appears always scroll the chart screen automatically to the
  // top so that the nifty and option tabs are shown above the option chain in
  // case the page was previously scrolled down"). With the page scrolled, the
  // tabs were above the screen; their foot measured less than 40, so the
  // chain fell back to its own top and sat under a strip of the chart's time
  // axis, with no tabs to change the index. The page is put back at its rest
  // before anything is measured (a layout effect, so before the read below and
  // before the first paint), at once rather than smoothly: the sheet is coming in
  // over it, and a smooth scroll would be measured part of the way.
  useLayoutEffect(() => {
    if (!openTop) return;
    try { if (window.scrollY > 0) window.scrollTo(0, 0); } catch (e) {}
  }, [openTop]);
  useEffect(() => {
    if (!openTop) return;
    const read = () => {
      try {
        const el = document.querySelector('[data-layout="price"]') as HTMLElement | null;
        const rc = el ? el.getBoundingClientRect() : null;
        // THE BODY'S TOP, NOT THE PRICE ROW'S FOOT (12 Dec 2026). Martin:
        // "Remove the top spot price and percentage texts. Make the entire card
        // pop up except the top tabs". The chain now starts where the card's
        // body starts (the strip under the tabs, data-chart-head-body), with
        // the body's rounded top corners, so it covers the price row and the
        // whole body rises with it; only the tabs stay. The price row's foot is
        // the fallback where there is no strip.
        const strip = document.querySelector('[data-chart-head-body]') as HTMLElement | null;
        let st = strip ? Math.round(strip.getBoundingClientRect().top) : 0;
        // NO FOLDER CARD (14 Dec 2026; Martin's picture of the chart screen,
        // THE CHART SCREEN WITHOUT ITS CARD in src/index.css): the strip is not
        // drawn and the index is a pill, so the chain is a card of its own
        // starting 16 below the pill's foot, over the price as before.
        if (strip && strip.getBoundingClientRect().height === 0) {
          const head = document.querySelector('[data-chart-head]') as HTMLElement | null;
          st = head ? Math.round(head.getBoundingClientRect().bottom) + 16 : 0;
        }
        const b = st > 40 ? st : rc ? Math.round(rc.bottom) : 0;
        setTopPx(b > 40 && b < window.innerHeight * 0.4 ? b : null);
        setSidePx(rc && rc.width > 200 ? { l: Math.max(0, Math.round(rc.left)), r: Math.max(0, Math.round(window.innerWidth - rc.right)) } : null);
      } catch (e) {}
    };
    read();
    const t = [150, 600].map((ms) => setTimeout(read, ms));
    window.addEventListener('resize', read);
    return () => { t.forEach(clearTimeout); window.removeEventListener('resize', read); };
  }, [openTop, follow]);
  // THE WHOLE SCREEN IN SCALPERX (27 Nov 2026). Martin: "Extend the option
  // chain in the scalper X screen all the way to the top of the screen". There
  // the sheet began 152pt down, over a dimmed strip of ScalperX's top row and
  // the chart's name — nothing in that strip could be used (a tap on it closed
  // the chain), and since the same evening the chain has its own index list,
  // so the strip showed nothing the chain needs. On a phone in ScalperX the
  // sheet is now the full height of the screen, square-cornered, its control
  // row starting under the status bar. The cross at its foot closes it.
  const [fullTop] = useState(() => {
    try { return !wide && window.innerWidth < 768 && sessionStorage.getItem('scalpPro') === '1'; } catch (e) { return false; }
  });
  return createPortal(
    <div ref={sheetRef} data-chain-sheet={wide ? 'wide' : openTop ? 'open-top' : fullTop ? 'full' : ''} data-chain-leaving={leaving ? '' : undefined}
      className={openTop
        ? `${leaving ? 'chain-sheet-out' : 'chain-sheet-in'} fixed inset-x-0 bottom-0 z-[150] flex flex-col justify-end ${topPx != null && !sidePx ? 'bg-card' : ''}`
        : `${leaving ? 'chain-dim-out' : 'chain-dim-in'} fixed inset-0 z-[150] flex flex-col justify-end md:items-center md:justify-center bg-black/75`}
      // Clear behind the body's rounded top corners (the tab shows there, as on
      // every folder card), the page's colour below them, round the card.
      style={openTop && topPx != null ? { top: topPx, ...(sidePx ? { paddingLeft: sidePx.l, paddingRight: sidePx.r, background: 'linear-gradient(to bottom, transparent 34px, var(--background) 34px)' } : {}) } : undefined}
      onAnimationEnd={(e) => { if (leaving && e.animationName === 'chain-sheet-out') onClose(); }}
      onClick={openTop ? undefined : leave}>
      <div style={openTop && topPx != null ? { height: '100%', minHeight: 0, // TO THE FOOT OF THE SCREEN (12 Dec 2026). Martin, marking the dark strip
        // under the card: "Remove this bottom dark bar at the bottom of the screen
        // when the option chain card appears". The card stopped above the home
        // indicator and the page's colour showed below it. It now runs to the
        // screen's foot, its corners nested in the phone's own. The room for
        // the indicator is the chain's own (its list's bottom padding and the
        // cross's bottom offset both add the inset): v573 added it here as
        // well, and in the light theme that showed as a blank white band under
        // the last rows (Martin: "the bottom blank bar is still visible").
        ...(sidePx ? { background: 'var(--card)', borderRadius: '34px', position: 'relative' as const } : {}) } : fullTop ? { height: '100dvh', paddingTop: 'env(safe-area-inset-top)' } : undefined} className={wide
        ? 'w-[min(1600px,calc(100vw-48px))] h-[calc(100dvh-48px)] rounded-xl overflow-hidden border border-foreground/10'
        : `${openTop ? '' : leaving ? 'chain-sheet-out ' : 'chain-sheet-in '}w-full md:w-[430px] h-[calc(100dvh-152px)] min-h-[60dvh] md:h-[min(780px,90dvh)] ${openTop || fullTop ? 'rounded-none' : 'rounded-t-xl'} ${fullTop ? 'bg-card ' : ''}md:rounded-xl overflow-hidden`} onClick={(e) => e.stopPropagation()}>
        <OptionChainView key={`${wide ? 'wide' : 'narrow'}|${underlyingOf(shown?.underlying).name}`} onPicked={onClose} start={shown} wide={wide} onClose={leave}
          onIndex={!wide && !openTop ? (u) => setFollow({ underlying: u }) : undefined} />
        {/* THE SILVER EDGE ALONG ITS TOP (12 Dec 2026). Martin: "this silver
            lining on the top of every card is missing on the option chain card".
            The cards draw it as an inset shadow of their body, and on this card
            the chain's own top row paints over such a shadow, so it is a layer
            of its own over the chain, the same 22% hairline along the top and
            5% down the sides as .fcard::before, taking no taps. */}
        {openTop && topPx != null && sidePx && (
          <div aria-hidden="true" data-chain-edge="" className="absolute inset-0 pointer-events-none z-[5]" style={{ borderRadius: 34,
            boxShadow: 'inset 0 1px 0 color-mix(in oklab, var(--foreground) 22%, transparent), inset 1px 0 0 color-mix(in oklab, var(--foreground) 5%, transparent), inset -1px 0 0 color-mix(in oklab, var(--foreground) 5%, transparent)' }} />
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Mounted once for the app: any screen opens the sheet by announcing terminal:option-chain, with a ChainStart as its detail or none. */
export function OptionChainHost() {
  const [open, setOpen] = useState<ChainStart | null>(null);
  useEffect(() => {
    const onOpen = (e: any) => {
      const d = e?.detail && typeof e.detail === 'object' ? { ...e.detail } : {};
      jodiBasket.open(d.basket === true);                 // the basket on only when asked for; the list always starts empty
      setOpen(d);
    };
    window.addEventListener('terminal:option-chain', onOpen as any);
    return () => window.removeEventListener('terminal:option-chain', onOpen as any);
  }, []);
  // CLOSED WITH A CALL AND A PUT ON THE LIST: the Jodi card opens (27 Nov 2026;
  // Martin: "Once the 2 are added and I close it, open a small card..."). By the
  // cross, by Done, by a tap outside — however it is closed. With fewer than
  // two, nothing follows and the list is forgotten.
  const close = () => {
    const b = jodiBasket.get();
    setOpen(null);
    if (b.on && b.mode === 'list') { if ((b.items || []).length) addOptionsToChartList(b.items || []); }
    else if (b.on && b.CE && b.PE) { try { window.dispatchEvent(new CustomEvent('terminal:jodi-setup', { detail: { ce: b.CE, pe: b.PE } })); } catch (e) {} }
    jodiBasket.clear();
  };
  return open ? <OptionChainSheet start={open} onClose={close} /> : null;
}
