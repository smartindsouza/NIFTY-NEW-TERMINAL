// /api/equity-depth — READ-ONLY best bid / best ask and the day's circuit limits
// for up to five NSE shares, for the Fundamentals app's penny-stock risk card
// (16 Dec 2026; Martin chose "NSE + Kite sources" for the bid-ask spread).
//
//   * One kc.getQuote call, cached 10 s per symbol set. It places nothing and
//     touches no state: no orders, no subscriptions, no database.
//   * Protected by SNAPSHOT_API_KEY (?key=), the same key and check as
//     /api/market-snapshot.
import express from 'express';
import { getKiteClient } from './kite_service';
import { snapshotKeyOk } from './market_snapshot';
import { signalNotify } from './signal_trader';

let cache: { k: string; at: number; body: any } | null = null;

export function registerEquityDepth(app: any) {
  app.get('/api/equity-depth', async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!snapshotKeyOk(req.query?.key)) return res.status(401).json({ error: 'unauthorized' });
    const syms = [...new Set(String(req.query?.symbols || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9&_-]{1,20}$/.test(s)))].slice(0, 5);
    if (!syms.length) return res.status(400).json({ error: 'no_symbols' });
    const k = syms.join(',');
    if (cache && cache.k === k && Date.now() - cache.at < 10000) return res.json(cache.body);
    const kc: any = getKiteClient();
    if (!kc || !kc.access_token) return res.status(503).json({ error: 'no_kite_session' });
    try {
      const raw: any = await kc.getQuote(syms.map((s) => `NSE:${s}`));
      const quotes: Record<string, any> = {};
      for (const s of syms) {
        const q = raw?.[`NSE:${s}`]; if (!q) continue;
        const b = q.depth?.buy?.[0], a = q.depth?.sell?.[0];
        quotes[s] = {
          ltp: q.last_price ?? null, bid: b?.price || 0, bid_qty: b?.quantity || 0, ask: a?.price || 0, ask_qty: a?.quantity || 0,
          volume: q.volume ?? null, upper_circuit: q.upper_circuit_limit ?? null, lower_circuit: q.lower_circuit_limit ?? null,
        };
      }
      const body = { at: new Date().toISOString(), quotes };
      cache = { k, at: Date.now(), body };
      res.json(body);
    } catch (e: any) {
      res.status(502).json({ error: 'quote_failed' });
    }
  });
}

// /api/fundamentals-notify — the Fundamentals app's watchlist alerts, sent
// through this app's own Telegram bot (16 Dec 2026; Martin chose "Telegram" and
// "in the app" for those alerts). It only SENDS a message: same key as above,
// text capped at 1,500 characters, and at most 30 messages an hour, so a fault
// in the other service cannot flood the chat.
const sent: number[] = [];
export function registerFundamentalsNotify(app: any) {
  app.post('/api/fundamentals-notify', express.json({ limit: '16kb' }), async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!snapshotKeyOk(req.query?.key)) return res.status(401).json({ error: 'unauthorized' });
    const text = String(req.body?.text || '').trim().slice(0, 1500);
    if (!text) return res.status(400).json({ error: 'no_text' });
    const now = Date.now();
    while (sent.length && now - sent[0] > 3600000) sent.shift();
    if (sent.length >= 30) return res.status(429).json({ error: 'too_many_alerts_this_hour' });
    sent.push(now);
    const url = typeof req.body?.url === 'string' && /^https:\/\/[a-z0-9.-]+\.up\.railway\.app\//.test(req.body.url) ? req.body.url : null;
    try {
      await signalNotify(text, url ? [{ text: 'Open in Fundamentals', url }] : undefined);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(502).json({ error: 'send_failed' });
    }
  });
}
