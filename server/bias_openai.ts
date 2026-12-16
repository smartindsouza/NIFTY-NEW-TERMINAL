// THE 9:32 MORNING BIAS, WRITTEN BY CHATGPT (16 Dec 2026).
//
// Martin, after seeing that Claude's morning call had been right 13 times in 24
// (54%): "Before using this multi model Concept. I would like to change the
// morning bias to chat gpt first and check its accuracy."
//
// Until now the note was written entirely inside a Claude scheduled task: it
// fetched /api/market-snapshot, did the analysis itself and POSTed the note to
// /api/bias. A scheduled task can only run Claude, and an OpenAI key must not
// sit in a task's prompt, so ChatGPT is asked from here instead:
//
//   POST /api/bias/morning   builds the same snapshot in-process, gives it to
//                            ChatGPT with the same instructions the Claude task
//                            follows, and stores the answer as today's note
//                            (model "gpt-…"), through the same validation.
//
// The scheduled task still fires at 9:32 and still sends the push notification;
// it now asks this route first and writes the note itself only when this route
// cannot (no OPENAI_API_KEY, OpenAI down), marked as Claude's. So a test day
// is never lost, and the scorecard (GET /api/bias/scorecard, server/bias.ts)
// keeps the two apart.
//
// Same data and same instructions as the Claude task, so the comparison is of
// the AI, not of what it was given. The one thing the Claude task may do that
// this does not is a single web search for a line on why the US moved; that
// line ("driver") is shown in the full note only and plays no part in the call.
//
// No key on the route, like /api/bias/run beside it: the app has no login, so a
// key in the page would be public anyway. A 60-second gap between runs and a
// daily cap (BIAS_OPENAI_DAILY_CAP, default 12) bound the cost.
//
// Railway: OPENAI_API_KEY (required). Optional BIAS_OPENAI_MODEL (default
// below), BIAS_OPENAI_EFFORT (low | medium | high; unset = the model's own
// default), BIAS_OPENAI_TIMEOUT_S (default 90).

import express from 'express';
import { istIso } from './market_snapshot';

export const OPENAI_BIAS_MODEL = 'gpt-6.3-astra';
const OPENAI_URL = 'https://api.openai.com/v1/responses';

