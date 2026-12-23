import { useState, useMemo } from "react";
import { PageHeader, FolderCard } from '@/components/ui/card';
import { useNotifications } from "../hooks/useNotifications";
import { notificationService } from "../lib/notificationService";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { 
  Bell, 
  BellOff, 
  Trash2, 
  CheckCheck, 
  Inbox, 
  ArrowRight,
  TrendingDown,
  Clock,
  ExternalLink
} from "lucide-react";
import { cn } from "@/lib/utils";

type FilterType = "all" | "oi_alert" | "divergence" | "order" | "system";

export default function Notifications() {
  const { notifications, markAsRead, markAllAsRead, clearAll, unreadCount } = useNotifications();
  const [activeFilter, setActiveFilter] = useState<FilterType>("all");
  // Quant pop-up alerts master switch — DEFAULT OFF so quant desktop pop-ups
  // don't mix with the chart's level-touch alerts. History still archives here.
  const [popupsOn, setPopupsOn] = useState<boolean>(() => notificationService.popupsEnabled());
  const togglePopups = () => {
    const next = !popupsOn;
    notificationService.setPopupsEnabled(next);
    setPopupsOn(next);
  };
  const filteredNotifications = useMemo(() => {
    if (activeFilter === "all") return notifications;
    return notifications.filter((n) => n.type === activeFilter);
  }, [notifications, activeFilter]);

  const formatDistanceToNow = (timestamp: string) => {
    try {
      const diffMs = Date.now() - new Date(timestamp).getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return "Just now";
      if (diffMins < 60) return `${diffMins}m ago`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      return new Date(timestamp).toLocaleDateString();
    } catch {
      return "Recently";
    }
  };

  const getNotificationBadgeColor = (type: string) => {
    switch (type) {
      case "oi_alert":
        return "bg-primary/10 text-primary border-primary/20";
      case "divergence":
        return "bg-primary/10 text-primary border-primary/20";
      case "order":
        return "bg-emerald-500/10 text-emerald-400 border-emerald-500/20";
      default:
        return "bg-primary/10 text-primary border-primary/20";
    }
  };

  const getNotificationLabel = (type: string) => {
    switch (type) {
      case "oi_alert":
        return "OI TRACE";
      case "divergence":
        return "TA SIG";
      case "order":
        return "ORDER EXEC";
      default:
        return "SYSTEM";
    }
  };

  return (
    <div className="p-4 md:p-8 pb-32 max-w-[1600px] w-full mx-auto space-y-6 animate-in fade-in zoom-in-95 duration-500 font-sans">
      
      {/* Absolute aura decorative glow */}
      <div className="absolute top-10 left-12 w-96 h-96 bg-primary/5 blur-[120px] pointer-events-none -z-10 rounded-full" />
      <div className="absolute top-40 right-10 w-96 h-96 bg-primary/5 blur-[120px] pointer-events-none -z-10 rounded-full" />

      {/* Header section */}
      <PageHeader title="Notifications" icon={<Bell className="w-4 h-4" />} chip={unreadCount > 0 ? `${unreadCount} unread` : null} chipTone="down">
        <div className="flex items-center gap-2.5 self-stretch md:self-auto justify-end w-full md:w-auto">
          <button
            onClick={togglePopups}
            title={popupsOn ? "Quant pop-up alerts are ON — click to disable" : "Quant pop-up alerts are OFF (default) — alerts archive here silently"}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 text-xs border border-0 rounded-lg transition-all font-mono",
              popupsOn ? "bg-primary/15 text-primary" : "bg-muted/80 text-muted-foreground hover:text-foreground"
            )}
          >
            {popupsOn ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
            {popupsOn ? "Pop-ups on" : "Pop-ups off"}
          </button>
          {notifications.length > 0 && (
            <>
              <button
                onClick={markAllAsRead}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-muted/80 hover:bg-muted border border-0 rounded-lg text-foreground/80 transition-all font-mono"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Mark all read
              </button>
              <button
                onClick={clearAll}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-rose-950/30 hover:bg-rose-900/40 border border-rose-900/40 rounded-lg text-rose-400 transition-all font-mono"
              >
                <Trash2 className="w-3.5 h-3.5" /> Purge history
              </button>
            </>
          )}
        </div>
      </PageHeader>

      {/* Main Grid View */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        
        {/* Sidebar Controls */}
        {/* Four tabs that WRAP, never a sideways-scrolling row (Martin, 15 Dec 2026:
            "Neumorphism design does not have horizontally scrollable options within a
            card"). "OI Scanners" went with the 16 Dec fix: OI alerts are switched off
            (only breaker and Swap-Sweep alerts are kept, 20 Nov), so it could never
            hold anything. */}
        {/* ONE LINE, NO COUNTS, NO GAME PLAN (Martin, 16 Dec 2026, with the four
            pills on two rows: "Show the notification categories in one single line
            and remove the counts from their buttons", and "Remove ... the AI game
            plan button"). Four names without their counts fit a phone's width on
            one row, so nothing wraps and nothing scrolls sideways. The round icon
            at the left of every notice went with the same message: its label
            (SWAP-SWEEP, ORDER EXEC) already says what kind it is. */}
        {/* MORE ROOM BETWEEN THEM (Martin, 16 Dec 2026, a picture of the four
            pills 4pt apart: "Adjust the width of the categories so that there's
            some more gap between them without needing to scroll horizontally").
            Each took an equal quarter of the row, so "All" was as wide as
            "Market alerts" and the row had no room left for gaps. Each is now as
            wide as its name plus an equal share of what is spare, 12pt apart,
            and the row still ends at the screen's edge. */}
        <div className="flex flex-row flex-nowrap lg:flex-col gap-3 lg:gap-1 pb-2 lg:pb-0 bg-card/60 p-1.5 rounded-xl border border-0">
          {[
            { id: "all", label: "All" },
            { id: "divergence", label: "Market alerts" },
            { id: "order", label: "Orders" },
            { id: "system", label: "System" }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveFilter(tab.id as FilterType)}
              className={cn(
                "flex items-center justify-center lg:justify-start px-2 lg:px-3 py-1.5 text-xs rounded-full transition-all font-mono whitespace-nowrap max-lg:flex-auto lg:w-full",
                activeFilter === tab.id
                  ? "bg-primary/10 text-primary border border-primary/20 font-bold"
                  : "text-muted-foreground hover:text-foreground/90 hover:bg-accent hover:text-accent-foreground border border-transparent"
              )}
            >
              <span>{tab.label}</span>
            </button>
          ))}

        </div>

        {/* Content Panel */}
        <div className="lg:col-span-3 space-y-4">
          
          {filteredNotifications.length === 0 ? (
            <Card className="flex flex-col items-center justify-center p-12 text-center bg-card rounded-2xl">
              <div className="w-12 h-12 rounded-full bg-muted/40 flex items-center justify-center mb-4 text-muted-foreground">
                <Inbox className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-semibold text-foreground/90 mb-1">No matching logs found</h3>
              <p className="text-xs text-muted-foreground max-w-sm">
                {activeFilter === "all" 
                  ? "Breaker block and Swap-Sweep alerts, your orders, and the messages the app sends you on Telegram appear here (last 7 days)."
                  : `There are currently no saved notices under the "${activeFilter.replace('_', ' ')}" category.`
                }
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredNotifications.map((notif) => (
                <div
                  key={notif.id}
                  onClick={() => !notif.read && markAsRead(notif.id)}
                  className={cn(
                    // overflow-hidden clips the unread stripe below to the card's
                    // rounded corners; without it the stripe's own corners did not
                    // follow the card's curve and showed as a stray line on the left.
                    "relative group p-4 border rounded-xl transition-all duration-300 cursor-pointer text-left overflow-hidden",
                    // Theme card surface: these were hard-coded near-black, so the
                    // cards stayed dark in light mode.
                    notif.read
                      ? "bg-card border-border/60 hover:border-border"
                      : "bg-card border-primary/30 hover:border-primary/50"
                  )}
                >
                  {/* Left priority line indicator for unread items */}
                  {!notif.read && (
                    <div className="absolute top-0 bottom-0 left-0 w-1 bg-primary rounded-l-xl" />
                  )}

                  <div className="flex items-start gap-3.5">
                    {/* Meta and Body content */}
                    <div className="flex-1 space-y-1.5">
                      {/* THE TITLE FIRST, ITS LABEL AND TIME UNDER IT (Martin, 16 Dec
                          2026: "show the notification title text at the top and below
                          it the SWAP-SWEEP badge with the time etc"). The label stood
                          in front of the title on one line, so a title of any length
                          wrapped beside it and began half-way across the card. */}
                      <h4 className="font-semibold text-sm text-foreground">
                        {notif.title}
                      </h4>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className={cn(
                          "px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider font-mono border whitespace-nowrap",
                          getNotificationBadgeColor(notif.type)
                        )}>
                          {notif.metadata?.source === 'setup-alert'
                            ? (notif.metadata?.kind === 'break3' ? '3-SIGN BREAK' : notif.metadata?.kind === 'breaker' || /breaker/i.test(notif.title) ? 'BREAKER' : 'SWAP-SWEEP')
                            : getNotificationLabel(notif.type)}
                        </span>
                        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground font-mono">
                          <Clock className="w-3 h-3 text-muted-foreground" />
                          <span>{formatDistanceToNow(notif.timestamp)}</span>
                        </div>
                      </div>

                      <p className="text-xs text-foreground/80 leading-relaxed font-mono whitespace-pre-line">
                        {notif.body}
                      </p>

                      {/* Display structured metadata if it exists (for maximum professional layout granularity) */}
                      {notif.metadata && notif.metadata.source !== 'setup-alert' && (
                        <div className="mt-3 p-2.5 rounded-lg bg-muted border border-0 font-mono text-[11px] text-muted-foreground space-y-1 w-full max-w-full overflow-x-auto">
                          {notif.type === "oi_alert" && (
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1 text-left">
                              <div><span className="text-muted-foreground">Strike:</span> <span className="font-bold text-foreground/80">{notif.metadata.strike}</span></div>
                              <div><span className="text-muted-foreground">Option:</span> <span className="font-bold text-foreground/90">{notif.metadata.type}</span></div>
                              <div><span className="text-muted-foreground">Distance:</span> <span className="text-foreground/80">{notif.metadata.distance} pts</span></div>
                              <div><span className="text-muted-foreground">Action:</span> <span className="font-bold text-primary">{notif.metadata.actionLabel}</span></div>
                            </div>
                          )}
                          {notif.type === "divergence" && (
                            <div className="flex items-center gap-4 text-left">
                              <div><span className="text-muted-foreground">Timeframe:</span> <span className="text-primary font-bold">{notif.metadata.timeframe}m</span></div>
                              <div><span className="text-muted-foreground">Divergence:</span> <span className="text-foreground/90 capitalize font-bold">{notif.metadata.divType}</span></div>
                            </div>
                          )}
                          {notif.type === "order" && (
                            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-1 text-left">
                              <div><span className="text-muted-foreground">Contract:</span> <span className="text-foreground/90">{notif.metadata.symbol}</span></div>
                              <div><span className="text-muted-foreground">Side:</span> <span className={cn("font-bold", notif.metadata.side === "BUY" ? "text-emerald-400" : "text-rose-400")}>{notif.metadata.side}</span></div>
                              <div><span className="text-muted-foreground">Qty:</span> <span className="text-foreground/80">{notif.metadata.qty}</span></div>
                              <div><span className="text-muted-foreground">Status:</span> <span className="text-emerald-400">Filled ✅</span></div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
