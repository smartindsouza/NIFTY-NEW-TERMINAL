// @ts-nocheck
// THE OPENED DROPDOWN LIST IS THE APP'S OWN (16 Dec 2026). Martin, after every
// dropdown was given one pill design: "Make the opened dropdown list
// neumorphic too, not the iPhone menu". A <select>'s open list belongs to the
// browser (on his iPhone, iOS's grey menu) and cannot be styled. So the
// selects stay real selects, with their value, their change event and their
// meaning to a screen reader, and only the opening is taken over: the tap is
// stopped before the browser acts on it and a raised card of rows is drawn
// under the pill, the chosen row pressed in and in the accent colour. A pick
// sets the select and fires the same input and change events the browser
// would, so no screen that uses a select had to change, and a new select gets
// this without any code.
// The two shadows are !important because the terminal's light theme has a
// blanket ".light * { box-shadow: none !important }", which left the list flat
// the first time it was drawn.
// Plain JavaScript on purpose (hence no type checking): the same text is
// pasted into fundamentals/public/index.html, which is a separate app with no
// build step. A change here is made there too.
export function neuSelect(T) {
  let open = null, lastToggle = 0, touch = null;
  const st = document.createElement('style');
  st.textContent = `
.nsel{position:fixed;z-index:2147483000;box-sizing:border-box;margin:0;padding:6px;list-style:none;border-radius:16px;background:var(${T.card});color:var(${T.ink});
  box-shadow:6px 6px 14px var(${T.shade}),-5px -5px 12px var(${T.glow}) !important;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;
  font-size:13px;font-weight:600;line-height:1.3;text-align:left;transform-origin:top center;animation:nsel-in .14s ease-out}
.nsel[data-up]{transform-origin:bottom center}
.nsel li{padding:10px 12px;border-radius:11px;cursor:pointer;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
.nsel li+li{margin-top:2px}
.nsel li[data-hi]{background:color-mix(in srgb,var(${T.ink}) 6%,transparent)}
.nsel li[aria-selected=true]{color:var(${T.acc});box-shadow:inset 2px 2px 5px var(${T.shade}),inset -2px -2px 5px var(${T.glow}) !important}
.nsel li[aria-disabled=true]{opacity:.4;pointer-events:none}
@keyframes nsel-in{from{opacity:0;transform:scale(.96)}}
@media(prefers-reduced-motion:reduce){.nsel{animation:none}}`;
  document.head.appendChild(st);

  const usable = (el) => el && el.tagName === 'SELECT' && !el.multiple && !(el.size > 1) && !el.disabled && T.on();
  const close = () => { if (open) { open.el.remove(); open = null; } };
  const choose = (i) => {
    const sel = open && open.sel;
    close();
    if (!sel || !sel.isConnected || sel.selectedIndex === i) return;
    sel.selectedIndex = i;
    // What the browser's own menu sends on a pick. React's onChange and a plain
    // listener both hear these, so nothing that reads the select has to know.
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const hi = (i) => { if (!open) return; const k = [...open.el.children]; k.forEach((li) => li.removeAttribute('data-hi')); const li = k.find((x) => +x.dataset.i === i); if (li) { li.setAttribute('data-hi', ''); li.scrollIntoView({ block: 'nearest' }); open.hi = i; } };
  const show = (sel) => {
    close();
    const ul = document.createElement('ul');
    ul.className = 'nsel'; ul.setAttribute('role', 'listbox');
    [...sel.options].forEach((o, i) => {
      if (o.hidden) return;
      const li = document.createElement('li');
      li.setAttribute('role', 'option'); li.dataset.i = i; li.textContent = o.label || o.textContent;
      li.setAttribute('aria-selected', i === sel.selectedIndex ? 'true' : 'false');
      if (o.disabled) li.setAttribute('aria-disabled', 'true');
      ul.appendChild(li);
    });
    ul.addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) choose(+li.dataset.i); });
    document.body.appendChild(ul);
    // Under the select and as wide as it (never narrower than 160, never past
    // the screen's edge); above it when there is more room there.
    const r = sel.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const w = Math.min(Math.max(r.width, 160), vw - 16);
    ul.style.width = w + 'px';
    ul.style.left = Math.max(8, Math.min(r.left, vw - 8 - w)) + 'px';
    const below = vh - r.bottom - 14, above = r.top - 14, up = below < 170 && above > below;
    ul.style.maxHeight = Math.max(120, Math.min(320, up ? above : below)) + 'px';
    if (up) { ul.setAttribute('data-up', ''); ul.style.bottom = (vh - r.top + 6) + 'px'; } else ul.style.top = (r.bottom + 6) + 'px';
    open = { sel, el: ul, hi: sel.selectedIndex };
    const cur = ul.querySelector('[aria-selected=true]'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  };
  const toggle = (sel) => {
    const now = Date.now(); if (now - lastToggle < 350) return; lastToggle = now;
    if (open && open.sel === sel) close(); else show(sel);
  };

  // A finger: the phone opens its own menu after the touch ends, so that is
  // the moment to stop it. A touch that moved was a scroll and is left alone.
  document.addEventListener('touchstart', (e) => { const t = e.touches[0]; touch = usable(e.target) ? { x: t.clientX, y: t.clientY } : null; }, { capture: true, passive: true });
  document.addEventListener('touchend', (e) => {
    if (!touch || !usable(e.target)) return;
    const t = e.changedTouches[0], moved = Math.hypot(t.clientX - touch.x, t.clientY - touch.y); touch = null;
    if (moved > 10) return;
    e.preventDefault(); toggle(e.target);
  }, { capture: true, passive: false });
  // A mouse: the menu opens on the press.
  document.addEventListener('mousedown', (e) => { if (e.button === 0 && usable(e.target)) { e.preventDefault(); toggle(e.target); } }, true);
  document.addEventListener('click', (e) => { if (usable(e.target)) e.preventDefault(); }, true);
  document.addEventListener('pointerdown', (e) => { if (open && !open.el.contains(e.target) && e.target !== open.sel) close(); }, true);
  document.addEventListener('keydown', (e) => {
    if (open) {
      const n = open.sel.options.length;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); hi(Math.min(n - 1, open.hi + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); hi(Math.max(0, open.hi - 1)); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(open.hi); }
      else if (e.key === 'Tab') close();
    } else if (usable(e.target) && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show(e.target); }
  }, true);
  // The list is pinned to where the select was; if the page moves under it, it goes.
  window.addEventListener('scroll', (e) => { if (open && !(e.target instanceof Node && open.el.contains(e.target))) close(); }, true);
  window.addEventListener('resize', close);
}

/** The terminal's own tokens; only under the neumorphic theme, where the pill design applies. */
export function initNeuSelect() {
  neuSelect({ on: () => document.documentElement.classList.contains('neu'), card: '--card', ink: '--foreground', acc: '--primary', shade: '--neu-shade', glow: '--neu-glow' });
}
