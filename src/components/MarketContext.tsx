import { useState, useEffect, useRef, type ReactNode } from "react";
import { LoadingBars } from '@/components/ui/loading-bars';
import { lockPageScroll } from '../lib/scrollLock';
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, TrendingUp, TrendingDown, Globe, X, LineChart, ChartCandlestick } from "lucide-react";
import { useLocation } from "wouter";
import { notificationService } from "../lib/notificationService";
import { MARKET_ALERTS_OFF } from "./SetupAlerts";
import { toast } from "sonner";

// ============================================================================
// SUDDEN-MOVE ALERTS on global indices, commodities and India VIX.
//
// This component polls every 5s whether or not the drawer is open, so it is the
// natural place to watch. "Sudden" means a move over a SHORT WINDOW (60s), not
// the day's change: a market that drifts 1% over six hours is not news, one that
// moves 0.5% in a minute is.
//
// Thresholds differ by instrument because their normal volatility does. India
// VIX routinely moves several percent in a day, so it needs a wider bar than an
// index, or it would alert constantly; commodities sit between the two. These
// are starting points, chosen to fire on the moves worth looking up for and stay
// quiet otherwise — they may need tuning once Martin sees them in practice.
const MOVE_WINDOW_MS = 60 * 1000;
const COOLDOWN_MS = 5 * 60 * 1000;      // one alert per instrument per 5 min
const MAX_SAMPLE_AGE_MS = 3 * 60 * 1000; // a gap this long means the app was idle
function moveThresholdPct(key: string): number {
  if (key === 'VIX') return 3.0;                                   // India VIX
  if (['GOLD', 'SILVER', 'OIL', 'BRENT'].includes(key)) return 0.8;
  return 0.4;                                                       // indices
}
type Sample = { price: number; at: number };
const moveHistory = new Map<string, Sample[]>();
const lastAlertAt = new Map<string, number>();

// ---------------------------------------------------------------------------
// DAY-MOVE ALERTS. The 60-second rule above catches a spike, and that is the
// wrong shape for India VIX: its meaningful moves build over hours, so it can
// finish a day 8% up without ever jumping 3% inside one minute. Martin saw no
// VIX alert for exactly that reason — the threshold was effectively unreachable,
// not merely wide.
//
// So a second trigger on the DAY's change, which the feed already provides:
// alert the first time it crosses a level, and again at each further step, so a
// VIX grinding from +5% to +10% reports twice rather than once or forty times.
// Steps rather than a single threshold, because the second leg of a VIX move is
// usually the one that matters.
const DAY_STEPS: Record<string, number> = {
  VIX: 5,        // India VIX: +/-5%, then 10, 15 ...
  _index: 1,     // indices: 1%, 2% ... a 1% day in an index is a real session
  _commodity: 2, // gold/oil: 2%, 4% ...
};
const dayStepReported = new Map<string, number>();
function dayStepFor(key: string): number {
  if (key === 'VIX') return DAY_STEPS.VIX;
  if (['GOLD', 'SILVER', 'OIL', 'BRENT'].includes(key)) return DAY_STEPS._commodity;
  return DAY_STEPS._index;
}

/** Returns the step just crossed (signed) when the DAY's move reaches a new
 *  multiple of the instrument's step, else null. */
export function detectDayMove(key: string, changePct: number | undefined, isOpen: boolean): number | null {
  if (!isOpen || typeof changePct !== 'number' || !Number.isFinite(changePct)) return null;
  const step = dayStepFor(key);
  const reached = Math.trunc(Math.abs(changePct) / step) * step * (changePct < 0 ? -1 : 1);
  if (reached === 0) { dayStepReported.set(key, 0); return null; }
  const last = dayStepReported.get(key) ?? 0;
  // Only on a NEW, larger step in the same direction. A retreat resets the mark
  // so a move that comes back and pushes on reports again.
  if (Math.sign(reached) !== Math.sign(last) || Math.abs(reached) > Math.abs(last)) {
    dayStepReported.set(key, reached);
    return reached;
  }
  if (Math.abs(reached) < Math.abs(last)) dayStepReported.set(key, reached);
  return null;
}

/** Returns the alert text when a market has moved sharply, else null. */
export function detectSuddenMove(
  key: string, label: string, price: number, isOpen: boolean, now: number
): { pct: number; from: number } | null {
  if (!(price > 0)) return null;
  const hist = moveHistory.get(key) || [];
  hist.push({ price, at: now });
  // keep a little more than the window so there is always a baseline to compare
  while (hist.length > 2 && hist[0].at < now - MOVE_WINDOW_MS * 2) hist.shift();
  moveHistory.set(key, hist);

  // A closed market's print is a settlement, not a move.
  if (!isOpen) return null;
  // The oldest sample still inside the window is the baseline.
  const baseline = hist.find((h) => h.at >= now - MOVE_WINDOW_MS && h.at <= now - 15000);
  if (!baseline || !(baseline.price > 0)) return null;
  // A stale baseline means the tab was backgrounded; the "jump" spans that gap.
  if (now - baseline.at > MAX_SAMPLE_AGE_MS) return null;

  const pct = (price - baseline.price) / baseline.price * 100;
  if (Math.abs(pct) < moveThresholdPct(key)) return null;
  const last = lastAlertAt.get(key) || 0;
  if (now - last < COOLDOWN_MS) return null;
  lastAlertAt.set(key, now);
  return { pct, from: baseline.price };
}

interface Market {
  key: string; label: string; price?: number; change?: number; changePct?: number;
  asOf?: number; available: boolean; reason?: string; prevSrc?: string; prev?: number;
  // Per-market session status (used by Global & Commodities, whose rows don't
  // share one schedule). Undefined => the row shows no pill.
  open?: boolean;
}

