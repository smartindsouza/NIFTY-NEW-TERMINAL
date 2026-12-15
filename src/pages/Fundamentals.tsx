import { useEffect, useRef, useState } from "react";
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

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== FUNDAMENTALS_URL) return;
      const d = e.data as { type?: string; h?: number };
      if (d && d.type === "fundamentals-height" && typeof d.h === "number" && d.h > 200) {
        setHeight(Math.ceil(d.h));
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
      <FolderCard icon={<ScanSearch className="w-4 h-4" />} title="Analysis" chip="Fundamentals" chipTone="muted" className="px-3 pb-3 md:px-4 md:pb-4">
        {!ready && <LoadingBars variant="figures" rows={3} label="Opening fundamentals" />}
        <iframe
          ref={frame}
          title="Fundamental analysis"
          src={src}
          onLoad={() => setReady(true)}
          style={{ height, display: ready ? "block" : "block", opacity: ready ? 1 : 0 }}
          className="w-full border-0 bg-transparent rounded-[20px]"
        />
        <a href={FUNDAMENTALS_URL} target="_blank" rel="noopener" className="block text-center text-[11px] text-muted-foreground pt-2">Open as its own app ↗</a>
      </FolderCard>
    </div>
  );
}

export default Fundamentals;
