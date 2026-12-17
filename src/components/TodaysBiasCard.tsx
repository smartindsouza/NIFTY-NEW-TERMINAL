import { useState } from 'react';
import { LoadingBars } from '@/components/ui/loading-bars';
import { Compass, ChevronDown, TrendingUp, TrendingDown, MoveHorizontal, Bell, BellRing, BellOff, TriangleAlert, History, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { FolderCard } from '@/components/ui/card';
import { UpdatePill } from './UpdatePill';
import { cn } from '@/lib/utils';
import { useTodayBias, useBiasHistory, useBiasScorecard, useBiasAi, biasAuthor, isRecord, istToday, hhmmIST, time12IST, fmtLevel, type BiasRecord, type BiasRead, type BiasAiId } from '../lib/bias';

// "Today's Bias" — the morning note posted by the scheduled task at ~09:33 IST.
// Top of the Home screen, collapsible. Display only: it never trades.

const TONE: Record<BiasRead, { word: string; Icon: any; pill: string; border: string; text: string; tint: string }> = {
  bullish: { word: 'BULLISH', Icon: TrendingUp, pill: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
    border: 'border-l-emerald-500', text: 'text-emerald-700 dark:text-emerald-300', tint: 'from-emerald-500/10' },
  bearish: { word: 'BEARISH', Icon: TrendingDown, pill: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40',
    border: 'border-l-rose-500', text: 'text-rose-700 dark:text-rose-300', tint: 'from-rose-500/10' },
  neutral: { word: 'NEUTRAL', Icon: MoveHorizontal, pill: 'bg-primary/15 text-primary dark:text-primary border-primary/40',
    border: 'border-l-primary', text: 'text-primary dark:text-primary', tint: 'from-primary/10' },
};
const CHIP: Record<BiasRead, string> = {
  bullish: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  bearish: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  neutral: 'bg-muted text-muted-foreground border-border',
};

const dayLabel = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isNaN(t) ? d : new Date(t).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short' });
};

function Level({ label, value, tone }: { label: string; value: number | null | undefined; tone?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/40 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">{label}</div>
      <div className={cn('text-sm font-mono font-semibold tabular-nums truncate', tone)}>{fmtLevel(value)}</div>
    </div>
  );
}