// The Claude task's steps 2 to 4, word for word where they are about the
// analysis and the writing, with the fetching and posting taken out.
export const MORNING_INSTRUCTIONS = `You are producing Martin's live "first 15 minutes" NIFTY 50 bias note at about 9:32 AM IST. Martin trades NIFTY 50 options and is still LEARNING: the note must be simple to understand and name the important levels on his chart. You are given one JSON snapshot from his own trading terminal (Zerodha data). Use only it; never invent a figure.

The snapshot: as_of, session_valid, nifty {prev_day {date,open,high,low,close}, today_5m [{t,o,h,l,c}], ltp, breakers [{name, kind "support"|"resistance", timeframe_min, low, high, formed_ist, retested}]}, banknifty {prev_day, today_5m, ltp}, india_vix {ltp, prev_close}, gift_nifty {ltp, prev_close, overnight_high, overnight_low, price_at_0915, candles_5m}, global_indices {US30, US100, US500, JAPAN225, HANGSENG, SHANGHAICHINA, AUS200, UK100, GERMANY40, FRANCE40, US10YRYIELD: {ltp, prev_close, change_pts, change_pct, last_trade_ist}}, options {expiry, atm_strike, atm_ce_oi, atm_pe_oi, pcr_total}, us {dow_last_close {session_date, close, change_pts, change_pct}, futures}, errors []. Field names may differ slightly; adapt.
nifty.breakers are the "Bull Breaker 1 Hour" / "Bear Breaker 15 Min" zones drawn on Martin's chart, still standing, nearest to the price first. A bull breaker is a support zone (a floor); a bear breaker is a resistance zone (a ceiling). A zone stops counting only when a candle of ITS OWN timeframe closes beyond its far edge; a wick through it does not count.

GLOBAL CONTEXT from global_indices (authoritative):
- US (last night's close): US30 (Dow), US500 (S&P 500), US100 (Nasdaq 100), % change each; US10YRYIELD direction (a sharply rising yield is a risk-off tell).
- Asia (trading now at 09:30 IST): JAPAN225, HANGSENG, SHANGHAICHINA, AUS200, % change and whether broadly up, down or mixed.
- Europe (last close): UK100, GERMANY40, FRANCE40, mention only if moves are large.
Use last_trade_ist to tell a market printing now from a stale close. Summarise as one read: risk-on, risk-off or mixed. If global_indices is missing, fall back to us.dow_last_close for US30; if that is also missing, say "US close unconfirmed".

ANALYSIS (do this thinking yourself; the note states only the conclusions, simply). Use the first three completed 5-min candles (09:15, 09:20, 09:25).
1. Opening gap: NIFTY 09:15 open vs prev_day.close (points), and what GIFT NIFTY implied (gift_nifty.price_at_0915 or ltp vs gift_nifty.prev_close, or vs prev_day.close). Did the open match the GIFT cue? Good cues + weak open = sellers in control (bearish tell); weak cues + firm open = buyers in control (bullish tell).
2. First candle (09:15): open≈high and red close (bearish), open≈low and green close (bullish), doji/long wicks (undecided).
3. First 15 minutes' range: high and low of the first three candles; where price is in it; has any 5-min candle CLOSED beyond the 09:15 candle's high or low (a wick alone isn't a break).
4. Versus yesterday: prev_day high/low/close and CPR (pivot = (H+L+C)/3, BC = (H+L)/2, TC = 2×pivot − BC). Above/below, inside/outside yesterday's range.
5. GIFT NIFTY structure (gift_nifty.candles_5m): overnight trend of swing highs/lows, direction into the open, any break since 09:15, and whether it agrees with NIFTY. Skip if missing.
6. Global markets (above).
7. Confirmation: Bank Nifty same or different; India VIX up/down; ATM OI / PCR if available.
8. Key zones: from nifty.breakers take the zones within about 300 points of the price (at most 4: the nearest support below or around price, the nearest resistance above, and any other close one). Note for each whether price is inside it, just above it (sitting on a floor) or just below it (under a ceiling), and whether it was tested and held (retested true, still standing). Use the nearest support/resistance zone edges when choosing the levels below, where they fit.
9. Context flags: weekly expiry day, day before/after a holiday, unusually large gap.
Decide a bias: bullish / bearish / neutral, with confidence low / moderate / high based on how many factors agree (2-3 agreeing = moderate; 4+ = high; conflicting = neutral/low). Don't force a directional call.

WRITE THE NOTE IN SIMPLE WORDS. Martin is learning: write like explaining to a friend. Short sentences. No jargon: say "first 15 minutes" not "OR", "level where the view is wrong" not "invalidation", "floor"/"ceiling" alongside support/resistance, "buyers"/"sellers" instead of TA terms. Numbers rounded to the nearest point.
headline (one line, plain): the lean and the one main reason, e.g. "Leaning UP (medium confidence) — market opened weak but buyers held the 25,600 floor." or "Leaning DOWN (low confidence) — gap-up faded and price slipped under the first 15-minute low."
summary: at most 150 words, these short labelled lines separated by newlines:
- What happened at the open: gap vs GIFT and the first 15 minutes, in one or two sentences.
- What it means: the lean in one sentence and why.
- Key zones: the floor(s) and ceiling(s), e.g. "Floor 25,598–25,670 (Bull Breaker 1 Hour) — held this morning on a wick." If nifty.breakers is empty or missing, write "Key zones: none near the price".
- Watch: "Above X → the up-move is confirmed. Below Y → this view is wrong." Then the next target.
- Outside markets: one short line (US and Asia; risk-on/off) and one short line for Bank Nifty / VIX only if they disagree.
- Last line: "This is a lean, not a trade signal or advice."
If any data section is in "errors" or missing, say what was missing rather than inventing it.

THE FIELDS: levels.trigger = the level that confirms the lean ("Confirms past"); levels.invalidation = the level where the lean is wrong ("Wrong past"; the terminal flips the bias if a 15-min candle closes beyond it); levels.next_reference = the next target. or_high/or_low = the first 15 minutes' high/low; first_candle_high/low = the 09:15 candle's; prev_high/low/close = yesterday's; cpr_pivot/tc/bc as above. gap.actual_open_pts and gap.gift_implied_pts in points. factors: one per factor you judged, named "Gap vs GIFT", "First candle", "First 15 minutes", "Versus yesterday", "GIFT structure", "Global markets", "Bank Nifty & VIX", "Key zones", "Context", each with a read and one short plain sentence. zones: the zones from step 8, at most 4, nearest first, low/high copied exactly from nifty.breakers; [] if none. us30: close / change_pts / change_pct from global_indices.US30 (ltp, change_pts, change_pct), or from us.dow_last_close; driver null. Use null for anything unknown.`;

