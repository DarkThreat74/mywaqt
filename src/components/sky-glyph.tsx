"use client";

/**
 * Live sky glyph — a sun riding its arc between sunrise and maghrib
 * (dawn low at the horizon, high at midday, sinking toward dusk) and a
 * crescent + star once the sun is down. Replaces the old static moon doodle
 * the sketchbook chrome used to stamp next to the bell at all hours.
 *
 * DayPhaseIcon is pure (times + now) for callers that already have today's
 * timings; LiveSkyGlyph self-loads them from the IndexedDB month cache with
 * a /api/prayer-times fallback and ticks once a minute.
 */

import { useEffect, useState } from "react";

export function DayPhaseIcon({ times, now, className }: { times: Record<string, string> | null; now: number; className?: string }) {
  const toTs = (hhmm?: string) => {
    if (!hhmm) return NaN;
    const [h, m] = hhmm.split(":").map(Number);
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  };
  // Sunrise→maghrib is the sun's arc. Missing times → clock fallback
  // (6:00–18:00).
  const rise = toTs(times?.sunrise);
  const set = toTs(times?.maghrib);
  const dayStart = Number.isNaN(rise) ? toTs("06:00") : rise;
  const dayEnd = Number.isNaN(set) ? toTs("18:00") : set;

  const cls = className ?? "h-3.5 w-3.5 shrink-0";
  const isDay = now >= dayStart && now < dayEnd;
  if (!isDay) {
    // Crescent + star — night.
    return (
      <svg viewBox="0 0 24 24" className={cls} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M15.5 4a8 8 0 1 0 4.5 13.5A7 7 0 0 1 15.5 4z" />
        <path d="M18 5.5l.55 1.45L20 7.5l-1.45.55L18 9.5l-.55-1.45L16 7.5l1.45-.55z" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  // Sun position on a half-arc: 0 = rising at the horizon, 1 = setting.
  const p = Math.min(1, Math.max(0, (now - dayStart) / (dayEnd - dayStart)));
  const a = Math.PI * (1 - p);
  const cx = 12 + 7.5 * Math.cos(a);
  const cy = 17.5 - 7.5 * Math.sin(a);
  const high = Math.sin(a); // 0 at horizon → 1 at zenith
  return (
    <svg viewBox="0 0 24 24" className={cls} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      {/* horizon */}
      <path d="M2 18h20" opacity="0.45" />
      {/* faint full arc the sun travels */}
      <path d="M4.5 18A7.5 7.5 0 0 1 19.5 18" opacity="0.25" strokeDasharray="1.6 2.4" />
      {/* rays only appear as the sun climbs */}
      {high > 0.55 && (
        <>
          <path d={`M${cx} ${cy - 6.2}v-2`} />
          <path d={`M${cx - 5.2} ${cy - 3.4}l-1.5 -1.5`} />
          <path d={`M${cx + 5.2} ${cy - 3.4}l1.5 -1.5`} />
        </>
      )}
      <circle cx={cx} cy={cy} r="3.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Self-loading variant for chrome slots that don't already hold timings. */
export default function LiveSkyGlyph({ className }: { className?: string }) {
  const [times, setTimes] = useState<Record<string, string> | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const d = new Date();
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        let t: Record<string, string> | null = null;
        try {
          const { getOfflineDB } = await import("@/lib/offline/db");
          const cached = await getOfflineDB().prayerTimes.get(dateStr);
          if (cached?.sunrise && cached?.maghrib) t = cached as unknown as Record<string, string>;
        } catch { /* fall through to API */ }
        if (!t) {
          const r = await fetch(`/api/prayer-times?date=${dateStr}`);
          if (r.ok) t = await r.json();
        }
        if (!cancelled && t) setTimes(t);
      } catch { /* glyph falls back to 6:00–18:00 clock arc */ }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <span
      className="flex items-center justify-center"
      style={{ color: "var(--color-ink-muted)" }}
      title="The sky right now"
      aria-hidden="true"
    >
      <DayPhaseIcon times={times} now={now} className={className ?? "h-[18px] w-[18px]"} />
    </span>
  );
}
