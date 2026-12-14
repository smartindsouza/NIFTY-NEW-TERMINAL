import { useEffect } from 'react';

/**
 * CARDS FADE IN AS THEY RISE ABOVE THE BOTTOM BAR (13 Dec 2026). Martin:
 * "add a fade out animation for whatever cards or data behind and below the
 * bottom card. Make them fade in only when they are scrolled above the bottom
 * bar". On a phone, every card (folder cards, news articles, journal trades)
 * whose top is below the bar's top edge is marked data-below-bar, which
 * src/index.css draws hidden; as soon as any of it scrolls above that edge the
 * mark goes and the card comes up into place.
 *
 * AND EACH BUTTON POPS IN AND OUT ON ITS OWN (14 Dec 2026). Martin: "Each
 * card or button below the bottom bar must pop in one by one when scrolling
 * up. Everything must pop out when it's about to go behind the bottom bar
 * when scrolling down." So the buttons and tiles in the page (POP) are
 * watched one by one as well: each is marked while less than half of it is
 * above the bar's top edge, and pops (a small springy scale with the fade,
 * index.css) as it crosses. A card is still judged by its top, since a card
 * is often taller than the screen and must not vanish while it is being
 * read; what is in it pops in after it, one by one, as each part clears the
 * bar, and pops out ahead of it on the way down. When several cross in the
 * same frame (a quick flick) they are given a short stagger, top first, so
 * they still come in one after another.
 *
 * Two IntersectionObservers do it, their viewport cut off at the bar's top (a
 * negative bottom rootMargin). Something out of the cut viewport is only
 * marked when it is BELOW it: what is scrolled off the top of the screen
 * keeps its full look, or it would vanish on its way up and flicker back in
 * on the way down. Only what is in the page itself is watched, never the
 * bar, the header, the chart's tab row or anything in a fixed sheet or menu.
 * Cards and buttons come and go with every page, so a MutationObserver hands
 * new ones over. Nothing runs on a wide screen, which has no bottom bar.
 */
const CARDS = '.fcard, [data-news-card], [data-trade]';
const POP = 'button, [role="button"], [data-heatmap-tile]';
/** Inside one of these an element is not part of the scrolling page. */
const OUTSIDE = '.fixed, .sticky, [data-bottom-bar], [data-bottom-nav], [role="dialog"], [data-chart-head]';
const STAGGER_MS = 45;
const STAGGER_MAX = 6;

const inPage = (el: Element) => !!el.closest('[data-page-frame]') && !el.closest(OUTSIDE);

export function useBelowBarFade() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    const phone = window.matchMedia('(max-width: 767px)');
    let cards: IntersectionObserver | null = null;
    let pops: IntersectionObserver | null = null;
    let seen = new WeakSet<Element>();
    let raf = 0;
    /** The cut the observers were made with; null while there is no bar. */
    let usedCut: number | null = null;

    /* THE CUT FOLLOWS THE BAR (14 Dec 2026). ScalperX takes the bottom bar
       away, and the cut, measured once when the page opened, stayed where the
       bar had been: its Buy and Sell row, standing in that strip, was judged
       to be "below the bar" and hidden for good (Martin: "Bottom buy sell
       buttons in scalper x are removed"). The bar is now measured again on
       every change to the page, the observers are made afresh when it has
       moved, come or gone, and with no bar on screen nothing is hidden. */
    const barCut = (): number | null => {
      const bar = document.querySelector('[data-bottom-bar]') as HTMLElement | null;
      if (!bar) return null;
      const r = bar.getBoundingClientRect();
      if (r.height === 0 || r.top >= window.innerHeight) return null;
      return Math.max(0, Math.round(window.innerHeight - r.top));
    };

    const watchNew = () => {
      raf = 0;
      if (phone.matches && barCut() !== usedCut) { start(); return; }
      if (!cards || !pops) return;
      document.querySelectorAll(CARDS).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        if (inPage(el)) cards!.observe(el);
      });
      document.querySelectorAll(POP).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        if (!inPage(el) || el.matches(CARDS)) return;
        el.setAttribute('data-pop', '');
        pops!.observe(el);
      });
    };

    const stop = () => {
      cards?.disconnect();
      pops?.disconnect();
      cards = pops = null;
      seen = new WeakSet<Element>();
      document.querySelectorAll('[data-below-bar]').forEach((el) => el.removeAttribute('data-below-bar'));
      document.querySelectorAll('[data-pop]').forEach((el) => el.removeAttribute('data-pop'));
    };

    // What comes in together comes in one after another; what goes, goes at once.
    const apply = (shown: Element[], hidden: Element[]) => {
      shown.forEach((el, i) => {
        const h = el as HTMLElement;
        const delay = Math.min(i, STAGGER_MAX) * STAGGER_MS;
        h.style.transitionDelay = delay ? `${delay}ms` : '';
        el.removeAttribute('data-below-bar');
        // The delay is for this entrance only: left on, a button's own
        // colour change on a tap would wait for it too.
        if (delay) window.setTimeout(() => { if (!el.hasAttribute('data-below-bar')) h.style.transitionDelay = ''; }, delay + 600);
      });
      hidden.forEach((el) => {
        (el as HTMLElement).style.transitionDelay = '';
        el.setAttribute('data-below-bar', '');
      });
    };

    function start() {
      stop();
      usedCut = phone.matches ? barCut() : null;
      if (usedCut === null) return;
      const cut = usedCut;
      const rootMargin = `0px 0px -${cut}px 0px`;
      cards = new IntersectionObserver((entries) => {
        const shown: Element[] = [], hidden: Element[] = [];
        for (const e of entries) {
          const below = !e.isIntersecting && !!e.rootBounds && e.boundingClientRect.top >= e.rootBounds.bottom;
          if (below) hidden.push(e.target);
          else if (e.target.hasAttribute('data-below-bar')) shown.push(e.target);
        }
        apply(shown, hidden);
      }, { rootMargin });
      pops = new IntersectionObserver((entries) => {
        const shown: Element[] = [], hidden: Element[] = [];
        for (const e of entries) {
          // Below: less than half of it above the bar, the rest under it (not
          // off the top of the screen).
          const below = e.intersectionRatio < 0.5 && !!e.rootBounds && e.boundingClientRect.bottom > e.rootBounds.bottom;
          if (below) hidden.push(e.target);
          else if (e.target.hasAttribute('data-below-bar')) shown.push(e.target);
        }
        shown.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        apply(shown, hidden);
      }, { rootMargin, threshold: [0, 0.5, 1] });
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
