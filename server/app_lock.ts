// THE PASSCODE LOCK (29 Dec 2026). Martin: "add a passcode lock to the app like
// you suggested before".
//
// WHY. The app had no login of its own. Anyone who had its address (which is
// printed in the public repository) could read his positions and, while Zerodha
// was logged in, place and exit orders.
//
// WHERE IT IS CHECKED. Here, in front of every /api route and the live socket.
// A lock drawn only on the page would stop nobody: the routes would still answer
// a plain request. The page's own files stay open, since the lock screen is one
// of them and the code is public anyway; no data is in them.
//
// HOW.
//   - A 6-digit passcode, chosen in the app, kept only as a salted scrypt hash in
//     its own table (app_settings can be read through /api/settings/:key).
//   - A device that gives it receives a signed, HttpOnly cookie for 30 days,
//     renewed as it is used. SameSite=Lax: another site cannot use it to post.
//   - Changing the passcode changes the signing secret, so every other device is
//     asked again, and their open sockets are closed.
//   - Setting the first one, or a new one after forgetting it, needs his Telegram
//     Auto-Trade PIN (SIGNALS_PIN). Otherwise the first stranger to open the app
//     could choose it and lock him out.
//   - Until a passcode is chosen nothing is locked: a deploy must never be what
//     keeps him from an open trade.
//   - APP_LOCK=off in Railway switches it off, for the day all else is forgotten.
//
// GUESSING. 5 wrong tries from one address, or 30 from everywhere, in 15 minutes
// and new unlocks wait. A device already unlocked is never affected by this, so
// a stranger guessing cannot lock him out of the phone in his hand.
import crypto from 'crypto';
import express from 'express';

const COOKIE = 'nqt_unlock';
const DAY = 86400000;
export const KEEP_MS = 30 * DAY, WINDOW_MS = 15 * 60000, PER_ADDRESS = 5, OVERALL = 30;

// The server's calls to itself (a waiting order that fires, a Jodi's buy, the
// journal's import) go through its own routes and carry no cookie. They carry
// this instead: made at start-up, never written down or sent anywhere else.
const INTERNAL = crypto.randomBytes(32).toString('hex');
export const internalHeaders = () => ({ 'x-app-internal': INTERNAL });

const same = (a: string, b: string) => {
  const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
};
const scrypt = (code: string, salt: string) => new Promise<string>((res, rej) =>
  crypto.scrypt(code, salt, 32, (e, k) => (e ? rej(e) : res(k.toString('hex')))));

/** What answers without the passcode. Each is here for a caller that has no cookie. */
export function isOpenRoute(method: string, path: string, query: any = {}): boolean {
  const p = path.toLowerCase().replace(/\/+$/, ''), get = method === 'GET' || method === 'HEAD', post = method === 'POST';
  if (p === '/api/healthz' || p === '/api/flat') return get;
  if (p === '/api/lock/status') return get;
  if (p === '/api/lock/open' || p === '/api/lock/set' || p === '/api/lock/close') return post;
  // Zerodha sends the browser back here, on an iPhone often in a browser of its own.
  if (p === '/api/auth/callback' || p === '/api/family/kite/callback' || p === '/api/family/kite/login') return get;
  // These four check a key of their own (SNAPSHOT_API_KEY).
  if (p === '/api/market-snapshot' || p === '/api/equity-depth') return get;
  if (p === '/api/bias' || p === '/api/fundamentals-notify') return post;
  // The 9:32 task asks for the morning note; one run at a time, and it returns only the note.
  if (p === '/api/bias/morning') return post && query?.dry === undefined;
  // Market prices only, for the backtests: nothing of his account.
  if (p.startsWith('/api/research/')) return get;
  return false;
}

export function weakPasscode(code: string): boolean {
  return /^(\d)\1+$/.test(code) || '01234567890'.includes(code) || '09876543210'.includes(code);
}

