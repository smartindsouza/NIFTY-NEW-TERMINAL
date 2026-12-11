// ACCENT MODE: red becomes the accent colour, green becomes a light neutral.
//
// Martin (11 Dec 2026): "a button beside the accent color setting that switches
// the entire color to accent color. Like for example whatever is red on the
// chart will change to accent color including the candlesticks, indicators etc.
// and the green to a lighter color, like grey in the light theme and white in
// the dark theme."
//
// TWO HALVES, because the app paints colour two ways:
//
// 1. THE PAGE (HTML). Tailwind v4 draws every red/rose/green/emerald class from
//    a CSS variable (--color-red-500 ...). html.accent-mode re-points those
//    variables at the accent and at a neutral scale (src/index.css, ACCENT MODE),
//    so every badge, figure and button follows with no component touched.
//
// 2. THE CHART (canvas). lightweight-charts and the chart's own overlays paint
//    with colour strings handed to a 2D context, hundreds of them across
//    AdvancedChart (candles, volume, indicators, zones, markers). Rewriting each
//    call site would miss some and drift out of step with every new indicator.
//    Instead the context itself is taught the mapping: while the mode is on, a
//    colour set as fillStyle / strokeStyle / shadowColor, or added to a
//    gradient, is read, and if it is RED it is swapped for the accent and if it
//    is GREEN for the neutral, keeping its transparency. Everything else
//    (blue VWAP, yellow levels, the accent itself) passes through untouched.
//    The candle colours the user picked in Settings count as red/green whatever
//    their hue, so a custom grey/orange pair follows the mode too.
//
// With the mode off the setters are the browser's own, and the cost is one
// boolean check per colour set.

type RGB = [number, number, number];

const state = {
  on: false,
  accent: [168, 85, 247] as RGB,
  neutral: [240, 240, 240] as RGB,
  userUp: null as RGB | null,
  userDown: null as RGB | null,
};
const cache = new Map<string, string>();

function parseColor(c: string): { rgb: RGB; a: number } | null {
  const s = c.trim().toLowerCase();
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map(x => x + x).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    const rgb: RGB = [n(0), n(2), n(4)];
    if (rgb.some(isNaN)) return null;
    return { rgb, a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    if (p.length < 3) return null;
    const rgb = p.slice(0, 3).map(Number) as RGB;
    if (rgb.some(isNaN)) return null;
    let a = 1;
    if (p[3] != null) a = p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3]);
    return { rgb, a: isNaN(a) ? 1 : a };
  }
  return null;
}

function hsl([r, g, b]: RGB) {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s, l };
}

const same = (a: RGB | null, b: RGB) => !!a && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function classify(rgb: RGB): 'red' | 'green' | null {
  if (same(state.userDown, rgb)) return 'red';
  if (same(state.userUp, rgb)) return 'green';
  const { h, s, l } = hsl(rgb);
  if (s < 0.35 || l < 0.18 || l > 0.85) return null;
  // Red and rose: #ef4444 (0°), #dc2626, #f43f5e (350°), #f87171. Orange
  // (#f97316, 25°) and pink (#ec4899, 330°) are left alone; either may be the
  // accent itself.
  if (h >= 342 || h <= 12) return 'red';
  // Green through teal: #22c55e (142°), #10b981 (160°), #26a69a (174°).
  if (h >= 85 && h <= 178) return 'green';
  return null;
}

function mapColor(c: string): string {
  let out = cache.get(c);
  if (out !== undefined) return out;
  out = c;
  const p = parseColor(c);
  if (p) {
    const kind = classify(p.rgb);
    if (kind) {
      const [r, g, b] = kind === 'red' ? state.accent : state.neutral;
      out = p.a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${p.a})`;
    }
  }
  if (cache.size > 4000) cache.clear();
  cache.set(c, out);
  return out;
}

let patched = false;
function patch() {
  if (patched || typeof window === 'undefined') return;
  patched = true;
  const protos: any[] = [];
  if (typeof CanvasRenderingContext2D !== 'undefined') protos.push(CanvasRenderingContext2D.prototype);
  if (typeof (window as any).OffscreenCanvasRenderingContext2D !== 'undefined') protos.push((window as any).OffscreenCanvasRenderingContext2D.prototype);
  for (const proto of protos) {
    for (const prop of ['fillStyle', 'strokeStyle', 'shadowColor']) {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (!d || !d.set || !d.get) continue;
      Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: d.enumerable,
        get: d.get,
        set(v: any) { d.set!.call(this, state.on && typeof v === 'string' ? mapColor(v) : v); },
      });
    }
  }
  if (typeof CanvasGradient !== 'undefined') {
    const add = CanvasGradient.prototype.addColorStop;
    CanvasGradient.prototype.addColorStop = function (offset: number, color: string) {
      return add.call(this, offset, state.on && typeof color === 'string' ? mapColor(color) : color);
    };
  }
}

export function setAccentMode(opts: { on: boolean; accent: string; theme: 'dark' | 'light'; up: string; down: string; upLight?: string; upDark?: string }) {
  const accent = parseColor(opts.accent)?.rgb ?? state.accent;
  const neutral: RGB = opts.theme === 'light'
    ? (parseColor(opts.upLight || '')?.rgb ?? [148, 150, 158])
    : (parseColor(opts.upDark || '')?.rgb ?? [240, 240, 240]);
  const up = parseColor(opts.up)?.rgb ?? null;
  const down = parseColor(opts.down)?.rgb ?? null;
  const changed = opts.on !== state.on || !same(state.accent, accent) || !same(state.neutral, neutral)
    || !same(state.userUp, up ?? [-1, -1, -1]) || !same(state.userDown, down ?? [-1, -1, -1]);
  if (!changed) return;
  if (opts.on) patch();
  state.on = opts.on;
  state.accent = accent;
  state.neutral = neutral;
  state.userUp = up;
  state.userDown = down;
  cache.clear();
  // Canvases only pick the new colours up when they next draw. The chart
  // repaints on its own when the mode or the colours change (its effect lists
  // them), and a resize nudges every other canvas to draw again.
  // Later, not now: this runs while App renders, and a resize handler that
  // sets state must not run inside a render.
  setTimeout(() => { try { window.dispatchEvent(new Event('resize')); } catch (e) {} }, 0);
}

// For colours the chart writes straight into the page as inline styles (the
// price change beside the symbol), which neither the CSS variables nor the
// canvas mapping can reach.
export function accentMapped(c: string): string {
  return state.on ? mapColor(c) : c;
}
