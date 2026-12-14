import { Link, useLocation } from 'wouter';
import { Send, Home, Newspaper, Activity, LogIn, CheckCircle2, BarChart2, PlayCircle, LineChart, Settings2, Bell, Menu, BookOpen, Gauge, FlaskConical, Layers, Zap, Wind, ArrowUpDown, RotateCcw, GripVertical, Check, Cpu, Compass, Landmark, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FolderCard } from '@/components/ui/card';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  const [isLast, setIsLast] = useState(false);
  // NO GHOSTS OF THE GROOVE (14 Dec 2026; Martin, with dark streaks along the
  // bar's top where the line had been: "Fix this pls"). Since the line sits in
  // a groove drawn by an SVG filter, iOS Safari repainted only round where the
  // line now is as it glides, and left the groove's old pixels where it had
  // been. The filters' region is now the whole bar, fixed (filterUnits
  // userSpaceOnUse), and when the glide ends the line is drawn afresh once
  // (a new key on the svg), so whatever Safari left behind is cleared.
  const [paintKey, setPaintKey] = useState(0);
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
        else setPaintKey((n) => n + 1);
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
  const endSliver = taper(endX, mid, ri, 90, 32, 2, 0);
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
  // a rounded corner at c, coming in from a and leaving towards b, of radius r
  const corner = (a: number[], c: number[], b: number[], r: number) => {
    const u = (p: number[], q: number[]) => { const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1; return [dx / L, dy / L]; };
    const ui = u(c, a), uo = u(c, b);
    const p1 = [c[0] + ui[0] * r, c[1] + ui[1] * r], p2 = [c[0] + uo[0] * r, c[1] + uo[1] * r];
    return ` L ${f(p1[0])} ${f(p1[1])} C ${f(p1[0] - ui[0] * r * k)} ${f(p1[1] - ui[1] * r * k)} ${f(p2[0] - uo[0] * r * k)} ${f(p2[1] - uo[1] * r * k)} ${f(p2[0])} ${f(p2[1])}`;
  };
  let line = `M ${f(start[0])} ${f(start[1])}`;
  const startSliver = taper(startX, mid, ri, 180 - 32, 90, 0, 2);
  let stripFrom = cx + R;
  // SHARPER AT THE RIGHT END (12 Dec 2026; Martin, circling the last tabs'
  // ends: "Make the edges of this sharper at the end"). Since the dome was
  // narrowed, the last tab's dome fits before the bar's end like any other:
  // a clean corner down and the run on into the end, instead of the line
  // sweeping round the end and fading. And the line keeps its full colour
  // along the whole bottom run, fading only on the short arc up into the
  // bar's rounded end, so a dome near the end is not drawn half faded.
  const lastTab = !!shape && isLast;
  let endTail = '';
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
    if (lastTab) {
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
      const C1 = [midX - lean / 2, bot], C2 = [midX + lean / 2, top];
      const rr = mid - top;
      // ONE SMOOTH S (12 Dec 2026; Martin, circling it: "Make this curve much
      // smoother. The line looks like straight line joined by curved on the
      // either sides"). It was two rounded corners with a straight slope between
      // them. It is now a single cubic over the same span, leaving the bottom
      // flat and arriving at the top flat, its handles each 55% of the span, so
      // it bends all the way up with no straight stretch.
      const x0 = C1[0] - Hl * 0.3, x1 = C2[0] + Hl * 0.32, d = (x1 - x0) * 0.55;
      line += ` L ${f(x0)} ${f(bot)} C ${f(x0 + d)} ${f(bot)} ${f(x1 - d)} ${f(top)} ${f(x1)} ${f(top)}`;
      line += ` L ${f(endX)} ${f(top)} A ${f(rr)} ${f(rr)} 0 0 1 ${f(endX + rr)} ${f(mid)}`;
      // the tail round the end, fading, drawn on its own with a gradient down it
      const ea = 58 * Math.PI / 180;
      void ea;
      endTail = taper(endX, mid, rr, 0, 58, 2, 0);
      stripFrom = w;
    } else {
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
      line += ` L ${f(Math.min(start[0] + 2, footX - rBL))} ${f(bot)}`;
      line += corner([start[0], bot], [footX, bot], Ltop, rBL) + corner([footX, bot], Ltop, Rtop, rT);
      const Rout = [Rfoot[0] + sl, bot];
      line += corner([Ltop[0], top], Rtop, Rout, rT) + corner(Rtop, Rout, [endX, bot], rB) + toEndRun;
      stripFrom = Rout[0];
    }
  } else {
    const b0 = [start[0], bot];
    line += ` L ${f(b0[0] + 12)} ${f(bot)}` + toEndRun;
  }
  // the darker strip under the bottom run, tapering out at the bar's end
  void stripFrom;
  const strip = stripFrom < endX ? `M ${f(stripFrom)} ${f(bot)}${toEnd} L ${f(w + 1)} ${f(endPt[1])} L ${f(w + 1)} ${f(h + 1)} L ${f(stripFrom)} ${f(h + 1)} Z` : '';
  const gx1 = startTip[0], gx2 = lastTab ? w + 20 : lineEnd;
  const at = (x: number) => Math.min(1, Math.max(0, (x - gx1) / (gx2 - gx1)));
  const fadeOutFrom = endX - 4;
  const pieces = (
    <>
      {endTail && <path d={endTail} fill="url(#bb-tail)" stroke="none" />}
      <path d={startSliver} fill="url(#bb-fade)" stroke="none" />
      {!lastTab && <path d={endSliver} fill="url(#bb-fade)" stroke="none" />}
      <path d={line} fill="none" stroke="url(#bb-fade)" strokeWidth={2} strokeLinecap="butt" strokeLinejoin="round" />
    </>
  );
  return (
    <svg key={paintKey} aria-hidden="true" data-bottom-line="" width={w} height={h} className="absolute inset-0 z-[2] pointer-events-none">
      <defs>
        <clipPath id="bb-clip"><rect x="0" y="0" width={w} height={h} rx={h / 2} ry={h / 2} /></clipPath>
        <linearGradient id="bb-fade" gradientUnits="userSpaceOnUse" x1={gx1} y1="0" x2={gx2} y2="0">
          <stop offset="0" stopColor="var(--primary)" stopOpacity="0" />
          <stop offset={at(startX + 4)} stopColor="var(--primary)" stopOpacity="1" />
          <stop offset={Math.max(at(startX + 4), at(fadeOutFrom))} stopColor="var(--primary)" stopOpacity="1" />
          <stop offset="1" stopColor="var(--primary)" stopOpacity={lastTab ? 1 : 0} />
        </linearGradient>
        <linearGradient id="bb-tail" gradientUnits="userSpaceOnUse" x1="0" y1={mid} x2="0" y2={bot}>
          <stop offset="0" stopColor="var(--primary)" stopOpacity="1" />
          <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
        </linearGradient>
        {/* THE LINE SITS IN A GROOVE (14 Dec 2026; Martin, with two photos of a
            bar whose red line runs in a channel cut into it: "Add this depth
            effect for the accent line on the bottom bar"). bb-groove draws the
            channel from the line's own shape (its alpha, so it tapers and
            fades with the line), 1.4px wider each side (about two thirds of
            the 2px line: a fine line wants a fine groove): dark inside, its
            upper-left wall in shade, and a lit lip along its lower-right
            edge, in the theme's own shade and glow. bb-tube lights the
            line's top edge so it reads as round, in the groove, and keeps
            the glow it had. Their colours and the !important that keeps
            them in the light theme (which strips every filter) are in
            index.css (THE BAR'S GROOVE). */}
        <filter id="bb-groove" filterUnits="userSpaceOnUse" x={-6} y={-6} width={w + 12} height={h + 12} colorInterpolationFilters="sRGB">
          <feMorphology in="SourceAlpha" operator="dilate" radius="1.4" result="g" />
          <feGaussianBlur in="g" stdDeviation="0.45" result="gb" />
          <feFlood style={{ floodColor: 'var(--bb-groove, rgba(0,0,0,0.55))' }} result="sh" />
          <feComposite in="sh" in2="gb" operator="in" result="ch" />
          <feOffset in="gb" dx="0.8" dy="1" result="gs" />
          <feComposite in="gb" in2="gs" operator="out" result="wallShape" />
          <feGaussianBlur in="wallShape" stdDeviation="0.5" result="wallB" />
          <feComposite in="sh" in2="wallB" operator="in" result="wall" />
          <feComposite in="gs" in2="gb" operator="out" result="lipShape" />
          <feGaussianBlur in="lipShape" stdDeviation="0.4" result="lipB" />
          <feFlood style={{ floodColor: 'var(--bb-lip, rgba(255,255,255,0.16))' }} result="gl" />
          <feComposite in="gl" in2="lipB" operator="in" result="lip" />
          <feMerge><feMergeNode in="lip" /><feMergeNode in="ch" /><feMergeNode in="wall" /></feMerge>
        </filter>
        <filter id="bb-tube" filterUnits="userSpaceOnUse" x={-6} y={-6} width={w + 12} height={h + 12} colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.5" result="blur" />
          <feComponentTransfer in="blur" result="glow"><feFuncA type="linear" slope="0.6" /></feComponentTransfer>
          <feOffset in="SourceAlpha" dy="0.7" result="down" />
          <feComposite in="SourceAlpha" in2="down" operator="out" result="topEdge" />
          <feFlood floodColor="white" floodOpacity="0.55" result="w" />
          <feComposite in="w" in2="topEdge" operator="in" result="hi" />
          <feComposite in="hi" in2="SourceAlpha" operator="in" result="hiIn" />
          <feMerge><feMergeNode in="glow" /><feMergeNode in="SourceGraphic" /><feMergeNode in="hiIn" /></feMerge>
        </filter>
        {/* The light theme's: the glow faint and close, since on the pale bar a
            wide red glow lies over the groove as a muddy haze. */}
        <filter id="bb-tube-light" filterUnits="userSpaceOnUse" x={-6} y={-6} width={w + 12} height={h + 12} colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation="1.6" result="blur" />
          <feComponentTransfer in="blur" result="glow"><feFuncA type="linear" slope="0.18" /></feComponentTransfer>
          <feOffset in="SourceAlpha" dy="0.7" result="down" />
          <feComposite in="SourceAlpha" in2="down" operator="out" result="topEdge" />
          <feFlood floodColor="white" floodOpacity="0.55" result="w" />
          <feComposite in="w" in2="topEdge" operator="in" result="hi" />
          <feComposite in="hi" in2="SourceAlpha" operator="in" result="hiIn" />
          <feMerge><feMergeNode in="glow" /><feMergeNode in="SourceGraphic" /><feMergeNode in="hiIn" /></feMerge>
        </filter>
        <linearGradient id="bb-strip" gradientUnits="userSpaceOnUse" x1={Math.max(stripFrom, fadeOutFrom)} y1="0" x2={lineEnd} y2="0">
          <stop offset="0" stopColor="black" stopOpacity="0.22" />
          <stop offset="1" stopColor="black" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g clipPath="url(#bb-clip)">
        {/* NO DARK STRIP UNDER THE BOTTOM RUN (12 Dec 2026). It filled the
            band between the run and the bar's foot; since the run moved onto
            the foot (v575) the band is a pixel or two, and its square start,
            left of where the line curves down off the dome, showed as a short
            grey line in the light theme (Martin: "There a small additional line
            popping out in the area marked"). It is no longer drawn. */}
        {/* One glow for the whole line, pieces and all: each drawn with its own
            drop-shadow, the glows overlapped where a tapered end meets the
            line and left a brighter notch there. */}
        <g data-bb-groove="" filter="url(#bb-groove)">{pieces}</g>
        <g data-bb-tube="" filter="url(#bb-tube)">{pieces}</g>
      </g>
    </svg>
  );
}