export function registerAppLock(app: any, D: { db: any; pinOk: (g: any) => boolean; pinConfigured: () => boolean; onNewPasscode?: () => void; now?: () => number }) {
  const now = D.now || Date.now;
  D.db.exec('CREATE TABLE IF NOT EXISTS app_lock (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, hash TEXT NOT NULL, secret TEXT NOT NULL, updated_at INTEGER)');
  let row: { salt: string; hash: string; secret: string } | null = D.db.prepare('SELECT salt, hash, secret FROM app_lock WHERE id = 1').get() || null;
  const active = () => !!row && String(process.env.APP_LOCK || '').toLowerCase() !== 'off';

  const sign = (body: string) => crypto.createHmac('sha256', row!.secret).update(body).digest('hex');
  const cookieOf = (req: any) => {
    for (const part of String(req.headers?.cookie || '').split(';')) {
      const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return '';
  };
  /** When this request's cookie runs out, or 0 if it has none that counts. */
  const until = (req: any): number => {
    const [exp, nonce, sig] = cookieOf(req).split('.');
    if (!row || !exp || !nonce || !sig || !same(sig, sign(`${exp}.${nonce}`))) return 0;
    return Number(exp) > now() ? Number(exp) : 0;
  };
  const setCookie = (req: any, res: any, value: string, ms: number) => {
    const https = String(req.headers['x-forwarded-proto'] || '').startsWith('https');
    res.append('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ms / 1000)}${https ? '; Secure' : ''}`);
  };
  const give = (req: any, res: any) => {
    const body = `${now() + KEEP_MS}.${crypto.randomBytes(12).toString('hex')}`;
    setCookie(req, res, `${body}.${sign(body)}`, KEEP_MS);
  };
  const allowed = (req: any) => !active() || until(req) > 0
    || (typeof req.headers?.['x-app-internal'] === 'string' && same(req.headers['x-app-internal'], INTERNAL));

  // ---- wrong tries ----
  let tries: { at: number; from: string }[] = [];
  const addressOf = (req: any) => String(req.headers['x-real-ip'] || req.socket?.remoteAddress || '?');
  /** Counts a try BEFORE it is checked, so many sent at once cannot all slip in. Returns minutes to wait, or 0. */
  const begin = (req: any): number => {
    const t = now(), from = addressOf(req); tries = tries.filter((x) => t - x.at < WINDOW_MS);
    const mine = tries.filter((x) => x.from === from);
    const full = mine.length >= PER_ADDRESS ? mine : tries.length >= OVERALL ? tries : null;
    if (full) return Math.max(1, Math.ceil((full[0].at + WINDOW_MS - t) / 60000));
    tries.push({ at: t, from }); return 0;
  };
  const right = (req: any) => { const from = addressOf(req); tries = tries.filter((x) => x.from !== from); };
  const waitText = (m: number) => `Too many wrong tries. Try again in ${m} minute${m === 1 ? '' : 's'}.`;

  // ---- the guard: before every route registered after it ----
  app.use('/api', (req: any, res: any, next: any) => {
    if (allowed(req) || isOpenRoute(req.method, req.baseUrl + req.path, req.query)) return next();
    res.setHeader('X-App-Locked', '1'); res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({ success: false, ok: false, locked: true, error: 'The app is locked. Enter the passcode.' });
  });

  const json = express.json({ limit: '2kb' });
  const digits = (v: any) => (typeof v === 'string' && /^\d{6}$/.test(v) ? v : null);

  app.get('/api/lock/status', (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const exp = active() ? until(req) : 0;
    if (exp && exp - now() < KEEP_MS - DAY) give(req, res);      // used within the 30 days: they start again
    res.json({ ok: true, set: !!row, on: active(), locked: !allowed(req), needsPin: D.pinConfigured() });
  });

  app.post('/api/lock/open', json, async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!active()) return res.json({ ok: true });
      const code = digits(req.body?.passcode);
      if (!code) return res.status(400).json({ ok: false, error: 'The passcode is 6 digits.' });
      const wait = begin(req); if (wait) return res.status(429).json({ ok: false, error: waitText(wait) });
      if (!same(await scrypt(code, row!.salt), row!.hash)) { console.log('[lock] wrong passcode'); return res.status(403).json({ ok: false, error: 'Wrong passcode.' }); }
      right(req); give(req, res); console.log('[lock] a device was unlocked');
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ ok: false, error: 'Could not check the passcode. Try again.' }); }
  });

  /** The first passcode, or a new one: with the PIN, or (to change it) the present passcode. */
  app.post('/api/lock/set', json, async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const code = digits(req.body?.passcode);
      if (!code) return res.status(400).json({ ok: false, error: 'Choose 6 digits.' });
      if (weakPasscode(code)) return res.status(400).json({ ok: false, error: 'Too easy to guess. Choose other digits.' });
      if (row || D.pinConfigured()) {
        const wait = begin(req); if (wait) return res.status(429).json({ ok: false, error: waitText(wait) });
        const current = digits(req.body?.current);
        const good = D.pinOk(req.body?.pin) || (!!row && !!current && same(await scrypt(current, row.salt), row.hash));
        if (!good) { console.log('[lock] a new passcode was refused: wrong PIN'); return res.status(403).json({ ok: false, error: 'Wrong PIN.' }); }
        right(req);
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const next = { salt, hash: await scrypt(code, salt), secret: crypto.randomBytes(32).toString('hex') };
      D.db.prepare('INSERT INTO app_lock (id, salt, hash, secret, updated_at) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, secret = excluded.secret, updated_at = excluded.updated_at')
        .run(next.salt, next.hash, next.secret, now());
      row = next; give(req, res); console.log('[lock] a passcode was set; every other device is asked for it');
      try { D.onNewPasscode?.(); } catch (e) { /* the sockets close by themselves */ }
      res.json({ ok: true });
    } catch (e: any) { console.error('[lock] could not save the passcode:', e?.message || e); res.status(500).json({ ok: false, error: 'Could not save the passcode. Try again.' }); }
  });

  /** Lock this device now. */
  app.post('/api/lock/close', (req: any, res: any) => { setCookie(req, res, '', 0); res.json({ ok: true }); });

  console.log(`[lock] ${active() ? 'on' : row ? 'switched off by APP_LOCK' : 'no passcode chosen yet: the app is open'}`);
  return { allowed };
}
