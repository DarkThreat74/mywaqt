"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Calendar } from "lucide-react";
import { getOfflineDB } from "@/lib/offline/db";
import { getCachedPrayerSettings } from "@/lib/offline/settings-cache";
import { instantToWall } from "@/lib/timezone";
import { sanitizeTimings } from "@/lib/prayer/checkin";

// A Date whose browser-local fields equal the instant's wall clock in the
// user's stored timezone — grouping/formatting must use this zone or events
// land on the wrong day when it differs from the browser's.
function wallDate(d: Date): Date {
  const tz = getCachedPrayerSettings()?.timezone;
  if (!tz) return d;
  try {
    const w = instantToWall(d, tz);
    return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  } catch {
    return d;
  }
}

interface CalendarEvent {
  id: string;
  title: string;
  details?: string | null;
  startAt: string;
  endAt: string;
  type: "block" | "task" | "reminder" | "hangout";
  hangoutWith?: string | null;
  hangoutFriendId?: string | null;
  hangoutFriendIds?: string[] | null;
  color?: string | null;
  notify?: boolean;
  seriesId?: string | null;
}

interface PrayerTimes {
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
}

const PRAYER_NAMES: Array<{ key: keyof PrayerTimes; label: string; isPrayer: boolean }> = [
  { key: "fajr", label: "Fajr", isPrayer: true },
  { key: "sunrise", label: "Sunrise", isPrayer: false },
  { key: "dhuhr", label: "Dhuhr", isPrayer: true },
  { key: "asr", label: "Asr", isPrayer: true },
  { key: "maghrib", label: "Maghrib", isPrayer: true },
  { key: "isha", label: "Isha", isPrayer: true },
];

const TYPE_LABELS: Record<string, string> = {
  block: "Event",
  task: "Task",
  reminder: "Reminder",
  hangout: "Hangout",
};

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function formatTimeFromDate(date: Date): string {
  const d = wallDate(date);
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = h % 12 || 12;
  const period = h < 12 ? "AM" : "PM";
  return `${hour}:${String(m).padStart(2, "0")} ${period}`;
}

function formatTimeRange(startAt: string, endAt: string, type: string): string {
  const start = new Date(startAt);
  if (type === "reminder") {
    return formatTimeFromDate(start);
  }
  const end = new Date(endAt);
  // If start and end are at the same time, show just the start
  if (start.getTime() === end.getTime()) {
    return formatTimeFromDate(start);
  }
  return `${formatTimeFromDate(start)} - ${formatTimeFromDate(end)}`;
}

