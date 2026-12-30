/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useState, useEffect, useLayoutEffect, type ComponentType } from 'react';
import { LoadingBars, LoadingBar, LoadingFolderCard, LoadingNewsCards, LoadingTradeCards } from '@/components/ui/loading-bars';
import { Redirect, Route, Switch, useLocation } from 'wouter';
import { setAccentMode } from './lib/accentMode';
import './lib/leaveGuard';
import { OptionChainHost } from './components/OptionChainSheet';
import { JodiHost } from './components/JodiCard';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Header } from './components/Header';
// The live tick connection must belong to the APP, not to a piece of chrome.
import { useGlobalWebSocket } from './hooks/useWebSocket';
import { ActivePositions } from './components/ActivePositions';
import { Toaster } from '@/components/ui/sonner';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
// Today's Bias alert: polls the 09:33 note and pops up once per day, on any screen.
import { BiasAlert } from './components/BiasAlert';
import { SetupAlerts } from './components/SetupAlerts';
import { SignalAsk } from './components/SignalAsk';
import { Cpu } from 'lucide-react';
import { useUserSettings, useResolvedTheme } from './hooks/useUserSettings';

// A SCREEN THAT IS ALREADY DOWNLOADED OPENS AT ONCE (27 Nov 2026). Martin: "Also
// why does it not move smoothly between screens. There is a bit of a lag when
// switching between home, chart, Journal etc. make it smoother."
// Measured on a phone-speed test copy: the FIRST visit to each screen showed
// the spinner ("Lazy-loading terminal module...") while its code was fetched —
// about 0.7 s for the chart, 0.3 s for News, 0.2 s for the Journal, on a fast
// line; longer on a phone's. Each screen is its own file, fetched when first
// opened. Later visits had no spinner.
// Two things here. (1) lazyPage: as React's lazy, but its file can be fetched
// ahead (.preload), and once it is in, the screen is drawn in the same frame as
// the tap — React's own lazy still shows the fallback for a moment even when
// the file is already there. Which of the two a screen uses is fixed when it
// mounts, so a file arriving while its screen is up never remounts it.
// (2) The bottom bar's screens are fetched in the background a little after
// the app starts (see PRELOAD below), one at a time, when the phone is idle.
type PageModule = { default: ComponentType<any> };
function lazyPage(load: () => Promise<PageModule>) {
  let Loaded: ComponentType<any> | null = null;
  let pending: Promise<PageModule> | null = null;
  const run = () => (pending ||= load().then((m) => { Loaded = m.default; return m; }, (e) => { pending = null; throw e; }));
  const Lazy = lazy(run);
  const Page = (props: any) => {
    const [Now] = useState<ComponentType<any> | null>(() => Loaded);
    return Now ? <Now {...props} /> : <Lazy {...props} />;
  };
  (Page as any).preload = () => { run().catch(() => {}); };
  return Page as ComponentType<any> & { preload: () => void };
}

// Lazy load all terminal pages & tabs to maximize performance & reduce bundle size
const Dashboard = lazyPage(() => import('./pages/Dashboard').then(module => ({ default: module.Dashboard })));
const KiteLogin = lazyPage(() => import('./pages/KiteLogin').then(module => ({ default: module.KiteLogin })));
// Separate from /fii-dii, which is the F&O participant OI page. This one is the
// CASH-market rupee flow — different dataset, different question.
const InstitutionalFlow = lazyPage(() => import('./pages/InstitutionalFlow').then(module => ({ default: module.InstitutionalFlow })));
const Fundamentals = lazyPage(() => import('./pages/Fundamentals').then(module => ({ default: module.Fundamentals })));
const News = lazyPage(() => import('./pages/News').then(module => ({ default: module.News })));
// The chart route now mounts the workspace, which decides between the desktop
// split (spot left / options right) and — below md — the original single chart,
// rendered with no props and therefore on its exact previous code path.
const AdvancedChart = lazyPage(() => import('./pages/ChartWorkspace').then(module => ({ default: module.ChartWorkspace })));

