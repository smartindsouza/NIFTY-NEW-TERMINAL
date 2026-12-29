// The page's side of the passcode lock (29 Dec 2026). The lock itself is on the
// server (server/app_lock.ts); this only asks it where it stands and tells the
// screen (components/AppLock.tsx) when a request was refused for want of it.
export type LockStatus = { ok: boolean; set: boolean; on: boolean; locked: boolean; needsPin: boolean };

const listeners = new Set<() => void>();
/** A request came back "locked": the 30 days ran out, or the passcode was changed elsewhere. */
export function noteLocked() { rememberOpen(false); listeners.forEach((f) => f()); }
export function onLocked(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

// Whether this device was let in last time. Only decides whether the app is drawn
// at once or after the server has answered; it opens nothing by itself.
const KEY = 'app_lock_open';
export const wasOpen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const rememberOpen = (v: boolean) => { try { v ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* asked each time */ } };

export async function lockStatus(): Promise<LockStatus | null> {
  const stop = new AbortController(); const t = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await fetch('/api/lock/status', { cache: 'no-store', signal: stop.signal });
    const d = await r.json(); return d?.ok ? d : null;
  } catch { return null; } finally { clearTimeout(t); }
}
/** '' when it worked, else what to tell him. */
export async function lockPost(what: 'open' | 'set' | 'close', body: object = {}): Promise<string> {
  try {
    const r = await fetch(`/api/lock/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json(); return d?.ok ? '' : d?.error || 'That did not work. Try again.';
  } catch { return 'No connection. Try again.'; }
}
