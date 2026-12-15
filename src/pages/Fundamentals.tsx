import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FolderCard } from '@/components/ui/card';
import { LoadingBars } from '@/components/ui/loading-bars';
import { ScanSearch } from "lucide-react";

// ============================================================================
// FUNDAMENTALS (15 Dec 2026). Martin: "I want to build an app that give me a
// proper fundamental analysis of the stocks I search for" — wanted both a
// standalone app and a page here. The app is its own Railway service (folder
// /fundamentals in this repo, root directory /fundamentals), so this page only
// frames it. The framed app reports its height (postMessage
// 'fundamentals-height') so THIS page scrolls, not a box inside it.
// Kite has no fundamentals; the data is public Screener.in pages.
// ============================================================================

export const FUNDAMENTALS_URL = "https://fundamentals-production.up.railway.app";

export function Fundamentals() {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(900);
  const [ready, setReady] = useState(false);
  // THE CARD HOLDS THE HEADER ONLY (15 Dec 2026; Martin, with the tab, the search
  // bar and the Analysis / Screener pills ringed: "Show this part as a single
  // card and the remaining as separate individual cards"). The whole app was
  // inside the folder card, so its cards were cards within a card. It is one
  // frame, so it cannot be split in two; instead the card is drawn only as tall
  // as the frame's header (`head`, which the frame reports with its height) and
  // the frame is laid OVER it, from the card's body down past its foot, so the
  // search bar and pills show on the card and the cards below stand on the page.
  // The frame is a sibling of the card, not inside it: the card's shadow is a
  // filter, which would have shaded everything in the frame a second time. It
  // is 8px wider than the card each side (the frame's own padding), so the
  // cards' shadows are not cut at its edge and their sides line up with the
  // card's.
  const [head, setHead] = useState(104);
  const [top, setTop] = useState(0);
  const wrap = useRef<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      if (!wrap.current || !body.current) return;
      setTop(Math.round(body.current.getBoundingClientRect().top - wrap.current.getBoundingClientRect().top));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [head]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== FUNDAMENTALS_URL) return;
      const d = e.data as { type?: string; h?: number; head?: number };
      if (d && d.type === "fundamentals-height" && typeof d.h === "number" && d.h > 200) {
        setHeight(Math.ceil(d.h));
        if (typeof d.head === "number" && d.head > 40) setHead(Math.ceil(d.head));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  // THE FRAME WEARS THE TERMINAL'S LOOK (15 Dec 2026; Martin: "They don't use
  // neumorphism currently. Change its look as shown"). The framed app cannot read
  // this page's colours, so it is told the theme (light or dark) and the accent
  // in its address when it opens, and again by message when either changes here,
  // so switching theme does not reload it and lose the stock on screen.
  const look = () => {
    const el = document.documentElement;
    const theme = el.classList.contains("light") ? "light" : "dark";
    const accent = getComputedStyle(el).getPropertyValue("--primary").trim();
    return { theme, accent: /^#[0-9a-f]{3,8}$/i.test(accent) ? accent : "" };
  };
  const [first] = useState(look);
  useEffect(() => {
    let last = JSON.stringify(look());
    const tell = () => {
      const now = look(), key = JSON.stringify(now);
      if (key === last) return;
      last = key;
      frame.current?.contentWindow?.postMessage({ type: "fundamentals-look", ...now }, FUNDAMENTALS_URL);
    };
    const mo = new MutationObserver(tell);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => mo.disconnect();
  }, []);

  const s = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("s") : null;
  const q = new URLSearchParams();
  if (s) q.set("s", s);
  q.set("theme", first.theme);
  if (first.accent) q.set("accent", first.accent);
  const src = `${FUNDAMENTALS_URL}/?${q.toString()}`;

  return (
    <div className="w-full max-w-[1100px] mx-auto px-3 md:px-6 py-4 md:py-6 space-y-3 md:space-y-5">
      <div ref={wrap} className="relative" style={{ minHeight: top + height }}>
        <FolderCard icon={<ScanSearch className="w-4 h-4" />} title="Analysis" chip="Fundamentals" chipTone="muted">
          <div ref={body} style={{ height: head }}>
            {!ready && <div className="px-3"><LoadingBars variant="figures" rows={1} label="Opening fundamentals" /></div>}
          </div>
        </FolderCard>
        <iframe
          ref={frame}
          title="Fundamental analysis"
          src={src}
          onLoad={() => setReady(true)}
          style={{ top, height, opacity: ready ? 1 : 0 }}
          className="absolute -left-2 -right-2 w-[calc(100%+16px)] max-w-none border-0 bg-transparent"
        />
      </div>
      <a href={FUNDAMENTALS_URL} target="_blank" rel="noopener" className="block text-center text-[11px] text-muted-foreground pt-1">Open as its own app ↗</a>
    </div>
  );
}

export default Fundamentals;