const num = { type: ['number', 'null'] };
const READ = { type: 'string', enum: ['bullish', 'bearish', 'neutral'] };
const LEVEL_KEYS = ['trigger', 'invalidation', 'next_reference', 'or_high', 'or_low', 'first_candle_high', 'first_candle_low',
  'prev_high', 'prev_low', 'prev_close', 'cpr_pivot', 'cpr_tc', 'cpr_bc'];
const obj = (props: Record<string, any>) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
// Strict structured output: every field required, unknowns as null.
export const MORNING_SCHEMA = obj({
  bias: READ,
  confidence: { type: 'string', enum: ['low', 'moderate', 'high'] },
  headline: { type: 'string' },
  summary: { type: 'string' },
  levels: obj(Object.fromEntries(LEVEL_KEYS.map((k) => [k, num]))),
  gap: obj({ actual_open_pts: num, gift_implied_pts: num }),
  factors: { type: 'array', items: obj({ name: { type: 'string' }, read: READ, note: { type: 'string' } }) },
  zones: { type: 'array', items: obj({ name: { type: 'string' }, kind: { type: 'string', enum: ['support', 'resistance'] }, low: { type: 'number' }, high: { type: 'number' }, note: { type: 'string' } }) },
  us30: obj({ close: num, change_pts: num, change_pct: num, driver: { type: ['string', 'null'] } }),
});

/** The text of a Responses API answer (the REST body has no output_text field). */
export function responseText(body: any): string | null {
  if (typeof body?.output_text === 'string') return body.output_text;
  for (const item of body?.output || []) {
    if (item?.type !== 'message') continue;
    for (const c of item.content || []) {
      if (c?.type === 'refusal') throw new Error(`ChatGPT refused: ${c.refusal || ''}`.trim());
      if (c?.type === 'output_text' && typeof c.text === 'string') return c.text;
    }
  }
  return null;
}

export async function askChatGpt(snapshot: any, o: { apiKey: string; model: string; effort?: string; timeoutMs: number; nowIso: string }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs);
  try {
    const res = await fetch(OPENAI_URL, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiKey}` },
      body: JSON.stringify({
        model: o.model,
        instructions: MORNING_INSTRUCTIONS,
        input: `Time now (IST): ${o.nowIso}\nSNAPSHOT:\n${JSON.stringify(snapshot)}`,
        ...(o.effort ? { reasoning: { effort: o.effort } } : {}),
        text: { format: { type: 'json_schema', name: 'morning_bias', schema: MORNING_SCHEMA, strict: true } },
        store: false,
      }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${body?.error?.message || res.statusText}`);
    if (body.status && body.status !== 'completed') throw new Error(`ChatGPT stopped early (${body.status}${body.incomplete_details?.reason ? `: ${body.incomplete_details.reason}` : ''})`);
    const text = responseText(body);
    if (!text) throw new Error('ChatGPT returned no text');
    return { out: JSON.parse(text), usage: body.usage ?? null, model: String(body.model || o.model) };
  } finally { clearTimeout(timer); }
}

/** Whether the snapshot has today's 09:15 candle (else: holiday or pre-open). */
export function hasOpeningCandle(snap: any): boolean {
  // t is an IST ISO time ("2026-12-16T09:15:00+05:30"), see market_snapshot.ts.
  return (snap?.nifty?.today_5m || []).some((k: any) => String(k?.t ?? '').includes('T09:15'));
}

