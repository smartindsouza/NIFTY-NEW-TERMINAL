import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import axios from 'axios';
import { UpDownArrows } from './ChipBar';

// THE FUTURES HEATMAP (17 Nov 2026). Martin, with a screen recording of
// Upstox's: "I want this exact futures heat map in my homepage below at the
// end". What the recording shows, and so what this is:
//   - "Futures Heatmap", then the bar of chips: "Index ⇕" with Nifty 50,
//     Sensex, Nifty Bank, Nifty Financial Services, Nifty Midcap 50, Nifty 100,
//     Nifty 500 — a tap on "Index ⇕" turns it into "Sector ⇕" with the sectors
//     (Auto, Banks, Metals, ...) and picks the first;
//   - the expiry in a pill ("23 Nov 2026 ▾"), which opens a sheet of the
//     expiries; "Price ⇕" on the right;
//   - a grid of the chosen stocks' futures, three a row on a phone, edge to
//     edge: the stock, its change on the day, its price — coloured by the
//     change, highest first.
// "Price ⇕" turns the grid to OI: the change in open interest since the
// previous day's close, and what the price and the OI did together (long
// build-up, short covering, short build-up, long unwinding), coloured by that.
// The data is /api/futures-heatmap (server/futures_heatmap.ts); it is asked
// for every 5 seconds while the market is open, every minute otherwise.
//
// Every size, colour and distance is measured off the recording (1290 x 2796,
// 3 pixels a point).

type Row = { s: string; p: number; c: number | null; oi: number | null; oc: number | null };
type Group = { name: string; symbols: string[] };
type Payload = {
  ok: boolean; error?: string; expiries: string[]; expiry: string | null;
  index: Group[]; sector: Group[]; rows: Row[]; asOf: number; oiBase: string | null;
};

const INDEX_CHIPS = ['Nifty 50', 'Sensex', 'Nifty Bank', 'Nifty Financial Services', 'Nifty Midcap 50', 'Nifty 100', 'Nifty 500'] as const;
const SECTOR_CHIPS = ['Auto', 'Banks', 'Metals', 'Finance', 'IT', 'Pharma', 'FMCG', 'Energy', 'Oil & Gas', 'Realty', 'Media', 'PSU Banks', 'Pvt Banks', 'Healthcare', 'Consumer Durables'] as const;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "23 Nov 2026" — written out by hand, as en-GB now spells September "Sept". */
export const expiryLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return y && m && d ? `${d} ${MON[m - 1]} ${y}` : iso;
};

function marketOpen(now = Date.now()) {
  const ist = new Date(now + 5.5 * 3600 * 1000);
  const wd = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return wd >= 1 && wd <= 5 && m >= 555 && m < 930;
}

// The six shades of the recording, by the day's change: 2% and more, 1 to 2,
// 0 to 1, and the same three below nought.
export function priceTone(c: number | null): string {
  if (c === null) return '#262626';
  if (c >= 2) return '#108e4d';
  if (c >= 1) return '#0b5130';
  if (c >= 0) return '#052417';
  if (c > -1) return '#561c22';
  if (c > -2) return '#812a32';
  return '#e24654';
}

/** What price and OI did together, in the recording's green and red. */
export function buildUp(c: number | null, oc: number | null): { label: string; tone: string } | null {
  if (c === null || oc === null) return null;
  if (oc === 0) return { label: 'Unchanged', tone: '#262626' };
  if (c >= 0) return oc >= 0 ? { label: 'Long build-up', tone: '#108e4d' } : { label: 'Short covering', tone: '#0b5130' };
  return oc >= 0 ? { label: 'Short build-up', tone: '#e24654' } : { label: 'Long unwinding', tone: '#812a32' };
}

/**
 * HOW MANY ARE GREEN (30 Nov 2026). Martin: "Show me a small text like 20 out
 * of 50 green. Both when index or sector is selected. Just to get a quick idea
 * of how the overall bias is". A tile is counted green exactly when it is
 * drawn green, so the words can never disagree with the map under them: on
 * Price that is a change of nought or more; on OI it is a long build-up or
 * short covering (an unchanged OI is drawn grey, and is not green).
 */
export function greenCount(rows: Row[], view: 'Price' | 'OI'): { green: number; total: number } {
  let green = 0;
  for (const r of rows) {
    if (view === 'OI') { if (r.c !== null && r.oc !== null && r.oc !== 0 && r.c >= 0) green++; }
    else if (r.c !== null && r.c >= 0) green++;
  }
  return { green, total: rows.length };
}

