/**
 * A LONG NAME GETS SMALLER, NOT THE PILL WIDER (14 Dec 2026). Martin, with the
 * chart screen's index pill and option pill side by side: "Make these two
 * buttons smaller and of equal width ... Keep them uniformly sized and with a
 * gap in between to make them look neat" (index.css, TWO PILLS OF ONE SIZE).
 * The two pills are now half the row each, 169pt on his phone, and the names
 * are 15px. "NIFTY 26150 CE" fits with room to spare, but "SENSEX 85000 CE",
 * "BANK NIFTY 58500 PE", a FIN NIFTY or MIDCAP NIFTY contract or a stock's do
 * not, and an ellipsis there would hide the strike, the one part that tells
 * two contracts apart. So a name that does not fit its pill is set smaller,
 * half a pixel at a time, until it does, down to 10px (below that it is
 * cut with an ellipsis rather than become unreadable). The names were made
 * a fifth smaller the same day (15px to 12, Martin: "Reduce the size of the
 * spot and option texts by 20%"), and the floor came down with them, 12 to
 * 10, so a long name still has room to shrink. Short names keep the
 * 12px the CSS gives them.
 *
 * Only on the chart screen without its card (data-flat-chart, a phone); a
 * name anywhere else has its size given back. Measured again when a name
 * changes, when a tab is switched (data-head-tab) and when the head changes
 * size. The size is set on the name's own span, which the CSS lays out as a
 * block that fills what its button leaves it, so its box is the room the
 * name has.
 */
const MIN_PX = 10;
const STEP = 0.5;

function fit(head: HTMLElement) {
  const flat = !!head.closest('[data-flat-chart]') && window.innerWidth < 768;
  head.querySelectorAll<HTMLElement>("[data-ctab] [data-head='name']").forEach((name) => {
    name.style.removeProperty('font-size');
    if (!flat) return;
    let size = parseFloat(getComputedStyle(name).fontSize) || 12;
    // Fitted as semibold, the weight it has on the pill, whichever state it
    // is in: the name off the pill is lighter and narrower, and fitted at
    // its own weight a long name came out a size bigger off the pill than
    // on it, changing size (and so place) at every switch (Martin, 15 Dec
    // 2026: "Keep the text and icons on the tab fixed"; index.css, THE NAMES
    // STAY PUT). The weight is given back after measuring.
    name.style.fontWeight = '600';
    // The text's own width against its box's, both to the fraction of a
    // pixel. scrollWidth and clientWidth are rounded to whole pixels, so
    // "BANK NIFTY 58500 PE" at 12.5px read as fitting (127 in 127) while
    // its 126.9 of text in a 126.5 box drew the ellipsis. Both are measured
    // as drawn, so a transform (the page easing in) scales them alike.
    const range = document.createRange();
    range.selectNodeContents(name);
    const over = () => range.getBoundingClientRect().width > name.getBoundingClientRect().width + 0.01;
    while (over() && size > MIN_PX) {
      size = Math.max(MIN_PX, size - STEP);
      name.style.fontSize = `${size}px`;
    }
    range.detach();
    name.style.removeProperty('font-weight');
  });
}

export function initFitHeadNames() {
  if (typeof window === 'undefined' || !('ResizeObserver' in window) || !('MutationObserver' in window)) return;
  const seen = new WeakSet<Element>();
  const ro = new ResizeObserver((entries) => { for (const e of entries) fit(e.target as HTMLElement); });
  const watch = (head: HTMLElement) => {
    if (seen.has(head)) return;
    seen.add(head);
    ro.observe(head);
    // Names and tab states only: the size this sets is a style attribute on
    // the span, which this does not listen for, so it cannot set itself off.
    new MutationObserver(() => fit(head)).observe(head, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-head-tab'],
    });
    fit(head);
  };
  const scan = () => document.querySelectorAll<HTMLElement>('[data-chart-head]').forEach(watch);
  // Once a frame at most, as cardEdgeLine does: the page's DOM changes
  // many times a second while the chart is live.
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  }).observe(document.body, { childList: true, subtree: true });
  scan();
}