export function registerMorningBias(app: any, deps: {
  getSnapshot: () => Promise<any>;
  store: (note: any) => { ok: true; date: string; replaced: boolean; warnings: string[] } | { ok: false; errors: string[] };
}) {
  const dailyCap = Number(process.env.BIAS_OPENAI_DAILY_CAP || 12);
  let runs = { date: '', n: 0 }, lastAt = 0, inflight: Promise<any> | null = null;

  const run = async (): Promise<{ http: number; body: any }> => {
    const nowMs = Date.now(), nowIso = istIso(nowMs), date = nowIso.slice(0, 10);
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.BIAS_OPENAI_MODEL || OPENAI_BIAS_MODEL;
    if (!apiKey) return { http: 503, body: { ok: false, status: 'error', error: 'OPENAI_API_KEY is not set on the server' } };
    if (runs.date !== date) runs = { date, n: 0 };
    if (runs.n >= dailyCap) return { http: 429, body: { ok: false, status: 'error', error: `Daily cap of ${dailyCap} ChatGPT runs reached` } };
    if (nowMs - lastAt < 60000) return { http: 429, body: { ok: false, status: 'error', error: 'Ran less than a minute ago' } };

    const snap = await deps.getSnapshot();
    const base = { date, generated_at: nowIso, model, levels: null, gap: null, factors: [], zones: [], us30: null };
    if (snap?.session_valid === false) {
      return { http: 503, body: { ok: false, status: 'error', error: "The terminal's Zerodha (Kite) login is not ready for today" } };
    }
    if (!hasOpeningCandle(snap)) {
      const note = { ...base, status: 'no_session', bias: null, confidence: null, headline: 'No session data yet — holiday or pre-open', summary: '', error: null };
      return { http: 200, body: { ok: true, note, stored: deps.store(note) } };
    }
    runs.n++; lastAt = nowMs;
    const t0 = Date.now();
    const { out, usage, model: used } = await askChatGpt(snap, {
      apiKey, model, effort: process.env.BIAS_OPENAI_EFFORT || undefined,
      timeoutMs: Number(process.env.BIAS_OPENAI_TIMEOUT_S || 90) * 1000, nowIso,
    });
    const note = { ...base, ...out, model: used, status: 'ok', error: null };
    const stored = deps.store(note);
    console.log(`[bias] ChatGPT (${used}) wrote ${date}: ${out.bias} ${out.confidence} in ${Math.round((Date.now() - t0) / 1000)}s`);
    return { http: stored.ok ? 200 : 502, body: { ok: stored.ok, note, stored, usage, seconds: Math.round((Date.now() - t0) / 1000) } };
  };

  app.post('/api/bias/morning', express.json({ limit: '10kb' }), async (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!inflight) inflight = run().finally(() => { inflight = null; });
      const r = await inflight;
      res.status(r.http).json(r.body);
    } catch (e: any) {
      const msg = e?.name === 'AbortError' ? 'ChatGPT took too long to answer' : String(e?.message || e);
      console.error('[bias] ChatGPT morning note failed:', msg);
      res.status(502).json({ ok: false, status: 'error', error: msg });
    }
  });

  // Is the key in place and the model accepted? One tiny request, no note.
  app.get('/api/bias/morning/check', async (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.BIAS_OPENAI_MODEL || OPENAI_BIAS_MODEL;
    if (!apiKey) return res.json({ ok: false, model, error: 'OPENAI_API_KEY is not set on the server' });
    try {
      const r = await fetch(`https://api.openai.com/v1/models/${encodeURIComponent(model)}`, { headers: { authorization: `Bearer ${apiKey}` } });
      const j: any = await r.json().catch(() => ({}));
      res.json(r.ok ? { ok: true, model: j.id || model } : { ok: false, model, error: `OpenAI ${r.status}: ${j?.error?.message || r.statusText}` });
    } catch (e: any) { res.json({ ok: false, model, error: String(e?.message || e) }); }
  });

  console.log('[bias] registered: POST /api/bias/morning (ChatGPT), GET /api/bias/morning/check');
}
