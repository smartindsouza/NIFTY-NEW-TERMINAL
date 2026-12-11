import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { motion, AnimatePresence } from 'motion/react';
import { Activity, CandlestickChart, CircleCheck, SkipBack, SkipForward } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTodayBias, isRecord, fmtLevel } from '../lib/bias';

// THE NIFTY WIDGET (11 Dec 2026). Martin sent a "UI/UX concept" picture of a
// music-player widget — a dark folder-tab card, a glowing neon time tab behind
// its top-right corner, a glassy card laid over the top with the lyric line lit
// between two faded ones, a title and a sub-line, a thin progress line with a
// dot, and back / play / next under it — and asked for "these design
// implemented in my app". It replaces the plain NIFTY 50 / spot hero on Home.
//
// The player's parts are given a market meaning rather than copied:
//   logo on the tab        → the index's name
//   glowing time tab       → IST clock; green while NSE is open, grey when shut
//   lit lyric line         → today's bias headline (or the live signal), with the
//                            trigger above it and the invalidation below, faded
//   album art              → today's price path, drawn from the chart's candles
//   title / artist         → price / change since the previous close
//   progress bar           → where the price sits in today's low → high
//   back / play / next     → previous index / open the chart / next index
// Nothing here is the brand in the picture: no logo, no name.
//
// IN THE APP'S OWN COLOURS (11 Dec 2026). Martin, next: "Use app accent colors".
// The surface is the card's, the badge, clock tab, buttons and range line are the
// theme's accent, and only the change figure is green or red, since that is
// data. The same shape is now every card's (.fcard in index.css).

type Row = { key: string; label: string; price?: number; change?: number; changePct?: number; high?: number | null; low?: number | null; available?: boolean };

const INDICES: { key: string; label: string }[] = [
  { key: 'NIFTY', label: 'NIFTY 50' },
  { key: 'BANKNIFTY', label: 'BANK NIFTY' },
  { key: 'FINNIFTY', label: 'FIN NIFTY' },
  { key: 'SENSEX', label: 'SENSEX' },
];

const inr = (x: number | null | undefined, d = 2) =>
  x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });

/** IST clock: "6:46" and "PM", plus whether NSE's regular session is on. */
function useIstClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);
  const d = new Date(now + 5.5 * 3600 * 1000);
  const h = d.getUTCHours(), m = d.getUTCMinutes(), day = d.getUTCDay();
  const mins = h * 60 + m;
  return {
    hm: `${h % 12 || 12}:${String(m).padStart(2, '0')}`,
    ampm: h < 12 ? 'AM' : 'PM',
    open: day >= 1 && day <= 5 && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30,
    istDate: d.toISOString().slice(0, 10),
  };
}

const candleMs = (c: any) => {
  const t = c?.time ?? c?.date;
  return typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(t);
};
const istDay = (ms: number) => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** NIFTY's day from the chart's candles: today's closes (for the picture), its
 *  low and high, and the last close of the day before (the previous close). */
function niftyDay(candles: any[] | undefined, spot: number) {
  if (!Array.isArray(candles) || !candles.length) return null;
  const lastDay = istDay(candleMs(candles[candles.length - 1]));
  const today = candles.filter((c) => istDay(candleMs(c)) === lastDay);
  const before = candles.filter((c) => istDay(candleMs(c)) < lastDay);
  if (!today.length) return null;
  const closes = today.map((c) => Number(c.close)).filter(Number.isFinite);
  const live = spot > 0 ? spot : closes[closes.length - 1];
  return {
    path: closes,
    high: Math.max(live, ...today.map((c) => Number(c.high)).filter(Number.isFinite)),
    low: Math.min(live, ...today.map((c) => Number(c.low)).filter(Number.isFinite)),
    prev: before.length ? Number(before[before.length - 1].close) : null,
  };
}

