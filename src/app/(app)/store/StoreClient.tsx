"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, LayoutGrid } from "lucide-react";
import { useHiddenTabs, refreshNavPrefs } from "@/lib/nav-prefs";
import { ALL_APPS, CATEGORIES, APP_BY_KEY, type AppDef } from "@/lib/app-registry";

/**
 * The store — its own app, not a drawer tab. Featured card up top, then
 * category shelves of rows: icon, name, one-liner, and a single
 * action per app — "Add to My apps" or "Open" (with "Remove" underneath).
 */

// Ask the SW to keep the app on-device so it opens offline.
function precacheRoute(href: string) {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "PRECACHE_ROUTES", urls: [href] });
  } catch { /* ignore */ }
}
function evictRoute(href: string) {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "EVICT_ROUTES", urls: [href] });
  } catch { /* ignore */ }
}

function IconTile({ app, size = 52 }: { app: AppDef; size?: number }) {
  const Art = app.art;
  return (
    <span
      className="sk-store-icon block shrink-0 rounded-2xl"
      style={{
        width: size, height: size, padding: Math.round(size * 0.18),
        backgroundColor: "var(--color-paper-2)",
        border: "1px solid var(--color-paper-3)",
        color: "var(--color-ink-soft)",
      }}
    >
      <Art />
    </span>
  );
}

export default function StoreClient() {
  const hiddenTabs = useHiddenTabs();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function setInstalled(key: string, installed: boolean) {
    const app = APP_BY_KEY.get(key);
    if (!app || busy) return;
    setBusy(key);
    setError(null);
    try {
      const next = new Set(hiddenTabs);
      if (installed) next.delete(key); else next.add(key);
      const r = await fetch("/api/settings/tabs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hiddenTabs: [...next] }),
      });
      if (r.ok) {
        refreshNavPrefs();
        if (installed) precacheRoute(app.href); else evictRoute(app.href);
      } else {
        setError("Could not update My apps — try again.");
      }
    } catch {
      setError("You're offline — this change needs a connection.");
    } finally {
      setBusy(null);
    }
  }

  const featured = APP_BY_KEY.get("/quran-tester") ?? ALL_APPS[0];

  return (
    <div className="min-h-dvh" style={{ backgroundColor: "var(--color-paper)" }}>
      {/* Header */}
      <div
        className="sk-store-head sticky top-0 z-20 border-b"
        style={{
          borderColor: "var(--color-paper-3)",
          backgroundColor: "var(--color-paper)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto grid w-full max-w-3xl grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 sm:px-6">
          <Link
            href="/calendar/day"
            className="sk-store-back-classic flex items-center justify-center rounded-full transition-colors hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-muted)", minHeight: 40, minWidth: 40 }}
            aria-label="Back to home"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </Link>
          <Link href="/calendar/day" className="sk-back sk-only hidden" aria-label="Back to home">
            ×
          </Link>
          <h1 className="sk-store-title-classic flex-1 text-center text-xl font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
            Store
          </h1>
          <h1 className="sk-title sk-art-tag sk-only hidden text-center text-xl font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
            contents
          </h1>
          <button
            onClick={() => window.dispatchEvent(new Event("open-tools-menu"))}
            className="sk-store-myapps-classic flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--color-paper-2)]"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            My apps
          </button>
          <span className="sk-topchip sk-only hidden">{ALL_APPS.length} apps</span>
        </div>
      </div>

      <div className="sk-store-body mx-auto w-full max-w-3xl px-4 pb-24 sm:px-6">
        {error && (
          <p className="mt-4 text-sm" style={{ color: "var(--color-error)" }} role="alert">
            {error}
          </p>
        )}

        <div className="sk-store-tabs sk-only hidden" role="group" aria-label="Apps sections">
          <button type="button" onClick={() => window.dispatchEvent(new Event("open-tools-menu"))}>
            my apps
          </button>
          <span aria-current="page">store</span>
        </div>

        <div className="sk-store-classic">
          <div
            className="sk-card sk-store-feature mt-5 flex items-center gap-4 overflow-hidden rounded-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
          >
            <IconTile app={featured} size={72} />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>
                Featured
              </p>
              <p className="mt-0.5 text-lg font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
                {featured.label}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                {featured.description}
              </p>
            </div>
          </div>

          {CATEGORIES.map((cat) => (
            <section key={cat.title} className="mt-8">
              <h2
                className="mb-1 text-base font-bold tracking-tight"
                style={{ color: "var(--color-ink)" }}
              >
                {cat.title}
              </h2>
              <div>
                {cat.keys.map((key) => {
                  const app = APP_BY_KEY.get(key);
                  if (!app) return null;
                  const installed = !hiddenTabs.has(key);
                  return (
                    <StoreRow key={key} app={app} installed={installed} busy={busy === key} onInstall={setInstalled} />
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        <p className="sk-store-label sk-only hidden">everything in the store</p>
        <div className="sk-store-list sk-only hidden">
          {ALL_APPS.map((app) => {
            const installed = !hiddenTabs.has(app.key);
            return (
              <StoreRow key={app.key} app={app} installed={installed} busy={busy === app.key} onInstall={setInstalled} />
            );
          })}
        </div>

        <p className="mt-10 text-center text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          Adding an app pins it to My apps.
        </p>
      </div>
    </div>
  );
}

function StoreRow({ app, installed, busy, onInstall }: {
  app: AppDef;
  installed: boolean;
  busy: boolean;
  onInstall: (key: string, installed: boolean) => Promise<void>;
}) {
  return (
    <div
      className="sk-store-row flex items-center gap-3.5 border-b py-3.5 last:border-b-0"
      style={{ borderColor: "var(--color-paper-3)" }}
    >
      <IconTile app={app} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
          {app.label}
          {app.ranked && (
            <span className="ml-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide align-middle" style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)" }}>
              Game
            </span>
          )}
        </p>
        <p className="truncate text-xs" style={{ color: "var(--color-ink-muted)" }}>
          {app.description}
        </p>
      </div>
      <div className="sk-store-actions flex shrink-0 flex-col items-center gap-1">
        {installed ? (
          <>
            <Link
              href={app.href}
              className="sk-chip rounded-full px-4 py-1.5 text-xs font-bold transition-opacity hover:opacity-80"
              style={{ backgroundColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
            >
              Open
            </Link>
            <button
              onClick={() => void onInstall(app.key, false)}
              disabled={busy}
              className="sk-store-remove text-[10px] font-medium transition-opacity hover:opacity-70 disabled:opacity-40"
              style={{ color: "var(--color-ink-muted)" }}
            >
              Remove
            </button>
          </>
        ) : (
          <button
            onClick={() => void onInstall(app.key, true)}
            disabled={busy}
            className="sk-chip rounded-full px-3.5 py-1.5 text-xs font-bold transition-opacity hover:opacity-80 disabled:opacity-40"
            style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)" }}
          >
            Add to My apps
          </button>
        )}
      </div>
    </div>
  );
}
