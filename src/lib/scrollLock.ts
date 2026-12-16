import { useEffect, type RefObject } from 'react';

// A CARD UP, THE PAGE STILL (19 Nov 2026). Martin, of the horizontal line's
// settings card: "disable the screen scrolling behind it". While a card is open
// the page under it cannot be scrolled: the page and the body are told not to
// scroll, and a drag is cancelled unless it is inside the card, on something in
// it that scrolls by itself. Mount it with the card (it holds for as long as the
// card is there). The bottom row's cards on the chart page have their own,
// longer version of this: see THE PAGE STAYS STILL in AdvancedChart.
// ONE LOCK, COUNTED (22 Nov 2026). Martin: "the vertical scrolling gets stuck most
// of the time and I need to reload the app to fix it." Five things hold the page
// still while they are up (this card, the chart's bottom-row cards, the Option
// Chain, the Market Context sidebar, ScalperX) and each used to remember how the
// page was when IT opened and put that back when it closed. Two up at once, closed
// in the order they opened, left the page locked for good: the chain opens (page
// was free), a strike is tapped and ScalperX opens over it (page was "locked", so
// that is what it remembers), the chain closes and frees the page, and ScalperX,
// closed later, puts back "locked". Nothing was left to undo it but a reload.
// Now they all take the lock here. How the page was is remembered once, when the
// first of them takes it, and put back only when the last of them lets go.
let holders = 0, bounceHolders = 0;
let before: { ho: string; bo: string } | null = null;
let beforeBounce: { hb: string; bb: string } | null = null;
/** Holds the page still until the function it returns is called (once). `noBounce` also stops the bounce at its ends. */
export function lockPageScroll(noBounce = false): () => void {
  const html = document.documentElement, body = document.body;
  if (holders++ === 0) before = { ho: html.style.overflow, bo: body.style.overflow };
  html.style.overflow = 'hidden'; body.style.overflow = 'hidden';
  if (noBounce) {
    if (bounceHolders++ === 0) beforeBounce = { hb: html.style.overscrollBehavior, bb: body.style.overscrollBehavior };
    html.style.overscrollBehavior = 'none'; body.style.overscrollBehavior = 'none';
  }
  let done = false;
  return () => {
    if (done) return; done = true;
    if (noBounce && --bounceHolders === 0 && beforeBounce) { html.style.overscrollBehavior = beforeBounce.hb; body.style.overscrollBehavior = beforeBounce.bb; beforeBounce = null; }
    if (--holders === 0 && before) { html.style.overflow = before.ho; body.style.overflow = before.bo; before = null; }
  };
}

export function usePageScrollLock(card?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const unlock = lockPageScroll();
    const onMove = (e: TouchEvent) => {
      const box = card?.current;
      let el = e.target as HTMLElement | null;
      if (box && el && box.contains(el)) {
        for (; el && el !== box.parentElement; el = el.parentElement) {
          if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return;
        }
      }
      if (e.cancelable) e.preventDefault();
    };
    document.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      document.removeEventListener('touchmove', onMove);
      unlock();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

// A LIST THAT SCROLLS UNDER THE FINGER WITHOUT WAITING FOR THE PAGE'S CODE
// (16 Dec 2026). Martin: "the scrolling inside the indicator lists etc are not
// very smooth as the scrolling that happen[s] on the open chart screen."
// A touchmove listener that may cancel the move ({ passive: false }) on the
// document, or on anything the list sits inside, makes the phone ask the page's
// code before it starts each scroll: the list waits for the main thread, and
// on the chart screens the main thread is busy drawing ticks. Other screens
// have no such listener, so their scrolls start at once. The chart page had
// three over its lists: the SL/TP line drag's (always on, on the document),
// pull-to-refresh's (on the page) and the open card's own guard (on the
// document, walking up the tree with getComputedStyle on every move).
// None of them has anything to do while a list is open: a see-through layer
// covers the chart, so no line can be dragged, and the page is locked, so
// there is nothing to pull. So a list says it is open (holdListOpen), and a
// cancelling listener put on with touchMoveGuard is taken off for that time
// and put back after.
let listsOpen = 0;
const listSubs = new Set<() => void>();
/** Says a scrolling list is open until the function it returns is called (once). */
export function holdListOpen(): () => void {
  listsOpen++; listSubs.forEach((f) => f());
  let done = false;
  return () => { if (done) return; done = true; listsOpen--; listSubs.forEach((f) => f()); };
}
/** True while a scrolling list is open over the chart (see holdListOpen). */
export const anyListOpen = () => listsOpen > 0;
/** A touchmove listener that can cancel the move, on `target`, except while a list is open. Returns its removal. */
export function touchMoveGuard(target: EventTarget, handler: (e: TouchEvent) => void): () => void {
  let on = false;
  const sync = () => {
    const want = listsOpen === 0;
    if (want && !on) { target.addEventListener('touchmove', handler as EventListener, { passive: false }); on = true; }
    else if (!want && on) { target.removeEventListener('touchmove', handler as EventListener); on = false; }
  };
  sync(); listSubs.add(sync);
  return () => { listSubs.delete(sync); if (on) target.removeEventListener('touchmove', handler as EventListener); on = false; };
}
/** What the open card's touchmove guard did, without a listener: a card with
 *  nothing in it that scrolls takes no pan at all (touch-action: none, taps
 *  still work), and what does scroll keeps its scroll to itself. Looked at once
 *  when the card opens and again shortly after, for content that arrives late.
 *  Returns the undo. */
export function stillCards(selector: string): () => void {
  const undo: (() => void)[] = [];
  const seen = new Set<HTMLElement>();
  const mark = () => {
    document.querySelectorAll<HTMLElement>(selector).forEach((card) => {
      let scrolls = false;
      for (const el of [card, ...Array.from(card.querySelectorAll<HTMLElement>('*'))]) {
        if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
          scrolls = true;
          if (!seen.has(el)) { seen.add(el); const o = el.style.overscrollBehavior; el.style.overscrollBehavior = 'contain'; undo.push(() => { el.style.overscrollBehavior = o; }); }
        }
      }
      if (!seen.has(card)) { seen.add(card); const t = card.style.touchAction; undo.push(() => { card.style.touchAction = t; }); }
      card.style.touchAction = scrolls ? '' : 'none';
    });
  };
  mark();
  const timer = setTimeout(mark, 400);
  return () => { clearTimeout(timer); undo.forEach((f) => f()); };
}
