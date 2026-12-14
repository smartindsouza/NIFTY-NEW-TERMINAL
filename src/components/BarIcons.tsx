import React from 'react';

// THE ROW OF FIVE'S ICONS (17 Nov 2026). Martin, with a picture of Lemonn's
// row (Range, Interval, Indicators, Drawings, Settings): "Use the same icons
// for my app as well." Lemonn's are its own drawings, not in the icon set the
// app uses, so these four are drawn here to the same idea: a dotted frame
// over a measured line for Range, a script fx for Indicators, a pencil
// leaving a line for Drawings, a cog with a solid hub for Settings. (Interval
// has no icon in either app — it shows the interval.) They take the colour of
// their text and the `size` the old icons took.
type P = { size?: number; className?: string };
const box = (size: number, className: string | undefined, kids: React.ReactNode, sw = 1.9) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw}
    strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">{kids}</svg>
);

export const RangeIcon = ({ size = 18, className }: P) => box(size, className, <>
  {[4, 8, 12, 16, 20].map((x) => <circle key={`t${x}`} cx={x} cy={4.5} r={1} fill="currentColor" stroke="none" />)}
  {[8.5, 12.5].map((y) => [4, 20].map((x) => <circle key={`s${x}${y}`} cx={x} cy={y} r={1} fill="currentColor" stroke="none" />))}
  <path d="M4 19.5h16M4 17v5M20 17v5" />
</>);

// THE ROW'S ICONS FROM MARTIN'S PICTURE OF THE CHART SCREEN (14 Dec 2026):
// "Remove the existing card design for the chart and add this to chart
// screen". His row is five squircles, each with a fine line drawing: rising
// bars under an arrow (Strategy), a clock (the interval, whose figure moved
// into its name), sliders (Indicators), a pencil over a line (Drawings) and
// a cog with an open hub (Settings). Drawn here at his line weight, 1.5 on
// 24, about as fine as his against their 54pt squares. ScalperX's menu uses
// the same four, so it changed with them.
export const StrategyIcon = ({ size = 18, className }: P) => box(size, className, <>
  <rect x="3" y="16.5" width="2.6" height="3.5" rx="0.6" />
  <rect x="7.6" y="14" width="2.8" height="6" rx="0.8" />
  <rect x="12.4" y="12.5" width="3" height="7.5" rx="1.4" />
  <rect x="17.4" y="10" width="3" height="10" rx="0.8" />
  <path d="M3 11.5l4.5-4 4 3.2L20.5 3.5" />
  <path d="M16 3.5h4.5V8" />
</>, 1.5);

export const IntervalIcon = ({ size = 18, className }: P) => box(size, className, <>
  <path d="M19.37 17.16A9 9 0 1 1 20.46 8.92" />
  <path d="M11.5 7.5V12h3.8" />
  <circle cx="20.9" cy="12" r="0.9" fill="currentColor" stroke="none" />
  <circle cx="20.3" cy="14.6" r="0.9" fill="currentColor" stroke="none" />
</>, 1.5);

export const IndicatorsIcon = ({ size = 18, className }: P) => box(size, className, <>
  <path d="M6 3v10M6 17v4M12 3v18M18 3v5M18 12v9" />
  <circle cx="6" cy="15" r="2" />
  <circle cx="18" cy="10" r="2" />
  <path d="M10 7h4M10.6 14.2L12 16l1.4-1.8z" />
</>, 1.5);

export const DrawingsIcon = ({ size = 18, className }: P) => box(size, className, <>
  <path d="M13 21h8" />
  <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
  <path d="M15 5l4 4" />
</>, 1.5);

export const SettingsIcon = ({ size = 18, className }: P) => box(size, className, <>
  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
  <circle cx="12" cy="12" r="3" />
</>, 1.5);