/** The "album art": today's price path in a small dark tile. */
function PathArt({ path, up }: { path: number[]; up: boolean }) {
  const W = 100, H = 100, pad = 10;
  const pts = useMemo(() => {
    if (path.length < 2) return '';
    const lo = Math.min(...path), hi = Math.max(...path), span = hi - lo || 1;
    return path.map((v, i) => `${(pad + (i / (path.length - 1)) * (W - 2 * pad)).toFixed(1)},${(H - pad - ((v - lo) / span) * (H - 2 * pad)).toFixed(1)}`).join(' ');
  }, [path]);
  return (
    <div className="index-widget-art relative size-[76px] md:size-[92px] shrink-0 rounded-2xl overflow-hidden">
      {pts ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="iw-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--iw-accent)" stopOpacity="0.35" />
              <stop offset="100%" stopColor="var(--iw-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <polygon points={`${pad},${H} ${pts} ${W - pad},${H}`} fill="url(#iw-fill)" />
          <polyline points={pts} fill="none" stroke="var(--iw-accent)" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <div className="absolute inset-0 grid place-items-center"><Activity className="size-7 text-[var(--iw-muted)]" /></div>
      )}
      <span className="absolute bottom-1.5 left-2 text-[8px] font-bold tracking-widest text-[var(--iw-muted)]">{up ? 'TODAY ▲' : 'TODAY ▼'}</span>
    </div>
  );
}

