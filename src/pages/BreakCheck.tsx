import { FolderCard } from '@/components/ui/card';
import { LoadingBars } from '@/components/ui/loading-bars';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { ChevronsUpDown, BellRing, CalendarClock, Sigma, BookOpen } from 'lucide-react';

// BREAK CHECK (23 Dec 2026): the page of server/break_check.ts. Martin, offered an
// in-app check instead of more days of watching from the chat: "Ok build the 3 sign
// check". It shows what the server has on file and nothing else: every break of a
// 50-point NIFTY level with its three option signs, how each ended, and what a paper
// option buy would have made. There is deliberately no Buy and no Live switch on it.
// Five years of his option archive say a break by itself is a coin toss and that only
// the rare break with all three signs stood out, on too few cases and less so in
// 2026; the page exists to count that on days nobody has seen, before any money.
// Every figure from the five-year test is labelled as such, beside the live one.

const UP = 'text-emerald-600 dark:text-emerald-400', DOWN = 'text-rose-600 dark:text-rose-400';
const inr = (v: any, sign = true) => (v === null || v === undefined || isNaN(Number(v))) ? '—'
  : `${Number(v) < 0 ? '−' : sign && Number(v) > 0 ? '+' : ''}₹${Math.abs(Math.round(Number(v))).toLocaleString('en-IN')}`;
const clock = (ms?: number | null) => { if (!ms) return ''; const d = new Date(ms + 5.5 * 3600000), h = d.getUTCHours(), m = d.getUTCMinutes(); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const dayLabel = (d?: string | null) => { if (!d) return ''; const x = new Date(d + 'T00:00:00Z'); return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };
const pct = (v: number | null | undefined) => { if (v === null || v === undefined) return 'n/a'; const r = Math.round(v * 100); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`; };
const share = (a: number, b: number) => (a + b ? `${Math.round((a / (a + b)) * 100)}%` : '—');

function Tile({ k, v, sub, tone }: { k: string; v: string; sub: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/40 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{k}</div>
      <div className={cn('font-mono font-bold text-sm', tone)}>{v}</div>
      <div className="text-[10px] text-muted-foreground">{sub}</div>
    </div>
  );
}

/** One break: when, which level, how many signs, how it ended; under it the signs themselves and the paper result. */
function BreakRow({ r, withDay }: { r: any; withDay?: boolean }) {
  const up = r.side === 1;
  const end: [string, string] = r.follow === 'WENT ON' ? ['Went on', UP] : r.follow === 'REVERSED' ? ['Reversed', DOWN] : r.follow === 'FLAT' ? ['Flat', 'text-muted-foreground'] : ['Running', 'text-primary'];
  const on = (i: number) => (r.which || '---')[i] !== '-';
  const sign = (i: number, text: string) => <span className={on(i) ? 'text-foreground font-semibold' : undefined}>{text}</span>;
  return (
    <div data-break-row="" className="px-4 py-3">
      <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap text-xs">
        <span className="font-mono text-[11px] text-muted-foreground">{withDay ? `${dayLabel(r.day)}, ` : ''}{clock(r.t)}</span>
        <span className={cn('font-semibold', up ? UP : DOWN)}>{up ? '↑' : '↓'} {Number(r.level).toLocaleString('en-IN')}</span>
        <span className={cn('font-mono text-[11px]', r.signs === 3 ? 'text-primary font-bold' : 'text-muted-foreground')}>{r.signs} of 3</span>
        <span className={cn('ml-auto text-[11px] font-semibold', end[1])}>{end[0]}{r.follow && r.follow !== 'FLAT' && r.follow_mins ? ` in ${r.follow_mins} min` : ''}</span>
      </div>
      <div className="mt-3 flex items-baseline gap-x-3 gap-y-1 flex-wrap text-[11px] text-muted-foreground">
        <span>{sign(0, `Writers ${pct(r.run)}`)} · {sign(1, `volume ${r.burst === null || r.burst === undefined ? 'n/a' : `${Number(r.burst).toFixed(1)}×`}`)} · {sign(2, `other side ${pct(r.fresh)}`)}</span>
        <span className={cn('ml-auto font-mono', r.pnl_a === null || r.pnl_a === undefined ? undefined : r.pnl_a >= 0 ? UP : DOWN)}>
          {r.pnl_a !== null && r.pnl_a !== undefined ? `paper ${inr(r.pnl_a)}` : r.done ? 'no paper trade' : ''}
        </span>
      </div>
    </div>
  );
}

function stateLine(s: any): string {
  const err = s?.error ? ` The last read failed: ${s.error}.` : '';
  switch (s?.state) {
    case 'watching': return `Watching. Last check ${clock(s.lastScan)}.${err}`;
    case 'before': return 'Starts at 9:16 AM.';
    case 'closed-day': return 'Not a trading day.';
    case 'no-login': return 'Zerodha is not logged in today, so nothing is being read. It starts by itself once you log in and fills in the breaks it missed.';
    case 'not-zerodha': return 'Another broker is standing in for Zerodha and its data has no minute-by-minute open interest, so nothing is being read.';
    case 'closed': return `Market closed. Finishing today's breaks.${err}`;
    case 'done': return 'Market closed. Today\'s breaks are all scored.';
    default: return `Starting.${err}`;
  }
}

