"use client";

import { useEffect } from "react";
import { X } from "lucide-react";

/** Paper detail card — centered sheet over a dimmed backdrop. Clicking the
 *  backdrop or pressing Esc closes. Used for dream/homework detail views. */
export function DetailCard({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="sk-card relative w-full max-w-sm rounded-2xl border p-5"
        style={{
          borderColor: "var(--color-paper-3)",
          backgroundColor: "var(--color-paper)",
          boxShadow: "0 24px 48px color-mix(in oklab, var(--color-ink) 25%, transparent)",
          maxHeight: "85dvh",
          overflowY: "auto",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute right-3 top-3 rounded-full p-1.5 transition-colors hover:bg-[var(--color-paper-2)]"
          style={{ color: "var(--color-ink-muted)" }}
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
        {children}
      </div>
    </div>
  );
}

/** Label + value row inside a DetailCard — renders nothing when empty. */
export function DetailRow({ label, children }: { label: string; children?: React.ReactNode }) {
  if (children == null || children === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-4 border-b py-2 last:border-b-0" style={{ borderColor: "var(--color-paper-3)" }}>
      <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em]" style={{ color: "var(--color-ink-muted)" }}>{label}</span>
      <span className="min-w-0 text-right text-sm" style={{ color: "var(--color-ink)" }}>{children}</span>
    </div>
  );
}
