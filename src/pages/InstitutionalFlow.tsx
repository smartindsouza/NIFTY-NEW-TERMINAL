import { useRef } from "react";
import { LoadingBars } from '@/components/ui/loading-bars';
import { FolderCard, PageHeader } from '@/components/ui/card';
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Building2, Landmark } from "lucide-react";

// ============================================================================
// INSTITUTIONAL FLOW — the latest published FII/FPI and DII cash-market day,
// laid out to Martin's reference. Live only: no history, no stored snapshots.
// If no source answers, the screen says unavailable rather than showing an
// older day as though it were current.
// ============================================================================

type Side = { buy: number; sell: number; net: number };
type FlowDay = {
  date: string; displayDate: string;
  fii: Side; dii: Side;
  combinedBuy: number; combinedSell: number; combinedNet: number;
};

const cr = (n: number, sign = false) => {
  const s = Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pre = sign ? (n >= 0 ? "+" : "−") : n < 0 ? "−" : "";
  return `${pre}₹${s} Cr`;
};
// Formatted from the STRING, with no Date object and no timezone anywhere near
// it. The previous version built midnight IST and then rendered it in the
// viewer's local zone — in Dubai, 1.5 hours behind, that is 22:30 the previous
// evening, so every date printed one day early: 07 Sep showed as 06 Sep and
// 04 Sep as 03 Sep. The day never came from a clock, it came from NSE as text,
// so converting it through a timezone could only ever corrupt it.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return iso;
  const mon = MONTHS[parseInt(m[2], 10) - 1];
  return mon ? `${m[3]} ${mon} ${m[1]}` : iso;
};