// New diagnostic lazy performance tabs / auxiliary pages
const Backtesting = lazyPage(() => import('./pages/Backtesting'));
const TerminalControl = lazyPage(() => import('./pages/TerminalControl'));
const Notifications = lazyPage(() => import('./pages/Notifications'));
const TradeJournal = lazyPage(() => import('./pages/TradeJournal'));
const GapRisk = lazyPage(() => import('./pages/GapRisk'));
const GapScorecard = lazyPage(() => import('./pages/GapScorecard'));
const HLevels = lazyPage(() => import('./pages/HLevels'));
const RsiBacktest = lazyPage(() => import('./pages/RsiBacktest'));
const GammaBlast = lazyPage(() => import('./pages/GammaBlast'));
const PremiumPulse = lazyPage(() => import('./pages/PremiumPulse'));
const Research = lazyPage(() => import('./pages/Research'));
// Telegram channel calls → automatic entries with the message's SL (23 Oct 2026).
const TelegramSignals = lazyPage(() => import('./pages/TelegramSignals'));
// Martin's own option-chain indicator, Practice only (14 Nov 2026) — server/expiry_skew.ts.
const ExpirySkew = lazyPage(() => import('./pages/ExpirySkew'));
// Breaks of 50-point NIFTY levels and their three option signs: an alert and a paper record (23 Dec 2026) — server/break_check.ts.
const BreakCheck = lazyPage(() => import('./pages/BreakCheck'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 30000,
      gcTime: 600000,
      retry: (failureCount, error: any) => {
        if (error?.response?.status === 429 || error?.message?.includes("429") || error?.status === 429) {
          return failureCount < 6;
        }
        return failureCount < 3;
      },
      retryDelay: (attemptIndex, error: any) => {
        if (error?.response?.status === 429 || error?.message?.includes("429") || error?.status === 429) {
          return Math.min(1000 * 2 ** attemptIndex, 60000);
        }
        return Math.min(1000 * 2 ** attemptIndex, 30000);
      },
    },
  },
});

function TerminalLoader() {
  // THE CHART SCREEN LOADS AS A CHART (11 Dec 2026). This shows while a screen's
  // code is fetched, and the chart's is the biggest, so its first open is
  // mostly this. It used to be Home's shapes (figures and a list) for every
  // screen, so opening the chart showed a Home-like page; Martin: "It shows the
  // wrong loading animation for chart and home screens". On the chart route it
  // is now the candles the chart page itself shows before its data.
  const [loc] = useLocation();
  if (loc.startsWith('/advanced-chart')) {
    return (
      <div className="px-2 py-4 md:p-8">
        <div className="bg-card px-4 py-6 fcard-plain h-[60vh] flex"><LoadingBars variant="chart" className="flex-grow h-full" label="Loading the chart" /></div>
      </div>
    );
  }
  // CARDS, NOT ONE BIG BLOCK (12 Dec 2026; see CARD-SHAPED LOADING in
  // loading-bars.tsx). News and the Journal show the cards they are about to
  // list; any other screen shows folder cards (a bar on each tab), the shape
  // every screen's cards now have, rather than one card of bars.
  if (loc === '/news') {
    return (
      <div className="p-4 md:p-8 space-y-2.5 md:space-y-4">
        <LoadingFolderCard className="pb-4"><div className="px-4 flex gap-2 animate-pulse">{[16, 20, 14, 18].map((w, i) => <LoadingBar key={i} className="h-6 rounded-full" style={{ width: w * 4 }} />)}</div></LoadingFolderCard>
        <LoadingNewsCards />
      </div>
    );
  }
  if (loc.startsWith('/journal')) {
    return <div className="px-4 py-2 md:p-8"><LoadingTradeCards /></div>;
  }
  return (
    <div role="status" aria-busy="true" aria-label="Loading the screen" className="px-4 py-4 md:p-8 space-y-4">
      <LoadingFolderCard className="fcard-slim" />
      <LoadingFolderCard chip className="px-5 pb-5">
        <div className="flex items-center justify-between gap-3 animate-pulse">
          <div className="space-y-2"><LoadingBar className="h-2.5 w-16" /><LoadingBar className="h-8 w-36 rounded-xl bg-foreground/15" /></div>
          <LoadingBar className="h-5 w-20" />
        </div>
      </LoadingFolderCard>
      <LoadingFolderCard className="px-5 pb-5">
        <div className="space-y-4 animate-pulse">
          {[0, 1, 2].map(i => (
            <div key={i} className="flex items-center justify-between gap-4">
              <div className="space-y-2"><LoadingBar className="h-3 w-32 bg-foreground/15" /><LoadingBar className="h-2.5 w-20" /></div>
              <LoadingBar className="h-3 w-14 bg-foreground/15" />
            </div>
          ))}
        </div>
      </LoadingFolderCard>
    </div>
  );
}

