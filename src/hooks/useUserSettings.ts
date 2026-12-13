import { useState, useEffect, useCallback } from "react";

export interface UserSettings {
  soundAlerts: boolean;
  desktopNotifications: boolean;
  refreshInterval: number;
  chartTheme: 'cosmic' | 'neon' | 'monochrome';
  appTheme: 'dark' | 'light' | 'auto';
  accentColor: string;
  customFontUrl: string;
  strikeBuffer: number;
  highFpsMode: boolean;
  // Candle and volume colours. One pair drives both: the volume histogram uses
  // the same hues at lower opacity, so a green candle and its bar always agree.
  candleUpColor: string;
  candleDownColor: string;
  // ACCENT MODE (11 Dec 2026, Martin: "a button beside the accent color setting
  // that switches the entire color to accent color"). Red becomes the accent and
  // green becomes a light neutral (grey on the light theme, white on the dark),
  // on the chart's canvas and across the app's red/green classes. See
  // src/lib/accentMode.ts.
  accentMode: boolean;
  // NEUMORPHIC (13 Dec 2026, Martin: "add it as a switch instead of adding it
  // as a third option. So that even neumorphic themes has a dark and light
  // theme"). On top of whichever theme is showing: one soft surface, with
  // cards and buttons raised out of it by light and shadow. html.neu in
  // index.css.
  neumorphic: boolean;
  // What green becomes in accent mode, one per theme (Martin: "I want to change
  // the color for the green alternative in the light or dark mode").
  accentUpLight: string;
  accentUpDark: string;
  // TEMPORARY (12 Dec 2026): Martin is choosing the dark theme's page and card
  // colours by eye, and will ask for these pickers to be removed once he has.
  // Empty = the theme's own colour (src/index.css, .dark).
  darkBg: string;
  darkCard: string;
  /** The room at each side of a screen on a phone, in px: what sets how wide the cards are (Design & Theme's Card width). 16 is the app's own. */
  cardGutter: number;
  /** The accent presets under the accent picker, as Martin has named and coloured them (Design & Theme > Presets > Edit). */
  accentPresets: { name: string; hex: string }[];
}

// The nine presets the app came with; also what "Reset presets" puts back.
export const DEFAULT_ACCENT_PRESETS: { name: string; hex: string }[] = [
  { name: "Purple", hex: "#a855f7" },
  { name: "Indigo", hex: "#6366f1" },
  { name: "Royal Blue", hex: "#3b82f6" },
  { name: "Cyan Breeze", hex: "#06b6d4" },
  { name: "Sunset Gold", hex: "#f97316" },
  { name: "Vibrant Yellow", hex: "#eab308" },
  { name: "Orchid Pink", hex: "#ec4899" },
  { name: "Premium Lavender", hex: "#8b5cf6" },
  { name: "Slate Grey", hex: "#64748b" },
];

export const DEFAULT_SETTINGS: UserSettings = {
  soundAlerts: true,
  desktopNotifications: false,
  refreshInterval: 10000,
  chartTheme: 'cosmic',
  appTheme: 'dark',
  accentColor: '#a855f7',
  customFontUrl: '',
  strikeBuffer: 5,
  highFpsMode: true,
  candleUpColor: '#22c55e',
  candleDownColor: '#ef4444',
  accentMode: false,
  neumorphic: false,
  accentUpLight: '#94969e',
  accentUpDark: '#f0f0f0',
  darkBg: '',
  darkCard: '',
  cardGutter: 16,
  accentPresets: DEFAULT_ACCENT_PRESETS,
};

// Global state mechanism
let globalSettings: UserSettings = { ...DEFAULT_SETTINGS };
const listeners = new Set<() => void>();

try {
  const stored = localStorage.getItem("quant_terminal_settings");
  if (stored) {
    globalSettings = { ...DEFAULT_SETTINGS, ...JSON.parse(stored) };
  }
} catch (e) {
  console.warn("Could not load user settings from local storage:", e);
}

function dispatchChange() {
  listeners.forEach((listener) => listener());
}

export function useUserSettings() {
  const [settings, setSettings] = useState<UserSettings>(globalSettings);

  useEffect(() => {
    const listener = () => setSettings(globalSettings);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const updateSetting = useCallback(<K extends keyof UserSettings>(key: K, value: UserSettings[K]) => {
    globalSettings = { ...globalSettings, [key]: value };
    try {
      localStorage.setItem("quant_terminal_settings", JSON.stringify(globalSettings));
    } catch (e) {
      console.error("Failed saving settings to local storage:", e);
    }
    dispatchChange();
  }, []);

  const resetSettings = useCallback(() => {
    globalSettings = { ...DEFAULT_SETTINGS };
    try {
      localStorage.setItem("quant_terminal_settings", JSON.stringify(globalSettings));
    } catch (e) {
      console.error("Failed resetting settings:", e);
    }
    dispatchChange();
  }, []);

  return {
    settings,
    updateSetting,
    resetSettings,
  };
}

// ---------------------------------------------------------------------------
// DRAFT EDITS (11 Dec 2026). The Control Center has no Save button any more:
// Martin wanted every change to show at once and a "save or discard?" question
// on the way out. So that screen PREVIEWS: the change goes into the live
// settings (every screen repaints with it) but not into localStorage, and only
// a Save writes it. Discard puts back what was saved. A draft that is never
// saved dies with the page — closing the app mid-edit cannot keep a half-made
// theme the user never agreed to.
// ---------------------------------------------------------------------------
const STORE_KEY = "quant_terminal_settings";
export function readSavedSettings(): UserSettings {
  try {
    const stored = localStorage.getItem(STORE_KEY);
    if (stored) return { ...DEFAULT_SETTINGS, ...JSON.parse(stored) };
  } catch (e) {}
  return { ...DEFAULT_SETTINGS };
}
export function previewSetting<K extends keyof UserSettings>(key: K, value: UserSettings[K]) {
  globalSettings = { ...globalSettings, [key]: value };
  dispatchChange();
}
export function previewAll(next: UserSettings) {
  globalSettings = { ...next };
  dispatchChange();
}
export function commitSettings() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(globalSettings)); } catch (e) {
    console.error("Failed saving settings to local storage:", e);
  }
}
export function currentSettings(): UserSettings { return globalSettings; }


// ---------------------------------------------------------------------------
// Resolved theme: what is actually on screen, after 'auto' has been settled
// against the OS. Components that paint outside the CSS-variable system (the
// chart canvas) need a plain 'dark' | 'light', and they need it to change when
// the OS flips at sunset without a reload — hence a subscription rather than a
// one-off read.
// ---------------------------------------------------------------------------
export type ResolvedTheme = 'dark' | 'light';
export function resolveTheme(pref: UserSettings['appTheme']): ResolvedTheme {
  if (pref === 'dark' || pref === 'light') return pref;
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch (e) { return 'dark'; }
}
export function useResolvedTheme(): ResolvedTheme {
  const { settings } = useUserSettings();
  const [theme, setTheme] = useState<ResolvedTheme>(() => resolveTheme(settings.appTheme));
  useEffect(() => {
    setTheme(resolveTheme(settings.appTheme));
    if (settings.appTheme !== 'auto' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => setTheme(resolveTheme('auto'));
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange);
    return () => { mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange); };
  }, [settings.appTheme]);
  return theme;
}
