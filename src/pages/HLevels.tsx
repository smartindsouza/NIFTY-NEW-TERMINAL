import { useState } from 'react';
import { FolderCard } from '@/components/ui/card';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { Layers, Trash2, Save, CalendarDays } from 'lucide-react';

// Daily journal for the externally-supplied "H levels" (calculation undisclosed).
// Purpose: collect a clean dated series for 1-2+ months, then reverse-engineer
// against price data (pivot/Camarilla/Fib/CPR candidates) in a later analysis.

const istToday = () => {
  const x = new Date(Date.now() + 5.5 * 3600 * 1000);
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
};

export default function HLevels() {
  // Each index keeps its own levels, so the journal is browsed one index at a
  // time — mixing them in a single list would make the series useless for working
  // out the formula later.
  const [symbol, setSymbol] = useState<'NIFTY' | 'BANKNIFTY' | 'SENSEX'>('NIFTY');
  const [date, setDate] = useState(istToday());
  const [raw, setRaw] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { data, refetch } = useQuery({
    queryKey: ['h-levels', symbol],
    queryFn: async () => (await fetch(`/api/h-levels?limit=200&symbol=${symbol}`)).json(),
    refetchOnWindowFocus: false,
  });
  const rows: any[] = data?.rows || [];

  const parsed = (raw.match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter(v => isFinite(v));

  const save = async () => {
    if (!parsed.length) { setMsg('No numbers found — paste the levels first.'); return; }
    setSaving(true); setMsg(null);
    try {
      const r = await fetch('/api/h-levels', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, symbol, levels: parsed, note: note.trim() || undefined }),
      });
      const d = await r.json();
      if (d?.ok) { setMsg(`Saved ${parsed.length} level${parsed.length > 1 ? 's' : ''} for ${date}.`); setRaw(''); setNote(''); refetch(); }
      else setMsg(d?.error || 'Save failed.');
    } catch (e) { setMsg('Save failed — network error.'); }
    setSaving(false);
  };

  const del = async (d: string) => {
    await fetch(`/api/h-levels/${d}?symbol=${symbol}`, { method: 'DELETE' });
    refetch();
  };

  return (
    <div className="px-2 py-3 md:p-8 max-w-[900px] w-full mx-auto pb-24 min-h-screen">
      {/* Which index — inside the header card, not under an empty one (11 Dec 2026). */}
      <FolderCard title="H Levels" icon={<Layers className="w-4 h-4" />} className="mb-4 pb-4">
        <div className="px-5 flex items-center justify-center gap-1.5">
          {(['NIFTY', 'BANKNIFTY', 'SENSEX'] as const).map(s => (
            <button key={s} onClick={() => setSymbol(s)}
              className={`px-3 h-7 rounded-full text-xs font-mono font-bold transition-colors ${symbol === s ? 'bg-primary/20 text-primary border border-primary/30' : 'bg-muted/40 text-muted-foreground'}`}>
              {s === 'BANKNIFTY' ? 'BANK NIFTY' : s}
            </button>
          ))}
        </div>
      </FolderCard>

      {/* Entry */}
      <div className="bg-card p-4 mb-4 fcard-plain">
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <CalendarDays className="w-4 h-4 text-muted-foreground" />
          <input type="date" value={date} onChange={e => setDate(e.target.value)} className="bg-muted/50 rounded-lg px-2.5 py-1.5 text-sm" />
          <span className="text-[11px] text-muted-foreground">Saving the same date again overwrites it — corrections are easy.</span>
        </div>
        <textarea
          value={raw} onChange={e => setRaw(e.target.value)}
          placeholder="Paste today's H levels — any format works: 24150, 24080 24010&#10;23950…"
          className="w-full bg-muted/50 rounded-lg px-3 py-2.5 text-sm font-mono min-h-[84px] mb-2"
        />
        {parsed.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {parsed.map((v, i) => (
              <span key={i} className="px-2 py-0.5 rounded bg-primary/10 text-primary text-xs font-mono">{v}</span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 flex-wrap">
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Note (optional — e.g. 'received 8:45am')"
            className="bg-muted/50 rounded-lg px-2.5 py-1.5 text-xs flex-1 min-w-[180px]" />
          <button onClick={save} disabled={saving || !parsed.length}
            className="flex items-center gap-1.5 text-xs font-bold px-4 py-2 rounded-xl bg-primary/15 text-primary border border-primary/40 hover:bg-primary/25 transition-colors disabled:opacity-40">
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving…' : `Save ${parsed.length || ''} level${parsed.length === 1 ? '' : 's'}`}
          </button>
        </div>
        {msg && <p className="text-xs text-muted-foreground mt-2">{msg}</p>}
      </div>

      {/* History */}
      <FolderCard icon={<CalendarDays className="w-4 h-4" />} title="Collected days" chip={`${rows.length} day${rows.length === 1 ? '' : 's'}`} chipTone={rows.length >= 30 ? 'up' : 'muted'}>
        <p className="px-4 pb-3 text-center text-xs text-muted-foreground">{rows.length < 30 ? 'Analysis is meaningful from about 30 days.' : 'Enough to analyze.'}</p>
        <div className="divide-y divide-border/50">
          {rows.map((r: any) => (
            <div key={r.date} className="px-4 py-2.5 flex items-start gap-3">
              <span className="font-mono text-xs text-muted-foreground w-24 shrink-0 pt-0.5">{r.date}</span>
              <div className="flex flex-wrap gap-1.5 flex-1">
                {(r.levels || []).map((v: number, i: number) => (
                  <span key={i} className="px-1.5 py-0.5 rounded bg-muted/60 text-xs font-mono">{v}</span>
                ))}
                {r.note && <span className="text-[11px] text-muted-foreground w-full">{r.note}</span>}
              </div>
              <button onClick={() => del(r.date)} className="p-1.5 rounded-lg hover:bg-red-500/15 text-muted-foreground hover:text-red-400 shrink-0">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          {rows.length === 0 && <div className="px-4 py-4 text-xs text-muted-foreground">Nothing stored yet — save the first day's levels above.</div>}
        </div>
      </FolderCard>
    </div>
  );
}
