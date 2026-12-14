"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Check, Cake } from "lucide-react";
import { getOfflineDB } from "@/lib/offline/db";
import { prayerStatusVisual } from "@/lib/prayer/statusDisplay";
import { isBirthdayOn, turningAge } from "@/lib/birthdays/math";
import { getCachedPrayerSettings } from "@/lib/offline/settings-cache";

// User's stored timezone (same source DayViewClient uses) — events must be
// bucketed by local date in this zone, not the browser's, or an event set for
// Friday can render under Saturday.
function eventDateKey(d: Date): string {
  const tz = getCachedPrayerSettings()?.timezone;
  try {
    return d.toLocaleDateString("en-CA", tz ? { timeZone: tz } : undefined);
  } catch {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
  recurrenceRule?: string | null;
  seriesId?: string | null;
  notify?: boolean;
}

// Color palette for reminders — must match DayViewClient
const REMINDER_COLORS = [
  "#c2410c", "#0e7490", "#7c3aed", "#be185d",
  "#15803d", "#b45309", "#1e40af", "#9f1239",
];

function getReminderColor(title: string, chosenColor?: string | null): string {
  if (chosenColor && chosenColor.length >= 4) return chosenColor;
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = ((hash << 5) - hash) + title.charCodeAt(i);
    hash |= 0;
  }
  return REMINDER_COLORS[Math.abs(hash) % REMINDER_COLORS.length];
}

// Event times render in the user's stored timezone — Intl gives us the wall
// clock there; manual formatting keeps output stable across platforms.
function formatEventTime(isoString: string): string {
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return "";
  const tz = getCachedPrayerSettings()?.timezone;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).formatToParts(d);
    const hour = parts.find((p) => p.type === "hour")?.value ?? "";
    const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
    const period = (parts.find((p) => p.type === "dayPeriod")?.value ?? "AM").toUpperCase();
    return `${hour}:${minute} ${period}`;
  } catch {
    const h = d.getHours();
    const m = d.getMinutes();
    const hour = h % 12 || 12;
    const period = h < 12 ? "AM" : "PM";
    return `${hour}:${String(m).padStart(2, "0")} ${period}`;
  }
}

interface PrayerLogEntry {
  date: string;
  prayerName: string;
  status: string;
}

interface HomeworkDot {
  id: string;
  classColor: string | null;
}

interface MonthBirthday {
  id: string;
  name: string;
  birthMonth: number;
  birthDay: number;
  birthYear: number | null;
  color: string | null;
}

