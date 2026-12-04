// The phone's candle store against an imitation server. Run: npx tsx src/lib/taStore.test.ts
import assert from 'node:assert/strict';
import { loadTa, peekTa, peekTaWhole, taStoreStats, __taStoreForTest, FIRST_BARS } from './taStore';
import { sliceTa } from './taDelta';

const IST = 5.5 * 3600000;
let now = Date.parse('2026-12-04T11:00:20+05:30');
const day0 = Date.parse('2026-10-26T00:00:00+05:30');
// the server's list for a token: 1-minute candles, 09:15-15:29 on weekdays, up to the clock
const official = (t: number, salt: number) => { const b = 100 + salt + Math.sin(t / 3.7e6) * 20; return { open: +b.toFixed(2), high: +(b + 2).toFixed(2), low: +(b - 2).toFixed(2), close: +(b + 0.5).toFixed(2) }; };
const corrections = new Map<string, any>();      // time -> override (the broker correcting an old candle)
function serverList(token: string) {
  const out: any[] = []; const salt = Number(token) % 50;
  for (let t = day0; t <= now; t += 60000) {
    const ist = new Date(t + IST), wd = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (wd === 0 || wd === 6 || m < 555 || m >= 930) continue;
    const o = official(t, salt); const forming = now < t + 60000;
    const iso = new Date(t).toISOString();
    const c = { time: iso, ...o, close: forming ? +(o.open + (now - t) / 60000).toFixed(2) : o.close, volume: 100, rsi14: 50 };
    out.push(corrections.get(token + iso) ? { ...c, ...corrections.get(token + iso) } : c);
  }
  return { timeframe: 1, spot: out[out.length - 1].close, candles: out };
}
let deltaOn = true, failNext = 0, status = 200, staleNext = 0;
const urls: string[] = [];
let sent = 0;
const gate: { open?: () => void; p?: Promise<void> } = {};
const fetcher = async (url: string) => {
  urls.push(url);
  if (gate.p && /&pri=normal$/.test(url)) await gate.p;          // holds the whole list coming behind a first picture
  if (failNext > 0) { failNext--; return { ok: false, status, text: async () => '' }; }
  const q = new URL('http://x' + url).searchParams;
  const data = serverList(q.get('token')!);
  let body = deltaOn ? sliceTa(data, { since: Number(q.get('since') || 0), bars: Number(q.get('bars') || 0) }) : data;
  if (staleNext > 0) { staleNext--; body = { ...body, servedStale: true }; }
  const text = JSON.stringify(body); sent += text.length;
  return { ok: true, status: 200, text: async () => text };
};
const same = (a: any, b: any) => { assert.equal(a.candles.length, b.candles.length); for (let i = 0; i < a.candles.length; i++) assert.deepEqual(a.candles[i], b.candles[i], 'candle ' + i); };
let n = 0; const ok = (m: string) => { n++; console.log('  ok  ' + m); };

