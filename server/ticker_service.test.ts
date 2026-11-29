// A second Zerodha login while the feed is running must not stop the server.   npx tsx server/ticker_service.test.ts
// Each part runs in its own process, because what is being tested is whether the process survives.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const run = (body: string) => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', PRE + body], { cwd: path.join(here, '..'), encoding: 'utf8', timeout: 60000 });
// a stand-in for ws.kite.trade: notes each connection's login, the subscribe messages it gets, and sends a heartbeat every second
const PRE = `
import { WebSocketServer } from 'ws';
const wss = new WebSocketServer({ port: 0 }); await new Promise((r) => wss.once('listening', r));
const root = 'ws://127.0.0.1:' + wss.address().port + '/';
const conns = [];
wss.on('connection', (sock, req) => { const c = { token: new URL(req.url, 'http://x').searchParams.get('access_token'), open: true, subs: 0, sock }; conns.push(c);
  sock.on('message', (m) => { try { if (JSON.parse(String(m)).a === 'subscribe') c.subs++; } catch (e) {} });
  sock.on('close', () => { c.open = false; clearInterval(hb); }); const hb = setInterval(() => { try { sock.send(Buffer.alloc(1)); } catch (e) {} }, 1000); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = () => conns.filter((c) => c.open);
const out = (o) => { console.log('RESULT ' + JSON.stringify(o)); process.exit(0); };
`;
let n = 0; const ok = (name: string) => { n++; console.log('ok', name); };
const result = (r: any) => { const m = /RESULT (.*)/.exec(r.stdout || ''); return m ? JSON.parse(m[1]) : null; };

// AS IT WAS (what startTicker did until now, with the library used directly)
let r = run(`
import { KiteTicker } from 'kiteconnect';
let t = new KiteTicker({ api_key: 'k', access_token: 'tokA', root }); t.autoReconnect(true, 50, 5); t.on('close', () => {}); t.connect(); await wait(600);
t.autoReconnect(false); t.disconnect();                                     // the 11 Nov guard
t = new KiteTicker({ api_key: 'k', access_token: 'tokB', root }); t.autoReconnect(true, 50, 5); t.connect();
await wait(1500); out({ survived: true });
`);
assert.equal(r.status, 1); assert.equal(result(r), null); ok('as it was: a second login with the feed running ends the process (exit code 1, nothing printed)');

// NOW, through ticker_service
r = run(`
import { startTicker, setSubscriptions, isTickerConnected, __setKiteTickerRootForTest } from './server/ticker_service.ts';
__setKiteTickerRootForTest(root); setSubscriptions([256265, 265]);
let ticks = 0; const onTick = () => { ticks++; };
startTicker('k', 'tokA', onTick); await wait(700);
const s1 = { open: open().map((c) => c.token), up: isTickerConnected() };
startTicker('k', 'tokB', onTick); await wait(1500);                          // he logs in again
const s2 = { open: open().map((c) => c.token), up: isTickerConnected(), subsOnNew: open()[0]?.subs, total: conns.length };
startTicker('k', 'tokC', onTick); await wait(1500);                          // and again
const s3 = { open: open().map((c) => c.token), up: isTickerConnected(), subsOnNew: open()[0]?.subs, total: conns.length };
open()[0].sock.terminate(); await wait(300); const down = isTickerConnected();   // the line drops by itself
await wait(13000);
const s4 = { open: open().map((c) => c.token), up: isTickerConnected(), subsOnNew: open()[0]?.subs, total: conns.length };
for (const c of open()) c.sock.terminate(); wss.close(); await wait(200);        // Zerodha itself goes away for a while
await wait(12000);
out({ s1, s2, s3, down, s4, aliveWithNoServer: true });
`);
const v = result(r);
assert.ok(v, `the process did not finish: exit ${r.status} ${String(r.stderr).slice(-400)}`);
assert.deepEqual(v.s1, { open: ['tokA'], up: true }); ok('first login: one socket, with that login');
assert.deepEqual(v.s2.open, ['tokB']); assert.equal(v.s2.up, true); assert.equal(v.s2.total, 2); ok('second login with the feed running: the process lives, the old socket is closed, ONE new socket carries the new login');
assert.equal(v.s2.subsOnNew, 1); ok('the instruments are subscribed once on it (handlers are not registered twice)');
assert.deepEqual(v.s3.open, ['tokC']); assert.equal(v.s3.total, 3); assert.equal(v.s3.subsOnNew, 1); ok('a third login: the same');
assert.equal(v.down, false); assert.deepEqual(v.s4.open, ['tokC']); assert.equal(v.s4.up, true); assert.equal(v.s4.subsOnNew, 1); assert.ok(v.s4.total >= 4 && v.s4.total <= 5); ok(`a dropped line after that comes back by itself (${v.s4.total - 3} reconnect), where the library alone would have ended the process`);
assert.equal(v.aliveWithNoServer, true); ok('with the far end gone altogether for 12 s the process is still running, still trying');
console.log(`\n${n} passed`);
