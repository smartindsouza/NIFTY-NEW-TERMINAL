// H LEVELS FROM TELEGRAM (13 Dec 2026).
//
// Martin: "There's is also one more telegram channel that give the H levels
// every morning. It's sent as a screenshot. Can you fetch it every morning from
// there instead of inputting the values myself" — the channel is
// "Harsh Bhagat x Vittaara" (t.me/harshbhagatexplains), NIFTY and Bank Nifty,
// sometimes SENSEX, posted roughly 8–9 AM IST.
//
// The channel posts at about 08:02 on trading days: "Good Morning Family … Nifty
// H Levels Ready" with a TradingView chart, and a second chart for Bank Nifty
// when it says "Nifty/BankNifty". The app reads the channel with the Telegram
// login the signal trader already holds, reads the six levels off each picture
// (h_levels_reader.ts — no AI, no key, nothing paid) and files them exactly as
// if he had typed them: the chart's H levels for that index and the dated journal.
//
// WHAT IT WILL NOT DO
// - Overwrite levels he typed himself today: if they differ it tells him and
//   leaves his.
// - Guess: a picture that does not read as exactly 2 red, 2 orange, 2 green levels
//   in order is not used, and he is told so (only for posts that say H levels).
import { Api } from 'telegram';
import { signalTgClient, signalNotify } from './signal_trader';
import { readHLevelsImage, closeReader, type ReadResult } from './h_levels_reader';

export const H_FEED_CHANNEL = 'harshbhagatexplains';
const IST_MS = 5.5 * 3600 * 1000;
export const istDate = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
export const istTime = (ms: number) => new Date(ms + IST_MS).toISOString().slice(11, 16);

let entity: any = null;
async function channel() {
  const tg = signalTgClient();
  if (!tg) throw new Error('Telegram is not logged in on the app (Signals page)');
  if (!entity) entity = await tg.getEntity(H_FEED_CHANNEL);
  return { tg, entity };
}

export type FeedPost = { msg_id: number; posted_ist: string; date: string; caption: string; has_photo: boolean };
/** Posts of one IST day, oldest first (looks back through the last 60). */
export async function dayPosts(date: string): Promise<FeedPost[]> {
  const { tg, entity } = await channel();
  const msgs: any[] = await tg.getMessages(entity, { limit: 60 });
  return msgs
    .filter(m => m?.date && istDate(m.date * 1000) === date)
    .map(m => ({
      msg_id: m.id, date, posted_ist: istTime(m.date * 1000), caption: String(m.message || '').slice(0, 400),
      has_photo: m.media instanceof Api.MessageMediaPhoto || /^image\//.test(m.media?.document?.mimeType || ''),
    }))
    .sort((a, b) => a.msg_id - b.msg_id);
}

const imgCache = new Map<number, Buffer>();
export async function postImage(msgId: number): Promise<Buffer | null> {
  if (imgCache.has(msgId)) return imgCache.get(msgId)!;
  const { tg, entity } = await channel();
  const [m]: any[] = await tg.getMessages(entity, { ids: [msgId] });
  if (!m?.media) return null;
  const buf = await tg.downloadMedia(m, {}) as Buffer;
  if (!buf || !buf.length) return null;
  if (imgCache.size > 20) imgCache.delete(imgCache.keys().next().value!);
  imgCache.set(msgId, buf);
  return buf;
}

// ---------- the morning job ----------
type Deps = { db: any; isTradingDay: (d: string) => boolean };
const SETTING_KEY: Record<string, string> = { NIFTY: 'h_levels', BANKNIFTY: 'h_levels_BANKNIFTY', SENSEX: 'h_levels_SENSEX' };
const NOTE = 'auto from Telegram';
export type FeedLog = { at: string; msg_id: number | null; posted_ist: string | null; symbol: string | null; levels: number[] | null; result: string };
const state: { date: string; done: number[]; log: FeedLog[]; lastRun: string | null; lastError: string | null } = { date: '', done: [], log: [], lastRun: null, lastError: null };
let running = false;

const getSetting = (db: any, k: string) => { try { const r: any = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : null; } catch { return null; } };
const putSetting = (db: any, k: string, v: any) => db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(k, JSON.stringify(v), Date.now());
function loadState(db: any, date: string) {
  if (state.date === date) return;
  const saved = getSetting(db, 'h_feed_state');
  if (saved && saved.date === date) Object.assign(state, saved); else Object.assign(state, { date, done: [], log: [] });
}
const saveState = (db: any) => putSetting(db, 'h_feed_state', state);
const fmt = (v: number[]) => v.map(x => x.toLocaleString('en-IN')).join(' / ');
const NAME: Record<string, string> = { NIFTY: 'NIFTY', BANKNIFTY: 'Bank Nifty', SENSEX: 'SENSEX' };

/** File one read set. Returns what happened, in a few words. */
export function fileLevels(db: any, date: string, symbol: string, levels: number[], postedIst: string): { saved: boolean; text: string } {
  const row: any = db.prepare('SELECT levels, note FROM h_levels_v2 WHERE symbol = ? AND date = ?').get(symbol, date);
  if (row && !String(row.note || '').startsWith(NOTE)) {
    let mine: number[] = []; try { mine = JSON.parse(row.levels); } catch { }
    if (JSON.stringify(mine) === JSON.stringify(levels)) return { saved: false, text: 'already entered by you, same values' };
    return { saved: false, text: `you already entered ${fmt(mine)} today; kept yours` };
  }
  const now = Date.now();
  db.prepare(`INSERT INTO h_levels_v2 (symbol, date, levels, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(symbol, date) DO UPDATE SET levels = excluded.levels, note = excluded.note, updated_at = excluded.updated_at`)
    .run(symbol, date, JSON.stringify(levels), `${NOTE} (Harsh Bhagat x Vittaara, posted ${postedIst})`, now, now);
  // The chart's own H levels for that index — what the lines are drawn from.
  putSetting(db, SETTING_KEY[symbol], levels);
  return { saved: true, text: 'saved' };
}