(async () => {
  __taStoreForTest({ fetcher, clock: () => now });

  // 1. a chart never seen: the newest candles first, the whole list behind them
  { let whole: any = null; const T = '900101';
    const first = await loadTa(1, T, 'NIFTY26D0825800CE', { pri: 'main', first: true, onWhole: (d) => { whole = d; } });
    assert.equal(first.candles.length, FIRST_BARS); assert.equal(first.partial, true);
    assert.match(urls[0], /pri=main&bars=1500$/);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(whole, 'the whole list landed and was handed over'); assert.match(urls[1], /pri=normal$/);
    same(whole, serverList(T)); assert.equal(peekTaWhole(1, T)!.data, whole);
    ok(`first picture of ${first.candles.length} candles, then the whole ${whole.candles.length} behind it`); }

  // 2. from then on only today's candles travel, and the result is the server's list exactly
  { const T = '900101'; let fullBytes = JSON.stringify(serverList(T)).length;
    for (const step of [15000, 15000, 45000, 600000, 3 * 3600000]) {
      now += step; urls.length = 0; sent = 0;
      const d = await loadTa(1, T, 'X', { pri: 'normal' });
      assert.match(urls[0], /since=\d+$/); assert.equal(urls.length, 1);
      same(d, serverList(T)); assert.equal(d.since, undefined); assert.equal(d.sig, undefined);
      assert.ok(sent < fullBytes / 8, `${sent} bytes, against ${fullBytes} for the whole list`);
    }
    ok(`five refreshes through the day: each the server's own list, at most an eighth of the bytes`); }

  // 3. an old candle corrected on the server: the fingerprint disagrees, the whole list is asked for once
  { const T = '900101'; const d0 = peekTa(1, T); const old = d0.candles[d0.candles.length - 900];
    corrections.set(T + old.time, { high: old.high + 7 });
    now += 15000; urls.length = 0;
    const d = await loadTa(1, T, 'X', { pri: 'normal' });
    assert.equal(urls.length, 2); assert.match(urls[0], /since=/); assert.doesNotMatch(urls[1], /since=|bars=/);
    same(d, serverList(T)); assert.equal(taStoreStats().refused, 1);
    now += 15000; urls.length = 0; await loadTa(1, T, 'X'); assert.equal(urls.length, 1, 'and after that, today only again');
    ok('a corrected old candle is noticed and the whole list fetched once'); }

  // 4. a copy refreshed a moment ago by another reader is handed over without asking
  { const T = '900101'; urls.length = 0;
    const d = await loadTa(1, T, 'X', { pri: 'bg', maxAgeMs: 12000 });
    assert.equal(urls.length, 0); assert.equal(d, peekTa(1, T));
    now += 13000; await loadTa(1, T, 'X', { pri: 'bg', maxAgeMs: 12000 }); assert.equal(urls.length, 1);
    ok('a reader content with a 12-second-old copy is not sent to the server'); }

  // 5. two readers at once share one request; a more urgent one sends its own
  { const T = '900202'; await loadTa(5, T, 'Y'); now += 15000; urls.length = 0;
    const [a, b] = await Promise.all([loadTa(5, T, 'Y', { pri: 'bg' }), loadTa(5, T, 'Y', { pri: 'bg' })]);
    assert.equal(urls.length, 1); assert.equal(a, b);
    now += 15000; urls.length = 0;
    await Promise.all([loadTa(5, T, 'Y', { pri: 'bg' }), loadTa(5, T, 'Y', { pri: 'main' })]);
    assert.equal(urls.length, 2); assert.match(urls[1], /pri=main/);
    ok('two background readers: one request; the chart on screen does not wait behind a background one'); }

  // 6. while the whole list is coming behind a first picture, the chart's own check shares it
  { const T = '900303'; urls.length = 0;
    let open!: () => void; gate.p = new Promise<void>((r) => { open = r; });
    const first = await loadTa(1, T, 'Z', { pri: 'main', first: true });
    assert.equal(first.partial, true);
    const check = loadTa(1, T, 'Z', { pri: 'main' });       // more urgent than the whole download, still no second one
    let early = false; void check.then(() => { early = true; });
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(early, false, 'it waited for the whole list');
    open(); gate.p = undefined;
    const d = await check; assert.ok(!d.partial); same(d, serverList(T));
    assert.equal(urls.filter((u) => !/bars=/.test(u)).length, 1, urls.join(' | '));
    ok('the whole list behind a first picture is downloaded once, whoever asks for it'); }

  // 7. a server that sends everything (TA_DELTA=0) still works, and a failure is passed on then forgotten
  { const T = '900202'; deltaOn = false; now += 15000;
    const d = await loadTa(5, T, 'Y'); assert.ok(!d.partial); assert.equal(d.candles.length, serverList(T).candles.length);
    deltaOn = true; failNext = 1; status = 429; now += 15000;
    await assert.rejects(loadTa(5, T, 'Y'), (e: any) => e.status === 429);
    const d2 = await loadTa(5, T, 'Y'); same(d2, serverList(T));
    ok('the whole list from a server without deltas is accepted; a 429 is passed on, and the next load works'); }

  // 7b. a copy the server says is old (it was busy fetching) does not replace a newer one held here
  { const T = '900202'; now += 15000; const held0 = peekTa(5, T);
    staleNext = 1; const d = await loadTa(5, T, 'Y', { pri: 'bg' });
    assert.equal(d, held0, 'the copy held is handed back');
    __taStoreForTest({ fetcher, clock: () => now }); staleNext = 1;
    const d2 = await loadTa(5, '900909', 'Q', { pri: 'bg', maxAgeMs: 60000 }); assert.equal(d2.servedStale, true);
    urls.length = 0; await loadTa(5, '900909', 'Q', { pri: 'bg', maxAgeMs: 60000 }); assert.equal(urls.length, 1, 'an old copy is not "fresh" to the next reader');
    ok('an old copy from a busy server never replaces a newer one, and is not counted as fresh'); }

  // 8. the oldest copy goes first when there are too many
  { __taStoreForTest({ fetcher, clock: () => now, maxKeys: 3 });
    for (const T of ['900401', '900402', '900403']) { await loadTa(15, T, 'S'); now += 1000; }
    await loadTa(15, '900401', 'S'); now += 1000;          // used again: no longer the oldest
    await loadTa(15, '900404', 'S');
    assert.ok(peekTa(15, '900401') && !peekTa(15, '900402') && peekTa(15, '900403') && peekTa(15, '900404'));
    __taStoreForTest({ fetcher, clock: () => now, maxCandles: 30000 });
    for (const T of ['900501', '900502', '900503', '900504']) { await loadTa(1, T, 'S'); now += 1000; }
    assert.ok(taStoreStats().candles <= 30000 + 11000); assert.ok(!peekTa(1, '900501'));
    ok('no more than the allowed number of lists, or of candles, are kept; the least recently used goes'); }

  console.log(`\ntaStore: all checks passed (${n})`);
})().catch((e) => { console.error(e); process.exit(1); });