export default function App() {
  // Open the live tick connection here, unconditionally. It used to be opened as
  // a side effect of rendering <Header/>, so hiding the left rail in a Strike Click
  // tab silently took the WEBSOCKET with it: that tab received no ticks at all and
  // its option chart sat on the 15s poll. A data connection must never depend on
  // whether a piece of UI happens to be on screen.
  useGlobalWebSocket();

  // True when this tab was opened as a dedicated option chart (Strike Click).
  // Must live in App itself — it is App that renders the left rail. Two earlier
  // attempts put it in TerminalLoader, which compiles cleanly and then crashes at
  // runtime, so the check below asserts the declaration and every use share a scope.
  const isFocusedChart = (() => {
    try { return new URLSearchParams(window.location.search).has('optToken'); }
    catch (e) { return false; }
  })();
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  // PRELOAD (27 Nov 2026; see A SCREEN THAT IS ALREADY DOWNLOADED OPENS AT ONCE).
  // The five screens of the phone's bottom bar, fetched one after another once
  // the app has had 2.5 s to draw what was asked for, each when the phone is
  // idle — so the first tap on Chart or Journal finds its screen already in.
  // Not on a line that asks for data to be saved. Screens off the bar (More)
  // are still fetched when first opened, as before.
  useEffect(() => {
    try { if ((navigator as any).connection?.saveData) return; } catch (e) {}
    // EquityLens took Flow's place on the bar (16 Dec 2026), so it is the one warmed up.
    const pages = [AdvancedChart, TradeJournal, Dashboard, News, Fundamentals];
    let dead = false, i = 0, timer: any = 0;
    const idle = (fn: () => void) => { const ric = (window as any).requestIdleCallback; if (ric) ric(fn, { timeout: 1500 }); else timer = setTimeout(fn, 200); };
    const next = () => { if (dead || i >= pages.length) return; pages[i++].preload(); timer = setTimeout(() => idle(next), 400); };
    timer = setTimeout(() => idle(next), 2500);
    return () => { dead = true; clearTimeout(timer); };
  }, []);
  // Tell the chart page it is covered, so the jump-to-latest bubble gets out of
  // the way instead of floating on top of this panel.
  useEffect(() => {
    try { window.dispatchEvent(new CustomEvent('chart_overlay', { detail: { id: 'app-diagnostics', open: showDiagnostics } })); } catch (e) {}
  }, [showDiagnostics]);
  const [location] = useLocation();
  // Reload button shows only on the chart page; it tells the chart (via a window
  // event the chart already listens for) to refetch history and snap to the latest candle.
  const onChart = location.startsWith('/advanced-chart');
  // EVERY PAGE OPENS AT ITS TOP (12 Dec 2026). Martin: "when scroll down to
  // the end of the home page and then move to the controls page, this page will
  // also be at the bottom". Every page scrolls the one window, and wouter only
  // swaps the component, so the next page inherited the last one's scroll
  // position. A few pages (the chart, the journal) reset themselves; the rest
  // did not. Reset on every change of path, in a layout effect so the new page
  // never paints a frame at the old offset. The journal's second screen is a
  // different path too, and it already wanted the top.
  useLayoutEffect(() => {
    try { window.scrollTo(0, 0); } catch (e) {}
  }, [location]);
  // NOTIFICATIONS PUSH THE CHART DOWN (11 Dec 2026). Martin: "For all
  // notifications that appear on the chart screen bring the entire chart screen
  // down and create an empty space as much as is needed depending on the height
  // of the notification card at the top of the screen." On the chart route the
  // toasts sit at the very top (offsets on the Toaster below), and a spacer at
  // the head of <main> grows to the showing toast's height, so the chart slides
  // down under it rather than being covered, and back up when it goes. The
  // toast's own height is measured (offsetHeight ignores its slide-in
  // transform), so a two-line warning makes more room than a one-line note.
  // Only sonner's own section is observed: the chart rewrites inline styles on
  // every tick, and watching the whole page would measure on each.
  const [toastSpace, setToastSpace] = useState(0);
  useEffect(() => {
    let raf = 0;
    const phone = () => window.matchMedia('(max-width: 767px)').matches;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const live = Array.from(document.querySelectorAll<HTMLElement>('[data-sonner-toast]'))
          .filter(t => t.getAttribute('data-removed') !== 'true' && t.getAttribute('data-visible') !== 'false');
        const h = live.reduce((m, t) => Math.max(m, t.offsetHeight), 0);
        // Phone: the toast sits where the page begins and the chart page's own
        // 16px top padding is the gap under it. Desktop: 12px above and below.
        setToastSpace(h ? (phone() ? h : onChart ? h + 24 : h) : 0);
      });
    };
    const mo = new MutationObserver(measure);
    let section: Element | null = null;
    const attach = () => {
      const sec = document.querySelector('[data-sonner-toaster]')?.closest('section') || document.querySelector('section[aria-label^="Notifications"]');
      if (sec && sec !== section) {
        mo.disconnect();
        section = sec;
        mo.observe(sec, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-removed', 'data-visible', 'data-mounted', 'data-front'] });
      }
      measure();
    };
    attach();
    // The toaster list is created with the first toast; look again now and then.
    const t = window.setInterval(attach, 1000);
    return () => { mo.disconnect(); cancelAnimationFrame(raf); window.clearInterval(t); };
  }, [onChart]);
  // EVERY SCREEN, NOT ONLY THE CHART (12 Dec 2026; Martin, with "Settings saved"
  // over Home's first card: "I had told previously to show all notifications at
  // the top of the screen by sliding the rest of the cards below"). The chart
  // was the only route with the spacer; other pages kept the toast floating
  // 100px down over their cards. Now every route has it. On a scrolled page the
  // spacer is above the screen, and Chrome's scroll anchoring would hold the
  // content still (so the toast would cover it); anchoring is switched off
  // while a toast shows, so what is on screen slides down under it there too.
  // (iOS Safari has no scroll anchoring, so it already behaves this way.)
  useEffect(() => {
    const el = document.documentElement;
    if (toastSpace > 0) { el.style.overflowAnchor = 'none'; return () => { el.style.overflowAnchor = ''; }; }
  }, [toastSpace > 0]);
  // The chart page's mobile toolbar has a diagnostics icon that dispatches this
  // event (the Cpu state lives here in the shell).
  useEffect(() => {
    const f = () => setShowDiagnostics(v => !v);
    // Any other button of the phone's bottom bar puts it away (Header.tsx).
    const close = () => setShowDiagnostics(false);
    window.addEventListener('toggle_diagnostics', f);
    window.addEventListener('close_diagnostics', close);
    return () => { window.removeEventListener('toggle_diagnostics', f); window.removeEventListener('close_diagnostics', close); };
  }, []);
  const { settings } = useUserSettings();

  // The class on <html> is the RESOLVED theme, so 'auto' becomes whichever the
  // OS is using — and follows it when the OS changes.
  const resolvedTheme = useResolvedTheme();
  useEffect(() => {
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.classList.add(resolvedTheme);
    // The neumorphic switch, over either theme (html.neu, index.css).
    document.documentElement.classList.toggle('neu', !!settings.neumorphic);
    // THE PHONE'S STATUS BAR IS THE PAGE'S COLOUR (30 Dec 2026). Martin: "make the top strip match
    // the app's background". Android paints it from theme-color, which was one fixed navy. Read
    // back from the stylesheet once the classes are on, so there is no second list of colours
    // here; index.html has one, for the moment before the app has loaded.
    const page = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    if (page) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', page);
  }, [resolvedTheme, settings.neumorphic]);

  // ACCENT MODE: the page half is a class on <html> (the CSS re-points the red
  // and green colour variables), the chart half is the canvas colour mapping in
  // src/lib/accentMode.ts. Both follow the theme, so the neutral is grey on
  // light and white on dark.
  // The canvas mapping is set while App RENDERS, not in an effect: the chart's
  // own effect (which rebuilds the chart when the mode changes) is a child's,
  // and React runs a child's effects before its parent's, so an effect here
  // would set the mode one rebuild too late. setAccentMode does nothing when
  // nothing changed, so a render costs a comparison.
  setAccentMode({ on: !!settings.accentMode, accent: settings.accentColor, theme: resolvedTheme, up: settings.candleUpColor, down: settings.candleDownColor, upLight: settings.accentUpLight, upDark: settings.accentUpDark });
  useEffect(() => {
    document.documentElement.classList.toggle('accent-mode', !!settings.accentMode);
  }, [settings.accentMode]);
  // THE CHARTS' RED AND GREEN FOR THE PAGE (17 Dec 2026). Martin: "Use the
  // same red and green colors in the AI decision slider as used in the other
  // charts". The candle colours he picks in Settings are what the charts draw
  // with; set here on <html>, the page's CSS can paint with them too (Home's
  // support-resistance slider, src/index.css). Accent mode still wins there
  // through --am-green / --am-red, as it does on the charts.
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--chart-up', settings.candleUpColor || '#22c55e');
    root.setProperty('--chart-down', settings.candleDownColor || '#ef4444');
  }, [settings.candleUpColor, settings.candleDownColor]);

  useEffect(() => {
    if (settings.customFontUrl) {
      const style = document.createElement('style');
      style.id = 'custom-user-font';
      style.innerHTML = `
        @font-face {
          font-family: 'UserCustomFont';
          src: url('${settings.customFontUrl}');
          font-display: swap;
        }
        body, html, * {
          font-family: 'UserCustomFont', sans-serif !important;
        }
      `;
      document.head.appendChild(style);
      return () => {
        if (style.parentNode) style.parentNode.removeChild(style);
      };
    }
  }, [settings.customFontUrl]);

  return (
    <QueryClientProvider client={queryClient}>
      <div data-app-shell="" className={`flex flex-col bg-background text-foreground min-h-screen selection:bg-primary/30 font-sans custom-scrollbar relative ${settings.appTheme}`}>
        <style>{`
          .dark {
            --primary: ${settings.accentColor};
            --chart-1: ${settings.accentColor};
            --sidebar-primary: ${settings.accentColor};
            --ring: ${settings.accentColor}80;
          }
          ${Number(settings.cardGutter ?? 16) !== 16 ? `
          /* CARD WIDTH (12 Dec 2026; Design & Theme). Martin: "a card width
             adjustment slider in the design & theme section to adjust the
             width of the cards in the entire app". A card is as wide as the
             screen less the room at its sides, so the slider sets that room:
             on a phone, every screen's own block (each child of the page
             frame round the routes) takes it as its side padding, and the
             chart's row of five, placed against its page, is inset by it too.
             Only while it differs from the app's 16px: left alone, every
             screen keeps its own padding exactly as before. The desktop's
             layout is not touched. */
          @media (max-width: 767px) {
            :root { --card-gutter: ${Math.max(0, Math.min(40, Number(settings.cardGutter)))}px; }
            [data-page-frame] > :not([data-layout='pinned-head']):not([data-journal-page]) { padding-left: var(--card-gutter) !important; padding-right: var(--card-gutter) !important; }
          }` : ''}
          :root {
            --accent-up-light: ${settings.accentUpLight || '#94969e'};
            --accent-up-dark: ${settings.accentUpDark || '#f0f0f0'};
            --primary: ${settings.accentColor};
            --chart-1: ${settings.accentColor};
            --sidebar-primary: ${settings.accentColor};
            --ring: ${settings.accentColor}80;
          }
          ${settings.customFontUrl ? `
          @font-face {
            font-family: 'AppCustomFont';
            src: url('${settings.customFontUrl}');
            font-display: swap;
          }
          html, body, .font-sans, .mdx-prose * {
            font-family: 'AppCustomFont', sans-serif !important;
          }
          ` : ''}
        `}</style>
        {/* A tab opened from Strike Click is a single-contract window: no left rail
            and no page padding for it. Deliberately keyed on the URL rather than on
            "is an option showing", because the MAIN tab must keep its navigation —
            it shows the traded option after every trade, and hiding the rail there
            would strand the user with no way back. */}
        {!isFocusedChart && <Header />}
        {/* THE STATUS BAR'S STRIP (11 Dec 2026). Martin, with a screenshot of the
            top of his phone: "Remove this straight line below the status bar".
            A hairline showed on every page at the foot of the status bar. Nothing
            in the app draws one there (a 59pt top inset simulated in the browser
            shows plain background), so whatever passes under the status bar is
            now covered by a strip of the page's own colour, the height of the
            status bar exactly: content scrolling up goes under it rather than
            showing through, and nothing is drawn along its edge. Zero high where
            there is no status-bar inset. Sheets and the pull-to-refresh circle
            sit above it. */}
        <div aria-hidden="true" data-status-strip="" className="md:hidden fixed inset-x-0 top-0 z-[48] pointer-events-none bg-background" style={{ height: 'env(safe-area-inset-top)' }} />
        {/* On the chart route the page fills the viewport exactly (see the chart's
            root), so the shell's desktop bottom padding would only ever be blank
            space under it. Other routes keep their padding. */}
        {/* On the chart route this is a fixed-height flex COLUMN: the positions
            banner takes its natural height and the chart page fills exactly what
            is left. Previously the chart page sized itself to the whole viewport
            while sitting BELOW the banner, so the banner's height overflowed the
            screen — that is the vertical scroll. md:pt-4 (was pt-8) buys the
            banner most of its space back. */}
        {/* ON A PHONE THE CHART ROUTE SCROLLS (17 Nov 2026). It used to be clipped
            here (overflow hidden) because the chart page was the whole screen and
            anything taller was a mistake. Martin asked for "a vertical scrolling
            screen in the charts section": the chart page is the first screen and
            its cards follow it, so the document scrolls, as it does on every
            other route. The page sizes its own first screen (see THE PHONE'S PAGE
            ENDS WHERE THE FIXED BUTTONS BEGIN in AdvancedChart). The desktop is as
            it was: a fixed-height column that does not scroll. */}
        <main className={`flex-1 w-full relative bg-transparent pl-0 ${isFocusedChart ? '' : 'md:pl-[80px]'} pt-[max(env(safe-area-inset-top),12px)] ${onChart ? 'md:pt-0 md:pb-0 md:h-screen md:min-h-0 md:flex-none md:flex md:flex-col md:overflow-hidden' : 'md:pt-8 md:pb-12 overflow-y-auto'} pr-0 ${onChart ? '' : 'md:pr-6 lg:pr-8'} ${onChart ? 'pb-24 max-md:pb-0' : 'pb-24 max-md:pb-[calc(var(--nav-h)+env(safe-area-inset-bottom)+16px)]'}`}>
          {<div aria-hidden="true" data-toast-space={toastSpace} className="shrink-0" style={{ height: toastSpace, transition: 'height 0.3s ease' }} />}
          {/* NO BANNER WIDER THAN THE CARDS (13 Dec 2026). Martin: "Every
              notification banner that appears should not exceed the card width".
              This sits above the page frame, so it missed the cards' side
              padding (--card-gutter) and its "Position check failed" banner ran
              from one edge of the screen to the other. On a phone it now takes
              the same padding as the cards; the desktop is unchanged. */}
          <div data-positions-frame="" className="max-md:px-[var(--card-gutter,16px)]"><ActivePositions /></div>
          {/* THE PAGE FRAME: no box of its own (display: contents), only a
              handle on each screen's own block for Card width (the style above). */}
          <div data-page-frame="" className="contents">
          <Suspense fallback={<TerminalLoader />}>
            <Switch>
              <Route path="/" component={Dashboard} />
              <Route path="/kite-login" component={KiteLogin} />
              {/* /fii-dii kept as a redirect target only: the old F&O positioning
                  page is retired, so any saved link or stale bundle lands on its
                  replacement rather than a dead route. */}
              <Route path="/fii-dii" component={InstitutionalFlow} />
              <Route path="/institutional-flow" component={InstitutionalFlow} />
              <Route path="/fundamentals" component={Fundamentals} />
              <Route path="/news" component={News} />
              <Route path="/advanced-chart" component={AdvancedChart} />
              <Route path="/backtesting" component={Backtesting} />
              <Route path="/terminal-control" component={TerminalControl} />
              <Route path="/notifications" component={Notifications} />
              {/* /journal and /journal/analysis are ONE route on purpose: the
                  analysis page is the journal's second screen, and as a route of
                  its own it would be a second mount — the journal loaded again,
                  the period chosen forgotten. A path, so the phone's back goes
                  back to the journal. */}
              <Route path="/journal/:view?" component={TradeJournal} />
              <Route path="/gap-risk" component={GapRisk} />
              <Route path="/gap-scorecard" component={GapScorecard} />
              <Route path="/h-levels" component={HLevels} />
              <Route path="/rsi-backtest" component={RsiBacktest} />
              <Route path="/gamma-blast" component={GammaBlast} />
              <Route path="/premium-pulse" component={PremiumPulse} />
              <Route path="/research" component={Research} />
              <Route path="/telegram-signals" component={TelegramSignals} />
              <Route path="/expiry-skew" component={ExpirySkew} />
              <Route path="/break-check" component={BreakCheck} />
              {/* Retired screens (17 Nov 2026, see RETIRED SCREENS in Header.tsx):
                  a saved link or a stale bundle lands on the home page rather
                  than on "404". */}
              <Route path="/option-chain"><Redirect to="/" /></Route>
              <Route path="/reports"><Redirect to="/" /></Route>
              <Route path="/ai-analysis"><Redirect to="/" /></Route>
              <Route path="/historical-analytics"><Redirect to="/" /></Route>
              <Route path="/live-signal"><Redirect to="/" /></Route>
              <Route path="/signal-alerts"><Redirect to="/" /></Route>
              <Route path="/option-value"><Redirect to="/" /></Route>
              <Route>
                 <div className="p-8 text-center text-muted-foreground animate-pulse">404 - Not Found</div>
              </Route>
            </Switch>
          </Suspense>
          </div>
        </main>

        {/* Global floating telemetry toggle button */}
        <button
          onClick={() => setShowDiagnostics(!showDiagnostics)}
          className={`fixed max-md:hidden ${onChart ? 'bottom-36' : 'bottom-20'} right-4 md:bottom-6 md:right-6 z-50 p-3.5 rounded-full border transition-all duration-300 flex items-center justify-center cursor-pointer ${
            showDiagnostics 
              ? 'bg-emerald-500 text-black border-emerald-400 hover:bg-emerald-400' 
              : 'bg-card text-foreground/80 border-0 hover:text-foreground hover:bg-accent hover:text-accent-foreground'
          }`}
          title="Toggle App Diagnostics"
        >
          <Cpu className={`w-5 h-5 ${showDiagnostics ? 'animate-pulse' : ''}`} />
        </button>

        {/* The floating reload button is gone: every chart already carries its own
            refresh in its toolbar, and unlike this one that refreshes the chart
            you are looking at rather than hard-reloading the whole app. Two
            controls a few pixels apart, one of which silently reloaded the page,
            was the wrong pair to leave next to the diagnostics toggle. */}

        {/* Floating live diagnostics view.
            PHONE: IT IS A SCREEN OF ITS OWN, OVER EVERYTHING BUT THE APP'S BOTTOM
            BAR (17 Nov 2026). It runs from under the app header to 8px above
            the bottom bar on every page, the chart page included, and it is
            drawn over the chart's own tool bar (the row of five and Option
            Chain | ScalpPro). Until now it stopped at that tool bar on the
            chart page, so its readout was cut off where the chart's buttons
            began and looked as though it carried on beneath them. Martin said
            so twice — of v309: "appears below the option chain/Scalp pro
            buttons as well as the other bottom icons. Make it show above it
            without affecting their touch"; and after v310 had only moved its
            foot 8px clear of them: "still appears below the bottom bar". The
            bottom bar is never covered, so Diag still closes it and every tab
            still works; the chart's buttons are simply under it while it is
            open and are what they were when it closes. It has its own frame
            (border, corners) so that its foot is seen to end above the bar
            whatever part of the readout is scrolled into it. Desktop keeps the
            floating card.
            NO FRAME ON THE PHONE ANY MORE (11 Dec 2026). Once the panel became a
            folder card, that frame drew a second outline round the card's tabs,
            as if another card stood behind it, and cut the card off at its own
            rounded foot above the bar. Martin: "remove the top outline that makes
            it look as there is another card behind it. Also at the bottom extend
            the card to however long the scrolling exists instead of ending the
            card there". So on a phone the box is only a scroller: the card runs
            on as you scroll, and its own rounded foot shows at the very end. */}
        {/* The page it stands on is put away while it is open (phone): a plain
            sheet of the app's background from the top of the screen to the
            bottom bar, under the panel. Without it the page showed round the
            panel's rounded corners — on the chart page, the white ScalpPro
            button, as a bright sliver at its foot. */}
        {showDiagnostics && <div data-diagnostics-back="" className="md:hidden fixed inset-x-0 top-0 bottom-[calc(var(--nav-h)+env(safe-area-inset-bottom))] z-[49] bg-background" aria-hidden="true" />}
        {/* THE GAP UNDER THE STATUS BAR (12 Dec 2026; Martin: "Keep some gap
            between this card tabs and the status bar horizontal line like how you
            did for the chart screen"). It sat at a fixed 60px, which on an iPhone
            is the status bar's own height, so the tabs touched its foot. It now
            starts where every page does, below the safe area, plus the same 16px
            the chart page keeps (max-md:pt-4 there). */}
        {/* THE GAP ABOVE THE BOTTOM BAR (15 Dec 2026; Martin: "Keep some gap
            below the card and the bottom bar"). Scrolled to its end, the panel's
            foot sat 8px over the bar, so its shadow ran into the bar's own and the
            two read as touching. max-md:pb-6 leaves 24px more under the card at
            the end of the scroll, inside the scroller, so the card's shadow shows
            whole instead of being cut at the scroller's edge. */}
        {showDiagnostics && (
          <div data-diagnostics="" className="max-md:pb-6 fixed inset-x-2 top-[calc(max(env(safe-area-inset-top),12px)+16px)] bottom-[calc(var(--nav-h)+env(safe-area-inset-bottom)+0.5rem)] md:inset-x-auto md:top-auto md:bottom-20 md:right-6 z-50 md:w-96 max-h-none md:max-h-[70vh] overflow-y-auto overflow-x-hidden animate-in slide-in-from-bottom-5 duration-300 md:rounded-2xl">
            <DiagnosticsPanel />
          </div>
        )}
      </div>
      <BiasAlert />
      <SetupAlerts />
      <SignalAsk />
      <OptionChainHost />
      <JodiHost />
      {/* The toast follows the app's theme (18 Nov 2026). It was always told
          "dark" while its box takes the theme's colour — so in the light theme
          its second line was the dark theme's pale grey on white (Martin's
          picture of "Settings Saved Locally" with the line under it unreadable). */}
      <Toaster
        theme={resolvedTheme}
        position="top-center"
        visibleToasts={1}
        duration={2500}
        gap={4}
        offset={{ top: '12px' }}
        /* 84px on a phone (11 Dec 2026; Martin: "Bring this notification ribbon
           slightly below so the gap between the sides and the top are the same
           with respect to the card behind it"). The chart's card begins 76px down,
           4px in from each side, and the toast 12px in, so 8px at the sides; at
           72px it rode 4px above the card's top edge. 76 + 8 = 84 gives the same
           8px above. Plus the notch: the app sits below the safe area and the
           toaster does not, so without it the toast would land on the tabs.
           100px since the chart page took the 16px gap under the status bar that
           every other page has (THE GAP UNDER THE STATUS BAR, AdvancedChart.tsx):
           its card now begins at 92px. */
        /* On every route the toast sits at the top, where the page begins, and
           the page moves down to make room (NOTIFICATIONS PUSH THE CHART DOWN
           and EVERY SCREEN, above). */
        mobileOffset={{ top: 'max(env(safe-area-inset-top, 0px), 12px)', left: 'var(--card-gutter, 16px)', right: 'var(--card-gutter, 16px)' }}
        toastOptions={{
          classNames: { toast: "cn-toast" },
          style: { fontSize: '12px', padding: '7px 12px', minHeight: '0', width: 'fit-content', maxWidth: 'calc(100vw - 24px)', margin: '0 auto', borderRadius: '9999px' },
        }}
      />
    </QueryClientProvider>
  );
}
