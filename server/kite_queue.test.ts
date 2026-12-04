import assert from 'node:assert/strict';
import { scheduleKite, kiteQueueBump, kiteQueueStats, __kiteQueueForTest } from './kite_queue';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0; const ok = (m: string) => { n++; console.log('  ok  ' + m); };

(async () => {
  // The real numbers, shrunk tenfold so the test takes a second: 3 starts in any 105 ms, the less urgent 35 ms apart.
  const fresh = () => __kiteQueueForTest({ windowMs: 105, max: 3, spacingMs: 35, ageStepMs: 100000 });

  // 1. Never more than three starts in any window, whatever is asked
  { fresh(); const t: number[] = []; const t0 = Date.now();
    await Promise.all(Array.from({ length: 10 }, () => scheduleKite(async () => { t.push(Date.now() - t0); }, { pri: 0 })));
    for (let i = 3; i < t.length; i++) assert.ok(t[i] - t[i - 3] >= 100, `starts ${i - 3}..${i} within a window: ${t.join(',')}`);
    assert.ok(t[2] < 30, 'the first three go at once: ' + t.join(','));
    ok('ten urgent calls: three at once, then never more than three in a window'); }

  // 2. The log of 4 Dec, replayed: six background timeframes asked first, then the chart on screen
  { fresh(); const order: string[] = []; const t0 = Date.now(); let mainAt = -1;
    const bg = ['30', '240', '15', '5', '1440', '60'].map((tf) => scheduleKite(async () => { order.push(tf); await sleep(20); }, { pri: 2 }, tf));
    await sleep(3);
    const main = scheduleKite(async () => { mainAt = Date.now() - t0; order.push('MAIN'); }, { pri: 0 }, 'main');
    await Promise.all([...bg, main]);
    assert.ok(order.indexOf('MAIN') <= 1, 'the chart on screen went second at the latest, not last: ' + order.join(' '));
    assert.ok(mainAt < 30, `and without waiting for a gap (${mainAt} ms)`);
    assert.deepEqual(order.filter((x) => x !== 'MAIN'), ['30', '240', '15', '5', '1440', '60'], 'the rest keep their order');
    ok(`six background calls then the chart on screen: order ${order.join(' ')}, the chart started after ${mainAt} ms`); }

  // 3. Background calls keep their gap, so a place is always free for the screen
  { fresh(); const t: number[] = []; const t0 = Date.now();
    await Promise.all(Array.from({ length: 5 }, () => scheduleKite(async () => { t.push(Date.now() - t0); }, { pri: 2 })));
    for (let i = 1; i < t.length; i++) assert.ok(t[i] - t[i - 1] >= 33, 'gap kept: ' + t.join(','));
    ok('background calls are spaced: ' + t.join(', ') + ' ms'); }

  // 4. Urgency raised while waiting (the same candles now wanted on screen)
  { fresh(); const order: string[] = [];
    const cells = ['a', 'b', 'c', 'd', 'e'].map(() => ({ pri: 2 }));
    const ps = ['a', 'b', 'c', 'd', 'e'].map((k, i) => scheduleKite(async () => { order.push(k); }, cells[i], k));
    cells[4].pri = 0; kiteQueueBump();
    await Promise.all(ps);
    assert.equal(order[0], 'a'); assert.equal(order[1], 'e', 'e jumped the line: ' + order.join(''));
    ok('a waiting call made urgent goes next: ' + order.join(' ')); }

  // 5. Nothing waits for ever: a background call ages into the front
  { __kiteQueueForTest({ windowMs: 105, max: 3, spacingMs: 35, ageStepMs: 60 }); const order: string[] = []; let stop = false;
    const old = scheduleKite(async () => { order.push('first'); }, { pri: 1 });
    const bgP = scheduleKite(async () => { order.push('BG'); }, { pri: 2 }, 'bg');
    // a steady stream of "asked for" calls that would otherwise always be ahead of it
    const feeder = (async () => { let i = 0; while (!stop && i < 40) { void scheduleKite(async () => { order.push('n' + i); }, { pri: 1 }); i++; await sleep(12); } })();
    await bgP; stop = true; await feeder; await old;
    assert.ok(order.indexOf('BG') < 12, 'the background call got its turn: position ' + order.indexOf('BG'));
    ok('a background call behind a steady stream still gets its turn (position ' + order.indexOf('BG') + ')'); }

  // 5b. The clock set back an hour does not hold the line for an hour
  { fresh(); const real = Date.now; let skew = 0; (Date as any).now = () => real() + skew;
    try {
      skew = 3600000; await scheduleKite(async () => 1, { pri: 1 });            // a start recorded "an hour ahead"
      skew = 0; const t0 = real();
      await scheduleKite(async () => 2, { pri: 1 });
      assert.ok(real() - t0 < 200, `it went after ${real() - t0} ms`);
    } finally { (Date as any).now = real; }
    ok('the clock set back an hour: the next call still goes at once'); }

  // 6. A call that throws, and one that rejects, do not stop the line
  { fresh();
    await assert.rejects(scheduleKite(() => { throw new Error('sync'); }, { pri: 0 }), /sync/);
    await assert.rejects(scheduleKite(async () => { throw new Error('async'); }, { pri: 0 }), /async/);
    assert.equal(await scheduleKite(async () => 7, { pri: 0 }), 7);
    const s = kiteQueueStats(); assert.equal(s.waiting, 0); assert.equal(s.onScreen.calls, 3);
    ok('a failing call is passed back to its caller and the next one runs'); }

  console.log(`\nkite_queue: all checks passed (${n})`);
})().catch((e) => { console.error(e); process.exit(1); });
