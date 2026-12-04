import { useState, useEffect } from 'react';
import { performanceTracker } from '../lib/performanceTracker';

export type WsStatus = 'Connecting' | 'Connected' | 'Reconnecting' | 'Failed';

let globalWsStatus: WsStatus = 'Connecting';
let activeWs: WebSocket | null = null;
const messageListeners = new Set<(msg: any) => void>();

// PRICE-AGE MEASUREMENT (2 Nov 2026). On every tick the phone notes how old the
// price is: since the server sent it, and since the exchange stamped it — both
// in SERVER time (the phone clock is corrected with a ping each minute). Every
// 30 s a summary goes to /api/diag/latency/client. Diagnostic only.
const lat = { offset: 0, rtt: null as number | null, net: [] as number[], total: [] as number[], gaps: [] as number[], lastAt: 0, started: false };
const q = (a: number[], p: number) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const sum = (a: number[]) => ({ p50: q(a, 0.5), p90: q(a, 0.9), max: a.length ? Math.max(...a) : null });
function startLatencyProbe() {
  if (lat.started) return; lat.started = true;
  // Clock correction: 4 pings, keep the fastest (the error is at most half its
  // round trip). A slow ping is ignored rather than averaged in.
  const sync = async () => {
    let best: { rtt: number; off: number } | null = null;
    for (let k = 0; k < 4; k++) {
      try {
        const t0 = Date.now(); const r = await fetch('/api/diag/time', { cache: 'no-store' }); const d = await r.json(); const t1 = Date.now();
        if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, off: d.now - (t0 + t1) / 2 };      // server minus phone
      } catch { }
    }
    if (best) { lat.rtt = best.rtt; lat.offset = best.off; }
  };
  void sync(); setInterval(sync, 60000);
  setInterval(() => {
    if (!lat.net.length && !lat.total.length) return;
    const body = { device: navigator.userAgent.replace(/^.*?\(([^)]*)\).*$/, '$1').slice(0, 60), visible: document.visibilityState === 'visible',
      rttMs: lat.rtt, ticks: lat.net.length, net: sum(lat.net), total: sum(lat.total), gap: sum(lat.gaps) };
    lat.net = []; lat.total = []; lat.gaps = [];
    fetch('/api/diag/latency/client', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { });
  }, 30000);
}
function noteTickAge(data: any) {
  if (!data || (data.type !== 'tick' && data.type !== 'optionTick') || typeof data.srvTs !== 'number') return;
  const now = Date.now() + lat.offset;                              // phone receipt, in server time
  lat.net.push(now - data.srvTs);
  if (typeof data.exTs === 'number' && data.exTs > 0) lat.total.push(now - data.exTs);
  if (data.type === 'tick' && data.symbol === 'NSE:NIFTY 50') { if (lat.lastAt) lat.gaps.push(now - lat.lastAt); lat.lastAt = now; }
  if (lat.net.length > 5000) { lat.net.shift(); lat.total.shift(); }
}

export function getWsDiagnostics() {
  return { status: globalWsStatus };
}

/**
 * Subscribes a specific trading symbol to the WebSocket tick stream.
 * Only one active chart symbol is subscribed at any given time.
 */
let pendingSubscription: string | null = null;

export function subscribeToTicks(symbol: string) {
  // Enforce diagnostic limits
  performanceTracker.subscribeToSymbol(symbol);
  
  if (activeWs && activeWs.readyState === WebSocket.OPEN) {
    console.log(`[WS Client] Sending active subscription for: ${symbol}`);
    activeWs.send(JSON.stringify({ type: 'subscribe', symbol }));
    pendingSubscription = null;
  } else {
    pendingSubscription = symbol;
  }
}

/**
 * Registers an event listener callback for incoming WebSocket push messages.
 */
export function addWsMessageListener(callback: (msg: any) => void) {
  messageListeners.add(callback);
  return () => {
    messageListeners.delete(callback);
  };
}

// THE LIVE LINE, OWNED BY THE PAGE, NOT BY A SCREEN (4 Dec 2026).
//
// Martin: "The candlestick sometimes show odd when the chart is open for a long
// time". The candles between the 15-second checks are drawn from the prices on
// this line, so a line that has stopped carrying prices draws a flat, wrong
// candle until the next check rewrites it. Two ways it could stop, both fixed:
//
// IT WAS OWNED BY WHICHEVER SCREEN OPENED IT. The line was opened by the first
// component to use this hook (the header, in practice) and only that component
// opened it again when it dropped — and not at all once that component had left
// the screen. Now the page opens it, once, and always opens it again.
//
// A LINE CAN GO SILENT WITHOUT CLOSING. A phone that sleeps, or changes network
// (Wi-Fi to mobile data in the showroom), can leave the line looking open with
// nothing coming through it: the "closed" event comes minutes later, or never.
// The server says something every 10 seconds (a heartbeat, beside the prices),
// so 25 seconds of silence while the page is on screen means the line is dead:
// it is closed and a new one opened at once. And when the page comes back on
// screen it gets a second and a half to hear from the line; if it hears nothing
// the line is replaced straight away, rather than after 25 seconds.
//
// The hook below is now only a window onto the line's state. It used to set the
// time of the last heartbeat into the state of every component using it — the
// app itself among them — so the whole app was drawn again every 30 seconds for
// a clock nobody showed. Only a change of state is passed on now.

