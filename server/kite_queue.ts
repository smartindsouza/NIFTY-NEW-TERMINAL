// WHO GOES FIRST TO ZERODHA (4 Dec 2026).
//
// Martin: "the switch between charts and tf takes a lot time to load or
// refresh. Fix it permanently or find a solution".
//
// Zerodha allows three history calls a second. Until now every such call took a
// number in ONE line, 350 ms apart, first come first served. A chart on screen
// is not one call but many: its own candles, and — since the breakers of other
// timeframes — six more timeframes, the exit zones' two, and the server's own
// warm-up loops. A newly opened option chart sent seven at once, and the log of
// 4 Dec shows in what order they were answered: 30 Min, 4 Hour, 15 Min, 5 Min,
// 1 Day, 1 Hour and, last, 3.3 seconds after the first, the timeframe he was
// looking at. On the test copy, with a broker as slow as the real one, a new
// option chart took 4.3 seconds to appear; 2.5 for the next.
//
// Now each call says what it is for:
//   0  the chart he is looking at (its first load, and its own 15-second check)
//   1  anything else that was asked for and is waited on
//   2  kept warm behind the scenes (other timeframes' breakers, warm-up loops)
// and the next call to go is always the most urgent one waiting, oldest first
// among equals. The limit itself is kept as a count — never more than three
// starts in any 1.05 s — instead of a fixed gap, with the less urgent calls
// still spaced 350 ms apart. So at most two of any three places in a second go
// to background work, and a call for the chart on screen finds a place free at
// once, however long the line behind it is.
//
// A call that has waited five seconds is moved up a class for each five, so
// nothing waits for ever behind a busy screen.
//
// A caller may raise the urgency of work already waiting (the same candles
// first wanted in the background and now wanted on screen): the urgency lives
// in a small shared cell, read when the next call is chosen.

export type KitePri = 0 | 1 | 2;
export interface PriCell { pri: number }

type Job = { cell: PriCell; seq: number; at: number; name: string; run: () => void };

let WINDOW_MS = 1050, MAX_IN_WINDOW = 3, SPACING_MS = 350, AGE_STEP_MS = 5000;
let starts: number[] = [];
let lastStart = 0, seq = 0;
let timer: any = null;
const queue: Job[] = [];
const stats = {
  started: [0, 0, 0], waitMs: [0, 0, 0], maxWaitMs: [0, 0, 0],
  longest: 0,        // the longest the line has been
};

const eff = (j: Job, now: number) => Math.max(0, j.cell.pri - Math.floor((now - j.at) / AGE_STEP_MS));

function waitFor(now: number, pri: number): number {
  // The clock was set back (the machine's time is corrected now and then): the
  // starts on record are "in the future" and would hold every call until the
  // clock caught up with them — an hour, if that is how far it moved. They are
  // forgotten instead; at worst three calls go a little early, once.
  if (now < lastStart) { starts = []; lastStart = 0; }
  while (starts.length && now - starts[0] >= WINDOW_MS) starts.shift();
  let w = 0;
  if (starts.length >= MAX_IN_WINDOW) w = Math.max(w, starts[0] + WINDOW_MS - now);
  if (pri > 0) w = Math.max(w, lastStart + SPACING_MS - now);
  return Math.max(0, w);
}

function pump() {
  if (timer) { clearTimeout(timer); timer = null; }
  while (queue.length) {
    const now = Date.now();
    let bi = 0, bp = eff(queue[0], now);
    for (let i = 1; i < queue.length; i++) {
      const p = eff(queue[i], now);
      if (p < bp || (p === bp && queue[i].seq < queue[bi].seq)) { bi = i; bp = p; }
    }
    const w = waitFor(now, bp);
    if (w > 0) { timer = setTimeout(pump, w); return; }
    const job = queue.splice(bi, 1)[0];
    starts.push(now); lastStart = now;
    const cls = Math.max(0, Math.min(2, job.cell.pri)), waited = now - job.at;
    stats.started[cls]++; stats.waitMs[cls] += waited; if (waited > stats.maxWaitMs[cls]) stats.maxWaitMs[cls] = waited;
    job.run();
  }
}

/**
 * Run `fn` (one call to Zerodha) when its turn comes. `cell.pri` is its urgency
 * and may be lowered (made more urgent) while it waits — call kiteQueueBump() after.
 */
export function scheduleKite<T>(fn: () => Promise<T>, cell: PriCell = { pri: 1 }, name = ''): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push({
      cell, seq: seq++, at: Date.now(), name,
      run: () => { let p: Promise<T>; try { p = fn(); } catch (e) { reject(e); return; } Promise.resolve(p).then(resolve, reject); },
    });
    if (queue.length > stats.longest) stats.longest = queue.length;
    pump();
  });
}

/** An urgency was changed: choose again. */
export function kiteQueueBump() { if (queue.length) pump(); }

/** For /api/diagnostics: how many calls of each class have gone, and how long they waited for their turn. */
export function kiteQueueStats() {
  const avg = (i: number) => (stats.started[i] ? Math.round(stats.waitMs[i] / stats.started[i]) : 0);
  return {
    waiting: queue.length, longestLine: stats.longest,
    onScreen: { calls: stats.started[0], avgWaitMs: avg(0), maxWaitMs: stats.maxWaitMs[0] },
    askedFor: { calls: stats.started[1], avgWaitMs: avg(1), maxWaitMs: stats.maxWaitMs[1] },
    background: { calls: stats.started[2], avgWaitMs: avg(2), maxWaitMs: stats.maxWaitMs[2] },
  };
}

/** Tests only: small numbers so a test runs in milliseconds, and a clean start. */
export function __kiteQueueForTest(o: { windowMs?: number; max?: number; spacingMs?: number; ageStepMs?: number } = {}) {
  WINDOW_MS = o.windowMs ?? 1050; MAX_IN_WINDOW = o.max ?? 3; SPACING_MS = o.spacingMs ?? 350; AGE_STEP_MS = o.ageStepMs ?? 5000;
  starts = []; lastStart = 0; queue.length = 0; if (timer) { clearTimeout(timer); timer = null; }
  stats.started = [0, 0, 0]; stats.waitMs = [0, 0, 0]; stats.maxWaitMs = [0, 0, 0]; stats.longest = 0;
}