function FlowBars({ buy, sell }: { buy: number; sell: number }) {
  const max = Math.max(buy, sell, 1);
  return (
    <div className="space-y-1.5">
      <div className="h-1.5 rounded-full bg-emerald-500/15 overflow-hidden">
        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${(buy / max) * 100}%` }} />
      </div>
      <div className="h-1.5 rounded-full bg-rose-500/15 overflow-hidden">
        <div className="h-full bg-rose-500 rounded-full" style={{ width: `${(sell / max) * 100}%` }} />
      </div>
    </div>
  );
}

// ONE SCREEN, NO SCROLLING (12 Dec 2026). Martin, with the page running under
// the bottom bar on his phone: "Shorten the card height by removing the foreign
// institutions and domestic institutions titles inside the cards. Show all the
// cards in this page in one screen without the need to scroll down to see the
// last card". The subtitle only spelt out the tab's own "FII / FPI" or "DII";
// it is gone, the rows inside sit 8px apart (12px), the sections 12px (20px),
// the date stands on the "Daily cash flow" line, and the combined row is one
// line, and the paddings at the cards' feet are 4px smaller: about 170px in
// all, so on his phone the last card ends about 12px above the bar.
function CategoryCard({ title, side }: { title: string; side: Side }) {
  const buying = side.net >= 0;
  return (
    <FolderCard icon={<Building2 className="w-4 h-4" />} title={title} className="p-4 pb-3 flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Bought</div>
          <div className="text-base font-mono font-semibold text-emerald-400 tabular-nums">{cr(side.buy)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Sold</div>
          <div className="text-base font-mono font-semibold text-rose-400 tabular-nums">{cr(side.sell)}</div>
        </div>
      </div>
      <FlowBars buy={side.buy} sell={side.sell} />
      <div className="flex items-center justify-between border-t border-border/60 pt-2">
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{buying ? "Net buy" : "Net sell"}</span>
        <span className={`text-sm font-mono font-bold tabular-nums ${buying ? "text-emerald-400" : "text-rose-400"}`}>
          {cr(side.net, true)}
        </span>
      </div>
    </FolderCard>
  );
}

export function InstitutionalFlow() {
  // forceRef makes the NEXT fetch bypass the server's cached pick. Without it
  // the button would replay whatever was already chosen, which is exactly the
  // situation it exists to get out of — a day on screen that is not the latest.
  const forceRef = useRef(false);
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["institutional-flow"],
    queryFn: async () => {
      const force = forceRef.current;
      forceRef.current = false;
      const r = await fetch(`/api/institutional-flow${force ? "?force=1" : ""}`);
      if (!r.ok) throw new Error("request failed");
      return r.json();
    },
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const hardRefresh = () => { forceRef.current = true; refetch(); };
  const latest: FlowDay | null = data?.latest || null;
  const netPositive = (latest?.combinedNet ?? 0) >= 0;
  const unavailable = !isLoading && (isError || !latest);

  return (
    <div className="w-full max-w-[1100px] mx-auto px-3 md:px-6 py-4 md:py-6 space-y-3 md:space-y-5">
      {/* The page's title on a folder tab, the day's verdict on the chip (11 Dec 2026).
          ONE CARD (11 Dec 2026; Martin: "Institutional flow, merge the combined
          net flow card with the above tab. So that the empty area below the tabs
          is removed"): once the day is in, the combined net flow is this card's
          body (below); until then the header stands alone. */}
      {/* While the report loads, the loading bars are the header card's body, so
          the tab does not sit over an empty strip with the bars in a card below. */}
      {isLoading ? (
        <FolderCard icon={<Landmark className="w-4 h-4" />} title="Net Flow" className="px-5 pb-5">
          <LoadingBars variant="figures" rows={3} label="Fetching the latest report" />
        </FolderCard>
      ) : !latest && <PageHeader icon={<Landmark className="w-4 h-4" />} title="Institutional Flow" />}

      {unavailable && (
        <div className="bg-card px-5 py-8 text-center space-y-2 fcard-plain">
          <div className="text-lg font-semibold text-foreground">Unavailable</div>
          <div className="text-xs text-muted-foreground max-w-md mx-auto">
            The latest FII/DII cash report could not be fetched right now
            {data?.reason ? <> (<span className="font-mono">{String(data.reason)}</span>)</> : null}.
            Nothing older is shown in its place.
          </div>
          <button onClick={() => refetch()} disabled={isFetching}
            className="text-[11px] text-primary hover:underline disabled:opacity-50">
            {isFetching ? "retrying…" : "try again"}
          </button>
        </div>
      )}

      {latest && (
        <>
          <FolderCard icon={<Landmark className="w-4 h-4" />} title="Net Flow" chip={netPositive ? 'Buying' : 'Selling'} chipTone={netPositive ? 'up' : 'down'}
            className="px-5 pb-4 md:px-6 md:pb-6">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Combined net flow</div>
            {/* The OFFICIAL REPORT / NSE / Provisional panel is gone at Martin's
                request; the source line at the foot of the page still records
                where the figures came from. */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className={`text-3xl md:text-4xl font-bold tabular-nums ${netPositive ? "text-emerald-300" : "text-rose-300"}`}>
                  {cr(latest.combinedNet, true)}
                </div>
                <div className="text-xs text-muted-foreground mt-1 max-w-xl">{data?.explanation}</div>
              </div>
              <button
                onClick={hardRefresh}
                disabled={isFetching}
                title="Fetch the latest published day, bypassing any cached copy"
                aria-label="Refresh institutional flow"
                className="shrink-0 h-8 w-8 rounded-full border border-primary/60 bg-transparent text-primary hover:bg-primary/10 transition-colors flex items-center justify-center disabled:opacity-50"
              >
                <RefreshCw size={14} className={isFetching ? "animate-spin" : ""} />
              </button>
            </div>
          </FolderCard>

          <div>
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <h2 className="text-base font-semibold text-foreground whitespace-nowrap">Daily cash flow</h2>
              <p className="text-[11px] text-muted-foreground truncate">{fmtDate(latest.date)} · provisional · ₹ crore</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <CategoryCard title="FII / FPI" side={latest.fii} />
              <CategoryCard title="DII" side={latest.dii} />
            </div>
          </div>

          <div className="bg-card px-4 py-2.5 fcard-plain">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Combined cash</span>
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">FII/FPI + DII</span>
            </div>
            <div className="flex items-center justify-between gap-2 whitespace-nowrap text-[11px] md:text-sm">
              <span className="font-mono text-emerald-400 tabular-nums">{cr(latest.combinedBuy)} bought</span>
              <span className="font-mono text-rose-400 tabular-nums">{cr(latest.combinedSell)} sold</span>
              <span className={`font-mono font-bold tabular-nums ${netPositive ? "text-emerald-400" : "text-rose-400"}`}>
                {cr(latest.combinedNet, true)} net
              </span>
            </div>
          </div>

          {/* Naming the source and the fetch time turns "it shows the wrong day"
              into something readable off the screen: a stale bundle, a cached
              server pick and a genuinely stale upstream look identical without it. */}
          <p className="text-[10px] text-muted-foreground">
            {latest.displayDate || fmtDate(latest.date)} · source: {data?.source || "NSE"}
            {data?.fetchedAt ? ` · fetched ${new Date(data.fetchedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST` : ""}
            {" · "}
            <button onClick={() => refetch()} disabled={isFetching} className="underline hover:text-foreground disabled:opacity-50">
              {isFetching ? "refreshing…" : "refresh"}
            </button>
          </p>
        </>
      )}
    </div>
  );
}

export default InstitutionalFlow;
