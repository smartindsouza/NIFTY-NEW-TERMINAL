// /api/equity-depth — READ-ONLY best bid / best ask and the day's circuit limits
// for up to five NSE shares, for the Fundamentals app's penny-stock risk card
// (16 Dec 2026; Martin chose "NSE + Kite sources" for the bid-ask spread).
//
//   * One kc.getQuote call, cached 10 s per symbol set. It places nothing and
//     touches no state: no orders, no subscriptions, no database.
//   * Protected by SNAPSHOT_API_KEY (?key=), the same key and check as
//     /api/market-snapshot.
import { getKiteClient } from './kite_service';
import { snapshotKeyOk } from './market_snapshot';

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
