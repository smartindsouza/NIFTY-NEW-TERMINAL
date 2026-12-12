import { Link, useLocation } from 'wouter';
import { Send, Home, Newspaper, Activity, LogIn, CheckCircle2, BarChart2, PlayCircle, LineChart, Settings2, Bell, Menu, BookOpen, Gauge, FlaskConical, Layers, Zap, Wind, ArrowUpDown, RotateCcw, GripVertical, Check, Cpu, Compass, Landmark, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { useGlobalWebSocket } from '../hooks/useWebSocket';
import { useNotifications } from '../hooks/useNotifications';

export function Header() {
  const [location] = useLocation();
  const { status: wsStatus } = useGlobalWebSocket();
  const { unreadCount } = useNotifications();
  const [moreOpen, setMoreOpen] = useState(false);
  const [editNav, setEditNav] = useState(false);
  const [overHref, setOverHref] = useState<string | null>(null);
  // Lifted hover label: rendered as one fixed element so it isn't clipped by the
  // now-scrollable nav container.
  const [hoverLabel, setHoverLabel] = useState<{ text: string; y: number } | null>(null);
  const [navOrder, setNavOrder] = useState<string[]>(() => {
    try { const s = JSON.parse(localStorage.getItem('navOrder') || '[]'); return Array.isArray(s) ? s : []; } catch { return []; }
  });
  const dragHref = useRef<string | null>(null);
  // THE SCALPPRO SCREEN HAS NO BOTTOM BAR (16 Nov 2026, Martin, with a screenshot
  // of Lemonn's: "hide the bottom bar when in the scalp pro screen"). That
  // screen is the chart route with a flag in the session, opened and closed by
  // an event (see ChartWorkspace); this follows both. Its own back arrow is the
  // way out, and it brings the bar back.
  const [scalpOpen, setScalpOpen] = useState<boolean>(() => { try { return sessionStorage.getItem('scalpPro') === '1'; } catch { return false; } });
  useEffect(() => {
    const onScalp = (e: any) => setScalpOpen(!!e?.detail);
    window.addEventListener('terminal:scalp', onScalp as any);
    return () => window.removeEventListener('terminal:scalp', onScalp as any);
  }, []);

  const { data: authStatus } = useQuery({
    queryKey: ['auth-status'],
    queryFn: async () => {
      const res = await axios.get('/api/auth/status');
      return res.data;
    },
    refetchInterval: 60000
  });

  const { data: proxyStatus } = useQuery({
    queryKey: ['proxy-status-sidebar'],
    queryFn: async () => {
      const res = await axios.get('/api/diagnostics/proxy');
      return res.data;
    },
    refetchInterval: 30000
  });

  const isProxyAlive = proxyStatus?.alive ?? false;

  const { data: newsData } = useQuery({
    queryKey: ['live-news-sidebar'],
    queryFn: async () => {
      const res = await axios.get('/api/news/live');
      return res.data;
    },
    refetchInterval: 15000
  });

  const news = newsData?.news || [];

  const hasUnseenNiftyNews = useMemo(() => {
    if (!news || news.length === 0) return false;
    const latestNews = news[0];
    const headline = latestNews?.headline;
    if (!headline) return false;
    const isNifty = headline.toLowerCase().includes('nifty');
    if (!isNifty) return false;
    
    try {
      const lastSeenId = localStorage.getItem('lastSeenNewsId');
      if (lastSeenId === latestNews.id) return false;
    } catch(e) {}
    
    return true;
  }, [news]);

  useEffect(() => {
    if (location === '/news' && news && news.length > 0) {
       try {
         localStorage.setItem('lastSeenNewsId', news[0].id);
       } catch(e) {}
    }
  }, [location, news]);

  // RETIRED SCREENS (17 Nov 2026). Martin, with the More sheet's icons crossed
  // out in red: "Remove all these screens marked in red from the app" — Live
  // Signal, Option Chain, Reports, AI Pilot, Signal Alerts, Index History and
  // Option Value. Their pages are gone and a saved link to one lands on the
  // home page (App.tsx). The option chain the chart opens is the sheet
  // (OptionChainSheet), not that page, and stays.
  const links = [
    { href: '/', label: 'Dashboard', icon: Home },
    { href: '/advanced-chart', label: 'Advanced Chart', icon: LineChart },
    { href: '/institutional-flow', label: 'Institutional Flow', icon: Landmark },
    { href: '/news', label: 'News & Alerts', icon: Newspaper },
    { href: '/backtesting', label: 'Backtesting', icon: PlayCircle },
    { href: '/terminal-control', label: 'Control', icon: Settings2 },
    { href: '/notifications', label: 'Notifications', icon: Bell },
    { href: '/journal', label: 'Trade Journal', icon: BookOpen },
    { href: '/gap-risk', label: 'Gap Risk', icon: Gauge },
    { href: '/gap-scorecard', label: 'Gap Scorecard', icon: Compass },
    { href: '/h-levels', label: 'H Levels', icon: Layers },
    { href: '/rsi-backtest', label: 'RSI Backtest', icon: FlaskConical },
    { href: '/gamma-blast', label: 'Gamma Blast', icon: Zap },
    { href: '/premium-pulse', label: 'Premium Pulse', icon: Wind },
    { href: '/research', label: 'Research', icon: Activity },
    { href: '/telegram-signals', label: 'Telegram Auto-Trade', icon: Send },
    { href: '/expiry-skew', label: 'Expiry Skew', icon: Scale },
  ];

  // Apply the user's saved tab order; any tab not in the saved list (e.g. newly added features) is appended.
  const applyOrder = (base: typeof links) => {
    const map = new Map(base.map((l) => [l.href, l] as const));
    const out: typeof links = [];
    for (const h of navOrder) { const l = map.get(h); if (l) { out.push(l); map.delete(h); } }
    for (const l of base) if (map.has(l.href)) out.push(l);
    return out;
  };
  const orderedLinks = applyOrder(links);
  // Persist the tab order locally AND to the server so it syncs across every
  // logged-in device (single-user app → one shared server copy).
  const pushNavOrder = (arr: string[]) => {
    try { localStorage.setItem('navOrder', JSON.stringify(arr)); } catch { /* ignore */ }
    fetch('/api/settings/sidebar_order', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: arr }),
    }).catch(() => { /* offline: localStorage still holds it */ });
  };
  const reorder = (from: string, to: string) => {
    if (from === to) return;
    const arr = orderedLinks.map((l) => l.href);
    const fi = arr.indexOf(from); if (fi < 0) return; arr.splice(fi, 1);
    const ti = arr.indexOf(to); arr.splice(ti < 0 ? arr.length : ti, 0, from);
    setNavOrder(arr);
    pushNavOrder(arr);
  };
  const resetNav = () => { setNavOrder([]); pushNavOrder([]); };

  // On mount, pull the server's saved tab order so it matches across devices.
  // If the server has none yet, seed it from this device's local order.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/settings/sidebar_order');
        const d = await r.json();
        const v = d?.value;
        if (!cancelled && Array.isArray(v)) {
          setNavOrder(v);
          try { localStorage.setItem('navOrder', JSON.stringify(v)); } catch { /* ignore */ }
        } else if (!cancelled) {
          let local: string[] = [];
          try { local = JSON.parse(localStorage.getItem('navOrder') || '[]'); } catch { /* ignore */ }
          if (Array.isArray(local) && local.length) {
            fetch('/api/settings/sidebar_order', {
              method: 'PUT', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ value: local }),
            }).catch(() => { /* ignore */ });
          }
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Mobile bottom-bar groupings: 4 primary tabs + a "More" sheet for the rest.
  // The fourth slot is News & Alerts rather than Notifications — the label
  // "Alerts" pointed at the notification log, which is not what Martin reaches
  // for on the phone. Notifications stays available in the More sheet, since
  // moreLinks is everything not primary and picks it up automatically.
  //
  // The third slot is the Trade Journal (16 Nov 2026, Martin: "remove the option
  // chain screen from the bottom tab and replace it with trade journal"). The
  // Option Chain is one tap from the chart page (the button under the chart)
  // and, like everything not primary, in the More sheet.
  // Institutional Flow is the fifth, where Diag was (18 Nov 2026; Martin:
  // "Remove the app diagnostic button in the bottom bar and bring the
  // institutional flow icon here"). App Diagnostics opens from the More sheet.
  const primaryHrefs = ['/', '/advanced-chart', '/journal', '/news', '/institutional-flow'];
  const closeDiagnostics = () => { try { window.dispatchEvent(new CustomEvent('close_diagnostics')); } catch (e) {} };
  const shortLabels: Record<string, string> = {
    '/': 'Home', '/advanced-chart': 'Chart', '/journal': 'Journal', '/news': 'News', '/institutional-flow': 'Flow',
  };
  // The journal's second screen (/journal/analysis) is still the Journal tab.
  const isActive = (href: string) => location === href || (href === '/journal' && location.startsWith('/journal/'));
  const primaryLinks = primaryHrefs
    .map((h) => orderedLinks.find((l) => l.href === h))
    .filter(Boolean) as typeof links;
  const moreLinks = orderedLinks.filter((l) => !primaryHrefs.includes(l.href));
  const barRef = useRef<HTMLDivElement | null>(null);
  const activeHref = primaryHrefs.find((h) => isActive(h)) || null;

  return (
    <>
    <header className="fixed top-0 left-0 z-50 w-16 h-screen py-6 bg-sidebar border-r border-sidebar-border hidden md:flex flex-col items-center gap-5 shrink-0 transition-all duration-300 select-none">
      {/* Brand Logo */}
      <Link href="/" className="flex flex-col items-center gap-2 cursor-pointer group pb-4 border-b border-sidebar-border shrink-0 w-full">
        <div className="w-9 h-9 flex items-center justify-center rounded-lg bg-primary/20 text-primary transition-transform duration-300 group-hover:scale-105">
          <Activity className="w-5 h-5" />
        </div>
        <div className="hidden sm:flex flex-col">
          <span className="font-mono text-[10px] tracking-widest font-black text-slate-100">NSE</span>
        </div>
      </Link>

      {/* Rearrange tabs toggle */}
      <div className="flex flex-col items-center gap-1.5 shrink-0">
        <button type="button" onClick={() => { setEditNav((v) => !v); setMoreOpen(false); }}
          className={cn("flex items-center justify-center w-10 h-9 rounded-lg transition-all relative group border",
            editNav ? "text-primary bg-primary/10 border-primary/20" : "text-muted-foreground hover:text-foreground hover:bg-accent border-transparent")}>
          {editNav ? <Check className="w-4 h-4" /> : <ArrowUpDown className="w-4 h-4" />}
          <span className="absolute left-full ml-4 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-popover rounded-lg text-[10px] font-bold tracking-wider uppercase font-mono whitespace-nowrap opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 pointer-events-none z-[100] text-popover-foreground">
            {editNav ? 'Done' : 'Rearrange tabs'}
          </span>
        </button>
        {editNav && (
          <button type="button" onClick={resetNav}
            className="flex items-center justify-center w-10 h-9 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-all relative group border border-transparent">
            <RotateCcw className="w-4 h-4" />
            <span className="absolute left-full ml-4 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-popover rounded-lg text-[10px] font-bold tracking-wider uppercase font-mono whitespace-nowrap opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 pointer-events-none z-[100] text-popover-foreground">
              Reset order
            </span>
          </button>
        )}
      </div>

      {/* Navigation tabs with vertical scrollability & exact-fitting contents */}
      <div className="overflow-y-auto overflow-x-hidden px-1 flex-1 min-h-0 flex justify-center w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <nav className="flex flex-col items-center gap-1.5 w-full">
          {orderedLinks.map((link) => {
            const active = isActive(link.href);
            const Icon = link.icon;
            const isNewsTab = link.href === '/news';
            const isNotifTab = link.href === '/notifications';
            const showBlink = (isNewsTab && hasUnseenNiftyNews) || (isNotifTab && unreadCount > 0);
            const baseCls = cn(
              "flex items-center justify-center w-10 h-10 rounded-lg transition-all duration-300 relative group shrink-0 select-none border",
              active
                ? "text-primary bg-primary/10 border-primary/20"
                : "text-muted-foreground hover:text-foreground hover:bg-accent hover:text-accent-foreground border-transparent",
              editNav ? "cursor-grab active:cursor-grabbing border-dashed border-muted-foreground/40" : "cursor-pointer",
              overHref === link.href && dragHref.current && dragHref.current !== link.href && "ring-2 ring-primary ring-offset-1 ring-offset-sidebar"
            );
            const inner = (
              <>
                {showBlink && !active && (
                  <div className="absolute top-1 right-1 w-1.5 rounded-full bg-red-500 animate-ping z-20" />
                )}
                <Icon className={cn("w-5 h-5 relative z-10 transition-all duration-300", active && "scale-110", showBlink && !active && "text-red-400 animate-pulse")} />
                {editNav && <GripVertical className="absolute left-0 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground/50 z-20" />}
                {showBlink && !active && (
                  <span className="absolute top-1 right-1 w-1 h-1 bg-red-500 rounded-full border border-sidebar z-20"></span>
                )}
                {/* Hover label is rendered once, fixed-position, outside the scroll clip (see hoverLabel) */}
              </>
            );
            if (editNav) {
              return (
                <div
                  key={link.href}
                  className={baseCls}
                  draggable
                  onMouseEnter={(e) => setHoverLabel({ text: link.label, y: e.currentTarget.getBoundingClientRect().top + e.currentTarget.clientHeight / 2 })}
                  onMouseLeave={() => setHoverLabel(null)}
                  onDragStart={() => { dragHref.current = link.href; setHoverLabel(null); }}
                  onDragEnter={() => setOverHref(link.href)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); if (dragHref.current) reorder(dragHref.current, link.href); dragHref.current = null; setOverHref(null); }}
                  onDragEnd={() => { dragHref.current = null; setOverHref(null); }}
                >
                  {inner}
                </div>
              );
            }
            return (
              <Link key={link.href} href={link.href} className={baseCls}
                onMouseEnter={(e) => setHoverLabel({ text: link.label, y: (e.currentTarget as HTMLElement).getBoundingClientRect().top + (e.currentTarget as HTMLElement).clientHeight / 2 })}
                onMouseLeave={() => setHoverLabel(null)}>
                {inner}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Lifted hover label — fixed so it shows beside the now-scrollable rail without being clipped */}
      {hoverLabel && (
        <div
          style={{ position: 'fixed', left: '72px', top: hoverLabel.y, transform: 'translateY(-50%)' }}
          className="px-3 py-1.5 bg-popover rounded-lg text-[10px] font-bold tracking-wider uppercase font-mono whitespace-nowrap z-[100] text-popover-foreground pointer-events-none shadow-lg"
        >
          {hoverLabel.text}
        </div>
      )}

      {/* Connection metrics on the bottom */}
      <div className="flex flex-col items-center gap-2 pt-4 border-t border-sidebar-border shrink-0 w-full">
        {/* Kite Connect Status */}
        <Link href="/kite-login" className={cn(
          "flex items-center justify-center w-10 h-10 rounded-full transition-all duration-300 relative group border border-transparent hover:border-0",
          authStatus?.status === 'connected' ? 'text-emerald-500 bg-emerald-500/10 hover:bg-emerald-500/20' : 'text-rose-500 bg-rose-500/10 hover:bg-rose-500/20',
          location === '/kite-login' && 'bg-white/5 text-foreground'
        )}>
          <span className="absolute left-full ml-4 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-popover border border-0 rounded-lg text-[10px] font-bold tracking-wider uppercase font-mono whitespace-nowrap opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 pointer-events-none z-[100] text-popover-foreground ">
            {authStatus?.broker === 'dhan' ? 'Dhan' : 'Kite Connect'}: {authStatus?.status === 'connected' ? 'CONNECTED' : 'EXPIRED'}
          </span>
          {authStatus?.status === 'connected' ? <CheckCircle2 className="w-5 h-5" /> : <LogIn className="w-5 h-5" />}
        </Link>

        {/* Proxy Status Indicator */}
        <Link href="/terminal-control" className={cn(
          "flex items-center justify-center w-10 h-10 rounded-full transition-all duration-300 relative group border border-transparent hover:border-0",
          isProxyAlive ? 'text-emerald-500 bg-emerald-500/10 hover:bg-emerald-500/20' : 'text-rose-500 bg-rose-500/10 hover:bg-rose-500/20',
          location === '/terminal-control' && 'bg-white/5 text-foreground'
        )}>
          <span className="absolute left-full ml-4 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-popover border border-0 rounded-lg text-[10px] font-bold tracking-wider uppercase font-mono whitespace-nowrap opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 pointer-events-none z-[100] text-popover-foreground flex flex-col items-start gap-0.5">
            <span>Proxy: {isProxyAlive ? "Live" : "Down"}</span>
            {proxyStatus?.egressIp && <span className="text-[9px] opacity-75 lowercase font-normal">Egress: {proxyStatus.egressIp}</span>}
          </span>
          <div className="flex flex-col items-center justify-center gap-0.5">
            <span className={cn("relative inline-flex rounded-full h-2 w-2 transition-colors duration-500", isProxyAlive ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500')} />
            <span className="text-[8px] font-bold tracking-wider uppercase font-mono">Proxy</span>
          </div>
        </Link>

        {/* Live signals ping indicator */}
        <div className={cn(
          "flex items-center justify-center w-10 h-10 rounded-full border border-transparent transition-all duration-300 relative group cursor-pointer",
          wsStatus === 'Connected' ? 'text-emerald-500 bg-emerald-500/10 hover:bg-emerald-500/20' : 'text-rose-500 bg-rose-500/10 hover:bg-rose-500/20'
        )}>
          <span className="absolute left-full ml-4 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-popover border border-0 rounded-lg text-[10px] font-bold tracking-wider uppercase font-mono whitespace-nowrap opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 pointer-events-none z-[100] text-popover-foreground ">
            {wsStatus === 'Connected' ? 'Live Feeds: ACTIVE' : 'Live Feeds: DISCONNECTED'}
          </span>
          <div className="flex flex-col items-center justify-center gap-0.5">
            <span className={cn("relative inline-flex rounded-full h-2 w-2 transition-colors duration-500", wsStatus === 'Connected' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500')} />
            <span className="text-[8px] font-bold tracking-wider uppercase font-mono">Feed</span>
          </div>
        </div>
      </div>
    </header>

    {/* ===== Mobile bottom navigation (TradingView-style) — small screens only ===== */}
    {moreOpen && (
      // The sheet's layer stops at the top of the bottom bar (18 Nov 2026; Martin:
      // "Keep the bottom bar background below this instead of showing a blurred
      // background"): it covered the bar too, so the bar showed blurred and
      // dimmed under the sheet. The bar stays as it is, and its More closes this.
      <div className="md:hidden fixed inset-x-0 top-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-[60]" onClick={() => setMoreOpen(false)}>
        <div className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-in fade-in duration-150" />
        <div
          className="absolute bottom-0 left-0 right-0 bg-sidebar border-t border-sidebar-border rounded-t-2xl p-4 pb-5 animate-in slide-in-from-bottom duration-200"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-10 h-1 rounded-full bg-muted-foreground/30 mx-auto mb-4" />
          <div className="grid grid-cols-4 gap-3">
            {moreLinks.map((link) => {
              const Icon = link.icon;
              const active = isActive(link.href);
              const showBlink = (link.href === '/news' && hasUnseenNiftyNews);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    'flex flex-col items-center gap-1.5 p-2.5 rounded-xl border border-transparent relative',
                    active ? 'text-primary bg-primary/10 border-primary/20' : 'text-muted-foreground'
                  )}
                >
                  {showBlink && <span className="absolute top-1.5 right-3 w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse" />}
                  <Icon className="w-5 h-5" />
                  <span className="text-[9px] font-medium text-center leading-tight">{link.label}</span>
                </Link>
              );
            })}
            <button type="button" data-more="diag"
              onClick={() => { setMoreOpen(false); try { window.dispatchEvent(new CustomEvent('toggle_diagnostics')); } catch (e) {} }}
              className="flex flex-col items-center gap-1.5 p-2.5 rounded-xl border border-transparent text-muted-foreground">
              <Cpu className="w-5 h-5" />
              <span className="text-[9px] font-medium text-center leading-tight">Diagnostics</span>
            </button>
            <Link
              href="/kite-login"
              onClick={() => setMoreOpen(false)}
              className={cn(
                'flex flex-col items-center gap-1.5 p-2.5 rounded-xl border border-transparent',
                authStatus?.status === 'connected' ? 'text-emerald-500' : 'text-rose-500'
              )}
            >
              {authStatus?.status === 'connected' ? <CheckCircle2 className="w-5 h-5" /> : <LogIn className="w-5 h-5" />}
              <span className="text-[9px] font-medium">{authStatus?.broker === 'dhan' ? 'Dhan' : 'Kite'}</span>
            </Link>
          </div>
          {/* Live status row */}
          <div className="flex items-center justify-center gap-5 mt-4 pt-3 border-t border-sidebar-border text-[10px] font-mono uppercase tracking-wider">
            <span className={cn('flex items-center gap-1.5', isProxyAlive ? 'text-emerald-500' : 'text-rose-500')}>
              <span className={cn('w-1.5 h-1.5 rounded-full', isProxyAlive ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500')} /> Proxy
            </span>
            <span className={cn('flex items-center gap-1.5', wsStatus === 'Connected' ? 'text-emerald-500' : 'text-rose-500')}>
              <span className={cn('w-1.5 h-1.5 rounded-full', wsStatus === 'Connected' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500')} /> Feed
            </span>
          </div>
        </div>
      </div>
    )}

    {/* ANY OTHER BUTTON OF THE BAR PUTS APP DIAGNOSTICS AWAY (17 Nov 2026).
        Martin: "in the mobile app when app diagnostics screen is open, taping on
        any of the other icons at the bottom does not automatically make it
        disappear." The panel is the shell's (App.tsx), not a page, so going to
        another page left it over the page it went to — News lit up under it in
        his picture. Every button of the bar but Diag now says to close it
        (close_diagnostics); Diag still opens and closes it. */}
    {!(scalpOpen && location === '/advanced-chart') && (
    <nav
      data-bottom-nav=""
      // THE FLOATING BAR WITH THE RAISED TAB (12 Dec 2026). Martin, with a picture
      // of a dark floating pill bar (a round raised button at its left end, the
      // icons with their names under them, and the open tab drawn as a tab that
      // stands up out of the bar, outlined by a coloured line that rises over it
      // in S-curves and runs along the bar's bottom on either side): "Use this
      // exact design for the bottom bar with accent color for the curved line".
      // The <nav> keeps the footprint the whole app is laid out around (4rem
      // plus the home-indicator inset: sheets, pages and the chart's buttons all
      // stop there), and is see-through; the pill floats inside it, at the card
      // gutter so its sides line up with the cards. The round button at the left
      // is More (it was the last tab). The line is drawn by BottomBarLine below.
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 h-[calc(4rem+env(safe-area-inset-bottom))] pointer-events-none"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div ref={barRef} data-bottom-bar="" className="pointer-events-auto absolute top-1 bottom-[calc(env(safe-area-inset-bottom)+4px)] left-[var(--card-gutter,16px)] right-[var(--card-gutter,16px)] rounded-full bg-[color-mix(in_srgb,var(--card)_90%,black)] dark:bg-[color-mix(in_srgb,var(--card)_48%,black)] flex items-stretch pl-1.5 pr-3"
        style={{ boxShadow: '0 10px 24px -8px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.25), inset 0 1px 0 color-mix(in srgb, var(--foreground) 6%, transparent)' }}>
        <BottomBarLine barRef={barRef} activeKey={activeHref} />
        <button
          type="button"
          data-bottom-more=""
          aria-label="More"
          aria-pressed={moreOpen}
          onClick={() => { closeDiagnostics(); setMoreOpen((v) => !v); }}
          className="relative z-[1] self-center shrink-0 h-11 w-11 rounded-full flex items-center justify-center text-primary bg-foreground/[0.07] active:scale-95 transition-transform"
          style={{ boxShadow: '0 4px 10px rgba(0,0,0,0.45), inset 0 1px 0 color-mix(in srgb, var(--foreground) 10%, transparent)' }}
        >
          <Menu className="w-5 h-5" strokeWidth={2.4} />
        </button>
        <div className="relative z-[1] flex-1 flex items-stretch ml-1">
          {primaryLinks.map((link) => {
            const Icon = link.icon;
            const active = isActive(link.href);
            const showBlink = (link.href === '/notifications' && unreadCount > 0);
            return (
              <Link
                key={link.href}
                href={link.href}
                data-bottom-tab={link.href}
                // …and puts the More sheet away (18 Nov 2026). Martin: "When more
                // option is selected and tap on an icon like chart from the bottom
                // bar, it switches the screen behind without opening the actual
                // screen. I need to manually close this screen". The sheet ends
                // where the bar begins, so the bar's buttons are live under it —
                // and they changed the page without closing the sheet over it.
                onClick={() => { closeDiagnostics(); setMoreOpen(false); }}
                className="flex-1 min-w-0 flex flex-col items-center justify-center relative"
              >
                {showBlink && <span className="absolute top-2 left-1/2 translate-x-2 w-1.5 h-1.5 bg-primary rounded-full z-10" />}
                <Icon className={cn('w-5 h-5 transition-colors', active ? 'text-primary' : 'text-foreground/85')} strokeWidth={active ? 2.3 : 1.8} />
                {/* The open tab's dot, under its icon, in the accent. */}
                <span className={cn('mt-[3px] h-[4px] w-[4px] rounded-full transition-opacity', active ? 'bg-primary opacity-100' : 'opacity-0')} />
                <span className={cn('mt-[2px] text-[9.5px] leading-none font-medium truncate max-w-full', active ? 'text-foreground' : 'text-foreground/80')}>{shortLabels[link.href] || link.label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
    )}
    </>
  );
}

// THE POCKET AND THE LINE ROUND THE OPEN TAB (12 Dec 2026; see THE FLOATING
// BAR WITH THE RAISED TAB). Martin, after the first try (a line alone on a flat
// bar): "I want the curved design to be exactly the same." In his picture the
// bar is two layers. Underneath, a darker base: it shows as a pocket the open
// tab sits in, as a thin strip along the bar's bottom, and round the raised
// button at the left. On top, the lighter panel that holds the other tabs, cut
// round the pocket; the accent line is that panel's edge, glowing. Its shape,
// read off the picture at its proportions to the bar's height:
//   - from under the round button, along the bottom, a short concave turn up
//     into the pocket's left side, which is nearly upright;
//   - a rounded corner (about a quarter of the pocket's height) onto the top,
//     which runs a few px inside the bar's top edge;
//   - a larger rounded corner down into the right side, which slopes outwards
//     more gently than the left, and a wide concave turn into the bottom;
//   - along the bottom, inside the bar, to its right end, fading out.
// The open tab is measured from its own box, so the pocket fits whatever width
// the tabs have on the phone in hand. On a change of tab the pocket glides to
// the new one: its two sides are eased from where they were, by hand a frame at
// a time, because iOS Safari cannot animate an SVG path's shape from CSS. The
// last tab has no room to come down after it: its pocket runs on round the
// bar's right end. With no tab open (a page from More) the line lies flat.
function BottomBarLine({ barRef, activeKey }: { barRef: React.RefObject<HTMLDivElement | null>; activeKey: string | null }) {
  const [size, setSize] = useState({ w: 0, h: 0, cx: 0, cr: 0 });
  const span = useRef<{ a: number; b: number } | null>(null);
  const [shape, setShape] = useState<{ a: number; b: number } | null>(null);
  const [isLast, setIsLast] = useState(false);
  useEffect(() => {
    const bar = barRef.current; if (!bar) return;
    let raf = 0;
    const measure = () => {
      const r = bar.getBoundingClientRect();
      const more = bar.querySelector('[data-bottom-more]') as HTMLElement | null;
      const m = more ? more.getBoundingClientRect() : null;
      setSize({ w: r.width, h: r.height, cx: m ? m.left + m.width / 2 - r.left : r.height / 2, cr: m ? m.width / 2 : 0 });
      const all = bar.querySelectorAll('[data-bottom-tab]');
      setIsLast(!!activeKey && all.length > 0 && (all[all.length - 1] as HTMLElement).getAttribute('data-bottom-tab') === activeKey);
      const tab = activeKey ? bar.querySelector(`[data-bottom-tab="${CSS.escape(activeKey)}"]`) as HTMLElement | null : null;
      const to = tab ? (() => { const t = tab.getBoundingClientRect(); return { a: t.left - r.left - 2, b: t.right - r.left + 2 }; })() : null;
      const from = span.current;
      cancelAnimationFrame(raf);
      if (!to || !from || (Math.abs(from.a - to.a) < 0.5 && Math.abs(from.b - to.b) < 0.5)) { span.current = to; setShape(to); return; }
      const t0 = performance.now(), D = 320;
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - k, 3);
        const cur = { a: from.a + (to.a - from.a) * e, b: from.b + (to.b - from.b) * e };
        span.current = cur; setShape(cur);
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(bar);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [barRef, activeKey]);
  const { w, h, cx, cr } = size;
  if (!w || !h) return null;
  const f = (n: number) => n.toFixed(2);
  const top = 4.5, bot = h - 5, H = bot - top, mid = h / 2;
  const endX = w - h / 2;                       // where the bar's right end starts to round
  // THE TWO ENDS, AS IN THE PICTURE (12 Dec 2026; Martin, circling them: "still
  // doesn't look exactly the same in these areas"). The left end is all base:
  // the raised button sits on the dark, with no lighter panel or ring round it,
  // and the line comes out from under the button's right half, faint at first.
  // At the right end the line does not turn up round the end: it fades out
  // along the bottom before the end, and the panel fills the end right down to
  // the bar's bottom edge, the dark strip under the line tapering away into it.
  // Above and in the pocket is base too; only the panel is lighter.
  const startX = cx + cr * 0.45;                 // the line comes out from under the button
  const leftEdge = cx + cr + 9;                  // where a panel left of the pocket may begin, at the top
  let lineEnd = endX - 6;
  const rTL = H * 0.24, rBL = H * 0.26, slL = H * 0.05;
  const rTR = H * 0.32, rBR = H * 0.36, slR = H * 0.3;
  const toward = (c: number[], q: number[], r: number) => { const dx = q[0] - c[0], dyy = q[1] - c[1], L = Math.hypot(dx, dyy) || 1; return [c[0] + dx / L * r, c[1] + dyy / L * r]; };
  // Only the last tab runs round the end; the one before it comes down just short of it.
  const lastTab = !!shape && isLast;
  if (shape && !lastTab) lineEnd = Math.max(lineEnd, shape.b + slR / 2 + rBR + 4);
  let line = `M ${f(startX)} ${f(bot)}`;
  const panels: string[] = [];
  // the panel's right end: from the line's end, down into the bar's bottom edge, round the end, back along the top
  const rightEnd = (fromTopX: number) => ` L ${f(lineEnd)} ${f(bot)} C ${f(lineEnd + 8)} ${f(bot)} ${f(lineEnd + 12)} ${f(h)} ${f(lineEnd + 20)} ${f(h + 1)} L ${f(w + 1)} ${f(h + 1)} L ${f(w + 1)} -1 L ${f(fromTopX)} -1 Z`;
  let fadeOutFrom = Math.max(w * 0.62, startX + 40);
  if (shape) {
    const A = Math.max(startX + rBL + 8, shape.a + slL / 2);  // the left side's foot
    const Lt = [A + slL, top], Lb = [A, bot];
    const p1 = toward(Lb, Lt, rBL), p2 = toward(Lt, Lb, rTL);
    const leftSide = ` L ${f(A - rBL)} ${f(bot)} Q ${f(Lb[0])} ${f(Lb[1])} ${f(p1[0])} ${f(p1[1])} L ${f(p2[0])} ${f(p2[1])} Q ${f(Lt[0])} ${f(Lt[1])} ${f(Lt[0] + rTL)} ${f(top)}`;
    line += leftSide;
    // The panel left of the pocket, when there is room for one (not for the first tab).
    if (A - rBL - (leftEdge + 6) > 0) {
      panels.push(`M ${f(Lt[0] + rTL)} -1 L ${f(Lt[0] + rTL)} ${f(top)} Q ${f(Lt[0])} ${f(Lt[1])} ${f(p2[0])} ${f(p2[1])} L ${f(p1[0])} ${f(p1[1])} Q ${f(Lb[0])} ${f(Lb[1])} ${f(A - rBL)} ${f(bot)} L ${f(startX + 10)} ${f(bot)} C ${f(leftEdge - 2)} ${f(bot)} ${f(leftEdge - 4)} ${f(mid)} ${f(leftEdge)} -1 Z`);
    }
    if (!lastTab) {
      const Rt = [shape.b - slR / 2, top], Rb = [shape.b + slR / 2, bot];
      const q1 = toward(Rt, Rb, rTR), q2 = toward(Rb, Rt, rBR);
      const rightSide = ` L ${f(Rt[0] - rTR)} ${f(top)} Q ${f(Rt[0])} ${f(Rt[1])} ${f(q1[0])} ${f(q1[1])} L ${f(q2[0])} ${f(q2[1])} Q ${f(Rb[0])} ${f(Rb[1])} ${f(Rb[0] + rBR)} ${f(bot)}`;
      line += rightSide + ` L ${f(lineEnd)} ${f(bot)}`;
      panels.push(`M ${f(Rt[0] - rTR)} -1 L ${f(Rt[0] - rTR)} ${f(top)} Q ${f(Rt[0])} ${f(Rt[1])} ${f(q1[0])} ${f(q1[1])} L ${f(q2[0])} ${f(q2[1])} Q ${f(Rb[0])} ${f(Rb[1])} ${f(Rb[0] + rBR)} ${f(bot)}` + rightEnd(Rt[0] - rTR));
      fadeOutFrom = Math.max(fadeOutFrom, Rb[0] + rBR + 30);
    } else {
      // the last tab's pocket runs on to the bar's end along the top, and the line fades there
      const rr = mid - top;
      line += ` L ${f(endX)} ${f(top)} A ${f(rr)} ${f(rr)} 0 0 1 ${f(endX + rr * 0.92)} ${f(mid - rr * 0.4)}`;
      fadeOutFrom = w + 10;
    }
  } else {
    line += ` L ${f(lineEnd)} ${f(bot)}`;
    panels.push(`M ${f(startX + 10)} ${f(bot)} C ${f(leftEdge - 2)} ${f(bot)} ${f(leftEdge - 4)} ${f(mid)} ${f(leftEdge)} -1 L ${f(w + 1)} -1 L ${f(w + 1)} ${f(h + 1)} L ${f(lineEnd + 20)} ${f(h + 1)} C ${f(lineEnd + 12)} ${f(h)} ${f(lineEnd + 8)} ${f(bot)} ${f(lineEnd)} ${f(bot)} Z`);
  }
  const fadeEnd = lastTab ? w + 20 : lineEnd;
  const gx1 = startX, gx2 = Math.max(fadeEnd, startX + 1);
  const at = (x: number) => Math.min(1, Math.max(0, (x - gx1) / (gx2 - gx1)));
  return (
    <svg aria-hidden="true" data-bottom-line="" width={w} height={h} className="absolute inset-0 pointer-events-none">
      <defs>
        <clipPath id="bb-clip"><rect x="0" y="0" width={w} height={h} rx={h / 2} ry={h / 2} /></clipPath>
        <linearGradient id="bb-fade" gradientUnits="userSpaceOnUse" x1={gx1} y1="0" x2={gx2} y2="0">
          <stop offset="0" stopColor="var(--primary)" stopOpacity="0.15" />
          <stop offset={at(gx1 + 34)} stopColor="var(--primary)" stopOpacity="1" />
          <stop offset={Math.max(at(gx1 + 34), at(fadeOutFrom))} stopColor="var(--primary)" stopOpacity="1" />
          <stop offset="1" stopColor="var(--primary)" stopOpacity={lastTab ? 1 : 0} />
        </linearGradient>
      </defs>
      <g clipPath="url(#bb-clip)">
        {panels.map((d, k) => <path key={k} data-bottom-panel="" d={d} fill="var(--card)" />)}
        <path d={line} fill="none" stroke="url(#bb-fade)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
          style={{ filter: 'drop-shadow(0 0 2.5px color-mix(in srgb, var(--primary) 60%, transparent))' }} />
      </g>
    </svg>
  );
}
