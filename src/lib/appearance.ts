export type Skin = "classic" | "sketchbook";
export type PlatformChoice = "auto" | "ios" | "android";
export type ResolvedPlatform = "none" | "ios" | "android";
export type TextFont = "serif" | "hand";
export type UiSize = "compact" | "regular";
export type ColourMode = "ink" | "soft";

export interface AppearancePrefs {
  skin: Skin;
  plat: PlatformChoice;
  drawn: boolean;
  font: TextFont;
  size: UiSize;
  colour: ColourMode;
  calm: boolean;
}

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  // Sketchbook (paperwhite) is the default look — classic stays opt-in.
  skin: "sketchbook",
  plat: "auto",
  drawn: true,
  font: "hand",
  size: "compact",
  colour: "soft",
  calm: false,
};

export const APPEARANCE_KEYS: Record<keyof AppearancePrefs, string> = {
  skin: "waqt:skin",
  plat: "waqt:plat",
  drawn: "waqt:drawn",
  font: "waqt:font",
  size: "waqt:size",
  colour: "waqt:colour",
  calm: "waqt:calm",
};

export function isSkin(value: unknown): value is Skin {
  return value === "classic" || value === "sketchbook";
}

export function isPlatformChoice(value: unknown): value is PlatformChoice {
  return value === "auto" || value === "ios" || value === "android";
}

export function isResolvedPlatform(value: unknown): value is ResolvedPlatform {
  return value === "none" || value === "ios" || value === "android";
}

export function isTextFont(value: unknown): value is TextFont {
  return value === "serif" || value === "hand";
}

export function isUiSize(value: unknown): value is UiSize {
  return value === "compact" || value === "regular";
}

export function isColourMode(value: unknown): value is ColourMode {
  return value === "ink" || value === "soft";
}

export function resolvePlatform(choice: PlatformChoice, userAgent: string): ResolvedPlatform {
  if (choice === "ios" || choice === "android") return choice;
  return /iPhone|iPad|iPod/.test(userAgent) ? "ios" : /Android/.test(userAgent) ? "android" : "none";
}

function boolFromStorage(value: string | null, fallback: boolean): boolean {
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return fallback;
}

export function readAppearance(storage: Pick<Storage, "getItem"> | null): AppearancePrefs {
  const get = (key: string) => {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const skin = get(APPEARANCE_KEYS.skin);
  const plat = get(APPEARANCE_KEYS.plat);
  const font = get(APPEARANCE_KEYS.font);
  const size = get(APPEARANCE_KEYS.size);
  const colour = get(APPEARANCE_KEYS.colour);
  return {
    skin: isSkin(skin) ? skin : DEFAULT_APPEARANCE.skin,
    plat: isPlatformChoice(plat) ? plat : DEFAULT_APPEARANCE.plat,
    drawn: boolFromStorage(get(APPEARANCE_KEYS.drawn), DEFAULT_APPEARANCE.drawn),
    font: isTextFont(font) ? font : DEFAULT_APPEARANCE.font,
    size: isUiSize(size) ? size : DEFAULT_APPEARANCE.size,
    colour: isColourMode(colour) ? colour : DEFAULT_APPEARANCE.colour,
    calm: boolFromStorage(get(APPEARANCE_KEYS.calm), DEFAULT_APPEARANCE.calm),
  };
}

export interface AppearanceOverrides {
  skin?: Skin;
  plat?: ResolvedPlatform;
}

export function appearanceQueryOverrides(search: string): AppearanceOverrides {
  try {
    const q = new URLSearchParams(search);
    const skin = q.get("skin");
    const plat = q.get("plat");
    return {
      ...(isSkin(skin) ? { skin } : {}),
      ...(isResolvedPlatform(plat) ? { plat } : {}),
    };
  } catch {
    return {};
  }
}

export function applyAppearance(
  root: HTMLElement,
  prefs: AppearancePrefs,
  userAgent: string,
  overrides: AppearanceOverrides = {},
): void {
  const skin = overrides.skin ?? prefs.skin;
  const plat = overrides.plat ?? resolvePlatform(prefs.plat, userAgent);
  root.setAttribute("data-skin", skin);
  root.setAttribute("data-plat", plat);
  root.setAttribute("data-drawn", prefs.drawn ? "on" : "off");
  root.setAttribute("data-font", prefs.font);
  root.setAttribute("data-size", prefs.size);
  root.setAttribute("data-colour", prefs.colour);
  root.setAttribute("data-calm", prefs.calm ? "on" : "off");
  if (skin === "sketchbook" && root.ownerDocument && !root.ownerDocument.getElementById("sketchbook-css")) {
    const link = root.ownerDocument.createElement("link");
    link.id = "sketchbook-css";
    link.rel = "stylesheet";
    link.href = "/sketchbook.css?v=139";
    root.ownerDocument.head.appendChild(link);
  }
}

export function applyAppearanceFromStorage(root: HTMLElement = document.documentElement): void {
  let storage: Storage | null = null;
  let userAgent = "";
  let overrides: AppearanceOverrides = {};
  try {
    storage = window.localStorage;
    userAgent = navigator.userAgent;
    if (process.env.NODE_ENV !== "production") {
      overrides = appearanceQueryOverrides(window.location.search);
    }
  } catch {
    // Storage/navigator can be unavailable in private contexts; defaults still apply.
  }
  applyAppearance(root, readAppearance(storage), userAgent, overrides);
}
