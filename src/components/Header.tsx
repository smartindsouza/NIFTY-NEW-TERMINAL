import { Link, useLocation } from 'wouter';
import { Send, Home, Newspaper, Activity, LogIn, CheckCircle2, BarChart2, PlayCircle, LineChart, Settings2, Bell, Menu, BookOpen, Gauge, FlaskConical, Layers, Zap, Wind, ArrowUpDown, RotateCcw, GripVertical, Check, Cpu, Compass, Landmark, Scale, ScanSearch, ChevronsUpDown } from 'lucide-react';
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
    // The 3-sign break check (23 Dec 2026; Martin: "Ok build the 3 sign check"): alert and paper record.
    { href: '/break-check', label: 'Break Check', icon: ChevronsUpDown },
    // RENAMED EquityLens (16 Dec 2026; Martin: "Rename the fundamentals screen
    // to EquityLens"). The address stays /fundamentals, so a saved link and the
    // saved tab order still find it.
    { href: '/fundamentals', label: 'EquityLens', icon: ScanSearch },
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
  // The pocket round the open tab (BottomBarRelief) finds the tab by measuring
  // it, so it follows the new order with nothing else to change.
  // EQUITYLENS IN FLOW'S PLACE (16 Dec 2026). Martin: "Move this to the
  // bottom bar and the flow screen [to] the more list". EquityLens takes the
  // second slot Flow had; Flow joins the More sheet with everything not here.
  const primaryHrefs = ['/news', '/fundamentals', '/journal', '/advanced-chart', '/'];
  const closeDiagnostics = () => { try { window.dispatchEvent(new CustomEvent('close_diagnostics')); } catch (e) {} };
  const shortLabels: Record<string, string> = {
    '/': 'Home', '/advanced-chart': 'Chart', '/journal': 'Journal', '/news': 'News', '/fundamentals': 'EquityLens',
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
          <span className="font-mono text-[10px] tracking-widest font-black text-sidebar-foreground">NSE</span>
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
      // is More (it was the last tab). Since 15 Dec 2026 there is no line: the bar
      // is a raised pillow and the open tab sits in a pocket sunk into it, all
      // drawn by BottomBarRelief below (THE BAR AS A RELIEF).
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
      {/* No box-shadow of its own (15 Dec 2026): the bar's shadow on the page is
          drawn with the rest of its relief, since it is fainter under the
          pocket than under the panel (BottomBarRelief). */}
      <div ref={barRef} data-bottom-bar="" className="pointer-events-auto absolute top-1 bottom-[calc(env(safe-area-inset-bottom)-min(env(safe-area-inset-bottom),16px)+4px)] left-[var(--card-gutter,16px)] right-[var(--card-gutter,16px)] rounded-full bg-card flex items-stretch pl-2 pr-3">
        {/* With no tab open (a page from More, or the More sheet up) there is
            no pocket and the bar is a plain pillow. */}
        <BottomBarRelief barRef={barRef} activeKey={moreOpen ? null : activeHref} />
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

// THE BAR AS A RELIEF (15 Dec 2026). Martin, with a rendered picture of the
// bar as a soft, raised pillow with the open tab sunk into it: "Change the
// bottom bar neumorphic effect to this design. Make it exactly as this image.
// Match even minute details with the uploaded image".
// Until then the open tab was marked by a groove, a thin channel drawn as a
// line round it and along the bar's bottom (12 to 15 Dec). In his picture
// there is no line. The bar is two heights:
//   - the PANEL, the raised face every other tab stands on. It is lit from
//     the upper left: a bright edge along its top and round its left end, a
//     shaded lip along its bottom and round its right end, a shadow under it
//     on the page;
//   - the POCKET, a hollow the open tab sits in, whose floor is the page's
//     own height. The panel's edge stands over it: bright all the way round
//     (brightest over its top, a wide glow down its left), its shadow lying
//     on the floor under the top and beside the left wall. The right wall
//     faces the light, so it shows, a lit band 5pt wide, and just beyond
//     it the panel dips a shade (a crease) before it levels out. Low on
//     each side the panel's corner at the pocket's foot catches the light.
// Everything was read off his picture, which is his own screen redrawn at
// about 6 picture dots to the point (bar 398 x 72pt): where the pocket's
// edge runs, and how bright each of those is and how fast it falls away.
//
// THE POCKET'S SHAPE. Its top is 5.8pt inside the bar's (it was 9.4), flat
// for about 18pt over the icon; its sides lean out as they come down (0.18pt
// across for each pt down) and are as far apart at mid-height as the tab is
// wide; the top corners are big and round. At the foot each side turns out
// in a round corner, which is the panel's own corner there (17pt along by 15
// up, the one corner mirrored at the two feet), onto the panel's bottom
// edge. That edge is 5pt above the bar's (3.1pt in his picture; raised on
// 15 Dec 2026 at his word, see THE STRIP IS AS DEEP AS THE BAND IS WIDE):
// under it, all along the bar, a strip of the floor shows, shaded, and
// darkest beside each foot. The feet were first
// drawn sweeping right out through the bar's bottom edge, which is how the
// picture reads at a glance; enlarged, each is a tight corner with that
// strip running on under it, and the long sweep left a pale streak there.
// The last tab has no room to come down again after it: there the pocket's
// left side is one long S and the panel is left as a rim along the top and
// round the bar's right end, narrowing to nothing at about five o'clock (as
// 12 Dec, "Modify the design to this when the flow icon is indicated").
// On a change of tab the pocket glides to the new one, eased, a frame at a
// time (iOS Safari cannot animate a path's shape from CSS), and turns from
// the one shape into the other as it nears the last tab. With no tab open (a
// page from More, or the More sheet) there is no pocket: a plain pillow.
//
// DRAWN ON A CANVAS, NOT AS CSS SHADOWS OR AN SVG FILTER. The pocket is not
// a box, so box-shadow cannot follow it. An SVG filter can, and the groove
// was one until 15 Dec: it was worked out again on every frame of the glide,
// which juddered on Martin's iPhone, and iOS left its old pixels behind as
// it moved ("There appears a short straight line for a few seconds and
// disappears while moving between icons"). A canvas is wiped and drawn again
// each frame, so nothing can be left behind, and its soft edges are the
// canvas's own shadows, which the phone draws quickly. It also takes no part
// in the light theme's rule that strips every CSS shadow and filter.
// Every soft edge here is the shadow of a shape that is itself kept off the
// canvas (moved FAR to the left, its shadow moved FAR back): the shadow
// alone, cut (clip) to the part of the bar it belongs on. Drawing the shape
// where it stands and cutting it away left a dark hairline along the cut.
// The canvas only ever adds black or white at some strength over the bar's
// own colour (bg-card), so it needs no colours from the theme and follows
// whatever colour the bar is; the two themes differ in the strengths, and
// in the light theme's shade being a cool grey instead of black.
type Relief = {
  shade: string; lit: string;      // "r,g,b" of the shadows and of the lights
  glow: number;                    // the pale haze on the page, above and left of the bar
  drop: number; dropPanel: number; // the bar's shadow on the page; and how much more of it the panel casts
  tint: number;                    // the panel, a shade lighter than the pocket's floor
  hi: number; hiWide: number;      // the panel's bright top and left edge: the crisp line, and the glow under it
  lip: number;                     // its shaded bottom and right
  rim: number;                     // the glow on the panel all round the pocket (widest down its left)
  edge: number; glint: number;     // the fine bright line on the pocket's very edge; the extra at its upper left
  crease: number; corner: number;  // the dip beyond the right wall; the light on the panel's corners at the pocket's feet
  strip: number; lipIn: number;    // the shade on the strip under the panel; the panel's own shade towards it
  footShade: number;               // the strip's shade beside each foot: as dark as the panel's shadow on the wall's band where it lies down into the strip
  pool: number;                    // the page under the bar, darkest under each foot
  rimNear: number;                 // the glow tight against the pocket's edge
  hiLeft: number;                  // more of the bright edge where the bar faces the light, at its left end
  wall: number; wallLit: number;   // the lit right wall; and how much light is on it, on a tab's pocket
  under: number; beside: number; far: number; // the shadow on the floor: under the top, beside the left wall, and its long faint end
  band: number; bandShade: number; // the wall in shade (top and left): the light at its foot, and the dark up against the edge
};
const RELIEF: { dark: Relief; light: Relief } = {
  dark: { shade: '0,0,0', lit: '255,255,255', glow: 0.08, drop: 0.34, dropPanel: 0.2, tint: 0.02, hi: 0.14, hiWide: 0.14, lip: 0.3, rim: 0.11, edge: 0.03, glint: 0.05, crease: 0.45, corner: 0.09, strip: 0.1, lipIn: 0.25, rimNear: 0.06, footShade: 0.47, pool: 0.33, hiLeft: 0.05, wall: 1, wallLit: 0.08, under: 0.27, beside: 0.3, far: 0.08, band: 0.045, bandShade: 1 },
  light: { shade: '120,135,160', lit: '255,255,255', glow: 0.8, drop: 0.5, dropPanel: 0.3, tint: 0.35, hi: 0.6, hiWide: 0.6, lip: 0.3, rim: 0.6, edge: 0.6, glint: 0.4, crease: 0.25, corner: 0.4, strip: 0.15, lipIn: 0.2, rimNear: 0.4, footShade: 0.5, pool: 0.22, hiLeft: 0.3, wall: 6, wallLit: 0.065, under: 0.32, beside: 0.32, far: 0.1, band: 0.3, bandShade: 0.6 },
};
// THE STRIP IS AS DEEP AS THE BAND IS WIDE (15 Dec 2026). The panel's bottom
// edge, as a share of the bar's height: 5pt above the bar's own. It was 3.1pt
// above it, traced from his picture. Martin, on his phone, with the two lines
// that run round the right foot drawn over in red (the panel's edge, and the
// far line of the wall's band 5pt outside it): "Can you just move the 2
// parallel line running slightly upwards. Just 1 or 2 points up", and "The
// bottom line also do not merge with the bottom edge of the bar smoothly".
// The second follows from the first. The band's far line runs 5pt outside the
// panel's edge all the way round the foot; with only 3.1pt under the panel
// there was no room for it, so the bar's bottom cut it off 9pt short of where
// the corner ends, at 24 degrees: a kink where the two met. With 5pt under the
// panel the far line comes round level exactly on the bar's bottom edge and
// simply becomes it, and both lines stand 1.9pt higher.
const PANEL_BOT = 67 / 72;
function BottomBarRelief({ barRef, activeKey }: { barRef: React.RefObject<HTMLDivElement | null>; activeKey: string | null }) {
  // The bar's size, and the room round it the canvas may draw in: the bar's
  // shadow and haze lie on the page outside it. To the sides that is the
  // card gutter (never past the screen's edge, which a fixed bar must not
  // widen); below, down to the screen's foot.
  const [size, setSize] = useState({ w: 0, h: 0, mx: 0, mb: 0 });
  const span = useRef<{ a: number; b: number } | null>(null);
  const [shape, setShape] = useState<{ a: number; b: number } | null>(null);
  // The last tab's place, for how far the pocket has gone into the last
  // tab's own shape (see ONE SHAPE ALL THE WAY, below).
  const [lastSpan, setLastSpan] = useState<{ a: number; b: number; w: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  // a second canvas, never shown, that the lit wall's shade is drawn on first (see THE LIT WALL)
  const aside = useRef<HTMLCanvasElement | null>(null);
  // (the two canvases the feet's softening is made on: see THE CORNERS AT THE FEET ARE AS SOFT)
  const softRef = useRef<HTMLCanvasElement | null>(null), smallRef = useRef<HTMLCanvasElement | null>(null);
  // Which theme's strengths. The theme is a class on <html>, changed from
  // Settings without this component hearing of it any other way.
  const [light, setLight] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('light'));
  useEffect(() => {
    const root = document.documentElement;
    const mo = new MutationObserver(() => setLight(root.classList.contains('light')));
    mo.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  useEffect(() => {
    const bar = barRef.current; if (!bar) return;
    let raf = 0;
    const measure = () => {
      const r = bar.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      setSize({ w: r.width, h: r.height, mx: Math.max(0, Math.min(26, r.left, vw - r.right)), mb: Math.max(0, Math.min(26, window.innerHeight - r.bottom)) });
      const all = bar.querySelectorAll('[data-bottom-tab]');
      const lt = all.length ? (all[all.length - 1] as HTMLElement).getBoundingClientRect() : null;
      setLastSpan(lt ? { a: lt.left - r.left, b: lt.right - r.left, w: lt.width } : null);
      const tab = activeKey ? bar.querySelector(`[data-bottom-tab="${CSS.escape(activeKey)}"]`) as HTMLElement | null : null;
      const to = tab ? (() => { const t = tab.getBoundingClientRect(); return { a: t.left - r.left, b: t.right - r.left }; })() : null;
      const from = span.current;
      cancelAnimationFrame(raf);
      if (!to || !from || (Math.abs(from.a - to.a) < 0.5 && Math.abs(from.b - to.b) < 0.5)) { span.current = to; setShape(to); return; }
      // SMOOTH (15 Dec 2026; Martin, with a recording of the groove: "there
      // is no smoothness in animations"). 380ms, eased in as well as out: an
      // ease-out alone sets off at full speed, so the first frame after the
      // tap is already a big jump.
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
    window.addEventListener('resize', measure);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('resize', measure); };
  }, [barRef, activeKey]);
  const { w, h, mx, mb } = size;
  const MT = 16;                                         // room above the bar, for the haze
  // THE SHAPES, as SVG paths (the canvas takes one as it is). Sizes are in
  // proportion to the bar's height, 72pt on his phone and in his picture,
  // so a taller or shorter bar keeps the picture's shape.
  //   low     everything that is not the panel: the pocket, and the strip
  //           under the panel along the bar's bottom
  //   dome    the pocket alone, closed off under the bar
  //   edge    the pocket's edge, the line itself, from foot to foot
  //   right   the pocket's right-hand half, closed off under the bar
  //   glow    the pocket as the panel's bright rim is cast from it (see THE
  //           GLOW AT THE RIGHT FOOT)
  let low = '', dome = '', edge = '', right = '', mouth = '', glow = '';
  // where the right foot lands (the panel's corner beside it catches the
  // light), the upper left corner (the brightest of the edge), the pocket's
  // middle, and how far it has turned into the last tab's shape
  let footR = [0, 0], glintAt = [0, 0], centre = 0, turned = 0;
  // ...where the right wall stops standing straight and begins to bend round the foot...
  let wallR = [0, 0];
  // ...and where the pocket begins and ends along the bar's bottom
  let endL = 0, endR = 0;
  // where the left wall's line meets the panel's bottom edge (the left foot's corner sweeps out from here to endL)
  let wallL = 0;
  if (w && h) {
    const f = (n: number) => n.toFixed(2);
    const u = h / 72;
    // The pocket's top is 5.8pt inside the bar's. The panel's bottom edge is
    // 5pt above the bar's (see THE STRIP IS AS DEEP AS THE BAND IS WIDE): the
    // strip under it is the floor again, and at each end of the bar it
    // narrows to nothing round the bar's corner.
    const top = h * 0.08, bot = h * PANEL_BOT, mid = h / 2;
    const startX = h / 2, endX = w - h / 2, rr = mid - top;
    const k = 0.5523;                                    // circle-ish cubic corners
    type Pt = number[];
    type Seg = { p1: Pt; c1: Pt; c2: Pt; p2: Pt };
    // a rounded corner at c, coming in from a and leaving towards b: the
    // curve begins rIn before c on the way in and ends rOut after it
    const corner = (a: Pt, c: Pt, b: Pt, rIn: number, rOut = rIn): Seg => {
      const un = (p: Pt, q: Pt) => { const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1; return [dx / L, dy / L]; };
      const ui = un(c, a), uo = un(c, b);
      const p1 = [c[0] + ui[0] * rIn, c[1] + ui[1] * rIn], p2 = [c[0] + uo[0] * rOut, c[1] + uo[1] * rOut];
      return { p1, c1: [p1[0] - ui[0] * rIn * k, p1[1] - ui[1] * rIn * k], c2: [p2[0] - uo[0] * rOut * k, p2[1] - uo[1] * rOut * k], p2 };
    };
    const still = (p: Pt): Seg => ({ p1: p, c1: p, c2: p, p2: p });
    const at = (g: Seg, t: number): Pt => { const v = 1 - t; return [0, 1].map((n) => v * v * v * g.p1[n] + 3 * v * v * t * g.c1[n] + 3 * v * t * t * g.c2[n] + t * t * t * g.p2[n]); };
    const P = (p: Pt) => `${f(p[0])} ${f(p[1])}`;
    const seg = (g: Seg) => ` L ${P(g.p1)} C ${P(g.c1)} ${P(g.c2)} ${P(g.p2)}`;
    const Ls = (pts: Pt[]) => pts.map((p) => ` L ${P(p)}`).join('');
    const ease = (t: number) => t * t * (3 - 2 * t);
    const below = h + 12;                                // well under the bar, where a shape is closed off
    const DEG = Math.PI / 180;
    // The strip's left end: round the bar's corner from about eight o'clock
    // to the bottom, widening from nothing to its full height.
    const capL: Pt[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, a = (148 - 58 * t) * DEG, r = mid - (h - bot) * ease(t);
      capL.push([startX + r * Math.cos(a), mid + r * Math.sin(a)]);
    }
    // ...and its right end, or the end of the last tab's rim: from `e`, on
    // round the bar's corner by `turn`, moving out to the bar's own edge
    // (eased at both ends), so it ends in a point, not a cut.
    const tailFrom = (e: Pt, turn: number): Pt[] => {
      const r0 = Math.hypot(e[0] - endX, e[1] - mid), a0 = Math.atan2(e[1] - mid, e[0] - endX), out: Pt[] = [];
      for (let i = 1; i <= 24; i++) {
        const t = i / 24, r = r0 + (h / 2 - r0) * ease(t), a = a0 + turn * t;
        out.push([endX + r * Math.cos(a), mid + r * Math.sin(a)]);
      }
      return out;
    };
    const close = (first: Pt, last: Pt) => ` L ${f(last[0])} ${f(below)} L ${f(first[0])} ${f(below)} Z`;
    const head = `M ${P(capL[0])}` + Ls(capL.slice(1));
    if (!shape) {
      // no tab open: the strip alone, end to end
      const tail = tailFrom([endX, bot], -58 * DEG);
      low = head + ` L ${f(endX)} ${f(bot)}` + Ls(tail) + close(capL[0], tail[tail.length - 1]);
    } else {
      // THE DOME. As wide at mid-height as the tab (0.96 of it: his
      // picture's 62pt on a 64.5pt tab), each side one straight lean (0.18pt
      // across for each pt down) between a big round top corner and the
      // foot, where the panel ends in a round corner of its own: it leaves
      // the side 15pt up and meets the panel's bottom edge 17pt along, and
      // the two feet are that one corner, mirrored (see THE TWO FEET).
      const c = (shape.a + shape.b) / 2, tabW = shape.b - shape.a, half = tabW * 0.48;
      const LEAN = 0.182;
      // THE TWO FEET ARE ONE CORNER, MIRRORED (15 Dec 2026). Martin, with
      // both feet circled on his screen: "Why can't you match the left curve
      // with the right one. The right curve below still does not look good
      // to me." They had been drawn as two different corners, on the reading
      // that they are not alike in his picture: the left 17 along by 15 up,
      // and the right first a tight 13 by 9 and then (when he marked it as
      // not matching) a round 19 by 19, picked by eye at his phone's size.
      // That reading was wrong. Traced on his picture at 6 dots to the
      // point, the right foot laid over the left one mirrored about the
      // pocket's middle lies within a dot of it all the way round: the
      // panel's edge, the wall's far line 5pt outside it, and the strip
      // under the panel. Only the light differs (the left wall is in shade,
      // the right one lit). Our left foot already lay within 0.6pt of his;
      // the right one, at 19 by 19, left the wall 4pt higher and landed 2pt
      // further out, and what made it look wrong low down was less the
      // corner than what was drawn round it (see THE LIT WALL, below). So
      // the right foot is now the left one's mirror, by construction.
      const dTop = half - LEAN * (mid - top), dFoot = half + LEAN * (bot - mid);
      const Ltop = [c - dTop, top], Lfoot = [c - dFoot, bot], Rtop = [c + dTop, top], Rfoot = [c + dFoot, bot];
      const rT = Math.min(16.6 * u, dTop * 0.98);
      // (the first tab's left foot has the More button beside it, and no
      // room to sweep as far: it stops short of the bar's round end)
      const k1 = corner([Lfoot[0] - 99, bot], Lfoot, Ltop, Math.max(6 * u, Math.min(17 * u, Lfoot[0] - startX)), 15 * u), k2 = corner(Lfoot, Ltop, Rtop, rT);
      const k3 = corner(Ltop, Rtop, Rfoot, rT), k4 = corner(Rtop, Rfoot, [Rfoot[0] + 99, bot], 15 * u, 17 * u);
      // THE LAST TAB (12 Dec 2026; "Modify the design to this when the flow
      // icon is indicated. Match it exactly with this image"): one smooth S
      // from the bottom to the top, its middle standing at the tab's left
      // edge (a single cubic, flat at both ends, its handles 55% of its
      // span, so it bends all the way with no straight stretch: Martin had
      // circled an earlier one as "straight line joined by curved on the
      // either sides"), then along the top, a quarter of the way round the
      // bar's end to three o'clock, and on round it 75 degrees more as the
      // rim narrows to nothing.
      const Hl = bot - top;
      const midX = shape.a + tabW * 0.01, lean = Hl * 0.44;
      const x0 = midX - lean / 2 - Hl * 0.3, x1 = midX + lean / 2 + Hl * 0.32, d = (x1 - x0) * 0.55;
      const sCurve: Seg = { p1: [x0, bot], c1: [x0 + d, bot], c2: [x1 - d, top], p2: [x1, top] };
      // ONE SHAPE ALL THE WAY (15 Dec 2026; Martin, with a recording of the
      // bar: "There appears a short straight line for a few seconds and
      // disappears while moving between icons"). The last tab's shape was
      // once taken the moment that tab was tapped, while the shape was
      // still gliding from the tab before, so for the whole glide a run lay
      // along the bar's top from wherever it was to the end. It turns from
      // the one shape to the other as it goes, by how far it has gone into
      // the last tab (q: none until it is a tab's width away, all of it
      // there, eased). Each shape is drawn exactly as it is when it is not
      // being turned into the other; in between, each side is laid out as
      // points evenly spaced along its length in both shapes, and each
      // point is moved that far from the one to the other, so there is
      // only ever one edge.
      let q = 0;
      if (lastSpan && lastSpan.w > 0) {
        const t = Math.max(0, Math.min(1, 1 - Math.abs(c - (lastSpan.a + lastSpan.b) / 2) / lastSpan.w));
        q = ease(t);
      }
      const sample = (segs: Seg[]): Pt[] => { const pts: Pt[] = []; for (const g of segs) for (let i = 0; i <= 16; i++) pts.push(at(g, i / 16)); return pts; };
      const lengthOf = (pts: Pt[]) => { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return L; };
      // points evenly spaced along a line of points
      const even = (pts: Pt[], N: number): Pt[] => {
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
      const along = (segs: Seg[], N = 40): Pt[] => even(sample(segs), N);
      const mix = (A: Pt[], B: Pt[]) => A.map((p, i) => [p[0] + (B[i][0] - p[0]) * q, p[1] + (B[i][1] - p[1]) * q]);
      centre = c; turned = q;
      const g1 = at(k2, 0.5), g2 = at(sCurve, 0.82);
      glintAt = [g1[0] + (g2[0] - g1[0]) * q, g1[1] + (g2[1] - g1[1]) * q];
      footR = [k4.p2[0], bot]; wallR = k4.p1;
      // THE DIP BEYOND THE RIGHT WALL IS CAST BY THE WALL WHERE IT STANDS
      // UPRIGHT, NOT BY THE FOOT. In his picture the Home panel dips a shade
      // against the wall and the dip is gone by four fifths of the way
      // down: round the foot the panel's corner is plain, lit face. Cast by
      // the whole right half of the pocket it followed the foot round as a
      // dark crescent on the panel's corner, 2pt wide, which his picture
      // does not have. So what casts it stops where the wall leaves the
      // straight (15pt above the panel's bottom edge) and its shadow dies
      // away below that (all of the side again for the last tab's rim,
      // which has no foot: the cut moves down as it turns).
      const cut0 = bot - 14.9 * u, cutY = cut0 + (below - cut0) * q;
      // THE PAGE UNDER THE BAR IS LIGHTER UNDER THE POCKET'S MOUTH ONLY.
      // The panel casts a share of the bar's shadow on the page and the
      // pocket does not, so that share is taken away under the pocket. It
      // was taken away under the whole pocket, feet and all, 108pt wide at
      // the bar's bottom: in his picture the lighter stretch is 66pt wide,
      // the width between the walls, and the page under each foot is the
      // darkest of all. So what it is taken away under is the pocket with
      // its walls carried straight down to the panel's bottom edge, no
      // feet, drawn nine tenths as wide.
      const sq = (p: Pt): Pt => [c + (p[0] - c) * 0.9, p[1]];
      mouth = `M ${f(sq(Lfoot)[0])} ${f(below)} L ${P(sq(Lfoot))} L ${P(sq(k2.p1))} C ${P(sq(k2.c1))} ${P(sq(k2.c2))} ${P(sq(k2.p2))} L ${P(sq(k3.p1))} C ${P(sq(k3.c1))} ${P(sq(k3.c2))} ${P(sq(k3.p2))} L ${P(sq(Rfoot))} L ${f(sq(Rfoot)[0])} ${f(below)} Z`;
      if (q < 0.001) {
        const first = k1.p1, last = k4.p2;
        const body = ` C ${P(k1.c1)} ${P(k1.c2)} ${P(k1.p2)}` + seg(k2) + seg(k3) + seg(k4);
        const tail = tailFrom([endX, bot], -58 * DEG);
        low = head + ` L ${P(first)}` + body + ` L ${f(endX)} ${f(bot)}` + Ls(tail) + close(capL[0], tail[tail.length - 1]);
        edge = `M ${P(first)}` + body;
        dome = edge + close(first, last);
        endL = first[0]; endR = last[0]; wallL = Lfoot[0];
        right = `M ${f(k3.p1[0])} ${f(cutY)} L ${P(k3.p1)} C ${P(k3.c1)} ${P(k3.c2)} ${P(k3.p2)} L ${f(Rtop[0] + LEAN * (cutY - top))} ${f(cutY)} Z`;
        glow = `M ${P(first)} C ${P(k1.c1)} ${P(k1.c2)} ${P(k1.p2)}` + seg(k2) + seg(k3) + ` L ${f(Rtop[0] + LEAN * (cutY - top))} ${f(cutY)} L ${f(c)} ${f(cutY)} L ${f(c)} ${f(below)} L ${f(first[0])} ${f(below)} Z`;
      } else {
        // the left side: the dome's two bends, the S, or between them
        const side = q > 0.999 ? sample([sCurve]) : mix(along([k1, k2]), along([sCurve]));
        const first = side[0];
        // the top, as far as the dome's right corner begins (or where the
        // side lands on it, if that is further on)
        const j = [Math.max(k3.p1[0], side[side.length - 1][0]), top];
        // the right side. The dome's comes down its corner to the panel's
        // bottom edge and runs on along it to the bar's round end; the last
        // tab's runs along the top and a quarter of the way round the end,
        // to three o'clock. Then the end itself, which the two take
        // opposite ways round: by as much of each as the pocket has turned.
        const line = (a: Pt, b: Pt): Seg => ({ p1: a, c1: [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3], c2: [a[0] + (b[0] - a[0]) * 2 / 3, a[1] + (b[1] - a[1]) * 2 / 3], p2: b });
        const arc: Seg = { p1: [endX, top], c1: [endX + rr * k, top], c2: [endX + rr, mid - rr * k], p2: [endX + rr, mid] };
        const runEnd = [Math.max(endX, k4.p2[0]), bot];
        let all: Pt[], footAlong: number;
        if (q > 0.999) {
          const pts = along([line(j, [endX, top]), arc], 56);
          all = pts.concat(tailFrom(pts[55], 75 * DEG)); footAlong = 0;
        } else {
          // ONE LINE OUT TO THE BAR'S EDGE, WHICHEVER WAY ROUND (15 Dec
          // 2026). The two shapes take the bar's round end opposite ways:
          // the dome's strip comes along the bottom and up round the
          // corner, the last tab's rim comes over the top and down round
          // it. Each drawn from where the side had got to, by as much of
          // its own turn as the pocket had turned, they met half way as a
          // line standing straight out from the side: a small hook at the
          // bar's right end for a frame or two of the glide. So in between
          // the side is carried on the way it is already heading, in one
          // bend, to the place on the bar's edge between where the two end,
          // and it meets that edge the way each does, by as much of each.
          const sideA = sample([still(j), k3, k4, line(k4.p2, runEnd)]);
          const main = mix(even(sideA, 72), along([line(j, [endX, top]), arc], 72));
          const e = main[71], e0 = main[69];
          const dl = Math.hypot(e[0] - e0[0], e[1] - e0[1]) || 1, d = [(e[0] - e0[0]) / dl, (e[1] - e0[1]) / dl];
          const aT = (32 + 43 * q) * DEG, T = [endX + (h / 2) * Math.cos(aT), mid + (h / 2) * Math.sin(aT)];
          const tx = (1 - 2 * q) * Math.sin(aT) + Math.sin(Math.PI * q) * Math.cos(aT), ty = -(1 - 2 * q) * Math.cos(aT) + Math.sin(Math.PI * q) * Math.sin(aT);
          const tl = Math.hypot(tx, ty) || 1, reach = Math.hypot(T[0] - e[0], T[1] - e[1]) / 3;
          const bend: Seg = { p1: e, c1: [e[0] + d[0] * reach, e[1] + d[1] * reach], c2: [T[0] - (tx / tl) * reach, T[1] - (ty / tl) * reach], p2: T };
          all = main.concat(sample([bend]).slice(1));
          footAlong = (lengthOf(sample([k3, k4])) / (lengthOf(sideA) || 1)) * 71 / (all.length - 1);
        }
        low = head + ` L ${P(first)}` + Ls(side.slice(1)) + ` L ${P(j)}` + Ls(all) + close(capL[0], all[all.length - 1]);
        // THE POCKET ENDS WHERE THE DOME'S FOOT WAS, MOVING ON TO THE RIM'S
        // POINT. For the dome the pocket stops at its right foot and the
        // strip runs on from there; for the last tab it is everything to
        // the rim's point. So that the light and shade round the pocket do
        // not jump along the strip the moment the turning starts, the
        // pocket's end moves along the edge from the one to the other (and
        // is there by a third of the turn: while it is on its way the
        // shadow ends square at it, which shows least down in the strip).
        const footIdx = Math.round((all.length - 1) * footAlong);
        const endIdx = Math.round(footIdx + (all.length - 1 - footIdx) * Math.min(1, q * 3));
        const part = all.slice(0, endIdx + 1), last = part[part.length - 1];
        // (the edge's own lines are drawn all the way to the bar's edge;
        // cut off where the pocket ends, each showed its square end there
        // while the pocket was turning)
        // (...and they begin 6pt before the foot, along the panel's bottom
        // edge. This side is a run of short straight pieces, and the first
        // of them already climbs 6 degrees, so a line begun AT the foot
        // has its square end tilted by as much: 5pt under the edge that
        // left a sliver half a point wide with no band in it, a dark tick
        // standing at the last tab's foot. Begun before the foot, the end
        // lies outside the pocket, where none of these lines is drawn.)
        edge = `M ${f(first[0] - 6 * u)} ${f(first[1])} L ${P(first)}` + Ls(side.slice(1)) + ` L ${P(j)}` + Ls(all);
        dome = `M ${P(first)}` + Ls(side.slice(1)) + ` L ${P(j)}` + Ls(part) + close(first, last);
        // (as far from the foot's end as on a tab's pocket, so the glow keeps its place on the last tab's foot)
        endL = first[0]; endR = last[0]; wallL = first[0] + (Lfoot[0] - k1.p1[0]);
        const upper: Pt[] = [];
        for (let i = 0; i < part.length; i++) {
          const p = part[i];
          if (p[1] > cutY) { if (i > 0) { const o = part[i - 1], r = (cutY - o[1]) / ((p[1] - o[1]) || 1); upper.push([o[0] + (p[0] - o[0]) * r, cutY]); } break; }
          upper.push(p);
        }
        const lastU = upper.length ? upper[upper.length - 1] : j;
        right = `M ${f(j[0])} ${f(cutY)} L ${P(j)}` + Ls(upper) + ` L ${f(lastU[0])} ${f(cutY)} Z`;
        glow = `M ${P(first)}` + Ls(side.slice(1)) + ` L ${P(j)}` + Ls(upper) + ` L ${f(lastU[0])} ${f(cutY)} L ${f(c)} ${f(cutY)} L ${f(c)} ${f(below)} L ${f(first[0])} ${f(below)} Z`;
      }
    }
  }
  // THE DRAWING. Lengths are in points; the canvas has the screen's own
  // dots (up to 3 to the point), so a shadow's offset and blur, which a
  // canvas takes in its own dots whatever its scale, are multiplied up.
  const pal = light ? RELIEF.light : RELIEF.dark;
  useEffect(() => {
    const cv = canvas.current; if (!cv || !w || !h) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.round((w + 2 * mx) * dpr), H = Math.round((h + MT + mb) * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'); if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.setTransform(dpr, 0, 0, dpr, mx * dpr, MT * dpr);
    const u = h / 72;                                    // his picture's point, on this bar
    const pillD = `M ${h / 2} 0 L ${w - h / 2} 0 A ${h / 2} ${h / 2} 0 0 1 ${w - h / 2} ${h} L ${h / 2} ${h} A ${h / 2} ${h / 2} 0 0 1 ${h / 2} 0 Z`;
    const allD = `M -200 -200 H ${w + 200} V ${h + 200} H -200 Z `;
    const pill = new Path2D(pillD), outside = new Path2D(allD + pillD);
    const lowP = new Path2D(low), notLow = new Path2D(allD + low);
    const domeP = dome ? new Path2D(dome) : null, notDome = new Path2D(allD + dome);
    const edgeP = edge ? new Path2D(edge) : null, rightP = right ? new Path2D(right) : null, mouthP = mouth ? new Path2D(mouth) : null, glowP = glow ? new Path2D(glow) : domeP;
    // everything from the panel's bottom edge down, which its lower edge is shaded against
    const bot = h * PANEL_BOT, under = new Path2D(`M -200 ${bot} H ${w + 200} V ${h + 200} H -200 Z`);
    const FAR = 4096;
    // the shadow of `caster` alone, in a colour at a strength, moved (ox, oy) and blurred
    const cast = (caster: Path2D, rule: CanvasFillRule, rgb: string, a: number, ox: number, oy: number, blur: number, op: GlobalCompositeOperation = 'source-over') => {
      if (a <= 0) return;
      g.save();
      g.globalCompositeOperation = op;
      g.shadowColor = `rgba(${rgb},${a})`; g.shadowBlur = blur * u * dpr;
      g.shadowOffsetX = ox * u * dpr + FAR; g.shadowOffsetY = oy * u * dpr;
      g.translate(-FAR / dpr, 0);
      g.fillStyle = '#000'; g.fill(caster, rule);
      g.restore();
    };
    const rgba = (rgb: string, a: number) => `rgba(${rgb},${Math.max(0, Math.min(1, a))})`;
    // a line along the pocket's edge, `wide` to each side of it (the cut
    // keeps the side wanted), in a paint at a strength
    // (`on`: the canvas it is drawn on, for THE RIM'S END DIES AWAY below)
    const line = (wide: number, paint: string | CanvasGradient, a: number, on: CanvasRenderingContext2D = g) => {
      if (!edgeP || a <= 0) return;
      on.save(); on.globalAlpha = Math.min(1, a); on.lineWidth = 2 * wide * u; on.lineJoin = 'round'; on.lineCap = 'butt';
      on.strokeStyle = paint; on.stroke(edgeP); on.restore();
    };
    // a paint that fades along a line from one strength to another
    const fade = (rgb: string, x1: number, y1: number, x2: number, y2: number, stops: [number, number][], on: CanvasRenderingContext2D = g) => {
      const gr = on.createLinearGradient(x1, y1, x2, y2);
      for (const [o, a] of stops) gr.addColorStop(o, rgba(rgb, a));
      return gr;
    };
    // a soft round patch of a colour, strongest at (x, y) and gone r away, squashed to `flat` of its height
    const patch = (rgb: string, a: number, x: number, y: number, r: number, flat: number) => {
      if (a <= 0) return;
      g.save(); g.translate(x, y); g.scale(1, flat);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
      gr.addColorStop(0, rgba(rgb, a)); gr.addColorStop(0.5, rgba(rgb, a * 0.42)); gr.addColorStop(1, rgba(rgb, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
      g.restore();
    };
    // ON THE PAGE, outside the bar: the haze above and to the left, and the
    // shadow below and to the right. Under the pocket the shadow is fainter,
    // as in his picture: the panel is not there to cast its share.
    g.save(); g.clip(outside, 'evenodd');
    cast(pill, 'nonzero', pal.lit, pal.glow, -5, -5, 10);
    cast(pill, 'nonzero', pal.shade, pal.drop, 3, 6, 12);
    cast(pill, 'nonzero', pal.shade, pal.dropPanel, 4, 8, 12);
    // ONE EVEN SHADOW UNDER THE WHOLE BAR (15 Dec 2026). Martin, with the page
    // under both of the pocket's feet marked: "Now I understood what's
    // bothering me. The shadow below where the curves meet the bottom bar has
    // a darker shadow on both sides. Make the shadow effect below the bar
    // evenly spread throughout the bar instead of a darker shadow in the
    // places marked." Two things made it uneven, both taken from his first
    // reference picture: the panel's share of the shadow was lifted off
    // under the pocket's mouth (so the page was lighter there), and a pool
    // of shade a third darker was laid on the page under each foot (THE
    // PAGE IS DARKEST UNDER EACH FOOT). Lighter in the middle and darker at
    // both sides of it is what read as two dark patches. Both are gone: the
    // bar casts the one shadow, the same from end to end, whichever tab is
    // open. (`pool` stays in the palettes at no cost; nothing reads it.)
    g.restore();
    // ON THE PANEL. A shade lighter than the floor. Its top and left edge
    // bright: a crisp line right on the edge and a glow that dies away over
    // 9pt under it (his picture: 32 brighter on the edge, 25 a point in, 14
    // at three, 5 at six). Its bottom and right edge shaded, darkening over
    // the last 5pt to the floor's own shade where it meets the strip.
    g.save(); g.clip(pill); g.clip(notLow, 'evenodd');
    g.fillStyle = rgba(pal.lit, pal.tint); g.fillRect(-10, -10, w + 20, h + 20);
    cast(outside, 'evenodd', pal.lit, pal.hi, 0.5, 0.5, 3);
    cast(outside, 'evenodd', pal.lit, pal.hiWide, 1, 1, 10);
    cast(outside, 'evenodd', pal.lit, pal.hiLeft, 2.5, 1.5, 5);
    cast(outside, 'evenodd', pal.shade, pal.lip, -2, -2.5, 7);
    cast(under, 'nonzero', pal.shade, pal.lipIn, 0, -1.5, 5);
    if (domeP) {
      // Round the pocket: a glow on the panel towards its edge, widest down
      // the left wall and over the top (the light is from the upper left)...
      //
      // THE GLOW AT THE RIGHT FOOT (15 Dec 2026; Martin, with the Home
      // panel's corner ringed on his picture and on the bar: "the shadow
      // glow position is different in my image and the actual bar in the
      // app"). This glow was cast from the whole pocket, its right foot
      // included, so it lay on the Home panel all the way round the bend:
      // 14 to 17 of 255 brighter than his picture there, a bright rim
      // hugging the corner and running up the wall. (The dip beyond the
      // wall used to hide it; since that dip stops where the wall leaves
      // the straight, it showed.) His picture has no light round the bend
      // at all: the panel is plain there, and the glow lies along its
      // BOTTOM edge instead, from 11pt before the corner ends to 12pt past
      // it. So the glow is cast from the pocket without the low right of
      // it (`glow`: cut where the dip's caster is cut, so the two die away
      // together), and the patch below, which is that glow along the
      // bottom edge, is put where his picture has it.
      if (glowP) {
        cast(glowP, 'nonzero', pal.lit, pal.rim, -3, -3, 9);
        cast(glowP, 'nonzero', pal.lit, pal.rimNear, -2.5, -2.5, 7);
      }
      // ...beyond the right wall the panel dips a shade, darkest against the
      // wall and level again 10pt on (the shadow of the upright part of the
      // pocket's right side alone, moved right: of the whole pocket it
      // would dull the bright edge over the top as well, and of the foot
      // too it would lie on the panel's corner as a dark crescent)...
      if (rightP) cast(rightP, 'nonzero', pal.shade, pal.crease, 5, 0.5, 9);
      // ...and below the dip, the next tab's corner at the pocket's right
      // foot catches the light again, along the panel's BOTTOM edge (see
      // THE GLOW AT THE RIGHT FOOT). In his picture, over the panel's face
      // (45 of 255): nothing a third of the way round the bend, 3 at half
      // way, 6, then 10 to 11 from three quarters of the way round to 4pt
      // past where the corner ends, 3 at 10pt past and gone by 16; and it
      // is brightest right against the edge, 5 of it left 4.5pt up and 1
      // to 2 at 8pt. So two patches: a wide soft one, and a low one lying
      // on the edge itself, which has to outdo the shade the panel's
      // bottom edge carries everywhere else. (Less of both as the pocket
      // turns into the last tab's, which has no right foot.)
      patch(pal.lit, pal.corner * 0.6 * (1 - turned), footR[0] - 2.3 * u, footR[1] - 1.5 * u, 21 * u, 0.44);
      patch(pal.lit, pal.corner * 0.35 * (1 - turned), footR[0] + 2 * u, footR[1] - 0.3 * u, 17 * u, 0.25);
      // THE GLOW AT THE LEFT FOOT (15 Dec 2026; Martin, after the right
      // foot's was moved: "Can you do the same way for the left curve as
      // well", and of this corner: "The glow is slightly off compared to my
      // image"). It was one wide soft patch centred in the bend (24pt
      // across, 13pt tall). Measured against his picture along lines
      // square to the edge, that lit the panel too far in from the bend
      // (5 to 11 of 255 too bright 5 to 8pt in, most three quarters of the
      // way round) and too little along the panel's bottom edge past the
      // corner's end (4 to 7 too dark right against the edge, from 4pt to
      // 12pt out). His glow hugs the bend: 30 brighter at the edge than
      // 8pt in, where ours rose 24 from a higher start; and it runs on
      // along the bottom edge for 14pt beyond the corner, brightest on the
      // edge and gone 5pt up. So, as at the right foot, two patches, fitted
      // to those measurements (what is left differs from his picture by 3
      // of 255 or less at every point measured, from 19pt up the wall to
      // 30pt out along the edge):
      // - a round one centred INSIDE the pocket, 4pt in from the wall's
      //   foot, so only its skirt falls on the panel: strongest on the
      //   edge half way round the bend and gone 6pt in;
      // - a low flat one lying on the panel's bottom edge, 9.5pt beyond
      //   the corner's end.
      patch(pal.lit, pal.corner * 1.25, wallL + 4 * u, bot, 17.4 * u, 0.97);
      patch(pal.lit, pal.corner * 0.49, endL - 9.5 * u, bot - 1 * u, 14.2 * u, 0.38);
      // The pocket's very edge is a fine bright line, at its brightest on
      // the upper left corner, which faces the light. Down the left it dies
      // out where the foot meets the panel's bottom edge. Down the right it
      // is gone three quarters of the way down. (Round the right foot's
      // bend a dark line was once drawn on the panel as well, for the dark
      // that shows there in his picture. That dark is not on the panel: it
      // is the foot of the wall's band, on the pocket's side of the edge,
      // the same at both feet, and the band below draws it.)
      const half = (leftSide: boolean, draw: () => void) => {
        g.save(); g.beginPath(); g.rect(leftSide ? -10 : centre, -10, leftSide ? centre + 10 : w + 20 - centre, h + 20); g.clip(); draw(); g.restore();
      };
      // (measured from the panel's bottom edge, so they keep their places on the feet)
      // (Both die out well above the foot, slowly at first, 15 Dec 2026:
      // Martin, with both feet ringed, "Make the top line a little smoother
      // like the remaining part of it which stretches along the bar. They
      // look very sharp at the moment". Down the left this line ran on to
      // 0.15pt above the panel's bottom edge, so round the foot's bend the
      // edge had a crisp bright rim that the edge along the bar, which has
      // none, did not; down the right it stopped 7pt up but still
      // abruptly. Now each is gone 9pt above the bottom edge, fading over
      // the 12pt before that, on an eased curve so there is no visible end.)
      const easeOut: [number, number][] = [[0, 1], [0.3, 0.8], [0.6, 0.4], [0.85, 0.12], [1, 0]];
      const fadeL = fade(pal.lit, 0, bot - 21 * u, 0, bot - 9 * u, easeOut);
      const fadeR = fade(pal.lit, 0, bot - 21 * u, 0, bot - 9 * u, easeOut);
      half(true, () => { line(1.3, fadeL, pal.edge * 0.6); line(0.7, fadeL, pal.edge * 0.4); });
      half(false, () => { line(1.3, fadeR, pal.edge * 0.6); line(0.7, fadeR, pal.edge * 0.4); });
      const glint = g.createRadialGradient(glintAt[0], glintAt[1], 0, glintAt[0], glintAt[1], 30 * u);
      glint.addColorStop(0, rgba(pal.lit, 1)); glint.addColorStop(1, rgba(pal.lit, 0));
      line(2.6, glint, pal.glint * 0.5); line(1.2, glint, pal.glint * 0.5);
    }
    g.restore();
    // BELOW THE PANEL. The strip along the bar's bottom is the floor, a
    // little shaded by the panel over it. On the pocket's floor, the
    // panel's shadow: long under the top, shorter beside the left wall, and
    // a faint last of it most of the way down. Against the pocket's edge,
    // all the way round, the wall shows as a band 5pt across: in shade over
    // the top and down the left (lighter than the shadow beyond it at its
    // foot and darkening up to the edge, as a curved wall would), lit down
    // the right, which faces the light.
    //
    // THE TWO FEET ARE DRAWN THE SAME WAY (15 Dec 2026; Martin, both feet
    // circled on his screen: "Why can't you match the left curve with the
    // right one. The right curve below still does not look good to me.").
    // In his picture each foot is the same thing, mirrored: the wall's band
    // keeps its 5pt all the way round the panel's corner, its far line
    // parallel to the panel's edge, until the bar's bottom cuts it off 10pt
    // short of where the corner ends; from there the band IS the strip
    // under the panel, dark against the panel and a shade lighter down to
    // the bar's bottom, and that fades into the plain strip over the next
    // 22pt. The left foot was drawn nearly so. The right was not, in three
    // ways, and each showed on his screen:
    //   - its lit wall was cut to "what lies within 5.5pt SIDEWAYS of the
    //     edge", so it thinned as the edge turned level (5.4pt, 3 at the
    //     bend, nothing at the landing) and was faded out by the panel's
    //     bottom edge: a band fanning out and dying in mid-air, its far
    //     line running into the panel's edge instead of beside it;
    //   - a dark line and a dark dip were drawn on the PANEL round the
    //     bend, where his picture has the dark on the pocket's side;
    //   - under the Home panel three straight lines were laid from inside
    //     the foot to the bar's end (dark, light, dark: v691, on the
    //     reading that his picture has such lines on the right only). They
    //     began where the panel's edge was still 2.5pt above them, so two
    //     dark lines forked there, and the light between them was faded in
    //     as sixteen slices whose joins showed as ticks on his phone.
    // Now both feet are one construction. The band is the pocket's edge
    // stroked 5pt wide and cut to the pocket, so it cannot thin. The right
    // one is the left one with the light on it: where the wall stands
    // upright the panel's shadow is taken off it and it is lit; round the
    // bend that light goes, evenly, and by the landing the band is the
    // same shaded band as the left foot's. Past each foot's end the same
    // strip runs on under the panel, mirrored.
    g.save(); g.clip(pill); g.clip(lowP);
    const BAND = [4.3, 3.6, 2.9, 2.2, 1.5, 0.8];          // the band's shade, laid on in layers that narrow towards the edge
    const BAND_LIFT = light ? 0.12 : 0.025;               // see THE BAND ROUND THE FEET AS LIGHT AS THE STRIP
    const nu = 1 - turned;                                // how much of a foot there is: none of the right one for the last tab
    {
      // The strip's shade belongs under the PANEL. It lay across the
      // pocket's mouth as well, where in his picture the floor is one
      // shade right down to the bar's bottom (kept there for the last tab,
      // whose pocket was drawn with it).
      const stripPaint = fade(pal.shade, 0, bot - 1.2 * u, 0, bot + 1.2 * u, [[0, 0], [1, pal.strip]]);
      g.save(); if (domeP) g.clip(notDome, 'evenodd');
      g.fillStyle = stripPaint; g.fillRect(-10, bot - 1.2 * u, w + 20, h);
      if (domeP) {
        // Past each foot's end the wall's band runs on as the strip under
        // the panel: the panel's shadow on it (`footShade`, which is what
        // the three shadows on the pocket's floor come to where the band
        // lies down, so there is no step where the pocket ends), the
        // band's own light, and its shade against the panel's edge. All of
        // it comes in over 22pt, slowly and then quickly, as his picture's
        // strip darkens towards a foot: 36, 35, 34, 31, 29 of 255 at 21,
        // 14, 8, 4 and 1pt from it.
        // (Each row of the strip is laid on as ONE layer, the colour and
        // strength those three come to together there, and the rows meet
        // on the screen's own dots. Laid on one over another, each fading
        // along the strip at a strength of a few parts in 255, the canvas
        // rounded every one of them to its own steps, in a slightly
        // different colour: the strip came out in blocks.)
        {
          const run = 22 * u;
          const over = (layers: [string, number][]): [string, number] => {
            let A = 0; const C = [0, 0, 0];
            for (const [rgb, a] of layers) { const c = rgb.split(',').map(Number); for (let i = 0; i < 3; i++) C[i] = c[i] * a + C[i] * (1 - a); A = a + A * (1 - a); }
            return [C.map((v) => Math.round(v / (A || 1))).join(','), A];
          };
          const snap = (y: number) => Math.round((y + MT) * dpr) / dpr - MT;
          // from and to, in points under the panel's bottom edge, and how many of the band's layers of shade lie there
          // (all six of them now, down to none: the strip is as deep as the band is wide)
          const rows: [number, number, number][] = [[-2, 0.8, 6], [0.8, 1.5, 5], [1.5, 2.2, 4], [2.2, 2.9, 3], [2.9, 3.6, 2], [3.6, 4.3, 1], [4.3, 9, 0]];
          // (The left foot is there in every shape, the last tab's S
          // included, so its strip is always drawn: that one foot had a
          // strip of its own, one flat shade 34pt long, which stood darker
          // than the band it ran into by 3 to 9 of 255 in its lower rows.
          // A step there showed the more once the strip was 5pt deep. The
          // S's foot lies a shade deeper in the panel's shadow than a
          // tab's, hence the little more of it as the pocket turns. The
          // right foot goes as the pocket turns into the last tab's, which
          // has none.)
          // THE PANEL'S BOTTOM EDGE RUNS ON TO THE ENDS OF THE BAR (15 Dec
          // 2026). Martin, with that edge traced in red from each foot out
          // to the bar's ends: "Why can't we continue this upper line
          // towards the ends of the bar and make it disappear at the
          // corners of the bar." The strip came in over the last 22pt
          // before a foot and was gone beyond that, so the edge above it
          // showed as a line only beside the pocket and stopped short in
          // the middle of the next tab. Now the strip lies under the panel
          // all the way: at `LINE` of its strength from where the bar's
          // round end begins, rising to full over the same last 22pt as
          // before, and fading to nothing over 24pt into each corner, where
          // the bar's own curve takes over.
          // AS SOFT BY THE FEET AS ALONG THE BAR (Martin, the same day, with
          // both feet ringed on the screenshot: "Make the top line a little
          // smoother like the remaining part of it which stretches along the
          // bar. They look very sharp at the moment compared to the extended
          // line"). The strip rose to full strength over the last 22pt
          // before each foot, so the edge was crisp and dark there and soft
          // further out. It keeps the soft strength right up to the foot,
          // where the band round the corner takes over (lifted to the same
          // shade in the light theme: see THE BAND ROUND THE FEET).
          const LINE = 0.6, ends = 18 * u;
          for (const [far, near, k] of [[Math.min(ends, endL - run), endL, 1 + 0.08 * turned], [Math.max(w - ends, endR + run), endR, nu]]) {
            if (k <= 0.001) continue;
            const len = Math.abs(near - far), r = run / len, t1 = Math.min(0.5, 24 * u / len), keep = r < 0.95;
            for (const [d0, d1, n] of rows) {
              const layers: [string, number][] = [[pal.shade, pal.footShade], [pal.lit, pal.band]];
              for (let i = 0; i < n; i++) layers.push([pal.shade, 0.05 * pal.bandShade]);
              const [rgb, A] = over(layers), y0 = snap(bot + d0 * u), y1 = snap(bot + d1 * u);
              g.fillStyle = fade(rgb, far, 0, near, 0, keep
                ? [[0, 0], [t1, LINE * A * k], [1, LINE * A * k]]
                : [[0, 0], [0.35, 0.27 * A * k], [0.65, 0.67 * A * k], [0.8, 0.93 * A * k], [0.95, A * k], [1, A * k]]);
              g.fillRect(Math.min(far, near), y0, len, y1 - y0);
            }
          }
        }
      }
      g.restore();
      if (domeP && turned > 0.001) { g.save(); g.clip(domeP); g.globalAlpha = turned; g.fillStyle = stripPaint; g.fillRect(-10, bot - 1.2 * u, w + 20, h); g.restore(); }
    }
    if (domeP) {
      g.clip(domeP);
      // The panel's shadow on the pocket's floor. (For the last tab the
      // low right of its pocket has a lighter one, as it was drawn. A
      // tab's right foot had the same lighter patch, cut off level at 0.86
      // of the bar's height: the cut showed as a step across the floor on
      // his screen, and his picture's floor there is as dark as on the
      // left. With the lit wall now taking the shadow off itself only as
      // far round the bend as it is lit, there is nothing to lighten.)
      const shadows = (k: number) => {
        cast(notLow, 'evenodd', pal.shade, pal.under * k, 0, 12, 10);
        cast(notLow, 'evenodd', pal.shade, pal.beside * k, 9, 9, 6);
        cast(notLow, 'evenodd', pal.shade, pal.far * k, 0, 22, 22);
      };
      if (turned < 0.001) shadows(1);
      else {
        const flareD = `M ${centre} ${bot - 7 * u} H ${w + 200} V ${h + 200} H ${centre} Z`;
        g.save(); g.clip(new Path2D(allD + flareD), 'evenodd'); shadows(1); g.restore();
        g.save(); g.clip(new Path2D(flareD)); shadows(1 - 0.4 * turned); g.restore();
      }
      // THE LIT WALL. Right of the pocket's middle the band faces the
      // light: by as much as it is lit, the shadow under it is taken away
      // first (so no shadow lies on the lit wall), then the light is laid
      // on, with a finer line on the wall's own top edge. It comes in
      // under the top corner, by height, as it always did. Round the foot
      // it goes out along the bend, measured from where the wall leaves
      // the straight to where the foot lands (so along the band, not down
      // the bar: a fade by height dims the band's far edge before its
      // near one and the band looks as if it narrows). In his picture the
      // band's far edge is 22 of 255 brighter than the left foot's on the
      // upright wall, then 16, 10 and 4 brighter at 25, 45 and 65 degrees
      // round the bend, and the same where it has landed: an even fall.
      // The two are drawn as an upper and a lower part that meet at a row
      // of the screen's own dots, where both are at full strength, so no
      // join shows.
      // (As the pocket turns into the last tab's, whose side is a rim
      // round the bar's end with no foot, all of this turns back into what
      // that rim was drawn with: 5.5pt, cut to within 5.5pt sideways of
      // the edge, fading by height.)
      const ySplit = Math.round((h * 0.6 + MT) * dpr) / dpr - MT;
      const mixv = (a: number, b: number) => a + (b - a) * turned;
      const upperFade = (rgb: string, k = 1, on: CanvasRenderingContext2D = g) => fade(rgb, 0, 0, 0, h, [[0.2, 0], [0.27, 0.1 * k], [0.34, 0.45 * k], [0.43, k], [1, k]], on);
      // Round the bend each strength is a smooth curve along the foot (many
      // stops: a fade that starts or ends at a corner shows there as a
      // line across the band), turning into the old fade's four steps by
      // height as the pocket turns into the last tab's.
      const ax = wallR[0], ay = mixv(wallR[1], bot - 17 * u), bx = mixv(footR[0], wallR[0]), by = bot;
      const OFFS = [0, 0.05, 0.12, 0.2, 0.28, 0.3376, 0.42, 0.5, 0.58, 0.6751, 0.74, 0.82, 0.8861, 0.94, 1];
      const stepsOf = (was: number[], o: number) => {
        const at = [0, 0.3376, 0.6751, 0.8861, 1];
        for (let i = 1; i < at.length; i++) if (o <= at[i]) return was[i - 1] + (was[i] - was[i - 1]) * ((o - at[i - 1]) / (at[i] - at[i - 1]));
        return was[was.length - 1];
      };
      const lowerFade = (rgb: string, now: (o: number) => number, was: number[] | null, on: CanvasRenderingContext2D = g) =>
        fade(rgb, ax, ay, bx, by, OFFS.map((o): [number, number] => [o, was ? mixv(now(o), stepsOf(was, o)) : now(o)]), on);
      const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };
      const goes = (o: number) => 1 - smooth(o);           // the light going out round the bend
      const wide = 5 + 0.5 * turned, litA = mixv(pal.wallLit, 0.065) * pal.wall * (1 - 0.5 * turned);   // (half of it on the last tab's thin rim)
      const partOf = (upper: boolean, draw: () => void, on: CanvasRenderingContext2D = g) => {
        on.save(); on.beginPath();
        if (upper) on.rect(centre, -10, w + 20 - centre, ySplit + 10); else on.rect(centre, ySplit, w + 20 - centre, h + 20 - ySplit);
        on.clip();
        if (turned > 0.001) { const shift = (5.5 + 40 * nu) * u; on.translate(-shift, 0); on.clip(notDome, 'evenodd'); on.translate(shift, 0); }
        draw(); on.restore();
      };
      partOf(true, () => {
        g.globalCompositeOperation = 'destination-out'; line(wide, upperFade('0,0,0'), 1);
        g.globalCompositeOperation = 'source-over'; line(wide, upperFade(pal.lit), litA);
        line(1.2, upperFade(pal.lit), 0.03 * pal.wall);   // and the wall's own top edge, a shade brighter
      });
      partOf(false, () => {
        g.globalCompositeOperation = 'destination-out'; line(wide, lowerFade('0,0,0', goes, [1, 1, 0.9, 0.6, 0]), 1);
        g.globalCompositeOperation = 'source-over'; line(wide, lowerFade(pal.lit, goes, [1, 0.9, 0.7, 0.4, 0]), litA);
        line(1.2, lowerFade(pal.lit, (o) => 1 - smooth(o / 0.4), [1, 0.9, 0.7, 0.4, 0]), 0.03 * pal.wall);
        // ...and as the light goes, the band in shade comes in under it: its light at the foot
        if (nu > 0.001) line(5, lowerFade(pal.lit, (o) => smooth(o), null), pal.band * nu);
      });
      // ...and its shade against the edge: under half of what the band in
      // shade has where the wall stands lit, all of it by half way round
      // the bend. That shade is six thin layers of a few parts in 255
      // each, and a strength that small cannot also be faded: the canvas
      // rounds each layer to whole steps of its own, and on the lit wall
      // they came out as a dotted line down the edge and as blocks of
      // odd colour round the bend. So the layers are drawn at full
      // strength on a canvas of their own, that whole drawing is let
      // through by as much as is wanted at each place, and the result is
      // laid on here.
      if (nu > 0.001 && edgeP) {
        const off = aside.current ?? (aside.current = document.createElement('canvas'));
        if (off.width !== W || off.height !== H) { off.width = W; off.height = H; }
        const o = off.getContext('2d');
        if (o) {
          o.setTransform(1, 0, 0, 1, 0, 0); o.clearRect(0, 0, W, H);
          o.setTransform(dpr, 0, 0, dpr, mx * dpr, MT * dpr);
          o.save(); o.clip(pill); o.clip(lowP); o.clip(domeP);
          o.beginPath(); o.rect(centre, -10, w + 20 - centre, h + 20); o.clip();
          o.lineJoin = 'round'; o.lineCap = 'butt'; o.strokeStyle = rgba(pal.shade, 0.05 * pal.bandShade);
          for (const wd of BAND) { o.lineWidth = 2 * wd * u; o.stroke(edgeP); }
          o.globalCompositeOperation = 'destination-in';
          partOf(true, () => { o.fillStyle = upperFade('0,0,0', 0.45, o); o.fillRect(-10, -10, w + 20, h + 20); }, o);
          partOf(false, () => { o.fillStyle = lowerFade('0,0,0', (t) => 0.45 + 0.55 * smooth(t / 0.5), null, o); o.fillRect(-10, -10, w + 20, h + 20); }, o);
          o.restore();
          g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = nu; g.drawImage(off, 0, 0); g.restore();
        }
      }
      // The band in shade, over the top and down the left (it stops short
      // of the right wall, which is lit: all of it only for the last tab's
      // pocket, whose top runs on to the bar's end).
      const reach = footR[0] - centre;
      const bandLit = fade(pal.lit, centre + reach * 0.2, 0, centre + reach * 0.55, 0, [[0, 1], [1, turned]]);
      const bandDark = fade(pal.shade, centre + reach * 0.2, 0, centre + reach * 0.55, 0, [[0, 1], [1, turned]]);
      // THE RIM'S END DIES AWAY (29 Dec 2026, from the CRM's copy of this bar). Martin, 28 Dec, with
      // the CRM's last tab open and the foot of the rim ringed in red: "Make the end of the curve
      // marked in red disappear (blend in) into the background of the bottom bar. Currently it
      // looks as if the end has stopped abruptly", and the next day: "Make the fix in the curve
      // for the bottom bar you did for the CRM app for the nifty app as well". The last tab's
      // pocket has for its right side a rim round the bar's end that narrows to a point at about
      // half past six. The rim narrows, but the wall's band inside it is a stroke 5pt wide with a
      // square end, so where the rim ran out the band stopped dead, a lighter stripe cut off
      // straight across the floor.
      // So for the last tab's shape the band (its light, its six layers of shade and the lift
      // below) is drawn on the spare canvas first and let through by a mask that turns with the
      // bar's round end: all of it until 50 degrees before the rim's point, none of it from 4
      // degrees before, eased, so it thins out over about 26pt of the bend and has no end to
      // see. On a canvas of its own for the reason THE LIT WALL's shade is: these layers are a
      // few parts in 255 each and cannot be faded one by one without coming out in blocks. By
      // as much as the pocket has turned into the last tab's (`turned`), so every other tab's
      // pocket is drawn exactly as before. Where a canvas has no conic gradient (Safari before
      // 16.1) the band is drawn straight on, as before.
      const tailOn = turned > 0.001 && typeof g.createConicGradient === 'function';
      const off2 = tailOn ? (aside.current ?? (aside.current = document.createElement('canvas'))) : null;
      if (off2 && (off2.width !== W || off2.height !== H)) { off2.width = W; off2.height = H; }
      const b = (off2 && off2.getContext('2d')) || g;
      if (b !== g) {
        b.setTransform(1, 0, 0, 1, 0, 0); b.globalCompositeOperation = 'source-over'; b.clearRect(0, 0, W, H);
        b.setTransform(dpr, 0, 0, dpr, mx * dpr, MT * dpr);
        b.save(); b.clip(pill); b.clip(lowP); b.clip(domeP);
      }
      line(5, bandLit, pal.band, b);
      for (const wd of BAND) line(wd, bandDark, 0.05 * pal.bandShade, b);
      // THE BAND ROUND THE FEET AS LIGHT AS THE STRIP ALONG THE BAR (light
      // theme, 15 Dec 2026). Martin, with both feet ringed: "In the light
      // version the shadow between the 2 lines in a bit darker near the
      // curves. So it does not blend in well with the rest of the bottom
      // bar." Measured: the strip along the bar is 201 to 203 of 255;
      // round each foot's bend the band, which carries the pocket's floor
      // shadows as well, came to 188 to 197. So in the light theme the
      // band's lower bend is lifted by that much: a light stroke along the
      // edge, inside the pocket, as wide as the band, coming in from 12pt
      // above the panel's bottom edge to all of it at the edge. The dark
      // theme had the same, by less (23 to 26 round the bend against 29 to
      // 31 along the bar), and is lifted by as much.
      {
        b.save(); b.beginPath(); b.rect(-10, bot - 12 * u, w + 20, h); b.clip();
        line(5, fade(pal.lit, 0, bot - 12 * u, 0, bot, [[0, 0], [0.5, 0.35], [0.85, 0.85], [1, 1]]), BAND_LIFT, b);
        b.restore();
      }
      if (b !== g) {
        // (the rim's point: 75 degrees past three o'clock for the last tab, and on its way there
        // from 32 while the pocket is still turning into it)
        const endA = turned > 0.999 ? 75 : 32 + 43 * turned, keep = (c: number) => 1 - turned * (1 - c);
        const cg = b.createConicGradient(0, w - h / 2, h / 2), at = (deg: number) => Math.max(0, Math.min(1, deg / 360));
        const stops: [number, number][] = [[0, 1], [at(endA - 50), 1], [at(endA - 38), 0.86], [at(endA - 26), 0.5], [at(endA - 14), 0.14], [at(endA - 4), 0], [at(endA + 25), 0], [at(endA + 45), 1], [1, 1]];
        for (const [o, c] of stops) cg.addColorStop(o, `rgba(0,0,0,${keep(c)})`);
        b.restore();
        b.globalCompositeOperation = 'destination-in'; b.fillStyle = cg; b.fillRect(-200, -200, w + 400, h + 400);
        b.globalCompositeOperation = 'source-over';
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(off2!, 0, 0); g.restore();
      }
    }
    g.restore();
    // THE CORNERS AT THE FEET ARE AS SOFT AS THE LINE ALONG THE BAR (15 Dec
    // 2026). Martin, with both of the pocket's feet ringed: "Make the top
    // line a little smoother like the remaining part of it which stretches
    // along the bar. They look very sharp at the moment compared to the
    // extended line". Along the bar the panel's bottom edge and the strip
    // under it are shades that fade into each other; round each foot's
    // bend the same edge is drawn by the wall's band, a stroke with crisp
    // sides, so the corners read as sharp drawn lines beside a soft one.
    // So each foot's lower bend is drawn again, blurred, over itself: the
    // canvas is copied down to a third of its size and back up (a blur
    // that Safari draws too, where a canvas filter is not to be had), and
    // that copy is let through by a soft round mask on the bend, all of it
    // at the middle and none 12pt out, so there is no edge to where the
    // softening stops. Nothing above the bend changes, nor the line out
    // along the bar.
    if (domeP) {
      const soft = softRef.current ?? (softRef.current = document.createElement('canvas'));
      const k = 3, sw = Math.max(1, Math.round(W / k)), sh = Math.max(1, Math.round(H / k));
      if (soft.width !== W || soft.height !== H) { soft.width = W; soft.height = H; }
      const small = smallRef.current ?? (smallRef.current = document.createElement('canvas'));
      if (small.width !== sw || small.height !== sh) { small.width = sw; small.height = sh; }
      const sc = small.getContext('2d'), so = soft.getContext('2d');
      if (sc && so) {
        sc.imageSmoothingEnabled = true; sc.clearRect(0, 0, sw, sh); sc.drawImage(cv, 0, 0, sw, sh);
        so.setTransform(1, 0, 0, 1, 0, 0); so.clearRect(0, 0, W, H);
        so.imageSmoothingEnabled = true; so.globalCompositeOperation = 'source-over'; so.drawImage(small, 0, 0, W, H);
        so.globalCompositeOperation = 'destination-in';
        so.setTransform(dpr, 0, 0, dpr, mx * dpr, MT * dpr);
        // (the left foot in every shape; the right one goes as the pocket turns into the last tab's, which has none)
        const feet: [number, number, number][] = [[endL + 3 * u, bot + 0.5 * u, 1]];
        if (nu > 0.001) feet.push([endR - 3 * u, bot + 0.5 * u, nu]);
        for (const [x, y, a] of feet) {
          const r = 12 * u, gr = so.createRadialGradient(x, y, 0, x, y, r);
          gr.addColorStop(0, `rgba(0,0,0,${a * 0.85})`); gr.addColorStop(0.45, `rgba(0,0,0,${a * 0.6})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
          so.fillStyle = gr; so.fillRect(x - r, y - r, 2 * r, 2 * r);
        }
        so.setTransform(1, 0, 0, 1, 0, 0); so.globalCompositeOperation = 'source-over';
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(soft, 0, 0); g.restore();
      }
    }
  }, [w, h, mx, mb, low, dome, edge, right, mouth, glow, endL, endR, wallL, wallR[0], wallR[1], pal, glintAt[0], glintAt[1], footR[0], footR[1], centre, turned]);
  if (!w || !h) return null;
  return (
    <canvas ref={canvas} aria-hidden="true" data-bottom-relief="" className="absolute pointer-events-none"
      style={{ left: -mx, top: -MT, width: w + 2 * mx, height: h + MT + mb }} />
  );
}
