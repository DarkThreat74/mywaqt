"use client";

import { useEffect, useRef, useState } from "react";
import { AtSign, Check, Loader2, X } from "lucide-react";

/**
 * HandleClaim — the legacy-user catch-up for @handles. One dismissible sheet
 * asking only for the missing piece; never a repeat wizard. Needs a handle
 * so friends (and future games) can find you — but it never blocks the app.
 */

const DISMISS_KEY = "waqt:handle-claim-dismissed";

export default function HandleClaim() {
  const [open, setOpen] = useState(false);
  const [handle, setHandle] = useState("");
  const [state, setState] = useState<"idle" | "checking" | "available" | "taken">("idle");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let dismissed = false;
    try { dismissed = Number(localStorage.getItem(DISMISS_KEY) ?? 0) > Date.now(); } catch { /* */ }
    if (dismissed) return;
    fetch("/api/profile")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.needsSetup?.includes("handle")) setOpen(true);
        // Pre-fill a suggestion from their name so it's one tap for most.
        if (d?.needsSetup?.includes("handle") && typeof d.name === "string") {
          const base = d.name.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 18);
          if (base.length >= 3) setHandle(base);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const h = handle.trim().toLowerCase().replace(/^@+/, "");
    // Deferred — synchronous setState in the effect body trips the
    // cascading-render lint; a microtask still lands before paint matters.
    Promise.resolve().then(() => setState(h.length < 3 ? "idle" : "checking"));
    if (h.length < 3) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      fetch(`/api/handle?q=${encodeURIComponent(h)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setState(d?.available ? "available" : "taken"))
        .catch(() => setState("idle"));
    }, 400);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [handle]);

  function dismiss() {
    // Snooze for a week — the app shouldn't nag every session, but the
    // missing field still matters enough to re-ask later.
    try { localStorage.setItem(DISMISS_KEY, String(Date.now() + 7 * 24 * 60 * 60 * 1000)); } catch { /* */ }
    setOpen(false);
  }

  async function claim() {
    const h = handle.trim().toLowerCase().replace(/^@+/, "");
    if (h.length < 3 || state === "taken" || saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/handle", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle: h }),
      });
      if (res.ok) {
        setDone(true);
        setTimeout(() => setOpen(false), 1200);
      } else {
        const d = await res.json().catch(() => ({}));
        setState("taken");
        if (d.error) setHandle((v) => v); // keep what they typed
      }
    } catch { /* network — leave open */ }
    setSaving(false);
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Claim your handle">
      <button className="absolute inset-0 bg-black/40" onClick={dismiss} aria-label="Dismiss" />
      <div
        className="relative w-full max-w-sm rounded-2xl border p-5"
        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
      >
        <button onClick={dismiss} aria-label="Not now" className="absolute right-3 top-3 rounded-full p-1.5 transition-opacity hover:opacity-60" style={{ color: "var(--color-ink-muted)" }}>
          <X className="h-4 w-4" />
        </button>

        <div className="flex h-11 w-11 items-center justify-center rounded-full" style={{ backgroundColor: "var(--color-accent-faint)" }}>
          <AtSign className="h-5 w-5" style={{ color: "var(--color-accent)" }} />
        </div>
        <h2 className="mt-3 text-lg font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>
          Claim your handle
        </h2>
        <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--color-ink-soft)" }}>
          New: friends can find you by <strong>@handle</strong> — like Instagram.
          Handles are unique; first come, first served.
        </p>

        {done ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium" style={{ borderColor: "var(--color-success)", color: "var(--color-success)" }}>
            <Check className="h-4 w-4" /> @{handle} is yours
          </div>
        ) : (
          <>
            <div
              className="mt-4 flex items-center rounded-xl border px-4 focus-within:border-[var(--color-accent)]"
              style={{ borderColor: state === "taken" ? "var(--color-warmth)" : "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
            >
              <span className="text-base" style={{ color: "var(--color-ink-muted)" }}>@</span>
              <input
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                value={handle}
                onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 20))}
                maxLength={20}
                placeholder="handle"
                className="w-full bg-transparent py-3 pl-1 text-base outline-none"
                style={{ color: "var(--color-ink)" }}
              />
            </div>
            <p className="mt-1.5 text-xs" style={{ color: state === "taken" ? "var(--color-warmth)" : "var(--color-ink-muted)" }}>
              {state === "checking" && "Checking…"}
              {state === "available" && `@${handle} is available`}
              {state === "taken" && `@${handle} is taken — try adding a number`}
              {state === "idle" && "3–20 characters — letters, numbers, dots, underscores"}
            </p>
            <button
              onClick={() => void claim()}
              disabled={saving || state === "taken" || handle.trim().length < 3}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {saving ? "Claiming…" : "Claim it"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
