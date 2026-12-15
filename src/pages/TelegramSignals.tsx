import { useEffect, useState } from 'react';
import { FolderCard } from '@/components/ui/card';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Send, Power, Bot, KeyRound, LogOut, RefreshCw, Check, DoorOpen, TrendingUp, ChevronDown, ChevronRight, Activity, ListChecks, Megaphone } from 'lucide-react';
import FamilyAccountCard from '../components/FamilyAccountCard';
import GoldenSweepCard from '../components/GoldenSweepCard';

// Telegram Auto-Trade: reads one channel's BUY calls and trades them with the
// message's SL (server/signal_trader.ts). This page is the switch, the setup and
// the record. Everything that changes WHAT trades needs the SIGNALS_PIN (the app
// has no login); switching OFF and pressing Exit never do.

const inr = (v: any) => (v === null || v === undefined || isNaN(Number(v))) ? '—'
  : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const t = (ms?: number | null) => {
  if (!ms) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  const d = new Date(ms + 5.5 * 3600000);
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
};
// TRAILING SL SWITCH (27 Nov 2026). Martin: "Add an option to disable trailing SL
// in Telegram Auto trade so that I can disable it and move the SL line manually.
// Keep the TP lines as it is. Keep the option available even after the trade is
// taken." Off: the ladder stops moving the stop; targets, TP1's half and the
// 2 × entry exit carry on. It is in two places: the Rules (the default for new
// channel trades) and on each open trade, where it can be flipped at any time.
function TrailSwitch({ on, onChange, disabled, label, data }: { on: boolean; onChange: () => void; disabled?: boolean; label: string; data: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} data-trail={data} disabled={disabled} onClick={() => onChange()}
      className="flex items-center gap-2 text-xs text-foreground/80 disabled:opacity-40">
      {label}
      <span className={cn('relative h-[18px] w-8 rounded-full transition-colors shrink-0', on ? 'bg-primary' : 'bg-foreground/25')}>
        <span className="absolute top-[3px] h-3 w-3 rounded-full bg-white transition-[left]" style={{ left: on ? 17 : 3 }} />
      </span>
    </button>
  );
}

const PIN_KEY = 'signalsPin';
const readPin = () => { try { return localStorage.getItem(PIN_KEY) || ''; } catch { return ''; } };

const STATUS_STYLE: Record<string, string> = {
  ENTERED: 'bg-emerald-500/15 text-emerald-400', WATCHING: 'bg-primary/15 text-primary',
  WAITING_LEVELS: 'bg-primary/15 text-primary', ORDERED: 'bg-primary/15 text-primary', ASKING: 'bg-primary/15 text-primary',
  SKIPPED: 'bg-muted text-muted-foreground', FAILED: 'bg-rose-500/15 text-rose-400',
};
const STATUS_WORD: Record<string, string> = {
  ENTERED: 'Bought', WATCHING: 'Watching price', WAITING_LEVELS: 'Waiting for TP/SL', ORDERED: 'Ordering', ASKING: 'Asking you',
  SKIPPED: 'Skipped', FAILED: 'Failed',
};

