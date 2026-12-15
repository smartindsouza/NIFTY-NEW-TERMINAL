// "TAKE THIS TRADE?" — THE POP-UP FOR A TELEGRAM CALL WHILE AUTO TRADE IS OFF.
//
// Martin, 15 Dec 2026: "Whenever telegram auto trade is off I want a pop up
// notification asking whether to take the trade or not instead of taking them
// automatically". With auto trade Off a call from the channel used to be
// written down and skipped without a word. The server now holds it as a
// question for the ten minutes a call is good for (ASKED, NOT TAKEN in
// server/signal_trader.ts), and this is the question, on whatever screen the
// app is showing: the option, its entry range, SL and three targets, what it
// costs right now, what would be bought, and how long is left.
//
// Take buys it exactly as auto trade would have (the same limit, lots, SL and
// ladder); Skip drops it; so does saying nothing until the time runs out.
// Nothing is bought without the tap. The same question goes to Telegram with
// the same two buttons, for when the app is not open; whichever is answered
// first counts, and the other is told so.
//
// HOW IT HEARS OF ONE. The server says so on the app's live price line the
// moment the call is complete, since the entry range does not wait; and the
// app asks by itself every few seconds while it is on screen, which is how a
// copy opened after the call finds a question that is still open, and how it
// is taken down here when it was answered on Telegram.
//
// A tap outside the box does nothing: a real order hangs on this, and a
// stray touch must neither take it nor throw it away.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Send } from 'lucide-react';
import { toast } from 'sonner';
import { addWsMessageListener } from '../hooks/useWebSocket';
import { lockPageScroll } from '../lib/scrollLock';

interface Ask {
  id: number; underlying: string; strike: number; optionType: string; expiry: string | null; tradingsymbol: string | null;
  entryLow: number; entryHigh: number; sl: number; tps: number[]; cap: number; ltp: number | null;
  askUntil: number; lots: number | 'MAX'; maxLotsCap: number; lotSize: number | null; product: string;
}
interface AskState { asks: Ask[]; skew: number; channel: string | null; broker: string; brokerLoggedIn: boolean }

const rs = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) ? `₹${(Math.round(x * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: x % 1 ? 2 : 0, maximumFractionDigits: 2 })}` : '—');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const expiryText = (d: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : ''; };
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// Two rising notes, a little louder and longer than the market alerts' chime:
// this one is waiting for an answer. Silent where the browser will not play
// sound before a first touch.
function chime() {
  try {
    const AC: any = (window as any).AudioContext || (window as any).webkitAudioContext; if (!AC) return;
    const a = new AC(); const o = a.createOscillator(); const g = a.createGain();
    o.connect(g); g.connect(a.destination); o.frequency.value = 660; g.gain.value = 0.09;
    o.start(); o.frequency.setValueAtTime(880, a.currentTime + 0.14); o.frequency.setValueAtTime(1100, a.currentTime + 0.28); o.stop(a.currentTime + 0.46);
    setTimeout(() => { try { a.close(); } catch (e) {} }, 800);
  } catch (e) {}
  try { navigator.vibrate?.([120, 80, 120]); } catch (e) {}
}