// Compact per-row OPEN / CLOSED tag.
function MiniStatus({ open }: { open?: boolean }) {
  if (open === undefined) return null;
  return (
    <span
      title={open ? "Regular session open" : "Regular session closed"}
      className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[8px] font-bold font-mono tracking-normal ${
        open ? "bg-emerald-500/15 text-emerald-400" : "bg-white/5 text-slate-500"
      }`}
    >
      <span className={`w-1 h-1 rounded-full ${open ? "bg-emerald-400 animate-pulse" : "bg-slate-600"}`} />
      {open ? "OPEN" : "CLOSED"}
    </span>
  );
}

function Row({ m, onOpen }: { m: Market; onOpen?: () => void }) {
  if (!m.available) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/5">
        <span className="text-sm text-slate-300 flex items-center gap-1.5 min-w-0">
          <span className="truncate">{m.label}</span>
          <MiniStatus open={m.open} />
        </span>
        {/* Say WHY. 'unavailable' alone left a blocked upstream, a timeout and a
            changed API looking identical, so a whole empty section gave no clue
            what to do about it. The server now returns a reason per row. */}
        <span className="text-[10px] text-slate-500 font-mono shrink-0" title={m.reason || 'no reason reported'}>
          {m.reason === 'no_kite_session' ? 'no session'
            : m.reason?.startsWith('blocked_by_yahoo') ? 'source blocked'
            : m.reason === 'rate_limited_429' ? 'rate limited'
            : m.reason === 'timeout' ? 'timed out'
            : m.reason === 'no_price_in_response' ? 'no price'
            : m.reason ? m.reason
            : 'unavailable'}
        </span>
      </div>
    );
  }
  const up = (m.changePct ?? 0) >= 0;
  const color = up ? "text-emerald-400" : "text-rose-400";
  return (
    <div onClick={onOpen} role={onOpen ? 'button' : undefined}
      title={onOpen ? `Open the ${m.label} chart (Zerodha data)` : undefined}
      className={`flex items-center justify-between gap-2 px-3 py-2 border-b border-white/5 ${onOpen ? 'cursor-pointer hover:bg-white/[0.04] active:bg-white/[0.07]' : ''}`}>
      <div className="min-w-0">
        <div className="text-sm text-foreground flex items-center gap-1.5 min-w-0">
          <span className="truncate">{m.label}</span>
          {onOpen && <LineChart className="w-3 h-3 text-primary/70 shrink-0" />}
          <MiniStatus open={m.open} />
          {m.prevSrc === 'price' && (
            // Flat by ARITHMETIC, not by market: no prior close was obtainable,
            // so the change is the price minus itself. Better to say so than to
            // render a convincing 0.00% that looks like an unchanged market.
            <span className="text-[9px] font-mono text-primary/70 shrink-0"
                  title="No previous close available from the data source, so the change cannot be computed">
              no ref
            </span>
          )}
        </div>
        <div className="text-xs font-mono text-slate-300 tabular-nums">
          {m.price?.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </div>
      </div>
      <div className={`text-right ${color} shrink-0`}>
        <div className="text-xs font-mono font-bold tabular-nums flex items-center gap-0.5 justify-end">
          {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
          {up ? "+" : ""}{(m.changePct ?? 0).toFixed(2)}%
        </div>
        <div className="text-[10px] font-mono text-slate-400 tabular-nums">
          {up ? "+" : ""}{(m.change ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </div>
      </div>
    </div>
  );
}

// THE SIDEBAR IS A PICKER WHEEL, STRAIGHT (18 Nov 2026). Martin, with a picture
// of a picker (a name on the left, a round-ended tile on the right, the one in
// the middle picked out — its name in an outlined chip, its tile outlined in
// colour — the rest fading away from it, a line down the right with a handle
// at the middle): "I want to change my side bar to this exact design but in a
// straight vertical scrolling instead of circular as shown. Each indices
// should be shown separately also separated as Indian, US, UK etc as it's
// currently. Use the same UI as it is except the circular scrolling".
// So each market is one row of that picker: its name (and price) on the left,
// and in the tile the day's change, green or red. The row at the middle of the
// panel is the picked-out one (the accent colour stands in for the picture's
// pink); the others fade with their distance from it; at rest the nearest row
// eases to the middle (see SMOOTHER SCROLLING). The sections are still headed Indian, US, UK, Global, and a tap
// on a heading still folds it. A row's chart is opened by the small icon
// before its name (see WheelRow), not by the row.
const WHEEL_ROW = 58;
function WheelRow({ m, onOpen }: { m: Market; onOpen?: () => void }) {
  const ok = m.available;
  const up = (m.changePct ?? 0) >= 0;
  const why = !ok ? (m.reason === 'no_kite_session' ? 'no session'
    : m.reason?.startsWith('blocked_by_yahoo') ? 'source blocked'
    : m.reason === 'rate_limited_429' ? 'rate limited'
    : m.reason === 'timeout' ? 'timed out'
    : m.reason === 'no_price_in_response' ? 'no price'
    : m.reason ? m.reason : 'unavailable') : '';
  return (
    <div data-wheel-row={m.key}
      title={onOpen ? undefined : (m.reason || undefined)}
      style={{ height: WHEEL_ROW }}
      className="group relative flex items-center justify-end gap-3 pl-3 pr-[78px] will-change-[opacity] [contain:layout_paint]">
      {/* THE ROW ITSELF OPENS NOTHING (18 Nov 2026). Martin: "when I tap an
          index by mistake, its chart opens up in the chart screen. So prevent
          it by adding a small chart open icon somewhere for every index". The
          whole row was the button, and the row is also what a thumb lands on
          while scrolling the list. The chart is opened by this icon alone,
          a row with no chart to open has none. It stands past the line down
          the right, at the screen's edge (Martin, the same day: "Move the
          candlestick icons to the right on the other side of the straight
          white line"); the line and its handle moved 26px in, in three steps at his word, so the handle of the picked row stops well short of it. */}
      {onOpen && (
        <button type="button" data-wheel="open" onClick={(e) => { e.stopPropagation(); onOpen(); }}
          aria-label={`Open the ${m.label} chart`} title={`Open the ${m.label} chart (Zerodha data)`}
          className="absolute right-0 top-1/2 -translate-y-1/2 h-10 w-[34px] flex items-center justify-center pr-[3px] rounded-full text-foreground/50 group-data-[on]:text-primary active:bg-foreground/10">
          <ChartCandlestick size={14} />
        </button>
      )}
      <div className="min-w-0 flex flex-col items-end">
        <span data-wheel="name" // No chip round the picked name: a glow in the accent behind it (18 Nov
          // 2026; Martin: "Remove the outline for the indice highlighted. Keep the
          // outline for the percentage figure. You can also add a small glow
          // behind indice text in accent color").
          className="whitespace-nowrap px-2.5 py-[3px] text-[14px] leading-[18px] font-medium text-foreground/60 group-data-[on]:text-foreground group-data-[on]:font-semibold group-data-[on]:[text-shadow:0_0_12px_var(--primary),0_0_22px_color-mix(in_srgb,var(--primary)_55%,transparent)]">
          {m.label}
        </span>
        <span className="pr-2.5 text-[10px] leading-3 font-mono tabular-nums text-foreground/45 group-data-[on]:text-foreground/80">
          {/* How old the figure is stands on its own row, when it is more than
              two minutes old — not on the heading, where one row's age spoke
              for a section whose rows now come from two sources (18 Nov 2026). */}
          {ok && m.asOf && Date.now() - m.asOf > 2 * 60000 && <span className="mr-1.5 text-foreground/35">{freshnessLabel(m.asOf).replace('~', '').replace(' old', '')}</span>}
          {ok ? m.price?.toLocaleString(undefined, { maximumFractionDigits: 2 }) : why}
          {ok && m.prevSrc === 'price' && <span className="ml-1 text-primary/70" title="No previous close available from the data source, so the change cannot be computed">no ref</span>}
        </span>
      </div>
      {/* The picked tile's outline is the change's own colour, green or red, not
          the accent (18 Nov 2026; Martin: "change the highlighted percentage text
          outline color to red or green based on the positive or negative
          percentage change instead of accent color"). */}
      <div data-wheel="tile"
        className={`shrink-0 h-[42px] w-[62px] rounded-full border border-transparent bg-foreground/[0.06] flex items-center justify-center text-[11px] leading-none font-bold font-mono tabular-nums ${!ok ? 'text-foreground/35 group-data-[on]:border-foreground/30' : up ? 'text-emerald-400 group-data-[on]:border-emerald-400 group-data-[on]:bg-emerald-400/10' : 'text-rose-400 group-data-[on]:border-rose-400 group-data-[on]:bg-rose-400/10'}`}>
        {ok ? `${up ? '+' : ''}${(m.changePct ?? 0).toFixed(2)}%` : '—'}
      </div>
    </div>
  );
}

// The headings stand out and each says whether its market is open (18 Nov 2026).
// Martin: "The side bar headings for Indian, US, UK etc are not clearly
// distinguished. Make them highlighted and OPEN/CLOSED should appear beside
// every heading. Not only for Indian market". OPEN / CLOSED stands before the
// name, and how old the numbers are where the section says. The pill is the
// Journal's History button (30 Dec 2026; Martin: "match the same design as in the
// history button"): bg-primary with no opacity on it, which is what the
// neumorphic rules in index.css raise. A faint bg-primary/15 is not raised.
function WheelHeader({ title, collapsed, onToggle, open, age }: { title: string; collapsed: boolean; onToggle: () => void; open?: boolean; age?: string }) {
  return (
    <div className="h-11 pl-3 pr-[78px] flex items-center justify-end gap-2" data-wheel-head="">
      {age && <span className="text-[9px] font-mono text-foreground/45 whitespace-nowrap">{age}</span>}
      <StatusPill open={open} />
      <button type="button" onClick={onToggle} aria-expanded={!collapsed}
        className="h-7 pl-3 pr-2 rounded-full bg-primary text-primary-foreground flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-bold whitespace-nowrap">
        <span>{title}</span>
        <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
      </button>
    </div>
  );
}

// The list itself: pads its ends so the first and last rows can reach the
// middle, and after every scroll (once a frame) marks the row nearest the
// middle and fades the rest by their distance from it. Written straight to
// the rows, not through React: it runs on every scroll frame.
function Wheel({ active, startKey, children }: { active: boolean; startKey?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  // SMOOTHER SCROLLING (20 Nov 2026). Martin: "Make the global market side bar
  // scrolling more smoother". Two things made it rough on a phone:
  //  - every scroll frame measured every row on the screen (getBoundingClientRect
  //    for each, about forty) and set the opacity of every one, even where it
  //    had not changed. The rows' middles are now measured once, when rows come
  //    and go, and each frame is arithmetic on scrollTop; an opacity is written
  //    only when it changes by a visible step, and the picked row only when it
  //    is a different row.
  //  - the list snapped with CSS scroll-snap, which on an iPhone pulls the list
  //    up short as a fling slows. It now scrolls freely, and when it has come
  //    to rest (no scroll for 140ms, no finger on it) it eases the nearest row
  //    to the middle.
  const geo = useRef<{ rows: HTMLElement[]; mids: number[]; op: number[] }>({ rows: [], mids: [], op: [] });
  const best = useRef<HTMLElement | null>(null);
  const measure = () => {
    const el = ref.current; if (!el) return;
    const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-wheel-row]'));
    const top = el.getBoundingClientRect().top - el.scrollTop;
    geo.current = { rows, mids: rows.map((r) => { const b = r.getBoundingClientRect(); return b.top - top + b.height / 2; }), op: rows.map(() => -1) };
    best.current = null;
  };
  const paint = () => {
    const el = ref.current; if (!el) return;
    const g = geo.current; if (!g.rows.length) return;
    const h = el.clientHeight; const mid = el.scrollTop + h / 2; const reach = h / 2 || 1;
    let bi = -1, bestD = Infinity;
    for (let i = 0; i < g.rows.length; i++) {
      const d = Math.abs(g.mids[i] - mid);
      const o = Math.round(Math.max(0.28, 1 - (d / reach) * 0.8) * 50) / 50;
      if (o !== g.op[i]) { g.op[i] = o; g.rows[i].style.opacity = String(o); }
      if (d < bestD) { bestD = d; bi = i; }
    }
    const b = bi >= 0 ? g.rows[bi] : null;
    if (b !== best.current) { best.current?.removeAttribute('data-on'); b?.setAttribute('data-on', ''); best.current = b; }
  };
  // Eases the row nearest the middle to the middle, once the list is at rest.
  const settle = () => {
    const el = ref.current; const g = geo.current; if (!el || !g.rows.length) return;
    const mid = el.scrollTop + el.clientHeight / 2;
    let bi = 0; for (let i = 1; i < g.mids.length; i++) if (Math.abs(g.mids[i] - mid) < Math.abs(g.mids[bi] - mid)) bi = i;
    const by = g.mids[bi] - mid;
    if (Math.abs(by) > 1) el.scrollBy({ top: by, behavior: 'smooth' });
  };
  useEffect(() => {
    if (!active) return;
    const el = ref.current; if (!el) return;
    let raf = 0, idle = 0, touching = false;
    const on = () => {
      cancelAnimationFrame(raf); raf = requestAnimationFrame(paint);
      window.clearTimeout(idle); if (!touching) idle = window.setTimeout(settle, 140);
    };
    const down = () => { touching = true; window.clearTimeout(idle); };
    const up = () => { touching = false; window.clearTimeout(idle); idle = window.setTimeout(settle, 140); };
    const resize = () => { measure(); paint(); };
    el.addEventListener('scroll', on, { passive: true });
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchend', up, { passive: true });
    el.addEventListener('touchcancel', up, { passive: true });
    window.addEventListener('resize', resize);
    measure(); paint();
    return () => {
      cancelAnimationFrame(raf); window.clearTimeout(idle);
      el.removeEventListener('scroll', on); el.removeEventListener('touchstart', down); el.removeEventListener('touchend', up); el.removeEventListener('touchcancel', up);
      window.removeEventListener('resize', resize);
    };
  }, [active]);
  // Rows come and go (a section folded, prices arriving): measure and mark again.
  useEffect(() => { if (active) { measure(); paint(); } });
  // IT OPENS ON ONE ROW (18 Nov 2026). Martin: "Keep the highlighter at Dow
  // jones index by default in the sidebar". The list used to open at its top,
  // so the first row was the picked one. Each time it opens it is now brought
  // to `startKey`'s row, once — as soon as that row exists (the figures may
  // arrive after the list has opened) — and is his to scroll from there.
  const placed = useRef(false);
  useEffect(() => {
    if (!active) { placed.current = false; return; }
    if (placed.current || !startKey) return;
    const el = ref.current; const row = el?.querySelector<HTMLElement>(`[data-wheel-row="${startKey}"]`);
    if (!el || !row) return;
    const box = el.getBoundingClientRect(), b = row.getBoundingClientRect();
    el.scrollTop += (b.top + b.height / 2) - (box.top + box.height / 2);
    placed.current = true;
    paint();
  });
  return (
    <div className="relative flex-1 min-h-0 [container-type:size]">
      <div ref={ref} data-wheel="" className="h-full overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ paddingTop: 'calc(50cqh - 29px)', paddingBottom: 'calc(50cqh - 29px)' }}>
        {children}
      </div>
      {/* The line down the right and the handle at its middle. */}
      <div className="pointer-events-none absolute right-[52px] inset-y-0 w-px bg-foreground/15" aria-hidden="true" />
      <div className="pointer-events-none absolute right-[38px] top-1/2 -translate-y-1/2 h-[10px] w-[29px] rounded-full bg-foreground/70" aria-hidden="true" />
    </div>
  );
}

// Collapsible category header. Tapping it shows/hides that category's rows;
// the choice is remembered across sessions.
function SectionHeader({
  title, count, collapsed, onToggle, right,
}: { title: string; count: number; collapsed: boolean; onToggle: () => void; right?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      className="w-full px-3 py-2 text-[10px] uppercase tracking-wider text-slate-500 font-bold bg-white/[0.02] hover:bg-white/[0.05] transition-colors flex items-center justify-between gap-2"
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <ChevronDown className={`w-3 h-3 shrink-0 transition-transform ${collapsed ? "-rotate-90" : ""}`} />
        <span className="truncate">{title}</span>
        {count > 0 && <span className="text-slate-600 normal-case font-mono">({count})</span>}
      </span>
      <span className="flex items-center gap-1.5 shrink-0">{right}</span>
    </button>
  );
}

function freshnessLabel(asOf?: number): string {
  if (!asOf) return "";
  const ageMin = Math.floor((Date.now() - asOf) / 60000);
  if (ageMin <= 1) return "live";
  return `~${ageMin}m old`;
}

// Small OPEN / CLOSED pill for a market group. Status comes from the server,
// computed from each exchange's regular weekday session hours in its own
// timezone (holidays aren't tracked).
function StatusPill({ open }: { open?: boolean }) {
  if (open === undefined) return null;
  return (
    <span
      className={`normal-case inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold font-mono tracking-normal ${
        open ? "bg-emerald-500/15 text-emerald-400" : "bg-white/5 text-slate-500"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${open ? "bg-emerald-400 animate-pulse" : "bg-slate-600"}`} />
      {open ? "OPEN" : "CLOSED"}
    </span>
  );
}

export default function MarketContext({ tabHidden = false }: { tabHidden?: boolean }) {
  const [open, setOpen] = useState(false);
  // The blurred backdrop: up with the list, fading out as it slides away.
  const [shade, setShade] = useState<'off' | 'in' | 'out'>('off');
  useEffect(() => {
    if (open) { setShade('in'); return; }
    setShade((v) => (v === 'in' ? 'out' : v));
    const t = setTimeout(() => setShade('off'), 320);
    return () => clearTimeout(t);
  }, [open]);
  // A SWIPE TO THE RIGHT CLOSES IT (18 Nov 2026). Martin: "When the side bar is
  // open, swiping right to close the side bar does not work". It opens by a
  // swipe left on the bar at the screen's edge and had no way back but Close or
  // a tap on the blur. Anywhere on the screen while it is open: a touch that
  // moves 40px right, and at least twice as far sideways as up or down — the
  // list scrolls up and down, and a scroll that drifts must not close it.
  useEffect(() => {
    if (!open) return;
    let x0 = 0, y0 = 0, on = false;
    const start = (e: TouchEvent) => { const t = e.touches[0]; if (!t || e.touches.length > 1) { on = false; return; } x0 = t.clientX; y0 = t.clientY; on = true; };
    const move = (e: TouchEvent) => {
      const t = e.touches[0]; if (!on || !t) return;
      const dx = t.clientX - x0, dy = Math.abs(t.clientY - y0);
      if (dy > 24 && dy > dx) { on = false; return; }           // it is a scroll
      if (dx > 40 && dx > dy * 2) { on = false; setOpen(false); }
    };
    window.addEventListener('touchstart', start, { passive: true, capture: true });
    window.addEventListener('touchmove', move, { passive: true, capture: true });
    return () => { window.removeEventListener('touchstart', start, { capture: true } as any); window.removeEventListener('touchmove', move, { capture: true } as any); };
  }, [open]);
  // THE BAR AND ANDROID'S BACK (30 Dec 2026). Martin, on his Samsung: "I am not able
  // to swipe the right side bar. When I swipe from the edge the phones swipe back
  // button gesture gets activated". Android keeps some 30px (up to 40, by the
  // phone's setting) of both edges for Back, and a web page cannot ask for them, so a
  // swipe that began on the 8px bar never reached the app. Two ways in that Android
  // leaves alone: a tap on the bar, and a swipe that begins beside it, up to 72px
  // from the edge and level with the bar. It is listened for on the window and takes
  // nothing from the chart: that is the price scale, which is dragged up and down,
  // and this answers only to a touch going left, twice as far sideways as up or down.
  // A swipe from the bar itself still works where the edge is free (iPhone).
  useEffect(() => {
    if (open || tabHidden) return;
    let x0 = 0, y0 = 0, on = false;
    const start = (e: TouchEvent) => {
      const t = e.touches[0]; on = false;
      if (!t || e.touches.length > 1 || window.innerWidth >= 768) return;
      // Not through a dialog or sheet lying over the chart: only on the chart or the bar.
      const el = e.target as Element | null;
      if (!el?.closest?.('canvas, [data-context-swipe], .tv-lightweight-charts')) return;
      x0 = t.clientX; y0 = t.clientY;
      on = window.innerWidth - x0 <= 72 && Math.abs(y0 - window.innerHeight / 2) <= 48;
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0]; if (!on || !t) return;
      if (e.touches.length > 1) { on = false; return; }
      const dx = x0 - t.clientX, dy = Math.abs(t.clientY - y0);
      if (dy > 16 && dy > dx) { on = false; return; }           // the price scale is being dragged
      if (dx > 24 && dx > dy * 2) { on = false; setOpen(true); }
    };
    const end = () => { on = false; };
    const o = { passive: true, capture: true } as const;
    window.addEventListener('touchstart', start, o); window.addEventListener('touchmove', move, o);
    window.addEventListener('touchend', end, o); window.addEventListener('touchcancel', end, o);
    return () => {
      window.removeEventListener('touchstart', start, o); window.removeEventListener('touchmove', move, o);
      window.removeEventListener('touchend', end, o); window.removeEventListener('touchcancel', end, o);
    };
  }, [open, tabHidden]);
  // The slide-out covers the chart; tell the chart page so its jump-to-latest
  // bubble steps aside instead of floating over this panel.
  useEffect(() => {
    try { window.dispatchEvent(new CustomEvent('chart_overlay', { detail: { id: 'market-context', open } })); } catch (e) {}
  }, [open]);
  // ON A PHONE THE WAY IN IS THE GLOBE IN THE CHART'S HEADER (17 Nov 2026), not
  // the pull tab below — Martin had it moved to the top right, where search
  // used to be. The header's button (data-head="context" in AdvancedChart.tsx)
  // cannot reach this component's state, so it says so with an event.
  // THE PAGE BEHIND DOES NOT SCROLL WHILE IT IS OPEN (18 Nov 2026). Martin:
  // "avoid scrolling of the background screen when sidebar is on". The page is
  // held still (its scroll is switched off and put back as it was on closing),
  // the layer behind the list takes no dragging, and the list keeps its own
  // scrolling to itself at its ends (overscroll-contain on the wheel).
  useEffect(() => {
    if (!open) return;
    // The counted lock (see ONE LOCK, COUNTED in lib/scrollLock): it is let go, not "put back as it was".
    return lockPageScroll(true);
  }, [open]);
  useEffect(() => {
    const f = () => setOpen(true);
    window.addEventListener('market_context_open', f);
    return () => window.removeEventListener('market_context_open', f);
  }, []);
  // Which categories are hidden. Persisted so the sidebar opens how you left it.
  // It opens with Indian Indices folded and the rest open, every time (18 Nov
  // 2026; Martin: "by default collapse only the Indian market rather all other
  // headings when opening the sidebar"). A heading tapped while it is open
  // folds or unfolds until it is closed.
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ indian: true });
  useEffect(() => { if (open) setCollapsed({ indian: true }); }, [open]);
  const toggle = (k: string) =>
    setCollapsed((prev) => {
      const next = { ...prev, [k]: !prev[k] };
      try { localStorage.setItem("mc_collapsed", JSON.stringify(next)); } catch {}
      return next;
    });

  // Tap a row → open that market's chart from Zerodha data (11 Nov 2026). Which
  // rows have a Zerodha equivalent comes from /api/chart-ref (server/chart_ref.ts);
  // rows without one (FTSE 250, KOSPI, Brent) stay plain.
  const [, setLocation] = useLocation();
  const { data: refMap } = useQuery({
    queryKey: ["chart-ref-all"],
    queryFn: async () => { const r = await fetch("/api/chart-ref?key=_all"); if (!r.ok) throw new Error("chart-ref"); return r.json(); },
    enabled: open, staleTime: 6 * 3600e3, retry: 1,
  });
  const openChart = (m: Market) => {
    // GIFT NIFTY and US30 (the "Dow Fut" row) open the chart's own two
    // reference charts — they left the chart's index menu for this sidebar
    // (18 Nov 2026).
    const own = m.key === 'GIFT' ? 'GIFT' : m.key === 'DJI' ? 'US30' : null;
    if (own) {
      return () => {
        try {
          sessionStorage.setItem('indexChartOpen', own);
          sessionStorage.removeItem('refChartOpen');
          sessionStorage.removeItem('selectedInstrument');
        } catch (e) {}
        try { window.dispatchEvent(new CustomEvent('open-index-chart', { detail: own })); } catch (e) {}
        setOpen(false);
        if (!window.location.pathname.startsWith('/advanced-chart')) setLocation('/advanced-chart');
      };
    }
    const ref = refMap?.[m.key];
    if (!ref?.available) return undefined;
    return () => {
      const d = { token: ref.token, label: ref.label, kind: ref.kind, exchange: ref.exchange, tradingsymbol: ref.tradingsymbol };
      try {
        sessionStorage.setItem('refChart', JSON.stringify(d));
        sessionStorage.setItem('refChartOpen', '1');
        sessionStorage.removeItem('selectedInstrument');   // never reopen a stale option chart on top
      } catch (e) {}
      try { window.dispatchEvent(new CustomEvent('open-ref-chart', { detail: d })); } catch (e) {}
      setOpen(false);
      if (!window.location.pathname.startsWith('/advanced-chart')) setLocation('/advanced-chart');
    };
  };

  // THE LAST FIGURES ARE SHOWN AT ONCE (20 Nov 2026). Martin: "the list loads
  // freshly everytime I open it". After the app is opened again the list had
  // nothing until the first answer came back, which took up to seven seconds
  // (see THE SIDEBAR'S FIGURES ARE NEVER WAITED FOR in server.ts). The last
  // good answer is kept on the device and shown straight away — each row with
  // its own age, as always — while a fresh one is asked for at once.
  const { data } = useQuery({
    queryKey: ["market-context"],
    queryFn: async () => {
      const r = await fetch("/api/market-context");
      if (!r.ok) throw new Error("market-context fetch failed");
      const j = await r.json();
      if (j && j.success !== false) { try { localStorage.setItem("mc_last", JSON.stringify({ at: Date.now(), data: j })); } catch {} }
      return j;
    },
    initialData: () => { try { const v = JSON.parse(localStorage.getItem("mc_last") || "null"); return v && Date.now() - v.at < 24 * 3600e3 ? v.data : undefined; } catch { return undefined; } },
    initialDataUpdatedAt: () => { try { return JSON.parse(localStorage.getItem("mc_last") || "null")?.at ?? 0; } catch { return 0; } },
    refetchInterval: () => (document.visibilityState === "visible" ? 5000 : false),
    staleTime: 4000,
  });

  const indian: Market[] = data?.indian || [];
  const us: Market[] = data?.us || [];
  const uk: Market[] = data?.uk || [];
  const globalMkts: Market[] = data?.global || [];
  const usAsOf = us.find((m) => m.available && m.asOf)?.asOf;
  const ukAsOf = uk.find((m) => m.available && m.asOf)?.asOf;
  const globalAsOf = globalMkts.find((m) => m.available && m.asOf)?.asOf;
  const status: { indian?: boolean; us?: boolean; uk?: boolean } = data?.status || {};

  // Watch every row each poll and alert on a sharp move. Runs whether or not the
  // drawer is open, which is the point: these are markets Martin is not looking
  // at. India VIX is in the Indian list, so its session status is the Indian one;
  // global and commodity rows carry their own.
  useEffect(() => {
    if (!data) return;
    const now = Date.now();
    const rows: Array<{ m: Market; isOpen: boolean }> = [
      ...indian.map((m) => ({ m, isOpen: status.indian !== false })),
      ...us.map((m) => ({ m, isOpen: status.us !== false })),
      ...uk.map((m) => ({ m, isOpen: status.uk !== false })),
      ...globalMkts.map((m) => ({ m, isOpen: (m as any).open !== false })),
    ];
    for (const { m, isOpen } of rows) {
      if (!m.available || !(m.price! > 0)) continue;
      // Two shapes of move: a spike inside a minute, and the day's total. VIX
      // needs the second; an index spike needs the first.
      const hit = detectSuddenMove(m.key, m.label, m.price!, isOpen, now);
      const dayHit = hit ? null : detectDayMove(m.key, m.changePct, isOpen);
      if (!hit && dayHit === null) continue;
      if (MARKET_ALERTS_OFF) continue;               // ONLY TWO MARKET ALERTS (20 Nov 2026, see components/SetupAlerts)
      const pctMoved = hit ? hit.pct : (m.changePct as number);
      const dir = pctMoved >= 0 ? 'jumped' : 'dropped';
      const arrow = pctMoved >= 0 ? '▲' : '▼';
      const title = `${arrow} ${m.label} ${dir} ${Math.abs(pctMoved).toFixed(2)}%${hit ? '' : ' today'}`;
      const body = hit
        ? `${hit.from.toFixed(2)} → ${m.price!.toFixed(2)} in under a minute`
        : `now ${m.price!.toFixed(2)} · ${pctMoved >= 0 ? '+' : ''}${pctMoved.toFixed(2)}% on the day`;
      // 'divergence' + ephemeral: same class as the chart's level alerts, so it
      // expires with the session and never greets him as stale on a later launch.
      notificationService.add('divergence', title, body, { ephemeral: true, source: 'market-move', key: m.key });
      toast(title, { description: body });
    }
  }, [data]);

  // PORTALLED TO document.body. The pull tab and drawer are position:fixed with
  // z-9999, yet the chart's toolbar icons still painted over them — because
  // z-index only ranks siblings WITHIN a stacking context, and this component is
  // rendered inside the chart header, which carries z-30. Everything inside that
  // header is therefore capped at 30 relative to the rest of the page, however
  // large its own z-index. (The header's z-30 is mine, added so the full-width
  // title row paints over the option pane — so this is a regression I introduced.)
  //
  // A portal moves the markup to the end of body, outside every one of those
  // contexts, which is the only fix that does not involve trading one overlap
  // for another.
  return createPortal(
    <>
      {/* Pull tab on the right edge of the chart — desktop only; a phone has
          the globe in the chart's header instead (see above). */}
      {!open && !tabHidden && (
        <button
          onClick={() => setOpen(true)}
          title="Market context"
          data-context-tab=""
          className="max-md:hidden fixed top-1/2 -translate-y-1/2 right-0 z-[9997] bg-card border border-border border-r-0 rounded-l-lg px-1.5 py-3 text-slate-300 hover:text-foreground hover:bg-white/5 transition-colors flex flex-col items-center gap-1"
        >
          <Globe className="w-4 h-4" />
        </button>
      )}

      {/* A SWIPE FROM THE RIGHT EDGE OPENS IT ON A PHONE (18 Nov 2026). Martin:
          "remove the globe icon to display the side bar and instead make the
          side bar appear by swiping from the edge of the screen in the mobile
          app ... the swipe from the edge of the screen must be only in the chart
          screen. You can also keep a thin swipe identifier at the edge of the
          screen". This component is only on the chart screen, so the strip is
          too: 18px of the right edge, the middle half of the screen's height,
          with a thin bar at its middle to show it is there. The swipe itself is
          listened for above. Not while a sheet or a list is over the chart (tabHidden). */}
      {!open && !tabHidden && (
        <div data-context-swipe="" role="button" aria-label="Open market context"
          // Only the bar itself is the handle now, and it is wider (18 Nov 2026;
          // Martin: "increase the width of the sidebar accent bar at the screen edge
          // and make the side bar appear only when I swipe on that accent bar and
          // not on the entire screen edge"): the touch area is the bar's own
          // height, with a finger's width of room beside it.
          className="md:hidden fixed right-0 top-1/2 -translate-y-1/2 h-[88px] w-[24px] z-[45] flex items-center justify-end touch-none cursor-pointer"
          // A TAP OPENS IT TOO (30 Dec 2026): see THE BAR AND ANDROID'S BACK, above.
          onClick={() => setOpen(true)}>
          <span className="h-16 w-[8px] rounded-l-full bg-primary/80" />
        </div>
      )}

      {/* Tap-anywhere backdrop to dismiss (reliable close on mobile + desktop) */}
      {/* IT LEAVES WITH THE LIST, NOT BEFORE IT (18 Nov 2026). Martin: "The
          sidebar background disappears a lot quicker. Delay the background
          disappearing a little so that the side bar is completely closed". It
          was drawn only while `open`, so it was gone on the instant while the
          list took 300ms to slide away over a bare chart. It now fades over
          those same 300ms and is taken down when they are up; while fading it
          takes no touches, so the chart under it is live at once. */}
      {shade !== 'off' && (
        <div
          onClick={() => setOpen(false)}
          data-context-shade={shade}
          // On a desktop it is clear (see ON A DESKTOP IT IS A SIDEBAR, below):
          // it is still there to be clicked, which closes the list.
          className={`fixed inset-0 z-[9998] bg-background md:bg-transparent touch-none transition-opacity duration-300 ${shade === 'in' ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          onTouchMove={(e) => { e.stopPropagation(); }}
          aria-label="Close market context"
        />
      )}

      {/* Slide-out panel */}
      <div
        // A background of its own again, the theme's (18 Nov 2026; Martin: "add a
        // dark/light background to the side bar. Let's see how it looks"): the
        // page's own colour, dark or light, with a hairline down its edge. The
        // rest of the screen stays blurred behind it.
        // The same day: "Extant the dark background to the entire screen for
        // the sidebar" — the layer behind the list is that same colour, whole,
        // in place of the blur, and the hairline between the two is gone.
        data-context-panel=""
        className={`fixed top-0 right-0 h-full z-[9999] w-[340px] max-w-full bg-background transition-transform duration-300 flex flex-col ${open ? "translate-x-0" : "translate-x-full"}`}
      >
        {/* ON A DESKTOP IT IS A SIDEBAR, NOT A SCREEN (18 Nov 2026). Martin: "in
            the desktop version the full screen background in not required for
            the sidebar. Just keep the background as a sidebar but with a
            gradient fade on the chart". A phone is all sidebar, so there the
            whole screen takes its colour; on a desktop that blanked a chart
            1,000px wide to show a list 340px wide. There the layer behind is
            clear, the list keeps its own background, and this strip to its
            left carries that colour out over the chart and lets it go — so the
            chart runs into the sidebar instead of stopping at an edge. It is
            the panel's child, so it slides with it; it fades with it too, or it
            would stand at the screen's edge while the panel is put away. It
            takes no clicks: a click on the chart through it closes the list. */}
        <div data-context-fade="" aria-hidden="true"
          className={`hidden md:block pointer-events-none absolute right-full top-0 h-full w-[220px] transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0'}`}
          style={{ background: 'linear-gradient(to left, var(--background) 0%, color-mix(in srgb, var(--background) 72%, transparent) 30%, color-mix(in srgb, var(--background) 32%, transparent) 65%, transparent 100%)' }} />
        <div className="flex items-center justify-between px-3 py-3">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-primary" />
            <span className="font-bold text-foreground text-sm">Market Context</span>
          </div>
          <button
            onClick={() => setOpen(false)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-foreground/5 hover:bg-foreground/10 text-foreground/80 hover:text-foreground transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
            <span className="text-xs font-semibold">Close</span>
          </button>
        </div>

        <Wheel active={open} startKey="DJI_IDX">
          <WheelHeader
            title="Indian Indices"
            collapsed={!!collapsed.indian}
            onToggle={() => toggle("indian")}
            open={status.indian}
          />
          {!collapsed.indian && indian.map((m) => (
            <WheelRow key={m.key} m={m} onOpen={openChart(m)} />
          ))}

          <WheelHeader
            title="US Futures"
            collapsed={!!collapsed.us}
            onToggle={() => toggle("us")}
            open={status.us}
          />
          {/* "Loading…" was shown for an empty array forever, so a failed fetch and
              a slow one looked identical and the panel simply read nothing. If the
              server reported an error, say so instead. */}
          {!collapsed.us && us.length === 0 && (
            <div className="pl-3 pr-[78px] py-3 text-right text-xs text-slate-500">
              {data && (data as any).success === false
                ? <span className="text-primary/80 font-mono text-[10px]">server error: {String((data as any).error || 'unknown').slice(0, 90)}</span>
                : data ? 'no rows returned' : <LoadingBars variant="list" rows={3} className="text-left" />}
            </div>
          )}
          {!collapsed.us && us.map((m) => (
            <WheelRow key={m.key} m={m} onOpen={openChart(m)} />
          ))}
          {!collapsed.us && us.length > 0 && us.every((m) => !m.available) && (
            <div className="pl-3 pr-[78px] py-2 text-right text-[10px] text-slate-500 leading-relaxed">
              US data source unreachable from the server right now. Indian indices above are unaffected.
            </div>
          )}

          <WheelHeader
            title="UK Markets"
            collapsed={!!collapsed.uk}
            onToggle={() => toggle("uk")}
            open={status.uk}
          />
          {!collapsed.uk && uk.length === 0 && (
            <div className="pl-3 pr-[78px] py-3"><LoadingBars variant="list" rows={2} /></div>
          )}
          {!collapsed.uk && uk.map((m) => (
            <WheelRow key={m.key} m={m} onOpen={openChart(m)} />
          ))}
          {!collapsed.uk && uk.length > 0 && uk.every((m) => !m.available) && (
            <div className="pl-3 pr-[78px] py-2 text-right text-[10px] text-slate-500 leading-relaxed">
              UK data source unreachable from the server right now. Sections above are unaffected.
            </div>
          )}

          <WheelHeader
            title="Global & Commodities"
            collapsed={!!collapsed.global}
            onToggle={() => toggle("global")}
            open={globalMkts.length ? globalMkts.some((m) => m.open === true) : undefined}
          />
          {!collapsed.global && globalMkts.length === 0 && (
            <div className="pl-3 pr-[78px] py-3"><LoadingBars variant="list" rows={3} /></div>
          )}
          {!collapsed.global && globalMkts.map((m) => (
            <WheelRow key={m.key} m={m} onOpen={openChart(m)} />
          ))}
          {!collapsed.global && globalMkts.length > 0 && globalMkts.every((m) => !m.available) && (
            <div className="pl-3 pr-[78px] py-2 text-right text-[10px] text-slate-500 leading-relaxed">
              Global data source unreachable from the server right now. Sections above are unaffected.
            </div>
          )}
        </Wheel>

        {/* NO PANEL, NO FOOTNOTE (18 Nov 2026). Martin: "Remove the background color
            for the side bar and make the entire background (screen) blurred. Remove
            the chick of text at the bottom explaining things". The list floats
            over the whole screen, blurred and dimmed behind it. */}
      </div>
    </>,
    document.body
  );
}
