"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getCachedPrayerSettings } from "@/lib/offline/settings-cache";
import { todayInTimezone } from "@/lib/prayer/checkin";

/**
 * Client-side date header for the day calendar.
 *
 * Why client-side? The server computes "today" in the user's timezone, but
 * when the PWA is served from cache offline (possibly the next day), a
 * server-rendered date would be stale. This component computes "today"
 * on the client using the cached prayer timezone, so the cached shell
 * works correctly across days.
 *
 * HYDRATION-SAFE PATTERN:
 * `toLocaleDateString` and `Intl.DateTimeFormat` (Islamic calendar) produce
 * different output on the server (Node.js ICU) vs the client (browser ICU).
 * In React 19 / Next.js 16, this mismatch triggers the error boundary.
 * We compute ALL locale-dependent strings in useEffect and render a stable
 * fallback during SSR. This prevents hydration mismatches entirely.
 */
export default function DayDateHeader({ date, onNavigate }: { date: string; onNavigate?: (date: string) => void }) {
  const [today, setToday] = useState<string | null>(null);
  // Locale-dependent strings — computed AFTER mount to avoid hydration mismatch
  const [formattedDate, setFormattedDate] = useState<string>("");
  const [hijriDate, setHijriDate] = useState<string | null>(null);

  useEffect(() => {
    const cached = getCachedPrayerSettings();
    const tz = cached?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    // Defer setState to avoid cascading renders (react-hooks/set-state-in-effect)
    Promise.resolve().then(() => {
      try {
        setToday(todayInTimezone(tz));
      } catch {
        const now = new Date();
        setToday(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`);
      }

      // Compute locale-dependent date strings on the client only
      const [y, m, d] = date.split("-").map(Number);
      const dateObj = new Date(y, m - 1, d);
      setFormattedDate(dateObj.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
      }));

      // Hijri date — computed client-side via Intl.DateTimeFormat (islamic calendar)
      try {
        const hijri = new Intl.DateTimeFormat("en-US-u-ca-islamic-umalqura", {
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(dateObj).replace(/\s*AH\s*$/, "") + " AH";
        setHijriDate(hijri);
      } catch {
        setHijriDate(null);
      }

    });
  }, [date]);

  // Calculate prev/next days — pure arithmetic, no locale dependency, SSR-safe
  const [y, m, d] = date.split("-").map(Number);
  const prevDate = new Date(y, m - 1, d - 1);
  const nextDate = new Date(y, m - 1, d + 1);
  const prevStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}-${String(prevDate.getDate()).padStart(2, "0")}`;
  const nextStr = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, "0")}-${String(nextDate.getDate()).padStart(2, "0")}`;

  const dateObj = new Date(y, m - 1, d);
  const isToday = today !== null && date === today;

  // Rendered twice — once beside the hijri line on mobile, once beside the
  // date on desktop. Only one instance is visible per breakpoint.
  const viewToggle = (
    <div
      className="sk-segment flex shrink-0 rounded-lg border"
      style={{ borderColor: "var(--color-paper-3)" }}
    >
      <Link
        href={`/calendar/day?date=${date}`}
        aria-current="page"
        className="rounded-l-lg px-3 py-1.5 text-xs font-medium"
        style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
      >
        Day
      </Link>
      <Link
        href={`/calendar/month?year=${dateObj.getFullYear()}&month=${dateObj.getMonth() + 1}`}
        className="px-3 py-1.5 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
        style={{ color: "var(--color-ink-soft)" }}
      >
        Month
      </Link>
      <Link
        href="/calendar/list"
        className="rounded-r-lg px-3 py-1.5 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
        style={{ color: "var(--color-ink-soft)" }}
      >
        List
      </Link>
    </div>
  );

  return (
    <div className="sk-cal-head overflow-x-hidden border-b" style={{ borderColor: "var(--color-paper-3)" }}>
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 py-3 sm:px-6 sm:py-4">
        {/* Prev day — client-side swap when onNavigate is provided */}
        {onNavigate ? (
          <button
            onClick={() => onNavigate(prevStr)}
            className="sk-icon-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Previous day"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        ) : (
          <Link
            href={`/calendar/day?date=${prevStr}`}
            className="sk-icon-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Previous day"
          >
            <ChevronLeft className="h-5 w-5" />
          </Link>
        )}

        {/* Date + view toggle — mobile: 2 compact rows (date+chips, hijri+toggle) */}
        <div className="flex min-w-0 flex-1 flex-col items-center sm:flex-row sm:justify-center sm:gap-4">
          <div className="w-full text-center sm:w-auto">
            {/* Render stable fallback during SSR, real value after mount */}
            <h1 className="sk-title sk-cal-title flex items-center justify-center gap-1.5 text-sm font-semibold tracking-tight sm:text-lg" style={{ color: "var(--color-ink)" }}>
              {formattedDate ? (
                <span className="truncate">{formattedDate}</span>
              ) : (
                // Neutral skeleton — never flash a different date format pre-hydration
                <span className="inline-block h-[1em] w-40 rounded" style={{ backgroundColor: "var(--color-paper-2)" }} aria-hidden="true" />
              )}
              {isToday && (
                <span
                  className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold"
                  style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)" }}
                >
                  Today
                </span>
              )}
              {dateObj.getDay() === 5 && (
                <span
                  className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold"
                  style={{ backgroundColor: "var(--color-warmth-faint)", color: "var(--color-warmth)" }}
                >
                  Jumu&apos;ah
                </span>
              )}
            </h1>
            {hijriDate && (
              <p
                className="sk-subtitle truncate text-[11px] leading-tight"
                style={{ color: "var(--color-accent)", fontFamily: "var(--font-amiri, serif)" }}
              >
                {hijriDate}
              </p>
            )}
            {/* View toggle — own centered row on mobile */}
            <div className="mt-0.5 flex justify-center sm:hidden">{viewToggle}</div>
          </div>

          {/* Day/Month/List toggle — desktop sits beside the date */}
          <div className="hidden sm:flex">{viewToggle}</div>
        </div>

        {/* Next day — client-side swap when onNavigate is provided */}
        {onNavigate ? (
          <button
            onClick={() => onNavigate(nextStr)}
            className="sk-icon-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Next day"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        ) : (
          <Link
            href={`/calendar/day?date=${nextStr}`}
            className="sk-icon-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Next day"
          >
            <ChevronRight className="h-5 w-5" />
          </Link>
        )}
      </div>
    </div>
  );
}
