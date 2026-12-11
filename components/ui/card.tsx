import * as React from "react"

import { cn } from "@/lib/utils"

// THE FOLDER CARD (11 Dec 2026). Every Card is drawn in the shape of the Home
// widget (Martin: "Use it for all cards layout in The app ... the exact curves
// and design"). A Card whose first child is a CardHeader gets the folder tab:
// the header becomes the tab, its title one centred line. A Card with no header
// is the same body without a tab. The shape lives in index.css (.fcard).
function Card({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "sm" }) {
  const kids = React.Children.toArray(children)
  const first = kids.find((c) => React.isValidElement(c))
  const folder = React.isValidElement(first) && first.type === CardHeader
  // The tab (the header) and the accent tab (any CardChip) go in one row
  // behind the body — the chip starts where the tab's slope does, so it has to
  // sit beside it, not be placed on its own (index.css, THE FOLDER CARD).
  const isChip = (c: React.ReactNode) => React.isValidElement(c) && c.type === CardChip
  return (
    <div
      data-slot="card"
      data-size={size}
      className={cn(
        "group/card flex flex-col gap-4 overflow-hidden rounded-xl bg-card py-4 text-sm text-card-foreground border-0 shadow-none has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:gap-3 data-[size=sm]:py-3 data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
        className,
        folder ? "fcard" : "fcard-plain"
      )}
      {...props}
    >
      {folder ? (
        <>
          <div className="fcard-top">{first}{kids.filter(isChip)}</div>
          {kids.filter((c) => c !== first && !isChip(c))}
        </>
      ) : children}
    </div>
  )
}

/** The glowing accent tab behind a folder card's top-right corner: one short
 *  line (a status, a tag). Place it as a direct child of the card. */
function CardChip({ className, tone, children, ...props }: React.ComponentProps<"div"> & { tone?: "accent" | "muted" | "up" | "down" }) {
  // The line is wrapped so a long one can end in "…" (index.css).
  return (
    <div data-slot="card-chip" data-tone={tone && tone !== "accent" ? tone : undefined} className={cn("fcard-chip", className)} {...props}>
      <span>{children}</span>
    </div>
  )
}

/** A folder card for a hand-built block: title on the tab, optional chip,
 *  then the body. Same shape as a Card with a CardHeader. */
function FolderCard({
  title,
  icon,
  chip,
  chipTone,
  topRight,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  title: React.ReactNode
  icon?: React.ReactNode
  chip?: React.ReactNode
  chipTone?: "accent" | "muted" | "up" | "down"
  /** A control at the top right, outside the tabs, beside where a chip
   *  would be (the News page's refresh, 11 Dec 2026). */
  topRight?: React.ReactNode
}) {
  return (
    <div data-slot="folder-card" className={cn("fcard text-card-foreground", className)} {...props}>
      <div className="fcard-top">
        <div className="fcard-tab">{icon}<span>{title}</span></div>
        {chip != null && chip !== false && <CardChip tone={chipTone}>{chip}</CardChip>}
        {topRight != null && topRight !== false && <div className="fcard-aside">{topRight}</div>}
      </div>
      {children}
    </div>
  )
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-4 group-data-[size=sm]/card:px-3 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-4 group-data-[size=sm]/card:[.border-b]:pb-3",
        className
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm",
        className
      )}
      {...props}
    />
  )
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-4 group-data-[size=sm]/card:px-3", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-b-xl border-t bg-muted/50 p-4 group-data-[size=sm]/card:p-3",
        className
      )}
      {...props}
    />
  )
}

/** A page's title as a folder card: the name on the tab, the page's own
 *  buttons or status in the body, centred. With nothing for the body it is the
 *  tab on a slim strip of body, so the page still opens on a folder. */
function PageHeader({
  children,
  className,
  ...props
}: Omit<React.ComponentProps<typeof FolderCard>, "children"> & { children?: React.ReactNode }) {
  return (
    <FolderCard className={cn(children ? "pb-4" : "fcard-slim", className)} {...props}>
      {children ? <div className="px-5 flex flex-wrap items-center justify-center gap-2 [&>*]:justify-center">{children}</div> : null}
    </FolderCard>
  )
}

export {
  Card,
  PageHeader,
  CardChip,
  FolderCard,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