function getEventLocalDate(startAt: string): string {
  const d = wallDate(new Date(startAt));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isSameDay(startAt: string, endAt: string): boolean {
  return getEventLocalDate(startAt) === getEventLocalDate(endAt);
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Manual date formatter — avoids toLocaleDateString which produces different
// output on Node.js (server) vs browser (client), causing hydration mismatches
// in React 19 / Next.js 16 that trigger the error boundary.
function formatMonthDay(dateObj: Date): string {
  return `${MONTH_NAMES[dateObj.getMonth()]} ${dateObj.getDate()}`;
}

export default function ListViewClient({ today, initialWeek = 0 }: { today: string; initialWeek?: number }) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  // Per-day prayer times — each day's row shows ITS OWN times, not weekStart's.
  const [prayerTimesByDay, setPrayerTimesByDay] = useState<Record<string, PrayerTimes>>({});
  const [loading, setLoading] = useState(true);
  // Week offset lives in the URL (?week=N) — shareable + survives reloads.
  const [weekOffset, setWeekOffsetState] = useState(initialWeek);
  const setWeekOffset = (update: number | ((w: number) => number)) => {
    setWeekOffsetState((prev) => {
      const next = typeof update === "function" ? update(prev) : update;
      window.history.replaceState(
        null,
        "",
        next === 0 ? "/calendar/list" : `/calendar/list?week=${next}`,
      );
      return next;
    });
  };
  // Loading spinner waits 300ms — a fast fetch never flashes it (CRAFT G8).
  const [showLoading, setShowLoading] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const t = window.setTimeout(() => setShowLoading(true), 300);
    return () => window.clearTimeout(t);
  }, [loading]);
  // Locale-dependent label — computed AFTER mount to avoid hydration mismatch
  // (toLocaleDateString produces different output on Node.js vs browser)
  const [weekLabel, setWeekLabel] = useState<string>("");

  const weekStart = useMemo(() => addDays(today, weekOffset * 7), [today, weekOffset]);
  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);

  // Generate the 7 days of the current week view
  const weekDays = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  }, [weekStart]);

  const fetchEvents = useCallback(async () => {
    setLoading(true);
    // Load from IndexedDB cache first for instant display
    try {
      const db = getOfflineDB();
      // Use the _dateKey index instead of loading ALL events into memory.
      // This is critical at scale — toArray() on thousands of events is slow.
      const weekDateKeys = weekDays; // already YYYY-MM-DD strings
      const cached = await db.events.where("_dateKey").anyOf(weekDateKeys).toArray();
      if (cached.length > 0) {
        setEvents(cached.map((e) => ({
          id: e.id,
          title: e.title,
          startAt: e.startAt,
          endAt: e.endAt || e.startAt,
          type: e.type as CalendarEvent["type"],
          color: e.color,
          seriesId: e.seriesId,
        })));
        // Cached data is on screen — drop the spinner now; on lie-fi the API
        // call below can hang for the full budget and must not re-hide it.
        setLoading(false);
      }
    } catch { /* IndexedDB not available yet */ }

    // Then fetch from API to get fresh data
    try {
      const res = await fetch(`/api/events?from=${weekStart}&to=${weekEnd}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setEvents(data);
        }
      }
    } catch {
      // Offline — cached data is already showing from above
    } finally {
      setLoading(false);
    }
  }, [weekStart, weekEnd, weekDays]);

  // Fetch prayer times for every day in the viewed week — one request per
  // day, all parallel; failures leave that day's row without times.
  const fetchPrayerTimes = useCallback(async () => {
    const results = await Promise.all(
      weekDays.map(async (d) => {
        try {
          const res = await fetch(`/api/prayer-times?date=${d}`);
          if (!res.ok) return [d, null] as const;
          const safe = sanitizeTimings(await res.json());
          return [d, safe] as const;
        } catch {
          return [d, null] as const;
        }
      }),
    );
    const map: Record<string, PrayerTimes> = {};
    for (const [d, t] of results) if (t) map[d] = t;
    setPrayerTimesByDay(map);
  }, [weekDays]);

  useEffect(() => {
    // Defer to avoid cascading renders (react-hooks/set-state-in-effect)
    Promise.resolve().then(() => {
      fetchEvents();
      fetchPrayerTimes();
    });
  }, [fetchEvents, fetchPrayerTimes]);

  // Group events by day
  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const day of weekDays) {
      map.set(day, []);
    }
    const now = new Date();
    for (const event of events) {
      const eventDate = getEventLocalDate(event.startAt);
      if (map.has(eventDate)) {
        // For today only: hide events that have already ended
        // (current time is past the event's end time)
        if (eventDate === today) {
          const end = new Date(event.endAt);
          if (end.getTime() < now.getTime()) continue;
        }
        map.get(eventDate)!.push(event);
      } else {
        // Event might be on a day outside our week — skip
      }
    }
    // Sort events within each day by start time
    for (const [, eventList] of map) {
      eventList.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    }
    return map;
  }, [events, weekDays, today]);

  const totalEvents = useMemo(() => {
    let count = 0;
    for (const [, eventList] of eventsByDay) {
      count += eventList.length;
    }
    return count;
  }, [eventsByDay]);

  // Format week range label — computed in useEffect to avoid hydration mismatch
  // (toLocaleDateString output differs between Node.js server and browser client)
  useEffect(() => {
    Promise.resolve().then(() => {
      const start = new Date(weekStart + "T00:00:00");
      const end = new Date(weekEnd + "T00:00:00");
      const startFmt = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const endFmt = end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      if (weekOffset === 0) setWeekLabel(`This Week · ${startFmt} - ${endFmt}`);
      else if (weekOffset === 1) setWeekLabel(`Next Week · ${startFmt} - ${endFmt}`);
      else if (weekOffset === -1) setWeekLabel(`Last Week · ${startFmt} - ${endFmt}`);
      else setWeekLabel(`${startFmt} - ${endFmt}`);
    });
  }, [weekStart, weekEnd, weekOffset]);

  return (
    <div className="overflow-x-hidden">
      {/* Header with week navigation and view toggle */}
      <div className="border-b" style={{ borderColor: "var(--color-paper-3)" }}>
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 py-3 sm:px-6 sm:py-4">
          {/* Prev week */}
          <button
            onClick={() => setWeekOffset((w) => w - 1)}
            className="sk-icon-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Previous week"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          {/* Title + view toggle */}
          <div className="flex min-w-0 flex-1 flex-col items-center gap-1 sm:flex-row sm:justify-center sm:gap-4">
            <div className="text-center">
              <h1 className="sk-title truncate text-sm font-semibold tracking-tight sm:text-lg" style={{ color: "var(--color-ink)" }}>
                {weekLabel || (
                  // Neutral skeleton — never paint an empty h1
                  <span className="inline-block h-[1em] w-44 rounded" style={{ backgroundColor: "var(--color-paper-2)" }} aria-hidden="true" />
                )}
              </h1>
              <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {totalEvents} {totalEvents === 1 ? "event" : "events"}
              </p>
            </div>

            {/* Day/Month/List toggle */}
            <div
              className="sk-segment flex shrink-0 rounded-lg border"
              style={{ borderColor: "var(--color-paper-3)" }}
            >
              <Link
                href="/calendar/day"
                className="rounded-l-lg px-3 py-1.5 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-soft)" }}
              >
                Day
              </Link>
              <Link
                href="/calendar/month"
                className="px-3 py-1.5 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-soft)" }}
              >
                Month
              </Link>
              <span
                aria-current="page"
                className="rounded-r-lg px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                List
              </span>
            </div>
          </div>

          {/* Next week */}
          <button
            onClick={() => setWeekOffset((w) => w + 1)}
            className="sk-icon-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Next week"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* List content */}
      <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-6">
        {loading && !showLoading ? (
          <div className="py-16" aria-hidden />
        ) : loading ? (
          <div className="flex flex-col items-center justify-center py-16" role="status" aria-label="Loading events">
            <div
              className="h-6 w-6 animate-spin rounded-full border-2"
              style={{ borderColor: "var(--color-paper-3)", borderTopColor: "var(--color-accent)" }}
            />
            <p className="mt-3 text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading events…</p>
          </div>
        ) : totalEvents === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <Calendar className="mb-3 h-10 w-10" style={{ color: "var(--color-ink-muted)" }} />
            <p className="text-sm font-medium" style={{ color: "var(--color-ink-muted)" }}>
              No events {weekOffset === 0 ? "this week" : weekOffset > 0 ? "that week" : "that week"}.
            </p>
            <Link
              href="/calendar/day"
              className="mt-3 rounded-lg px-4 py-2 text-xs font-medium transition-opacity [@media(hover:hover)]:hover:opacity-90"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              Go to Day view to add events
            </Link>
          </div>
        ) : (
          <div className="sk-ldw">
            {weekDays.map((day) => {
              const dayEvents = eventsByDay.get(day) || [];
              if (dayEvents.length === 0) return null;

              const [y, m, d] = day.split("-").map(Number);
              const dateObj = new Date(y, m - 1, d);
              const dayName = DAY_NAMES[dateObj.getDay()];
              const isToday = day === today;
              const isTomorrow = day === addDays(today, 1);
              const isYesterday = day === addDays(today, -1);

              // Prayer times for THIS day — absent only when its fetch failed.
              const dayPrayerTimes = prayerTimesByDay[day] ?? null;

              return (
                <section key={day} className="sk-upd">
                  <h3 className="sk-upd-title">
                    <Link href={`/calendar/day?date=${day}`}>{dayName}</Link>
                    <span>
                      {formatMonthDay(dateObj)}
                      {isToday && " · today"}
                      {isTomorrow && " · tomorrow"}
                      {isYesterday && " · yesterday"}
                    </span>
                  </h3>

                  {dayPrayerTimes && (
                    <p className="sk-pl">
                      {PRAYER_NAMES.filter((p) => p.isPrayer).map((prayer) => {
                        const time = dayPrayerTimes[prayer.key];
                        if (!time) return null;
                        const [h, m] = time.split(":").map(Number);
                        const hour = h % 12 || 12;
                        const period = h < 12 ? "a" : "p";
                        return <b key={prayer.key}>{prayer.label.toLowerCase()} {hour}:{String(m).padStart(2, "0")}{period}</b>;
                      })}
                    </p>
                  )}

                  {dayEvents.map((event) => {
                    const eventColor = event.color || "var(--color-accent)";
                    const multiDay = !isSameDay(event.startAt, event.endAt);
                    return (
                      <Link
                        key={event.id}
                        href={`/calendar/day?date=${day}`}
                        className="sk-upr"
                      >
                        <span className="sk-uk" style={{ backgroundColor: eventColor }} aria-hidden="true" />
                        <span className="sk-ut">
                          {event.title}
                          <small>
                            {TYPE_LABELS[event.type]}
                            {multiDay && " · multi-day"}
                            {event.hangoutWith && ` · with ${event.hangoutWith}`}
                            {event.notify && " · notify"}
                            {event.seriesId && " · recurring"}
                          </small>
                        </span>
                        <span className="sk-um">{formatTimeRange(event.startAt, event.endAt, event.type)}</span>
                      </Link>
                    );
                  })}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
