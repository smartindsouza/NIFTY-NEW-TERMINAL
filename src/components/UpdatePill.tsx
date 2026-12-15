import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useUpdateAvailable, forceUpdate } from "../lib/appUpdate";

/**
 * UPDATE TO THE LATEST BUILD, WHERE IT IS SEEN (12 Dec 2026). Martin, with
 * Home's first card: "Always add a small update to latest build when an update
 * is available on the top right of the screen beside this cards empty space."
 * The check was only in App Diagnostics (Force update), which he had to open to
 * find out the copy on his phone was old. This is the same check (the deployed
 * dist/version.json against the build ID baked into this bundle, asked once a
 * minute) and the same Force update, as a small pill in the empty space to the
 * right of Today's bias's tab. It is drawn only while a newer build is out.
 * (Since 15 Dec 2026 it stands on a line of its own above Today's bias, at the
 * right: the card now has its BULLISH / BEARISH tab in that space; see
 * TodaysBiasCard.)
 */
export function UpdatePill() {
  const { available, version } = useUpdateAvailable();
  const [busy, setBusy] = useState(false);
  if (!available) return null;
  return (
    <button type="button" data-update-pill="" disabled={busy}
      onClick={async () => { setBusy(true); await forceUpdate(); }}
      title={version ? `Update to v${version}` : "Update to the latest build"}
      className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-primary text-primary-foreground text-[11px] font-semibold whitespace-nowrap active:opacity-80 disabled:opacity-60">
      <RefreshCw className={busy ? "w-3 h-3 animate-spin" : "w-3 h-3"} />
      {busy ? "Updating…" : version ? `Update v${version}` : "Update"}
    </button>
  );
}
