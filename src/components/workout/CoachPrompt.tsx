"use client";

import { useEffect, useRef, useState } from "react";

// Timed-question popup: the coach's one-question-at-a-time voice. Rules the
// user set: 10s auto-close, X button, never a nuisance. Timeout closes and
// infers nothing — a non-answer is data too (the question stays unasked for
// the cooldown window so it can't nag).
export default function CoachPrompt({
  id,
  question,
  hint,
  options,
  timeoutSec = 10,
  onAnswer,
  onClose,
  input,
}: {
  id: string;
  question: string;
  hint?: string;
  options: { key: string; label: string }[];
  input?: { placeholder: string; unit: string };
  timeoutSec?: number;
  onAnswer: (key: string) => void;
  onClose: () => void;
}) {
  const [left, setLeft] = useState(timeoutSec);
  const done = useRef(false);
  useEffect(() => {
    const t = setInterval(() => {
      setLeft((v) => {
        if (v <= 1) {
          clearInterval(t);
          if (!done.current) { done.current = true; onClose(); }
          return 0;
        }
        return v - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [onClose]);

  const pick = (key: string) => {
    if (done.current) return;
    done.current = true;
    onAnswer(key);
  };

  return (
    <div key={id} className="fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-4 pointer-events-none">
      <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-[var(--color-accent-faint)] bg-[var(--color-paper)] p-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm font-medium leading-snug">{question}</p>
          <button
            aria-label="Dismiss"
            onClick={() => { if (!done.current) { done.current = true; onClose(); } }}
            className="shrink-0 rounded-full px-2 py-0.5 text-[var(--color-ink-muted)] hover:bg-[var(--color-background)]"
          >
            ✕
          </button>
        </div>
        {hint && <p className="mt-1 text-xs text-[var(--color-ink-muted)]">{hint}</p>}
        {input && (
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = (e.currentTarget.elements.namedItem("v") as HTMLInputElement).value;
              if (v && !done.current) { done.current = true; onAnswer(v); }
            }}
          >
            <input name="v" type="number" step="0.1" min="30" max="300" required placeholder={input.placeholder}
              className="w-24 rounded-lg border border-[var(--color-accent-faint)] bg-[var(--color-background)] px-3 py-1.5 text-sm" />
            <button type="submit" className="rounded-lg bg-[var(--color-accent)] px-3 py-1.5 text-sm text-white">Save {input.unit}</button>
          </form>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map((o) => (
            <button
              key={o.key}
              onClick={() => pick(o.key)}
              className="rounded-full border border-[var(--color-accent-faint)] px-3 py-1.5 text-sm hover:bg-[var(--color-background)]"
            >
              {o.label}
            </button>
          ))}
        </div>
        <div className="mt-3 h-0.5 w-full overflow-hidden rounded bg-[var(--color-background)]">
          <div
            className="h-full bg-[var(--color-accent)] transition-[width] duration-1000 ease-linear"
            style={{ width: `${(left / timeoutSec) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

// Cooldown memory — localStorage is enough: a dismissed question must not
// reappear for 30 days, an answered one never (same question identity).
export function promptSnoozed(id: string): boolean {
  try {
    const raw = localStorage.getItem(`coach-prompt:${id}`);
    if (!raw) return false;
    const until = parseInt(raw, 10);
    return Number.isFinite(until) && Date.now() < until;
  } catch { return false; }
}
export function snoozePrompt(id: string, days: number) {
  try { localStorage.setItem(`coach-prompt:${id}`, String(Date.now() + days * 86400000)); } catch { /* offline-private mode */ }
}