const pct = (v: number | null) => (v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`);
const rupees = (v: number) => '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Tile({ r, view }: { r: Row; view: 'Price' | 'OI' }) {
  const b = view === 'OI' ? buildUp(r.c, r.oc) : null;
  const tone = view === 'OI' ? (b ? b.tone : '#262626') : priceTone(r.c);
  const line2 = view === 'OI' ? pct(r.oc) : pct(r.c);
  const line3 = view === 'OI' ? (b ? b.label : '') : rupees(r.p);
  // SMALLER, ROUNDED, APART (11 Dec 2026). Martin: "Reduce the size of each
  // square and make the edges rounded and keep some gap between them." The
  // tiles were Upstox's 119pt-tall blocks, three a row, edge to edge with a 1pt
  // line between. They are now squares, four a row on a phone, 12pt corners
  // and 6pt apart, the three lines centred in the square in a smaller type.
  return (
    <div data-heatmap-tile={r.s} className="aspect-square min-w-0 rounded-[12px] px-1 flex flex-col items-center justify-center gap-[3px] text-white text-center" style={{ background: tone }}>
      <div className="max-w-full text-[11px] leading-[14px] font-bold truncate">{r.s}</div>
      <div className="max-w-full text-[12px] leading-4 font-semibold whitespace-nowrap overflow-hidden text-ellipsis">{line2}</div>
      <div className="max-w-full text-[10px] leading-[13px] font-medium whitespace-nowrap overflow-hidden text-ellipsis opacity-90">{line3}</div>
    </div>
  );
}

// ================================ THE MAP ================================
// A TREEMAP, AS A SECOND LAYOUT (11 Dec 2026). Martin, with a picture of a crypto
// heatmap (BTC a big green block, ETH red beside it, the small ones under):
// "Let's try this design for the futures heatmap. The sizes must vary based on
// the percentage. Keep it as an option". So the tiles can be laid out as a map
// whose areas are proportional to the size of each stock's move, up or down (on
// OI, of its change in open interest), the biggest movers largest and top-left.
// The colours are the grid's own six shades, which already run brighter for a
// bigger move, so the two layouts say the same thing. A move of nought still
// gets a sliver (MIN_SHARE), or a stock that did not move would vanish.
// Laid out with the squarified algorithm (Bruls, Huizing & van Wijk), which
// keeps the blocks as near square as it can, so their words fit.
type Rect = { x: number; y: number; w: number; h: number };
export function squarify(values: number[], box: Rect): Rect[] {
  const out: Rect[] = new Array(values.length);
  const total = values.reduce((a, b) => a + b, 0);
  if (!total || box.w <= 0 || box.h <= 0) return values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  const scale = (box.w * box.h) / total;
  const areas = values.map((v) => v * scale);
  let { x, y, w, h } = box;
  let i = 0;
  const worst = (sum: number, mx: number, mn: number, side: number) =>
    Math.max((side * side * mx) / (sum * sum), (sum * sum) / (side * side * mn));
  while (i < areas.length) {
    const side = Math.min(w, h);
    let j = i, sum = 0, mx = 0, mn = Infinity, prev = Infinity;
    while (j < areas.length) {
      const a = areas[j];
      const s2 = sum + a, mx2 = Math.max(mx, a), mn2 = Math.min(mn, a);
      const r = worst(s2, mx2, mn2, side);
      if (j > i && r > prev) break;
      sum = s2; mx = mx2; mn = mn2; prev = r; j++;
    }
    // Lay the row i..j-1 along the shorter side.
    if (w >= h) {
      const rw = sum / h; let yy = y;
      for (let k = i; k < j; k++) { const rh = areas[k] / rw; out[k] = { x, y: yy, w: rw, h: rh }; yy += rh; }
      x += rw; w -= rw;
    } else {
      const rh = sum / w; let xx = x;
      for (let k = i; k < j; k++) { const rw = areas[k] / rh; out[k] = { x: xx, y, w: rw, h: rh }; xx += rw; }
      y += rh; h -= rh;
    }
    i = j;
  }
  return out;
}

const MIN_SHARE = 0.12;   // the smallest a tile's weight may be, as a % move: a flat stock still shows
const MAP_GAP = 3;

function TreeMap({ rows, view }: { rows: Row[]; view: 'Price' | 'OI' }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => setWidth(el.clientWidth);
    on();
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Taller with more stocks, so fifty still leave room for the words.
  const height = Math.round(Math.min(640, Math.max(300, width * (rows.length > 20 ? 1.35 : 0.95))));
  const sorted = useMemo(() => {
    const weight = (r: Row) => Math.max(MIN_SHARE, Math.abs((view === 'OI' ? r.oc : r.c) ?? 0));
    return [...rows].map((r) => ({ r, v: weight(r) })).sort((a, b) => b.v - a.v);
  }, [rows, view]);
  const rects = useMemo(() => squarify(sorted.map((t) => t.v), { x: 0, y: 0, w: width + MAP_GAP, h: height + MAP_GAP }), [sorted, width, height]);
  return (
    <div ref={ref} data-heatmap-map="" className="relative w-full" style={{ height }}>
      {width > 0 && sorted.map(({ r }, k) => {
        const q = rects[k];
        const w = q.w - MAP_GAP, h = q.h - MAP_GAP;
        if (w <= 0.5 || h <= 0.5) return null;
        const b = view === 'OI' ? buildUp(r.c, r.oc) : null;
        const tone = view === 'OI' ? (b ? b.tone : '#262626') : priceTone(r.c);
        const fig = view === 'OI' ? pct(r.oc) : pct(r.c);
        // The words follow the block's size: name and move when there is room,
        // the price (or the build-up) too in a big one, nothing in a sliver
        // (its name is still in the tooltip).
        const small = Math.min(w, h);
        const showName = w >= 34 && h >= 22;
        const showFig = w >= 40 && h >= 38;
        const showThird = w >= 84 && h >= 78;
        // Sized to fit the block's width as well as its height, so a long name
        // is shrunk rather than cut short ("BAJFINAN…" in the first try).
        const fit = (chars: number) => (w - 6) / (chars * 0.66);
        const nameSize = Math.max(8, Math.min(20, small / 4.2, fit(r.s.length)));
        const figSize = Math.max(8, Math.min(15, small / 5.5, fit(fig.length)));
        return (
          <div key={r.s} data-heatmap-tile={r.s} title={`${r.s} ${fig}`}
            className="absolute rounded-[6px] overflow-hidden flex flex-col items-center justify-center text-white text-center px-0.5"
            style={{ left: q.x, top: q.y, width: w, height: h, background: tone }}>
            {showName && <div className="max-w-full font-bold truncate leading-tight" style={{ fontSize: nameSize }}>{r.s}</div>}
            {showFig && <div className="max-w-full font-semibold whitespace-nowrap leading-tight opacity-95" style={{ fontSize: figSize, marginTop: 2 }}>{fig}</div>}
            {showThird && <div className="max-w-full font-medium whitespace-nowrap leading-tight opacity-80 truncate" style={{ fontSize: Math.max(9, figSize - 3), marginTop: 2 }}>{view === 'OI' ? (b ? b.label : '') : rupees(r.p)}</div>}
          </div>
        );
      })}
    </div>
  );
}

function ExpirySheet({ expiries, chosen, onPick, onClose, title = 'Expiry', label = expiryLabel }: { expiries: readonly string[]; chosen: string | null; onPick: (e: string) => void; onClose: () => void; /** The same sheet lists the indices or sectors (18 Nov 2026). */ title?: string; label?: (k: string) => string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div data-heatmap-sheet="" className="fixed inset-0 z-[200] text-left">
      <div className="absolute inset-0 bg-black/80" aria-hidden="true" onClick={onClose} />
      {/* #161616, 24 round at the top; "Expiry" 16px, its capitals 21.3 down;
          the × 8.7 square, 19.7 in from the right; the expiries in 42-tall
          boxes with a 1pt #222 edge, the first 53.7 down, 16 apart; the
          chosen one white with a blue tick, the rest grey. */}
      <div role="dialog" aria-label={title}
        className="heatmap-sheet absolute inset-x-0 bottom-0 max-h-[82dvh] overflow-y-auto rounded-t-[24px] bg-card pt-[53.7px] pb-[calc(67.7px+env(safe-area-inset-bottom))] md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:w-[430px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[24px] md:pb-6">
        <div className="absolute left-4 top-[15.4px] text-[16px] leading-6 font-semibold text-foreground">{title}</div>
        <button type="button" aria-label="Close" onClick={() => onClose()}
          className="absolute right-[14px] top-[17px] h-5 w-5 flex items-center justify-center text-foreground">
          <svg width="8.7" height="8.7" viewBox="0 0 8.7 8.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <path d="M0.75 0.75 7.95 7.95M7.95 0.75 0.75 7.95" />
          </svg>
        </button>
        <div className="mx-4 flex flex-col gap-4">
          {expiries.map((e) => (
            <button key={e} type="button" data-heatmap-option={e} aria-pressed={e === chosen}
              onClick={() => onPick(e)}
              className={`h-[42px] rounded-[12px] border border-border pl-3 pr-[14.3px] flex items-center justify-between text-[12px] font-medium active:bg-foreground/[0.04] ${e === chosen ? 'text-foreground' : 'text-foreground/70'}`}>
              <span className="relative top-px">{label(e)}</span>
              {e === chosen && (
                <svg width="11.3" height="9.3" viewBox="0 0 11.3 9.3" fill="none" stroke="var(--primary)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M0.75 4.9 4 8.2 10.55 0.75" />
                </svg>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function FuturesHeatmap() {
  const [mode, setMode] = useState<'Index' | 'Sector'>('Index');
  const [chip, setChip] = useState<string>(INDEX_CHIPS[0]);
  const [view, setView] = useState<'Price' | 'OI'>('Price');
  const [asked, setAsked] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [groupSheet, setGroupSheet] = useState(false);
  // Grid or map (see A TREEMAP, AS A SECOND LAYOUT); the choice is kept.
  const [layout, setLayout] = useState<'grid' | 'map'>(() => { try { return localStorage.getItem('heatmapLayout') === 'map' ? 'map' : 'grid'; } catch (e) { return 'grid'; } });
  const pickLayout = (l: 'grid' | 'map') => { setLayout(l); try { localStorage.setItem('heatmapLayout', l); } catch (e) {} };

  const { data, isError } = useQuery<Payload>({
    queryKey: ['futures-heatmap', asked || 'nearest'],
    queryFn: async () => (await axios.get('/api/futures-heatmap', { params: asked ? { expiry: asked } : {} })).data,
    refetchInterval: () => (marketOpen() ? 5000 : 60000),
    staleTime: 4000,
    placeholderData: keepPreviousData,
  });

  const rows = useMemo(() => {
    if (!data || !data.ok) return [];
    const groups = mode === 'Index' ? data.index : data.sector;
    const g = groups.find((x) => x.name === chip);
    const keep = new Set(g ? g.symbols : []);
    const key = (r: Row) => (view === 'OI' ? r.oc : r.c);
    return data.rows.filter((r) => keep.has(r.s)).sort((a, b) => {
      const x = key(a), y = key(b);
      if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
      return y - x;
    });
  }, [data, mode, chip, view]);

  const expiry = data?.expiry || asked;
  const tally = greenCount(rows, view);
  const chips = mode === 'Index' ? INDEX_CHIPS : SECTOR_CHIPS;

  return (
    // tracking-normal: the home page sets its letters a little apart
    // (tracking-wide); the recording's are at the face's own spacing.
    <section data-heatmap="" className="pt-2 tracking-normal">
      <h2 className="text-center text-[18px] leading-6 font-bold text-foreground">Futures Heatmap</h2>
      {/* ONE LINE: Index ⇕ · the index (a list) · the expiry · Price ⇕ (18 Nov
          2026). Martin, with a picture of the two rows: "Change the indices
          shown separately in a horizontal line to a list and bring all the
          options in one single line including the Expiry and price/OI option
          below". The chips are gone; the chosen index or sector stands in a
          pill that opens the same sheet the expiry's does. Pills 34 tall, as
          measured for the expiry's; a long name is cut short in its pill. */}
      <div className="mt-5 flex items-center gap-2">
        {/* The controls and the sheets take the theme's colours (18 Nov 2026):
            in the light theme the pills were black with a white word, or a
            white word on white (Martin: "Some screens where I saw bugs when
            changing to light theme"). The tiles keep their own six shades and
            white figures in both themes — they are the map. */}
        <button type="button" data-chipbar-toggle={mode}
          onClick={() => {
            const next = mode === 'Index' ? 'Sector' : 'Index';
            setMode(next);
            setChip(next === 'Index' ? INDEX_CHIPS[0] : SECTOR_CHIPS[0]);
          }}
          className="shrink-0 h-[34px] rounded-full border border-primary pl-3 pr-[13px] flex items-center gap-[7px] text-[12px] font-semibold text-foreground whitespace-nowrap active:bg-foreground/10">
          {mode}
          <UpDownArrows />
        </button>
        <button type="button" data-heatmap-group={chip} onClick={() => setGroupSheet(true)} className="h-[34px] min-w-0 rounded-full border border-primary bg-card px-3 flex items-center gap-[5px] text-[12px] font-medium text-foreground whitespace-nowrap active:bg-foreground/10">
          <span className="relative top-px truncate">{chip}</span>
          <svg width="10" height="5.3" viewBox="0 0 10 5.3" className="relative -top-[0.8px] shrink-0" aria-hidden="true"><path d="M0 0H10L5 5.3Z" fill="currentColor" /></svg>
        </button>
        <button type="button" data-heatmap-expiry={expiry || ''} disabled={!data?.expiries?.length}
          onClick={() => setSheet(true)} className="shrink-0 h-[34px] min-w-0 rounded-full border border-primary bg-card px-3 flex items-center gap-[5px] text-[12px] font-medium text-foreground whitespace-nowrap active:bg-foreground/10">
          <span className="relative top-px">{expiry ? expiryLabel(expiry) : 'Expiry'}</span>
          <svg width="10" height="5.3" viewBox="0 0 10 5.3" className="relative -top-[0.8px] shrink-0" aria-hidden="true"><path d="M0 0H10L5 5.3Z" fill="currentColor" /></svg>
        </button>
        <button type="button" data-heatmap-view={view} onClick={() => setView(view === 'Price' ? 'OI' : 'Price')}
          className="shrink-0 ml-auto h-[34px] flex items-center gap-[7px] pl-1 mr-[1.9px] text-[12px] font-semibold text-foreground">
          {view}
          <UpDownArrows scale={0.85} />
        </button>
      </div>
      {/* The count, between the pills and the map. Green when more than half
          are green, red when fewer than half, plain at exactly half. */}
      {/* The count in the middle; the layout switch, Grid | Map, at the right. */}
      <div className="mt-3 relative h-7 flex items-center justify-center">
        {data && data.ok && rows.length ? (
          <div data-heatmap-tally={`${tally.green}/${tally.total}`} className="text-center text-[12px] leading-4 font-semibold text-muted-foreground">
            <span className={tally.green * 2 > tally.total ? 'text-emerald-400' : tally.green * 2 < tally.total ? 'text-rose-400' : 'text-foreground'}>{tally.green}</span> out of {tally.total} green
          </div>
        ) : null}
        <div data-heatmap-layout={layout} className="absolute right-0 top-0 h-7 rounded-full border border-foreground/[0.15] p-0.5 flex">
          {(['grid', 'map'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={layout === l} onClick={() => pickLayout(l)}
              className={`h-6 px-2.5 rounded-full text-[11px] leading-none font-semibold ${layout === l ? 'bg-primary text-primary-foreground' : 'text-foreground/80'}`}>
              {l === 'grid' ? 'Grid' : 'Map'}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3">
        {data && !data.ok ? (
          <p className="py-6 text-center text-xs text-muted-foreground">{data.error || 'Futures heatmap unavailable'}</p>
        ) : isError && !data ? (
          <p className="py-6 text-center text-xs text-muted-foreground">Futures heatmap unavailable</p>
        ) : data && !rows.length ? (
          <p className="py-6 text-center text-xs text-muted-foreground">No futures in {chip}</p>
        ) : data && layout === 'map' ? (
          <TreeMap rows={rows} view={view} />
        ) : (
          // Four a row on a phone, inside the page's margins, 6pt apart (see
          // SMALLER, ROUNDED, APART); more a row on wider screens.
          <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-1.5">
            {data
              ? rows.map((r) => <Tile key={r.s} r={r} view={view} />)
              : Array.from({ length: 12 }, (_, i) => <div key={i} className="aspect-square rounded-[12px] bg-foreground/[0.04] animate-pulse" />)}
          </div>
        )}
      </div>
      {sheet && data?.expiries?.length ? createPortal(
        <ExpirySheet expiries={data.expiries} chosen={expiry}
          onPick={(e) => { setAsked(e); setSheet(false); }}
          onClose={() => setSheet(false)} />, document.body) : null}
      {groupSheet ? createPortal(
        <ExpirySheet title={mode} label={(k) => k} expiries={chips as readonly string[]} chosen={chip}
          onPick={(c) => { setChip(c); setGroupSheet(false); }}
          onClose={() => setGroupSheet(false)} />, document.body) : null}
    </section>
  );
}
