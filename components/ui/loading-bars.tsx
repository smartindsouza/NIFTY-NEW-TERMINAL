import * as React from "react"
import { cn } from "@/lib/utils"
import { FolderCard } from "@/components/ui/card"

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

const Bar = ({ className, style }: { className?: string; style?: React.CSSProperties }) => (
  <div className={cn("rounded-full bg-foreground/10", className)} style={style} />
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

/* CARD-SHAPED LOADING (12 Dec 2026). Martin, with the News screen loading: "the
 * news screen has small cards for each news bulletin, but the loading animation
 * shows as if it's loading one full big card and nothing else. I want the loading
 * animations to match the cards size and the card positions for they are
 * loading." A screen that waits for its list drew one big card of bars, whatever
 * was coming; these draw the cards that are coming instead, each in the real
 * card's box (its classes copied from the card it stands for), so when the data
 * lands the cards appear where their outlines already were. Change a real card's
 * size or padding and change its outline here with it. */

/** A bar inside a line of text (a folder tab's title, a chip): inline, so it
 *  sits where the words would. */
const InlineBar = ({ className }: { className?: string }) => (
  <span className={cn("inline-block align-middle rounded-full bg-foreground/15", className)} />
)

/** News bulletins: the News card (px-3.5 py-3 md:p-6, gap-2 md:gap-4) with its
 *  chips row, a two-line title and the time / link footer. */
function LoadingNewsCards({ count = 6, label = "Loading the news" }: { count?: number; label?: string }) {
  return (
    <div data-loading-cards="news" role="status" aria-busy="true" aria-label={label} className="space-y-2.5 md:space-y-4 animate-pulse">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-card fcard-plain rounded-xl px-3.5 py-3 md:p-6 flex flex-col gap-2 md:gap-4">
          <div className="flex items-center gap-1.5">
            <Bar className="h-4 w-16 rounded-md" />
            <Bar className="h-4 w-12 rounded-md" />
            <Bar className="h-4 w-14 rounded-md" />
          </div>
          <div className="space-y-2 py-0.5">
            <Bar className="h-3 w-full bg-foreground/15" />
            <Bar className={cn("h-3 bg-foreground/15", i % 2 ? "w-1/2" : "w-3/4")} />
          </div>
          <div className="flex items-center justify-between">
            <Bar className="h-2.5 w-20" />
            <Bar className="h-3.5 w-3.5 rounded-sm" />
          </div>
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  )
}

/** The journal's trades: a day's title row, then trade cards with the real
 *  card's box (rounded-[12px], border, pl-[12.5px] pr-3 pt-[16px] pb-[13px]) and
 *  its three rows: when + chips, name + qty, prices + returns. */
function LoadingTradeCards({ count = 4, label = "Loading trades" }: { count?: number; label?: string }) {
  return (
    <div data-loading-cards="trades" role="status" aria-busy="true" aria-label={label} className="animate-pulse">
      <div className="pt-[23px] pb-[17px]"><Bar className="h-3 w-28 bg-foreground/15" /></div>
      <div className="space-y-3 pb-3">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="rounded-[12px] bg-card border border-border pl-[12.5px] pr-3 pt-[16px] pb-[13px]">
            <div className="flex items-center justify-between gap-3">
              <Bar className="h-2.5 w-24" />
              <div className="flex gap-1.5"><Bar className="h-4 w-12 rounded-md" /><Bar className="h-4 w-9 rounded-md" /></div>
            </div>
            <div className="mt-[13px] flex items-center justify-between gap-3">
              <Bar className={cn("h-3 bg-foreground/15", i % 2 ? "w-32" : "w-40")} />
              <Bar className="h-2.5 w-12" />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <Bar className="h-2.5 w-28" />
              <Bar className="h-3 w-16 bg-foreground/15" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">{label}</span>
    </div>
  )
}

/** The Funds tab's box of label / value rows (h-11 each, hairlines between). */
function LoadingFundRows({ rows = 6, label = "Loading funds" }: { rows?: number; label?: string }) {
  return (
    <div data-loading-cards="funds" role="status" aria-busy="true" aria-label={label} className="mt-4 rounded-[12px] bg-card border border-border px-3 lg:px-5 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={cn("flex items-center justify-between h-11", i > 0 && "border-t border-border")}>
          <Bar className={cn("h-2.5", i % 2 ? "w-28" : "w-20")} />
          <Bar className="h-3 w-16 bg-foreground/15" />
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  )
}

/** A folder card whose title is not known yet (the screen's code is still
 *  coming): a bar on the tab, an optional bar chip, and the body given. Where
 *  the title IS known, use the real FolderCard with its real title instead. */
function LoadingFolderCard({ chip, className, children }: { chip?: boolean; className?: string; children?: React.ReactNode }) {
  return (
    <FolderCard aria-hidden="true" className={cn("animate-pulse", className)} title={<InlineBar className="h-3 w-20" />}
      chip={chip ? <span className="inline-block h-2 w-12 rounded-full bg-current opacity-40" /> : undefined} chipTone="muted">
      {children}
    </FolderCard>
  )
}

export { Bar as LoadingBar, LoadingBars, LoadingNewsCards, LoadingTradeCards, LoadingFundRows, LoadingFolderCard, InlineBar }
