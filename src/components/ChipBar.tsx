import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

// THE PILL-AND-CHIPS BAR (17 Nov 2026). Martin, with a picture of it ("NIFTY 50 ⇕
// | Bullish  Bearish  Volatile  Neu…"): "change the news categories and the filter
// button to exactly this design shown in the screenshot" — the same bar his
// futures-heatmap recording has ("Index ⇕ | Nifty 50  Sensex  Nifty Bank …").
// Measured off his pictures (3 pixels a point):
//   - the pill on the left: 34 tall, round ends, a 1pt white edge, no fill;
//     its word 12px SemiBold white, 14 in from the left; the up-and-down
//     arrows 8 x 11.3, 10 after the word, 16 from the right. A tap switches
//     what the chips are (the caller says what to);
//   - a 1pt line 32 tall, #373737, 8.5 either side;
//   - the chips: 32 tall, round ends, 16.5 either side of the word, 8.6
//     apart; the chosen one white with black words, the rest a 1pt #373737
//     edge with #e8e8e8 words, 12px Medium. They slide sideways under the
//     pill's edge when there are more than fit; the pill stays put.
export function UpDownArrows({ className = '', scale = 1 }: { className?: string; scale?: number }) {
  return (
    <svg width={8 * scale} height={11.3 * scale} viewBox="0 0 8 11.3" className={`shrink-0 ${className}`} aria-hidden="true"
      fill="currentColor" stroke="currentColor" strokeWidth="0.9" strokeLinejoin="round">
      <path d="M4 1 7.1 4.5H0.9Z" />
      <path d="M4 10.3 0.9 6.8H7.1Z" />
    </svg>
  );
}

// The futures heatmap's recording has the same bar drawn a touch differently
// (measured the same way): the pill's word 12 in and its arrows 1.15 times as
// big, 8.5 apart, 15 to the end; the line 8 after the pill and the chips 16
// after the line; the chips 16 either side of the word and 8.2 apart; the
// line and the chips' edges #323232.
// THE THEME'S COLOURS, NOT LEMONN'S DARK ONES (18 Nov 2026). Martin, in the
// light theme, with the pill's word and the chips' words gone: "Some screens
// where I saw bugs when changing to light theme". The words were white and
// #e8e8e8 and the edges #373737, right on a dark page only. They are the
// text colour now (and washes of it), which is those same shades in the dark.
const LOOK = {
  news: { toggle: 'pl-[14px] pr-[16px] gap-[10px]', arrows: 1, line: 'mx-[8.5px] bg-foreground/20', edge: 'border-foreground/20', chip: 'px-[16.5px]', gap: 'gap-[8.6px]' },
  heatmap: { toggle: 'pl-[12px] pr-[15px] gap-[8.5px]', arrows: 1.15, line: 'ml-2 mr-4 bg-foreground/20', edge: 'border-foreground/20', chip: 'px-4', gap: 'gap-[8.2px]' },
} as const;

export function ChipBar<T extends string>({ toggleLabel, onToggle, chips, active, onPick, name, look = 'news' }: {
  toggleLabel: string;
  onToggle: () => void;
  chips: readonly T[];
  active: T;
  onPick: (chip: T) => void;
  /** For tests and the screen reader: what the bar picks ("news", "heatmap"). */
  name: string;
  look?: keyof typeof LOOK;
}) {
  const L = LOOK[look];
  return (
    <div className="flex items-center min-w-0" data-chipbar={name}>
      <button type="button" onClick={() => onToggle()} data-chipbar-toggle={toggleLabel}
        className={`shrink-0 h-[34px] rounded-full border border-primary ${L.toggle} flex items-center text-[12px] font-semibold text-foreground whitespace-nowrap active:bg-foreground/10`}>
        {toggleLabel}
        <UpDownArrows scale={L.arrows} />
      </button>
      <span className={`shrink-0 h-8 w-px ${L.line}`} aria-hidden="true" />
      {/* A LIST THAT DROPS DOWN, NOT A ROW THAT SCROLLS (14 Dec 2026). Martin,
          with News's bar cut off at "Global Ma": "Instead of showing these
          available filters to scroll horizontally. Show them as a drop down
          list." The chips ran on past the card's edge, so on a phone only All
          and India Market showed and the rest had to be found by swiping a row
          that gave no sign it moved. Now one pill holds the chosen filter and a
          chevron, as wide as the room after the divider, and a tap opens every
          filter as a list under it, the chosen one ticked. The list is a
          panel of several rows, so it is a rectangle with curved corners, not
          a pill. A tap anywhere else, or Escape, shuts it. */}
      <ChipMenu name={name} chips={chips} active={active} onPick={onPick} edge={L.edge} pad={L.chip} />
    </div>
  );
}

function ChipMenu<T extends string>({ name, chips, active, onPick, edge, pad }: {
  name: string; chips: readonly T[]; active: T; onPick: (chip: T) => void; edge: string; pad: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // pointerdown on the window, ignoring taps inside the menu: the trigger's
    // own click toggles it, and a row's click picks before it closes.
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={box} className="relative flex-1 min-w-0" data-chip-menu={name}>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} data-chip-menu-toggle=""
        onClick={() => setOpen((o) => !o)}
        className={`w-full h-8 rounded-full ${pad} flex items-center justify-between gap-2 text-[12px] font-medium whitespace-nowrap border ${edge} text-foreground active:bg-foreground/10`}>
        <span className="truncate">{active}</span>
        <ChevronDown size={15} strokeWidth={1.8} className={`shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="listbox" aria-label={name} data-chip-menu-list=""
          className="absolute left-0 right-0 top-[calc(100%+10px)] z-[70] rounded-2xl bg-card p-1.5 shadow-xl overflow-hidden"
          style={{ border: '1px solid color-mix(in srgb, var(--foreground) 22%, transparent)' }}>
          {chips.map((c) => (
            <button key={c} type="button" role="option" aria-selected={c === active} data-chip={c}
              onClick={() => { onPick(c); setOpen(false); }}
              className={`no-pill w-full rounded-xl flex items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] transition-colors ${
                c === active ? 'text-primary font-semibold bg-primary/10' : 'text-foreground/90 active:bg-foreground/10'}`}>
              <span className="truncate">{c}</span>
              {c === active && <Check size={15} strokeWidth={2} className="shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
