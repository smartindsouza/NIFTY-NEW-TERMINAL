import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * THE APP'S ONE LOADING LOOK (11 Dec 2026). Martin: "Use the same loading
 * animations as the journal card for all the screens when loading". The journal's
 * card, as it switches between Journal and Funds, shows pulsing rounded bars where
 * its labels and figures will be (A SHORT LOADING SHIMMER ON SWITCHING in
 * TradeJournal.tsx). Elsewhere a screen loading its data said "Loading…" or turned
 * a spinner, each in its own way. They all show these bars now.
 *
 * The bars are the text's own colour, faintly (foreground at 10% for a label, 15%
 * for a figure), so they follow every theme; pills, because each stands for one
 * line of text. Four layouts, for what is about to appear:
 *   figures  a label and a big figure, then rows of label/figure pairs either side
 *            (a card of numbers, as the journal's);
 *   list     rows of a title and a line under it, with a figure on the right
 *            (news, trades, an option chain, the sidebar's markets);
 *   line     one bar, for a line of text inside something already drawn;
 *   chart    a row of candle-like bars, for a chart that has not drawn yet.
 * A spinner on a button that is doing something (Run, Buy, Refresh) is not a
 * screen loading and stays a spinner.
 */
type Variant = "figures" | "list" | "line" | "chart"

const Bar = ({ className }: { className?: string }) => (
  <div className={cn("rounded-full bg-foreground/10", className)} />
)

function LoadingBars({
  variant = "figures",
  rows = 3,
  className,
  label = "Loading",
}: {
  variant?: Variant
  rows?: number
  className?: string
  /** Read out instead of the bars. */
  label?: string
}) {
  let body: React.ReactNode
  if (variant === "line") {
    body = <Bar className="h-3 w-40 max-w-full" />
  } else if (variant === "list") {
    body = (
      <div className="space-y-4">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="flex-1 min-w-0 space-y-2">
              <Bar className={cn("h-3.5 bg-foreground/15", i % 3 === 0 ? "w-3/5" : i % 3 === 1 ? "w-1/2" : "w-2/3")} />
              <Bar className={cn("h-2.5", i % 2 ? "w-1/3" : "w-2/5")} />
            </div>
            <Bar className="h-3.5 w-16 shrink-0" />
          </div>
        ))}
      </div>
    )
  } else if (variant === "chart") {
    // Candle bodies along a gentle rise and fall: [how far up, 0-100%; how tall, px].
    const cs: [number, number][] = [[30, 22], [36, 16], [33, 26], [44, 18], [52, 28], [47, 14], [56, 24], [63, 18], [58, 30], [66, 16],
      [61, 22], [54, 26], [49, 16], [57, 20], [64, 28], [70, 18], [67, 22], [74, 16], [69, 26], [62, 18], [66, 24], [72, 20]]
    body = (
      <div className="relative h-full min-h-[160px] flex justify-between px-4">
        {cs.map(([up, h], i) => (
          <div key={i} className="relative w-[7px] h-full">
            <div className={cn("absolute inset-x-0 rounded-full", i % 3 === 1 ? "bg-foreground/15" : "bg-foreground/10")}
              style={{ bottom: `calc(${up}% * 0.8)`, height: h }} />
          </div>
        ))}
      </div>
    )
  } else {
    body = (
      <div className="space-y-5">
        <div className="space-y-2.5">
          <Bar className="h-3 w-24" />
          <Bar className="h-5 w-36 bg-foreground/15" />
        </div>
        {Array.from({ length: Math.max(1, rows - 1) }).map((_, i) => (
          <div key={i} className="flex justify-between gap-4">
            <div className="space-y-2">
              <Bar className="h-3 w-24" />
              <Bar className="h-4 w-16 bg-foreground/15" />
            </div>
            <div className="space-y-2 flex flex-col items-end">
              <Bar className="h-3 w-24" />
              <Bar className="h-4 w-20 bg-foreground/15" />
            </div>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div data-loading-bars={variant} role="status" aria-busy="true" aria-label={label} className={cn("animate-pulse", className)}>
      {body}
      <span className="sr-only">{label}</span>
    </div>
  )
}

export { LoadingBars }
