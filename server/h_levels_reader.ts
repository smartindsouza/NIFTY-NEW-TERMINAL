// READING H LEVELS OFF THE CHANNEL'S SCREENSHOT, WITHOUT ANY AI (13 Dec 2026).
//
// Martin: "Why do you need Gemini or Anthropic to fetch H LEVELS? can't it be
// done without it?" — it can. The picture is always the same TradingView chart:
// the six levels are drawn as horizontal lines with a coloured price tag on the
// right edge — two red (Red Zone), two orange (Trap Zone), two green (Green
// Zone). So the reader:
//   1. finds the solid red / orange / green tags in the price column by colour,
//   2. keeps only a tag whose own colour runs as a SOLID LINE across the chart —
//      on a falling day TradingView paints the current-price tag red too, and the
//      volume tag can be red or green, but neither has a solid line behind it,
//   3. reads the digits inside each tag with Tesseract (free, runs on the server,
//      digits and , . only),
//   4. accepts the set only if it is exactly 2 + 2 + 2 and red > orange > green.
// Which index it is comes from the size of the numbers (NIFTY ~25k, Bank Nifty
// ~58k, SENSEX ~84k), so the chart's title is never read.
import jpeg from 'jpeg-js';
import path from 'node:path';
import { createRequire } from 'node:module';

export type Tag = { colour: 'red' | 'orange' | 'green'; x0: number; x1: number; y0: number; y1: number; lineFill: number; centreFill: number };
export type ReadResult =
  | { ok: true; symbol: 'NIFTY' | 'BANKNIFTY' | 'SENSEX'; levels: number[]; tags: (Tag & { value: number })[] }
  | { ok: false; error: string; tags?: (Tag & { value: number | null; text?: string })[] };

/** Hue-based class of one pixel, or null for anything not a strong tag colour. */
export function colourOf(r: number, g: number, b: number): Tag['colour'] | null {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
  if (mx < 110 || c < 60) return null;               // grey, white, black, pale (the tag green is a dull #4A984C)
  let h: number;
  if (mx === r) h = (60 * ((g - b) / c) + 360) % 360;
  else if (mx === g) h = 60 * ((b - r) / c) + 120;
  else h = 60 * ((r - g) / c) + 240;
  if (h >= 340 || h < 12) return 'red';               // TradingView red #F23645 ≈ 355°
  if (h >= 25 && h < 50) return 'orange';             // #FF9800 / #F5A623 ≈ 36°
  if (h >= 95 && h < 140) return 'green';             // #43A047 / #4CAF50 ≈ 122° (teal #089981 is ≈ 170°: skipped)
  return null;
}

/** Solid coloured tags in the rightmost price column. */
export function findTags(px: Uint8Array | Buffer, w: number, h: number): Tag[] {
  const at = (x: number, y: number) => { const i = (y * w + x) * 4; return colourOf(px[i], px[i + 1], px[i + 2]); };
  // The price column: TradingView's axis is the last ~5% of the width. Starting
  // there keeps out the level lines themselves and the volume-profile bars that
  // sit just left of it on some charts.
  const colX0 = Math.floor(w * 0.94);
  // Rows where one tag colour covers a good part of the column. Counted, not
  // required to be one unbroken run: the tag's white digits cut every middle row.
  const rowCls: (Tag['colour'] | null)[] = new Array(h).fill(null);
  const need = Math.max(20, Math.floor((w - colX0) * 0.25));
  for (let y = 0; y < h; y++) {
    const n = { red: 0, orange: 0, green: 0 };
    for (let x = colX0; x < w; x++) { const c = at(x, y); if (c) n[c]++; }
    const best = (Object.keys(n) as Tag['colour'][]).sort((a, b) => n[b] - n[a])[0];
    rowCls[y] = n[best] >= need ? best : null;
  }
  const tags: Tag[] = [];
  for (let y = 0; y < h;) {
    const c = rowCls[y];
    if (!c) { y++; continue; }
    let y1 = y; while (y1 + 1 < h && rowCls[y1 + 1] === c) y1++;
    const hgt = y1 - y + 1;
    // Two tags stacked edge to edge merge into one run (27 Nov: the red price tag
    // 25,884.50 sat right on the 25,875 level's tag). A tag is ~26 px on these
    // charts (~1% of the height): a run of two or three of them is cut evenly.
    const one = Math.max(14, Math.round(h * 0.024));
    const parts = hgt > one * 1.6 && hgt <= 80 * 3 ? Math.round(hgt / one) : 1;
    for (let k = 0; k < parts; k++) {
      const a = y + Math.floor((hgt * k) / parts), b = y + Math.floor((hgt * (k + 1)) / parts) - 1;
      if (b - a + 1 < 12 || b - a + 1 > 80) continue;
      const ym = Math.floor((a + b) / 2);
      let x0 = w - 1, x1 = colX0;
      for (let x = colX0; x < w; x++) if (at(x, ym) === c) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
      // How much of the chart's width, left of the tag, carries the same colour.
      // Searched ±30 rows: when tags would overlap, TradingView pushes one off its
      // line (1 Dec: 13 rows above it; Bank Nifty 55,931: under the volume tag).
      // centreFill is the same at the tag's own rows only — used to tell a level
      // from a price tag that happens to sit near one.
      const fillAt = (yy: number) => { let n = 0, tot = 0; for (let x = Math.floor(w * 0.02); x < Math.floor(w * 0.8); x += 2) { tot++; if (at(x, yy) === c) n++; } return n / tot; };
      let lineFill = 0, centreFill = 0;
      for (let yy = Math.max(0, a - 30); yy <= Math.min(h - 1, b + 30); yy++) {
        const f = fillAt(yy); lineFill = Math.max(lineFill, f);
        if (yy >= a && yy <= b) centreFill = Math.max(centreFill, f);
      }
      tags.push({ colour: c, x0, x1, y0: a, y1: b, lineFill, centreFill });
    }
    y = y1 + 1;
  }
  return tags;
}

