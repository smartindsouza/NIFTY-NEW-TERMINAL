import { useEffect, useState } from "react";

// Injected by the `define` block in vite.config.ts at build time.
declare const __BUILD_ID__: string;

/** The build this running copy was made from. */
export const RUNNING_BUILD_ID: string = typeof __BUILD_ID__ !== "undefined" ? __BUILD_ID__ : "";

// Is this running copy the deployed one? The bundle carries its build ID; the
// server's dist/version.json carries the deployed build's. Fetched uncached.
// Different = an older copy is still running (an app left open across a deploy,
// or a phone holding a cached copy).
export function useDeployedVersion() {
  const [deployed, setDeployed] = useState<{ id: string; version?: string | null; sha: string | null; builtAt: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const r = await fetch(`/version.json?ts=${Date.now()}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const d = await r.json();
        if (alive && d?.id) { setDeployed(d); setFailed(false); }
      } catch (e) { if (alive) setFailed(true); }
    };
    check();
    const t = setInterval(check, 60000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return { deployed, failed };
}

// FORCE UPDATE: drop the service worker's cached files and reload past every
// cache. Settings live in localStorage, which is deliberately not touched.
export async function forceUpdate() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
    await Promise.all(regs.map((r) => r.update().catch(() => {})));
  } catch (e) {}
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) {}
  const u = new URL(window.location.href);
  u.searchParams.set('v', String(Date.now()));
  window.location.replace(u.toString());
}

/** A newer build is deployed than the one running here (null while unknown). */
export function useUpdateAvailable(): { available: boolean; version: string | null } {
  const { deployed } = useDeployedVersion();
  const available = !!(deployed && RUNNING_BUILD_ID && deployed.id !== RUNNING_BUILD_ID);
  return { available, version: deployed?.version ?? null };
}
