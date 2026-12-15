import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * A SLIDER OF THE CHOSEN COLOUR'S OWN SHADES (12 Dec 2026). Martin: "I want the
 * slider for that particular color selected only. Say for example I selected
 * black. I want the slider that ranges from black to grey to white. Like all
 * shades of black." The system colour picker is a whole spectrum, and on a phone
 * nudging a near-black background a touch lighter in it is guesswork. This runs
 * from black, through the picked colour, to white: its track is the colour's hue
 * and saturation at every lightness, and dragging changes the lightness alone.
 *
 * THE HUE IS REMEMBERED, NOT READ BACK. Dragged to either end the colour IS
 * black or white, which have no hue: read back from that hex, the track would
 * turn grey and the colour could not be brought back. So the hue and saturation
 * are taken from the colour only when it changes from elsewhere (the picker, the
 * hex field, a preset), never from what this slider itself just wrote.
 *
 * LIGHTER ONLY, FROM THE PICKED COLOUR (13 Dec 2026). Martin: "I don't need the
 * black color on the slider for the color selected. Just lighten the shade
 * towards lighter from the color shade chosen." The track used to run black ->
 * colour -> white, so half of it was darker versions nobody wanted and the
 * picked colour sat in the middle. It now starts AT the picked colour and runs
 * to white; dragging right only lightens. The starting lightness is remembered
 * with the hue, for the same reason: what the slider wrote is lighter than
 * where the track starts, and reading it back would move the start each drag
 * and the picked colour could never be brought back by dragging left. A colour
 * that is already near black (the dark-theme background) still gets its whole
 * black-to-white range, because black is where it starts.
 *
 * IT STOPS SHORT OF WHITE (13 Dec 2026). Martin: "Don't bring the slider all
 * the way to white. Keep the maximum lighter shade of that color selected
 * before it becomes white." Lightness 100 is white whatever the hue, so the
 * right end used to throw the chosen colour away and the last few steps were
 * all near-white tints nobody could tell apart. The track now ends at
 * LIGHTEST (95), the palest shade that still reads as the colour (the yellow
 * accent #eab308 ends at #fef8e6, a grey at #f2f2f2).
 *
 * AND A LITTLE DARKER TOO, WITH THE COLOUR A SIXTH OF THE WAY IN (15 Dec 2026).
 * Martin, circling a place a sixth of the way along the accent's slider: "I
 * want the sliders knob to sit somewhere here instead of the extreme left.
 * Because I want the color to go more darker when I move it towards the
 * left." The picked colour now stands there (AT), and the short stretch to
 * its left darkens it to half its lightness (DARKEST): mint #b5dfb8 to a
 * mid green, not to black (he did not want black, 13 Dec). The rest of the
 * track still lightens it to LIGHTEST. The two sides cover different spans
 * of lightness, so the input runs over positions (0..STEPS) mapped to
 * lightness side by side, and the track's shades are laid at their places.
 * A colour already paler than LIGHTEST stands at the right end, with only
 * darker shades to its left; a black, with nothing darker, at the left end.
 */

const LIGHTEST = 95
/** Where on the track the picked colour sits: about a sixth of the way along. */
const AT = 1 / 6
/** How dark the left end goes: the picked colour at half its lightness. */
const DARKEST = 0.5
/** The input runs over positions 0..STEPS, not lightness: the two sides of the
 *  picked colour cover different spans of lightness at different rates. */
const STEPS = 1000

function hexToHsl(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec((hex || "").trim())
  if (!m) return null
  let h = m[1]
  if (h.length === 3) h = h.split("").map((c) => c + c).join("")
  const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2
  if (max === min) return [0, 0, l * 100]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [hue * 60, s * 100, l * 100]
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, "0")
  return `#${f(0)}${f(8)}${f(4)}`
}

function ShadeSlider({ value, onChange, label, className }: { value: string; onChange: (hex: string) => void; label?: string; className?: string }) {
  const hsl = hexToHsl(value)
  const base = React.useRef<{ h: number; s: number; l: number; hex: string } | null>(null)
  const wrote = React.useRef<string | null>(null)
  if (hsl && (base.current === null || wrote.current?.toLowerCase() !== value.toLowerCase())) {
    base.current = { h: hsl[0], s: hsl[1], l: Math.min(99, Math.floor(hsl[2] * 2) / 2), hex: value }
    wrote.current = null
  }
  if (!hsl || !base.current) return null
  const { h, s, l: from } = base.current
  const top = Math.max(from, LIGHTEST)
  const dark = from * DARKEST
  // Where the picked colour stands. A colour already as pale as the right end
  // has nothing to the right, so it stands at the right end and the whole
  // track darkens it; a black has nothing darker, so it stands at the left
  // end and the whole track lightens it, as before.
  const at = top <= from ? 1 : from - dark < 0.5 ? 0 : AT
  const lAt = (pos: number) => {
    const t = pos / STEPS
    if (t <= at) return at > 0 ? dark + (from - dark) * (t / at) : from
    return from + (top - from) * ((t - at) / (1 - at))
  }
  const posOf = (l: number) => {
    if (l <= from) return at > 0 && from > dark ? Math.max(0, (l - dark) / (from - dark)) * at * STEPS : 0
    return top > from ? (at + Math.min(1, (l - from) / (top - from)) * (1 - at)) * STEPS : at * STEPS
  }
  const atPos = Math.round(at * STEPS)
  // The track drawn as it maps: three shades across the darker sixth, four
  // across the rest, each at its own place.
  const stops: [number, number][] = [[0, lAt(0)], [at / 2, lAt((at / 2) * STEPS)], [at, from],
    ...[0.25, 0.5, 0.75, 1].map((u): [number, number] => [at + (1 - at) * u, lAt((at + (1 - at) * u) * STEPS)])]
  const track = `linear-gradient(to right, ${stops.map(([t, l]) => `${hslToHex(h, s, l)} ${(t * 100).toFixed(2)}%`).join(", ")})`
  // Its own colour, exactly, reads as standing where the picked colour stands:
  // its lightness rounded on the way in could put the knob a step off it.
  const pos = value.toLowerCase() === base.current.hex.toLowerCase() ? atPos : Math.round(posOf(hsl[2]))
  return (
    <input
      type="range"
      min={0}
      max={STEPS}
      step={1}
      value={pos}
      aria-label={label ? `${label}, shade` : "Shade"}
      data-shade-slider=""
      onChange={(e) => {
        // At the picked colour's own place is the picked colour itself,
        // exactly: worked out again from a rounded lightness it came back one
        // shade off (#eab308 returned as #e8b108). A step or two either side
        // of it snaps to it, so a finger can find it again.
        const v = Number(e.target.value)
        const hex = Math.abs(v - atPos) <= 4 ? base.current!.hex : hslToHex(h, s, lAt(v))
        wrote.current = hex; onChange(hex)
      }}
      className={cn("shade-slider w-full", className)}
      style={{ background: track, ["--thumb" as any]: value, ["--f" as any]: pos / STEPS }}
    />
  )
}

export { ShadeSlider, hexToHsl, hslToHex }
