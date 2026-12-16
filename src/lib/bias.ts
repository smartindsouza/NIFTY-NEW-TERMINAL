// Today's Bias — client side. One shared query (['bias-today']) feeds the Home
// card, the chart lines and the app-wide alert, so they can never disagree and
// the server is polled once, not three times.

import { useQuery } from '@tanstack/react-query';

export type BiasRead = 'bullish' | 'bearish' | 'neutral';
export type BiasRecord = {
  date: string; generated_at: string; status: 'ok' | 'error' | 'no_session';
  bias: BiasRead | null; confidence: 'low' | 'moderate' | 'high' | null;
  headline: string; summary: string;
  levels: Partial<Record<'trigger' | 'invalidation' | 'next_reference' | 'or_high' | 'or_low' | 'first_candle_high' | 'first_candle_low'
    | 'prev_high' | 'prev_low' | 'prev_close' | 'cpr_pivot' | 'cpr_tc' | 'cpr_bc', number | null>> | null;
  gap: { actual_open_pts?: number | null; gift_implied_pts?: number | null } | null;
  factors: { name: string; read: BiasRead; note: string }[];
  /** Key support / resistance zones (the chart's standing breakers), nearest first. Absent on notes before 11 Dec 2026. */
  zones?: { name: string; kind: 'support' | 'resistance'; low: number; high: number; note: string }[];
  us30: { close: number | null; change_pts: number | null; change_pct: number | null; driver: string | null } | null;
  error: string | null;
  /** Overnight cues, attached by the server from the snapshot the note was
   *  written from (11 Dec 2026). Absent on older notes. */
  cues?: {
    as_of: string;
    gift: { at: number | null; at_time: string | null; from: number | null; change_pts: number | null; change_pct: number | null; overnight_high: number | null; overnight_low: number | null } | null;
    nifty: { prev_close: number | null; open: number | null; gap_pts: number | null } | null;
    markets: { key: string; label: string; region: 'US' | 'Asia'; change_pct: number | null; last_trade_ist: string | null }[];
  } | null;
  received_at: string; outcome: string | null; outcome_note: string | null;
  /** NIFTY's points from the scoring time (~9:45 AM) to the close; set by the server's scoring. */
  outcome_pts?: number | null;
  /** The model that wrote the note (see biasAuthor). None on notes before 16 Dec 2026: Claude's. */
  model?: string | null;
  /** Set by the server when a 15-min NIFTY candle closes beyond the note's own
   *  invalidation level (see THE BIAS REVERSES… in server/bias.ts). */
  reversal?: { to: 'bullish' | 'bearish'; from: 'bullish' | 'bearish'; level: number; close: number; at: string; candle_start: string } | null;
};
/** 12-hour IST time of an ISO time: "10:45 AM". */
export function time12IST(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
}
export type BiasToday = BiasRecord | { status: 'pending'; date: string };

/** IST calendar date, YYYY-MM-DD. */
export function istToday(ms = Date.now()): string {
  return new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
/** IST minute of day and weekday (0 = Sunday). */
function istClock(ms = Date.now()) {
  const d = new Date(ms + 5.5 * 3600 * 1000);
  return { mins: d.getUTCHours() * 60 + d.getUTCMinutes(), day: d.getUTCDay() };
}
/** 09:25–10:00 IST on a weekday: when the note is expected. */
export function inBiasWindow(ms = Date.now()) {
  const { mins, day } = istClock(ms);
  return day >= 1 && day <= 5 && mins >= 9 * 60 + 25 && mins <= 10 * 60;
}

export const isRecord = (b: BiasToday | undefined | null): b is BiasRecord => !!b && b.status !== 'pending';

/** Today's note. Every 30 s inside the 09:25–10:00 window, every 5 min otherwise
 *  (so a late or re-posted note still shows up), and on focus. */
export function useTodayBias() {
  return useQuery<BiasToday>({
    queryKey: ['bias-today'],
    queryFn: async () => {
      const r = await fetch('/api/bias/today');
      if (!r.ok) throw new Error(`bias ${r.status}`);
      return r.json();
    },
    refetchInterval: () => (inBiasWindow() ? 30_000 : 5 * 60_000),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}

export function useBiasHistory(enabled: boolean, days = 30) {
  return useQuery<{ records: BiasRecord[] }>({
    queryKey: ['bias-history', days],
    queryFn: async () => (await fetch(`/api/bias/history?days=${days}`)).json(),
    enabled,
    staleTime: 60_000,
  });
}

/** Which AI a note's model name belongs to (a note without one is from before 16 Dec 2026: Claude's). */
export function biasAuthor(model: string | null | undefined): string {
  const m = String(model || '');
  if (/^(gpt|o\d|chatgpt)/i.test(m)) return 'ChatGPT';
  if (/^gemini/i.test(m)) return 'Gemini';
  if (/^(kimi|moonshot)/i.test(m)) return 'Kimi';
  return 'Claude';
}

export type BiasAiId = 'claude' | 'chatgpt' | 'gemini' | 'kimi';
export type BiasAiState = { chosen: BiasAiId; effective: BiasAiId; options: { id: BiasAiId; label: string; model: string; ready: boolean; key_name: string }[] };
/** Which AI writes the bias (GET /api/bias/ai): one setting on the server, for
 *  the morning note, the card's refresh and the chart's bias button alike. */
export function useBiasAi(enabled: boolean) {
  return useQuery<BiasAiState>({
    queryKey: ['bias-ai'],
    queryFn: async () => (await fetch('/api/bias/ai')).json(),
    enabled,
    staleTime: 60_000,
  });
}

export type BiasScore = { author: string; first: string; last: string; notes: number; calls: number; right: number; wrong: number; neutral: number; unscored: number; pts: number; hit_pct: number | null };
/** Each AI's track record on the morning call (GET /api/bias/scorecard). */
export function useBiasScorecard(enabled: boolean) {
  return useQuery<{ authors: BiasScore[] }>({
    queryKey: ['bias-scorecard'],
    queryFn: async () => (await fetch('/api/bias/scorecard')).json(),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** IST HH:MM of an ISO time. */
export function hhmmIST(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
}

export const fmtLevel = (x: number | null | undefined) =>
  x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** Short tone used by the alert. Browsers may block audio until the page has had
 *  a tap; that is fine — the toast and the notification still show. */
export function biasChime() {
  try {
    const AC: any = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    const a = new AC();
    [660, 880].forEach((f, i) => {
      const o = a.createOscillator(), g = a.createGain();
      o.connect(g); g.connect(a.destination);
      o.type = 'sine'; o.frequency.value = f;
      const t0 = a.currentTime + i * 0.22;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      o.start(t0); o.stop(t0 + 0.21);
    });
    setTimeout(() => { try { a.close(); } catch (e) {} }, 900);
  } catch (e) {}
}

export const BIAS_ALERTED_KEY = 'biasAlertedFor';      // chime + notification fired for this date
export const BIAS_DISMISSED_KEY = 'biasDismissedFor';  // popup dismissed for this date
export const BIAS_LINES_KEY = 'showBiasLevels';

// The "Check bias" card under the chart, and the flag that hid it (its × and
// Indicators → NIFTY Bias card), are gone (17 Nov 2026): the bias is read from
// a button on the index chart now (components/BiasCheck.tsx).
