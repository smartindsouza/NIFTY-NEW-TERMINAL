import { useEffect } from 'react';

/**
 * CARDS FADE IN AS THEY RISE ABOVE THE BOTTOM BAR (13 Dec 2026). Martin:
 * "add a fade out animation for whatever cards or data behind and below the
 * bottom card. Make them fade in only when they are scrolled above the bottom
 * bar". On a phone, every card (folder cards, news articles, journal trades)
 * whose top is below the bar's top edge is marked data-below-bar, which
 * src/index.css draws faded out and a little lower; as soon as any of it
 * scrolls above that edge the mark goes and the card fades up into place.
 *
 * One IntersectionObserver does it, its viewport cut off at the bar's top
 * (a negative bottom rootMargin), so "intersecting" means "some of it is
 * above the bar". A card that is out of the cut viewport is only marked when
 * it is BELOW it: one scrolled off the top of the screen keeps its full look,
 * or it would fade out on its way up and flicker back in on the way down.
 * Cards come and go with every page, so a MutationObserver hands new ones to
 * the observer. Nothing runs on a wide screen, which has no bottom bar.
 */
const SELECTOR = '.fcard, [data-news-card], [data-trade]';

export function useBelowBarFade() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    const phone = window.matchMedia('(max-width: 767px)');
    let io: IntersectionObserver | null = null;
    let seen = new WeakSet<Element>();
    let raf = 0;

    const watchNew = () => {
      raf = 0;
      if (!io) return;
      document.querySelectorAll(SELECTOR).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        io!.observe(el);
      });
    };

    const stop = () => {
      io?.disconnect();
      io = null;
      seen = new WeakSet<Element>();
      document.querySelectorAll('[data-below-bar]').forEach((el) => el.removeAttribute('data-below-bar'));
    };

    const start = () => {
      stop();
      if (!phone.matches) return;
      const bar = document.querySelector('[data-bottom-bar]');
      const barTop = bar ? bar.getBoundingClientRect().top : window.innerHeight - 80;
      const cut = Math.max(0, Math.round(window.innerHeight - barTop));
      io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const below = !e.isIntersecting && !!e.rootBounds && e.boundingClientRect.top >= e.rootBounds.bottom;
          if (below) e.target.setAttribute('data-below-bar', '');
          else e.target.removeAttribute('data-below-bar');
        }
      }, { rootMargin: `0px 0px -${cut}px 0px` });
      watchNew();
    };

    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(watchNew); });
    mo.observe(document.body, { childList: true, subtree: true });
    // The bar is drawn a moment after the first render; measure once it is.
    const first = window.setTimeout(start, 300);
    let resizeT = 0;
    const onResize = () => { window.clearTimeout(resizeT); resizeT = window.setTimeout(start, 200); };
    window.addEventListener('resize', onResize);
    phone.addEventListener?.('change', start);

    return () => {
      window.clearTimeout(first);
      window.clearTimeout(resizeT);
      if (raf) cancelAnimationFrame(raf);
      mo.disconnect();
      window.removeEventListener('resize', onResize);
      phone.removeEventListener?.('change', start);
      stop();
    };
  }, []);
}