const mentionsH = (t: string) => /\bH\s*Levels?\b/i.test(t);

/** One pass: read every new picture posted this morning. */
export async function runFeed(deps: Deps, now = Date.now()): Promise<void> {
  const date = istDate(now), hm = istTime(now);
  if (running) return;
  running = true;
  loadState(deps.db, date);
  try {
    const posts = await dayPosts(date);
    // Morning posts only (the evening ones are videos and results), each once.
    const fresh = posts.filter(p => p.has_photo && p.posted_ist < '12:00' && !state.done.includes(p.msg_id));
    // A picture with no caption posted within 2 minutes of an "H levels" caption
    // is the second chart of the same post (Bank Nifty).
    const hCaps = posts.filter(p => mentionsH(p.caption)).map(p => p.posted_ist);
    const near = (t: string) => hCaps.some(c => Math.abs((+c.slice(0, 2) * 60 + +c.slice(3)) - (+t.slice(0, 2) * 60 + +t.slice(3))) <= 2);
    for (const p of fresh) {
      const isH = mentionsH(p.caption) || (!p.caption.trim() && near(p.posted_ist));
      let r: ReadResult;
      try { const buf = await postImage(p.msg_id); r = buf ? await readHLevelsImage(buf) : { ok: false, error: 'picture could not be downloaded' }; }
      catch (e: any) { r = { ok: false, error: e?.message || String(e) }; }
      state.done.push(p.msg_id);
      if (r.ok) {
        const f = fileLevels(deps.db, date, r.symbol, r.levels, p.posted_ist);
        state.log.push({ at: hm, msg_id: p.msg_id, posted_ist: p.posted_ist, symbol: r.symbol, levels: r.levels, result: f.text });
        if (f.saved) void signalNotify(`📊 H levels for ${NAME[r.symbol]} filled from Telegram (posted ${p.posted_ist}):\n${fmt(r.levels)}`);
        else if (f.text.startsWith('you already')) void signalNotify(`📊 ${NAME[r.symbol]} H levels on Telegram: ${fmt(r.levels)} — ${f.text}.`);
      } else if (isH) {
        const why = (r as { error: string }).error;
        state.log.push({ at: hm, msg_id: p.msg_id, posted_ist: p.posted_ist, symbol: null, levels: null, result: `not read: ${why}` });
        void signalNotify(`⚠️ Couldn't read the H levels picture posted at ${p.posted_ist} (${why}). Please type them in today.`);
      }
      saveState(deps.db);
    }
    state.lastRun = hm; state.lastError = null;
  } catch (e: any) {
    state.lastRun = hm; state.lastError = e?.message || String(e);
  } finally {
    saveState(deps.db);
    // The OCR engine holds ~100 MB; free it between passes.
    await closeReader();
    running = false;
  }
}

export function registerHLevelsFeed(app: any, deps: Deps) {
  // Every 2 minutes from 07:45 to 12:00 IST on trading days. The channel posts
  // at about 08:02, rarely after the open.
  setInterval(() => {
    const now = Date.now(), d = istDate(now), hm = istTime(now);
    if (hm < '07:45' || hm >= '12:00' || !deps.isTradingDay(d)) return;
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    if (wd === 0 || wd === 6) return;
    void runFeed(deps).catch(() => { });
  }, 120000);

  // Read one post's picture and say what it holds — saves nothing. For checking
  // the reader on a past post (e.g. after a change to the channel's charts).
  app.get('/api/h-levels/feed/check', async (req: any, res: any) => {
    try {
      const id = parseInt(String(req.query.msg || ''), 10);
      if (!id) return res.status(400).json({ ok: false, error: 'msg= is required' });
      const buf = await postImage(id);
      if (!buf) return res.status(404).json({ ok: false, error: 'no picture in that post' });
      const t = Date.now(); const r: any = await readHLevelsImage(buf); await closeReader();
      res.json({ ...r, ms: Date.now() - t, tags: undefined });
    } catch (e: any) { res.status(503).json({ ok: false, error: e?.message || String(e) }); }
  });
  app.get('/api/h-levels/feed/status', (_req: any, res: any) => {
    loadState(deps.db, istDate(Date.now()));
    res.json({ ok: true, channel: 'Harsh Bhagat x Vittaara', telegram: !!signalTgClient(), window: '07:45–12:00 IST, every 2 min', ...state });
  });
  app.get('/api/h-levels/feed/posts', async (req: any, res: any) => {
    try {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : istDate(Date.now());
      res.json({ ok: true, channel: H_FEED_CHANNEL, date, posts: await dayPosts(date) });
    } catch (e: any) { res.status(503).json({ ok: false, error: e?.message || String(e) }); }
  });
  app.get('/api/h-levels/feed/image', async (req: any, res: any) => {
    try {
      const id = parseInt(String(req.query.msg || ''), 10);
      if (!id) return res.status(400).json({ ok: false, error: 'msg= is required' });
      const buf = await postImage(id);
      if (!buf) return res.status(404).json({ ok: false, error: 'no picture in that post' });
      res.set('Content-Type', 'image/jpeg').set('Cache-Control', 'private, max-age=86400').send(buf);
    } catch (e: any) { res.status(503).json({ ok: false, error: e?.message || String(e) }); }
  });
  console.log('[h-feed] registered: GET /api/h-levels/feed/posts, /image, /status; morning reader on');
}
