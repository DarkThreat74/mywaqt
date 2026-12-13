"use client";

import { useEffect } from "react";
import {
  APPEARANCE_KEYS,
  applyAppearanceFromStorage,
  isColourMode,
  isPlatformChoice,
  isSkin,
  isTextFont,
  isUiSize,
} from "@/lib/appearance";

interface SyncPrefs {
  theme?: string;
  funfactDisabled?: boolean;
  skin?: unknown;
  plat?: unknown;
  drawn?: unknown;
  font?: unknown;
  size?: unknown;
  colour?: unknown;
  calm?: unknown;
}

/**
 * Pulls server-stored UI prefs once per app load and stamps them into
 * localStorage — the boot script + popup read localStorage, so the DB is
 * the roaming source of truth and storage is just the device cache.
 * Server value wins; absent keys keep whatever the device already has.
 */
export default function PrefsSync() {
  useEffect(() => {
    let cancelled = false;
    fetch("/api/settings/prefs")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { prefs?: SyncPrefs } | null) => {
        if (cancelled || !data?.prefs) return;
        const prefs = data.prefs;
        let appearanceChanged = false;
        try {
          if (prefs.theme === "light" || prefs.theme === "dark" || prefs.theme === "system") {
            localStorage.setItem("waqt:theme", prefs.theme);
            const dark =
              prefs.theme === "dark" ||
              (prefs.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
            document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
          }
          if (isSkin(prefs.skin)) {
            localStorage.setItem(APPEARANCE_KEYS.skin, prefs.skin);
            appearanceChanged = true;
          }
          if (isPlatformChoice(prefs.plat)) {
            localStorage.setItem(APPEARANCE_KEYS.plat, prefs.plat);
            appearanceChanged = true;
          }
          if (typeof prefs.drawn === "boolean") {
            localStorage.setItem(APPEARANCE_KEYS.drawn, prefs.drawn ? "1" : "0");
            appearanceChanged = true;
          }
          if (isTextFont(prefs.font)) {
            localStorage.setItem(APPEARANCE_KEYS.font, prefs.font);
            appearanceChanged = true;
          }
          if (isUiSize(prefs.size)) {
            localStorage.setItem(APPEARANCE_KEYS.size, prefs.size);
            appearanceChanged = true;
          }
          if (isColourMode(prefs.colour)) {
            localStorage.setItem(APPEARANCE_KEYS.colour, prefs.colour);
            appearanceChanged = true;
          }
          if (typeof prefs.calm === "boolean") {
            localStorage.setItem(APPEARANCE_KEYS.calm, prefs.calm ? "1" : "0");
            appearanceChanged = true;
          }
          if (appearanceChanged) applyAppearanceFromStorage();
          if (typeof prefs.funfactDisabled === "boolean") {
            if (prefs.funfactDisabled) localStorage.setItem("waqt:funfact:disabled", "1");
            else localStorage.removeItem("waqt:funfact:disabled");
            window.dispatchEvent(new Event("waqt:funfact:toggle")); // hides a card already on screen
          }
        } catch { /* storage blocked — prefs still saved server-side */ }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return null;
}
