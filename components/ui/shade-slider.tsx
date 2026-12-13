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
 */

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
  const track = `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1].map((t) => hslToHex(h, s, from + (100 - from) * t)).join(", ")})`
  return (
    <input
      type="range"
      min={from}
      max={100}
      step={0.5}
      value={Math.max(from, Math.round(hsl[2] * 2) / 2)}
      aria-label={label ? `${label}, shade` : "Shade"}
      data-shade-slider=""
      onChange={(e) => {
        // Back at the left end is the picked colour itself, exactly: worked
        // out again from a rounded lightness it came back one shade off
        // (#eab308 returned as #e8b108).
        const v = Number(e.target.value)
        const hex = v <= from ? base.current!.hex : hslToHex(h, s, v)
        wrote.current = hex; onChange(hex)
      }}
      className={cn("shade-slider w-full", className)}
      style={{ background: track, ["--thumb" as any]: value }}
    />
  )
}

export { ShadeSlider, hexToHsl, hslToHex }
