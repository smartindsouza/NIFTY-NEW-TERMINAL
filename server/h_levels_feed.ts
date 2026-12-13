// H LEVELS FROM TELEGRAM (13 Dec 2026).
//
// Martin: "There's is also one more telegram channel that give the H levels
// every morning. It's sent as a screenshot. Can you fetch it every morning from
// there instead of inputting the values myself" — the channel is
// "Harsh Bhagat x Vittaara" (t.me/harshbhagatexplains), NIFTY and Bank Nifty,
// sometimes SENSEX, posted roughly 8–9 AM IST.
//
// STEP ONE (this file): read the channel with the Telegram login the signal
// trader already holds, list the day's photo posts and serve the pictures. How
// the numbers are read off the picture is decided after looking at real ones.
import { Api } from 'telegram';
import { signalTgClient } from './signal_trader';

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

export function registerHLevelsFeed(app: any) {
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
  console.log('[h-feed] registered: GET /api/h-levels/feed/posts, /api/h-levels/feed/image');
}
