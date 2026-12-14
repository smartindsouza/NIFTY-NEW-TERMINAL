/**
 * WHERE EACH CARD'S LIT TOP EDGE BEGINS ON ITS BODY (13 Dec 2026). Martin, with
 * Home's "Today's bias" card in the light theme: "Add the inner shadows to
 * every card as well" — the crisp white line just inside the top edge that the
 * uncoloured buttons have.
 *
 * A folder card is drawn in layers: the title tab and the accent chip behind,
 * the body (.fcard::before) in front of them, its top-left corner tucked over
 * the tab's foot. The tab and its S-curve carry their own line (index.css).
 * The body's top edge is only an edge from where the S-curve lands on it to
 * the right-hand corner; to its left the body runs on into the tab, and a line
 * there would cut the card in two. CSS cannot know where the curve lands (the
 * tab is as wide as its title, within limits), so this measures it: the tab's
 * right edge plus the curve's width, written on the card as --fc-line-x for
 * the body line's mask. Measured again whenever a card or its tab changes
 * size, and for every card added to the page later.
 *
 * The chart page and ScalperX are built the same way without being .fcard:
 * a tab, and a 34px strip of body laid over its foot (data-chart-head-body;
 * in ScalperX the body itself, data-scalp-body, which is laid over its strip). Their strips get the same measure, from their tabs.
 */
const SLOPE = 56; // --fc-slope

const TARGETS: { sel: string; tab: (el: HTMLElement) => HTMLElement | null }[] = [
  { sel: '.fcard', tab: (el) => el.querySelector<HTMLElement>(':scope > .fcard-top > .fcard-tab, :scope > .fcard-top > [data-slot="card-header"]') },
  { sel: '[data-chart-head-body]', tab: (el) => el.closest('[data-chart-head]')?.querySelector<HTMLElement>("[data-ctab='spot']") ?? null },
  { sel: '[data-scalp-body]', tab: (el) => el.closest('[data-scalp-card]')?.querySelector<HTMLElement>("[data-scalp='tab']") ?? null },
  // The option chain's sheet, for where its card's top-edge glow begins: at
  // the foot of the chart page's index tab curve, which stands above it.
  { sel: "[data-chain-sheet='open-top']", tab: () => document.querySelector<HTMLElement>("[data-chart-head] [data-ctab='spot']") },
];

// FROM THE LAYOUT, NOT FROM THE SCREEN (14 Dec 2026). Martin, with Terminal
// Control's "Whitelist IP" card, the body's white line starting under the
// tab's curve instead of at its foot: "There are still some glitches in the
// card designs ... fix them for good this time". The line was placed from
// getBoundingClientRect, which is the box as drawn, transforms and all: a
// card measured while its page was still easing in (page-fade-in) or a
// sheet sliding up came out short by the animation's scale, and nothing
// re-measured it after, because neither box changed SIZE when the animation
// ended. On the Whitelist card the line began at 235 for a curve whose foot
// is at 255. offsetLeft and offsetWidth are the layout's own figures, which
// no transform changes, and they are what the curve (a ::after placed off
// the tab's right edge) is drawn from.
function layoutLeft(n: HTMLElement | null): number {
  let x = 0;
  for (let e: HTMLElement | null = n; e; e = e.offsetParent as HTMLElement | null) x += e.offsetLeft;
  return x;
}
function measure(el: HTMLElement, tab: HTMLElement | null) {
  if (!tab) { el.style.removeProperty('--fc-line-x'); return; }
  const x = layoutLeft(tab) + tab.offsetWidth - layoutLeft(el) + SLOPE - 1;
  el.style.setProperty('--fc-line-x', `${Math.round(x)}px`);
}

export function initCardEdgeLine() {
  if (typeof window === 'undefined' || !('ResizeObserver' in window)) return;
  const seen = new WeakSet<Element>();
  // Each observed box (the element or its tab) -> the elements to re-measure.
  const owners = new Map<Element, { el: HTMLElement; tab: (el: HTMLElement) => HTMLElement | null }[]>();
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) for (const o of owners.get(e.target) || []) measure(o.el, o.tab(o.el));
  });
  const watch = (box: Element, o: { el: HTMLElement; tab: (el: HTMLElement) => HTMLElement | null }) => {
    const list = owners.get(box);
    if (list) list.push(o); else { owners.set(box, [o]); ro.observe(box); }
  };
  const scan = () => {
    for (const t of TARGETS) {
      document.querySelectorAll<HTMLElement>(t.sel).forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        // The card's glow layer (index.css, NO GLOW FROM THE ACCENT TAB):
        // put in once, first, so React's own children keep their order.
        if (t.sel === '.fcard' && !el.querySelector(':scope > .fcard-glow')) {
          const g = document.createElement('div');
          g.className = 'fcard-glow';
          g.setAttribute('aria-hidden', 'true');
          el.prepend(g);
        }
        const o = { el, tab: t.tab };
        watch(el, o);
        const tab = t.tab(el);
        if (tab) watch(tab, o);
        measure(el, tab);
      });
    }
  };
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  }).observe(document.body, { childList: true, subtree: true });
  scan();
}
