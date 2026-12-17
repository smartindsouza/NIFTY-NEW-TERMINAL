import { useEffect, useRef, useState } from 'react';
import { LoadingBar } from '@/components/ui/loading-bars';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { TrendingUp, Activity, ArrowRight, ArrowDownRight, TrendingDown, AlignLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Progress } from '@/components/ui/progress';
import { computeMasterSignal } from '@/lib/decisionEngine';
import { motion } from 'motion/react';
import { FolderCard } from '@/components/ui/card';
import { notificationService } from '../lib/notificationService';
import { TodaysBiasCard } from '../components/TodaysBiasCard';
import { FuturesHeatmap } from '../components/FuturesHeatmap';

/** The IST time on the NIFTY card's glowing tab, "6:46 PM", kept current. */
function IstClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t); }, []);
  return <>{new Date(now).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true })}</>;
}

export function Dashboard() {
  const [timeframe, setTimeframe] = useState(() => {
    try {
      const t = localStorage.getItem('timeframe');
      return (t === '3' ? '5' : t) || "15"; // 3m removed (10 Dec 2026)
    } catch(e) {
      return "15";
    }
  });

  useEffect(() => {
    const handleStorage = () => {
      try {
        const stored = localStorage.getItem('timeframe');
        if (stored && stored !== timeframe) setTimeframe(stored);
      } catch (e) {}
    };
    window.addEventListener('storage', handleStorage);
    const interval = setInterval(handleStorage, 1000);
    return () => {
      window.removeEventListener('storage', handleStorage);
      clearInterval(interval);
    };
  }, [timeframe]);

  const { data: chain } = useQuery({ queryKey: ['option-chain'], queryFn: async () => (await axios.get('/api/option-chain')).data, refetchInterval: 10000 });
  const { data: analytics } = useQuery({ queryKey: ['analytics'], queryFn: async () => (await axios.get('/api/analytics')).data, refetchInterval: 10000 });
  // IS TODAY A TRADING DAY AT ALL (12 Dec 2026). The server's NSE calendar
  // (weekends and the exchange's holiday list); asked twice an hour. See
  // isMarketOpen below for why.
  const { data: tradingDay } = useQuery({ queryKey: ['trading-day'], queryFn: async () => (await axios.get('/api/calendar/trading-day')).data as { date: string; isTradingDay: boolean; reason: string }, staleTime: 30 * 60_000, refetchInterval: 30 * 60_000 });
  const { data: taData, error: taError } = useQuery({ 
    queryKey: ['ta-data-live-chart', timeframe, '256265'], // Matches AdvancedChart cache
    queryFn: async () => {
      const res = await axios.get(`/api/ta?symbol=NIFTY%2050&token=256265&timeframe=${timeframe}`);
      return res.data;
    }, 
    refetchInterval: 15000,
    staleTime: 8000
  });
  // Every 5 minutes, not 10 seconds: the figures are NSE's end-of-day file
  // (see THE HOME PAGE DOES NOT WAIT FOR FII / DII, below).
  const { data: fiiDiiData } = useQuery({ queryKey: ['fii-dii'], queryFn: async () => (await axios.get('/api/fii-dii')).data, refetchInterval: 5 * 60_000, staleTime: 60_000 });

  const alertedRef = useRef<Set<string>>(new Set());
  const alertedDateRef = useRef<string>('');

  // Market session awareness (IST timezone)
  const now = new Date();

  // Get IST date and time
  const istOptions: Intl.DateTimeFormatOptions = { 
    timeZone: 'Asia/Kolkata', 
    hour: 'numeric', 
    minute: 'numeric', 
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  };
  const istParts = new Intl.DateTimeFormat('en-US', istOptions).formatToParts(now);
  const getPart = (type: string) => istParts.find(p => p.type === type)?.value || '0';
  
  const currentISTDate = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
  
  if (alertedDateRef.current !== currentISTDate) {
    alertedRef.current = new Set();
    alertedDateRef.current = currentISTDate;
  }

  const istHour = parseInt(getPart('hour'));
  const istMinute = parseInt(getPart('minute'));
  const timeInMinutes = istHour * 60 + istMinute;
  // OPEN ONLY ON A TRADING DAY (12 Dec 2026). Martin, on a Saturday morning
  // with the NIFTY 50 card saying LIVE: "Why does it show market as live even
  // though it's closed today." This looked at the clock alone, so between
  // 09:15 and 15:30 IST it said open on every Saturday, Sunday and NSE holiday,
  // and the card's chip glowed in the accent with LIVE on it. It is now open
  // only on a weekday, and only on one the server's NSE calendar calls a
  // trading day (weekends and the exchange's holiday list). The weekday test is
  // here as well so a weekend is right before that answer arrives, or if it
  // never does. Everything else that reads isMarketOpen on this page (the
  // decision's wording, the alerts) follows it.
  const istWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(now);
  const isWeekdayIst = istWeekday !== 'Sat' && istWeekday !== 'Sun';
  const isTradingDayIst = isWeekdayIst && !(tradingDay && tradingDay.date === currentISTDate && tradingDay.isTradingDay === false);
  const isMarketOpen = isTradingDayIst && timeInMinutes >= 9 * 60 + 15 && timeInMinutes <= 15 * 60 + 30;

  useEffect(() => {
    if (!chain) return;
    
    const THRESHOLD = 2.0;
    const { spot } = chain;

    let marketSessionContext = '';
    
    // 09:15 to 15:30
    if (isMarketOpen) {
      marketSessionContext = 'INTRADAY OI ALERT';
    } else if (timeInMinutes > 15 * 60 + 30) {
      marketSessionContext = 'EOD POSITION BUILD-UP';
    } else {
      marketSessionContext = 'PRE-MARKET CONTEXT';
    }

    const checkAlerts = (data: any, type: 'CE' | 'PE') => {
      Object.keys(data).forEach((strikeStr) => {
        const option = data[strikeStr as any];
        const strike = option.strikePrice;
        const key = `${type}-${strike}`;
        
        const absoluteDistance = Math.abs(strike - spot);
        const distance = strike - spot;
        
        if (Math.abs(option.chgOi) > THRESHOLD) {
          if (!alertedRef.current.has(key)) {
            // Check if we should show this on dashboard
            if (absoluteDistance > 1000) {
               alertedRef.current.add(key); // We still add to ref so we don't spam, but we skip displaying
               return; // Hide from dashboard completely
            }
            
            if (isMarketOpen && absoluteDistance > 300) {
               // For intraday, only show alerts if absoluteDistance <= 300
               return; 
            }
            
            let labelContext = marketSessionContext;
            if (absoluteDistance > 500) {
              labelContext = 'FAR POSITIONAL BUILD-UP';
            }

            const direction = option.chgOi > 0 ? 'Added' : 'Unwound';
            const actionColor = option.chgOi > 0 ? 'text-green-500' : 'text-red-500';
            
            let actionLabel = '';
            let interpretation = '';
            let isHedging = false;

            if (type === 'PE') {
              if (strike > spot) {
                isHedging = true;
                actionLabel = 'ITM PUT POSITIONING / HEDGING';
                interpretation = 'Positional or hedging activity. Not intraday support.';
              } else {
                if (option.chgOi > 0) {
                  if (option.chgLtp < 0) {
                    actionLabel = 'PUT WRITING DETECTED';
                    interpretation = 'Bullish / support building.';
                  } else {
                    actionLabel = 'PUT BUYING DETECTED';
                    interpretation = 'Bearish / downside protection.';
                  }
                } else {
                   actionLabel = 'PUT UNWINDING DETECTED';
                   interpretation = 'Support weakening.';
                }
              }
            } else { // CE
              if (strike < spot) {
                isHedging = true;
                actionLabel = 'ITM CALL POSITIONING / HEDGING';
                interpretation = 'Positional or hedging activity. Not intraday resistance.';
              } else {
                if (option.chgOi > 0) {
                  if (option.chgLtp < 0) {
                    actionLabel = 'CALL WRITING DETECTED';
                    interpretation = 'Bearish / resistance building.';
                  } else {
                    actionLabel = 'CALL BUYING DETECTED';
                    interpretation = 'Bullish / breakout interest.';
                  }
                } else {
                   actionLabel = 'CALL UNWINDING DETECTED';
                   interpretation = 'Resistance weakening.';
                }
              }
            }
            
            if (absoluteDistance > 500) {
               interpretation = 'Too far from spot for intraday decision. Hidden from dashboard.';
               // Actually the prompt says if >1000 hide from dashboard completely. 
               // For >500 we can show "FAR POSITIONAL BUILD-UP" unless it's intraday. Wait, intraday is limited to 300. So we never see 500 if market is open.
            }

            // Dashboard rule: Do not show OI alerts on dashboard unless:
            // - Market is open
            // - absoluteDistance <= 300
            // - writing/buying interpretation is clear
            if (isMarketOpen && absoluteDistance <= 300 && !isHedging && (actionLabel.includes('WRITING') || actionLabel.includes('BUYING'))) {
              // OI alert toast pop-up removed per user request — the alert is still
              // recorded in the Notifications center below, just without a toast.
              notificationService.add('oi_alert', labelContext, `Strike: ${strike} ${type} at ${distance > 0 ? '+' : ''}${distance.toFixed(0)} pts: ${actionLabel}. Interpretation: ${interpretation}`, {
                strike,
                type,
                distance: distance.toFixed(0),
                actionLabel,
                interpretation
              });
            } else if (!isMarketOpen) {
              // OI alert toast pop-up removed per user request — still recorded in
              // the Notifications center below, just without a toast on login.
              notificationService.add('oi_alert', labelContext, `Strike: ${strike} ${type} at ${distance > 0 ? '+' : ''}${distance.toFixed(0)} pts: ${actionLabel}. Interpretation: ${interpretation}`, {
                strike,
                type,
                distance: distance.toFixed(0),
                actionLabel,
                interpretation
              });
            }
            
            alertedRef.current.add(key);
          }
        } else {
          alertedRef.current.delete(key);
        }
      });
    };

    checkAlerts(chain.ceData, 'CE');
    checkAlerts(chain.peData, 'PE');
    
  }, [chain]);

  // THE HOME PAGE DOES NOT WAIT FOR FII / DII (17 Nov 2026). Martin: "The app
  // when opened for the first time takes a lot of time to load. Especially the
  // homepage." It showed these grey blocks until all four reads were in, and the
  // FII / DII one took 7 seconds (the server read NSE's archive afresh each time
  // — now kept; see server/fii_service.ts): timed on the live app, the page's
  // content came 9 to 10 seconds after opening, 7.5 to 8 on a second open. The
  // page is drawn as soon as the chain, the analytics and the chart's figures
  // are in. FII / DII only ever went into computeMasterSignal, which reads
  // fiiDiiData?.bias — a field /api/fii-dii does not send — so the decision is
  // the same with it or without it, now as before.
  if (!chain || !analytics || !taData) {
    return (
      // HOME LOADS AS ITS OWN CARDS (12 Dec 2026; see CARD-SHAPED LOADING in
      // loading-bars.tsx). The same container as the page below, and its cards in
      // order: Today's bias is the real card (it reads its own note, and at the
      // same place in the tree React keeps it when the page arrives), then NIFTY
      // 50 and AI Decision on their real tabs with bars where their figures go.
      // No candles: Home has no chart (the candles are TerminalLoader's).
      <div role="status" aria-busy="true" aria-label="Loading" className="p-4 md:p-8 space-y-4 md:space-y-6 max-w-[1600px] w-full mx-auto font-sans tracking-wide pb-20">
        <TodaysBiasCard />
        <FolderCard icon={<TrendingUp className="w-4 h-4" />} title="NIFTY 50" chip={<IstClock />} chipTone="muted" className="px-5 pb-5 md:px-6">
          <div className="flex items-center justify-between gap-3 animate-pulse">
            <div className="space-y-2">
              <LoadingBar className="h-2.5 w-16" />
              <LoadingBar className="h-[30px] md:h-12 w-36 md:w-56 rounded-xl bg-foreground/15" />
            </div>
            <LoadingBar className="h-5 w-24" />
          </div>
        </FolderCard>
        <FolderCard title="AI Decision" icon={<Activity className="w-3.5 h-3.5" />} chip={<span className="inline-block h-2 w-12 rounded-full bg-current opacity-40" />} chipTone="muted">
          <div className="animate-pulse">
            <div className="px-6 -mt-1"><LoadingBar className="h-2.5 w-28" /></div>
            <div className="p-6 space-y-3">
              <LoadingBar className="h-2 w-12" />
              <LoadingBar className="h-8 w-44 rounded-xl bg-foreground/15" />
              <LoadingBar className="h-3 w-56 max-w-full" />
              <LoadingBar className="h-3 w-40" />
            </div>
          </div>
        </FolderCard>
      </div>
    );
  }

  const { spot } = chain;
  
  const computed = computeMasterSignal({ ...analytics, spot }, taData, fiiDiiData);

  if (!computed) return null;

  // Never show a decision built on PLACEHOLDER data. The server serves simulated
  // numbers only when Zerodha has given it nothing real to hold (a real outage or
  // no login); a decision from those would be random. Paused instead, and it
  // resumes by itself on the next real update. Brief failed fetches are covered
  // server-side by holding the last real data, flagged with how old it is.
  const feedIssue: string | null = chain?.isMock ? 'option chain' : taData?.isMock ? 'chart data' : null;
  const delaySec = Math.max(Number(chain?.staleSec) || 0, taData?.stale ? (Number(taData?.staleSec) || 0) : 0);
  const decision = feedIssue ? {
    ...computed,
    signal: 'NO SIGNAL', regime: 'NO DATA', bullScore: 0, bearScore: 0,
    entry: '—', stopLoss: '—', target1: '—', invalidation: '—',
    reasons: [`Live ${feedIssue} from Zerodha is unavailable right now, so no decision is shown rather than one built on placeholder numbers. It resumes by itself on the next real update.`],
  } : computed;

  const isBuyCall = decision.signal === 'BUY CALL';
  const isBuyPut = decision.signal === 'BUY PUT';
  const isRange = decision.signal === 'RANGE TRADE ONLY';
  
  const signalColor = isBuyCall ? 'text-green-500' : isBuyPut ? 'text-red-500' : isRange ? 'text-primary' : 'text-gray-500';
  const signalBg = isBuyCall ? 'bg-green-500' : isBuyPut ? 'bg-red-500' : isRange ? 'bg-primary' : 'bg-gray-500';
  const signalBorder = isBuyCall ? 'border-green-500/30' : isBuyPut ? 'border-red-500/30' : isRange ? 'border-primary/30' : 'border-gray-500/30';
  const signalBgMuted = isBuyCall ? 'bg-green-500/10' : isBuyPut ? 'bg-red-500/10' : isRange ? 'bg-primary/10' : 'bg-gray-500/10';

  const taBiasText = decision.bullScore > decision.bearScore ? "Bullish" : decision.bearScore > decision.bullScore ? "Bearish" : "Neutral";
  const taBiasColor = taBiasText === 'Bullish' ? 'text-green-500' : taBiasText === 'Bearish' ? 'text-red-500' : 'text-primary';

  return (
    <div className="p-4 md:p-8 space-y-4 md:space-y-6 animate-in fade-in duration-500 max-w-[1600px] w-full mx-auto font-sans tracking-wide pb-20">
      {/* Today's Bias — the 09:33 IST note from the scheduled analysis. First on
          the screen so it is seen without scrolling; collapsible. */}
      <TodaysBiasCard />

      {/* NIFTY 50 ON A FOLDER CARD (11 Dec 2026). The card's outside is the
          concept picture Martin sent (the name on the folder tab, the IST clock
          on the glowing tab, in the accent always); the inside is what
          was here before: the session line and the spot price. He asked for
          the exterior only — "Inner icons need not be copied" — so the player
          parts an earlier version put in here (a price-path tile, lyric lines,
          a range bar, back / play / next) are gone. */}
      <FolderCard icon={<TrendingUp className="w-4 h-4" />} title="NIFTY 50" chip={<IstClock />} chipTone={isMarketOpen ? 'accent' : 'muted'} className="px-5 pb-5 md:px-6">
        {/* ONE ROW, NOT THREE (11 Dec 2026). Martin: "Instead of keeping these
            texts in 3 different lines and wasting the space around it in the card.
            Place them on the left and right equally so that the card height is
            reduced to fit it". The price with its label over it stands on the left
            and the market's state on the right, each in its half, so the card is
            as tall as the price and no more. */}
        <div data-home-spot="" className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] uppercase text-muted-foreground tracking-widest leading-none mb-1.5">Spot price</p>
            <motion.h1
              key={spot}
              initial={{ color: '#4ade80', scale: 1.05 }}
              animate={{ color: 'var(--foreground)', scale: 1 }}
              transition={{ duration: 0.8, ease: "easeOut" }}
              className="text-3xl md:text-5xl font-mono font-bold tracking-tighter whitespace-nowrap leading-none origin-left"
            >
              {spot.toFixed(2)}
            </motion.h1>
          </div>
          {isMarketOpen ? (
            <span data-mkt-pill="" className="shrink-0 inline-flex items-center gap-1.5 text-[9px] font-bold bg-primary/[0.12] text-foreground/70 px-2.5 py-1 rounded-full uppercase tracking-wider whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-primary" /> Live
            </span>
          ) : (
            /* FLAT, LIKE LIVE (14 Dec 2026). Martin's Home picture shows the
               status pill as a flat tint a little darker than the card, with no
               shadow, in dark slate text. Market Closed was bg-muted, which the
               neumorphic well rule (src/index.css) drew raised with a shade, so
               it did not look like the same pill. It is the same flat tint now,
               its dot grey instead of the accent. data-no-well opts it out. */
            <span data-mkt-pill="" data-no-well="" className="shrink-0 inline-flex items-center gap-1.5 text-[9px] font-bold bg-primary/[0.12] text-foreground/70 px-2.5 py-1 rounded-full uppercase tracking-wider whitespace-nowrap">
              <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/60" /> Market Closed
            </span>
          )}
        </div>
      </FolderCard>

      {/* THREE BLOCKS TAKEN OFF (17 Nov 2026). Martin, with pictures of them:
          "Remove these 3 cards from the homepage" — Open Interest Distribution
          (here), and Trend Summary and Supporting Evidence (after the decision).
          The decision is worked out as before; only those blocks are gone. */}
      {/* FINAL AI DECISION */}
      {/* A FOLDER CARD (11 Dec 2026): the name on the tab, the regime on the
          glowing chip, the time it was worked out on the body's first line. */}
      <FolderCard
        title="AI Decision"
        icon={<Activity className="w-3.5 h-3.5" />}
        chip={decision.regime}
        chipTone={isBuyCall ? 'up' : isBuyPut ? 'down' : isRange ? 'accent' : 'muted'}>
        <p className="px-6 -mt-1 text-[10px] text-muted-foreground font-mono">
          live at {new Date().toLocaleTimeString()}
          {!feedIssue && delaySec >= 30 && <span className="text-primary ml-1">· feed delayed {delaySec}s</span>}
        </p>
        {/* TIGHTER, TO CLEAR THE BOTTOM BAR (12 Dec 2026). Martin, with a
            screenshot of the card's trade plan running under the bar on his
            phone: "Shorten the Range trade only font and move the entire text a
            little upwards except the live at text so that the entire card sits
            exactly above the bottom bar with a small gap". So the body starts
            12px under the "live at" line (it was 24px), the signal is 23px (it
            was 27px), and the gaps above, inside and below the range bar are 4
            to 8px smaller: about 42px in all. Then (Martin: "None of the cards
            should sit behind the bottom bar") the trade plan's box has 16px
            padding (20px), 12px between rows (16px), and an 112px label column
            (130px), so "Decisive 15-min close beyond support/resistance" wraps
            less: about 20px more. Simulated at his iPhone's 430 x 932pt with its
            59pt status bar and 34pt home indicator, the card ends 28pt above
            the bar's top (838pt). */}
        <div className="px-6 pt-3 pb-6">
           {/* Stacked: the signal on its own line, the score balance beneath it.
               The signal is 10% smaller than before (text-3xl is 30px / 36px). */}
           <div className="flex flex-col items-stretch gap-1.5 mb-3">
             {/* NO "SIGNAL" LABEL (12 Dec 2026; Martin struck it out): the big
                 coloured words say what they are. */}
             <div>
               <div className="flex items-center gap-3">
                 <ArrowRight className={cn("w-5 h-5", signalColor)} />
                 <h2 className={cn("text-[23px] leading-[28px] font-black tracking-wide uppercase", signalColor)}>{decision.signal}</h2>
               </div>
             </div>
             {/* SCORE BALANCE, replacing "confidence". That figure was hardcoded
                 to 65 whenever spot sat inside the OI range — almost always — and
                 outside it was 65 + 5 x the score gap: never measured against
                 outcomes. The raw balance is what the signal is actually built
                 from, and it moves with the market. */}
             {/* THE TA BIAS OPPOSITE THE BALANCE (12 Dec 2026). Martin: "Show
                 the Bullish/Bearish text opposite to the 2:6 BEAR:BULL on the
                 right side". It had a row of its own, "TA CONTEXT" over
                 "Bullish  Score: 6", beside "OI ZONES" over "S 25000 — R 27000";
                 he struck all of that out. The score was the larger of the two
                 numbers already on the left, and the zones are the S and R under
                 the range bar, so nothing is lost but the repetition. */}
             <div className="flex items-baseline justify-between gap-3">
             <div className="flex items-baseline gap-2">
               <h2 className="text-3xl font-mono font-bold whitespace-nowrap">
                 <span className={decision.bearScore > decision.bullScore ? 'text-rose-400' : 'text-muted-foreground'}>{decision.bearScore}</span>
                 <span className="text-muted-foreground/60">:</span>
                 <span className={decision.bullScore > decision.bearScore ? 'text-emerald-400' : 'text-muted-foreground'}>{decision.bullScore}</span>
               </h2>
               <p className="text-[9px] tracking-widest uppercase text-muted-foreground">BEAR:BULL</p>
             </div>
               <span data-home-ta="" className={cn("font-bold whitespace-nowrap", taBiasColor)}>{taBiasText}</span>
             </div>
           </div>

           {/* WHERE SPOT SITS IN THE RANGE. For range trading this is the actual
               decision: near the support edge favours longs, near resistance
               favours shorts, the middle offers no edge. Replaces a confidence
               bar that always sat exactly on its own "65% entry threshold". */}
           {!feedIssue && (() => {
             const sup = Number(analytics?.supportZone?.strikePrice);
             const res = Number(analytics?.resistanceZone?.strikePrice);
             if (!(sup > 0) || !(res > sup) || !(spot > 0)) return null;
             const pos = (spot - sup) / (res - sup);                 // 0 at support, 1 at resistance
             const clamped = Math.max(0, Math.min(1, pos));
             const pct = Math.round(clamped * 100);
             // Edges are the outer fifth of the range at each end — a simple,
             // stated rule, not a tuned parameter.
             const where = pos < 0 ? `Below support by ${(sup - spot).toFixed(0)} pts`
               : pos > 1 ? `Above resistance by ${(spot - res).toFixed(0)} pts`
               : pos <= 0.2 ? `Near support — long edge · ${(spot - sup).toFixed(0)} pts above ${sup}`
               : pos >= 0.8 ? `Near resistance — short edge · ${(res - spot).toFixed(0)} pts below ${res}`
               : `Mid-range — no edge · ${pct}% of the way from ${sup} to ${res}`;
             const tone = pos < 0 || pos > 1 ? 'text-primary' : pos <= 0.2 ? 'text-emerald-400' : pos >= 0.8 ? 'text-rose-400' : 'text-muted-foreground';
             return (
               <div className="mt-4 mb-4">
                 {/* AS MARTIN'S HOME PICTURE (14 Dec 2026), in Neumorphic: a
                     groove holding a strip filled in teal from support up to the
                     spot and pale rose after it, a knurled knob with a teal mark,
                     a scale of 19 marks under it, and the S and R figures under
                     those. The edge zones, the plain knob and the "Mid-range"
                     line are the other themes'; his picture has no such line, so
                     in Neumorphic it keeps its room but is not shown, and what it
                     said is the knob's title (src/index.css, THE BARS ARE
                     MARTIN'S PICTURE). */}
                 <div data-sr-bar="" data-no-well="" className="relative h-2 w-full rounded-full overflow-visible bg-muted" style={{ ['--f' as string]: clamped }}>
                   <div data-sr-zone="" className="absolute inset-y-0 left-0 w-[20%] rounded-l-full" style={{ background: 'color-mix(in srgb, var(--am-green, var(--chart-up, #22c55e)) 25%, transparent)' }} />
                   <div data-sr-zone="" className="absolute inset-y-0 right-0 w-[20%] rounded-r-full" style={{ background: 'color-mix(in srgb, var(--am-red, var(--chart-down, #ef4444)) 25%, transparent)' }} />
                   <div data-sr-strip="" aria-hidden="true"><div data-sr-fill="" /></div>
                   <div data-neu-ticks="" data-sr-ticks="" aria-hidden="true">
                     {Array.from({ length: 19 }, (_, i) => <i key={i} />)}
                   </div>
                   <div data-sr-knob="" data-knurl="" className="absolute -top-1.5 w-3 h-5 -translate-x-1/2 rounded-sm bg-foreground shadow"
                        style={{ left: `${clamped * 100}%` }} title={`Spot ${spot.toFixed(2)} · ${where}`}>
                     <span data-sr-mark="" aria-hidden="true" />
                   </div>
                   <p data-sr-label="" className="absolute top-4 left-0 text-[10px] text-muted-foreground font-mono">S {sup}</p>
                   <p data-sr-label="" className="absolute top-4 right-0 text-[10px] text-muted-foreground font-mono">R {res}</p>
                 </div>
                 <p data-sr-where="" className={cn('mt-6 text-[11px] font-medium', tone)}>{where}</p>
               </div>
             );
           })()}

           <div data-no-well="" className="space-y-3 text-xs font-mono bg-secondary/30 dark:bg-black/20 p-4 rounded-xl border border-border">
             <div className="grid grid-cols-[112px_1fr] items-center gap-3">
               <span className="text-primary uppercase tracking-wider font-bold text-[10px] bg-primary/10 px-2 py-1 rounded w-fit">ENTRY</span>
               <span className="text-muted-foreground font-sans">{decision.entry}</span>
             </div>
             <div className="grid grid-cols-[112px_1fr] items-center gap-3">
               <span className="text-primary uppercase tracking-wider font-bold text-[10px] bg-primary/10 px-2 py-1 rounded w-fit">STOP LOSS</span>
               <span className="text-muted-foreground font-sans">{decision.stopLoss}</span>
             </div>
             <div className="grid grid-cols-[112px_1fr] items-center gap-3">
               <span className="text-primary uppercase tracking-wider font-bold text-[10px] bg-primary/10 px-2 py-1 rounded w-fit">TARGET 1</span>
               <span className="text-muted-foreground font-sans">{decision.target1}</span>
             </div>
             <div className="grid grid-cols-[112px_1fr] items-center gap-3">
               <span className="text-primary uppercase tracking-wider font-bold text-[10px] bg-primary/10 px-2 py-1 rounded w-fit flex gap-1">INVALIDATION</span>
               <span className="text-muted-foreground font-sans">{decision.invalidation}</span>
             </div>
           </div>

           {/* NO REASON LIST (12 Dec 2026; Martin struck it out). Its three
               lines repeated what the card already shows (spot and regime, the
               bull and bear scores, the PCR's lean), and without them the card
               ends at the trade plan, so it fits on one screen above the
               bottom bar. decision.reasons is still worked out, for the
               decision log. */}
        </div>
      </FolderCard>

      {/* Martin, with a recording of one: "I want this exact futures heat map
          in my homepage below at the end". */}
      <FuturesHeatmap />
    </div>
  );
}
