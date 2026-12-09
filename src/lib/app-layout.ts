"use client";

/**
 * Homescreen layout for the app drawer — grid order + folders, stored
 * per-device per-account in localStorage (like a real launcher, the
 * arrangement is a property of this phone, not the account — but it IS
 * scoped to the signed-in user via the waqt:uid stamp so a second
 * account on the same device never sees the first user's folders).
 *
 * Shape: [{ type: "app", key } | { type: "folder", id, name, keys: [] }]
 * Validation on load drops unknown/uninstalled keys; apps missing from
 * the layout (newly installed) append at the end.
 */

import { APP_BY_KEY } from "./app-registry";

export type LayoutItem =
  | { type: "app"; key: string }
  | { type: "folder"; id: string; name: string; keys: string[] };

const BASE_KEY = "waqt:app-layout";

function layoutKey(): string {
  try {
    const uid = localStorage.getItem("waqt:uid");
    return uid ? `${BASE_KEY}:${uid}` : BASE_KEY;
  } catch {
    return BASE_KEY;
  }
}

export function loadLayout(installedKeys: string[]): LayoutItem[] {
  const installed = new Set(installedKeys);
  let raw: unknown = null;
  const key = layoutKey();
  try {
    raw = JSON.parse(localStorage.getItem(key) ?? "null");
    // One-time migrate a pre-uid layout into this account's slot.
    if (raw === null && key !== BASE_KEY) {
      const legacy = localStorage.getItem(BASE_KEY);
      if (legacy) {
        raw = JSON.parse(legacy);
        localStorage.removeItem(BASE_KEY);
        localStorage.setItem(key, legacy);
      }
    }
  } catch { /* ignore */ }
  const out: LayoutItem[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object" && item.type === "app" && typeof item.key === "string" && installed.has(item.key) && APP_BY_KEY.has(item.key) && !seen.has(item.key)) {
        seen.add(item.key);
        out.push({ type: "app", key: item.key });
      } else if (item && typeof item === "object" && item.type === "folder" && typeof item.id === "string" && Array.isArray(item.keys)) {
        const keys = (item.keys as unknown[]).filter((k): k is string => typeof k === "string" && installed.has(k) && APP_BY_KEY.has(k) && !seen.has(k));
        keys.forEach((k) => seen.add(k));
        if (keys.length === 1) {
          // A folder holding one app is just an app — dissolve it.
          out.push({ type: "app", key: keys[0] });
        } else if (keys.length > 0) {
          out.push({ type: "folder", id: item.id, name: typeof item.name === "string" ? item.name : "Folder", keys });
        }
      }
    }
  }
  // Apps installed since the layout was saved join at the end.
  for (const k of installedKeys) if (!seen.has(k)) out.push({ type: "app", key: k });
  return out;
}

/** True when this device has a saved layout — the launcher arrangement is
 *  per-device by design, so local always wins over the roaming copy. */
export function hasLocalLayout(): boolean {
  try { return localStorage.getItem(layoutKey()) != null; } catch { return false; }
}

export function saveLayout(items: LayoutItem[]): void {
  try { localStorage.setItem(layoutKey(), JSON.stringify(items)); } catch { /* ignore */ }
}
