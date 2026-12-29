// npx tsx server/app_lock.test.ts
import express from 'express'; import http from 'http'; import Database from 'better-sqlite3'; import { WebSocketServer, WebSocket } from 'ws';
import { registerAppLock, internalHeaders, isOpenRoute, KEEP_MS, WINDOW_MS } from './app_lock';
let fails = 0, checks = 0; const say = console.log.bind(console); console.log = () => {};
const ok = (c: boolean, m: string) => { checks++; if (!c) { fails++; say('FAIL', m); } };
let t = Date.now(), closed = 0, orders = 0; const PIN = '482915'; const db = new Database(':memory:');
async function start() {
  const app = express(); let wss: any;
  const lock = registerAppLock(app, { db, pinOk: (g) => g === PIN, pinConfigured: () => true, now: () => t, onNewPasscode: () => { closed++; for (const c of wss.clients) c.close(4401); } });
  app.post('/api/orders', (_q, r) => { orders++; r.json({ success: true }); }); app.get('/api/positions-live', (_q, r) => { r.json({ success: true }); });
  app.get('/api/research/fut-ticks', (_q, r) => { r.json({ ok: true }); }); app.get('/', (_q, r) => { r.send('page'); });
  const srv = http.createServer(app); wss = new WebSocketServer({ server: srv, path: '/api/ws', verifyClient: ({ req }: any) => lock.allowed(req) });
  await new Promise<void>((r) => srv.listen(0, r)); const port = (srv.address() as any).port;
  const call = async (method: string, path: string, o: { cookie?: string; body?: any; ip?: string; headers?: any } = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.body ? { 'content-type': 'application/json' } : {}), 'x-real-ip': o.ip || '1.1.1.1', ...o.headers }, body: o.body ? JSON.stringify(o.body) : undefined });
    const raw = r.headers.get('set-cookie') || ''; let j: any = null; try { j = await r.json(); } catch { } return { s: r.status, j, raw, cookie: raw.split(';')[0], h: r.headers };
  };
  const ws = (cookie?: string) => new Promise<string>((res) => { const w = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, { headers: cookie ? { cookie } : {} }); w.on('open', () => { res('open'); }); w.on('error', () => res('refused')); });
  return { call, ws, stop: () => { wss.clients.forEach((c: any) => c.terminate()); srv.close(); } };
}
let S = await start(), { call, ws } = S;
// no passcode yet: open, as before
ok((await call('POST', '/api/orders')).s === 200 && orders === 1, 'open until a passcode is chosen'); ok(await ws() === 'open', 'socket open too');
let r = await call('GET', '/api/lock/status'); ok(r.j.set === false && r.j.locked === false && r.j.needsPin === true, 'status: not set');
// choosing it
ok((await call('POST', '/api/lock/set', { body: { passcode: '739146' } })).s === 403, 'a stranger without the PIN cannot choose it');
ok((await call('POST', '/api/lock/set', { body: { passcode: '123456', pin: PIN } })).s === 400, 'weak one refused'); ok((await call('POST', '/api/lock/set', { body: { passcode: '73914', pin: PIN } })).s === 400, '5 digits refused');
r = await call('POST', '/api/lock/set', { body: { passcode: '739146', pin: PIN }, headers: { 'x-forwarded-proto': 'https' } }); const mine = r.cookie;
ok(r.s === 200 && /HttpOnly/.test(r.raw) && /Secure/.test(r.raw) && /SameSite=Lax/.test(r.raw) && closed === 1, 'set, with a safe cookie, sockets closed');
ok(!JSON.stringify(db.prepare('SELECT * FROM app_lock').all()).includes('739146'), 'the passcode is not in the database');
// locked out without the cookie, whatever the spelling of the path
for (const p of ['/api/orders', '/API/orders', '/api/Orders/', '/api/orders?key=x', '/api/research/../orders']) { const x = await call('POST', p); ok(x.s === 401 && x.j.locked && x.h.get('x-app-locked') === '1', `locked: POST ${p} gave ${x.s}`); }
for (const p of ['//api/orders', '/%61pi/orders']) await call('POST', p);
ok(orders === 1, 'no order went through'); ok((await call('GET', '/api/positions-live')).s === 401, 'positions locked'); ok(await ws() === 'refused', 'socket refused');
ok((await call('GET', '/')).s === 200, 'the page itself is served'); ok((await call('GET', '/api/research/fut-ticks')).s === 200, 'research prices still open');
ok((await call('POST', '/api/orders', { headers: { 'x-app-internal': 'guess' } })).s === 401, 'a guessed internal header is refused');
ok((await call('POST', '/api/orders', { headers: internalHeaders() })).s === 200, 'the server can call itself');
ok((await call('POST', '/api/orders', { cookie: mine })).s === 200, 'the unlocked device can order'); ok(await ws(mine) === 'open', 'its socket opens');
const [e, n, g] = mine.split('=')[1].split('.');
for (const c of [`nqt_unlock=${Number(e) + 9e9}.${n}.${g}`, `nqt_unlock=${e}.${n}.${'0'.repeat(64)}`, 'nqt_unlock=', 'nqt_unlock=..']) ok((await call('GET', '/api/positions-live', { cookie: c })).s === 401, 'a forged cookie is refused');
// unlocking and guessing
r = await call('POST', '/api/lock/open', { body: { passcode: '739146' }, ip: '2.2.2.2' }); const second = r.cookie; ok(r.s === 200 && (await call('GET', '/api/positions-live', { cookie: second })).s === 200, 'a second device unlocks');
const many = await Promise.all(Array.from({ length: 12 }, () => call('POST', '/api/lock/open', { body: { passcode: '111112' }, ip: '3.3.3.3' })));
ok(many.filter((x) => x.s === 403).length === 5 && many.filter((x) => x.s === 429).length === 7, 'five guesses, even all at once');
ok((await call('POST', '/api/lock/open', { body: { passcode: '739146' }, ip: '3.3.3.3' })).s === 429, 'then even the right one waits'); ok((await call('GET', '/api/positions-live', { cookie: mine })).s === 200, 'an unlocked device is not touched');
ok((await call('POST', '/api/lock/set', { body: { passcode: '802613', pin: PIN }, ip: '3.3.3.3' })).s === 429, 'nor can the PIN be guessed that way');
for (let i = 0; i < 40; i++) await call('POST', '/api/lock/open', { body: { passcode: '111112' }, ip: `9.9.9.${i}` }); ok((await call('POST', '/api/lock/open', { body: { passcode: '111112' }, ip: '8.8.8.8' })).s === 429, 'many addresses together are held as well');
t += WINDOW_MS + 1; ok((await call('POST', '/api/lock/open', { body: { passcode: '739146' }, ip: '3.3.3.3' })).s === 200, 'after 15 minutes it can be tried again');
// a restart keeps it; use renews it; 30 idle days end it
S.stop(); S = await start(); ({ call, ws } = S); ok((await call('GET', '/api/positions-live')).s === 401 && (await call('GET', '/api/positions-live', { cookie: mine })).s === 200, 'a restart keeps the lock and the unlocked devices');
t += 10 * 86400000; r = await call('GET', '/api/lock/status', { cookie: mine }); ok(!!r.cookie && !r.j.locked, 'renewed by use'); const renewed = r.cookie;
t += KEEP_MS - 86400000; ok((await call('GET', '/api/positions-live', { cookie: mine })).s === 401 && (await call('GET', '/api/positions-live', { cookie: renewed })).s === 200, 'the old cookie ends, the renewed one lasts');
// changing it, forgetting it, locking, the switch
r = await call('POST', '/api/lock/set', { body: { passcode: '802613', pin: PIN }, ip: '4.4.4.4' }); ok(r.s === 200 && (await call('GET', '/api/positions-live', { cookie: renewed })).s === 401 && (await call('GET', '/api/positions-live', { cookie: r.cookie })).s === 200, 'a new passcode locks the other devices');
ok((await call('POST', '/api/lock/open', { body: { passcode: '739146' }, ip: '5.5.5.5' })).s === 403, 'the old passcode is dead'); ok(/Max-Age=0/.test((await call('POST', '/api/lock/close')).raw), 'lock now clears the cookie');
process.env.APP_LOCK = 'off'; ok((await call('GET', '/api/positions-live')).s === 200, 'APP_LOCK=off opens it'); delete process.env.APP_LOCK;
ok(isOpenRoute('POST', '/api/bias/morning') && !isOpenRoute('POST', '/api/bias/morning', { dry: '1' }) && !isOpenRoute('GET', '/api/bias/ai') && !isOpenRoute('POST', '/api/research/dhan-rolling') && !isOpenRoute('DELETE', '/api/triggers/1'), 'open routes are only the named ones');
S.stop(); say(fails ? `${fails} of ${checks} failed` : `all ${checks} checks pass`); process.exit(fails ? 1 : 0);
