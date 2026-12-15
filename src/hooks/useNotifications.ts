import { useState, useEffect, useCallback } from "react";
import { notificationService, SavedNotification } from "../lib/notificationService";

// SERVER ALERTS IN THE LIST (16 Dec 2026). Martin: "I don't find any breaker
// blocks or SS reversal notifications as well as system messages. There is only
// order confirmation. Pls check and fix it."
//
// WHY THEY WERE NEVER THERE: the breaker-block and Swap-Sweep alerts were written
// into this browser's list only if the app was open ON SCREEN at the minute one
// formed (SetupAlerts), then deleted after 10 minutes and again on every reload
// (session-scoped "observations"). On the phone, where the app reloads all the
// time, that is never. And "system" was written by nothing but a test button.
//
// NOW: both come from the server, which keeps every alert it found
// (setup_alerts) and every message the app sent him on Telegram (app_notices),
// for the last 7 days. So the list is the same on every device and nothing
// vanishes. Order confirmations stay in this browser's own list, as before.
// Read / cleared state of the server items is kept per device in localStorage.
const READ_KEY = "notifServerRead";
const CLEARED_KEY = "notifServerClearedAt";
const FIRST_KEY = "notifServerFirstSeen";
const SRV = "srv:";

const loadRead = (): Set<string> => {
  try { const v = JSON.parse(localStorage.getItem(READ_KEY) || "[]"); return new Set(Array.isArray(v) ? v : []); } catch { return new Set(); }
};
const saveRead = (s: Set<string>) => { try { localStorage.setItem(READ_KEY, JSON.stringify([...s].slice(-600))); } catch { } };
const num = (k: string) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } };

// One poll shared by every user of the hook (the header badge and the page).
let feed: { alerts: any[]; notices: any[] } = { alerts: [], notices: [] };
let polling = false;
async function pollFeed() {
  try {
    const r = await fetch(`/api/notifications/feed?since=${num(CLEARED_KEY)}`);
    if (!r.ok) return;
    const j = await r.json();
    feed = { alerts: j.alerts || [], notices: j.notices || [] };
    window.dispatchEvent(new Event("notifications-updated"));
  } catch { /* next poll */ }
}
function startPolling() {
  if (polling || typeof window === "undefined") return;
  polling = true;
  // Items already on the server the first time this device looks are not "new":
  // they start read, so the badge does not open at 14.
  if (!num(FIRST_KEY)) { try { localStorage.setItem(FIRST_KEY, String(Date.now())); } catch { } }
  void pollFeed();
  window.setInterval(() => { if (document.visibilityState === "visible") void pollFeed(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void pollFeed(); });
}

function serverItems(): SavedNotification[] {
  const read = loadRead(), first = num(FIRST_KEY), cleared = num(CLEARED_KEY);
  const alerts = feed.alerts.filter(a => a.at > cleared).map(a => ({
    id: `${SRV}a:${a.id}`, type: "divergence" as const, title: a.title, body: a.body,
    timestamp: new Date(a.at).toISOString(), read: read.has(`${SRV}a:${a.id}`) || a.at < first,
    metadata: { source: "setup-alert", timeframe: a.tf, kind: a.kind, dir: a.dir },
  }));
  const notices = feed.notices.filter(n => n.at > cleared).map(n => {
    const [head, ...rest] = String(n.text).split("\n");
    return {
      id: `${SRV}n:${n.id}`, type: "system" as const, title: head.slice(0, 120), body: rest.join("\n").trim() || (head.length > 120 ? head : ""),
      timestamp: new Date(n.at).toISOString(), read: read.has(`${SRV}n:${n.id}`) || n.at < first, metadata: undefined,
    };
  });
  return [...alerts, ...notices];
}

function merged(): SavedNotification[] {
  // A setup alert this device also caught live is the same alert: the server copy wins.
  const local = notificationService.getHistory().filter(n => n.metadata?.source !== "setup-alert");
  return [...local, ...serverItems()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export function useNotifications() {
  const [notifications, setNotifications] = useState<SavedNotification[]>([]);

  useEffect(() => {
    startPolling();
    setNotifications(merged());
    const handleUpdate = () => setNotifications(merged());
    window.addEventListener("notifications-updated", handleUpdate);
    return () => window.removeEventListener("notifications-updated", handleUpdate);
  }, []);

  const refresh = useCallback(() => window.dispatchEvent(new Event("notifications-updated")), []);

  return {
    notifications,
    addNotification: (type: SavedNotification["type"], title: string, body: string, metadata?: any) =>
      notificationService.add(type, title, body, metadata),
    markAsRead: (id: string) => {
      if (id.startsWith(SRV)) { const s = loadRead(); s.add(id); saveRead(s); refresh(); }
      else notificationService.markAsRead(id);
    },
    markAllAsRead: () => {
      const s = loadRead(); for (const n of serverItems()) s.add(n.id); saveRead(s);
      notificationService.markAllAsRead();
      refresh();
    },
    clearAll: () => {
      // Server items cannot be deleted from here; "clear" hides everything up to now on this device.
      try { localStorage.setItem(CLEARED_KEY, String(Date.now())); } catch { }
      feed = { alerts: [], notices: [] };
      notificationService.clearAll();
      refresh();
    },
    unreadCount: notifications.filter((n) => !n.read).length,
  };
}