export default function BreakCheck() {
  const { data, isError } = useQuery({
    queryKey: ['break-check'],
    queryFn: async () => (await fetch('/api/break-check')).json(),
    refetchInterval: 30000,
  });
  const ready = !!data?.ok;
  const five = data?.fiveYears, rec = data?.record, three = rec?.three, all = rec?.all;
  const today: any[] = data?.today || [], threeRows: any[] = data?.three || [];
  const needed = 50;

  return (
    <div className="p-4 md:p-8 max-w-[900px] w-full mx-auto pb-32 min-h-screen space-y-4">
      <FolderCard title="Break Check" icon={<ChevronsUpDown className="w-4 h-4" />} chip="Paper only">
        <div className="px-4 pb-4 space-y-3">
          <p className="text-[11px] text-muted-foreground">
            Checks every break of a 50-point NIFTY level and its three option signs. It alerts you only when all three are there. It never places an order.
          </p>
          {ready ? <p className="text-xs">{stateLine(data.status)}</p>
            : <div className="text-xs text-muted-foreground">{isError || data?.error ? `Break Check is not answering${data?.error ? `: ${data.error}` : ''}.` : <LoadingBars variant="line" />}</div>}
        </div>
      </FolderCard>

      <FolderCard title="3-sign breaks" icon={<BellRing className="w-4 h-4" />} chip={ready ? `${three.breaks} so far` : undefined} chipTone={ready && three.breaks ? 'accent' : 'muted'}>
        {!ready ? <div className="px-4 pb-4"><LoadingBars variant="figures" rows={3} /></div> : (
          <>
            <div className="px-4 pb-4 space-y-5">
              <p className="text-[11px] text-muted-foreground">
                All three signs at one break. You get an alert for each and another when it has ended. In five years there were {five.three.breaks}:
                {' '}{five.three.wentOn} went on and {five.three.reversed} reversed. It has faded: in 2026, {five.three2026.wentOn} went on and {five.three2026.reversed} reversed.
              </p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
                <Tile k="Went on" v={three.wentOn + three.reversed ? `${three.wentOn} of ${three.wentOn + three.reversed}` : '—'} sub={`5 years: ${five.three.wentOn} of ${five.three.wentOn + five.three.reversed}`} />
                <Tile k="Flat" v={String(three.flat)} sub={`5 years: ${five.three.flat} of ${five.three.breaks}`} />
                <Tile k="Paper, per trade" v={inr(three.exitA)} tone={three.exitA === null ? undefined : three.exitA >= 0 ? UP : DOWN} sub={`5 years: ${inr(five.three.exitA)}`} />
                <Tile k="Paper, total" v={three.trades ? inr(three.exitATotal) : '—'} tone={!three.trades ? undefined : three.exitATotal >= 0 ? UP : DOWN} sub={`${three.trades} trade${three.trades === 1 ? '' : 's'}, after costs`} />
              </div>
              <div>
                <div className="h-1.5 rounded-full bg-muted/60 overflow-hidden"><div className="h-full bg-primary" style={{ width: `${Math.min(100, (three.breaks / needed) * 100)}%` }} /></div>
                <p className="text-[11px] text-muted-foreground mt-3">
                  {three.breaks} of about {needed} needed before this record says anything. They come about twice a month, so a good or bad run until then is just a run.
                </p>
              </div>
            </div>
            {threeRows.length > 0 && <div className="divide-y divide-border/50 border-t border-border/50 pb-1.5">{threeRows.map((r) => <BreakRow key={r.id} r={r} withDay />)}</div>}
          </>
        )}
      </FolderCard>

      <FolderCard title="Today's breaks" icon={<CalendarClock className="w-4 h-4" />} chip={ready ? `${today.length} so far` : undefined} chipTone="muted">
        {!ready ? <div className="px-4 pb-4"><LoadingBars variant="list" rows={4} /></div>
          : today.length === 0 ? <p className="px-4 pb-4 text-xs text-muted-foreground">{data.status?.state === 'watching' ? 'No break yet today.' : 'Nothing on file for today.'}</p>
            : <div className="divide-y divide-border/50 pb-1.5">{today.map((r) => <BreakRow key={r.id} r={r} />)}</div>}
      </FolderCard>

      <FolderCard title="Every break" icon={<Sigma className="w-4 h-4" />} chip={ready && data.since ? `since ${dayLabel(data.since)}` : undefined} chipTone="muted">
        {!ready ? <div className="px-4 pb-4"><LoadingBars variant="figures" rows={3} /></div> : (
          <div className="px-4 pb-4 space-y-5">
            <p className="text-[11px] text-muted-foreground">
              The yardstick. Five years say a break by itself is a coin toss and loses after costs, so this should stay near half.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
              <Tile k="Breaks" v={all.breaks.toLocaleString('en-IN')} sub={`${data.days} day${data.days === 1 ? '' : 's'} · 5 years: ${five.breaks.toLocaleString('en-IN')}`} />
              <Tile k="Went on" v={share(all.wentOn, all.reversed)} sub={`${all.wentOn} of ${all.wentOn + all.reversed} · 5 years: ${five.wentOnPct}%`} />
              <Tile k="Paper, per trade" v={inr(all.exitA)} tone={all.exitA === null ? undefined : all.exitA >= 0 ? UP : DOWN} sub={`5 years: ${inr(five.perTrade)}`} />
              <Tile k="Flat" v={String(all.flat)} sub="neither way in 30 min" />
            </div>
          </div>
        )}
      </FolderCard>

      <FolderCard title="The three signs" icon={<BookOpen className="w-4 h-4" />}>
        <div className="px-4 pb-4 space-y-4 text-[11px] text-muted-foreground">
          <p>A break is a 1-minute close more than 1 point past a 50-point level, when none of the last 10 closes was past it. The signs are read from the two options at that strike, as that minute closes. Zerodha's candle for a minute becomes final about 30 seconds after it ends, so a break appears here, and a 3-sign alert is sent, about 40 seconds after its candle.</p>
          <p><span className="text-foreground font-semibold">Writers run.</span> The option writers defending the level cut 5% or more of their open interest in 5 minutes: call writers for a break up, put writers for a break down.</p>
          <p><span className="text-foreground font-semibold">Volume bursts.</span> Calls and puts traded at that strike in the break minute are 3 times the average of the 5 minutes before.</p>
          <p><span className="text-foreground font-semibold">The other side adds.</span> The other side's open interest at that strike is up 5% or more in 5 minutes.</p>
          <p><span className="text-foreground font-semibold">Went on</span> means 20 points further from the break's close before 20 points back, within 30 minutes. The paper trade buys the at-the-money option at the next minute's open, one lot, and sells it 25 points beyond the level, 10 points back through it, or after 30 minutes, with ₹0.50 slippage each way and ₹55 charges.</p>
        </div>
      </FolderCard>
    </div>
  );
}
