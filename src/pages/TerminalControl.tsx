import { useState, useEffect, useRef } from "react";
import { LoadingBars } from '@/components/ui/loading-bars';
import { PageHeader } from '@/components/ui/card';
import { 
  Settings2, Cpu, Bell, Laptop, CloudOff, Info, 
  HelpCircle, Volume2, HardDrive, RefreshCw, Layers, ShieldCheck, Zap,
  Globe, Copy, Check, RefreshCcw, Palette, Wand2 } from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useUserSettings, previewSetting, previewAll, commitSettings, readSavedSettings, currentSettings, DEFAULT_SETTINGS, DEFAULT_ACCENT_PRESETS, useResolvedTheme, type UserSettings } from "../hooks/useUserSettings";
import { notificationService } from "../lib/notificationService";
import { performanceTracker } from "../lib/performanceTracker";
import { toast } from "sonner";
import { useProfiler } from "../hooks/useProfiler";
import { cn } from "@/lib/utils";
import { ShadeSlider } from "@/components/ui/shade-slider";
import { setLeaveGuard } from "../lib/leaveGuard";

export default function TerminalControl() {
  useProfiler("TerminalControl");
  
  const { settings } = useUserSettings();

  // LEAVING WITH CHANGES (11 Dec 2026). Martin: "Remove the save button.
  // Whenever I change anything and move to the other screen show me a
  // confirmation box whether to save or discard the changes."
  //
  // Every control on this screen PREVIEWS its change (previewSetting): the app
  // repaints at once, but nothing is written to storage. `saved` is what is in
  // storage. While the two differ, any move to another screen is held and the
  // Save / Discard box is shown; the held move goes ahead once he picks.
  //
  // A move is caught where every move in the app passes: history.pushState /
  // replaceState (wouter's navigate, the bottom bar, the rail, links), wrapped
  // here while this screen is open. The phone's Back gesture is caught by
  // src/lib/leaveGuard.ts, which runs before wouter's listener, and the
  // address is put back until he has chosen. Tapping outside the box stays on
  // this screen.
  const updateSetting = previewSetting;
  const [editPresets, setEditPresets] = useState(false);
  const presets = Array.isArray(settings.accentPresets) && settings.accentPresets.length ? settings.accentPresets : DEFAULT_ACCENT_PRESETS;
  const resetSettings = () => previewAll({ ...DEFAULT_SETTINGS });
  const saved = useRef<UserSettings>(readSavedSettings());
  const differs = (a: UserSettings, b: UserSettings) =>
    // By value, not by reference: accentPresets is a list, and the saved copy
    // (read back from localStorage) is never the same object as the live one,
    // so `!==` would call the screen changed the moment it opened.
    (Object.keys(DEFAULT_SETTINGS) as (keyof UserSettings)[]).some(k => a[k] !== b[k] && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  const dirty = differs(settings, saved.current);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [pendingMove, setPendingMove] = useState<null | (() => void)>(null);

  useEffect(() => {
    const h = window.history;
    const origPush = h.pushState, origReplace = h.replaceState;
    const guard = (orig: typeof h.pushState) => function (this: History, data: any, unused: string, url?: string | URL | null) {
      if (dirtyRef.current && url != null) {
        const to = new URL(String(url), window.location.href);
        if (to.pathname !== window.location.pathname) {
          setPendingMove(() => () => orig.call(h, data, unused, url));
          return;
        }
      }
      return orig.call(h, data, unused, url);
    };
    const wrappedPush = guard(origPush), wrappedReplace = guard(origReplace);
    h.pushState = wrappedPush;
    h.replaceState = wrappedReplace;
    setLeaveGuard((target) => {
      if (!dirtyRef.current) return false;
      // The address was put back by replaceState, so the entry he left is gone
      // from under him: going on pushes the place he was going to.
      setPendingMove(() => () => origPush.call(h, null, '', target));
      return true;
    });
    const onUnload = (e: BeforeUnloadEvent) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ''; } };
    
    window.addEventListener('beforeunload', onUnload);
    return () => {
      if (h.pushState === wrappedPush) h.pushState = origPush;
      if (h.replaceState === wrappedReplace) h.replaceState = origReplace;
      setLeaveGuard(null);
      window.removeEventListener('beforeunload', onUnload);
      // Gone without choosing (nothing should allow it, but if it happens):
      // a change nobody saved does not stay on screen.
      if (differs(currentSettings(), saved.current)) previewAll(saved.current);
    };
  }, []);

  const finishMove = (save: boolean) => {
    if (save) { commitSettings(); saved.current = { ...currentSettings() }; toast.success("Settings saved"); }
    else previewAll(saved.current);
    dirtyRef.current = false;
    const go = pendingMove;
    setPendingMove(null);
    go?.();
  };

  // The candle preview shows what the chart will draw: in accent mode, down is
  // the accent and up the neutral of the theme on screen.
  const resolvedTheme = useResolvedTheme();
  const upShown = settings.accentMode ? (resolvedTheme === 'light' ? settings.accentUpLight : settings.accentUpDark) : settings.candleUpColor;
  const downShown = settings.accentMode ? settings.accentColor : settings.candleDownColor;
  const [onlineStatus, setOnlineStatus] = useState<boolean>(true);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstallable, setIsInstallable] = useState<boolean>(false);
  const [swRegistered, setSwRegistered] = useState<boolean>(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>("default");

  const [serverIp, setServerIp] = useState<string>("");
  const [loadingIp, setLoadingIp] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const fetchServerIp = async () => {
    setLoadingIp(true);
    try {
      const res = await fetch("/api/server-ip");
      if (res.ok) {
        const data = await res.json();
        if (data.ip) {
          setServerIp(data.ip);
        } else {
          setServerIp("Error retrieving IP");
        }
      } else {
        setServerIp("Error retrieving IP");
      }
    } catch (err) {
      console.error(err);
      setServerIp("Error retrieving IP");
    } finally {
      setLoadingIp(false);
    }
  };

  const handleCopyIp = () => {
    if (!serverIp || serverIp === "Fetching Outbound IP..." || serverIp.includes("Error") || serverIp === "unknown") {
      toast.error("No valid IP to copy");
      return;
    }
    navigator.clipboard.writeText(serverIp);
    setCopied(true);
    toast.success("IP Copied to Clipboard", {
      description: `${serverIp} is copied. Paste this into your Kite developer app settings under Whitelisted IPs.`,
    });
    setTimeout(() => setCopied(false), 2000);
  };

  useEffect(() => {
    fetchServerIp();
  }, []);

  // Track online/offline status & custom installation prompts
  useEffect(() => {
    setOnlineStatus(navigator.onLine);
    setNotifPermission(notificationService.getPermission());

    const handleOnline = () => setOnlineStatus(true);
    const handleOffline = () => setOnlineStatus(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Track active service worker
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        setSwRegistered(!!reg);
      });
    }

    // Capture PWA installation triggers
    const handleInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setIsInstallable(true);
    };

    window.addEventListener("beforeinstallprompt", handleInstallPrompt);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
    };
  }, []);

  // Request notifications and send a dry-run mock strike alert
  const testAlert = async () => {
    const permission = await notificationService.requestPermission();
    setNotifPermission(permission);

    if (permission === 'granted') {
      notificationService.send({
        title: "⚡ VOLATILITY THRESHOLD ALARM",
        body: "NIFTY 50 breached 1-SD Upper barrier at 22,185. Index premium decay accelerating.",
        tag: "nifty-sd-breach",
      });
    }

    notificationService.add(
      'system',
      "VOLATILITY THRESHOLD ALARM",
      "NIFTY 50 breached 1-SD Upper barrier at 22,185. Index premium decay accelerating."
    );
  };

  // Triggers native installation window
  const triggerPwaInstall = async () => {
    if (!deferredPrompt) {
      toast.info("PWA Ready", {
        description: "Terminal is already running or installable via your browser address bar.",
      });
      return;
    }
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`[PWA User choice outcome]: ${outcome}`);
    setDeferredPrompt(null);
    setIsInstallable(false);
  };

  return (
    <div className="p-4 md:p-8 pb-32 max-w-[1600px] w-full mx-auto space-y-6 animate-in fade-in zoom-in-95 duration-500">
      
      {/* Visual Header */}
      <PageHeader title="Control Center" icon={<Settings2 className="w-4 h-4" />}>
        {/* ONE LINE (11 Dec 2026; Martin: "Show these in one single line ... do
            not waste the space inside the cards"). They wrapped to two rows,
            each centred, which doubled the card's height for two short badges.
            Now they share a row, at a size that fits a phone. */}
        <div data-cc-badges="" className="flex items-center justify-center gap-1.5 flex-nowrap whitespace-nowrap">
          {onlineStatus ? (
            <Badge className="bg-primary/10 text-primary border border-primary/20 text-[10px] font-mono py-1 px-2">
              ● ONLINE TERMINAL NODE
            </Badge>
          ) : (
            <Badge className="bg-red-500/10 text-red-400 border border-red-500/20 text-[10px] font-mono py-1 px-2 flex items-center gap-1">
              <CloudOff className="w-3 h-3" /> OFFLINE MODE ACTIVE
            </Badge>
          )}

          {swRegistered && (
            <Badge className="bg-primary/10 text-primary border border-primary/20 text-[10px] font-mono py-1 px-2">
              Service Worker: ACTIVE
            </Badge>
          )}
        </div>
      </PageHeader>

      {/* DESIGN & THEME (11 Dec 2026). Martin: "I want these options that are
          relating to the apps UI theme change to be shown at the top of the
          controls screen as the title Design & Theme. Remove the save button."
          The theme, accent, candle colours, font and animation switch used to
          sit inside Terminal Parameter Sync, halfway down. They are first now.
          There is no Save button: a change shows at once, and leaving the
          screen with changes asks whether to save or discard them (LEAVING
          WITH CHANGES, above). */}
      <Card className="bg-card border-0" data-design-theme="">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90"><Palette className="w-4 h-4" /> Design &amp; Theme</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* UI Theme toggle */}
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground font-medium">App Theme</label>
                  <select
                    value={settings.appTheme}
                    onChange={(e) => updateSetting("appTheme", e.target.value as any)}
                    className="w-full bg-card border border-0 rounded-lg py-2 px-3 text-xs text-foreground focus:outline-none focus:border-primary transition-colors"
                  >
                    <option value="dark">Dark Theme (Default)</option>
                    <option value="light">Light Theme</option>
                    <option value="auto">Auto (follow system)</option>
                  </select>
                  {/* NEUMORPHIC: a switch over the theme, not a theme of its own,
                      so it has a light and a dark (Martin, 13 Dec 2026). Filled
                      while on, like Accent mode. */}
                  <button
                    type="button"
                    data-neu-btn=""
                    aria-pressed={!!settings.neumorphic}
                    onClick={() => updateSetting("neumorphic", !settings.neumorphic)}
                    title="Soft 3D: one surface, with cards and buttons raised out of it by light and shadow"
                    className={cn(
                      "mt-2 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border rounded-full transition-colors whitespace-nowrap",
                      settings.neumorphic
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-primary/10 text-primary border-primary/25 hover:bg-primary/15"
                    )}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {settings.neumorphic ? "Neumorphic on" : "Neumorphic"}
                  </button>
                  {/* IN THE APP THEME'S SECTION (13 Dec 2026; Martin: "Move the dark
                      theme colors section below the app theme. Both in the same
                      section").
                      TEMPORARY (12 Dec 2026; Martin: "give me temporary background
                      color picker when in dark mode. Once I set the perfect
                      background. I will tell you to remove it"). The page and the
                      card colour of the dark theme, shown only while it is on
                      screen. Remove with darkBg/darkCard in useUserSettings and
                      the style in App.tsx.
                      Every picker on this card has a ShadeSlider under it (12 Dec
                      2026): black, through the picked colour, to white. */}
                  {resolvedTheme === 'dark' && (
                    <div className="space-y-1.5 pt-4" data-dark-colours="">
                      <label className="text-xs text-muted-foreground font-medium">Dark theme colours (temporary)</label>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-3 items-start">
                        {([
                          { key: "darkBg" as const, label: "Background", def: "#111116" },
                          { key: "darkCard" as const, label: "Cards", def: "#1d1d26" },
                        ]).map((c) => (
                          <div key={c.key} className="space-y-2 min-w-0">
                          <div className="flex items-center gap-2">
                            <div className="relative w-9 h-9 rounded-full overflow-hidden border border-muted-foreground/25 cursor-pointer shrink-0">
                              <input
                                type="color"
                                value={settings[c.key] || c.def}
                                onChange={(e) => updateSetting(c.key, e.target.value)}
                                aria-label={`Dark theme ${c.label.toLowerCase()} colour`}
                                className="absolute inset-0 w-[200%] h-[200%] -translate-x-1/4 -translate-y-1/4 cursor-pointer p-0 border-0 outline-none bg-transparent"
                                style={{ appearance: "none", WebkitAppearance: "none" }}
                              />
                            </div>
                            <div className="leading-tight">
                              <div className="text-xs text-foreground/90">{c.label}</div>
                              <div className="text-[10px] font-mono text-muted-foreground">{settings[c.key] || c.def}</div>
                            </div>
                          </div>
                          <ShadeSlider value={settings[c.key] || c.def} onChange={(hex) => updateSetting(c.key, hex)} label={`Dark theme ${c.label.toLowerCase()}`} />
                          </div>
                        ))}
                        {(settings.darkBg || settings.darkCard) && (
                          <button type="button" onClick={() => { updateSetting("darkBg", ""); updateSetting("darkCard", ""); }} className="col-span-2 justify-self-start text-xs text-primary px-3 py-1.5">Reset</button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* SECTIONS (13 Dec 2026). Martin: "separate the app theme, Global
                    accent color & Presets, Card width and candle volume colors with
                    thin dividers (with depth effect). Do not stretch the dividers to
                    touch the edges of the card." A thin groove between each section
                    (.section-divider, src/index.css), inside the card's padding so
                    it stops short of the card's edges. */}
                <div aria-hidden="true" className="section-divider sm:col-span-2" />

                {/* Accent Color */}
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground font-medium">Global Accent Color</label>
                  <div className="flex items-center gap-3">
                    <div className="relative w-10 h-10 rounded-full overflow-hidden border border-muted-foreground/15 cursor-pointer shrink-0">
                      <input
                        type="color"
                        value={settings.accentColor}
                        onChange={(e) => updateSetting("accentColor", e.target.value)}
                        className="absolute inset-0 w-[200%] h-[200%] -translate-x-1/4 -translate-y-1/4 cursor-pointer p-0 border-0 outline-none bg-transparent"
                        style={{ appearance: "none", WebkitAppearance: "none" }}
                      />
                      <div 
                        className="absolute inset-0 pointer-events-none rounded-full" 
                        style={{ backgroundColor: settings.accentColor }}
                      />
                    </div>
                    <input
                      type="text"
                      value={settings.accentColor}
                      onChange={(e) => updateSetting("accentColor", e.target.value)}
                      className="w-full min-w-0 bg-card border border-0 rounded-lg py-2 px-3 text-xs text-foreground focus:outline-none focus:border-primary transition-colors font-mono"
                    />
                    {/* ACCENT MODE: red becomes the accent and green a light
                        neutral, on the chart and across the app (see
                        src/lib/accentMode.ts). Filled while on. */}
                    <button
                      type="button"
                      data-accent-mode-btn=""
                      aria-pressed={!!settings.accentMode}
                      onClick={() => updateSetting("accentMode", !settings.accentMode)}
                      title="Red becomes the accent colour and green a light neutral, on the chart and across the app"
                      className={cn(
                        "shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border rounded-full transition-colors whitespace-nowrap",
                        settings.accentMode
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-primary/10 text-primary border-primary/25 hover:bg-primary/15"
                      )}
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      {/* "ACCENT MODE OFF" (13 Dec 2026). Martin: "when the accent
                          mode is off its button says just 'accent mode'. Change the
                          text to accent mode off. Because of this the width of the
                          button changes when it's on and off." Off now says so, and
                          both words are laid in the same cell, the one not shown
                          kept invisible, so the button is always as wide as the
                          longer and does not change size when tapped. */}
                      <span className="grid text-left">
                        <span aria-hidden="true" className={cn("col-start-1 row-start-1", settings.accentMode && "invisible")}>Accent mode off</span>
                        <span aria-hidden="true" className={cn("col-start-1 row-start-1", !settings.accentMode && "invisible")}>Accent mode on</span>
                      </span>
                      <span className="sr-only">{settings.accentMode ? "Accent mode on" : "Accent mode off"}</span>
                    </button>
                  </div>
                  <ShadeSlider value={settings.accentColor} onChange={(hex) => updateSetting("accentColor", hex)} label="Accent colour" className="mt-1" />
                  <div className="pt-1">
                    {/* PRESETS MARTIN CAN RECOLOUR AND RENAME (12 Dec 2026). Martin:
                        "Give me an option to edit the 9 preset colors to my choice
                        and rename them". Edit turns each chip into a row: its colour
                        (a round swatch that opens the picker) and its name (a field).
                        Kept in settings.accentPresets, so they go through the same
                        preview and Save/Discard as everything else on this screen;
                        Reset puts back the nine the app came with. Picking a
                        preset's new colour also makes it the accent at once when
                        that preset was the one in use, so the edit shows. */}
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <p className="min-w-0 text-[10px] text-muted-foreground uppercase font-bold tracking-wider">Presets</p>
                      <div className="shrink-0 flex items-center gap-1.5">
                        {editPresets && (
                          <button type="button" data-presets="reset" onClick={() => updateSetting("accentPresets", DEFAULT_ACCENT_PRESETS)}
                            title="Put back the nine presets the app came with" className="h-6 px-2.5 rounded-full whitespace-nowrap text-[10px] font-semibold text-muted-foreground border border-foreground/15 hover:text-foreground">Reset</button>
                        )}
                        <button type="button" data-presets="edit" aria-pressed={editPresets} onClick={() => setEditPresets((v) => !v)}
                          className={`h-6 px-3 rounded-full text-[10px] font-semibold border ${editPresets ? "bg-primary text-primary-foreground border-primary" : "text-foreground/90 border-foreground/15"}`}>{editPresets ? "Done" : "Edit"}</button>
                      </div>
                    </div>
                    {editPresets ? (
                      <div data-presets="editor" className="space-y-1.5">
                        {presets.map((preset, i) => (
                          <div key={i} className="flex items-center gap-2">
                            <label className="relative h-8 w-8 shrink-0 rounded-full overflow-hidden border border-foreground/15 cursor-pointer" style={{ backgroundColor: preset.hex }} title="Change this colour">
                              <input type="color" data-preset-color={i} value={preset.hex}
                                onChange={(e) => {
                                  const hex = e.target.value;
                                  const wasActive = settings.accentColor.toLowerCase() === preset.hex.toLowerCase();
                                  updateSetting("accentPresets", presets.map((p, j) => (j === i ? { ...p, hex } : p)));
                                  if (wasActive) updateSetting("accentColor", hex);
                                }}
                                className="absolute inset-0 opacity-0 cursor-pointer" />
                            </label>
                            <input type="text" data-preset-name={i} value={preset.name} maxLength={24} placeholder={`Colour ${i + 1}`}
                              onChange={(e) => updateSetting("accentPresets", presets.map((p, j) => (j === i ? { ...p, name: e.target.value } : p)))}
                              className="flex-1 min-w-0 h-8 px-3 rounded-full bg-card/40 border border-foreground/10 text-xs text-foreground outline-none focus:border-primary" />
                            <span className="w-[62px] shrink-0 text-[10px] font-mono text-muted-foreground uppercase">{preset.hex}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {presets.map((preset, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => updateSetting("accentColor", preset.hex)}
                          className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border transition-all cursor-pointer ${
                            settings.accentColor.toLowerCase() === preset.hex.toLowerCase()
                              ? "border-primary bg-primary/10 text-primary scale-105"
                              : "border-muted-foreground/10 bg-card/40 hover:border-muted-foreground/30 text-muted-foreground"
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full inline-block shrink-0"
                            style={{ backgroundColor: preset.hex }}
                          />
                          {preset.name.trim() || `Colour ${i + 1}`}
                        </button>
                      ))}
                    </div>
                    )}
                  </div>
                </div>

                <div aria-hidden="true" className="section-divider sm:col-span-2" />

                {/* CARD WIDTH (12 Dec 2026). Martin: "a card width adjustment slider
                    in the design & theme section to adjust the width of the cards
                    in the entire app". Right is wider: it takes room off the
                    screen's sides (cardGutter, the px at each side on a phone,
                    applied app-wide by App.tsx), from 32px down to 4. Previewed
                    as it moves, kept by Save like the rest of this card. */}
                <div className="space-y-1.5" data-card-width="">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="card-width" className="text-xs text-muted-foreground font-medium">Card width</label>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-muted-foreground">{settings.cardGutter ?? 16}px at each side</span>
                      {(settings.cardGutter ?? 16) !== 16 && (
                        <button type="button" onClick={() => updateSetting("cardGutter", 16)} className="text-xs text-primary px-2 py-0.5 rounded-full">Reset</button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] text-muted-foreground">Narrow</span>
                    <input id="card-width" type="range" min={4} max={32} step={1}
                      value={36 - (settings.cardGutter ?? 16)}
                      onChange={(e) => updateSetting("cardGutter", 36 - Number(e.target.value))}
                      aria-label="Card width"
                      className="flex-1 min-w-0 h-1.5 cursor-pointer" style={{ accentColor: 'var(--primary)' }} />
                    <span className="text-[10px] text-muted-foreground">Wide</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground">On a phone: the room at the screen's sides, on every screen.</p>
                </div>

                <div aria-hidden="true" className="section-divider sm:col-span-2" />

                {/* THE GREEN ALTERNATIVE, one per theme: what green becomes while
                    accent mode is on (red becomes the accent itself). Shown only
                    while the mode is on, the theme on screen marked. */}
                {settings.accentMode && (
                  <div className="space-y-1.5" data-accent-up="">
                    <label className="text-xs text-muted-foreground font-medium">Green becomes (accent mode)</label>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3 items-start">
                      {([
                        { key: "accentUpLight" as const, label: "Light theme", theme: "light" },
                        { key: "accentUpDark" as const, label: "Dark theme", theme: "dark" },
                      ]).map((c) => (
                        <div key={c.key} className="space-y-2 min-w-0">
                        <div className="flex items-center gap-2">
                          <div className={cn("relative w-9 h-9 rounded-full overflow-hidden border cursor-pointer shrink-0", resolvedTheme === c.theme ? "border-primary border-2" : "border-muted-foreground/15")}>
                            <input
                              type="color"
                              value={settings[c.key]}
                              onChange={(e) => updateSetting(c.key, e.target.value)}
                              aria-label={`Green becomes, ${c.label}`}
                              className="absolute inset-0 w-[200%] h-[200%] -translate-x-1/4 -translate-y-1/4 cursor-pointer p-0 border-0 outline-none bg-transparent"
                              style={{ appearance: "none", WebkitAppearance: "none" }}
                            />
                          </div>
                          <div className="leading-tight">
                            <div className="text-xs text-foreground/90">{c.label}{resolvedTheme === c.theme ? " · now" : ""}</div>
                            <div className="text-[10px] font-mono text-muted-foreground">{settings[c.key]}</div>
                          </div>
                        </div>
                        <ShadeSlider value={settings[c.key]} onChange={(hex) => updateSetting(c.key, hex)} label={`Green becomes, ${c.label}`} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Candle & volume colours. One pair drives both: the volume
                    histogram uses the same hues at 40% opacity, so a green
                    candle and its bar can never disagree. */}
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground font-medium">{settings.accentMode ? "Candle preview" : <>Candle &amp; Volume Colors</>}</label>
                  {/* ONE SET OF COLOURS AT A TIME (12 Dec 2026). Martin: "Do not show
                      the red and green color when accent mode is on and don't show
                      the accent color settings when it's off." With the mode on the
                      candles are the accent and the "green becomes" colours, so the
                      red / green pickers set nothing that shows; they are hidden
                      (kept, for when the mode goes off). The mode's own colours
                      above are shown only while it is on. The preview stays. */}
                  {!settings.accentMode && (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 items-start">
                    {([
                      { key: "candleUpColor" as const, label: "Up" },
                      { key: "candleDownColor" as const, label: "Down" },
                    ]).map((c) => (
                      <div key={c.key} className="space-y-2 min-w-0">
                      <div className="flex items-center gap-2">
                        <div className="relative w-9 h-9 rounded-full overflow-hidden border border-muted-foreground/15 cursor-pointer shrink-0">
                          <input
                            type="color"
                            value={settings[c.key]}
                            onChange={(e) => updateSetting(c.key, e.target.value)}
                            className="absolute inset-0 w-[200%] h-[200%] -translate-x-1/4 -translate-y-1/4 cursor-pointer p-0 border-0 outline-none bg-transparent"
                            style={{ appearance: "none", WebkitAppearance: "none" }}
                          />
                        </div>
                        <div className="leading-tight">
                          <div className="text-xs text-foreground/90">{c.label}</div>
                          <div className="text-[10px] font-mono text-muted-foreground">{settings[c.key]}</div>
                        </div>
                      </div>
                      <ShadeSlider value={settings[c.key]} onChange={(hex) => updateSetting(c.key, hex)} label={`Candle ${c.label.toLowerCase()} colour`} />
                      </div>
                    ))}
                  </div>
                  )}
                  {/* Live preview: two candles and their volume bars, drawn from
                      the current settings. Colour pickers are hard to judge as
                      hex — this shows the thing itself, updating as you drag. */}
                  <div className="mt-2 bg-card p-3 fcard-plain">
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-2">Preview</div>
                    <svg viewBox="0 0 120 74" className="w-full h-24" role="img" aria-label="Candlestick colour preview">
                      {/* up candle: wick then body */}
                      <line x1="30" y1="6" x2="30" y2="52" stroke={upShown} strokeWidth="1.5" />
                      <rect x="23" y="16" width="14" height="28" rx="1" fill={upShown} />
                      {/* down candle */}
                      <line x1="74" y1="10" x2="74" y2="56" stroke={downShown} strokeWidth="1.5" />
                      <rect x="67" y="20" width="14" height="30" rx="1" fill={downShown} />
                      {/* volume bars at 40% — exactly what the chart draws */}
                      <rect x="23" y="62" width="14" height="10" rx="1" fill={upShown} opacity="0.4" />
                      <rect x="67" y="58" width="14" height="14" rx="1" fill={downShown} opacity="0.4" />
                    </svg>
                  </div>
                  <p className="text-[10px] text-muted-foreground/80">
                    {settings.accentMode
                      ? "Accent mode is on: down candles take the accent colour and up candles the light neutral."
                      : "Applies to candles, wicks and the volume histogram on every chart."}
                  </p>
                </div>

                <div aria-hidden="true" className="section-divider sm:col-span-2" />

                {/* Custom Font Upload. Its Choose File (the file input's own button)
                    and Clear are pills, one line of text each (12 Dec 2026: the
                    pill rule in CLAUDE.md; Martin sent the square Choose File). */}
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs text-muted-foreground font-medium">Custom Font (.ttf / .woff2)</label>
                  <div className="flex gap-2">
                    <input
                      type="file"
                      accept=".ttf,.woff,.woff2,.otf"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onload = (event) => {
                            if (event.target?.result) {
                              updateSetting("customFontUrl", event.target.result as string);
                            }
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                      className="w-full bg-card border border-0 rounded-full py-1.5 pl-1.5 pr-3 text-xs text-foreground focus:outline-none focus:border-primary transition-colors file:mr-3 file:py-1.5 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20"
                    />
                    {settings.customFontUrl && (
                      <button 
                        onClick={() => updateSetting("customFontUrl", "")}
                        className="px-4 py-1.5 bg-red-500/10 text-red-500 hover:bg-red-500/20 text-xs rounded-full transition-colors border border-red-500/20"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {settings.customFontUrl && <p className="text-[10px] text-green-500 mt-1">Font loaded successfully.</p>}
                </div>

                {/* Transition toggle */}
                <div className="flex items-center justify-between bg-card px-4 py-3.5 sm:col-span-2 fcard-plain">
                  <div className="space-y-0.5">
                    <p className="text-xs text-foreground font-medium">Smooth GPU Animations</p>
                    <p className="text-[10px] text-muted-foreground">Staggers list entries</p>
                  </div>
                  <input 
                    type="checkbox"
                    checked={settings.highFpsMode}
                    onChange={(e) => updateSetting("highFpsMode", e.target.checked)}
                    className="w-4 h-4 accent-primary cursor-pointer rounded bg-card border-0"
                  />
                </div>
          </div>
          <div className="flex justify-end">
            <button
              onClick={() => resetSettings()}
              className="bg-transparent hover:bg-accent hover:text-accent-foreground text-muted-foreground hover:text-foreground text-xs px-4 py-2 font-medium transition-colors cursor-pointer"
            >
              Restore Defaults
            </button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        
        {/* left column: Progressive Web App installation & Alerts */}
        <div className="space-y-6">
          
          {/* Kite IP Whitelisting card */}
          <Card className="bg-card border-0 backdrop-blur-xl relative overflow-hidden">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-primary" /> Whitelist IP
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-1">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Kite Connect requires you to whitelist your server's outbound IP address. Add this dynamic IP in the Zerodha developer console to prevent credential verification failures.
              </p>
              
              <div className="bg-muted/30 p-3 rounded-lg border border-muted-foreground/10 flex flex-col gap-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Dynamic Outbound IP</span>
                  <button 
                    onClick={fetchServerIp}
                    disabled={loadingIp}
                    className="text-[10px] text-primary hover:underline font-mono flex items-center gap-1 hover:text-primary/80 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingIp ? "animate-spin" : ""}`} /> Refresh
                  </button>
                </div>
                
                <div className="flex items-center justify-between gap-2 overflow-hidden">
                  <div className="font-mono text-sm font-bold text-primary bg-background/65 px-3 py-2.5 rounded-lg border border-border/10 flex-1 truncate select-all flex items-center justify-between">
                    {loadingIp ? (
                      <LoadingBars variant="line" label="Fetching the outbound IP" />
                    ) : (
                      serverIp || "Not fetched"
                    )}
                  </div>
                  
                  <button
                    onClick={handleCopyIp}
                    disabled={!serverIp || loadingIp || serverIp.includes("Error")}
                    className="p-2.5 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg transition-colors border border-primary/20 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shrink-0"
                    title="Copy to Clipboard"
                  >
                    {copied ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="mt-2 pt-2 border-t border-muted-foreground/10 text-[11px] text-muted-foreground leading-relaxed">
                  This is the IP your trades exit from. Whitelist it in your Kite developer app under <span className="text-foreground/80 font-semibold">Profile → IP Whitelist</span>.
                </div>
                
              </div>

              <a 
                href="https://developer.kite.trade" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="w-full bg-primary/10 hover:bg-primary/15 text-primary text-xs font-semibold py-2.5 px-4 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer border border-primary/20"
              >
                Go to Kite Developer Console
              </a>
            </CardContent>
          </Card>

          {/* PWA Installer card */}
          <Card className="bg-card border-0 backdrop-blur-xl">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90 flex items-center gap-1.5">
                <Laptop className="w-4 h-4 text-primary" /> Install Standalone PWA
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-1">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Unlock native frame modes, background notifications, custom launch screens, and smooth offline loading by compiling directly to your desktop or home screen.
              </p>

              {isInstallable ? (
                <button
                  onClick={triggerPwaInstall}
                  className="w-full bg-primary hover:bg-primary/95 text-primary-foreground text-xs font-semibold py-2.5 px-4 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Zap className="w-4 h-4 text-white fill-current animate-pulse" />
                  Install Quant Terminal App
                </button>
              ) : (
                <div className="bg-card p-3.5 space-y-2 fcard-plain">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-muted-foreground">PWA Manifest</span>
                    <span className="text-primary font-mono flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-primary" /> Registered
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-muted-foreground">Installs</span>
                    <span className="text-muted-foreground font-mono">Via browser URL bar</span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Desktop Push Alerts card */}
          <Card className="bg-card border-0">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90 flex items-center gap-1.5">
                <Bell className="w-4 h-4 text-primary" /> Desktop Alerts Dispatcher
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 pt-1">
              <p className="text-xs text-muted-foreground leading-relaxed">
                Pushes rapid visual updates during option chain triggers, trade activations, or connection drops, without needing the trading tab open.
              </p>

              <div className="flex justify-between items-center bg-card p-2.5 rounded text-xs font-mono fcard-plain">
                <span className="text-muted-foreground">Permissions:</span>
                <span className={notifPermission === 'granted' ? 'text-primary' : 'text-primary'}>
                  {notifPermission.toUpperCase()}
                </span>
              </div>

              <button
                onClick={testAlert}
                className="w-full bg-card hover:bg-accent hover:text-accent-foreground border border-0 text-xs font-semibold py-2.5 px-4 rounded-full text-foreground/90 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Volume2 className="w-4 h-4 text-primary" />
                Trigger Sample Strike Alert
              </button>
            </CardContent>
          </Card>
        </div>

        {/* Middle column: Persistent settings panel */}
        <div className="space-y-6 md:col-span-2">
          
          {/* User parameters configuration */}
          <Card className="bg-card border-0">
            <CardHeader>
              <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90"><RefreshCcw className="w-4 h-4" /> Terminal Parameter Sync</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Polling Interval */}
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground font-medium">Auto-Refetch Core Frequency</label>
                  <select
                    value={settings.refreshInterval}
                    onChange={(e) => updateSetting("refreshInterval", Number(e.target.value))}
                    className="w-full bg-card border border-0 rounded-lg py-2 px-3 text-xs text-foreground focus:outline-none focus:border-primary transition-colors"
                  >
                    <option value={5000}>Extremely Fast (5 Seconds)</option>
                    <option value={10000}>Balanced Option Default (10 Seconds)</option>
                    <option value={30000}>Economic Poll Limit (30 Seconds)</option>
                    <option value={60000}>Relaxed Polling Range (1 Minute)</option>
                  </select>
                </div>

                {/* Strike Buffer size */}
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground font-medium">Volatile Strikes Chain Offset</label>
                  <select
                    value={settings.strikeBuffer}
                    onChange={(e) => updateSetting("strikeBuffer", Number(e.target.value))}
                    className="w-full bg-card border border-0 rounded-lg py-2 px-3 text-xs text-foreground focus:outline-none focus:border-primary transition-colors"
                  >
                    <option value={3}>Super Dense (± 3 Strikes)</option>
                    <option value={5}>Ideal View Range (± 5 Strikes)</option>
                    <option value={10}>Standard Spread (± 10 Strikes)</option>
                    <option value={15}>Full Volatility Scan (± 15 Strikes)</option>
                  </select>
                </div>


              </div>


            </CardContent>
          </Card>

        </div>
      </div>

      {/* Separation of Concerns: Architectural blueprint diagram panel */}
      <Card className="bg-card border-0">
        <CardHeader>
          <CardTitle className="text-sm font-semibold tracking-wide text-foreground/90 flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-primary" /> Terminal Architecture
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <p className="text-xs text-muted-foreground leading-relaxed">
            This workstation is engineered around a modular, non-blocking pipeline ensuring structural isolation between heavy calculation routines and real-time frontend charts.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            
            {/* Box 1 */}
            <div className="bg-card p-4 space-y-2 fcard-plain">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-400 text-xs font-bold font-mono">01</div>
              <p className="text-xs font-semibold text-foreground">Client Interface</p>
              <p className="text-[11px] text-muted-foreground">PWA offline shell built on Vite React + Lightweight Trading Charts (WUI).</p>
            </div>

            {/* Box 2 */}
            <div className="bg-card p-4 space-y-2 fcard-plain">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary text-xs font-bold font-mono">02</div>
              <p className="text-xs font-semibold text-foreground">Websocket Stream</p>
              <p className="text-[11px] text-muted-foreground">Isolated 3s Client-Safe multi-socket feeding option ticks directly to active curves.</p>
            </div>

            {/* Box 3 */}
            <div className="bg-card p-4 space-y-2 fcard-plain">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary text-xs font-bold font-mono">03</div>
              <p className="text-xs font-semibold text-foreground">Express API Backend</p>
              <p className="text-[11px] text-muted-foreground">Proxy layer protecting secret broker parameters & conducting Black-Scholes risk models.</p>
            </div>

            {/* Box 4 */}
            <div className="bg-card p-4 space-y-2 fcard-plain">
              <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary text-xs font-bold font-mono">04</div>
              <p className="text-xs font-semibold text-foreground">Kite Integration</p>
              <p className="text-[11px] text-muted-foreground">Automated SQLITE session management & authenticated broker socket handshakes.</p>
            </div>

            {/* Box 5 */}
            <div className="bg-card p-4 space-y-2 fcard-plain">
              <div className="w-8 h-8 rounded-lg bg-rose-500/10 flex items-center justify-center text-rose-400 text-xs font-bold font-mono">05</div>
              <p className="text-xs font-semibold text-foreground">AI Volatility Pilot</p>
              <p className="text-[11px] text-muted-foreground">Gemini model processing sentiment feeds into systemic volatility limits.</p>
            </div>

          </div>
        </CardContent>
      </Card>

      {/* THE CHART LIBRARY'S NOTICE. The charts are drawn with TradingView's
          Lightweight Charts, whose licence asks for its notice and a link to
          tradingview.com on a page of the app. The library can carry them
          itself, as a mark in the corner of each chart; that mark is switched
          off (attributionLogo in src/pages/AdvancedChart.tsx — Martin had it
          removed from the charts on 17 Nov 2026), so they are here instead.
          This line and that switch go together. */}
      <p data-credit="charts" className="pt-2 text-center text-[11px] text-muted-foreground">
        Charts: TradingView Lightweight Charts™ · Copyright (с) 2025 TradingView, Inc. ·{' '}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">tradingview.com</a>
      </p>

      {pendingMove && (
        <div
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-3 pb-[max(env(safe-area-inset-bottom),12px)] animate-in fade-in duration-150"
          onClick={() => setPendingMove(null)}
          data-unsaved-dialog=""
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="unsaved-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-card text-foreground rounded-[34px] p-6 space-y-5 border border-foreground/10 animate-in slide-in-from-bottom-4 duration-200"
          >
            <div className="space-y-1.5">
              <h2 id="unsaved-title" className="text-base font-bold">Save your changes?</h2>
              <p className="text-xs text-muted-foreground leading-relaxed">You changed settings on this screen. Save them, or discard them and go back to how they were.</p>
            </div>
            {/* PILLS (12 Dec 2026; Martin: "Make these bottom buttons into pill
                shaped. Always remember to make the buttons pill shaped when there
                is a single line text inside it"). They were square-cornered. */}
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => finishMove(false)} className="rounded-full py-2.5 text-sm font-semibold bg-foreground/5 hover:bg-foreground/10 text-foreground transition-colors">Discard</button>
              <button onClick={() => finishMove(true)} className="rounded-full py-2.5 text-sm font-semibold bg-primary text-primary-foreground hover:opacity-90 transition-opacity">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