export function SignalAsk() {
  const [st, setSt] = useState<AskState>({ asks: [], skew: 0, channel: null, broker: 'Zerodha', brokerLoggedIn: true });
  const [, setBeat] = useState(0);
  const [busy, setBusy] = useState<null | 'take' | 'skip'>(null);
  const rung = useRef(new Set<number>());
  // Answered here: kept off the screen until the server's list no longer has it.
  const gone = useRef(new Set<number>());

  const load = useCallback(async () => {
    try {
      if (document.visibilityState !== 'visible') return;
      const r = await fetch('/api/signals/ask');
      if (!r.ok) return;
      const j = await r.json();
      if (!j?.ok) return;
      const asks: Ask[] = (j.asks || []).filter((a: Ask) => !gone.current.has(a.id));
      for (const a of asks) if (!rung.current.has(a.id)) { rung.current.add(a.id); chime(); }
      setSt({ asks, skew: Number(j.now) - Date.now() || 0, channel: j.channel || null, broker: j.broker || 'Zerodha', brokerLoggedIn: j.brokerLoggedIn !== false });
    } catch (e) {}
  }, []);

  const open = st.asks.length > 0;
  // Every 1.5s while a question is up (its price and its clock are live), every
  // 8s otherwise; at once when the server announces one, and when the app comes
  // back to the front.
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { void load(); }, open ? 1500 : 8000);
    return () => window.clearInterval(t);
  }, [load, open]);
  useEffect(() => {
    const off = addWsMessageListener((m: any) => { if (m && m.type === 'signal-ask') void load(); });
    const vis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { off(); document.removeEventListener('visibilitychange', vis); };
  }, [load]);
  // The clock counts between the reads.
  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => setBeat((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [open]);
  useEffect(() => (open ? lockPageScroll(true) : undefined), [open]);

  const a = st.asks[0];
  if (!a) return null;
  const left = a.askUntil - (Date.now() + st.skew);
  if (left <= 0) return null;                       // out of time: the next read takes it off the list

  const answer = async (take: boolean) => {
    if (busy) return;
    setBusy(take ? 'take' : 'skip');
    try {
      const r = await fetch('/api/signals/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, take }) });
      const j = await r.json().catch(() => null);
      // Still a question (the broker is not logged in): it stays up, with the reason.
      if (j && !j.ok && j.status === 'ASKING') { toast.error(j.error || 'Not taken.', { duration: 7000 }); return; }
      gone.current.add(a.id);
      setSt((s) => ({ ...s, asks: s.asks.filter((x) => x.id !== a.id) }));
      if (j?.ok) { if (take) toast.success(j.message || 'Taken.', { duration: 6000 }); else toast(j.message || 'Skipped.', { duration: 2500 }); }
      else toast.error(j?.error || 'No answer from the server: the trade was not taken.', { duration: 7000 });
    } catch (e) { toast.error('No answer from the server: the trade was not taken.', { duration: 7000 }); }
    finally { setBusy(null); void load(); }
  };

  const qty = typeof a.lots === 'number' && a.lotSize ? a.lots * a.lotSize : null;
  const size = a.lots === 'MAX' ? `Max lots (up to ${a.maxLotsCap})` : `${a.lots} lot${a.lots === 1 ? '' : 's'}${qty ? ` (${qty} qty)` : ''}`;
  const state: { text: string; tone: 'good' | 'wait' | 'bad' } =
    !st.brokerLoggedIn ? { text: `${st.broker} is not logged in today. Log in first, then tap Take trade.`, tone: 'bad' }
    : a.ltp == null ? { text: 'No live price yet.', tone: 'wait' }
    : a.ltp <= a.sl ? { text: `The price is at or below the SL (${rs(a.sl)}): it would not be bought.`, tone: 'bad' }
    : a.ltp > a.cap ? { text: `Above ${rs(a.cap)} now. Take trade waits, and buys only if it comes back to ${rs(a.cap)} or lower before the time runs out.`, tone: 'wait' }
    : { text: `In range. Take trade buys now, at ${rs(a.cap)} or lower.`, tone: 'good' };
  const toneClass = state.tone === 'good' ? 'text-emerald-400' : state.tone === 'bad' ? 'text-rose-400' : 'text-muted-foreground';

  return createPortal(
    <div data-signal-ask={a.id} className="fixed inset-0 z-[220] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-3 pb-[max(env(safe-area-inset-bottom),12px)] animate-in fade-in duration-150">
      <div role="alertdialog" aria-modal="true" aria-labelledby="signal-ask-title"
        className="w-full max-w-sm bg-card text-foreground rounded-[34px] p-6 space-y-4 border border-foreground/10 animate-in slide-in-from-bottom-4 duration-200">
        <div className="flex items-center gap-2 text-[11px] leading-none text-muted-foreground">
          <Send size={13} className="shrink-0" />
          <span className="min-w-0 truncate">Telegram call{st.channel ? ` · ${st.channel}` : ''}</span>
          <span data-ask="left" className="ml-auto shrink-0 tabular-nums font-semibold text-foreground/80">{clock(left)} left</span>
        </div>
        <div className="space-y-1.5">
          <h2 id="signal-ask-title" className="text-base font-bold">Take this trade?</h2>
          <p data-ask="what" className="text-[15px] font-semibold leading-snug">
            BUY {a.underlying} {a.strike} {a.optionType}{expiryText(a.expiry) && <span className="ml-2 text-xs font-normal text-muted-foreground">{expiryText(a.expiry)} expiry</span>}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {([['Entry', `${rs(a.entryLow)} - ${rs(a.entryHigh)}`, 'entry'], ['Now', rs(a.ltp), 'now'], ['Stop loss', rs(a.sl), 'sl']] as const).map(([k, v, name]) => (
            // 12px said outright, not rounded-xl: this theme's radius scale makes
            // rounded-xl 22px, which is half of a 45px tile, so the two-line tiles
            // came out as full pills. A pill is for one line of text only.
            <div key={k} data-ask-tile="" className="rounded-[12px] bg-foreground/[0.05] py-2">
              <div className="text-[10px] leading-none text-muted-foreground">{k}</div>
              <div data-ask={name} className="mt-1.5 text-[13px] leading-none font-semibold tabular-nums whitespace-nowrap">{v}</div>
            </div>
          ))}
        </div>
        <div className="space-y-1.5 text-xs leading-relaxed">
          <p className="text-muted-foreground">Targets <span className="text-foreground tabular-nums">{a.tps.map((t) => rs(t)).join(' · ')}</span></p>
          <p className="text-muted-foreground">Buys <span className="text-foreground">{size}, {a.product}</span>. Auto trade is off, so nothing is bought unless you tap Take trade.</p>
          <p data-ask="state" data-tone={state.tone} className={toneClass}>{state.text}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-ask="skip" disabled={!!busy} onClick={() => answer(false)}
            className="rounded-full py-2.5 text-sm font-semibold bg-foreground/5 hover:bg-foreground/10 text-foreground transition-colors disabled:opacity-50">{busy === 'skip' ? 'Skipping…' : 'Skip'}</button>
          <button type="button" data-ask="take" disabled={!!busy} onClick={() => answer(true)}
            className="rounded-full py-2.5 text-sm font-semibold bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50">{busy === 'take' ? 'Taking…' : 'Take trade'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default SignalAsk;
