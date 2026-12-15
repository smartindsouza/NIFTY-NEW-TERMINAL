import { Link, useLocation } from 'wouter';
import { Send, Home, Newspaper, Activity, LogIn, CheckCircle2, BarChart2, PlayCircle, LineChart, Settings2, Bell, Menu, BookOpen, Gauge, FlaskConical, Layers, Zap, Wind, ArrowUpDown, RotateCcw, GripVertical, Check, Cpu, Compass, Landmark, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FolderCard } from '@/components/ui/card';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { useGlobalWebSocket } from '../hooks/useWebSocket';
import { useNotifications } from '../hooks/useNotifications';
import { useBelowBarFade } from '../hooks/useBelowBarFade';

export function Header() {
  useBelowBarFade();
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
  // THE ORDER, LEFT TO RIGHT AFTER MORE (13 Dec 2026). Martin: "Keep the
  // more icon button as it is. Then from left to right, news, flow, journal,
  // chart and home". Home is now at the right-hand end, nearest the thumb.
  // The bar's accent line (BottomBarLine) finds the active tab by measuring
  // it, so it follows the new order with nothing else to change.
  const primaryHrefs = ['/news', '/institutional-flow', '/journal', '/advanced-chart', '/'];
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
    {/* The backdrop covers the whole screen UNDER the bottom bar (z 49; the bar
        is 50), not just down to the bar's footprint: the bar's rounded body
        starts below that line, and a strip of the page showed between the
        two. Taps on it are the sheet layer's below, which closes the sheet. */}
    {moreOpen && <div data-more-backdrop="" aria-hidden="true" className="md:hidden fixed inset-0 z-[49] bg-background pointer-events-none animate-in fade-in duration-150" />}
    {moreOpen && (
      // The sheet's layer stops at the top of the bottom bar (18 Nov 2026; Martin:
      // "Keep the bottom bar background below this instead of showing a blurred
      // background"): it covered the bar too, so the bar showed blurred and
      // dimmed under the sheet. The bar stays as it is, and its More closes this.
      <div className="md:hidden fixed inset-x-0 top-0 bottom-[calc(var(--nav-h)+env(safe-area-inset-bottom))] z-[60]" onClick={() => setMoreOpen(false)}>
        {/* THE PAGE'S OWN COLOUR BEHIND IT, NOT A BLUR (13 Dec 2026; Martin: "Add
            the background color to this screen instead of blurring the
            background"). It was the page dimmed to half black and blurred, so
            the screen behind showed through as smudged shapes. Now it is the
            app's background, opaque: the sheet stands on a clean page. In
            Neumorphic it is the theme's top-to-bottom gradient (src/index.css).
            The backdrop itself is drawn just above, under the bar. */}

        {/* A FOLDER CARD (12 Dec 2026). Martin, with the sheet open: "change this
            more page card with the new card design with one tab on the left
            saying more with an accent colored icon". It was a plain panel from
            edge to edge with a grab handle (it was never dragged). It is now a
            folder card like every page's: the "More" tab on the left with the
            menu icon in the accent (the bar's own More button), no chip, the
            body's 34px corners all round, at the card gutter, 12px above the
            bar. It still slides up from the bar. */}
        <FolderCard
          data-more-sheet=""
          title="More"
          icon={<Menu className="w-4 h-4 text-primary" strokeWidth={2.4} />}
          className="!absolute bottom-3 left-[var(--card-gutter,16px)] right-[var(--card-gutter,16px)] px-4 pb-4 animate-in slide-in-from-bottom duration-200"
          onClick={(e) => e.stopPropagation()}
        >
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
                  data-more-item=""
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex flex-col items-center gap-1.5 px-1 pt-0.5 pb-1.5 relative',
                    active ? 'text-primary' : 'text-muted-foreground'
                  )}
                >
                  {showBlink && <span className="absolute top-1.5 right-3 w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse" />}
                  {/* THE OPEN SCREEN STANDS UP AS A SQUIRCLE (14 Dec 2026). Martin,
                      with Control marked in the sheet by a grey box with an
                      outline: "Add the squircle button to the icon highlighted
                      in the more page instead of this grey color and outline."
                      Its icon now sits on a raised squircle, the chart's row of
                      five drawn smaller (index.css, THE MORE SHEET'S SQUIRCLE),
                      in the accent as before. Every icon has the same 44px
                      place, so the rows do not move with whichever is open. */}
                  <span data-more-ico="" data-on={active ? '' : undefined}
                    className={cn('w-11 h-11 flex items-center justify-center', active && 'bg-primary/10 rounded-[14px]')}>
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="text-[9px] font-medium text-center leading-tight">{link.label}</span>
                </Link>
              );
            })}
            <button type="button" data-more="diag"
              onClick={() => { setMoreOpen(false); try { window.dispatchEvent(new CustomEvent('toggle_diagnostics')); } catch (e) {} }}
              className="flex flex-col items-center gap-1.5 px-1 pt-0.5 pb-1.5 text-muted-foreground">
              <span data-more-ico="" className="w-11 h-11 flex items-center justify-center"><Cpu className="w-5 h-5" /></span>
              <span className="text-[9px] font-medium text-center leading-tight">Diagnostics</span>
            </button>
            <Link
              href="/kite-login"
              onClick={() => setMoreOpen(false)}
              className={cn(
                'flex flex-col items-center gap-1.5 px-1 pt-0.5 pb-1.5',
                authStatus?.status === 'connected' ? 'text-emerald-500' : 'text-rose-500'
              )}
            >
              <span data-more-ico="" className="w-11 h-11 flex items-center justify-center">
                {authStatus?.status === 'connected' ? <CheckCircle2 className="w-5 h-5" /> : <LogIn className="w-5 h-5" />}
              </span>
              <span className="text-[9px] font-medium">{authStatus?.broker === 'dhan' ? 'Dhan' : 'Kite'}</span>
            </Link>
          </div>
          {/* Live status row */}
          <div className="flex items-center justify-center gap-5 mt-3 pt-3 border-t border-border text-[10px] font-mono uppercase tracking-wider">
            <span className={cn('flex items-center gap-1.5', isProxyAlive ? 'text-emerald-500' : 'text-rose-500')}>
              <span className={cn('w-1.5 h-1.5 rounded-full', isProxyAlive ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500')} /> Proxy
            </span>
            <span className={cn('flex items-center gap-1.5', wsStatus === 'Connected' ? 'text-emerald-500' : 'text-rose-500')}>
              <span className={cn('w-1.5 h-1.5 rounded-full', wsStatus === 'Connected' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500')} /> Feed
            </span>
          </div>
        </FolderCard>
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
      // The <nav> keeps the footprint the whole app is laid out around (--nav-h, src/index.css,
      // plus the home-indicator inset: sheets, pages and the chart's buttons all
      // stop there), and is see-through; the pill floats inside it, at the card
      // gutter so its sides line up with the cards. The round button at the left
      // is More (it was the last tab). The line is drawn by BottomBarLine below.
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 h-[calc(var(--nav-h)+env(safe-area-inset-bottom))] pointer-events-none"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {/* NOTHING SHOWS BEHIND THE BAR (12 Dec 2026). Martin: "don't show
          anything behind the bottom bar. Just show the background color. When
          scrolling upwards let the cards have a fade in effect above the bottom
          bar". The footprint was see-through, so a card scrolled under the bar
          showed round its ends and below it. It is the page's colour now, and
          over the 24px above it a fade from clear to that colour, so a card
          dissolves into it on the way down and comes out of it on the way up.
          24px is no more than the gap Home's and the Journal's first screens
          keep above the bar, so it never dims a card at rest. Neither takes
          taps (pointer-events-none on the nav). */}
      <div aria-hidden="true" data-bottom-backdrop="" className="absolute inset-0 bg-background" />
      <div aria-hidden="true" data-bottom-fade="" className="absolute bottom-full inset-x-0 h-6"
        style={{ background: 'linear-gradient(to bottom, color-mix(in srgb, var(--background) 0%, transparent), var(--background))' }} />
      <div ref={barRef} data-bottom-bar="" className="pointer-events-auto absolute top-1 bottom-[calc(env(safe-area-inset-bottom)-min(env(safe-area-inset-bottom),16px)+4px)] left-[var(--card-gutter,16px)] right-[var(--card-gutter,16px)] rounded-full bg-card flex items-stretch pl-2 pr-3"
        style={{ boxShadow: '0 10px 24px -8px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.25), inset 0 1px 0 color-mix(in srgb, var(--foreground) 6%, transparent)' }}>
        {/* While the More sheet is open, the line lies straight along the bottom
            and no tab is marked (12 Dec 2026; Martin, with the bar flat under
            the sheet: "I just want this accent line to straight when it's on
            the more sheet. Exactly as the image uploaded"). */}
        <BottomBarLine barRef={barRef} activeKey={moreOpen ? null : activeHref} />
        <button
          type="button"
          data-bottom-more=""
          aria-label="More"
          aria-pressed={moreOpen}
          onClick={() => { closeDiagnostics(); setMoreOpen((v) => !v); }}
          className="relative z-[1] self-center shrink-0 h-[46px] w-[46px] rounded-full flex items-center justify-center text-primary bg-foreground/[0.07] active:scale-95 transition-transform"
          style={{ boxShadow: '0 4px 10px rgba(0,0,0,0.45), inset 0 1px 0 color-mix(in srgb, var(--foreground) 10%, transparent)' }}
        >
          <Menu className="w-[21px] h-[21px]" strokeWidth={2.4} />
        </button>
        <div className="relative z-[1] flex-1 flex items-stretch ml-2.5">
          {primaryLinks.map((link) => {
            const Icon = link.icon;
            const active = isActive(link.href) && !moreOpen; // under the More sheet no tab is marked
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
                className="flex-1 min-w-0 flex flex-col items-center justify-center relative pt-[2px]"
              >
                {showBlink && <span className="absolute top-2 left-1/2 translate-x-2 w-1.5 h-1.5 bg-primary rounded-full z-10" />}
                {/* SMALLER, TO SIT IN THE MIDDLE OF THE DOME (12 Dec 2026; Martin:
                    "Keep the icons and its labels smaller to fit them in the
                    center"). At 20px with 9.5px names the open tab's icon and
                    name came close to the dome's top and its S-curves; at 19px and 9px in
                    the taller bar (--nav-h) the stack sits clear of the line all round, centred
                    on the line's height rather than the bar's. */}
                {/* SMALLER, AND THE NAME CLOSE UNDER ITS ICON (12 Dec 2026; Martin:
                    "reduce the icon size a little and move the label closer to
                    it"). 17px icons. The dot now exists only under the open
                    tab's icon, as in his picture: the others kept an empty
                    dot's room between icon and name, which set every name well
                    below its icon. */}
                <Icon className={cn('w-[17px] h-[17px] transition-colors', active ? 'text-primary' : 'text-foreground/85')} strokeWidth={active ? 2.3 : 1.8} />
                {active && <span className="mt-[2.5px] h-[3.5px] w-[3.5px] rounded-full bg-primary" />}
                <span className={cn('mt-[2.5px] text-[9px] leading-none font-medium truncate max-w-full', active ? 'text-foreground' : 'text-foreground/80')}>{shortLabels[link.href] || link.label}</span>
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
  // The last tab's place, for how far the line has gone into the last tab's
  // own shape (see ONE SHAPE ALL THE WAY, below).
  const [lastSpan, setLastSpan] = useState<{ a: number; b: number; w: number } | null>(null);
  // NO GHOSTS OF THE GROOVE (14 Dec 2026; Martin, with dark streaks along the
  // bar's top where the line had been). iOS Safari repainted a filtered SVG
  // only round where the line now was, and left the groove's old pixels where
  // it had been; the line was drawn afresh once at the end of each glide to
  // clear them. That was not enough (15 Dec 2026; Martin, with a recording:
  // "There appears a short straight line for a few seconds and disappears
  // while moving between icons"): the streak stood on the bar's top over the
  // tab just left until the glide ended. The groove is no longer a filter at
  // all (THE GROOVE WITHOUT A FILTER, below), so there is nothing for Safari
  // to leave behind, and no redraw at the end.
  useEffect(() => {
    const bar = barRef.current; if (!bar) return;
    let raf = 0;
    const measure = () => {
      const r = bar.getBoundingClientRect();
      const more = bar.querySelector('[data-bottom-more]') as HTMLElement | null;
      const m = more ? more.getBoundingClientRect() : null;
      setSize({ w: r.width, h: r.height, cx: m ? m.left + m.width / 2 - r.left : r.height / 2, cr: m ? m.width / 2 : 0 });
      const all = bar.querySelectorAll('[data-bottom-tab]');
      const lt = all.length ? (all[all.length - 1] as HTMLElement).getBoundingClientRect() : null;
      setLastSpan(lt ? { a: lt.left - r.left - 2, b: lt.right - r.left + 2, w: lt.width } : null);
      const tab = activeKey ? bar.querySelector(`[data-bottom-tab="${CSS.escape(activeKey)}"]`) as HTMLElement | null : null;
      const to = tab ? (() => { const t = tab.getBoundingClientRect(); return { a: t.left - r.left - 2, b: t.right - r.left + 2 }; })() : null;
      const from = span.current;
      cancelAnimationFrame(raf);
      if (!to || !from || (Math.abs(from.a - to.a) < 0.5 && Math.abs(from.b - to.b) < 0.5)) { span.current = to; setShape(to); return; }
      // SMOOTHER (15 Dec 2026; Martin, with a recording of it: "there is no
      // smoothness in animations"). 380ms, from 320, eased in as well as out:
      // the old ease-out set off at full speed, so the first frame after the
      // tap was already a big jump. What made it judder on his iPhone was
      // the groove's SVG filter, worked out again on every frame: it is no
      // longer a filter (see THE GROOVE WITHOUT A FILTER, below).
      const t0 = performance.now(), D = 380;
      const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / D), e = ease(k);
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
  // THE CURVE, READ OFF MARTIN'S TOP-DOWN VIEW (12 Dec 2026; "Make this curve
  // perfectly matching", with five views of the bar). It is one line on a bar
  // of one colour, not a pocket and a panel: it comes out from behind the
  // raised button, wraps round it a little way off, climbs the open tab's left
  // side into a domed top with big rounded corners, comes down the right side
  // in an S, and runs along the bottom to the bar's right end, fading. Only the
  // strip under that bottom run is a shade darker. Proportions taken from the
  // picture (bar height 350 there): the line's top is 13% of the bar's height
  // inside it and its bottom run 10%; the dome is as wide as one tab's spacing,
  // its top corners and the S's lower turn each about 30% of the line's height, its sides nearly upright.
  // ON THE BAR'S FOOT (12 Dec 2026). Martin: "Make the accent colored line
  // touch the bottom of the bar instead keeping a slight gap between the line
  // and the bottom edge of the bar". The bottom run sat 10% of the bar's height
  // inside it; it is now 1px in, so the 2px line meets the edge, and the end
  // ring (ri, below) follows the bar's own rounded end.
  const top = h * 0.13, bot = h - 1, Hl = bot - top, mid = h / 2;
  const endX = w - h / 2;
  const R = cr + 5;                                      // the line's ring round the button
  const k = 0.5523;                                      // circle-ish cubic corners
  const rT = Hl * 0.3, rB = Hl * 0.3, sl = Hl * 0.07;   // dome corners, the S's foot, the side's lean (the dome is wider at its foot)
  // SMOOTH ENDS (12 Dec 2026; Martin, circling both ends: "Make these edges
  // smoother"). At the left the line began below the button's lower left, its
  // tip sticking out; it now starts directly under the button, invisible, and
  // brightens as it comes round. At the right it stopped in a straight cut,
  // and the dark strip under it ended in a step; it now follows the bar's
  // rounded end, a ring the same distance inside it as the bottom run, a third
  // of the way up the curve, fading to nothing, and the strip fades with it.
  const ri = mid - (h - bot);
  const endA = 32 * Math.PI / 180;
  const endPt = [endX + ri * Math.cos(endA), mid + ri * Math.sin(endA)];
  const toEnd = ` L ${f(endX)} ${f(bot)} A ${f(ri)} ${f(ri)} 0 0 0 ${f(endPt[0])} ${f(endPt[1])}`;
  // THE ENDS TAPER AS THEY FADE (13 Dec 2026; Martin, circling both ends of the
  // line: "Make this accent line much thinner at the edges as it fades away").
  // A stroke has one width all along it, so the line went round the bar's
  // rounded ends at its full 2px and only grew fainter. The two end arcs (and
  // the last tab's tail round the right end) are now cut out of the stroke and
  // drawn as filled slivers that narrow from the line's 2px where they leave
  // the bottom run to nothing at their tips, with the same fade and glow.
  // taper(cx, cy, r, from, to, w0, w1): a sliver along the circle (cx, cy, r)
  // from angle `from` to `to` (degrees, clockwise from three o'clock, as SVG's
  // y runs down), w0 wide at `from` and w1 at `to`.
  const taper = (tcx: number, tcy: number, r: number, from: number, to: number, w0: number, w1: number) => {
    const n = 24, outer: string[] = [], inner: string[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, a = (from + (to - from) * t) * Math.PI / 180, hw = (w0 + (w1 - w0) * t) / 2;
      outer.push(`${f(tcx + (r + hw) * Math.cos(a))} ${f(tcy + (r + hw) * Math.sin(a))}`);
      inner.unshift(`${f(tcx + (r - hw) * Math.cos(a))} ${f(tcy + (r - hw) * Math.sin(a))}`);
    }
    return `M ${outer.join(' L ')} L ${inner.join(' L ')} Z`;
  };
  const toEndRun = ` L ${f(endX)} ${f(bot)}`;
  const lineEnd = endPt[0];
  const ring = (deg: number) => [cx + R * Math.cos(deg * Math.PI / 180), mid + R * Math.sin(deg * Math.PI / 180)];
  // THE LEFT END MIRRORS THE RIGHT (12 Dec 2026; Martin: "extend the line on
  // the left side in the same way as it is extended on the right side", and a
  // glitch he circled under the More button). The line began under the button,
  // on a ring round it, faded in over 30px, with the button's drop shadow lying
  // across that stretch. It now comes down the bar's rounded left end on the
  // same ring as the right end (ri, 32 degrees up), bright from 4px past the
  // end's centre as the right is bright to 4px before it; and the line is
  // drawn above the button's shadow (z-[2] on the svg), which it never touches.
  const startX = h / 2;
  const startTip = [startX - ri * Math.cos(endA), mid + ri * Math.sin(endA)];
  const start = [startX, bot];
  void ring;
  type Pt = number[];
  type Seg = { p1: Pt; c1: Pt; c2: Pt; p2: Pt };
  // a rounded corner at c, coming in from a and leaving towards b, of radius r
  const corner = (a: Pt, c: Pt, b: Pt, r: number): Seg => {
    const u = (p: Pt, q: Pt) => { const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1; return [dx / L, dy / L]; };
    const ui = u(c, a), uo = u(c, b);
    const p1 = [c[0] + ui[0] * r, c[1] + ui[1] * r], p2 = [c[0] + uo[0] * r, c[1] + uo[1] * r];
    return { p1, c1: [p1[0] - ui[0] * r * k, p1[1] - ui[1] * r * k], c2: [p2[0] - uo[0] * r * k, p2[1] - uo[1] * r * k], p2 };
  };
  const still = (p: Pt): Seg => ({ p1: p, c1: p, c2: p, p2: p });
  const startSliver = taper(startX, mid, ri, 180 - 32, 90, 0, 2);
  const rr = mid - top;
  // SHARPER AT THE RIGHT END (12 Dec 2026; Martin, circling the last tabs'
  // ends: "Make the edges of this sharper at the end"). Since the dome was
  // narrowed, the last tab's dome fits before the bar's end like any other:
  // a clean corner down and the run on into the end, instead of the line
  // sweeping round the end and fading. And the line keeps its full colour
  // along the whole bottom run, fading only on the short arc up into the
  // bar's rounded end, so a dome near the end is not drawn half faded.
  // ONE SHAPE ALL THE WAY (15 Dec 2026; Martin, with a recording of the bar:
  // "There appears a short straight line for a few seconds and disappears
  // while moving between icons"). The last tab's shape is not a dome (it
  // climbs an S and runs on along the top round the bar's end), and the line
  // took it the moment the last tab was tapped, while it was still gliding
  // from the tab before: for the whole glide a straight run lay along the
  // bar's top from wherever the line was to the end. Leaving the last tab,
  // the dome took over at once instead. Now the line turns from one shape to
  // the other as it goes, by how far it has gone into the last tab (q: none
  // until it is a tab's width away, all of it there, eased). Each shape is
  // drawn exactly as before when it is not being turned into the other; in
  // between, each part of the line (the left side, the right side, the
  // tapering tip at the bar's end) is laid out as points evenly spaced along
  // its length in both shapes, and each point is moved that far from the one
  // to the other. So there is only ever one line: the dome glides into the
  // last tab and opens into its shape as it arrives, and closes back into a
  // dome as it leaves.
  // (The right sides were at first faded one out as the other faded in, as
  // they are so unlike: the dome's comes down to the bottom, the last tab's
  // runs on along the top and round the end. Mid-way that drew both at half
  // strength, two faint lines where there should be one, for a few frames of
  // every glide past the last tab: the same kind of ghost Martin had sent the
  // recording about.)
  let q = 0;
  let leftLine: string;
  let rightBody = '';
  // where the line's right end is and which way it is heading there (radians,
  // screen y down): along the bottom for a dome or no shape at all...
  let tailE: Pt = [endX, bot], tailH = 0;
  if (shape) {
    // The dome's sides lean out a little, standing mostly inside the tab so the
    // S's foot does not run under the next tab's name (the tabs here are
    // narrower for the bar's height than in the picture).
    // NARROWER, TO HUG THE ICON AND ITS NAME (12 Dec 2026; Martin, circling the
    // Home dome in his picture against ours: "The curve indicating the icons
    // are a bit wider when compared to my reference image"). In the picture the
    // dome is about four fifths of one tab's spacing at half its height; ours
    // stood on the tab's own edges. Each side now comes in a tenth of the tab.
    const inset = (shape.b - shape.a) * 0.1;
    const sa = shape.a + inset, sb = shape.b - inset;
    const Lfoot = [sa - sl * 0.3, bot], Ltop = [sa + sl * 0.7, top];
    const Rtop = [sb - sl * 0.7, top], Rfoot = [sb + sl * 0.3, bot];
    // THE LEFT SIDE MIRRORS THE RIGHT, FOR EVERY TAB (12 Dec 2026; Martin,
    // circling Home's left side against his picture: "this part is not
    // matching 100%"). In the picture the dome's left side stands as upright
    // as its right, and at its foot turns left in the same concave curve,
    // which runs on under the raised button, round its lower edge. Ours, for
    // the first tab, climbed from the button to the dome's corner in one long
    // slanting straight, so Home's dome leant left and was wider at its foot
    // than any other. Now the line runs from under the button along the
    // bottom and up the side by the same corner as on the right; next to the
    // button the turn is tightened only if the room runs short.
    const footX = Lfoot[0] - sl;
    const rBL = Math.max(4, Math.min(rB, footX - (start[0] + 2)));
    const Rout = [Rfoot[0] + sl, bot];
    // THE LAST TAB, AS MARTIN'S SECOND PICTURE DRAWS IT (12 Dec 2026; "Modify
    // the design to this when the flow icon is indicated. Match it exactly
    // with this image"). Read off its top-down view: the line runs along the
    // bottom from past the button, turns up in a wide concave curve, climbs
    // a long leaning S (about half the line's height across for its full
    // height) whose middle stands just before the tab, rounds a
    // big convex corner onto the top, runs along the top and wraps the
    // bar's rounded end, the same distance inside it, down to about five
    // o'clock, where it fades out.
    const tabW = shape.b - shape.a;
    // (In the picture the S's middle stands a sixth of a tab before the tab;
    // our tabs are narrower for the bar's height, and there it cut the end
    // of "News", so here it stands at the tab's edge and leans a little less.)
    const midX = shape.a + tabW * 0.04;
    const lean = Hl * 0.44;
    // ONE SMOOTH S (12 Dec 2026; Martin, circling it: "Make this curve much
    // smoother. The line looks like straight line joined by curved on the
    // either sides"). It was two rounded corners with a straight slope between
    // them. It is now a single cubic over the same span, leaving the bottom
    // flat and arriving at the top flat, its handles each 55% of the span, so
    // it bends all the way up with no straight stretch.
    const x0 = midX - lean / 2 - Hl * 0.3, x1 = midX + lean / 2 + Hl * 0.32, d = (x1 - x0) * 0.55;
    const sCurve: Seg = { p1: [x0, bot], c1: [x0 + d, bot], c2: [x1 - d, top], p2: [x1, top] };
    if (lastSpan && lastSpan.w > 0) {
      const t = Math.max(0, Math.min(1, 1 - Math.abs((shape.a + shape.b) / 2 - (lastSpan.a + lastSpan.b) / 2) / lastSpan.w));
      q = t * t * (3 - 2 * t);
    }
    const k1 = corner([start[0], bot], [footX, bot], Ltop, rBL), k2 = corner([footX, bot], Ltop, Rtop, rT);
    // As the dome glides into the last tab its foot passes the point the
    // bottom run ends at (endX): its last corner then turned back left to
    // reach it, a hook mid-glide. The corner now always leaves rightwards,
    // and the run ends at the corner if that is further on.
    const runEnd = Math.max(endX, Rout[0] + rB + 1);
    const k3 = corner([Ltop[0], top], Rtop, Rout, rT), k4 = corner(Rtop, Rout, [runEnd, bot], rB);
    const P = (p: Pt) => `${f(p[0])} ${f(p[1])}`;
    const seg = (g: Seg) => ` L ${P(g.p1)} C ${P(g.c1)} ${P(g.c2)} ${P(g.p2)}`;
    // The left side. Each shape is drawn exactly when it is not being turned
    // into the other: the dome's two bends, or the S. In between, both are
    // laid out as 40 points evenly spaced along their length (both run the
    // same way: along the bottom, up, along the top) and each point is moved
    // that far from the one to the other, so every step is a side that
    // rises smoothly from the bottom to the top.
    const along = (segs: Seg[], N = 40): Pt[] => {
      const pts: Pt[] = [];
      for (const g of segs) for (let i = 0; i <= 16; i++) {
        const t = i / 16, u = 1 - t;
        pts.push([0, 1].map((c) => u * u * u * g.p1[c] + 3 * u * u * t * g.c1[c] + 3 * u * t * t * g.c2[c] + t * t * t * g.p2[c]));
      }
      const len = [0];
      for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const out: Pt[] = [], L = len[len.length - 1] || 1;
      for (let n = 0, i = 1; n < N; n++) {
        const want = (L * n) / (N - 1);
        while (i < pts.length - 1 && len[i] < want) i++;
        const s0 = len[i - 1], s1 = len[i], r = s1 > s0 ? Math.min(1, Math.max(0, (want - s0) / (s1 - s0))) : 0;
        out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * r, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * r]);
      }
      return out;
    };
    let side: string, sideEnd: number;
    if (q < 0.001) { side = seg(k1) + seg(k2); sideEnd = k2.p2[0]; }
    else if (q > 0.999) { side = seg(sCurve); sideEnd = x1; }
    else {
      const A = along([k1, k2]), B = along([sCurve]);
      const pts = A.map((p, i) => [p[0] + (B[i][0] - p[0]) * q, p[1] + (B[i][1] - p[1]) * q]);
      side = pts.map((p) => ` L ${P(p)}`).join('');
      sideEnd = pts[pts.length - 1][0];
    }
    // ...and the top, up to where the dome's right corner begins (or where
    // the side lands on the top, if that is further on), shared.
    const j = [Math.max(k3.p1[0], sideEnd), top];
    const firstX = q < 0.001 ? k1.p1[0] : q > 0.999 ? x0 : k1.p1[0] + (x0 - k1.p1[0]) * q;
    leftLine = `M ${P(start)} L ${f(Math.min(start[0] + 2, firstX))} ${f(bot)}` + side + ` L ${P(j)}`;
    // The right side, from where the shared part ends (drawn over it, an
    // earlier version made a darker square where the S lands on the top):
    // the dome's comes down its right corner to the bottom and runs to the
    // end; the last tab's runs on along the top and round the bar's end.
    if (q < 0.001) rightBody = `M ${P(j)}` + seg(k3) + seg(k4) + toEndRun;
    else if (q > 0.999) rightBody = `M ${P(j)} L ${f(endX)} ${f(top)} A ${f(rr)} ${f(rr)} 0 0 1 ${f(endX + rr)} ${f(mid)}`;
    else {
      const line = (a: Pt, b: Pt): Seg => ({ p1: a, c1: [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], c2: [a[0] + (b[0] - a[0]) * 2 / 3, a[1] + (b[1] - a[1]) * 2 / 3], p2: b });
      const arc: Seg = { p1: [endX, top], c1: [endX + rr * k, top], c2: [endX + rr, mid - rr * k], p2: [endX + rr, mid] };
      const A = along([still(j), k3, k4, still([Math.max(endX, k4.p2[0]), bot])], 56), B = along([line(j, [endX, top]), arc], 56);
      const pts = A.map((p, i) => [p[0] + (B[i][0] - p[0]) * q, p[1] + (B[i][1] - p[1]) * q]);
      rightBody = `M ${P(j)}` + pts.map((p) => ` L ${P(p)}`).join('');
      const e = pts[pts.length - 1], e0 = pts[pts.length - 3];
      tailE = e; tailH = Math.atan2(e[1] - e0[1], e[0] - e0[0]);
    }
    // ...and straight down for the last tab, halfway down the bar's end.
    if (q > 0.999) { tailE = [endX + rr, mid]; tailH = Math.PI / 2; }
  } else {
    leftLine = `M ${f(start[0])} ${f(start[1])} L ${f(start[0] + 12)} ${f(bot)}` + toEndRun;
  }
  // THE TIP AT THE BAR'S RIGHT END, tapering to nothing: the dome's (and the
  // plain line's) turns up the inside of the bar's rounded end from the
  // bottom, 58 degrees round a circle of radius ri; the last tab's turns on
  // down it from halfway, 58 degrees round one of radius rr. It is drawn as
  // a bend going on from the line's end in the way the line is heading, its
  // curve and length moved by q from the one to the other, so at rest it is
  // exactly either arc, and in between it carries on smoothly from the line.
  // (Moving its points from one arc to the other, as the rest of the line
  // is, folded it back on itself mid-way: one arc heads up, the other down.)
  const tail: Pt[] = [];
  {
    const turn = 58 * Math.PI / 180, kap = (1 - q) * (-1 / ri) + q * (1 / rr);
    const ds = ((1 - q) * ri * turn + q * rr * turn) / 24;
    let x = tailE[0], y = tailE[1], hd = tailH;
    tail.push([x, y]);
    for (let i = 0; i < 24; i++) {
      const hm = hd + kap * ds / 2;
      x += Math.cos(hm) * ds; y += Math.sin(hm) * ds; hd += kap * ds;
      tail.push([x, y]);
    }
  }
  const tOut: string[] = [], tIn: string[] = [];
  tail.forEach((p, i) => {
    const a = tail[Math.max(0, i - 1)], b = tail[Math.min(24, i + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], L = Math.hypot(tx, ty) || 1, hw = 1 - i / 24;
    tOut.push(`${f(p[0] - (ty / L) * hw)} ${f(p[1] + (tx / L) * hw)}`);
    tIn.unshift(`${f(p[0] + (ty / L) * hw)} ${f(p[1] - (tx / L) * hw)}`);
  });
  const tailPath = `M ${tOut.join(' L ')} L ${tIn.join(' L ')} Z`;
  // Its fade runs from its root to its point. The last tab's tail used to
  // fade top to bottom over the bar's lower half, so its point was still
  // about a third strong when it narrowed to nothing; that is kept.
  const tailTipO = q * Math.max(0, 1 - (rr * Math.sin(58 * Math.PI / 180)) / (bot - mid));
  // The line's fade along its length: in from the bar's left end, and (the
  // dome's) out into the right end. The last tab's keeps its colour to the
  // end and fades on the tail round it instead.
  const gx1 = startTip[0];
  const at = (x: number, gx2: number) => Math.min(1, Math.max(0, (x - gx1) / (gx2 - gx1)));
  const fadeOutFrom = endX - 4;
  // THE GROOVE WITHOUT A FILTER (15 Dec 2026). Martin, with a recording of
  // the bar and a picture of the groove alone: "There some glitch in the
  // bottom bar animation ... Also there is no smoothness in animations. I
  // also want the bottom line indicating the icon selected to be like in the
  // 2nd screenshot. Just the groove is enough."
  // Just the groove: the line that lay in it (bb-tube, in the accent until
  // the day before and then in a neutral) is not drawn.
  // And the groove is no longer an SVG filter. The filter (a dilation, three
  // blurs, offsets and cut-outs of the line's shape over the whole bar) was
  // worked out again on every frame of the glide, which is what made it
  // judder on his iPhone, and iOS Safari left its old pixels behind as the
  // line moved (the straight streak along the bar's top). It is drawn
  // instead from the same pieces as plain shapes, the same three layers the
  // filter made, each a group with one opacity (so where two pieces meet,
  // nothing is drawn twice as dark):
  //   - the lip: the pieces 1.4px fatter on each side, in the lip colour,
  //     0.8px right and 1px down, cut (a mask) to where the channel is not,
  //     so only their lower right edge shows, beside it (under a channel
  //     that is not opaque, the lip showed through and paled it);
  //   - the channel: the pieces 1.4px fatter on each side, in the groove
  //     colour;
  //   - the wall: the channel again, cut to where the channel moved 0.8 right
  //     and 1 down does not reach (a mask), so its upper left edge is a
  //     shade darker, the side the light does not reach.
  // The filter's half-pixel blurs are gone with it; at the phone's 3x they
  // were a softening of under a pixel. The colours, per theme, are in
  // index.css (THE BAR'S GROOVE).
  // SOFT EDGES WITHOUT A BLUR. The filter blurred each layer by about half a
  // pixel, which is what gave the groove its soft, slightly wider look in
  // his picture. A blur is a filter; instead each piece is drawn three times
  // in its layer, 1.2px narrower, as wide, and 1.2px wider, the wider ones
  // fainter (1, 0.5, 0.33: together a ramp from full to nothing across
  // 1.2px either side of the edge), which is cheap to draw every frame.
  const FAT = 2.8;
  const FEATHER: [number, number][] = [[FAT - 1.2, 1], [FAT, 0.5], [FAT + 1.2, 0.33]];
  const pieces = (id: string) => FEATHER.map(([fat, o]) => (
    <g key={fat} opacity={o}>
      <path d={startSliver} fill={`url(#bb-fade-${id})`} stroke={`url(#bb-fade-${id})`} strokeWidth={fat} strokeLinejoin="round" />
      <path d={tailPath} fill={`url(#bb-tail-${id})`} stroke={`url(#bb-tail-${id})`} strokeWidth={fat} strokeLinejoin="round" />
      <path d={leftLine} fill="none" stroke={`url(#bb-fade-${id})`} strokeWidth={2 + fat} strokeLinecap="butt" strokeLinejoin="round" />
      {rightBody && <path d={rightBody} fill="none" stroke={`url(#bb-full-${id})`} strokeWidth={2 + fat} strokeLinecap="butt" strokeLinejoin="round" />}
    </g>
  ));
  const paints: [string, string][] = [['g', 'var(--bb-groove-c)'], ['l', 'var(--bb-lip-c)'], ['w', '#fff'], ['k', '#000']];
  return (
    <svg aria-hidden="true" data-bottom-line="" width={w} height={h} className="absolute inset-0 z-[2] pointer-events-none">
      <defs>
        <clipPath id="bb-clip"><rect x="0" y="0" width={w} height={h} rx={h / 2} ry={h / 2} /></clipPath>
        {paints.map(([id, c]) => (
          <Fragment key={id}>
            <linearGradient id={`bb-fade-${id}`} gradientUnits="userSpaceOnUse" x1={gx1} y1="0" x2={lineEnd} y2="0">
              <stop offset="0" style={{ stopColor: c }} stopOpacity="0" />
              <stop offset={at(startX + 4, lineEnd)} style={{ stopColor: c }} stopOpacity="1" />
              <stop offset={Math.max(at(startX + 4, lineEnd), at(fadeOutFrom, lineEnd))} style={{ stopColor: c }} stopOpacity="1" />
              <stop offset="1" style={{ stopColor: c }} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`bb-full-${id}`}><stop offset="0" style={{ stopColor: c }} /><stop offset="1" style={{ stopColor: c }} /></linearGradient>
            <linearGradient id={`bb-tail-${id}`} gradientUnits="userSpaceOnUse" x1={tail[0][0]} y1={tail[0][1]} x2={tail[24][0]} y2={tail[24][1]}>
              <stop offset="0" style={{ stopColor: c }} stopOpacity="1" />
              <stop offset="1" style={{ stopColor: c }} stopOpacity={tailTipO} />
            </linearGradient>
          </Fragment>
        ))}
        <mask id="bb-wall" maskUnits="userSpaceOnUse" x={-6} y={-6} width={w + 12} height={h + 12}>
          <g>{pieces('w')}</g>
          <g transform="translate(0.8 1)">{pieces('k')}</g>
        </mask>
        <mask id="bb-lipm" maskUnits="userSpaceOnUse" x={-6} y={-6} width={w + 12} height={h + 12}>
          <g transform="translate(0.8 1)">{pieces('w')}</g>
          <g>{pieces('k')}</g>
        </mask>
      </defs>
      <g clipPath="url(#bb-clip)">
        <g data-bb-lip="" mask="url(#bb-lipm)" style={{ opacity: 'var(--bb-lip-a)' }}><g transform="translate(0.8 1)">{pieces('l')}</g></g>
        <g data-bb-groove="" style={{ opacity: 'var(--bb-groove-a)' }}>{pieces('g')}</g>
        <g data-bb-wall="" mask="url(#bb-wall)" style={{ opacity: 'var(--bb-groove-a)' }}>{pieces('g')}</g>
      </g>
    </svg>
  );
}