export function IndexWidget({ spot, candles, support, resistance, signal }: {
  spot: number; candles?: any[]; support?: number | null; resistance?: number | null; signal?: string | null;
}) {
  const [, navigate] = useLocation();
  const clock = useIstClock();
  const [idx, setIdx] = useState(0);
  const sel = INDICES[idx];

  // Same query (and figures) as the market sidebar, so the two never disagree.
  const { data: mc } = useQuery({
    queryKey: ['market-context'],
    queryFn: async () => { const r = await fetch('/api/market-context'); if (!r.ok) throw new Error('market-context fetch failed'); return r.json(); },
    refetchInterval: () => (document.visibilityState === 'visible' ? 5000 : false),
    staleTime: 4000,
  });
  const { data: bias } = useTodayBias();
  const note = isRecord(bias) && bias.status === 'ok' && bias.date === clock.istDate ? bias : null;

  const day = useMemo(() => niftyDay(candles, spot), [candles, spot]);

  // The figures of whichever index is showing.
  let price: number | null, change: number | null, pct: number | null, low: number | null, high: number | null;
  if (sel.key === 'NIFTY') {
    const prev = note?.levels?.prev_close ?? day?.prev ?? null;
    price = spot > 0 ? spot : null;
    change = price != null && prev ? price - prev : null;
    pct = change != null && prev ? (change / prev) * 100 : null;
    low = day?.low ?? null; high = day?.high ?? null;
  } else {
    const row: Row | undefined = (mc?.indian as Row[] | undefined)?.find((r) => r.key === sel.key);
    const ok = !!row?.available && Number(row?.price) > 0;
    price = ok ? Number(row!.price) : null;
    change = ok ? Number(row!.change) : null;
    pct = ok ? Number(row!.changePct) : null;
    low = ok && Number(row!.low) > 0 ? Number(row!.low) : null;
    high = ok && Number(row!.high) > 0 ? Number(row!.high) : null;
  }
  const tone = change == null || change === 0 ? 'flat' : change > 0 ? 'up' : 'down';
  const rangePos = price != null && low != null && high != null && high > low ? Math.max(0, Math.min(1, (price - low) / (high - low))) : null;

  // The three "lyric" lines: the level above, the call itself lit, the level below.
  // The morning note and the OI zones are NIFTY's: on another index the box
  // says only how that index is doing, never NIFTY's call under its name.
  const lines = sel.key !== 'NIFTY'
    ? {
        tag: 'TODAY',
        above: high != null ? `High ${inr(high, 0)}` : null,
        lit: pct == null ? 'No live price yet' : `${sel.label} ${pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat'} ${inr(Math.abs(pct), 2)}% on the day`,
        below: low != null ? `Low ${inr(low, 0)}` : null,
        checked: false,
      }
    : note
    ? {
        tag: "TODAY'S BIAS",
        above: note.levels?.trigger != null ? `Trigger ${fmtLevel(note.levels.trigger)}` : null,
        lit: note.headline || note.bias?.toUpperCase() || '—',
        below: note.levels?.invalidation != null ? `Invalidation ${fmtLevel(note.levels.invalidation)}` : null,
        checked: true,
      }
    : {
        tag: 'LIVE SIGNAL',
        above: resistance ? `Resistance ${inr(resistance, 0)}` : null,
        lit: signal || 'Waiting for the market…',
        below: support ? `Support ${inr(support, 0)}` : null,
        checked: false,
      };

  const step = (d: number) => setIdx((i) => (i + d + INDICES.length) % INDICES.length);

  return (
    <div className="index-widget w-full max-w-[560px] mx-auto select-none" data-tone={tone} data-open={clock.open ? '1' : '0'}>
      {/* THE TABS: the name on a folder tab at the left, the clock on a glowing
          tab at the right that tucks in behind the body's rounded corner. */}
      <div className="relative flex items-end h-[68px] md:h-[74px]">
        <div className="relative z-10 h-full bg-[var(--iw-surface)] rounded-t-[30px] px-6 md:px-7 flex items-center justify-center gap-2.5">
          <span className="grid place-items-center size-9 md:size-10 rounded-full bg-[var(--iw-accent)] text-[var(--iw-on-accent)] shadow-[0_0_18px_var(--iw-glow)]">
            <Activity className="size-5" strokeWidth={2.75} />
          </span>
          <motion.span key={sel.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}
            className="text-[22px] md:text-[26px] font-extrabold tracking-tight text-[var(--iw-accent)] whitespace-nowrap">
            {sel.label}
          </motion.span>
          {/* The tab's foot: its right side curves out into the body's top edge. */}
          <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28" className="absolute bottom-0 -right-[27px]">
            <path d="M0 0 A28 28 0 0 0 28 28 L0 28 Z" fill="var(--iw-surface)" />
          </svg>
        </div>
        <div className="ml-auto mr-6 md:mr-8 z-0 self-end -mb-6 h-[70px] md:h-[74px] pt-2 md:pt-2.5 px-6 rounded-t-[26px] bg-[var(--iw-clock)] shadow-[0_0_28px_var(--iw-clock-glow)] transition-colors duration-500 flex justify-center text-center">
          <span className="text-[19px] md:text-[21px] font-extrabold tabular-nums text-[var(--iw-on-clock)]">
            {clock.hm}<sup className="text-[10px] font-extrabold ml-0.5">{clock.ampm}</sup>
          </span>
          <span className="sr-only">{clock.open ? 'NSE open' : 'NSE closed'}</span>
        </div>
      </div>

      {/* THE BODY */}
      <div className="relative z-10 bg-[var(--iw-surface)] rounded-[34px] rounded-tl-none pb-6 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.45)]">
        {/* The glass card laid over the top, wider than the body by a little,
            as in the picture. */}
        <div className="fglass relative -mx-1.5 md:-mx-2 -translate-y-1 rounded-[26px] p-3 md:p-3.5 flex gap-3.5 md:gap-4">
          <PathArt path={sel.key === 'NIFTY' ? day?.path ?? [] : []} up={tone !== 'down'} />
          <div className="relative min-w-0 flex-1 py-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] md:text-sm font-extrabold tracking-wide text-[var(--iw-text)]">• {lines.tag}</span>
              {lines.checked && <CircleCheck className="size-5 shrink-0 text-[var(--iw-on-accent)] fill-[var(--iw-accent)]" strokeWidth={2.5} />}
            </div>
            <AnimatePresence initial={false}>
              <motion.div key={lines.lit} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, position: 'absolute' }} transition={{ duration: 0.3 }}
                className="mt-1.5 space-y-0.5 text-[13px] md:text-[15px] font-bold leading-snug">
                <p className="truncate text-[var(--iw-accent)] opacity-25 blur-[0.6px] [mask-image:linear-gradient(to_top,black,transparent)]">{lines.above ?? ' '}</p>
                <p className="line-clamp-2 text-[var(--iw-accent)]">{lines.lit}</p>
                <p className="truncate text-[var(--iw-accent)] opacity-25 blur-[0.6px] [mask-image:linear-gradient(to_bottom,black,transparent)]">{lines.below ?? ' '}</p>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Title / sub-line */}
        <div className="mt-3 px-6 md:px-8 text-center">
          <motion.p key={`${sel.key}-${price}`} initial={{ opacity: 0.55 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }}
            className="text-[26px] md:text-[30px] leading-tight font-extrabold tabular-nums text-[var(--iw-text)]">
            {inr(price)}
          </motion.p>
          <p className="mt-0.5 text-[15px] md:text-base font-medium tabular-nums text-[var(--iw-muted)]">
            {change == null ? (clock.open ? 'Waiting for the price…' : 'Market closed') : (
              <>
                <span className={cn('font-bold', change > 0 ? 'text-emerald-600 dark:text-emerald-400' : change < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--iw-muted)]')}>{change > 0 ? '+' : ''}{inr(change)} ({pct! > 0 ? '+' : ''}{inr(pct, 2)}%)</span>
                <span> · {clock.open ? 'since yesterday' : 'market closed'}</span>
              </>
            )}
          </p>
        </div>

        {/* Today's range: low at the left, high at the right, the dot is the price. */}
        <div className="mt-4 px-6 md:px-8">
          <div className="relative h-[5px] rounded-full bg-[var(--muted)]">
            {rangePos != null && (
              <>
                <motion.div className="absolute inset-y-0 left-0 rounded-full bg-[var(--iw-accent)]" animate={{ width: `${rangePos * 100}%` }} transition={{ type: 'spring', stiffness: 140, damping: 22 }} />
                <motion.div className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--iw-accent)] shadow-[0_0_10px_var(--iw-glow)]" animate={{ left: `${rangePos * 100}%` }} transition={{ type: 'spring', stiffness: 140, damping: 22 }} />
              </>
            )}
          </div>
          <div className="mt-1.5 flex justify-between text-[12px] md:text-[13px] font-medium tabular-nums text-[var(--iw-muted)]">
            <span>L {inr(low, 0)}</span>
            <span className="text-[10px] uppercase tracking-widest self-center opacity-70">Today's range</span>
            <span>H {inr(high, 0)}</span>
          </div>
        </div>

        {/* Back / chart / next */}
        <div className="mt-3 flex items-center justify-center gap-12 md:gap-16">
          <button type="button" aria-label="Previous index" onClick={() => step(-1)}
            className="grid place-items-center size-11 rounded-full text-[var(--iw-muted)] hover:text-[var(--iw-text)] hover:bg-[var(--muted)] active:scale-90 transition">
            <SkipBack className="size-6 fill-current" />
          </button>
          <button type="button" aria-label="Open the chart" onClick={() => navigate('/advanced-chart')}
            className="grid place-items-center size-14 rounded-full bg-[var(--iw-accent)] text-[var(--iw-on-accent)] shadow-[0_0_22px_var(--iw-glow)] hover:brightness-110 active:scale-90 transition">
            <CandlestickChart className="size-6" strokeWidth={2.5} />
          </button>
          <button type="button" aria-label="Next index" onClick={() => step(1)}
            className="grid place-items-center size-11 rounded-full text-[var(--iw-muted)] hover:text-[var(--iw-text)] hover:bg-[var(--muted)] active:scale-90 transition">
            <SkipForward className="size-6 fill-current" />
          </button>
        </div>
      </div>
    </div>
  );
}
