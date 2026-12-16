// WATCHLISTS, SCORE HISTORY AND ALERTS (Phase 6, 16 Dec 2026).
// Kept on the server (the same JSON file as the screener's list), so the phone,
// the desktop and the terminal's page all show the same lists. Twice a day each
// watched stock is read again and compared with its last snapshot; what changed
// becomes an alert in the app and, if switched on, one Telegram message a stock
// through the terminal's own bot. Every scored stock also gets a light history
// (date, score), so any stock opened later shows where its score has been.
module.exports = function init({ store, recordFor, surveillance, universe, refresh }) {
  const W = store.obj('watch', { lists: [{ id: 'main', name: 'Watchlist', paths: [] }], telegram: true, names: {} });
  if (!Array.isArray(W.lists) || !W.lists.length) W.lists = [{ id: 'main', name: 'Watchlist', paths: [] }];
  W.names = W.names || {}; if (W.telegram === undefined) W.telegram = true;
  const H = store.obj('hist', {});       // watched: path -> [snapshot]
  const L = store.obj('histAll', {});    // every scored stock: path -> [[date, score]]
  const A = store.obj('alerts', { items: [], seq: 0 });
  const state = { lastCheck: null, running: false, lastTelegram: null };

  const today = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const watched = () => [...new Set(W.lists.flatMap((l) => l.paths))];
  const band = (s) => (s == null ? 'not scored' : s >= 80 ? 'Strong candidate' : s >= 65 ? 'Worth researching' : s >= 50 ? 'Needs caution' : 'Avoid / investigate');
  const sgn = (v, d = 0) => (v > 0 ? '+' : '') + (Math.round(v * 10 ** d) / 10 ** d);

  function survText(sv) {
    if (!sv || !sv.available) return null; // unknown, not "clear"
    const t = [];
    if (sv.suspended) t.push('suspended');
    if (sv.gsm) t.push(sv.gsm.ibc ? 'GSM with insolvency' : `GSM stage ${sv.gsm.stage}`);
    if (sv.asm) t.push(`${sv.asm.term === 'L' ? 'long-term' : 'short-term'} ASM stage ${sv.asm.stage}`);
    if (sv.esm) t.push(`ESM stage ${sv.esm.stage}`);
    if (sv.series && /^(BE|BZ|ST|SZ)$/.test(sv.series)) t.push(`series ${sv.series}`);
    return t.join(', ') || 'clear';
  }
  function snap(r) {
    const sv = surveillance.lookup(/^\d+$/.test(r.s || '') ? null : r.s);
    return { d: today(), n: r.n, score: r.score, sc: r.sc, cap: r.scap, capWhy: (r.caps || [])[0] || '', val: r.val, pe: r.pe, price: r.price, mos: r.mos, qd: r.qd, qSales: r.qSales, qProfit: r.qProfit, promoter: r.promoter, pledge: r.pledge, surv: survText(sv) };
  }
  // What changed between two snapshots, in plain words.
  function diff(a, b) {
    const out = [], add = (kind, text) => out.push({ kind, text });
    if (a.qd && b.qd && a.qd !== b.qd) add('results', `New results for ${b.qd}: ${b.qSales != null ? `sales ${sgn(b.qSales)}%` : 'sales n/a'} and ${b.qProfit != null ? `profit ${sgn(b.qProfit)}%` : 'profit n/a'} against the same quarter last year.`);
    if (a.score != null && b.score != null && (Math.abs(b.score - a.score) >= 5 || band(a.score) !== band(b.score))) add('score', `Score ${b.score > a.score ? 'up' : 'down'} from ${a.score} to ${b.score}${band(a.score) !== band(b.score) ? `: now “${band(b.score)}”, was “${band(a.score)}”` : ''}.`);
    if (a.score != null && b.score == null) add('score', 'No longer scored: key figures have gone missing.');
    if (a.val && b.val && a.val !== b.val) add('valuation', `Valuation verdict changed from ${a.val} to ${b.val}${b.pe ? ` (P/E ${b.pe})` : ''}.`);
    if (b.cap != null && a.cap != null && b.cap < a.cap) add('governance', `New red flag holding the score at ${b.cap} or less: ${b.capWhy}`);
    if (a.promoter != null && b.promoter != null && Math.abs(b.promoter - a.promoter) >= 1) add('governance', `Promoter holding ${b.promoter > a.promoter ? 'rose' : 'fell'} from ${a.promoter}% to ${b.promoter}%.`);
    if ((a.pledge ?? null) !== (b.pledge ?? null) && (b.pledge != null ? (a.pledge == null || Math.abs(b.pledge - a.pledge) >= 5) : true)) add('governance', b.pledge != null ? `Promoter pledge now flagged at ${b.pledge}% of their holding${a.pledge != null ? ` (was ${a.pledge}%)` : ''}.` : 'The promoter pledge warning has gone.');
    if (a.surv != null && b.surv != null && a.surv !== b.surv) add('regulatory', b.surv === 'clear' ? `Off NSE’s surveillance lists (was: ${a.surv}).` : `NSE surveillance status is now: ${b.surv}${a.surv === 'clear' ? '' : ` (was: ${a.surv})`}.`);
    return out;
  }
  async function telegram(text, path) {
    const base = (process.env.TERMINAL_URL || '').replace(/\/$/, '');
    if (!base || !process.env.TERMINAL_KEY) return { ok: false, why: 'Not connected to the terminal’s Telegram bot' };
    try {
      const r = await fetch(`${base}/api/fundamentals-notify?key=${encodeURIComponent(process.env.TERMINAL_KEY)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, url: path ? `${process.env.PUBLIC_URL || 'https://fundamentals-production.up.railway.app'}/?s=${encodeURIComponent(path)}` : undefined }), signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({}));
      state.lastTelegram = { at: new Date().toISOString(), ok: r.ok, why: j.error || null };
      return { ok: r.ok, why: j.error || (r.ok ? null : 'The terminal refused the message (' + r.status + ')') };
    } catch (e) { return { ok: false, why: 'The terminal did not answer' }; }
  }
  function raise(p, name, found) {
    for (const f of found) { A.items.unshift({ id: ++A.seq, at: new Date().toISOString(), p, n: name, kind: f.kind, text: f.text, read: 0 }); }
    if (A.items.length > 300) A.items.length = 300;
    store.touch();
  }

  // Read every watched stock again, record a snapshot, and alert on what changed.
  async function check(opts = {}) {
    if (state.running) return { busy: true };
    state.running = true; let alerts = 0;
    try {
      for (const p of watched()) {
        let r; try { if (opts.fresh && refresh) await refresh(p); r = await recordFor(p); } catch (e) { console.error('[watch]', p, e.message); continue; }
        if (!r) continue;
        const s = snap(r), h = H[p] || (H[p] = []), prev = h[h.length - 1];
        W.names[p] = r.n;
        if (prev) {
          const found = diff(prev, s);
          if (found.length) { raise(p, r.n, found); alerts += found.length; if (W.telegram) await telegram(`📊 ${r.n}\n` + found.map((f) => '• ' + f.text).join('\n'), p); }
        }
        if (prev && prev.d === s.d) h[h.length - 1] = s; else h.push(s);
        if (h.length > 400) h.splice(0, h.length - 400);
        store.touch();
        if (opts.fresh) await new Promise((z) => setTimeout(z, 1500));
      }
      // The light history for every scored stock: a point when the score moves 3+ or a month has passed.
      const d = today();
      for (const o of universe().rows) {
        if (o.score == null) continue;
        const a = L[o.p] || (L[o.p] = []), last = a[a.length - 1];
        if (!last || Math.abs(last[1] - o.score) >= 3 || (new Date(d) - new Date(last[0])) / 864e5 >= 30) { if (last && last[0] === d) last[1] = o.score; else a.push([d, o.score]); if (a.length > 120) a.shift(); }
      }
      store.touch();
      state.lastCheck = new Date().toISOString();
    } finally { state.running = false; }
    return { alerts };
  }
  // 08:50 IST (after the night's read and NSE's lists) and 19:30 IST (after the day's results).
  function schedule() {
    setInterval(() => { const t = new Date(Date.now() + 5.5 * 3600 * 1000), m = t.getUTCHours() * 60 + t.getUTCMinutes(); if (m === 8 * 60 + 50 || m === 19 * 60 + 30) check({ fresh: true }).catch((e) => console.error('[watch] check failed', e)); }, 60 * 1000);
    setTimeout(() => check().catch(() => {}), 90 * 1000); // a baseline after a restart; no fresh reads
  }

  function view() {
    const rows = new Map(universe().rows.map((o) => [o.p, o]));
    const stock = (p) => {
      const o = rows.get(p), h = H[p] || [], first = h[0], last = h[h.length - 1];
      const base = o && o.deep ? { n: o.n, s: o.s, ind: o.ind, score: o.score, sc: o.sc, scap: o.scap, scorable: o.scorable, val: o.val, price: o.price, pe: o.pe, mcap: o.mcap, qd: o.qd, risk: o.risk ?? null }
        : { n: W.names[p] || (last && last.n) || p.split('/')[2], score: last ? last.score : null, sc: last ? last.sc : null, scap: last ? last.cap : null, scorable: last && last.score != null ? 1 : 0, val: last ? ({ Undervalued: 'U', 'Fairly valued': 'F', Overvalued: 'O' }[last.val] || '') : '', price: (o && o.price) ?? (last ? last.price : null), pe: (o && o.pe) ?? (last ? last.pe : null), mcap: o ? o.mcap : null, qd: last ? last.qd : '' };
      return Object.assign(base, { p, since: first ? first.d : null, score0: first ? first.score : null, price0: first ? first.price : null, surv: last ? last.surv : null, points: h.length });
    };
    return { lists: W.lists.map((l) => ({ id: l.id, name: l.name, stocks: l.paths.map(stock) })), telegram: !!W.telegram, telegramReady: !!(process.env.TERMINAL_URL && process.env.TERMINAL_KEY), alerts: A.items.slice(0, 80), unread: A.items.filter((x) => !x.read).length, lastCheck: state.lastCheck };
  }
  const list = (id) => W.lists.find((l) => l.id === id) || W.lists[0];
  async function act(b) {
    const op = b.op, p = String(b.path || '');
    if (op === 'add' && p.startsWith('/company/')) {
      const l = list(b.list); if (l.paths.length >= 100) return { error: 'A list holds 100 stocks at most' };
      if (!l.paths.includes(p)) l.paths.push(p);
      if (b.name) W.names[p] = String(b.name).slice(0, 120);
      store.touch();
      // The starting snapshot, so "since added" has something to measure from.
      if (!(H[p] && H[p].length)) { try { const r = await recordFor(p); if (r) { H[p] = [snap(r)]; W.names[p] = r.n; store.touch(); } } catch { } }
    } else if (op === 'remove') { const l = list(b.list); l.paths = l.paths.filter((x) => x !== p); store.touch(); }
    else if (op === 'newList') { const name = String(b.name || '').trim().slice(0, 40); if (!name) return { error: 'Give the list a name' }; if (W.lists.length >= 12) return { error: 'Twelve lists at most' }; W.lists.push({ id: 'l' + Date.now().toString(36), name, paths: [] }); store.touch(); }
    else if (op === 'renameList') { const name = String(b.name || '').trim().slice(0, 40); if (!name) return { error: 'Give the list a name' }; list(b.list).name = name; store.touch(); }
    else if (op === 'deleteList') { if (W.lists.length <= 1) return { error: 'The last list cannot be deleted' }; W.lists = W.lists.filter((l) => l.id !== b.list); store.touch(); }
    else if (op === 'readAll') { A.items.forEach((x) => { x.read = 1; }); store.touch(); }
    else if (op === 'telegram') { W.telegram = !!b.on; store.touch(); }
    else if (op === 'test') { const r = await telegram('📊 Fundamentals: this is a test alert. Alerts for your watched stocks will arrive here.'); return Object.assign(view(), { test: r }); }
    else if (op === 'checkNow') { const r = await check({ fresh: false }); return Object.assign(view(), { checked: r }); }
    else return { error: 'Unknown request' };
    return view();
  }
  const history = (p) => ({ snaps: H[p] || [], light: L[p] || [], watched: watched().includes(p) });
  return { view, act, history, check, schedule, diff };
};