const UP = 'text-emerald-700 dark:text-emerald-300', DOWN = 'text-rose-700 dark:text-rose-300';
const signTone = (x: number | null | undefined) => (x == null || x === 0 ? '' : x > 0 ? UP : DOWN);
const signed = (x: number | null | undefined, digits = 0) => (x == null ? '—' : `${x > 0 ? '+' : ''}${x.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);

/** OVERNIGHT CUES (11 Dec 2026). Martin: "Can you use the gift nifty and us
 *  market cues to the morning bias". The note always read them, but only the Dow
 *  had a line of its own, inside "Full note". This puts GIFT NIFTY, the US close
 *  and Asia on the card itself, green up / red down, with one plain sentence on
 *  whether NIFTY opened in line with GIFT — the part of the cue that still
 *  matters at 09:32, since by then the gap itself has already happened. Every
 *  figure comes from the server's snapshot, not from the note's text. */
export function cueVerdict(giftPts: number | null | undefined, gapPts: number | null | undefined): string | null {
  if (giftPts == null || gapPts == null) return null;
  const d = gapPts - giftPts;
  if (Math.abs(d) <= 20) return 'NIFTY opened in line with GIFT.';
  return d < 0 ? `NIFTY opened ${Math.round(-d)} pts weaker than GIFT said — sellers early.` : `NIFTY opened ${Math.round(d)} pts stronger than GIFT said — buyers early.`;
}
function OvernightCues({ c }: { c: NonNullable<BiasRecord['cues']> }) {
  const g = c.gift, n = c.nifty;
  const verdict = cueVerdict(g?.change_pts, n?.gap_pts);
  const groups: ['US' | 'Asia', string][] = [['US', 'US, last night'], ['Asia', 'Asia, this morning']];
  return (
    <div data-bias-cues="" className="space-y-5">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Overnight cues</div>
      {g && (
        <div className="rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs space-y-0.5">
          <div>
            <span className="font-semibold">GIFT NIFTY</span>{' '}
            <span className={cn('font-mono font-semibold tabular-nums', signTone(g.change_pts))}>{signed(g.change_pts)} pts</span>
            {g.change_pct != null && <span className={cn('font-mono tabular-nums', signTone(g.change_pct))}> ({signed(g.change_pct, 2)}%)</span>}
            <span className="text-muted-foreground"> since yesterday's close{g.at_time ? `, to ${time12IST(g.at_time)}` : ''}</span>
          </div>
          {n?.gap_pts != null && (
            <div className="text-muted-foreground">
              NIFTY opened <span className={cn('font-mono font-semibold tabular-nums', signTone(n.gap_pts))}>{signed(n.gap_pts)} pts</span>
              {verdict ? ` · ${verdict}` : ''}
            </div>
          )}
          {g.overnight_low != null && g.overnight_high != null && (
            <div className="text-muted-foreground">Overnight range {fmtLevel(g.overnight_low)} – {fmtLevel(g.overnight_high)}</div>
          )}
        </div>
      )}
      {groups.map(([region, title]) => {
        const ms = c.markets.filter((m) => m.region === region);
        if (!ms.some((m) => m.change_pct != null)) return null;
        return (
          <div key={region}>
            <div className="text-[10px] text-muted-foreground mb-3">{title}</div>
            <div className="grid grid-cols-3 gap-5">
              {ms.map((m) => (
                <div key={m.key} className="min-w-0 rounded-lg bg-muted/40 px-2.5 py-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">{m.label}</div>
                  <div className={cn('text-sm font-mono font-semibold tabular-nums truncate', signTone(m.change_pct))}>{m.change_pct == null ? '—' : `${signed(m.change_pct, 2)}%`}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NotifyButton() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [perm, setPerm] = useState<string>(() => (supported ? Notification.permission : 'unsupported'));
  if (!supported) return null;
  if (perm === 'granted') return <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><BellRing size={12} /> Browser alerts on</span>;
  if (perm === 'denied') return <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" title="Allow notifications for this site in the browser settings"><BellOff size={12} /> Browser alerts blocked</span>;
  return (
    <button
      onClick={async (e) => { e.stopPropagation(); try { setPerm(await Notification.requestPermission()); } catch (err) {} }}
      className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 h-7 rounded-md border border-border bg-card hover:bg-muted transition-colors">
      <Bell size={12} /> Enable browser alerts
    </button>
  );
}

function PastBiasesList() {
  const { data, isLoading } = useBiasHistory(true, 30);
  const rows = data?.records || [];
  return (
    <div className="rounded-lg border border-border divide-y divide-border/60 max-h-72 overflow-y-auto">
      {isLoading && <LoadingBars variant="list" rows={3} className="px-3 py-2" />}
      {!isLoading && rows.length === 0 && <div className="px-3 py-2 text-xs text-muted-foreground">No biases recorded yet.</div>}
      {rows.map((r) => (
        <div key={r.date} className="flex items-center gap-2 px-3 py-2 text-xs">
          <span className="w-[86px] shrink-0 font-mono text-muted-foreground">{dayLabel(r.date)}</span>
          {r.status === 'ok' && r.bias
            ? <span className={cn('shrink-0 w-[64px] text-center px-1.5 py-0.5 rounded border text-[10px] font-bold', TONE[r.bias].pill)}>{TONE[r.bias].word}</span>
            : <span className="shrink-0 w-[64px] text-center px-1.5 py-0.5 rounded border border-border text-[10px] font-bold text-muted-foreground">{r.status === 'no_session' ? 'NO SESSION' : 'ERROR'}</span>}
          {/* ON A PHONE THE ROW IS DATE, CALL, WHO WROTE IT AND HOW IT WENT
              (16 Dec 2026). With the author and the score added for the
              ChatGPT test, a 430px row had room for one letter of the
              headline and a reversed day ran off the edge, so the confidence
              word and the headline are kept for wider screens. */}
          <span className="max-sm:hidden shrink-0 w-[64px] text-muted-foreground capitalize">{r.confidence ?? '—'}</span>
          <span className="max-sm:hidden min-w-0 flex-1 truncate" title={r.headline}>{r.headline}</span>
          <span className="sm:hidden flex-1" />
          {r.reversal?.to && <span className="shrink-0 text-[10px] font-semibold text-muted-foreground" title={`Reversed at ${time12IST(r.reversal.at)}`}>→ {r.reversal.to}</span>}
          {r.status === 'ok' && <span className="shrink-0 text-[10px] text-muted-foreground">{biasAuthor(r.model) === 'ChatGPT' ? 'GPT' : biasAuthor(r.model)}</span>}
          {r.outcome && (
            <span title={r.outcome_note || undefined}
              className={cn('shrink-0 text-[10px] font-semibold', r.outcome === 'right' ? UP : r.outcome === 'wrong' ? DOWN : 'text-muted-foreground')}>
              {r.outcome === 'right' ? 'Right' : r.outcome === 'wrong' ? 'Wrong' : r.outcome === 'neutral' ? '—' : r.outcome}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** WHICH AI WRITES THE BIAS (16 Dec 2026). Martin: "I need an option to switch
 *  between models such as Claude/ChatGPt/ Gemini myself from today's bias
 *  card. The same model must be used in the bias button in the chart screen
 *  as well", and "Add KIMI AI to the list as well". One setting on the server
 *  (server/bias_ai.ts), so the 9:32 note, this card's refresh and the chart's
 *  bias button all follow it. A dropdown, as every choice inside a card is;
 *  the app's own list opens from it (src/lib/neuSelect.ts). An AI whose key
 *  is not on the server can still be picked: the line under the row says that
 *  Claude answers until the key is added, and which key that is. */
function AiPicker() {
  const qc = useQueryClient();
  const { data } = useBiasAi(true);
  const [saving, setSaving] = useState(false);
  if (!data?.options?.length) return null;
  const chosen = data.options.find((o) => o.id === data.chosen);
  const standIn = data.effective !== data.chosen ? data.options.find((o) => o.id === data.effective) : null;
  const pick = async (ai: BiasAiId) => {
    if (saving || ai === data.chosen) return;
    setSaving(true);
    try {
      const r = await fetch('/api/bias/ai', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ai }) });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) toast.error(`Could not switch: ${j.error || `the server answered ${r.status}`}`);
      else {
        qc.setQueryData(['bias-ai'], { chosen: j.chosen, effective: j.effective, options: j.options });
        const o = j.options.find((x: any) => x.id === ai);
        toast.success(o?.ready ? `${o.label} writes the bias from the next run.` : `${o?.label} is chosen. It needs its key on the server first.`);
      }
    } catch (e) { toast.error('Could not switch: no connection to the terminal.'); }
    setSaving(false);
  };
  return (
    <div data-bias-ai="" className="space-y-3">
      <label className="flex items-center gap-3">
        <span className="min-w-0 flex-1 text-xs font-semibold">Bias written by</span>
        <select value={data.chosen} disabled={saving} onChange={(e) => { void pick(e.target.value as BiasAiId); }}
          aria-label="Which AI writes the bias" className="shrink-0 w-[172px] text-xs font-semibold">
          {data.options.map((o) => <option key={o.id} value={o.id}>{o.label}{o.ready ? '' : ' · no key'}</option>)}
        </select>
      </label>
      <div className="text-[10px] text-muted-foreground">
        {standIn
          ? `${chosen?.label} has no key on the server yet (${chosen?.key_name} in Railway), so ${standIn.label} writes until it is added.`
          : 'Used for the 9:32 note, the refresh button here and the bias button on the chart.'}
      </div>
    </div>
  );
}

/** TRACK RECORD (16 Dec 2026). Martin: "I would like to change the morning
 *  bias to chat gpt first and check its accuracy." Each AI's morning calls,
 *  scored by the server after the close: NIFTY at about 9:45 AM (when the note
 *  could first be acted on) against the day's close. Neutral calls are left
 *  out of the count; "pts" is what following every call to the close made. */
function TrackRecord({ today }: { today: BiasRecord | null }) {
  const { data } = useBiasScorecard(true);
  const rows = (data?.authors || []).filter((a) => a.notes > 0);
  if (!rows.length) return null;
  const by = today && today.status === 'ok' ? biasAuthor(today.model) : null;
  return (
    <div data-bias-score="" className="space-y-5">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        Track record{by ? <span className="font-medium normal-case tracking-normal"> · today's note by {by}</span> : null}
      </div>
      {rows.map((a) => (
        <div key={a.author} className="flex items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
          <span className="shrink-0 w-[62px] font-semibold">{a.author}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {a.calls
              ? <><span className="font-mono font-semibold tabular-nums text-foreground">{a.right} of {a.calls}</span> right{a.hit_pct != null ? ` (${a.hit_pct}%)` : ''}</>
              : 'No calls scored yet'}
            {a.unscored > 0 ? ` · ${a.unscored} to score` : ''}
          </span>
          {a.calls > 0 && <span className={cn('shrink-0 font-mono font-semibold tabular-nums', signTone(a.pts))}>{signed(a.pts)} pts</span>}
        </div>
      ))}
      <div className="text-[10px] text-muted-foreground">NIFTY at about 9:45 AM against the close. Neutral days are not counted.</div>
    </div>
  );
}

function Details({ r }: { r: BiasRecord }) {
  const L = r.levels || {};
  const us = r.us30;
  const extra: [string, number | null | undefined][] = [
    ['1st candle H', L.first_candle_high], ['1st candle L', L.first_candle_low],
    ['Prev high', L.prev_high], ['Prev low', L.prev_low], ['Prev close', L.prev_close],
    ['CPR pivot', L.cpr_pivot], ['CPR TC', L.cpr_tc], ['CPR BC', L.cpr_bc],
  ];
  return (
    <div className="space-y-5">
      {r.summary && <p className="text-sm leading-relaxed whitespace-pre-line text-foreground/90">{r.summary}</p>}
      {r.factors?.some((f) => f.note) && (
        <ul className="space-y-1">
          {r.factors.filter((f) => f.note).map((f, i) => (
            <li key={i} className="text-xs text-muted-foreground"><span className={cn('font-semibold', f.read === 'neutral' ? 'text-foreground/80' : TONE[f.read].text)}>{f.name}:</span> {f.note}</li>
          ))}
        </ul>
      )}
      {us && (
        <div className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground/80">US30</span>{' '}
          {fmtLevel(us.close)}
          {us.change_pts !== null && us.change_pts !== undefined && (
            <span className={cn('ml-1 font-mono', us.change_pts > 0 ? 'text-emerald-600 dark:text-emerald-400' : us.change_pts < 0 ? 'text-rose-600 dark:text-rose-400' : '')}>
              {us.change_pts > 0 ? '+' : ''}{fmtLevel(us.change_pts)}{us.change_pct !== null && us.change_pct !== undefined ? ` (${us.change_pct > 0 ? '+' : ''}${us.change_pct.toFixed(2)}%)` : ''}
            </span>
          )}
          {us.driver && <span> — {us.driver}</span>}
        </div>
      )}
      {r.gap && (r.gap.actual_open_pts !== null || r.gap.gift_implied_pts !== null) && (
        <div className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground/80">Gap</span> opened {fmtLevel(r.gap.actual_open_pts)} pts vs GIFT-implied {fmtLevel(r.gap.gift_implied_pts)} pts
        </div>
      )}
      {extra.some(([, v]) => v !== null && v !== undefined) && (
        <div className="grid grid-cols-3 md:grid-cols-8 gap-5">
          {extra.map(([k, v]) => <Level key={k} label={k} value={v} />)}
        </div>
      )}
      {r.generated_at && <div className="text-[10px] text-muted-foreground">Written by {biasAuthor(r.model)} at {hhmmIST(r.generated_at)} IST · received {hhmmIST(r.received_at)} IST</div>}
    </div>
  );
}

export function TodaysBiasCard() {
  const { data, isLoading, isError } = useTodayBias();
  // CLOSED EVERY TIME THE SCREEN OPENS (12 Dec 2026). Martin: "keep the
  // today's bias card closed by default and even if opened let it close when
  // move to a different screen". It used to remember open/closed in
  // localStorage, so once opened it stayed open on every later visit. The
  // state now lives only as long as this card is mounted: leaving Home
  // unmounts it, and coming back starts it closed.
  const [collapsed, setCollapsed] = useState(true);
  const [showDetails, setShowDetails] = useState(false);
  const [histOpen, setHistOpen] = useState(false);

  // RUN IT NOW (16 Dec 2026). Martin, with the card reading "Bias note
  // couldn't run — terminal's Zerodha (Kite) login not ready for today": "I
  // need a refresh button so that I can run it now." The note is written once
  // by the 09:33 scheduled task; if he had not logged in by then the card kept
  // the failure all day. The button asks the server for a fresh read (the same
  // one the chart's Check bias button makes, 10 to 20 seconds) and has it kept
  // as today's note, so this card, the alert and the history all take it.
  const qc = useQueryClient();
  const [running, setRunning] = useState(false);
  const runNow = async () => {
    if (running) return;
    setRunning(true);
    try {
      // The server asks the AI chosen below (16 Dec 2026, see AiPicker) and
      // keeps its answer as today's note.
      const r = await fetch('/api/bias/morning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      let j: any = await r.json().catch(() => ({}));
      const author: string = j.author || 'The AI';
      if (j.note) j = { ...j.note, stored: j.stored, error: j.error ?? j.note.error };
      if (!r.ok || j.status === 'error') {
        const why = String(j.error || `the server answered ${r.status}`);
        toast.error(/kite session|access token/i.test(why) ? 'Bias could not run: log in to Zerodha first, then tap refresh again.' : `Bias could not run: ${why}`);
      } else if (j.status === 'no_session') {
        toast.message('No NIFTY candles yet today: the market is closed or has not opened.');
      } else if (j.stored && j.stored.ok === false) {
        toast.error(`Bias was read but could not be kept: ${(j.stored.errors || []).join('; ')}`);
      } else {
        await qc.invalidateQueries({ queryKey: ['bias-today'] });
        qc.invalidateQueries({ queryKey: ['bias-history'] });
        qc.invalidateQueries({ queryKey: ['bias-scorecard'] });
        toast.success(`Today's bias is updated, by ${author}.`);
      }
    } catch (e) {
      toast.error('Bias could not run: no connection to the terminal.');
    }
    setRunning(false);
  };

  const rec = isRecord(data) ? data : null;
  const today = istToday();
  const stale = !!rec && rec.date !== today;
  const live = !!rec && !stale && rec.status === 'ok' && !!rec.bias;
  const warn = !!rec && !stale && rec.status !== 'ok';
  // THE CARD SHOWS WHAT THE BIAS IS NOW (19 Nov 2026). Martin: "The bias card
  // on the homepage still shows bearish can you make it update the bias when
  // it gets a signal of reversal". When the server has recorded a reversal
  // (a 15-min NIFTY candle closed beyond the note's own invalidation level —
  // see server/bias.ts), the badge, the colour and the line beside it are the
  // side it reversed TO, with when and on what; the morning's note stays under
  // it, marked as the morning's.
  const rev = live && rec!.reversal && rec!.reversal.to ? rec!.reversal : null;
  const tone = live ? TONE[rev ? rev.to : rec!.bias!] : null;

  // Header line, whatever the state.
  let title: React.ReactNode, sub: React.ReactNode = null;
  if (isLoading) title = <LoadingBars variant="line" label="Loading today's bias" />;
  else if (isError) title = <span className="text-muted-foreground">Bias unavailable — could not reach the terminal.</span>;
  else if (!rec) title = <span className="text-muted-foreground">Awaiting 9:32 bias…</span>;
  else if (rev) title = <span data-bias-reversed="" className="font-semibold">Reversed to {rev.to} — NIFTY's 15-min candle closed {fmtLevel(rev.close)}, {rev.to === 'bullish' ? 'above' : 'below'} the morning's invalidation level {fmtLevel(rev.level)}.</span>;
  else title = <span className={cn('font-semibold', (stale || warn) && 'text-muted-foreground')}>{rec.headline}</span>;

  // On the accent tab, in the tab's own white. A span with role=button like
  // before: the tab is not a button, but keeping one element type keeps the
  // keyboard handling the same.
  const refreshBtn = (
    <span role="button" tabIndex={0} data-bias-run="" aria-label="Run today's bias now" title="Run today's bias now" aria-busy={running}
      onClick={(e) => { e.stopPropagation(); void runNow(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); void runNow(); } }}
      className={cn('shrink-0 -m-1.5 p-1.5 inline-flex items-center justify-center cursor-pointer active:opacity-60', running && 'pointer-events-none')}>
      <RefreshCw size={13} strokeWidth={2.4} className={running ? 'animate-spin' : undefined} />
    </span>
  );
  return (
    <>
    {/* THE UPDATE PILL STANDS ABOVE THE CARD, AT THE RIGHT (15 Dec 2026).
        Martin, with Home's cards: "The today's bias tab is too wide compared
        to other cards tabs ... Also there's no space for the update button to
        sit at the top right corner." The pill was the card's topRight, in the
        row with its two tabs. When it was put there (12 Dec) the card had no
        accent tab and the row had room; since the card carries BULLISH /
        BEARISH there, the pill took its width from the title tab ("Today's
        bias" cut to "Tod...") and, even while hidden, its empty slot pushed
        the accent tab out to the card's edge. Now it is a line of its own
        above the card, at the top right of the screen, drawn only while a
        newer build is out (empty:hidden: with no pill the line takes no room
        and no gap), and the card's tabs are the same as every other card's. */}
    <div data-update-row="" className="flex justify-end -mb-1 empty:hidden"><UpdatePill /></div>
    {/* A FOLDER CARD (11 Dec 2026), like every card now: "Today's bias" on the
        tab, the call (BULLISH / BEARISH / NEUTRAL) on the glowing chip behind
        the corner, green / red / the accent. The coloured left edge and the tint
        it used to have are gone with the old shape. */}
    <FolderCard
      data-testid="todays-bias"
      // THE TIME ON THE TITLE TAB (16 Dec 2026). Martin: "Move the time below
      // the bias text beside the today's bias title tab. Remove the arrow to
      // expand and hide and decrease the card height". It had a line of its own
      // under the headline, with the open / close arrow; the whole headline
      // still opens and closes the card, so the arrow went, and with it the
      // line, and the closed card is one line of text under its tabs.
      // THE REVERSAL TIME ON THE TAB (17 Dec 2026). Martin: "change the time to
      // the reversed time instead of showing it in the text". On a reversed day
      // the tab shows when it reversed, and the line under it no longer says
      // "at 11:00 AM"; the morning note's own time stays in its box below.
      // THE REVERSED BADGE ON THE TAB, UNDER THE TITLE (17 Dec 2026). Martin,
      // with v755's badge at the top of the body: "I want the reversed badge
      // exactly below the title in the top tab. Not inside the card". On a
      // reversed day the tab holds two lines, the title row (icon, name, time)
      // and the badge under it, left-aligned with the icon; the pair is centred
      // in the 64px of tab above the body, about 12px clear of it. The icon
      // moves into the title row so it stays beside the name, not between the
      // two lines.
      // THE TITLE STAYS LOW (17 Dec 2026). Martin, with v758: "Bring the
      // today's bias title text slightly down. Due to the reversed badge below
      // it, it has moved upward". Centring the pair lifted the title about 9px.
      // The pair now starts 14px down with 2px between its lines and a 15px
      // badge, so the title sits about 2px above where it is on other days and
      // the badge ends about 6px clear of the body. (A transform would be cut:
      // the tab's span hides what overflows it.)
      title={rec && !stale
        ? (() => {
            const nameTime = <span data-bias-time-tab="" className="inline-flex items-baseline gap-2 min-w-0"><span className="truncate">Today's bias</span><span className="shrink-0 text-[11px] font-mono font-medium text-muted-foreground" title={rev ? `Reversed at ${time12IST(rev.at)}` : `Received ${rec.received_at}`}>{hhmmIST(rev ? rev.at : rec.received_at)}</span></span>;
            if (!rev) return nameTime;
            return (
              <span data-bias-tab-stack="" className="flex flex-col items-start gap-0.5 pt-[14px] min-w-0">
                <span className="inline-flex items-center gap-2 min-w-0 leading-5"><Compass size={15} />{nameTime}</span>
                <span data-bias-reversed-badge="" className="shrink-0 px-1.5 py-[2px] rounded border border-border text-[9px] leading-none font-bold uppercase tracking-wide text-muted-foreground">Reversed</span>
              </span>
            );
          })()
        : "Today's bias"}
      icon={rev ? undefined : <Compass size={15} />}
      // REFRESH ON THE TAB, BEFORE THE WORD (16 Dec 2026). Martin: "Move the
      // refresh button before the Neutral text instead of the already existing
      // icon". It sat in the headline's row with the time and the arrow, which
      // kept the headline to about half the card's width. The arrows (up, down,
      // sideways) it replaces only repeated the word beside them. The tab is
      // always shown now, "Awaiting" before the 9:32 note, so refreshing is
      // still one tap on a morning the note did not come (the reason the button
      // exists: a day Zerodha's login failed).
      chip={isLoading ? null : <span className="inline-flex items-center gap-1.5 min-w-0">{refreshBtn}<span className="truncate">{live && tone ? tone.word : rev ? 'Reversed' : stale ? 'Stale' : warn ? (rec!.status === 'no_session' ? 'No session' : 'Error') : isError ? 'Offline' : 'Awaiting'}</span></span>}
      chipTone={live ? (rec!.bias === 'bullish' ? 'up' : rec!.bias === 'bearish' ? 'down' : 'accent') : 'muted'}
      className="pb-1">
      {/* THE HEADLINE RUNS TO THE CARD'S RIGHT EDGE, THE TIME UNDER IT (16 Dec
          2026). Martin: "Extend the bias text to the right edge of the card.
          Move the time below the text." The time, the refresh button and the
          arrow used to share the headline's row, so a phone fitted about four
          words to a line. Now the headline has the row to itself (one
          truncated line closed, all of it open), and the line under it holds
          the small badges, the time and the open / close arrow. */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        title={collapsed ? 'Show the full bias' : 'Hide the details'}
        className={cn('no-pill relative w-full flex items-start gap-2 px-4 md:px-5 text-left', collapsed ? 'pb-2.5' : 'pb-5')}>
        {stale && <span className="shrink-0 px-1.5 py-0.5 rounded border border-border text-[10px] font-bold text-muted-foreground">{dayLabel(rec!.date)}</span>}
        {warn && <TriangleAlert size={13} className="shrink-0 mt-[3px] text-primary" />}
        <span data-bias-headline="" className={cn('min-w-0 flex-1 text-sm leading-5 min-h-5', collapsed && 'truncate')}>{title}</span>
      </button>

      {/* 20PX BETWEEN THE BOXES (17 Dec 2026). Martin, with red lines under
          the headline, between the morning note, the level tiles and the key
          zone rows: "Always maintain a gap between cards at the top, bottom
          and sides". At 12px their shadows nearly met. Every box in the body
          now stands 20px from the next, above, below and beside. */}
      {!collapsed && (
        <div className="relative px-4 md:px-5 pb-4 space-y-5">
          {rev && (
            <div className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground/80">Morning note, {time12IST(rec!.generated_at)} ({rev.from}{rec!.confidence ? `, ${rec!.confidence}` : ''}):</span> {rec!.headline}
              <span className="block mt-1">The levels below are that note's. The reversal is a rule on its invalidation level, not a new reading of the market.</span>
            </div>
          )}

          {!rec && !isLoading && !isError && (
            <p className="text-xs text-muted-foreground">The scheduled analysis posts here at about 09:33 IST on trading days. You'll get an alert when it arrives.</p>
          )}
          {stale && <p className="text-xs text-muted-foreground">This is the note from {dayLabel(rec!.date)}, not today's. Today's has not arrived yet.</p>}
          {warn && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary dark:text-primary">
              {rec!.error || (rec!.status === 'no_session' ? 'No trading session today.' : 'The analysis could not complete.')}
            </div>
          )}

          {live && (
            <>
              {/* PLAIN NAMES (11 Dec 2026). Martin: "make the morning bias simple to
                  understand" — "Trigger", "Invalidation", "Next ref" and "OR" were
                  trader's shorthand. Same five numbers, said as what they mean. */}
              <div data-bias-levels="" className="grid grid-cols-3 md:grid-cols-5 gap-5">
                <Level label="Confirms past" value={rec!.levels?.trigger} tone={rev ? undefined : tone!.text} />
                <Level label="Wrong past" value={rec!.levels?.invalidation} />
                <Level label="Next target" value={rec!.levels?.next_reference} />
                <Level label="15-min high" value={rec!.levels?.or_high} />
                <Level label="15-min low" value={rec!.levels?.or_low} />
              </div>
              {/* KEY ZONES (11 Dec 2026): the breakers on his chart that the note
                  names — "can you add this to the morning bias as well so that the
                  important levels are mentioned". Floors in green, ceilings in red. */}
              {(rec!.zones?.length ?? 0) > 0 && (
                <div data-bias-zones="" className="space-y-5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Key zones</div>
                  {rec!.zones!.map((z, i) => (
                    <div key={i} className="flex items-start gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
                      <span className={cn('shrink-0 w-[74px] font-semibold', z.kind === 'support' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300')}>
                        {z.kind === 'support' ? 'Floor' : 'Ceiling'}
                      </span>
                      <span className="shrink-0 font-mono font-semibold tabular-nums">{fmtLevel(z.low)} – {fmtLevel(z.high)}</span>
                      <span className="min-w-0 text-muted-foreground"><span className="text-foreground/80">{z.name}</span>{z.note ? ` · ${z.note}` : ''}</span>
                    </div>
                  ))}
                </div>
              )}
              {rec!.cues && <OvernightCues c={rec!.cues} />}
              {rec!.factors?.length > 0 && (
                <button data-bias-factors="" onClick={() => setShowDetails((s) => !s)} className="no-pill flex flex-wrap gap-x-2.5 gap-y-3 text-left" title="Show the full note">
                  {rec!.factors.map((f, i) => (
                    <span key={i} className={cn('px-2 py-0.5 rounded-full border text-[11px] font-medium', CHIP[f.read] || CHIP.neutral)}>{f.name}</span>
                  ))}
                </button>
              )}
            </>
          )}

          {rec && !stale && (rec.summary || rec.us30 || rec.factors?.length) && (
            <div>
              <button onClick={() => setShowDetails((s) => !s)} className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors">
                {showDetails ? 'Hide full note' : 'Full note, US30 & levels'}
                <ChevronDown size={12} className={cn('transition-transform', showDetails && 'rotate-180')} />
              </button>
              {showDetails && <div className="mt-2"><Details r={rec} /></div>}
            </div>
          )}

          <AiPicker />

          <TrackRecord today={rec && !stale ? rec : null} />

          <div className="pt-2 border-t border-border/60 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button onClick={() => setHistOpen((o) => !o)} className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors">
                <History size={12} /> Past biases (30 days)
                <ChevronDown size={12} className={cn('transition-transform', histOpen && 'rotate-180')} />
              </button>
              <NotifyButton />
            </div>
            {histOpen && <PastBiasesList />}
          </div>
        </div>
      )}
    </FolderCard>
    </>
  );
}

export default TodaysBiasCard;
