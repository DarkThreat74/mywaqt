"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Long-poll window sent to the server — it re-checks the DB every ~350ms and
// returns early the moment the match state changes, so this is effectively
// a persistent channel with HTTP plumbing. Under the SW's 35s live budget.
const WAIT_S = 20;
const RETRY_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Shared match-state channel for both 1v1 views. One held request at a time:
 * the first fetch returns immediately (no `since`), every response carries a
 * fingerprint `v`, and the next fetch holds until state differs — so updates
 * land in ~350ms+RTT instead of a poll interval, and idle matches cost
 * ~3 requests/min instead of 75.
 *
 * `poll()` kicks an extra immediate fetch — safe while a wait is open
 * (inFlight guard drops the duplicate; the held request returns promptly
 * anyway once the write lands).
 */
export function useMatchState<T extends { v?: string }>(matchId: string) {
  const [st, setSt] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const vRef = useRef<string | null>(null);
  const stRef = useRef<T | null>(null);
  const inFlight = useRef(false);
  const generation = useRef(0);

  const poll = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) return true;
    const gen = generation.current;
    inFlight.current = true;
    try {
      const q = vRef.current
        ? `?wait=${WAIT_S}&since=${encodeURIComponent(vRef.current)}`
        : "?wait=0";
      const res = await fetch(`/api/quran/match/${matchId}/state${q}`, { cache: "no-store" });
      // Only a hard 4xx is terminal — a 429/503 (rate limit, old SW severing
      // a held poll mid-deploy, dead link) must retry, not paint the error
      // screen over a live match.
      if (!res.ok) {
        if (res.status === 404 || res.status === 403 || res.status === 410) setErr("Match unavailable.");
        else if (res.status === 401) setErr("Your session expired — sign in again.");
        return false;
      }
      const s: T = await res.json();
      if (generation.current !== gen) return true; // matchId changed mid-flight
      vRef.current = s.v ?? null;
      stRef.current = s;
      setErr(null); // a transient error must not stick past recovery
      setSt(s);
      return true;
    } catch {
      return false; /* loop retries */
    } finally {
      inFlight.current = false;
    }
  }, [matchId]);

  // First-load timeout: offline, the loop retries forever while the
  // screen reads "Loading match…" — give up and offer a retry instead.
  useEffect(() => {
    if (st || err) return;
    const t = setTimeout(() => setStalled(true), 12000);
    return () => clearTimeout(t);
  }, [st, err]);

  // The channel itself: one long-poll after another, forever, until unmount.
  // Fetch-driven (not timer-driven), so it keeps running in backgrounded
  // WebViews where setInterval would be throttled — a friend accepting while
  // your screen is off is already applied when you wake it.
  useEffect(() => {
    generation.current += 1;
    // New match — a stale fingerprint sent as `since` would shortcut the
    // first fetch, and a stale terminal status would kill the loop dead.
    vRef.current = null;
    stRef.current = null;
    let live = true;
    (async () => {
      while (live) {
        const ok = await poll();
        if (!live) break;
        // Terminal states end the channel — a done/expired match has no more
        // transitions, so don't hold requests open for the life of the screen.
        const s = stRef.current as { status?: string } | null;
        if (s?.status === "done" || s?.status === "declined" || s?.status === "expired" || s?.status === "cancelled") break;
        if (!ok) await sleep(RETRY_MS); // healthy waits loop straight back in
      }
    })();
    const onVisible = () => { if (!document.hidden) void poll(); };
    window.addEventListener("pageshow", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.removeEventListener("pageshow", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [matchId, poll]);

  return { st, err, setErr, stalled, setStalled, poll };
}