/** The tag cut out as black text on white, scaled up 4x, as a JPEG Tesseract can open.
 *  Ink is anything far from the tag's own colour: the red and green tags carry
 *  WHITE digits, the orange ones BLACK digits. The crop is held to the tag box
 *  itself, so a grey axis label beside it (that once turned 25,973 into 25,872)
 *  and the white chart are never in it. The tag's colour is taken as the average of its pixels of its class. */
export function tagImage(px: Uint8Array | Buffer, w: number, t: Tag) {
  // Exactly the tag box: the columns where most of the tag's rows are the tag's
  // colour (the digits cover less than half of any column). Judged over all rows,
  // not one: a grey axis label overlapping the tag's top edge cut a one-row test
  // short and lost the first digits (59,853 read as "3,853").
  const cls = (x: number, y: number) => { const i = (y * w + x) * 4; return colourOf(px[i], px[i + 1], px[i + 2]); };
  const isBox = (x: number) => { let n = 0; for (let y = t.y0; y <= t.y1; y++) if (cls(x, y) === t.colour) n++; return n >= (t.y1 - t.y0 + 1) * 0.4; };
  const xm = Math.floor((t.x0 + t.x1) / 2);
  let bx0 = xm, bx1 = xm, gap = 0;
  // A column of a wide digit can fall under 40%: allow a short gap inside the box.
  for (let x = xm - 1; x >= t.x0; x--) { if (isBox(x)) { bx0 = x; gap = 0; } else if (++gap > 6) break; }
  gap = 0;
  for (let x = xm + 1; x <= t.x1; x++) { if (isBox(x)) { bx1 = x; gap = 0; } else if (++gap > 6) break; }
  const sx0 = bx0 + 2, sx1 = bx1 - 2, sy0 = t.y0 + 1, sy1 = t.y1 - 1;
  let br = 0, bg = 0, bb = 0, nb = 0;
  for (let y = sy0; y <= sy1; y++) for (let x = sx0; x <= sx1; x++) {
    const i = (y * w + x) * 4;
    if (colourOf(px[i], px[i + 1], px[i + 2]) === t.colour) { br += px[i]; bg += px[i + 1]; bb += px[i + 2]; nb++; }
  }
  br /= nb || 1; bg /= nb || 1; bb /= nb || 1;
  const cw = sx1 - sx0 + 1, ch = sy1 - sy0 + 1, S = 4, B = 16;
  const ow = cw * S + 2 * B, oh = ch * S + 2 * B;
  const out = Buffer.alloc(ow * oh * 4, 255);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const i = ((sy0 + y) * w + (sx0 + x)) * 4;
    // Soft edges (grey for half-covered pixels) read far better than a hard
    // black/white cut, which left the strokes one pixel thin.
    const d = Math.hypot(px[i] - br, px[i + 1] - bg, px[i + 2] - bb);
    const ink = Math.max(0, Math.min(255, Math.round(255 - (d - 40) * 1.4)));
    for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
      const o = (((y * S + dy + B) * ow) + (x * S + dx + B)) * 4;
      out[o] = out[o + 1] = out[o + 2] = ink;
    }
  }
  return jpeg.encode({ data: out, width: ow, height: oh }, 100).data as Buffer;
}

