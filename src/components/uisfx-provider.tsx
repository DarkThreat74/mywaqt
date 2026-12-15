"use client";

import { createContext, useContext, useEffect, useRef, useCallback, useState, type ReactNode } from "react";

// Type-only import — the actual uisfx library is loaded lazily in useEffect
// so it doesn't enter the initial bundle. This keeps the provider lightweight
// and lets it render synchronously (no hydration mismatch from ssr:false).
import type { UISFXPlayer, CueName, PlayOptions, PlayingSFX } from "uisfx";

interface UISFXContextValue {
  play: (cue: CueName, options?: PlayOptions) => PlayingSFX | null;
  unlock: () => Promise<void>;
  setEnabled: (enabled: boolean) => void;
  isEnabled: boolean;
  toggle: () => void;
}

const UISFXContext = createContext<UISFXContextValue | null>(null);

export function UISFXProvider({ children }: { children: ReactNode }) {
  const playerRef = useRef<UISFXPlayer | null>(null);
  // Backlog guard — uisfx schedules a buffer source per play() even while its
  // AudioContext is suspended (CarPlay/Bluetooth can hold it suspended for
  // minutes). Unbounded, those sources pile up and drain as one burst of
  // delayed sounds + a CPU spike. We dedupe and cap before they ever reach
  // the player.
  const lastCueRef = useRef<{ cue: string; at: number }>({ cue: "", at: 0 });
  const windowRef = useRef<number[]>([]);
  // Start with a stable default to avoid hydration mismatch.
  // The stored preference is applied in useEffect after mount.
  const [isEnabled, setIsEnabled] = useState(true);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("waqt:sound");
      if (stored) {
        const parsed = JSON.parse(stored);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- legitimate localStorage hydration after mount
        setIsEnabled(parsed.enabled !== false);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Lazy-load the uisfx audio engine AFTER hydration — keeps it out of
    // the initial bundle and the critical path.
    import("uisfx").then(({ createUISFX }) => {
      if (cancelled) return;
      const player = createUISFX({
        pack: "soft",
        volume: 0.5,
        preferences: { key: "waqt:sound" },
      });
      playerRef.current = player;

      // Unlock on first user interaction (required by browsers)
      const handleFirstInteraction = () => {
        player.unlock().catch(() => {});
        window.removeEventListener("pointerdown", handleFirstInteraction);
        window.removeEventListener("keydown", handleFirstInteraction);
      };
      window.addEventListener("pointerdown", handleFirstInteraction, { once: true });
      window.addEventListener("keydown", handleFirstInteraction, { once: true });

      // Store cleanup on the player ref for the teardown below
      (playerRef as unknown as { _cleanup?: () => void })._cleanup = () => {
        window.removeEventListener("pointerdown", handleFirstInteraction);
        window.removeEventListener("keydown", handleFirstInteraction);
        player.destroy().catch(() => {});
      };
    }).catch(() => { /* uisfx failed to load — sound is best-effort */ });

    return () => {
      cancelled = true;
      const cleanup = (playerRef as unknown as { _cleanup?: () => void })._cleanup;
      cleanup?.();
    };
  }, []);

  const play = useCallback((cue: CueName, options?: PlayOptions) => {
    const player = playerRef.current;
    if (!player) return null;
    if (document.hidden) return null; // backgrounded — nothing to hear anyway
    const now = performance.now();
    // Same cue inside 120ms is a double-fire, not a new sound
    if (lastCueRef.current.cue === cue && now - lastCueRef.current.at < 120) return null;
    lastCueRef.current = { cue, at: now };
    // Sliding window: max 12 sounds/sec across the whole app
    const w = windowRef.current;
    while (w.length && now - w[0] > 1000) w.shift();
    if (w.length >= 12) return null;
    w.push(now);
    return player.play(cue, options);
  }, []);

  const unlock = useCallback(async () => {
    await playerRef.current?.unlock();
  }, []);

  const setEnabled = useCallback((enabled: boolean) => {
    playerRef.current?.setEnabled(enabled);
    setIsEnabled(enabled);
  }, []);

  const toggle = useCallback(() => {
    setEnabled(!isEnabled);
  }, [isEnabled, setEnabled]);

  return (
    <UISFXContext.Provider value={{ play, unlock, setEnabled, isEnabled, toggle }}>
      {children}
    </UISFXContext.Provider>
  );
}

export function useUISFX() {
  const ctx = useContext(UISFXContext);
  if (!ctx) {
    // Safe fallback if provider isn't mounted — returns no-op
    return {
      play: () => null,
      unlock: async () => {},
      setEnabled: () => {},
      isEnabled: true,
      toggle: () => {},
    } as UISFXContextValue;
  }
  return ctx;
}