const statusListeners = new Set<(s: WsStatus) => void>();
let started = false, reconnectTimer: any = null, attempt = 0;
let lastMsgAt = Date.now(), reconnects = 0, silentCloses = 0;
const SILENT_MS = 25000;

function setGlobalStatus(s: WsStatus) {
  if (globalWsStatus === s) return;
  globalWsStatus = s;
  statusListeners.forEach((f) => { try { f(s); } catch { } });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const backoff = Math.min(1000 * Math.pow(1.5, attempt), 30000);
  attempt++;
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connect(); }, backoff);
}

function connect() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  setGlobalStatus(attempt === 0 ? 'Connecting' : 'Reconnecting');
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws: WebSocket;
  try { ws = new WebSocket(`${protocol}//${window.location.host}/api/ws`); }
  catch (e) { setGlobalStatus('Failed'); scheduleReconnect(); return; }
  activeWs = ws;
  lastMsgAt = Date.now();                       // the grace starts now

  ws.onopen = () => {
    if (activeWs !== ws) return;
    attempt = 0;
    lastMsgAt = Date.now();
    setGlobalStatus('Connected');
    // Re-subscribe to any active tracking symbol upon reconnection
    if (pendingSubscription) {
      ws.send(JSON.stringify({ type: 'subscribe', symbol: pendingSubscription }));
      pendingSubscription = null;
    } else {
      const activeSubscriptions = performanceTracker.getWsSubscriptions();
      if (activeSubscriptions.length > 0) {
        ws.send(JSON.stringify({ type: 'subscribe', symbol: activeSubscriptions[0] }));
      }
    }
  };

  ws.onclose = () => {
    if (activeWs !== ws) return;                // an old line, already replaced
    setGlobalStatus('Failed');
    scheduleReconnect();
  };

  ws.onerror = (err) => {
    console.error("[WS Client] Error encountered:", err);
  };

  ws.onmessage = (event) => {
    if (activeWs !== ws) return;
    lastMsgAt = Date.now();
    try {
      const data = JSON.parse(event.data);
      try { startLatencyProbe(); noteTickAge(data); } catch { }
      setGlobalStatus('Connected');
      // Distribute events to all active chart or option listeners
      messageListeners.forEach((listener) => {
        try {
          listener(data);
        } catch (err) {
          console.error("[WS Listener Error]", err);
        }
      });
    } catch (e) {
      console.error("[WS JSON Error]", e);
    }
  };
}

/** Throw the line away and open a new one now. */
function reconnectNow(why: string) {
  const old = activeWs;
  activeWs = null;
  if (old) { try { old.onopen = null; old.onclose = null; old.onmessage = null; old.onerror = null; old.close(); } catch { } }
  reconnects++;
  console.warn(`[WS Client] new line: ${why}`);
  attempt = 0;
  connect();
}

function ensureStarted() {
  if (started) return;
  started = true;
  connect();
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const ws = activeWs, quiet = Date.now() - lastMsgAt;
    if (!ws) { if (!reconnectTimer) connect(); return; }
    if (ws.readyState === WebSocket.OPEN && quiet > SILENT_MS) { silentCloses++; reconnectNow(`nothing heard for ${Math.round(quiet / 1000)} s`); }
    else if (ws.readyState === WebSocket.CONNECTING && quiet > 15000) reconnectNow('still connecting after 15 s');
  }, 5000);
  const onBack = () => {
    if (document.visibilityState !== 'visible') return;
    const backAt = Date.now();
    setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      const ws = activeWs;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) { reconnectNow('back on screen, line closed'); return; }
      if (ws.readyState === WebSocket.OPEN && lastMsgAt < backAt && Date.now() - lastMsgAt > 12000) reconnectNow('back on screen, line silent');
    }, 1500);
  };
  document.addEventListener('visibilitychange', onBack);
  window.addEventListener('pageshow', onBack);
  window.addEventListener('online', () => {
    const ws = activeWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) reconnectNow('network back');
  });
}

/** For the chart's health report: how long the line has been quiet, and how often it was replaced. */
export function wsHealth() {
  return { quietS: Math.round((Date.now() - lastMsgAt) / 1000), reconnects, silentCloses, status: globalWsStatus };
}

export function useGlobalWebSocket() {
  const [status, setStatus] = useState<WsStatus>(globalWsStatus);
  const [lastUpdate, setLastUpdate] = useState<string>('');

  useEffect(() => {
    ensureStarted();
    const onStatus = (s: WsStatus) => {
      setStatus(s);
      if (s === 'Connected') setLastUpdate(new Date().toLocaleTimeString());
    };
    statusListeners.add(onStatus);
    setStatus(globalWsStatus);
    return () => { statusListeners.delete(onStatus); };
  }, []);

  return { status, lastUpdate };
}
