// LEAVE GUARD: lets one screen hold a move to another screen (the Control
// Center's "save or discard?" box, 11 Dec 2026).
//
// The Back gesture is the hard case. It fires popstate AFTER the address has
// changed, and wouter swaps the page from its own popstate listener. That
// listener runs synchronously and unmounts the screen, so a listener the screen
// adds itself is removed before its turn comes (tested: it never ran). This
// module is imported by App.tsx, so its listener is added at load time, before
// wouter subscribes. It therefore runs first and can stop the event before
// wouter sees it.

type Guard = (target: string) => boolean; // true = held

let guard: Guard | null = null;
let home = '';

export function setLeaveGuard(g: Guard | null) {
  guard = g;
  home = window.location.pathname + window.location.search;
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (e) => {
    if (!guard) return;
    const now = window.location.pathname + window.location.search;
    if (now === home) return;
    const target = now + window.location.hash;
    if (!guard(target)) return;
    e.stopImmediatePropagation();
    // Put the address back while the box is up. Native replaceState, so wouter
    // hears nothing and the page stays where it is.
    History.prototype.replaceState.call(window.history, window.history.state, '', home);
  }, true);
}
