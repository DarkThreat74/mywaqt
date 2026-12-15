// Admin portal theme — separate from the user's app theme ("waqt:theme").
// Sets <html data-theme>, which globals.css keys all color tokens off of.

export type AdminTheme = "light" | "dark" | "system";

export function readAdminTheme(): AdminTheme {
  try {
    const t = localStorage.getItem("waqt:admin:theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

export function applyAdminTheme(t: AdminTheme) {
  const dark = t === "dark" || (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
}

// Restores whatever the user's app theme is — mirrors the inline script in
// src/app/layout.tsx so leaving /admin doesn't leave the whole app dark.
export function restoreAppTheme() {
  try {
    const t = localStorage.getItem("waqt:theme");
    const dark = t === "dark" || (t !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  } catch {
    /* keep whatever is set */
  }
}

// Admin portal skin — "sketchbook" (handwritten paper) or "classic".
// Mirrors the inline script's logic for loading the sketchbook stylesheet.
export type AdminSkin = "classic" | "sketchbook";

export function readAdminSkin(): AdminSkin {
  try {
    return localStorage.getItem("waqt:admin:skin") === "classic" ? "classic" : "sketchbook";
  } catch {
    return "sketchbook";
  }
}

export function applyAdminSkin(s: AdminSkin) {
  document.documentElement.setAttribute("data-skin", s);
  if (s === "sketchbook" && !document.getElementById("sketchbook-css")) {
    const l = document.createElement("link");
    l.id = "sketchbook-css";
    l.rel = "stylesheet";
    l.href = "/sketchbook.css?v=144";
    document.head.appendChild(l);
  }
}

// Leaving /admin restores the user's own skin (same default as the boot script).
export function restoreAppSkin() {
  try {
    const s = localStorage.getItem("waqt:skin");
    applyAdminSkin(s === "classic" ? "classic" : "sketchbook");
  } catch {
    /* keep whatever is set */
  }
}