export default function MonthViewClient({ year: initialYear, month: initialMonth }: { year: number; month: number }) {
  // Client-side month state — prev/next and the month picker swap months
  // instantly (data refetch only, no SSR navigation). URL stays in sync.
  const [{ year, month }, setYm] = useState({ year: initialYear, month: initialMonth });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(initialYear);
  // Adopt a new server-driven y/m prop (adjust-during-render — no effect).
  const [lastProp, setLastProp] = useState({ year: initialYear, month: initialMonth });
  if (initialYear !== lastProp.year || initialMonth !== lastProp.month) {
    setLastProp({ year: initialYear, month: initialMonth });
    setYm({ year: initialYear, month: initialMonth });
  }
  const goTo = (y: number, m: number) => {
    setPickerOpen(false);
    if (y === year && m === month) return;
    setYm({ year: y, month: m });
    window.history.replaceState(null, "", `/calendar/month?year=${y}&month=${m}`);
  };
  const [eventsByDate, setEventsByDate] = useState<Record<string, CalendarEvent[]>>({});
  const [prayerLogsByDate, setPrayerLogsByDate] = useState<Record<string, PrayerLogEntry[]>>({});
  const [homeworkByDate, setHomeworkByDate] = useState<Record<string, HomeworkDot[]>>({});
  const [birthdays, setBirthdays] = useState<MonthBirthday[]>([]);
  const [maxVisibleEvents, setMaxVisibleEvents] = useState(2);

  // Responsive event count — show more events on larger screens
  useEffect(() => {
    const updateMaxEvents = () => {
      const w = window.innerWidth;
      if (w >= 1280) setMaxVisibleEvents(5);      // xl: 5
      else if (w >= 1024) setMaxVisibleEvents(4);  // lg: 4
      else if (w >= 768) setMaxVisibleEvents(3);   // md: 3
      else if (w >= 640) setMaxVisibleEvents(3);   // sm: 3
      else setMaxVisibleEvents(2);                  // mobile: 2
    };
    updateMaxEvents();
    window.addEventListener("resize", updateMaxEvents);
    return () => window.removeEventListener("resize", updateMaxEvents);
  }, []);
  const [loading, setLoading] = useState(true);
  // Loading label waits 300ms — a fast fetch never flashes it (CRAFT G8).
  const [showLoading, setShowLoading] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const t = window.setTimeout(() => setShowLoading(true), 300);
    return () => window.clearTimeout(t);
  }, [loading]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const fromStr = `${year}-${String(month).padStart(2, "0")}-01`;
      const daysInMonth = new Date(year, month, 0).getDate();
      const toStr = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

      // ── Step 1: Read from IndexedDB instantly (if cached) ──
      // Build date keys for the whole month and query IndexedDB
      try {
        const db = getOfflineDB();
        const dateKeys: string[] = [];
        for (let d = 1; d <= daysInMonth; d++) {
          dateKeys.push(`${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
        }

        const [cachedEvents, cachedLogs] = await Promise.all([
          db.events.where("_dateKey").anyOf(dateKeys).toArray(),
          db.prayerLogs.where("date").anyOf(dateKeys).toArray(),
        ]);

        if (cancelled) return;

        if (cachedEvents.length > 0) {
          const grouped: Record<string, CalendarEvent[]> = {};
          for (const e of cachedEvents) {
            const eventDate = e._dateKey;
            if (!grouped[eventDate]) grouped[eventDate] = [];
            grouped[eventDate].push({
              id: e.id,
              title: e.title,
              startAt: e.startAt,
              endAt: e.endAt ?? "",
              type: e.type as "block" | "task" | "reminder" | "hangout",
              color: e.color,
            });
          }
          for (const date of Object.keys(grouped)) {
            grouped[date].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
          }
          setEventsByDate(grouped);
        }

        if (cachedLogs.length > 0) {
          const grouped: Record<string, PrayerLogEntry[]> = {};
          for (const l of cachedLogs) {
            if (!grouped[l.date]) grouped[l.date] = [];
            grouped[l.date].push({
              date: l.date,
              prayerName: l.prayerName,
              status: l.status,
            });
          }
          setPrayerLogsByDate(grouped);
        }

        // If we have cached data, stop showing the spinner
        if (cachedEvents.length > 0 || cachedLogs.length > 0) {
          if (!cancelled) setLoading(false);
        }
      } catch {
        // IndexedDB read failed — continue to API fetch
      }

      // ── Step 2: Fetch from API in background ──
      try {
        const [eventsRes, logRes, hwRes, clsRes, bdayRes] = await Promise.all([
          fetch(`/api/events?from=${fromStr}&to=${toStr}`),
          fetch(`/api/prayer-log/range?from=${fromStr}&to=${toStr}`).catch(() => null),
          fetch(`/api/homework?from=${fromStr}&to=${toStr}`).catch(() => null),
          fetch("/api/classes").catch(() => null),
          fetch("/api/birthdays").catch(() => null),
        ]);

        // Birthdays recur annually — the whole list arrives in one fetch and
        // each cell matches on month/day.
        if (bdayRes?.ok && !cancelled) {
          const data = await bdayRes.json().catch(() => null);
          if (data && Array.isArray(data.birthdays)) {
            const catColors = new Map<string, string>(
              (Array.isArray(data.categories) ? data.categories : []).map(
                (c: { id: string; color: string }) => [c.id, c.color],
              ),
            );
            setBirthdays(data.birthdays.map((b: { id: string; name: string; birthMonth: number; birthDay: number; birthYear: number | null; categoryId: string | null }) => ({
              id: b.id,
              name: b.name,
              birthMonth: b.birthMonth,
              birthDay: b.birthDay,
              birthYear: b.birthYear,
              color: b.categoryId ? catColors.get(b.categoryId) ?? null : null,
            })));
          }
        }

        if (eventsRes.ok && !cancelled) {
          const events: CalendarEvent[] = await eventsRes.json().catch(() => []);
          // Malformed payload — keep cached data and keep processing the rest.
          if (Array.isArray(events)) {
          const grouped: Record<string, CalendarEvent[]> = {};
          for (const event of events) {
            const eventDate = eventDateKey(new Date(event.startAt));
            if (!grouped[eventDate]) grouped[eventDate] = [];
            grouped[eventDate].push(event);
          }
          for (const date of Object.keys(grouped)) {
            grouped[date].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
          }
          if (!cancelled) setEventsByDate(grouped);

          // Cache events in IndexedDB
          try {
            const db = getOfflineDB();
            // Delete old events for this month's date range
            const dateKeys: string[] = [];
            for (let d = 1; d <= daysInMonth; d++) {
              dateKeys.push(`${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
            }
            await db.events.where("_dateKey").anyOf(dateKeys).delete();
            await db.events.bulkPut(events.map((e) => {
              const eventDate = eventDateKey(new Date(e.startAt));
              return {
                id: e.id,
                userId: "",
                title: e.title,
                startAt: e.startAt,
                endAt: e.endAt,
                type: e.type,
                color: e.color || null,
                recurrenceRule: e.recurrenceRule || null,
                seriesId: e.seriesId || null,
                notify: e.notify,
                _dateKey: eventDate,
                _cachedAt: Date.now(),
              };
            }));
          } catch { /* non-critical */ }
          }
        }

        if (logRes?.ok && !cancelled) {
          const logs: PrayerLogEntry[] = await logRes.json().catch(() => []);
          if (Array.isArray(logs)) {
          const grouped: Record<string, PrayerLogEntry[]> = {};
          for (const log of logs) {
            if (!grouped[log.date]) grouped[log.date] = [];
            grouped[log.date].push(log);
          }
          if (!cancelled) setPrayerLogsByDate(grouped);

          // Cache prayer logs in IndexedDB
          try {
            const db = getOfflineDB();
            const dateKeys: string[] = [];
            for (let d = 1; d <= daysInMonth; d++) {
              dateKeys.push(`${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
            }
            await db.prayerLogs.where("date").anyOf(dateKeys).delete();
            await db.prayerLogs.bulkPut(logs.map((l) => ({
              id: `${l.date}_${l.prayerName}`,
              userId: "",
              date: l.date,
              prayerName: l.prayerName,
              status: l.status,
              wentToMasjid: null,
              lastCheckinAt: null,
              _cachedAt: Date.now(),
            })));
          } catch { /* non-critical */ }
          }
        }

        // ── Fetch homework for calendar dots ──
        if (hwRes?.ok && !cancelled) {
          const hwData = await hwRes.json().catch(() => []);
          if (Array.isArray(hwData)) {
            // Use classes fetched in parallel above
            const classColors: Record<string, string> = {};
            if (clsRes?.ok) {
              const clsData = await clsRes.json().catch(() => []);
              if (Array.isArray(clsData)) {
                for (const c of clsData) {
                  classColors[c.id] = c.color;
                }
              }
            }

            const grouped: Record<string, HomeworkDot[]> = {};
            for (const hw of hwData) {
              if (hw.status === "completed") continue;
              if (!grouped[hw.dueDate]) grouped[hw.dueDate] = [];
              grouped[hw.dueDate].push({
                id: hw.id,
                classColor: hw.classId ? classColors[hw.classId] || null : null,
              });
            }
            if (!cancelled) setHomeworkByDate(grouped);
          }
        }
      } catch {
        // ignore — cached data is already showing
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [year, month]);

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDay = new Date(year, month - 1, 1).getDay();
  const [today, setToday] = useState("");
  useEffect(() => {
    // Defer setState outside the effect body to avoid cascading renders
    Promise.resolve().then(() => {
      setToday(eventDateKey(new Date()));
    });
  }, []);

  // Determine which days are "done" (past days in the current month)
  // A day is done if it's before today (in the current month)
  function isDayDone(dateStr: string): boolean {
    return dateStr < today;
  }

  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const cells: Array<{ day: number | null; dateStr: string | null }> = [];

  for (let i = 0; i < firstDay; i++) {
    cells.push({ day: null, dateStr: null });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    cells.push({ day, dateStr });
  }

  const typeColors: Record<string, string> = {
    block: "var(--color-accent)",
    task: "var(--color-warmth)",
    reminder: "var(--color-ink-muted)",
    hangout: "var(--color-warmth)",
  };

  return (
    <div>
      {/* Month header with day/month toggle */}
      <div className="border-b" style={{ borderColor: "var(--color-paper-3)" }}>
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 overflow-x-hidden px-4 py-3 sm:px-6 sm:py-4">
          <button
            onClick={() => goTo(prevYear, prevMonth)}
            className="sk-icon-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Previous month"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="relative flex min-w-0 flex-1 flex-col items-center gap-1 sm:flex-row sm:justify-center sm:gap-4">
            {/* Month/year picker — tap the title to jump anywhere */}
            <button
              onClick={() => { setPickerYear(year); setPickerOpen((o) => !o); }}
              className="rounded-md px-2 py-1 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
              aria-label="Jump to month"
              aria-expanded={pickerOpen}
            >
              <h1 className="sk-title truncate text-sm font-semibold tracking-tight sm:text-lg" style={{ color: "var(--color-ink)" }}>
                {monthNames[month - 1]} {year}
              </h1>
            </button>
            {pickerOpen && (
              <div
                className="absolute left-1/2 top-full z-50 mt-1 w-64 -translate-x-1/2 rounded-xl border p-3 shadow-lg"
                style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-paper-3)" }}
              >
                <div className="mb-2 flex items-center justify-between">
                  <button
                    onClick={() => setPickerYear((y) => y - 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-md transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                    style={{ color: "var(--color-ink-soft)" }}
                    aria-label="Previous year"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="text-sm font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{pickerYear}</span>
                  <button
                    onClick={() => setPickerYear((y) => y + 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-md transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                    style={{ color: "var(--color-ink-soft)" }}
                    aria-label="Next year"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {monthNames.map((name, i) => (
                    <button
                      key={name}
                      onClick={() => goTo(pickerYear, i + 1)}
                      className="rounded-md px-1 py-2 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                      style={{
                        color: i + 1 === month && pickerYear === year ? "var(--color-paper)" : "var(--color-ink-soft)",
                        backgroundColor: i + 1 === month && pickerYear === year ? "var(--color-ink)" : "transparent",
                      }}
                    >
                      {name.slice(0, 3)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div
              className="sk-segment flex shrink-0 rounded-lg border"
              style={{ borderColor: "var(--color-paper-3)" }}
            >
              <Link
                href="/calendar/day"
                className="min-h-11 rounded-l-lg px-3 py-1.5 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-soft)" }}
              >
                Day
              </Link>
              <Link
                href={`/calendar/month?year=${year}&month=${month}`}
                aria-current="page"
                className="min-h-11 px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                Month
              </Link>
              <Link
                href="/calendar/list"
                className="min-h-11 rounded-r-lg px-3 py-1.5 text-xs font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-soft)" }}
              >
                List
              </Link>
            </div>
          </div>

          <button
            onClick={() => goTo(nextYear, nextMonth)}
            className="sk-icon-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}
            aria-label="Next month"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="mx-auto w-full max-w-5xl overflow-x-hidden px-3 py-4 sm:px-6 sm:py-6">
        {/* Day headers */}
        <div className="mb-1 grid grid-cols-7 gap-0.5 sm:gap-1">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
            <div
              key={day}
              className="text-center text-xs font-medium"
              style={{ color: "var(--color-ink-muted)" }}
            >
              {day}
            </div>
          ))}
        </div>

        {/* Calendar grid */}
        <div className="sk-mg2 grid grid-cols-7 gap-0.5 sm:gap-1" style={{ "--rows": Math.ceil(cells.length / 7) } as React.CSSProperties}>
          {cells.map((cell, i) => {
            if (!cell.day) {
              return <div key={i} className="sk-mxe min-h-[70px] sm:min-h-[100px] lg:min-h-[120px]" />;
            }

            const isToday = cell.dateStr === today;
            const done = cell.dateStr ? isDayDone(cell.dateStr) : false;
            const hasBirthday = cell.day != null && birthdays.some((b) => isBirthdayOn(b, year, month, cell.day!));
            const dayEvents = cell.dateStr ? eventsByDate[cell.dateStr] || [] : [];
            const blockEvents = dayEvents.filter((e) => e.type !== "reminder");
            const reminderEvents = dayEvents.filter((e) => e.type === "reminder");
            const dayLogs = cell.dateStr ? prayerLogsByDate[cell.dateStr] || [] : [];
            // Assumed is counted toward "marked" but never renders as a solid
            // confirmation — the day check stays hollow when it's included.
            const confirmedCount = dayLogs.filter((l) => prayerStatusVisual(l.status) === "confirmed").length;
            const assumedCount = dayLogs.filter((l) => prayerStatusVisual(l.status) === "assumed").length;
            const excusedCount = dayLogs.filter((l) => prayerStatusVisual(l.status) === "excused").length;
            const markedCount = confirmedCount + assumedCount + excusedCount;
            const allPrayed = markedCount === 5;
            const anyAssumed = assumedCount > 0;

            return (
              <Link
                key={cell.dateStr}
                href={`/calendar/day?date=${cell.dateStr}`}
                aria-label={`${monthNames[month - 1]} ${cell.day}, ${year}${isToday ? ", today" : ""} — ${dayEvents.length} event${dayEvents.length === 1 ? "" : "s"}${markedCount > 0 ? `, ${markedCount} of 5 prayers marked${anyAssumed ? " (some assumed)" : ""}` : ""}`}
                aria-current={isToday ? "date" : undefined}
                className={`sk-mx relative flex min-h-[70px] flex-col rounded-lg border p-1 text-xs transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)] sm:min-h-[100px] sm:p-1.5 lg:min-h-[120px]${isToday ? " sk-now" : ""}${done ? " sk-past" : ""}`}
                style={{
                  borderColor: isToday ? "var(--color-accent)" : "var(--color-paper-3)",
                  backgroundColor: isToday ? "var(--color-accent-faint)" : done ? "var(--color-paper-2)" : "var(--color-paper)",
                  opacity: done ? 0.6 : 1,
                }}
              >
                {/* Day number + homework squares + all-prayed check */}
                <span
                  className="sk-mxh mb-0.5 flex items-center justify-between gap-1 font-medium tabular-nums"
                  style={{
                    color: isToday ? "var(--color-accent)" : done ? "var(--color-ink-muted)" : "var(--color-ink)",
                    fontSize: 11,
                  }}
                >
                  <span className="flex items-center gap-1">
                    {/* Birthday marker — a soft cake circle behind the day
                        number so the date stays readable on top of it. */}
                    <span className="sk-mxn relative inline-flex h-5 w-5 items-center justify-center">
                      {hasBirthday && (
                        <span
                          className="absolute inset-0 flex items-center justify-center rounded-full"
                          style={{ backgroundColor: "var(--color-warmth-faint)", color: "var(--color-warmth)" }}
                          aria-hidden="true"
                        >
                          <Cake className="h-3.5 w-3.5 opacity-60" />
                        </span>
                      )}
                      <span className="relative">{cell.day}</span>
                    </span>
                    {/* Homework squares — next to the number, distinct from notification dots */}
                    {cell.dateStr && homeworkByDate[cell.dateStr] && homeworkByDate[cell.dateStr].length > 0 && (
                      <span className="sk-mxs flex items-center gap-0.5">
                        {homeworkByDate[cell.dateStr].slice(0, 3).map((hw) => (
                          <span
                            key={hw.id}
                            className="h-1.5 w-1.5 shrink-0 rounded-[1px]"
                            style={{ backgroundColor: hw.classColor || "var(--color-warmth)" }}
                            title="Homework due"
                          />
                        ))}
                        {homeworkByDate[cell.dateStr].length > 3 && (
                          <span className="text-[9px] font-semibold" style={{ color: "var(--color-ink-muted)" }}>
                            +{homeworkByDate[cell.dateStr].length - 3}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  {allPrayed && (
                    <span title={anyAssumed ? "All 5 marked — includes auto-assumed prayers" : "All 5 prayers marked"}>
                      <Check
                        className="h-3 w-3"
                        style={{ color: anyAssumed ? "var(--color-ink-muted)" : "var(--color-success)" }}
                        aria-label={anyAssumed ? "All prayers marked, some assumed" : "All prayers marked"}
                      />
                    </span>
                  )}
                </span>

                {/* Birthdays — cake glyph + name, category color when set */}
                {cell.dateStr && cell.day != null && (() => {
                  const todays = birthdays.filter((b) => isBirthdayOn(b, year, month, cell.day!));
                  if (todays.length === 0) return null;
                  const shown = todays.slice(0, 2);
                  return (
                    <div className="mb-0.5 flex flex-col gap-0.5">
                      {shown.map((b) => {
                        const color = b.color || "var(--color-warmth)";
                        const age = turningAge(b, new Date(year, month - 1, cell.day!));
                        return (
                          <div
                            key={b.id}
                            className="sk-mxc sk-bd flex items-center gap-1 truncate rounded px-1 py-0.5 text-[9px] font-medium leading-tight sm:text-[10px]"
                            style={{
                              backgroundColor: `color-mix(in oklab, ${color} 12%, transparent)`,
                              color,
                            }}
                            title={age !== null ? `${b.name} — turns ${age}` : b.name}
                          >
                            <Cake className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{b.name}</span>
                          </div>
                        );
                      })}
                      {todays.length > 2 && (
                        <span className="px-1 text-[9px] sm:text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                          +{todays.length - 2} more
                        </span>
                      )}
                    </div>
                  );
                })()}

                {/* Event blocks — show up to maxVisibleEvents, then "+N more" */}
                <div className="flex flex-col gap-0.5 overflow-hidden">
                  {blockEvents.slice(0, maxVisibleEvents).map((event) => {
                    const fmt = formatEventTime(event.startAt);
                    const color = (event.color && event.color.length >= 4 ? event.color : null) || typeColors[event.type] || "var(--color-accent)";
                    return (
                      <div
                        key={event.id}
                        className="sk-mxc truncate rounded px-1 py-0.5 text-[11px] font-medium leading-tight sm:text-[10px]"
                        style={{
                          backgroundColor: `color-mix(in oklab, ${color} 12%, transparent)`,
                          color: color,
                          borderLeft: `2px solid ${color}`,
                        }}
                      >
                        <span className="tabular-nums">{fmt}</span> {event.title}
                        {event.hangoutWith && <span className="ml-1 rounded-full px-1" style={{ backgroundColor: "color-mix(in oklab, var(--color-warmth) 14%, transparent)", color: "var(--color-warmth)" }}>with {event.hangoutWith}</span>}
                      </div>
                    );
                  })}
                  {blockEvents.length > maxVisibleEvents && (
                    <span
                      className="px-1 text-[11px] font-medium sm:text-[10px]"
                      style={{ color: "var(--color-ink-muted)" }}
                    >
                      +{blockEvents.length - maxVisibleEvents} more
                    </span>
                  )}

                  {/* Reminder indicators — colored dot + title on one line */}
                  {reminderEvents.length > 0 && (
                    <div className="mt-0.5 flex flex-col gap-0.5">
                      {reminderEvents.slice(0, maxVisibleEvents).map((event) => (
                        <div key={event.id} className="flex items-center gap-1 truncate">
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: getReminderColor(event.title, event.color) }}
                          />
                          <span className="truncate text-[11px] leading-tight sm:text-[10px]" style={{ color: "var(--color-ink-soft)" }}>
                            {event.title}
                          </span>
                        </div>
                      ))}
                      {reminderEvents.length > maxVisibleEvents && (
                        <span className="text-[11px] sm:text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                          +{reminderEvents.length - maxVisibleEvents} more
                        </span>
                      )}
                    </div>
                  )}

                </div>

              </Link>
            );
          })}
        </div>

        {loading && showLoading && (
          <p className="mt-4 text-sm" role="status" style={{ color: "var(--color-ink-muted)" }}>
            Loading events…
          </p>
        )}

        {/* Today link */}
        <div className="mt-6 text-center">
          <Link
            href="/calendar/day"
            className="text-sm font-medium underline underline-offset-4"
            style={{ color: "var(--color-accent)" }}
          >
            Go to today
          </Link>
        </div>
      </div>
    </div>
  );
}