let workerP: Promise<any> | null = null;
async function worker() {
  if (!workerP) workerP = (async () => {
    const { createWorker } = await import('tesseract.js');
    // Language data from the installed package, not a download at run time.
    const req = createRequire(import.meta.url ?? __filename);
    const langPath = path.join(path.dirname(req.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
    const wk = await createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none' } as any);
    await wk.setParameters({ tessedit_char_whitelist: '0123456789,.', tessedit_pageseg_mode: '7' as any });
    return wk;
  })();
  return workerP;
}
/** Free the OCR engine's memory (about 100 MB) once the morning's reading is done. */
export async function closeReader() { const p = workerP; workerP = null; if (p) { try { await (await p).terminate(); } catch { } } }

/** A level as TradingView prints it: "25,644.00" — five digits and two decimals
 *  for every index Martin trades. The separators are where the OCR slips (a
 *  missing comma "25644.00", a comma read as a dot "24.782.00"), so they are
 *  ignored and the LAST SEVEN DIGITS are the number: a stray mark read in front
 *  (18 Nov: "325,644.00") falls away. Fewer than seven digits is a failed read,
 *  never a guess. */
export function parseTagText(text: string): number | null {
  const d = String(text || '').replace(/\D/g, '');
  if (d.length < 7) return null;
  const s7 = d.slice(-7);
  const v = Number(`${s7.slice(0, 5)}.${s7.slice(5)}`);
  return Number.isFinite(v) && v >= 10000 ? v : null;
}

export function symbolFor(levels: number[]): 'NIFTY' | 'BANKNIFTY' | 'SENSEX' | null {
  const mid = levels[Math.floor(levels.length / 2)];
  if (mid >= 12000 && mid < 40000) return 'NIFTY';
  if (mid >= 40000 && mid < 72000) return 'BANKNIFTY';
  if (mid >= 72000 && mid < 140000) return 'SENSEX';
  return null;
}

/** Check a read set: 2 red, 2 orange, 2 green, red above orange above green, one index. */
export function checkSet(tags: (Tag & { value: number })[]): ReadResult {
  // More than two of a colour: a price tag got in. The levels are whole numbers
  // (".00") and sit on their own line; prefer those.
  const by = (c: Tag['colour']) => {
    let ts = tags.filter(t => t.colour === c);
    if (ts.length > 2) ts = [...ts].sort((a, b) => (Number(b.value % 1 === 0) - Number(a.value % 1 === 0)) || (b.centreFill - a.centreFill)).slice(0, 2);
    return ts.map(t => t.value).sort((a, b) => b - a);
  };
  const red = by('red'), orange = by('orange'), green = by('green');
  if (red.length !== 2 || orange.length !== 2 || green.length !== 2)
    return { ok: false, error: `expected 2 red, 2 orange, 2 green levels; read ${red.length}, ${orange.length}, ${green.length}`, tags };
  const levels = [...red, ...orange, ...green];
  for (let i = 1; i < 6; i++) if (!(levels[i] < levels[i - 1])) return { ok: false, error: `levels are not in order top to bottom: ${levels.join(', ')}`, tags };
  const symbol = symbolFor(levels);
  if (!symbol) return { ok: false, error: `levels ${levels.join(', ')} do not look like NIFTY, Bank Nifty or SENSEX`, tags };
  if (levels[0] / levels[5] > 1.25) return { ok: false, error: `levels spread too wide to be one index: ${levels.join(', ')}`, tags };
  return { ok: true, symbol, levels: levels.map(v => Math.round(v)), tags };
}

export async function readHLevelsImage(buf: Buffer): Promise<ReadResult> {
  let img: { width: number; height: number; data: Uint8Array };
  try { img = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 256 }); }
  catch (e: any) { return { ok: false, error: `not a readable JPEG picture (${e?.message || e})` }; }
  const all = findTags(img.data, img.width, img.height);
  const lined = all.filter(t => t.lineFill >= 0.6);
  if (!lined.length) return { ok: false, error: 'no coloured level lines found — not an H levels chart?' };
  const wk = await worker();
  const read: (Tag & { value: number | null; text: string })[] = [];
  for (const t of lined) {
    const { data } = await wk.recognize(tagImage(img.data, img.width, t));
    read.push({ ...t, text: data.text.trim(), value: parseTagText(data.text) });
  }
  const bad = read.filter(t => t.value == null);
  if (bad.length) return { ok: false, error: `could not read ${bad.length} tag(s): ${bad.map(b => JSON.stringify(b.text)).join(', ')}`, tags: read };
  return checkSet(read as (Tag & { value: number })[]);
}