export default function TelegramSignals() {
  const [pin, setPin] = useState(readPin);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [needPw, setNeedPw] = useState(false);
  const [channels, setChannels] = useState<{ id: string; title: string; broadcast: boolean }[] | null>(null);
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);
  const [form, setForm] = useState<any>(null);

  const { data, refetch } = useQuery({
    queryKey: ['signals-status'],
    queryFn: async () => (await fetch('/api/signals/status')).json(),
    refetchInterval: 3000, refetchOnWindowFocus: true,
  });
  const s = data?.settings;
  useEffect(() => { if (s && !form) setForm({ ...s }); }, [s, form]);
  const ready = !!(data?.telegram?.loggedIn && s?.channelId);
  const showSetup = setupOpen ?? !ready;

  const post = async (url: string, body: any = {}, withPin = true) => {
    setBusy(true);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withPin ? { ...body, pin } : body) });
      const d = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
      if (r.status === 401) { try { localStorage.removeItem(PIN_KEY); } catch { } }
      else if (withPin && pin && d.ok !== false) { try { localStorage.setItem(PIN_KEY, pin); } catch { } }
      if (d.ok === false && d.error) toast.error(d.error);
      refetch();
      return d;
    } catch (e: any) { toast.error(String(e?.message || e)); return { ok: false }; }
    finally { setBusy(false); }
  };

  // THE FULL BACKUP'S DOWNLOAD (27 Nov 2026). The first version handed the
  // download to the browser as a form in a new tab; on Martin's office PC it
  // closed half a second in and no file was saved ("It shows the copy is
  // already being made" on his next try). Now the page fetches it itself: the
  // PIN goes in the request's body, the button shows how far it has got, a
  // connection that breaks is carried on from the byte it stopped at (up to
  // 20 times), and only the finished file is handed to the browser to save.
  const [bk, setBk] = useState('');
  const takeBackup = async () => {
    if (bk) return;
    if (!window.confirm('Download a full copy of the app\'s data to this device?\n\nIt contains your journal, settings and today\'s logins, so keep the file private. It can be taken once.')) return;
    const parts: BlobPart[] = []; let got = 0, total = 0, tries = 0, name = 'nifty-terminal-backup.tar.gz', shown = 0;
    const pct = () => (total ? `${Math.floor((got / total) * 100)}%` : '…');
    setBk('preparing…');
    for (;;) {
      try {
        const r = await fetch('/api/admin/backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, offset: got }) });
        if (!r.ok) { toast.error((await r.text().catch(() => '')) || `Backup failed (HTTP ${r.status})`); setBk(''); return; }
        total = Number(r.headers.get('X-Backup-Size')) || total;
        const m = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || ''); if (m) name = m[1];
        const rd = r.body!.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          parts.push(value); got += value.length;
          if (Date.now() - shown > 400) { shown = Date.now(); setBk(`${pct()} of ${Math.round(total / 1048576)} MB`); }
        }
        if (total && got >= total) break;
        throw new Error('ended early');
      } catch (e) {
        if (++tries > 20) { toast.error(`The download kept breaking (${pct()} received). Nothing was saved; it can be tried again.`); setBk(''); return; }
        setBk(`reconnecting at ${pct()}…`);
        await new Promise((res) => setTimeout(res, 1500));
      }
    }
    const url = URL.createObjectURL(new Blob(parts, { type: 'application/gzip' }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60000);
    setBk(''); toast.success(`Backup saved: ${name} (${Math.round(got / 1048576)} MB). Check your Downloads folder.`, { duration: 15000 });
  };

  const setMode = async (mode: 'OFF' | 'PRACTICE' | 'LIVE') => {
    if (mode === 'LIVE' && !window.confirm('Turn on LIVE auto-trading? Real orders will be placed from the channel\'s calls.')) return;
    const d = await post('/api/signals/settings', { mode }, mode !== 'OFF');
    if (d.ok) toast.success(`Auto-trade ${mode === 'OFF' ? 'OFF' : mode === 'LIVE' ? 'LIVE' : 'in PRACTICE'}`);
  };

  const open = (data?.trades || []).filter((x: any) => ['OPEN', 'MANUAL', 'CLOSING'].includes(x.status));
  const closed = (data?.trades || []).filter((x: any) => x.status === 'CLOSED');
  const dayPnl = closed.filter((x: any) => x.mode === 'LIVE').reduce((a: number, x: any) => a + (Number(x.pnl) || 0), 0);

  return (
    <div className="px-2 py-3 md:p-8 max-w-[1100px] w-full mx-auto pb-24 min-h-screen space-y-4">
      {/* header + switch */}
      <FolderCard title="Telegram Auto-Trade" icon={<Send className="w-4 h-4" />} className="px-4 pb-4 flex flex-col items-center gap-3">
        <div className="text-center text-[11px] text-muted-foreground ">
              {s?.channelTitle ? `Channel: ${s.channelTitle}` : 'No channel chosen yet'}
              {s ? ` · ${s.lots === 'MAX' ? `max lots (cap ${s.maxLotsCap})` : `${s.lots} lot`} · max ${s.maxTrades}/day · today ${data?.tradesToday ?? 0}` : ''}
            </div>
        {/* THE MODE SWITCH (15 Dec 2026; Martin, with Expiry Skew's Off/Practice
            and Telegram's Off/Practice/Live: "Add a proper background to the
            switch ... change the switch design to a three way switch with a
            design from the 1st image"). One look for both: a groove pressed
            into the card ([data-mode-sw] in index.css) holding the chosen
            option as a raised coloured pill. Every chosen option is bg-primary,
            so it gets the coloured buttons' dome, rims and shade, and Off and
            Live set --primary to their own colour on the button (rose, green)
            so Live never reads as Practice. Telegram's Live was a flat
            bg-emerald-500 with none of that. */}
        <div data-mode-sw="" className="flex items-center gap-1 bg-popover rounded-full p-1">
          {(['OFF', 'PRACTICE', 'LIVE'] as const).map(m => (
            <button key={m} disabled={busy || (m !== 'OFF' && !ready)} onClick={() => setMode(m)}
              style={s?.mode === m && m !== 'PRACTICE' ? ({ '--primary': m === 'LIVE' ? '#10b981' : '#f43f5e' } as React.CSSProperties) : undefined}
              className={cn('text-xs font-bold px-4 py-2 rounded-full transition-colors disabled:opacity-40',
                s?.mode === m ? 'bg-primary text-white' : 'text-muted-foreground hover:text-foreground')}>
              {m === 'OFF' && <Power className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />}{m === 'PRACTICE' ? 'Practice' : m === 'LIVE' ? 'Live' : 'Off'}
            </button>
          ))}
        </div>
        {/* What Off does now (15 Dec 2026; Martin: "Whenever telegram auto trade
            is off I want a pop up notification asking whether to take the trade
            or not"). Off used to read as "nothing happens"; it now asks. */}
        {s?.mode === 'OFF' && (
          <p data-signals="off-note" className="text-center text-[11px] leading-snug text-muted-foreground">
            Off: nothing is bought by itself. Each call asks you first, here in the app and on Telegram, and is bought only if you tap Take trade.
          </p>
        )}
      </FolderCard>

      {/* PIN */}
      {data && !data.pinConfigured && (
        <div className="rounded-xl border border-primary/40 bg-primary/10 text-primary text-sm p-3">
          Add a <b>SIGNALS_PIN</b> variable in Railway (any 6 digits) and redeploy — it protects setup and the Live switch.
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        <KeyRound className="w-3.5 h-3.5" /> PIN
        <input value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))} inputMode="numeric" type="password"
          className="h-7 w-28 px-2 rounded-md bg-card border border-border font-mono text-foreground" placeholder="SIGNALS_PIN" />
        {/* The line that stood here ("needed for setup, settings and Practice/Live —
            not for Off or Exit") is gone, with the two under the rules (30 Nov 2026).
            Martin: "In the above screen remove the following texts." */}
        <span className="flex-1 min-w-0" />
        {/* FULL BACKUP, ONCE (27 Nov 2026). Martin, before the server is moved to
            Singapore: "Let's go for option 2. Full copy first." One .tar.gz of
            everything the app has stored, saved by the browser (see takeBackup).
            Meant for a computer: the file holds the day's logins. To be taken
            out again after the move. */}
        <button type="button" data-backup="full" disabled={busy || !pin || !!bk} title="Download one file with everything the app has stored (needs the PIN). Once per server start."
          onClick={() => takeBackup()}
          className="shrink-0 flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-popover text-foreground disabled:opacity-40">{bk ? `Backup: ${bk}` : 'Full backup'}</button>
        {data?.telegram?.loggedIn && (
          <button disabled={busy} onClick={async () => { const d = await post('/api/signals/test-alert'); if (d.ok) toast.success(d.linked ? 'Test alert sent to your bot' : 'Test alert sent to your Saved Messages'); }}
            className="shrink-0 flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-popover text-foreground"><Bot className="w-3 h-3" /> Test alert</button>
        )}
      </div>

      {/* open trades */}
      {open.map((x: any) => {
        const L = x.ladder || {};
        const tps: number[] = L.tps || [];
        return (
          <div key={x.id} className={cn('rounded-xl border-2 p-4 space-y-3', x.mode === 'LIVE' ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-primary/40 bg-primary/5')}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="font-bold text-base">{x.tradingsymbol} <span className="text-[11px] font-semibold text-muted-foreground">{x.mode === 'LIVE' ? 'LIVE' : 'PRACTICE'} · {x.qty} qty</span></div>
                <div className="text-[11px] text-muted-foreground">Bought {inr(x.entry)} at {t(x.entry_at)} · last {inr(x.last_ltp)}
                  {x.status === 'MANUAL' && ' · you are managing the SL on the chart'}{x.status === 'CLOSING' && ' · exit sent'}</div>
              </div>
              <div className="flex gap-2">
                {L.stage >= 3 && L.decision === 'PENDING' && x.status === 'OPEN' && (
                  <button disabled={busy} onClick={() => post('/api/signals/keep', { id: x.id }, false).then(d => d?.message && toast(d.message))}
                    className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg bg-primary/20 text-primary hover:bg-primary/30">
                    <TrendingUp className="w-3.5 h-3.5" /> Keep trailing
                  </button>
                )}
                <button disabled={busy} onClick={() => { if (window.confirm(`Exit ${x.tradingsymbol} now?`)) post('/api/signals/exit', { id: x.id }, false); }}
                  className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg bg-rose-500 text-white hover:bg-rose-600">
                  <DoorOpen className="w-3.5 h-3.5" /> Exit now
                </button>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-lg bg-rose-500/15 py-1.5"><div className="text-[10px] uppercase text-muted-foreground">SL now</div><div className="font-mono font-bold">{inr(L.sl)}</div></div>
              {tps.map((v, i) => (
                <div key={i} className={cn('rounded-lg py-1.5', (L.stage || 0) > i ? 'bg-emerald-500/20' : 'bg-muted/50')}>
                  <div className="text-[10px] uppercase text-muted-foreground">TP{i + 1}{(L.stage || 0) > i ? ' ✓' : ''}</div>
                  <div className="font-mono font-bold">{inr(v)}</div>
                </div>
              ))}
            </div>
            {L.decision === 'KEEP' && !L.trailOff && <div className="text-[11px] text-primary">Trailing above TP3 in steps of {inr(tps[2] - tps[1])}.</div>}
            {x.status === 'OPEN' && (
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-[11px] text-muted-foreground flex-1 min-w-0">
                  {L.trailOff ? `Trailing SL is off: the SL stays at ${inr(L.sl)} until you move the SL line on the chart. ${L.product === 'NRML' ? 'NRML: the app will not sell it (no TP1 half, no 2× entry, no square-off).' : 'Nothing is sold at 2× entry.'}` : 'Trailing SL is on: the app moves the SL up as targets are reached.'}
                </span>
                <TrailSwitch on={!L.trailOff} disabled={busy} label="Trailing SL" data={`trade-${x.id}`}
                  onChange={() => post('/api/signals/trail', { id: x.id, on: !!L.trailOff }, false).then(d => { if (d?.ok && d.message) toast.success(d.message); })} />
              </div>
            )}
          </div>
        );
      })}

      {/* today's calls */}
      <FolderCard icon={<Megaphone className="w-4 h-4" />} title="Today's calls" className="p-4">
        <div className="text-center mb-2"><span className={cn('text-xs font-mono font-bold', dayPnl >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
            {closed.some((x: any) => x.mode === 'LIVE') ? `Live P&L ${dayPnl >= 0 ? '+' : ''}${inr(dayPnl)}` : ''}
          </span></div>
        {!(data?.calls || []).length && <div className="text-sm text-muted-foreground py-4 text-center">No calls yet today.</div>}
        <div className="space-y-1.5">
          {(data?.calls || []).map((c: any) => {
            const tr = (data?.trades || []).find((x: any) => x.call_id === c.id);
            return (
              <div key={c.id} className="flex items-start gap-2 text-xs border-b border-border/50 pb-1.5 last:border-0">
                <span className="font-mono text-muted-foreground shrink-0 w-14">{t(c.received_at).slice(0, 5)}</span>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold">BUY {c.underlying} {c.strike} {c.option_type} <span className="font-normal text-muted-foreground">· {c.entry_low}–{c.entry_high}{c.sl ? ` · SL ${c.sl} · TP ${c.tp1}/${c.tp2}/${c.tp3}` : ''}</span></div>
                  {c.reason && <div className="text-muted-foreground">{c.reason}</div>}
                  {tr && <div className="text-muted-foreground">{tr.mode === 'PRACTICE' ? 'Practice: ' : ''}bought {inr(tr.entry)}{tr.status === 'CLOSED' ? ` → sold ${inr(tr.exit_price)} (${tr.exit_reason}) · ${Number(tr.pnl) >= 0 ? '+' : ''}${inr(tr.pnl)}` : ''}</div>}
                </div>
                <span className={cn('shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-md', STATUS_STYLE[c.status] || 'bg-muted')}>{STATUS_WORD[c.status] || c.status}</span>
              </div>
            );
          })}
        </div>
      </FolderCard>

      {/* settings */}
      {form && (
        <FolderCard icon={<ListChecks className="w-4 h-4" />} title="Rules" className="p-4">
          
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
            <label className="flex flex-col gap-1 text-muted-foreground">Lots per trade
              <select value={String(form.lots)} onChange={e => setForm({ ...form, lots: e.target.value === 'MAX' ? 'MAX' : Number(e.target.value) })}
                className="h-8 px-2 rounded-md bg-popover border border-border font-mono text-foreground">
                <option value="MAX">Max possible (funds)</option>
                {/* 1 is back (16 Nov 2026): from 2 Nov the list began at 2, because
                    half the lots were sold at TP1. One lot simply sells nothing there. */}
                {Array.from({ length: 25 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {form.lots === 'MAX' && (
              <label className="flex flex-col gap-1 text-muted-foreground">Never more than (lots)
                <input type="number" min={1} max={25} value={form.maxLotsCap ?? 20} onChange={e => setForm({ ...form, maxLotsCap: e.target.value })}
                  className="h-8 px-2 rounded-md bg-popover border border-border font-mono text-foreground" />
              </label>
            )}
            {([
              ['maxTrades', 'Max trades a day', 'number'],
              ['allowAbove', 'Points allowed above range', 'number'], ['waitMin', 'Wait for price (min)', 'number'],
              ['lastEntry', 'No new entries after', 'time'], ['squareOff', 'Square-off at', 'time'],
            ] as const).map(([k, label, type]) => (
              <label key={k} className="flex flex-col gap-1 text-muted-foreground">{label}
                <input type={type} value={form[k] ?? ''} step={type === 'number' ? 'any' : undefined}
                  onChange={e => setForm({ ...form, [k]: e.target.value })}
                  className="h-8 px-2 rounded-md bg-popover border border-border font-mono text-foreground" />
              </label>
            ))}
          </div>
          {form.lots === 'MAX' && <div className="text-[11px] text-muted-foreground mt-2">Max possible: at each call it buys as many lots as your Zerodha funds allow at the top of the entry range (keeping 1.5% spare for charges), up to the limit you set (25 at most). If funds can't be read, it buys 1 lot and tells you.</div>}
          {/* NRML | MIS and Trailing SL, for new trades. (30 Nov 2026) Martin, of the
              NRML/MIS switch he asked for in ScalperX: "I need this for telegram
              trades as well. Also keep telegram trades as NRML by default." Saved
              with Save rules, like the rest. The explanations that stood here and
              under the rules are gone at his word. */}
          <div className="flex items-center justify-between gap-3 mt-3 rounded-lg bg-popover px-3 py-2">
            {/* In the mode switches' groove (15 Dec 2026; Martin: "For NRML/MIS switch,
                do not add a button effect to MIS when NRML is on and vice versa"):
                the card rule raised the unchosen pill too. [data-mode-sw] lays it
                flat; only the chosen one stands up, in the accent. */}
            <div data-rules="product" data-mode-sw="" className="inline-flex items-center h-[30px] rounded-full border border-foreground/15 bg-card p-[3px] text-[11px] leading-none font-bold">
              {(['NRML', 'MIS'] as const).map((p) => (
                <button key={p} type="button" data-product={p} aria-pressed={(form.product === 'MIS' ? 'MIS' : 'NRML') === p} onClick={() => setForm({ ...form, product: p })}
                  className={cn('h-6 px-[10px] rounded-full', (form.product === 'MIS' ? 'MIS' : 'NRML') === p ? 'bg-primary text-primary-foreground' : 'text-foreground')}>{p}</button>
              ))}
            </div>
            <TrailSwitch on={form.trailSl !== false} label="Trailing SL" data="rules" onChange={() => setForm({ ...form, trailSl: form.trailSl === false })} />
          </div>
          {/* THE SL AND TP RULES, IN WORDS. Taken out with the other two texts at
              1:14 AM on 30 Nov and put back at 1:42: "Sorry I want you to keep the
              text that explains the SL and TP in telegram auto trade." It follows
              the two switches above, so it says what the next trade will really do:
              with trailing off the SL does not move and nothing is sold at 2× entry,
              and an NRML trade is then not sold by the app at all (his words: "never
              exit a NRML trade when it's off. MIS trades will of course exit as per
              the brokers rule"). */}
          <div data-rules="explained" className="text-[11px] text-muted-foreground mt-2">
            {form.trailSl !== false
              ? `SL is always the one in the message. TP1 → SL to entry, and with 2 or more lots half of them are sold (with 1 lot nothing is sold at TP1) · TP2 → SL stays at entry · TP3 → SL to TP1 · 2× the entry price → everything left is sold · ${form.squareOff || '15:15'} → whatever is still open is sold. Tap Exit any time to book.`
              : form.product === 'MIS'
                ? `Trailing SL is off: the SL is the one in the message and stays there until you move its line on the chart. TP1, TP2 and TP3 are only marked. With 2 or more lots half are still sold at TP1. Nothing is sold at 2× the entry price. MIS: ${form.squareOff || '15:15'} → whatever is still open is sold. Tap Exit any time to book.`
                : `Trailing SL is off and the trade is NRML: the app will not sell it. The SL is the one in the message and stays there until you move its line on the chart; TP1, TP2 and TP3 are only marked. No half at TP1, nothing at 2× the entry price, no ${form.squareOff || '15:15'} square-off: it stays open, overnight too, until its SL is hit or you tap Exit.`}
          </div>
          <button disabled={busy} onClick={async () => { const d = await post('/api/signals/settings', {
              lots: form.lots, maxLotsCap: form.maxLotsCap, maxTrades: form.maxTrades, allowAbove: form.allowAbove, waitMin: form.waitMin, lastEntry: form.lastEntry, squareOff: form.squareOff, trailSl: form.trailSl !== false, product: form.product === 'MIS' ? 'MIS' : 'NRML' });
              if (d.ok) { setForm({ ...d.settings }); toast.success('Saved'); } }}
            className="mt-3 text-xs font-bold px-3 py-2 rounded-lg bg-primary text-primary-foreground">Save rules</button>
        </FolderCard>
      )}

      {/* second account (wife's Zerodha) — its own card and endpoints */}
      <FamilyAccountCard pin={pin} />

      {/* Golden-zone Swap-Sweep — watch-only alerts (server/golden_sweep.ts) */}
      <GoldenSweepCard />

      {/* setup */}
      <div className="bg-card p-4 fcard-plain">
        <button onClick={() => setSetupOpen(!showSetup)} className="flex items-center gap-1.5 font-bold">
          {showSetup ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} Setup
          <span className="text-[11px] font-normal text-muted-foreground ml-1">
            Telegram {data?.telegram?.loggedIn ? `✓ ${data.telegram.me}` : '✗'} · channel {s?.channelId ? '✓' : '✗'} · alert bot {data?.bot?.linked ? '✓' : '✗'}
          </span>
        </button>
        {showSetup && data && (
          <div className="mt-3 space-y-4 text-sm">
            <Step n={1} done={data.telegram.apiConfigured} title="Telegram app keys">
              {data.telegram.apiConfigured ? 'TELEGRAM_API_ID and TELEGRAM_API_HASH are set.' : 'Add TELEGRAM_API_ID and TELEGRAM_API_HASH (from my.telegram.org) in Railway and redeploy.'}
              <div className="text-[11px] text-muted-foreground">Connection: {data.telegram.status}</div>
            </Step>
            <Step n={2} done={data.telegram.loggedIn} title="Log in to Telegram (once)">
              {data.telegram.loggedIn ? (
                <div className="flex items-center gap-2">Logged in as <b>{data.telegram.me}</b>
                  <button disabled={busy} onClick={() => window.confirm('Log the app out of Telegram? Auto-trade will switch off.') && post('/api/signals/tg/logout')}
                    className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-popover text-muted-foreground"><LogOut className="w-3 h-3" /> Log out</button></div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2 flex-wrap">
                    <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+971 phone number" inputMode="tel"
                      className="h-8 px-2 rounded-md bg-popover border border-border font-mono w-48" />
                    <button disabled={busy || !data.telegram.apiConfigured} onClick={async () => { const d = await post('/api/signals/tg/send-code', { phone }); if (d.ok) toast.success(d.viaApp ? 'Code sent to your Telegram app' : 'Code sent by SMS'); }}
                      className="text-xs font-bold px-3 py-2 rounded-lg bg-primary text-primary-foreground disabled:opacity-40">Send code</button>
                  </div>
                  {data.telegram.awaitingCode && (
                    <div className="flex gap-2 flex-wrap">
                      <input value={code} onChange={e => setCode(e.target.value)} placeholder="code" inputMode="numeric"
                        className="h-8 px-2 rounded-md bg-popover border border-border font-mono w-28" />
                      {needPw && <input value={pw} onChange={e => setPw(e.target.value)} placeholder="2-step password" type="password"
                        className="h-8 px-2 rounded-md bg-popover border border-border w-44" />}
                      <button disabled={busy} onClick={async () => { const d = await post('/api/signals/tg/sign-in', { code, password: pw });
                          if (d.needPassword) setNeedPw(true); if (d.ok) { setCode(''); setPw(''); toast.success(`Logged in as ${d.me}`); } }}
                        className="text-xs font-bold px-3 py-2 rounded-lg bg-primary text-primary-foreground">Log in</button>
                    </div>
                  )}
                  <div className="text-[11px] text-muted-foreground">The app reads the channel as you. Telegram sends the code to your Telegram app. Never share this code with anyone.</div>
                </div>
              )}
            </Step>
            <Step n={3} done={!!s?.channelId} title="Choose the channel">
              {s?.channelId && <div>Reading <b>{s.channelTitle}</b></div>}
              <button disabled={busy || !data.telegram.loggedIn} onClick={async () => { const d = await post('/api/signals/tg/channels'); if (d.ok) setChannels(d.channels); }}
                className="flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-lg bg-popover disabled:opacity-40"><RefreshCw className="w-3 h-3" /> {s?.channelId ? 'Change' : 'Show my channels'}</button>
              {channels && (
                <div className="max-h-64 overflow-y-auto border border-border rounded-lg divide-y divide-border/60">
                  {channels.map(c => (
                    <button key={c.id} onClick={async () => { const d = await post('/api/signals/channel', { id: c.id, title: c.title }); if (d.ok) { setChannels(null); toast.success(`Reading ${c.title}`); } }}
                      className="w-full text-left px-3 py-2 text-xs hover:bg-popover flex justify-between">
                      <span>{c.title}</span><span className="text-muted-foreground">{c.broadcast ? 'channel' : 'group'}</span>
                    </button>
                  ))}
                </div>
              )}
            </Step>
            <Step n={4} done={data.bot.linked} title="Alerts with buttons (bot)">
              {!data.bot.configured ? 'Add TELEGRAM_BOT_TOKEN (from @BotFather) in Railway and redeploy. Without it, alerts go to your Saved Messages, with no buttons.'
                : data.bot.linked ? <span>Linked{data.bot.username ? <> to <b>@{data.bot.username}</b></> : ''}.</span>
                : <span>Open {data.bot.username ? <a className="text-primary underline" href={`https://t.me/${data.bot.username}`} target="_blank" rel="noreferrer">@{data.bot.username}</a> : 'your bot'} in Telegram and press <b>Start</b> (after step 2).</span>}
              <button disabled={busy || !data.telegram.loggedIn} onClick={async () => { const d = await post('/api/signals/test-alert'); if (d.ok) toast.success(d.linked ? 'Test alert sent to the bot' : 'Test alert sent to your Saved Messages'); }}
                className="flex items-center gap-1 text-xs font-bold px-3 py-2 rounded-lg bg-popover disabled:opacity-40"><Bot className="w-3 h-3" /> Send a test alert</button>
            </Step>
          </div>
        )}
      </div>

      {/* what the app is seeing. ONE CARD, ONE TAB (15 Dec 2026; Martin: "Remove
          one of the double layered tab at the top. Every card should have only
          one tab at the top"). This was an "Activity" folder card inside a
          "Latest channel messages" one, whose list of messages had gone, so it
          showed two tabs stacked over one list. The list is the app's own
          events (sweeps, Jodi entries, closes), so "Activity" is the one kept. */}
      <FolderCard icon={<Activity className="w-4 h-4" />} title="Activity" className="p-4">
        <div className="space-y-1 max-h-80 overflow-y-auto">
          {(data?.events || []).map((e: any, i: number) => (
            <div key={i} className="text-xs flex gap-2"><span className="font-mono text-muted-foreground shrink-0">{t(e.at).slice(0, 5)}</span><span>{e.text}</span></div>
          ))}
        </div>
      </FolderCard>
    </div>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className={cn('w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0', done ? 'bg-emerald-500 text-white' : 'bg-popover text-muted-foreground')}>
        {done ? <Check className="w-3.5 h-3.5" /> : n}
      </div>
      <div className="flex-1 space-y-1.5"><div className="font-semibold">{title}</div>{children}</div>
    </div>
  );
}
