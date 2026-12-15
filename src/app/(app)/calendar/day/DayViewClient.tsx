"use client";

import { useState, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Plus, X, MapPin, Repeat, ChevronDown, ChevronUp, Check, Bell, BellOff, BookOpen, Trash2, Pencil, Play, Sunrise, Eye, EyeOff, Cake, Dumbbell, Target, GraduationCap, BookOpenText, AlarmClock, Flag, Users, Tag, Search } from "lucide-react";
import Link from "next/link";
import PrayerCheckinPopup from "@/components/prayer-checkin-popup";
import { layoutOverlap } from "@/lib/calendar/overlap";
import { useUISFX } from "@/components/uisfx-provider";
import { getDisplayAsrTime, isFridayDate, sanitizeTimings, type PrayerKey } from "@/lib/prayer/checkin";
import { prayerStatusVisual } from "@/lib/prayer/statusDisplay";
import { invalidateApiCache, removeOutboxItem } from "@/lib/sw-helpers";
import { getOfflineDB } from "@/lib/offline/db";
import { getCachedPrayerSettings, setCachedPrayerSettings, getCachedHaydPeriods, setCachedHaydPeriods } from "@/lib/offline/settings-cache";
import { syncEventsToCache, addEventToCache, updateEventInCache, deleteEventFromCache, upsertPrayerLogToCache } from "@/lib/offline/cache-writers";
import { instantToWall, wallClockToUtc } from "@/lib/timezone";
import { isBirthdayOn, turningAge } from "@/lib/birthdays/math";
import PlanBlocksSheet, { type BlockWithAssignments } from "@/components/plan-blocks-sheet";
import { PolaroidLightbox, ScrapbookItemView, ScrapbookStudio, type ScrapbookItem } from "@/components/scrapbook";
import { crumple, restore } from "@/lib/paper-motion";
import { freeGaps, fmtDur, fmtMin, DAY_START, DAY_END, type Interval } from "@/lib/blocks/gaps";
import { beginIntake, getSession, subscribeSession, resumeSession, setOverlayOpen } from "@/lib/study/session";
import { lockBodyScroll } from "@/lib/body-scroll-lock";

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
  tagPlaceId?: string | null;
  tagPlaceName?: string | null;
  tagPlaceAddress?: string | null;
  color?: string | null;
  notify?: boolean;
  sharePublic?: boolean;
  recurrenceRule?: string | null;
  seriesId?: string | null;
  createdVia?: string | null;
  _pending?: boolean;
}

interface PrayerTimes {
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
  // Optional extras from the API (nafl markers + masjid iqamah)
  imsak?: string | null;
  firstThird?: string | null;
  lastThird?: string | null;
  showNaflTimes?: boolean;
  masjidName?: string | null;
  masjidIqamah?: {
    manual?: Partial<Record<"fajr" | "dhuhr" | "asr" | "maghrib" | "isha", string>>;
    fixed?: (string | null)[];
    offsets?: (number | null)[];
    jummah?: string[] | null;
  } | null;
  timeOffsetMinutes?: number;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i); // 12 AM to 11 PM (all 24 hours)
const HOUR_HEIGHT = 56; // px per hour
const TIME_COL = 44; // px — time label column
const DEFAULT_START_HOUR = 5; // 5 AM — default visible start

function roundedCurrentEventRange(timeZone?: string): [string, string] {
  // Wall-clock "now" in the user's stored timezone — browser-local time would
  // default events to the wrong hour for travelers.
  let h = new Date().getHours();
  let m = new Date().getMinutes();
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hour: "numeric",
        minute: "numeric",
        hour12: false,
      }).formatToParts(new Date());
      h = parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10) % 24;
      m = parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
    } catch { /* fall back to browser tz */ }
  }
  let startHour = Math.round(h + m / 60) % 24;
  // 23:30+ rounds up to midnight — keep the event inside the viewed day.
  if (startHour === 0 && h >= 23) startHour = 23;
  if (startHour === 23) return ["23:00", "23:59"];
  const fmt = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
  return [fmt(startHour), fmt((startHour + 1) % 24)];
}

type PrayerTimeKey = "fajr" | "sunrise" | "dhuhr" | "asr" | "maghrib" | "isha";

const PRAYER_NAMES: Array<{
  key: PrayerTimeKey;
  label: string;
  color: string;
  isPrayer: boolean;
}> = [
  { key: "fajr", label: "Fajr", color: "var(--color-accent)", isPrayer: true },
  { key: "sunrise", label: "Sunrise", color: "var(--color-warmth)", isPrayer: false },
  { key: "dhuhr", label: "Dhuhr", color: "var(--color-accent)", isPrayer: true },
  { key: "asr", label: "Asr", color: "var(--color-accent)", isPrayer: true },
  { key: "maghrib", label: "Maghrib", color: "var(--color-warmth)", isPrayer: true },
  { key: "isha", label: "Isha", color: "var(--color-accent)", isPrayer: true },
];

// Color palette for reminders — each reminder gets a distinct color
const REMINDER_COLORS = [
  "#c2410c", // burnt orange
  "#0e7490", // teal
  "#7c3aed", // violet
  "#be185d", // rose
  "#15803d", // forest green
  "#b45309", // amber
  "#1e40af", // deep blue
  "#9f1239", // crimson
];

// Color palette for event blocks — user-selectable (36 visually distinct colors)
const EVENT_COLORS = [
  { label: "Teal", value: "#0e7490" },
  { label: "Burnt Orange", value: "#c2410c" },
  { label: "Violet", value: "#7c3aed" },
  { label: "Rose", value: "#be185d" },
  { label: "Forest Green", value: "#15803d" },
  { label: "Amber", value: "#b45309" },
  { label: "Royal Blue", value: "#1e40af" },
  { label: "Crimson", value: "#9f1239" },
  { label: "Indigo", value: "#4338ca" },
  { label: "Mustard", value: "#a16207" },
  { label: "Magenta", value: "#a21caf" },
  { label: "Pine", value: "#166534" },
  { label: "Rust", value: "#7c2d12" },
  { label: "Slate Blue", value: "#3730a3" },
  { label: "Plum", value: "#86198f" },
  { label: "Olive", value: "#4d7c0f" },
  { label: "Coral", value: "#e11d48" },
  { label: "Cyan", value: "#0891b2" },
  { label: "Lime", value: "#65a30d" },
  { label: "Periwinkle", value: "#6366f1" },
  { label: "Salmon", value: "#f43f5e" },
  { label: "Turquoise", value: "#0d9488" },
  { label: "Brick", value: "#991b1b" },
  { label: "Lavender", value: "#8b5cf6" },
  { label: "Gold", value: "#ca8a04" },
  { label: "Moss", value: "#3f6212" },
  { label: "Navy", value: "#1e3a8a" },
  { label: "Ruby", value: "#b91c1c" },
  { label: "Sage", value: "#84a98c" },
  { label: "Mauve", value: "#a4778e" },
  { label: "Clay", value: "#a8453b" },
  { label: "Steel", value: "#475569" },
  { label: "Marigold", value: "#d97706" },
  { label: "Emerald", value: "#059669" },
  { label: "Bronze", value: "#92400e" },
  { label: "Mulberry", value: "#7e22ce" },
];

const TYPE_COLORS: Record<string, string> = {
  block: "var(--color-accent)",
  task: "var(--color-warmth)",
  reminder: "var(--color-ink-muted)",
  hangout: "var(--color-warmth)",
};

const TYPE_BG: Record<string, string> = {
  block: "color-mix(in oklab, var(--color-accent) 14%, transparent)",
  task: "color-mix(in oklab, var(--color-warmth) 14%, transparent)",
  reminder: "transparent",
  hangout: "color-mix(in oklab, var(--color-warmth) 18%, transparent)",
};

// Source-specific accents — a workout event must never look like a class.
const VIA_COLORS: Record<string, string> = {
  workout: "#e06c4f",
  goal: "#4f9e6b",
  class: "#7c6fd4",
  study: "#4f86c6",
  homework: "#4f86c6",
  quran: "#2fa08f",
  deadline: "var(--color-error)", // hard cutoffs are red — reserved, per Things convention
};

// ── Manual date/time formatters (hydration-safe) ──
// toLocaleDateString / toLocaleTimeString produce different output on Node.js
// (server) vs browser (client), causing hydration mismatches in React 19.
// These manual formatters produce identical output on both platforms.
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatTimeFromDate(d: Date): string {
  if (isNaN(d.getTime())) return "";
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = h % 12 || 12;
  const period = h < 12 ? "AM" : "PM";
  return `${hour}:${String(m).padStart(2, "0")} ${period}`;
}

function formatShortDate(d: Date): string {
  if (isNaN(d.getTime())) return "";
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

function formatWeekdayShortDate(d: Date): string {
  if (isNaN(d.getTime())) return "";
  return `${DAY_SHORT[d.getDay()]}, ${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

// YYYY-MM-DD in a given IANA timezone (falls back to device tz on bad input).
// en-CA formats as ISO — avoids locale-string reparsing bugs.
function localDateStrInTz(d: Date, timeZone?: string): string {
  try {
    return d.toLocaleDateString("en-CA", timeZone ? { timeZone } : undefined);
  } catch {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
}

// A Date whose browser-local fields equal the instant's wall clock in `timeZone`,
// so the manual formatters above (which read local fields) render user-tz values.
function wallDateInTz(d: Date, timeZone?: string): Date {
  if (!timeZone) return d;
  try {
    const w = instantToWall(d, timeZone);
    return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  } catch {
    return d;
  }
}

// ISO instant for a wall-clock date+time in the user's timezone — the inverse
// of wallDateInTz. new Date("YYYY-MM-DDTHH:mm") would parse in the *browser* tz.
function localInputToIso(date: string, time: string, timeZone?: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  if (!timeZone) return new Date(y, mo - 1, d, h, mi, 0).toISOString();
  try {
    return wallClockToUtc(y, mo, d, h, mi, 0, timeZone).toISOString();
  } catch {
    return new Date(y, mo - 1, d, h, mi, 0).toISOString();
  }
}

// Deterministic color assignment for reminders based on title
// Falls back to user-chosen color if set
function getReminderColor(title: string, chosenColor?: string | null): string {
  if (chosenColor && chosenColor.length >= 4) return chosenColor;
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = ((hash << 5) - hash) + title.charCodeAt(i);
    hash |= 0;
  }
  return REMINDER_COLORS[Math.abs(hash) % REMINDER_COLORS.length];
}

// Escape-to-close + focus trap + focus-restore for the hand-rolled dialogs.
// `active` gates the effect; `onEscape` is read through a ref so callers can
// pass a fresh closure each render without re-running the trap.
function useModalA11y(
  active: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onEscape: () => void,
) {
  const escapeRef = useRef(onEscape);
  useEffect(() => {
    escapeRef.current = onEscape;
  });
  const restoreRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = containerRef.current;
    const focusables = () =>
      Array.from(
        root?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    // Move focus into the dialog — prefer the first field, else first control.
    const t = window.setTimeout(() => {
      const first =
        root?.querySelector<HTMLElement>("input, textarea") ?? focusables()[0] ?? root;
      first?.focus?.();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== "Tab" || !root) return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (activeEl === first || activeEl === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey, true);
      restoreRef.current?.focus?.();
      restoreRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
}

export default function DayViewClient({ date }: { date: string }) {
  const { play } = useUISFX();
  // Dhuhr displays as Jumu'ah on Fridays — same log row, just a label.
  const prayerLabel = (key: string, fallback: string) =>
    key === "dhuhr" && isFridayDate(date) ? "Jumu'ah" : fallback;
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [scrapbookItems, setScrapbookItems] = useState<ScrapbookItem[]>([]);
  const [scrapbookStudio, setScrapbookStudio] = useState<ScrapbookItem["kind"] | null>(null);
  const [scrapbookDeleting, setScrapbookDeleting] = useState<Set<string>>(new Set());
  const [scrapbookLightbox, setScrapbookLightbox] = useState<Extract<ScrapbookItem, { kind: "polaroid" }> | null>(null);
  const [prayerTimes, setPrayerTimes] = useState<PrayerTimes | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDetails, setNewDetails] = useState("");
  const [hangoutWith, setHangoutWith] = useState("");
  const [hangoutFriendId, setHangoutFriendId] = useState<string | null>(null);
  const [hangoutFriendIds, setHangoutFriendIds] = useState<string[]>([]);
  const [friendsList, setFriendsList] = useState<Array<{ id: string; name: string; groupLabel?: string | null; metTag?: string | null; notes?: string | null; hasPhoto?: boolean; updatedAt?: string | null }> | null>(null);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const tagWrapRef = useRef<HTMLDivElement>(null);
  const summaryWrapRef = useRef<HTMLDivElement>(null);
  const [friendSearch, setFriendSearch] = useState("");
  const [placeSearch, setPlaceSearch] = useState("");
  const [placeList, setPlaceList] = useState<Array<{ id: string; name: string; address?: string; kind?: string }>>([]);
  const [placeStatus, setPlaceStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [placeCategory, setPlaceCategory] = useState<"E" | "M" | "D">("D");
  const [tagType, setTagType] = useState<"menu" | "friend" | "place">("menu");
  const [tagPlace, setTagPlace] = useState<{ id: string; name: string; address?: string } | null>(null);
  const [friendProfile, setFriendProfile] = useState<{ id: string; name: string; groupLabel?: string | null; metTag?: string | null; notes?: string | null } | null>(null);
  const [placeProfile, setPlaceProfile] = useState<{ name: string; address?: string | null } | null>(null);
  const [newStart, setNewStart] = useState("09:00");
  const [newEnd, setNewEnd] = useState("10:00");
  const [newType, setNewType] = useState<"block" | "task" | "reminder" | "hangout">("block");
  // Smart event kind — links occurrences to a feature (class/goal/study/quran).
  const [eventKind, setEventKind] = useState<"event" | "class" | "goal" | "study" | "quran" | "workout">("event");
  const [workoutDays, setWorkoutDays] = useState<Array<{ id: string; name: string; weekday: number }>>([]);
  const [classId, setClassId] = useState<string | null>(null);
  const [classStartDate, setClassStartDate] = useState("");
  const [goalTab, setGoalTab] = useState<string>("all");
  const [dailyGoalDraft, setDailyGoalDraft] = useState("");
  // Add-event stepper: 1 = type picker, 2 = fields. Editing skips step 1.
  const [formStep, setFormStep] = useState(1);
  const [entityId, setEntityId] = useState<string | null>(null);
  const [classesList, setClassesList] = useState<Array<{ id: string; name: string; color: string }>>([]);
  const [goalsList, setGoalsList] = useState<Array<{ id: string; title: string; goalType?: string; targetDate?: string | null; progressCurrent: number; progressTarget: number | null }>>([]);
  const [dailyGoals, setDailyGoals] = useState<Array<{ id: string; title: string; progressCurrent: number; progressTarget: number | null }>>([]);
  const [dailyGoalComposerOpen, setDailyGoalComposerOpen] = useState(false);
  // Today's goal-event check-offs, per date — local intent, not server truth.
  const [goalChecks, setGoalChecks] = useState<Set<string>>(new Set());
  const [goalsOpen, setGoalsOpen] = useState(false);
  const goalEvents = useMemo(
    () => events.filter((e) => e.createdVia?.startsWith("goal:")),
    [events],
  );
  // Combined goals pill — today's daily goals plus planned goal events,
  // counted once per underlying goal so a planned daily goal isn't doubled.
  const plannedGoalIds = useMemo(
    () => new Set(goalEvents.map((e) => (e.createdVia || "").split(":")[1]).filter(Boolean)),
    [goalEvents],
  );
  const goalAllIds = useMemo(
    () => new Set([...dailyGoals.map((g) => g.id), ...plannedGoalIds]),
    [dailyGoals, plannedGoalIds],
  );
  const goalDoneIds = useMemo(() => {
    const done = new Set<string>();
    for (const g of dailyGoals) {
      if (g.progressTarget !== null && g.progressCurrent >= g.progressTarget) done.add(g.id);
    }
    for (const ev of goalEvents) {
      if (!goalChecks.has(ev.id)) continue;
      const gid = (ev.createdVia || "").split(":")[1];
      if (gid) done.add(gid);
    }
    return done;
  }, [dailyGoals, goalEvents, goalChecks]);
  const goalDoneCount = goalDoneIds.size;
  const goalTotalCount = goalAllIds.size;
  useEffect(() => {
    // Deferred — a sync setState in the effect body trips the cascade rule.
    Promise.resolve().then(() => {
      try {
        const raw = localStorage.getItem(`waqt:goal-checks:${date}`);
        setGoalChecks(new Set(raw ? JSON.parse(raw) : []));
      } catch { setGoalChecks(new Set()); }
    });
  }, [date]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      try {
        const raw = localStorage.getItem(`waqt:scrapbook:${date}`);
        const parsed = raw ? JSON.parse(raw) : [];
        if (!cancelled) setScrapbookItems(Array.isArray(parsed) ? parsed : []);
      } catch { if (!cancelled) setScrapbookItems([]); }
    });
    fetch(`/api/scrapbook?date=${encodeURIComponent(date)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !Array.isArray(data?.items)) return;
        setScrapbookItems(data.items);
        try { localStorage.setItem(`waqt:scrapbook:${date}`, JSON.stringify(data.items)); } catch { /* full */ }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [date]);

  const saveScrapbookItem = async (item: ScrapbookItem) => {
    const imageData = item.kind === "polaroid" ? item.imageData : undefined;
    const imageMime = item.kind === "polaroid" ? item.imageMime : undefined;
    const res = await fetch("/api/scrapbook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, item, imageData, imageMime }),
    }).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => null) : null;
    if (!data?.item) {
      setError("Couldn't save that to the page. Try again.");
      play("error");
      return;
    }
    setScrapbookItems((prev) => {
      const next = [...prev, data.item as ScrapbookItem];
      try { localStorage.setItem(`waqt:scrapbook:${date}`, JSON.stringify(next)); } catch { /* full */ }
      return next;
    });
    setScrapbookStudio(null);
    play("check");
  };

  const deleteScrapbookItem = (itemId: string) => {
    if (scrapbookDeleting.has(itemId)) return;
    setScrapbookDeleting((prev) => new Set(prev).add(itemId));
    const el = document.querySelector<HTMLElement>(`[data-scrap-id="${CSS.escape(itemId)}"]`);
    // The kit crumples a cloned sheet over the real element, then commit()
    // fires at ~0.7s — or immediately when motion is off, so deletes never
    // depend on the animation finishing.
    crumple(el, async () => {
      const res = await fetch(`/api/scrapbook?id=${encodeURIComponent(itemId)}`, { method: "DELETE" }).catch(() => null);
      setScrapbookDeleting((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
      if (!res?.ok) {
        restore(el);
        setError("Couldn't remove that scrapbook item. Try again.");
        return;
      }
      play("delete");
      setScrapbookItems((prev) => {
        const next = prev.filter((item) => item.id !== itemId);
        try { localStorage.setItem(`waqt:scrapbook:${date}`, JSON.stringify(next)); } catch { /* full */ }
        return next;
      });
    }, { paper: false });
  };

  // Close the add-tag popup on any outside pointer-down.
  useEffect(() => {
    if (!tagMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (tagWrapRef.current && !tagWrapRef.current.contains(e.target as Node)) setTagMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [tagMenuOpen]);


  /** Keep planned-goal checkboxes in lockstep with the underlying goal —
   *  a daily goal and its planned event are the same goal, so completing
   *  one completes the other in both directions. */
  const syncChecksForGoal = (goalId: string, checked: boolean) => {
    const evIds = goalEvents.filter((e) => (e.createdVia || "") === `goal:${goalId}`).map((e) => e.id);
    if (evIds.length === 0) return;
    setGoalChecks((prev) => {
      const next = new Set(prev);
      for (const id of evIds) { if (checked) next.add(id); else next.delete(id); }
      try { localStorage.setItem(`waqt:goal-checks:${date}`, JSON.stringify([...next])); } catch { /* full */ }
      return next;
    });
  };

  const toggleGoalCheck = (ev: CalendarEvent) => {
    const gid = ev.createdVia!.split(":")[1];
    const marking = !goalChecks.has(ev.id);
    setGoalChecks((prev) => {
      const next = new Set(prev);
      if (marking) next.add(ev.id); else next.delete(ev.id);
      try { localStorage.setItem(`waqt:goal-checks:${date}`, JSON.stringify([...next])); } catch { /* full */ }
      return next;
    });
    // Count the completion toward a target-tracker goal when it has one —
    // and mirror it onto today's daily-goal row when it's the same goal.
    const goal = goalsList.find((g) => g.id === gid) ?? dailyGoals.find((g) => g.id === gid);
    const isDaily = dailyGoals.some((g) => g.id === gid);
    if (goal?.progressTarget || isDaily) {
      const progressCurrent = goal?.progressTarget
        ? (marking ? Math.min(goal.progressTarget, goal.progressCurrent + 1) : Math.max(0, goal.progressCurrent - 1))
        : undefined;
      void fetch("/api/goals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: gid,
          ...(isDaily ? { status: marking ? "done" : "active" } : {}),
          ...(progressCurrent !== undefined ? { progressCurrent } : {}),
        }),
      }).catch(() => {});
    }
    if (isDaily) {
      setDailyGoals((items) => items.map((g) => g.id === gid
        ? { ...g, progressCurrent: marking ? (g.progressTarget || 1) : 0 }
        : g));
    }
  };
  const [pendingHw, setPendingHw] = useState<Array<{ id: string; title: string }>>([]);

  const [enableRecurrence, setEnableRecurrence] = useState(false);
  const [recurrenceEndDate, setRecurrenceEndDate] = useState("");
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showEarlyHours, setShowEarlyHours] = useState(false);
  const [showLateHours, setShowLateHours] = useState(false);
  const [newColor, setNewColor] = useState<string | null>(null);
  const [newNotify, setNewNotify] = useState(true);
  const [newSharePublic, setNewSharePublic] = useState(true);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [editAllInSeries, setEditAllInSeries] = useState(false);
  const [extendEndDate, setExtendEndDate] = useState("");
  const [seriesCount, setSeriesCount] = useState<number | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<CalendarEvent | null>(null);
  const [showSeriesList, setShowSeriesList] = useState(false);
  const [seriesEvents, setSeriesEvents] = useState<CalendarEvent[]>([]);
  const [loadingSeries, setLoadingSeries] = useState(false);
  // mounted gate removed — offline state is the header dot only
  // setIsOnline drives the reconnect refetch; the indicator itself is the
  // header dot, so the value isn't read here.
  const [, setIsOnline] = useState(true);
  const [prayerLogs, setPrayerLogs] = useState<Array<{ prayerName: string; status: string; wentToMasjid: boolean | null }>>([]);
  const [checkinPopup, setCheckinPopup] = useState<{ prayer: PrayerKey; label: string } | null>(null);
  const [studyBlocks, setStudyBlocks] = useState<BlockWithAssignments[]>([]);
  const [planOpen, setPlanOpen] = useState(false);
  const [pickMode, setPickMode] = useState(false); // tap-a-slot-on-the-calendar mode
  const [saving, setSaving] = useState(false); // in-flight add/update guard
  // Loading dots wait 300ms — a fast fetch never shows them (CRAFT G8).
  const [showLoading, setShowLoading] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const t = window.setTimeout(() => setShowLoading(true), 300);
    return () => window.clearTimeout(t);
  }, [loading]);

  // Dialog refs for Escape/focus-trap (useModalA11y)
  const formDialogRef = useRef<HTMLFormElement>(null);
  const deleteDialogRef = useRef<HTMLDivElement>(null);
  const peekEventRef = useRef<HTMLDivElement>(null);
  const peekBlockRef = useRef<HTMLDivElement>(null);
  const friendProfileRef = useRef<HTMLDivElement>(null);
  const placeProfileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickMode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPickMode(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickMode]);
  const [planGap, setPlanGap] = useState<Interval | null>(null);
  const [planBlock, setPlanBlock] = useState<BlockWithAssignments | null>(null);
  // Peek sheets — tapping an event/block previews it instead of jumping
  // straight into the editor. Edit / Start study live inside the peek.
  const [peekEvent, setPeekEvent] = useState<CalendarEvent | null>(null);
  const [peekBlock, setPeekBlock] = useState<BlockWithAssignments | null>(null);
  // Expired-block replanning — when a planned block's window already passed,
  // the peek offers a from/to picker instead of a dead "start" button.
  const [expiredPick, setExpiredPick] = useState<{ from: string; to: string } | null>(null);
  // Live study-session state — tapping the block a paused session belongs to
  // offers "resume" vs "start new" instead of silently clobbering it.
  const studySession = useSyncExternalStore(subscribeSession, getSession, () => ({ status: "idle" }) as ReturnType<typeof getSession>);

  const [haydPeriods, setHaydPeriods] = useState<Array<{ id: string; startDate: string; endDate: string | null }>>(() => getCachedHaydPeriods());
  // True when the viewed date falls inside a hayd period — chips render
  // excused and check-ins are disabled (the API rejects them too).
  const haydDay = haydPeriods.some(
    (p) => date >= p.startDate && (!p.endDate || date <= p.endDate),
  );
  const [userTimezone, setUserTimezone] = useState("America/Chicago");
  // Mirror for effects that must read the latest timezone without re-running.
  const userTzRef = useRef(userTimezone);
  useEffect(() => { userTzRef.current = userTimezone; }, [userTimezone]);
  const [userMadhab, setUserMadhab] = useState<string>("hanafi");
  const [locationSet, setLocationSet] = useState(true);
  const [dayHomeworkCount, setDayHomeworkCount] = useState<number>(0);
  const [dayHomeworkItems, setDayHomeworkItems] = useState<Array<{ id: string; title: string; dueDate: string; status: string }>>([]);
  const [homeworkOpen, setHomeworkOpen] = useState(false);
  const [homeworkGoalDraft, setHomeworkGoalDraft] = useState("");

  useEffect(() => {
    if (!goalsOpen && !homeworkOpen) return;
    const onDown = (e: PointerEvent) => {
      if (summaryWrapRef.current && !summaryWrapRef.current.contains(e.target as Node)) {
        setGoalsOpen(false);
        setHomeworkOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [goalsOpen, homeworkOpen]);
  // Study-block planning window — settings-controlled, defaults 7:00–22:00
  const [studyStartMin, setStudyStartMin] = useState(DAY_START);
  const [dayStartHour, setDayStartHour] = useState(DEFAULT_START_HOUR);
  const [studyEndMin, setStudyEndMin] = useState(DAY_END);
  const [showGapChips, setShowGapChips] = useState(false);
  // Birthdays recur annually — the full list + category colours are fetched
  // once (seeded from the birthdays page's localStorage mirror) and the
  // viewed date's matches derive locally, so date switches cost zero network.
  const [allBirthdays, setAllBirthdays] = useState<Array<{ id: string; name: string; birthMonth: number; birthDay: number; birthYear: number | null; categoryId: string | null }>>([]);
  const [bdayColors, setBdayColors] = useState<Map<string, string>>(new Map());
  const birthdaysToday = useMemo(() => {
    const [y, m, d] = date.split("-").map(Number);
    return allBirthdays
      .filter((b) => isBirthdayOn(b, y, m, d))
      .map((b) => ({ id: b.id, name: b.name, birthMonth: b.birthMonth, birthDay: b.birthDay, birthYear: b.birthYear, color: b.categoryId ? bdayColors.get(b.categoryId) ?? null : null }));
  }, [date, allBirthdays, bdayColors]);

  // ── Load cached prayer settings from localStorage instantly ──
  // This avoids a network round-trip for timezone/madhab on every page load
  useEffect(() => {
    const cached = getCachedPrayerSettings();
    if (cached) {
      // Defer setState to avoid cascading renders
      Promise.resolve().then(() => {
        setUserTimezone(cached.timezone);
        setUserMadhab(cached.madhab || "hanafi");
        if (typeof cached.studyStartMin === "number") setStudyStartMin(cached.studyStartMin);
        if (typeof cached.studyEndMin === "number") setStudyEndMin(cached.studyEndMin);
        if (typeof cached.studyShowGapChips === "boolean") setShowGapChips(cached.studyShowGapChips);
        if (typeof cached.dayViewStartHour === "number") setDayStartHour(cached.dayViewStartHour);
      });
    }
  }, []);

  // Date-independent data — settings, hayd periods, and the birthday list
  // change rarely, so they fetch once on mount instead of burning three
  // requests on every date switch.
  useEffect(() => {
    let cancelled = false;
    // Instant seed: the birthdays page keeps a localStorage mirror — use it
    // so chips render offline before the fetch resolves.
    Promise.resolve().then(() => {
      try {
        const raw = localStorage.getItem("birthdays:list");
        const data = raw ? JSON.parse(raw) : null;
        if (data && Array.isArray(data.birthdays) && !cancelled) {
          setAllBirthdays(data.birthdays);
          setBdayColors(new Map<string, string>(
            (Array.isArray(data.categories) ? data.categories : []).map(
              (c: { id: string; color: string }) => [c.id, c.color],
            ),
          ));
        }
      } catch { /* no mirror */ }
    });
    (async () => {
      const [settingsRes, haydRes, bdayRes] = await Promise.all([
        fetch("/api/settings/prayer-settings").catch(() => null),
        fetch("/api/hayd").catch(() => null),
        fetch("/api/birthdays").catch(() => null),
      ]);
      if (cancelled) return;

      if (settingsRes?.ok) {
        try {
          const s = await settingsRes.json();
          if (s.timezone && !cancelled) {
            setUserTimezone(s.timezone);
            if (typeof s.studyStartMin === "number") setStudyStartMin(s.studyStartMin);
            if (typeof s.studyEndMin === "number") setStudyEndMin(s.studyEndMin);
            if (typeof s.studyShowGapChips === "boolean") setShowGapChips(s.studyShowGapChips);
            if (typeof s.dayViewStartHour === "number") setDayStartHour(s.dayViewStartHour);
            setCachedPrayerSettings({
              timezone: s.timezone,
              calculationMethod: s.calculationMethod,
              madhab: s.madhab,
              latitude: s.latitude,
              longitude: s.longitude,
              studyStartMin: s.studyStartMin,
              studyEndMin: s.studyEndMin,
              studyShowGapChips: s.studyShowGapChips,
              dayViewStartHour: s.dayViewStartHour,
            });
            if (s.madhab) setUserMadhab(s.madhab);
          }
        } catch {
          // non-critical — cached settings already seeded the UI
        }
      }

      if (haydRes?.ok) {
        const data = await haydRes.json().catch(() => null);
        if (data?.periods && !cancelled) {
          setHaydPeriods(data.periods);
          setCachedHaydPeriods(data.periods);
        }
      }

      if (bdayRes?.ok) {
        const data = await bdayRes.json().catch(() => null);
        if (data && Array.isArray(data.birthdays) && !cancelled) {
          setAllBirthdays(data.birthdays);
          setBdayColors(new Map<string, string>(
            (Array.isArray(data.categories) ? data.categories : []).map(
              (c: { id: string; color: string }) => [c.id, c.color],
            ),
          ));
          try { localStorage.setItem("birthdays:list", JSON.stringify({ birthdays: data.birthdays, categories: data.categories })); } catch {}
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Lock body scroll while any fixed modal is open (iOS Safari especially —
  // without this the page scrolls behind the overlay)
  const anyModalOpen = showAddForm || !!editingEvent || !!deleteConfirm || !!checkinPopup || showSeriesList;
  useEffect(() => {
    if (!anyModalOpen) return;
    return lockBodyScroll();
  }, [anyModalOpen]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      // ── Step 1: Read from IndexedDB instantly (if cached) ──
      // This makes the page render immediately with cached data, no spinner
      try {
        const db = getOfflineDB();
        const [cachedEvents, cachedTimes, cachedLogs] = await Promise.all([
          db.events.where("_dateKey").equals(date).toArray(),
          db.prayerTimes.get(date),
          db.prayerLogs.where("date").equals(date).toArray(),
        ]);

        if (cancelled) return;

        if (cachedEvents.length > 0) {
          setEvents(cachedEvents.map((e) => ({
            id: e.id,
            title: e.title,
            details: e.details,
            startAt: e.startAt,
            endAt: e.endAt ?? "",
            type: e.type as "block" | "task" | "reminder" | "hangout",
            hangoutWith: e.hangoutWith,
            hangoutFriendId: e.hangoutFriendId,
            color: e.color,
            recurrenceRule: e.recurrenceRule,
            seriesId: e.seriesId,
            notify: e.notify,
            sharePublic: e.sharePublic,
          })));
        }

        const safeCached = sanitizeTimings(cachedTimes);
        if (safeCached && cachedTimes) {
          setPrayerTimes(safeCached);
          if (cachedTimes.madhab) setUserMadhab(cachedTimes.madhab);
          if (cachedTimes.locationSet === false) setLocationSet(false);
        }

        if (cachedLogs.length > 0) {
          setPrayerLogs(cachedLogs.map((l) => ({
            prayerName: l.prayerName,
            status: l.status,
            wentToMasjid: l.wentToMasjid,
          })));
        }

        // If we have ANY cached data, stop showing the loading spinner
        if (cachedEvents.length > 0 || cachedTimes || cachedLogs.length > 0) {
          if (!cancelled) setLoading(false);
        }
      } catch {
        // IndexedDB read failed — continue to API fetch
      }

      // ── Step 2: Fetch from API in background ──
      // All seven requests go in ONE parallel batch — including settings, so
      // the events filter below uses the authoritative timezone instead of
      // re-running this whole effect when userTimezone state updates.
      try {
        const [eventsRes, prayerRes, logRes, hwRes, blocksRes, classRes, goalsRes, wodRes] = await Promise.all([
          fetch(`/api/events?date=${date}`).catch(() => null),
          fetch(`/api/prayer-times?date=${date}`).catch(() => null),
          fetch(`/api/prayer-log?date=${date}`).catch(() => null),
          fetch(`/api/homework?date=${date}&overdue=1`).catch(() => null),
          fetch(`/api/blocks?date=${date}`).catch(() => null),
          fetch(`/api/classes`).catch(() => null),
          fetch(`/api/goals`).catch(() => null),
          fetch(`/api/workout/days`).catch(() => null),
        ]);

        if (cancelled) return;

        // Timezone comes from the mount-time settings fetch / localStorage
        // seed — the server already date-filters, this is a tz straggler net.
        const tz = userTzRef.current;

        if (eventsRes?.ok) {
          const eventsData = await eventsRes.json();
          const filtered = eventsData.filter((e: { startAt: string }) => {
            return localDateStrInTz(new Date(e.startAt), tz) === date;
          });
          if (!cancelled) setEvents(filtered);

          // Cache events in IndexedDB for offline use
          try {
            const db = getOfflineDB();
            // Delete old events for this date, then insert fresh ones
            await db.events.where("_dateKey").equals(date).delete();
            await db.events.bulkPut(filtered.map((e: CalendarEvent & { id: string }) => ({
              id: e.id,
              userId: "", // not needed for client-side cache
              title: e.title,
              details: e.details || null,
              startAt: e.startAt,
              endAt: e.endAt,
              type: e.type,
              hangoutWith: e.hangoutWith || null,
              hangoutFriendId: e.hangoutFriendId || null,
              color: e.color || null,
              recurrenceRule: e.recurrenceRule || null,
              seriesId: e.seriesId || null,
              createdVia: e.createdVia || null,
              notify: e.notify,
            sharePublic: e.sharePublic,
              _dateKey: date,
              _cachedAt: Date.now(),
            })));
          } catch {
            // IndexedDB write failed — non-critical
          }
        }

        // ── Count homework due on this day for the badge ──
        if (hwRes?.ok && !cancelled) {
          try {
            const hwData = await hwRes.json();
            if (Array.isArray(hwData)) {
              const dueToday = hwData.filter((h: { dueDate: string; status: string }) =>
                h.dueDate <= date && h.status === "pending"
              );
              if (!cancelled) {
                setDayHomeworkCount(dueToday.length);
                setDayHomeworkItems(dueToday);
                setPendingHw(hwData.filter((h: { status: string }) => h.status === "pending")
                  .map((h: { id: string; title: string }) => ({ id: h.id, title: h.title })));
              }
            }
          } catch {
            // non-critical
          }
        }

        if (blocksRes?.ok && !cancelled) {
          try {
            const data = await blocksRes.json();
            if (Array.isArray(data.blocks)) setStudyBlocks(data.blocks);
          } catch {
            // non-critical
          }
        }

        if (classRes?.ok && !cancelled) {
          try {
            const data = await classRes.json();
            if (Array.isArray(data)) setClassesList(data.filter((c: { archived?: boolean }) => !c.archived));
          } catch {
            // non-critical
          }
        }

        if (wodRes?.ok && !cancelled) {
          try {
            const data = await wodRes.json();
            if (Array.isArray(data?.days)) {
              setWorkoutDays(data.days.map((d: { id: string; name: string; weekday: number }) => ({ id: d.id, name: d.name, weekday: d.weekday })));
            }
          } catch { /* non-critical */ }
        }

        if (goalsRes?.ok && !cancelled) {
          try {
            const data = await goalsRes.json();
            const arr = Array.isArray(data) ? data : data?.goals;
            if (Array.isArray(arr)) {
              const active = arr.filter((g: { status?: string; goalType?: string; targetDate?: string | null }) => g.status === "active");
              setDailyGoals(active.filter((g: { goalType?: string; targetDate?: string | null }) => g.goalType === "daily" && g.targetDate === date).map((g: { id: string; title: string; progressCurrent?: number; progressTarget?: number | null }) => ({ id: g.id, title: g.title, progressCurrent: g.progressCurrent ?? 0, progressTarget: g.progressTarget ?? null })));
              setGoalsList(active
                .map((g: { id: string; title: string; goalType?: string; targetDate?: string | null; progressCurrent?: number; progressTarget?: number | null }) => ({
                  id: g.id, title: g.title, goalType: g.goalType, targetDate: g.targetDate,
                  progressCurrent: g.progressCurrent ?? 0,
                  progressTarget: g.progressTarget ?? null,
                })));
            }
          } catch {
            // non-critical
          }
        }

        if (prayerRes?.ok) {
          const prayerData = await prayerRes.json();
          const safeTimings = sanitizeTimings(prayerData);
          if (!cancelled) {
            setPrayerTimes(safeTimings);
            if (prayerData.madhab) setUserMadhab(prayerData.madhab);
            if (prayerData.locationSet === false) setLocationSet(false);
            else setLocationSet(true);
          }

          // Cache prayer times in IndexedDB — only when the payload is
          // complete; a partial row would poison every render that reads it.
          if (safeTimings) {
            try {
              const db = getOfflineDB();
              await db.prayerTimes.put({
                date,
                ...safeTimings,
                madhab: prayerData.madhab || null,
                locationSet: prayerData.locationSet !== false,
                _cachedAt: Date.now(),
              });
            } catch {
              // non-critical
            }
          }
        } else {
          // Read locationSet from the 404 response body if available
          let apiLocationSet = true;
          if (prayerRes) {
            try {
              const errData = await prayerRes.json();
              if (errData.locationSet === false) apiLocationSet = false;
            } catch {
              // non-JSON response (e.g. 401, 429) — assume location is set
            }
          }
          // The SW returns a resolved 503 {error:"offline"} for cache-miss
          // reads — indistinguishable from a real failure unless we key off
          // status. Treat null AND 503 as offline: keep the IndexedDB-seeded
          // prayerTimes and skip the sync POST (it would hit the real
          // network during forced offline and fail anyway).
          const offline = !prayerRes || prayerRes.status === 503;
          if (!cancelled && offline) {
            setLocationSet(apiLocationSet);
          } else if (!cancelled) {
            // API responded but with an error (e.g. 404, 400) — clear prayer times
            setPrayerTimes(null);
            setLocationSet(apiLocationSet);
          }
          if (offline) apiLocationSet = false; // no sync POST offline
          // Only attempt sync if location is actually set
          if (apiLocationSet) {
            try {
              const syncRes = await fetch("/api/prayer-times/sync", { method: "POST" });
              if (syncRes.ok && !cancelled) {
                const retryRes = await fetch(`/api/prayer-times?date=${date}`);
                if (retryRes.ok) {
                  const retryData = await retryRes.json();
                  if (!cancelled) {
                    setPrayerTimes(sanitizeTimings(retryData));
                    if (retryData.madhab) setUserMadhab(retryData.madhab);
                    setLocationSet(true);
                  }
                }
              } else if (syncRes?.status === 400) {
                if (!cancelled) setLocationSet(false);
              }
            } catch {
              // Network error — don't change locationSet, leave as-is
            }
          }
        }

        // Parse prayer logs
        if (logRes?.ok) {
          const logData = await logRes.json();
          if (!cancelled) setPrayerLogs(logData);

          // Cache prayer logs in IndexedDB
          try {
            const db = getOfflineDB();
            await db.prayerLogs.where("date").equals(date).delete();
            await db.prayerLogs.bulkPut(logData.map((l: { prayerName: string; status: string; wentToMasjid: boolean | null; id?: string }) => ({
              id: l.id || `${date}_${l.prayerName}`,
              userId: "",
              date,
              prayerName: l.prayerName,
              status: l.status,
              wentToMasjid: l.wentToMasjid,
              lastCheckinAt: null,
              _cachedAt: Date.now(),
            })));
          } catch {
            // non-critical
          }
        }

        if (!cancelled) setError(null);
      } catch {
        if (!cancelled && !navigator.onLine) {
          setError(null);
        } else if (!cancelled) {
          setError("Failed to load calendar data.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
    // NOTE: userTimezone is intentionally NOT a dep — the effect fetches the
    // authoritative timezone itself and filters with it. Depending on the
    // state ran this entire 7-fetch + IndexedDB sequence 2–3× per load.
  }, [date]);

  // ── Online/offline + sync listeners ──
  useEffect(() => {
    // After mount, sync the real online status (avoids hydration mismatch)
    // Using a Promise to defer the setState outside the effect body
    Promise.resolve().then(() => {
      setIsOnline(navigator.onLine);
    });

    const handleOnline = () => {
      setIsOnline(true);
      // Refetch events to get any synced changes
      (async () => {
        try {
          const res = await fetch(`/api/events?date=${date}`);
          if (res.ok) {
            const data = await res.json().catch(() => []);
            if (!Array.isArray(data)) return;
            const filtered = data.filter((e: { startAt: string }) => {
              const d = new Date(e.startAt);
              return localDateStrInTz(d, userTimezone) === date;
            });
            setEvents(filtered);
            syncEventsToCache(date, filtered);
          }
        } catch {
          // ignore
        }
      })();
    };
    const handleOffline = () => setIsOnline(false);

    const handleSynced = () => {
      // Events were synced from the outbox — refetch to get real data
      (async () => {
        try {
          const res = await fetch(`/api/events?date=${date}`);
          if (res.ok) {
            const data = await res.json().catch(() => []);
            if (!Array.isArray(data)) return;
            const filtered = data.filter((e: { startAt: string }) => {
              const d = new Date(e.startAt);
              return localDateStrInTz(d, userTimezone) === date;
            });
            setEvents(filtered);
            syncEventsToCache(date, filtered);
            setError(null);
          }
        } catch {
          // ignore
        }
      })();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("waqt:events-synced", handleSynced);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("waqt:events-synced", handleSynced);
    };
  }, [date, userTimezone]);

  // Global user offset (settings) applied to displayed prayer times
  const prayerOffsetMin = prayerTimes?.timeOffsetMinutes ?? 0;
  function adjTimeStr(time: string): string {
    if (!prayerOffsetMin) return time;
    const [h, m] = time.split(":").map(Number);
    const total = Math.max(0, Math.min(1439, h * 60 + m + prayerOffsetMin));
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  }
  // Resolve iqamah "HH:MM" for a prayer: manual → fixed → adhan + offset
  function iqamahFor(key: PrayerTimeKey): string | null {
    const iq = prayerTimes?.masjidIqamah;
    if (!iq) return null;
    const idx = ["fajr", "dhuhr", "asr", "maghrib", "isha"].indexOf(key);
    if (idx < 0) return null;
    const manual = iq.manual?.[key as "fajr" | "dhuhr" | "asr" | "maghrib" | "isha"];
    if (manual) return manual;
    const fixed = iq.fixed?.[idx];
    if (fixed) return fixed;
    const off = iq.offsets?.[idx];
    if (typeof off === "number") {
      const raw = prayerTimes![key];
      const [h, m] = raw.split(":").map(Number);
      const total = h * 60 + m + off;
      return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }
    return null;
  }

  function timeToMinutes(time: string): number {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  }

  function minutesToTop(minutes: number): number {
    const startMinutes = HOURS[0] * 60;
    return ((minutes - startMinutes) / 60) * HOUR_HEIGHT;
  }

  function isoToLocalTime(iso: string): string {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "00:00";
    // Use the user's stored timezone, not the browser timezone
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: userTimezone,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(d);
      const h = parts.find((p) => p.type === "hour")?.value ?? "00";
      const m = parts.find((p) => p.type === "minute")?.value ?? "00";
      return `${h}:${m}`;
    } catch {
      // Fallback to browser timezone if Intl fails
      const h = String(d.getHours()).padStart(2, "0");
      const m = String(d.getMinutes()).padStart(2, "0");
      return `${h}:${m}`;
    }
  }

  function formatTime(time: string): string {
    if (!time) return "—";
    const [h, m] = time.split(":").map(Number);
    const hour = h % 12 || 12;
    const period = h < 12 ? "AM" : "PM";
    return `${hour}:${String(m).padStart(2, "0")} ${period}`;
  }

  // Compact format for mobile prayer bar: "4:47a" instead of "4:47 AM"
  function formatTimeCompact(time: string): string {
    if (!time) return "—";
    const [h, m] = time.split(":").map(Number);
    const hour = h % 12 || 12;
    const period = h < 12 ? "a" : "p";
    return `${hour}:${String(m).padStart(2, "0")}${period}`;
  }

  function formatHour(hour: number): string {
    if (hour === 0) return "12a";
    if (hour === 12) return "12p";
    if (hour > 12) return `${hour - 12}p`;
    return `${hour}a`;
  }

  // Separate blocks (take time slots) from reminders (lines)
  // Memoized so overlapLayout doesn't recompute on every render (e.g. when
  // toggling the add-event form). The filter only needs to re-run when events change.
  const blockEvents = useMemo(() => events.filter((e) => e.type !== "reminder"), [events]);
  const reminderEvents = useMemo(() => events.filter((e) => e.type === "reminder"), [events]);

  // ── Study blocks: busy intervals + claimable free gaps ──
  const todayLocal = useMemo(() => localDateStrInTz(new Date(), userTimezone), [userTimezone]);
  const isPastDay = date < todayLocal;
  const isToday = date === todayLocal;
  // Guard against stale blocks lingering after a date change or failed refetch —
  // state isn't cleared between days, so only rows for THIS date ever render.
  const dayBlocks = useMemo(
    () => studyBlocks.filter((b) => b.blockDate === date),
    [studyBlocks, date],
  );

  const refreshBlocks = async () => {
    try {
      const res = await fetch(`/api/blocks?date=${date}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.blocks)) setStudyBlocks(data.blocks);
      }
    } catch {
      // offline — keep current state
    }
  };

  // Busy intervals in minutes-from-midnight: events + active blocks +
  // a 15-min hold around each prayer time (the prayer itself, not the window).
  const busyBase = useMemo<Interval[]>(() => {
    const ints: Interval[] = [];
    for (const e of blockEvents) {
      const s = timeToMinutes(isoToLocalTime(e.startAt));
      let en = timeToMinutes(isoToLocalTime(e.endAt));
      if (en <= s) en += 24 * 60;
      ints.push({ start: s, end: en });
    }
    if (prayerTimes) {
      for (const p of PRAYER_NAMES) {
        if (!p.isPrayer) continue;
        const raw = prayerTimes[p.key];
        if (!raw) continue;
        const t = timeToMinutes(adjTimeStr(p.key === "asr" ? getDisplayAsrTime(raw) : raw));
        ints.push({ start: t, end: t + 15 });
      }
    }
    return ints;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- userTimezone captures the tz-dependent helpers' inputs
  }, [blockEvents, prayerTimes, userTimezone]);

  const busyIntervals = useMemo<Interval[]>(
    () => [
      ...busyBase,
      ...dayBlocks
        .filter((b) => b.status !== "released")
        .map((b) => ({ start: b.startMin, end: b.endMin })),
    ],
    [busyBase, dayBlocks],
  );

  // Free time only counts from now — a morning that's already gone isn't
  // plannable, and once the window ends the day reports zero free time.
  // Computed per render (cheap) so a long-open page doesn't offer stale times.
  // 60s tick — keeps the now-line and current-prayer highlight accurate
  // while the page sits open.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const nowMin = isToday ? timeToMinutes(isoToLocalTime(new Date(nowTick).toISOString())) : null;
  const planDayStart = nowMin === null ? studyStartMin : Math.max(studyStartMin, nowMin);

  // The next upcoming prayer today — its pill/card also carries a relative
  // "in 2h 14m" label alongside the absolute time (CRAFT D1).
  const nextPrayerMin = useMemo(() => {
    if (!isToday || !prayerTimes || nowMin === null) return null;
    for (const p of PRAYER_NAMES) {
      if (!p.isPrayer) continue;
      const raw = prayerTimes[p.key];
      if (!raw) continue;
      const t = timeToMinutes(adjTimeStr(p.key === "asr" ? getDisplayAsrTime(raw) : raw));
      if (t > nowMin) return t;
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isToday, prayerTimes, nowMin]);

  function relUntil(minutes: number): string | null {
    if (nowMin === null) return null;
    const diff = minutes - nowMin;
    if (diff <= 0) return null;
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    return h > 0 ? `in ${h}h ${String(m).padStart(2, "0")}m` : `in ${m}m`;
  }

  const collapsedStart = Math.min(Math.max(dayStartHour, 0), HOURS.length - 2);
  const collapsedEnd = 22; // 10 PM — late hours collapse behind their own control
  const visibleStart = showEarlyHours ? 0 : collapsedStart;
  const visibleEnd = showLateHours ? HOURS.length : collapsedEnd;

  function formatHourFull(hour: number): string {
    return `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
  }

  const gaps = useMemo(
    () => freeGaps(busyIntervals, planDayStart, studyEndMin),
    [busyIntervals, planDayStart, studyEndMin],
  );

  // ── Greedy lane clustering for overlap layout ──
  // Computes a global column index + column count for each event based on
  // the maximum concurrent events in its connected overlap cluster.
  // This replaces the old per-event width calculation that produced
  // inconsistent widths for partial overlaps (A-B-C chains).
  const overlapLayout = useMemo(
    () =>
      layoutOverlap(
        blockEvents.map((event) => {
          const start = timeToMinutes(isoToLocalTime(event.startAt));
          let end = timeToMinutes(isoToLocalTime(event.endAt));
          if (end <= start) end += 24 * 60;
          return { id: event.id, start, end };
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blockEvents],
  );

  async function handleAddEvent(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return; // double-tap guard — one POST per submit
    if (!newTitle.trim()) return;

    // For blocks/tasks, validate end > start
    if (newType !== "reminder" && timeToMinutes(newEnd) <= timeToMinutes(newStart)) {
      setError("End time must be after start time.");
      return;
    }
    if (eventKind === "class") {
      if (!classId) { setError("Pick a class."); return; }
      if (recurrenceDays.length === 0 || !recurrenceEndDate) {
        setError("Pick the class days and an end date.");
        return;
      }
    }
    if ((eventKind === "goal" || eventKind === "study" || eventKind === "workout") && !entityId) {
      setError(eventKind === "goal" ? "Pick a goal." : eventKind === "workout" ? "Pick a workout day." : "Pick something to study.");
      return;
    }

    // Convert wall-clock inputs to instants in the user's stored timezone —
    // new Date("YYYY-MM-DDTHH:mm") would parse in the *browser* tz and save
    // the event on the wrong UTC instant (and possibly the wrong day).
    // Class series can start on a different day than the one being viewed.
    const eventDate = eventKind === "class" && classStartDate ? classStartDate : date;
    const startISO = localInputToIso(eventDate, newStart, userTimezone);
    const endISO = localInputToIso(eventDate, newType === "reminder" ? newStart : newEnd, userTimezone);

    // Add recurrence end date if enabled
    const body: Record<string, unknown> = {
      title: newTitle,
      details: newDetails,
      startAt: startISO,
      endAt: endISO,
      type: newType === "hangout" ? "block" : newType,
      color: newColor,
      notify: newNotify,
      sharePublic: newSharePublic,
      hangoutWith: hangoutFriendId ? hangoutWith.trim() || null : null,
      hangoutFriendId,
      hangoutFriendIds,
      tagPlaceId: tagPlace?.id || null,
      tagPlaceName: tagPlace?.name || null,
      tagPlaceAddress: tagPlace?.address || null,
    };
    if (eventKind === "class" && classId) {
      // Class events are recurring by definition — the class picker requires
      // days + an end date before submit.
      body.createdVia = `class:${classId}`;
      body.recurrenceEndDate = recurrenceEndDate;
      body.recurrenceDays = recurrenceDays;
    } else if ((eventKind === "goal" || eventKind === "study") && entityId) {
      body.createdVia = `${eventKind}:${entityId}`;
      if (enableRecurrence && recurrenceEndDate) {
        body.recurrenceEndDate = recurrenceEndDate;
        if (recurrenceDays.length > 0) body.recurrenceDays = recurrenceDays;
      }
    } else if (eventKind === "workout" && entityId) {
      body.createdVia = `workout:${entityId}`;
    } else if (eventKind === "quran") {
      body.createdVia = "quran";
      if (enableRecurrence && recurrenceEndDate) {
        body.recurrenceEndDate = recurrenceEndDate;
        if (recurrenceDays.length > 0) body.recurrenceDays = recurrenceDays;
      }
    } else if (enableRecurrence && recurrenceEndDate) {
      body.recurrenceEndDate = recurrenceEndDate;
      if (recurrenceDays.length > 0) {
        body.recurrenceDays = recurrenceDays;
      }
    }

    setSaving(true);
    try {
      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        invalidateApiCache("/api/events");

        // Offline response — event was queued in the SW outbox
        if (data.offline && data._pending) {
          // Add the temporary event to the UI so it shows immediately
          const tempEvent: CalendarEvent = {
            id: data.id,
            title: data.title,
            details: data.details,
            startAt: data.startAt,
            endAt: data.endAt,
            type: data.type,
            color: data.color,
            notify: data.notify,
            _pending: true,
          };
          // Only add if it falls on the currently viewed date
          const d = new Date(tempEvent.startAt);
          if (localDateStrInTz(d, userTimezone) === date) {
            setEvents((prev) => [...prev, tempEvent]);
            addEventToCache(date, tempEvent);
          }
          setSuccessMsg("Saved offline — will sync when online.");
          play("success");
          setShowAddForm(false);
          setNewTitle("");
          setNewDetails("");
          setNewColor(null);
          setNewNotify(true);
          setNewSharePublic(true);
          setEnableRecurrence(false);
          setRecurrenceEndDate("");
          setRecurrenceDays([]);
          setError(null);
          setTimeout(() => setSuccessMsg(null), 3000);
          return;
        }

        // If recurring, API returns { created, events }
        if (data.events && Array.isArray(data.events)) {
          // Clear SW API cache then refetch events for this date
          if ("caches" in window) {
            await caches.keys().then((names) => Promise.all(names.filter((n) => n.includes("-api")).map((n) => caches.delete(n))));
          }
          const refetch = await fetch(`/api/events?date=${date}`);
          if (refetch.ok) {
            const refreshed = await refetch.json();
            const filtered = refreshed.filter((e: { startAt: string }) => {
              const d = new Date(e.startAt);
              return localDateStrInTz(d, userTimezone) === date;
            });
            setEvents(filtered);
            syncEventsToCache(date, filtered);
          }
          setSuccessMsg(`Created ${data.created} recurring events.`);
        } else {
          // Single event
          setEvents((prev) => [...prev, data]);
          addEventToCache(date, data);
          // Clear SW API cache so next refetch includes the new event
          if ("caches" in window) {
            await caches.keys().then((names) => Promise.all(names.filter((n) => n.includes("-api")).map((n) => caches.delete(n))));
          }
          setSuccessMsg(null);
        }
        setShowAddForm(false);
        setNewTitle("");
          setNewDetails("");
        setNewColor(null);
        setNewNotify(true);
        setNewSharePublic(true);
        setEnableRecurrence(false);
        setRecurrenceEndDate("");
        setRecurrenceDays([]);
        setError(null);
        // Clear success message after 3 seconds
        if (data.events) {
          setTimeout(() => setSuccessMsg(null), 3000);
        }
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Failed to create event.");
        play("error");
      }
    } catch {
      setError("Network error.");
      play("error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEvent(id: string) {
    // Deleting a workout event cancels its live session too.
    const ev = events.find((e) => e.id === id);
    const via = ev?.createdVia || "";
    if (via.startsWith("workout:")) {
      const dayId = via.split(":")[1];
      if (dayId) {
        void fetch("/api/workout/sessions").then((r) => (r.ok ? r.json() : null)).then((d) => {
          const s = (d?.sessions || []).find((s: { dayId: string; endedAt: string | null }) => s.dayId === dayId && !s.endedAt);
          if (s) void fetch("/api/workout/sessions", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: s.id, end: true }) }).catch(() => {});
        }).catch(() => {});
      }
    }
    // If it's a pending offline event, remove it from local state, IndexedDB,
    // AND the SW outbox — otherwise the queued POST would recreate it on sync.
    if (id.startsWith("offline-")) {
      setEvents((prev) => prev.filter((e) => e.id !== id));
      deleteEventFromCache(id);
      removeOutboxItem(id); // event.id IS the SW tempId for offline creates
      play("delete");
      return;
    }
    // Optimistically remove from UI immediately
    setEvents((prev) => prev.filter((e) => e.id !== id));
    deleteEventFromCache(id);
    try {
      const res = await fetch(`/api/events/${id}`, { method: "DELETE" });
      if (res.ok) {
        play("delete");
        invalidateApiCache("/api/events");
      } else {
        // Delete failed — refetch to restore the event
        const refetch = await fetch(`/api/events?date=${date}`);
        if (refetch.ok) {
          const data = await refetch.json();
          const filtered = data.filter((e: { startAt: string }) => {
            return localDateStrInTz(new Date(e.startAt), userTimezone) === date;
          });
          setEvents(filtered);
        }
      }
    } catch {
      // Network error — event stays removed from UI (offline queue will handle it)
    }
  }

  async function handleUpdateEvent(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!editingEvent || !newTitle.trim()) return;

    if (newType !== "reminder" && timeToMinutes(newEnd) <= timeToMinutes(newStart)) {
      setError("End time must be after start time.");
      return;
    }

    // Same wall-clock → instant conversion in the user's timezone as creation.
    const startISO = localInputToIso(date, newStart, userTimezone);
    const endISO = localInputToIso(date, newType === "reminder" ? newStart : newEnd, userTimezone);

    setSaving(true);
    // Bulk update — update all events in the recurring series
    if (editAllInSeries && editingEvent.seriesId) {
      try {
        const res = await fetch("/api/events/bulk", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            seriesId: editingEvent.seriesId,
            title: newTitle,
            details: newDetails,
            type: newType,
            hangoutWith: hangoutFriendId ? hangoutWith.trim() || null : null,
            hangoutFriendId,
            color: newColor,
            notify: newNotify,
      sharePublic: newSharePublic,
            // Send startAt/endAt so the server can shift all events in the series
            startAt: startISO,
            endAt: endISO,
            // Scope to events on/after the viewed date — past occurrences keep
            // their original values (matches the "all N events" count shown).
            fromDate: date,
            // Extend the series end date — generates new occurrences
            recurrenceEndDate: extendEndDate || undefined,
          }),
        });

        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          invalidateApiCache("/api/events");
          // Refetch events for this date to reflect the bulk update
          if ("caches" in window) {
            await caches.keys().then((names) => Promise.all(names.filter((n) => n.includes("-api")).map((n) => caches.delete(n))));
          }
          const refetch = await fetch(`/api/events?date=${date}`);
          if (refetch.ok) {
            const refreshed = await refetch.json();
            const filtered = refreshed.filter((ev: { startAt: string }) => {
              const d = new Date(ev.startAt);
              return localDateStrInTz(d, userTimezone) === date;
            });
            setEvents(filtered);
            syncEventsToCache(date, filtered);
          }
          setSuccessMsg(`Updated ${data.updated} events in series.${data.extended ? ` Added ${data.extended} new.` : ""}`);
          play("success");
          setEditingEvent(null);
          setNewTitle("");
          setNewDetails("");
          setNewColor(null);
          setNewNotify(true);
          setNewSharePublic(true);
          setEditAllInSeries(false);
          setExtendEndDate("");
          setError(null);
          setTimeout(() => setSuccessMsg(null), 3000);
        } else {
          const data = await res.json().catch(() => ({}));
          setError(data.error || "Failed to update series.");
        }
      } catch {
        setError("Network error.");
      } finally {
        setSaving(false);
      }
      return;
    }

    // Single event update
    try {
      const res = await fetch(`/api/events/${editingEvent.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle,
          details: newDetails,
          startAt: startISO,
          endAt: endISO,
          type: newType,
          color: newColor,
          notify: newNotify,
          sharePublic: newSharePublic,
          hangoutWith: hangoutFriendId ? hangoutWith.trim() || null : null,
          hangoutFriendId,
          hangoutFriendIds,
          tagPlaceId: tagPlace?.id || null,
          tagPlaceName: tagPlace?.name || null,
          tagPlaceAddress: tagPlace?.address || null,
        }),
      });

      if (res.ok) {
        const updated = await res.json().catch(() => ({}));
        invalidateApiCache("/api/events");
        // Offline response — update was queued in the SW outbox
        if (updated.offline) {
          // Update the local event with the new values and mark as pending
          const localUpdated: CalendarEvent = {
            ...editingEvent,
            title: newTitle,
            details: newDetails,
            startAt: startISO,
            endAt: endISO,
            type: newType,
            color: newColor,
            notify: newNotify,
      sharePublic: newSharePublic,
            _pending: true,
          };
          setEvents((prev) => prev.map((e) => (e.id === editingEvent.id ? localUpdated : e)));
          updateEventInCache(localUpdated);
          setSuccessMsg("Saved offline — will sync when online.");
          play("success");
          setEditingEvent(null);
          setNewTitle("");
          setNewDetails("");
          setNewColor(null);
          setNewNotify(true);
          setNewSharePublic(true);
          setEditAllInSeries(false);
          setError(null);
          setTimeout(() => setSuccessMsg(null), 3000);
          return;
        }
        setEvents((prev) => prev.map((e) => (e.id === editingEvent.id ? updated : e)));
        updateEventInCache(updated);
        play("success");
        // Clear SW API cache so stale events data isn't served on next refetch
        if ("caches" in window) {
          await caches.keys().then((names) => Promise.all(names.filter((n) => n.includes("-api")).map((n) => caches.delete(n))));
        }
        setEditingEvent(null);
        setNewTitle("");
          setNewDetails("");
        setNewColor(null);
        setNewNotify(true);
        setNewSharePublic(true);
        setEditAllInSeries(false);
        setError(null);
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Failed to update event.");
      }
    } catch {
      setError("Network error.");
    } finally {
      setSaving(false);
    }
  }

  function openEditForm(event: CalendarEvent) {
    const startStr = isoToLocalTime(event.startAt);
    const endStr = isoToLocalTime(event.endAt);
    setEditingEvent(event);
    setNewTitle(event.title);
    setNewDetails(event.details || "");
    setNewStart(startStr);
    setNewEnd(endStr);
    setNewType(event.type === "hangout" ? "block" : event.type);
    setHangoutWith(event.hangoutWith || "");
    setHangoutFriendIds(event.hangoutFriendIds?.length ? event.hangoutFriendIds : (event.hangoutFriendId ? [event.hangoutFriendId] : []));
    setHangoutFriendId(event.hangoutFriendIds?.[0] || event.hangoutFriendId || null);
    setTagPlace(event.tagPlaceName ? { id: event.tagPlaceId || event.tagPlaceName, name: event.tagPlaceName, address: event.tagPlaceAddress || "" } : null);
    setNewColor(event.color || null);
    setNewNotify(event.notify !== false); // default to true if undefined
    setNewSharePublic(event.sharePublic !== false); // default to true if undefined
    setEnableRecurrence(false);
    setRecurrenceEndDate("");
    setRecurrenceDays([]);
    setEventKind("event");
    setClassId(null);
    setEntityId(null);
    setClassStartDate("");
    setGoalTab("all");
    setFormStep(1);
    setEditAllInSeries(false);
    // Prefill the "Repeat until" date from the series' recurrence rule
    const untilMatch = /_UNTIL_(\d{4}-\d{2}-\d{2})$/.exec(event.recurrenceRule ?? "");
    setExtendEndDate(untilMatch?.[1] ?? "");
    setSeriesCount(null);
    setError(null);
    setShowAddForm(false);

    // Fetch the count of future events in this series for the delete label
    if (event.seriesId) {
      fetch(`/api/events/bulk?seriesId=${event.seriesId}&fromDate=${date}`)
        .then((r) => r.ok ? r.json() : null)
        .then((data) => {
          if (data?.count != null) setSeriesCount(data.count);
        })
        .catch(() => { /* non-critical */ });
    }
  }

  // Reset + open the "new event" form. `startMin` prefills the time when the
  // user tapped an empty hour slot on the grid.
  function openNewEventForm(startMin?: number) {
    setNewTitle("");
    setNewDetails("");
    if (typeof startMin === "number") {
      const pad = (n: number) => String(n).padStart(2, "0");
      const s = Math.max(0, Math.min(startMin, 23 * 60));
      const eMin = Math.min(s + 60, 1439);
      setNewStart(`${pad(Math.floor(s / 60))}:${pad(s % 60)}`);
      setNewEnd(`${pad(Math.floor(eMin / 60))}:${pad(eMin % 60)}`);
    } else {
      const [start, end] = roundedCurrentEventRange(userTimezone);
      setNewStart(start);
      setNewEnd(end);
    }
    setNewType("block");
    setHangoutWith("");
    setHangoutFriendId(null);
    setHangoutFriendIds([]);
    setTagPlace(null);
    setTagType("menu");
    setTagMenuOpen(false);
    setNewColor(null);
    setNewNotify(true);
    setNewSharePublic(true);
    setEnableRecurrence(false);
    setRecurrenceEndDate("");
    setRecurrenceDays([]);
    setEditingEvent(null);
    setEventKind("event");
    setFormStep(1);
    setShowAddForm(true);
    play("open");
  }

  function closeForm() {
    setShowAddForm(false);
    setEditingEvent(null);
    setNewTitle("");
    setHangoutWith("");
          setNewDetails("");
    setNewColor(null);
    setNewNotify(true);
    setNewSharePublic(true);
    setError(null);
    setEnableRecurrence(false);
    setRecurrenceEndDate("");
    setRecurrenceDays([]);
    setEventKind("event");
    setClassId(null);
    setEntityId(null);
    setClassStartDate("");
    setGoalTab("all");
    setFormStep(1);
    setEditAllInSeries(false);
    setExtendEndDate("");
    setShowSeriesList(false);
    setSeriesEvents([]);
    setConfirmDiscard(false);
  }

  // Fetch all events in a series for the series list view
  async function fetchSeriesEvents(seriesId: string) {
    setLoadingSeries(true);
    try {
      const res = await fetch(`/api/events?seriesId=${seriesId}`);
      if (res.ok) {
        const series = await res.json();
        if (Array.isArray(series)) {
          series.sort((a: CalendarEvent, b: CalendarEvent) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
          setSeriesEvents(series);
        }
      }
    } catch {
      // Offline fallback: filter from IndexedDB cache
      try {
        const db = getOfflineDB();
        const cached = await db.events.toArray();
        const series = cached
          .filter((e) => e.seriesId === seriesId)
          .map((e) => ({
            id: e.id,
            title: e.title,
            details: e.details,
            startAt: e.startAt,
            endAt: e.endAt || e.startAt,
            type: e.type as CalendarEvent["type"],
            color: e.color,
            seriesId: e.seriesId,
          }))
          .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
        setSeriesEvents(series);
      } catch { /* IndexedDB not available */ }
    } finally {
      setLoadingSeries(false);
    }
  }

  // Delete a single event from the series list
  async function deleteSingleEvent(eventId: string, eventDate: string) {
    try {
      const res = await fetch(`/api/events/${eventId}`, { method: "DELETE" });
      if (res.ok) {
        invalidateApiCache("/api/events");
        if ("caches" in window) {
          await caches.keys().then((names) => Promise.all(names.filter((n) => n.includes("-api")).map((n) => caches.delete(n))));
        }
        // Drop from IndexedDB too — otherwise the deleted occurrence still
        // shows offline on its own date even when it isn't the viewed one.
        deleteEventFromCache(eventId);
        // Remove from series list
        setSeriesEvents((prev) => prev.filter((e) => e.id !== eventId));
        // Update series count
        if (editingEvent?.seriesId) {
          setSeriesCount((prev) => (prev != null ? prev - 1 : prev));
        }
        // Refresh day events if we're viewing that date
        if (eventDate === date) {
          const refetch = await fetch(`/api/events?date=${date}`);
          if (refetch.ok) {
            const refreshed = await refetch.json();
            const filtered = refreshed.filter((ev: { startAt: string }) => {
              const d = new Date(ev.startAt);
              return localDateStrInTz(d, userTimezone) === date;
            });
            setEvents(filtered);
            syncEventsToCache(date, filtered);
          }
        }
        play("delete");
      }
    } catch {
      setError("Network error.");
    }
  }

  // Dirty-check for the add/edit form — a half-filled form confirms before
  // any dismissal path (backdrop, X, Escape) discards it.
  const formDirty = Boolean(
    newTitle.trim() ||
      newDetails.trim() ||
      hangoutFriendIds.length > 0 ||
      tagPlace ||
      enableRecurrence ||
      (formStep === 2 && eventKind !== "event"),
  );
  function requestCloseForm() {
    if (formDirty) setConfirmDiscard(true);
    else closeForm();
  }

  // Escape + focus trap + focus restore on every hand-rolled dialog.
  useModalA11y(showAddForm || !!editingEvent, formDialogRef, requestCloseForm);
  useModalA11y(!!deleteConfirm, deleteDialogRef, () => setDeleteConfirm(null));
  useModalA11y(!!peekEvent, peekEventRef, () => setPeekEvent(null));
  useModalA11y(!!peekBlock, peekBlockRef, () => { setPeekBlock(null); setExpiredPick(null); });
  useModalA11y(!!friendProfile, friendProfileRef, () => setFriendProfile(null));
  useModalA11y(!!placeProfile, placeProfileRef, () => setPlaceProfile(null));

  return (
    <div className="mx-auto w-full max-w-5xl overflow-x-hidden px-3 py-3 sm:px-6 sm:py-6">
      {/* Offline banner — only show after mount to avoid hydration mismatch */}
      {/* Offline state lives in the header dot — no banner */}

      {/* Hayd banner — prayers excused this day, check-ins disabled */}
      {haydDay && (
        <div
          className="mb-3 flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium sm:mb-4"
          style={{
            borderColor: "var(--color-accent)",
            backgroundColor: "color-mix(in oklab, var(--color-accent) 8%, transparent)",
            color: "var(--color-accent)",
          }}
        >
          Hayd — prayers are excused this day.
        </div>
      )}

      {/* Prayer times bar — compact horizontal strip on mobile, cards on desktop.
          Always mounted (empty slots skeleton in) so the timeline never
          renders into its space and shifts down on data load. */}
      {(
        <div
          className="mb-3 sm:mb-4"
          role="group"
          aria-label="Prayer times"
        >
          {/* Mobile: single row, chips share the full width evenly — on very
              narrow phones they get a floor width and scroll sideways instead
              of crushing into unreadability. */}
          <div className="flex gap-1 overflow-x-auto lg:hidden" style={{ scrollbarWidth: "none" }}>
            {PRAYER_NAMES.map((prayer) => {
              const rawTime = prayerTimes?.[prayer.key];
              // Keep every slot mounted from first paint — returning null for
              // missing times collapsed the row, then it snapped open on load
              // (the "squished pills" glitch). Empty slots render a skeleton
              // at the same size.
              const time = rawTime ? adjTimeStr(prayer.key === "asr" ? getDisplayAsrTime(rawTime) : rawTime) : null;
              const log = prayerLogs.find((l) => l.prayerName === prayer.key);
              const pvis = prayerStatusVisual(log?.status, haydDay);
              const isPrayed = pvis === "confirmed";
              const isAssumed = pvis === "assumed";
              const isExcused = pvis === "excused";
              const isUnmarked = pvis === "unmarked";
              const isClickable = prayer.isPrayer && !haydDay;
              if (!prayer.isPrayer) {
                // Non-prayer markers (sunrise) render as a slim divider — a
                // hairline with a sun glyph, a barrier between Fajr and Dhuhr,
                // never an "unmarked" chip.
                return (
                  <div
                    key={prayer.key}
                    className="flex shrink-0 items-center self-stretch"
                    style={{ width: 18 }}
                    title={`${prayer.label} ${(time ? formatTimeCompact(time) : "—")} — end of the Fajr window`}
                    aria-label={`${prayer.label} ${(time ? formatTimeCompact(time) : "—")}`}
                    role="separator"
                  >
                    <span className="flex flex-col items-center gap-0.5">
                      <span className="h-2 w-px" style={{ backgroundColor: "var(--color-warmth)" }} />
                      <Sunrise className="h-3 w-3" style={{ color: "var(--color-warmth)" }} />
                      <span className="text-[8px] leading-none tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        {(time ? formatTimeCompact(time) : "—")}
                      </span>
                      <span className="h-2 w-px" style={{ backgroundColor: "var(--color-warmth)" }} />
                    </span>
                  </div>
                );
              }
              return (
                <button
                  key={prayer.key}
                  onClick={isClickable ? () => setCheckinPopup({ prayer: prayer.key as PrayerKey, label: prayerLabel(prayer.key, prayer.label) }) : undefined}
                  className="flex min-w-[54px] flex-1 flex-col items-center justify-center rounded-lg border px-1 py-1.5 transition-colors"
                  style={{
                    minHeight: 44,
                    borderColor: isPrayed ? "var(--color-success)" : isAssumed ? "var(--color-ink-muted)" : isExcused ? "var(--color-accent)" : "var(--color-paper-3)",
                    borderStyle: isAssumed ? "dashed" : "solid",
                    backgroundColor: isPrayed ? "color-mix(in oklab, var(--color-success) 8%, var(--color-paper))" : isAssumed ? "color-mix(in oklab, var(--color-ink-muted) 6%, var(--color-paper))" : isExcused ? "color-mix(in oklab, var(--color-accent) 8%, var(--color-paper))" : "var(--color-paper)",
                    cursor: isClickable ? "pointer" : "default",
                  }}
                  aria-disabled={!isClickable || undefined}
                >
                  <span className="flex items-center gap-0.5 whitespace-nowrap text-[10px] font-semibold leading-none" style={{ color: prayer.color }}>
                    {prayerLabel(prayer.key, prayer.label)}
                    {isPrayed && <Check className="h-2.5 w-2.5 shrink-0" style={{ color: "var(--color-success)" }} />}
                    {isAssumed && (
                      <span className="inline-flex items-center" title="Assumed — auto-marked when the window closed">
                        <Check className="h-2.5 w-2.5 shrink-0 opacity-60" style={{ color: "var(--color-ink-muted)" }} />
                        <span className="sr-only">assumed</span>
                      </span>
                    )}
                    {isExcused && <span className="text-[8px] font-bold" style={{ color: "var(--color-accent)" }} role="img" aria-label="Excused">E<span className="sr-only">xcused</span></span>}
                    {isUnmarked && <span className="sr-only">unmarked</span>}
                  </span>
                  <span className="mt-0.5 text-[10px] tabular-nums leading-none" style={{ color: "var(--color-ink-muted)" }}>
                    {(time ? formatTimeCompact(time) : "—")}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Desktop: cards with full label and time */}
          <div className="hidden flex-wrap justify-center gap-1.5 lg:flex">
            {PRAYER_NAMES.map((prayer) => {
              const rawTime = prayerTimes?.[prayer.key];
              // Keep every slot mounted from first paint — returning null for
              // missing times collapsed the row, then it snapped open on load
              // (the "squished pills" glitch). Empty slots render a skeleton
              // at the same size.
              const time = rawTime ? adjTimeStr(prayer.key === "asr" ? getDisplayAsrTime(rawTime) : rawTime) : null;
              const log = prayerLogs.find((l) => l.prayerName === prayer.key);
              const pvis = prayerStatusVisual(log?.status, haydDay);
              const isPrayed = pvis === "confirmed";
              const isAssumed = pvis === "assumed";
              const isExcused = pvis === "excused";
              const isUnmarked = pvis === "unmarked";
              const isClickable = prayer.isPrayer && !haydDay;
              if (!prayer.isPrayer) {
                return (
                  <div
                    key={prayer.key}
                    className="flex items-center self-stretch"
                    title={`${prayer.label} ${(time ? formatTime(time) : "—")} — end of the Fajr window`}
                    aria-label={`${prayer.label} ${(time ? formatTime(time) : "—")}`}
                    role="separator"
                  >
                    <span className="flex flex-col items-center gap-0.5">
                      <span className="h-2.5 w-px" style={{ backgroundColor: "var(--color-warmth)" }} />
                      <Sunrise className="h-3.5 w-3.5" style={{ color: "var(--color-warmth)" }} />
                      <span className="text-[9px] leading-none tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        {(time ? formatTimeCompact(time) : "—")}
                      </span>
                      <span className="h-2.5 w-px" style={{ backgroundColor: "var(--color-warmth)" }} />
                    </span>
                  </div>
                );
              }
              return (
                <button
                  key={prayer.key}
                  onClick={isClickable ? () => setCheckinPopup({ prayer: prayer.key as PrayerKey, label: prayerLabel(prayer.key, prayer.label) }) : undefined}
                  className="flex flex-col items-center gap-0 rounded-lg border px-3 py-1.5 transition-colors"
                  style={{
                    minHeight: 44,
                    borderColor: isPrayed ? "var(--color-success)" : isAssumed ? "var(--color-ink-muted)" : isExcused ? "var(--color-accent)" : "var(--color-paper-3)",
                    borderStyle: isAssumed ? "dashed" : "solid",
                    backgroundColor: isPrayed ? "color-mix(in oklab, var(--color-success) 8%, var(--color-paper))" : isAssumed ? "color-mix(in oklab, var(--color-ink-muted) 6%, var(--color-paper))" : isExcused ? "color-mix(in oklab, var(--color-accent) 8%, var(--color-paper))" : "var(--color-paper)",
                    cursor: isClickable ? "pointer" : "default",
                  }}
                  aria-disabled={!isClickable || undefined}
                >
                  <span className="flex items-center gap-0.5 text-xs font-medium leading-tight" style={{ color: prayer.color }}>
                    {prayerLabel(prayer.key, prayer.label)}
                    {isPrayed && <Check className="h-3 w-3" style={{ color: "var(--color-success)" }} />}
                    {isAssumed && (
                      <span className="ml-0.5 inline-flex items-center gap-0.5 text-[9px] font-normal" style={{ color: "var(--color-ink-muted)" }} title="Assumed — auto-marked when the window closed">
                        <Check className="h-3 w-3 opacity-60" /> assumed
                      </span>
                    )}
                    {isExcused && <span className="text-[9px] font-bold" style={{ color: "var(--color-accent)" }} role="img" aria-label="Excused">E<span className="sr-only">xcused</span></span>}
                    {isUnmarked && <span className="ml-1 text-[9px] font-normal" style={{ color: "var(--color-ink-muted)" }}>unmarked</span>}
                  </span>
                  <span className="text-xs tabular-nums leading-tight" style={{ color: "var(--color-ink-muted)" }}>
                    {(time ? formatTime(time) : "—")}
                    {time && timeToMinutes(time) === nextPrayerMin && relUntil(timeToMinutes(time)) && (
                      <span style={{ color: "var(--color-accent)" }}> · {relUntil(timeToMinutes(time))}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Birthdays today — a quiet warmth-tinted strip under the prayer bar */}
      {birthdaysToday.length > 0 && (
        <div
          className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 sm:mb-4"
          style={{
            borderColor: "color-mix(in oklab, var(--color-warmth) 35%, var(--color-paper-3))",
            backgroundColor: "color-mix(in oklab, var(--color-warmth) 7%, var(--color-paper))",
          }}
        >
          {birthdaysToday.map((b) => {
            const [bYear] = date.split("-").map(Number);
            const age = turningAge(b, new Date(bYear, b.birthMonth - 1, b.birthDay));
            const color = b.color || "var(--color-warmth)";
            return (
              <span key={b.id} className="flex items-center gap-1.5 text-xs font-medium" style={{ color }}>
                <Cake className="h-3.5 w-3.5 shrink-0" />
                {b.name}
                {age !== null && (
                  <span className="font-normal" style={{ color: "var(--color-ink-muted)" }}>
                    turns {age}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* No location message — only when location is actually not set */}
      {!prayerTimes && !loading && !locationSet && (
        <div
          className="mb-3 flex items-center gap-2 rounded-xl border p-3 text-sm sm:mb-4"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink-soft)" }}
        >
          <MapPin className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
          <span>
            Set your location in{" "}
            <Link href="/settings" className="font-medium underline underline-offset-2" style={{ color: "var(--color-accent)" }}>
              Settings
            </Link>{" "}
            to see prayer times.
          </span>
        </div>
      )}

      {/* Success message */}
      {successMsg && (
        <div
          role="status"
          className="mb-3 rounded-xl border p-3 text-sm sm:mb-4"
          style={{ borderColor: "var(--color-success)", backgroundColor: "color-mix(in oklab, var(--color-success) 10%, transparent)", color: "var(--color-success)" }}
        >
          {successMsg}
        </div>
      )}

      {/* Day summary chip — under the calendar card, right-aligned. */}
      {(dayHomeworkCount > 0 || dailyGoals.length > 0 || !isPastDay || goalEvents.length > 0) && (
        <div className="relative z-40 pointer-events-auto mt-2 -mb-4 flex justify-end">
          <div
            className="pointer-events-auto flex items-stretch overflow-hidden rounded-full border text-[10px] font-medium shadow-sm backdrop-blur-md"
            style={{
              borderColor: "var(--color-paper-3)",
              backgroundColor: "color-mix(in oklab, var(--color-paper) 76%, transparent)",
              color: "var(--color-ink)",
            }}
          >
            {dayHomeworkCount > 0 && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setGoalsOpen(false); setHomeworkOpen((open) => !open); }}
                className="flex items-center gap-1 px-2 py-1 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-warmth)", minHeight: 28 }}
              >
                <BookOpen className="h-3 w-3 shrink-0" />
                {dayHomeworkCount} assignments
              </button>
            )}
            {(!isPastDay || goalTotalCount > 0) && (
              <button
                onClick={(e) => { e.stopPropagation(); setHomeworkOpen(false); setGoalsOpen((o) => !o); }}
                className="flex items-center gap-1 px-2 py-1 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{
                  color: "var(--color-ink)",
                  minHeight: 28,
                  // Translucent accent that fades as goals complete — progress
                  // signal, not a shame gradient (D2).
                  backgroundColor: goalTotalCount > 0
                    ? `color-mix(in oklab, var(--color-accent) ${Math.round(16 * (1 - goalDoneCount / goalTotalCount))}%, transparent)`
                    : "transparent",
                }}
                aria-label={goalTotalCount > 0 ? `Goals — ${goalDoneCount} of ${goalTotalCount} done${goalEvents.length > 0 ? ", includes planned" : ""}` : "Goals"}
              >
                <Check className="h-3 w-3 shrink-0" style={{ color: goalTotalCount > 0 && goalDoneCount === goalTotalCount ? "var(--color-success)" : goalTotalCount > 0 ? "var(--color-accent)" : "var(--color-ink-muted)" }} />
                {goalTotalCount > 0 ? `${goalDoneCount}/${goalTotalCount} goals` : "Goals"}
                {goalEvents.length > 0 && (
                  <span className="ml-0.5 inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--color-accent)" }} title="Planned goal events today" aria-hidden />
                )}
              </button>
            )}
            {dayHomeworkCount > 0 && !isPastDay && (
              <span className="w-px self-stretch" style={{ backgroundColor: "var(--color-paper-3)" }} aria-hidden />
            )}
          </div>
            {goalsOpen && (!isPastDay || goalTotalCount > 0) && (
              <div
                className="absolute right-0 top-9 z-40 w-64 rounded-xl border p-2 shadow-xl"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
              >
                {!isPastDay && (
                  <>
                    <div className="mb-2 flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--color-paper-3)" }}>
                      <p className="px-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Today’s goals</p>
                      <button type="button" onClick={() => setDailyGoalComposerOpen((open) => !open)} className="flex h-6 w-6 items-center justify-center rounded-full border text-xs font-semibold" style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }} aria-label="Add a daily goal">+</button>
                    </div>
                    {dailyGoalComposerOpen && (
                      <div className="mb-2 flex gap-1 border-b pb-2" style={{ borderColor: "var(--color-paper-3)" }}>
                        <input autoFocus value={homeworkGoalDraft} onChange={(e) => setHomeworkGoalDraft(e.target.value)} placeholder="Goal for today…" className="min-w-0 flex-1 rounded-lg border px-2 py-1 text-[11px] outline-none" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }} />
                        <button type="button" disabled={!homeworkGoalDraft.trim()} onClick={async () => {
                          const res = await fetch("/api/goals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: homeworkGoalDraft.trim(), goalType: "daily", targetDate: date, progressTarget: 1 }) });
                          const data = await res.json().catch(() => ({}));
                          if (res.ok && data.goal) {
                            setDailyGoals((items) => [...items, { id: data.goal.id, title: data.goal.title, progressCurrent: 0, progressTarget: 1 }]);
                            setHomeworkGoalDraft("");
                            setDailyGoalComposerOpen(false);
                          }
                        }} className="rounded-lg px-2 py-1 text-[11px] font-semibold disabled:opacity-50" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>Add</button>
                      </div>
                    )}
                    {dailyGoals.map((goal) => {
                      const done = goal.progressTarget !== null && goal.progressCurrent >= goal.progressTarget;
                      return (
                        <button key={goal.id} type="button" onClick={() => {
                          const next = done ? "active" : "done";
                          void fetch("/api/goals", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: goal.id, status: next }) });
                          setDailyGoals((items) => items.map((item) => item.id === goal.id ? { ...item, progressCurrent: next === "done" ? (item.progressTarget || 1) : 0 } : item));
                          syncChecksForGoal(goal.id, next === "done");
                        }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-xs [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]" style={{ color: "var(--color-ink)" }}>
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded border" style={{ borderColor: done ? "var(--color-success)" : "var(--color-paper-3)", backgroundColor: done ? "var(--color-success)" : "transparent" }}>{done && <Check className="h-3 w-3" style={{ color: "var(--color-paper)" }} />}</span>
                          <span className={done ? "line-through opacity-60" : ""}>{goal.title}</span>
                        </button>
                      );
                    })}
                  </>
                )}
                {goalEvents.length > 0 && (
                  <>
                    <p className={`${!isPastDay ? "mt-2 border-t pt-2" : ""} px-1 text-[10px] font-semibold uppercase tracking-wider`} style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>Planned</p>
                    {goalEvents.map((ev) => {
                      const done = goalChecks.has(ev.id);
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => toggleGoalCheck(ev)}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-xs transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                          style={{ color: "var(--color-ink)", minHeight: 40 }}
                        >
                          <span
                            className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border"
                            style={{
                              borderColor: done ? "var(--color-success)" : "var(--color-paper-3)",
                              backgroundColor: done ? "var(--color-success)" : "transparent",
                            }}
                          >
                            {done && <Check className="h-3 w-3" style={{ color: "var(--color-paper)" }} />}
                          </span>
                          <span className={done ? "line-through opacity-60" : ""}>{ev.title}</span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            )}
            {homeworkOpen && !isPastDay && (
              <div onClick={(e) => e.stopPropagation()} className="pointer-events-auto absolute left-0 top-9 z-40 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border shadow-xl" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "color-mix(in oklab, var(--color-warmth) 6%, var(--color-paper))" }}>
                  <div>
                    <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>Assignments due</p>
                    <p className="mt-0.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{dayHomeworkCount} pending · {date}</p>
                  </div>
                  <BookOpen className="h-4 w-4" style={{ color: "var(--color-warmth)" }} />
                </div>
                <div className="max-h-52 overflow-y-auto p-2">
                  {dayHomeworkItems.map((homework) => (
                    <div key={homework.id} className="flex items-center gap-2 rounded-xl border-b px-3 py-2.5 text-xs last:border-0" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
                      <span className="min-w-0 flex-1 truncate">{homework.title}</span>
                      {homework.dueDate < date && <span className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: "color-mix(in oklab, var(--color-error) 10%, transparent)", color: "var(--color-error)" }}>overdue</span>}
                    </div>
                  ))}
                </div>
                <div className="border-t px-3 py-3" style={{ borderColor: "var(--color-paper-3)" }}>
                  <Link href="/goals?tab=homework" className="block text-center text-[10px] font-semibold" style={{ color: "var(--color-accent)" }}>Open Homework planner</Link>
                </div>
              </div>
            )}
        </div>
      )}

      {/* Day grid */}
      <div
        className="sk-cal-grid relative mx-1 overflow-hidden rounded-2xl border"
        style={{ borderColor: "var(--color-paper-3)" }}
      >
        {/* View More / Hide button for early hours */}
        <button
          onClick={() => setShowEarlyHours(!showEarlyHours)}
          className="flex w-full items-center justify-start gap-1 border-b py-1.5 pl-4 text-[11px] font-medium"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
        >
          {showEarlyHours ? (
            <>
              <ChevronUp className="h-3 w-3" />
              Hide hours before {formatHourFull(collapsedStart)}
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" />
              Show 12 AM – {formatHourFull(collapsedStart - 1)}
            </>
          )}
        </button>
        {/* Grid container — clips early hours when collapsed; on today the
            collapsed start anchors to the now-line, not a fixed 5 AM */}
        <div
          className="relative overflow-hidden"
          style={{ height: (visibleEnd - visibleStart) * HOUR_HEIGHT }}
        >
          <div
            className="relative"
            style={{
              height: HOURS.length * HOUR_HEIGHT,
              transform: `translateY(-${visibleStart * HOUR_HEIGHT}px)`,
            }}
          >
          {/* Hour lines + labels */}
          {HOURS.map((hour, i) => (
            <div
              key={hour}
              className="absolute left-0 right-0 flex"
              style={{ top: i * HOUR_HEIGHT, height: HOUR_HEIGHT }}
            >
              <div
                className="shrink-0 pt-0.5 pr-1.5 text-right text-[11px] font-medium tabular-nums sm:pr-2"
                style={{ color: "var(--color-ink-muted)", width: TIME_COL }}
              >
                {formatHour(hour)}
              </div>
              <div
                className="flex-1 border-t"
                style={{ borderColor: "var(--color-paper-3)" }}
              />
            </div>
          ))}

          {/* Prayer window background bands — translucent, behind events (z-0) */}
          {prayerTimes &&
            PRAYER_NAMES.filter((p) => p.isPrayer).map((prayer, i, arr) => {
              const rawTime = prayerTimes?.[prayer.key];
              if (!rawTime) return null;
              const time = adjTimeStr(prayer.key === "asr" ? getDisplayAsrTime(rawTime) : rawTime);
              const startMin = timeToMinutes(time);
              // Window ends at the next prayer time
              const nextPrayer = arr[i + 1];
              const nextRaw = nextPrayer ? prayerTimes[nextPrayer.key] : null;
              const nextTime = nextPrayer && nextRaw
                ? (nextPrayer.key === "asr" ? getDisplayAsrTime(nextRaw) : nextRaw)
                : null;
              const endMin = nextTime ? timeToMinutes(nextTime) : startMin + 60;
              if (startMin < HOURS[0] * 60 && endMin < HOURS[0] * 60) return null;
              if (startMin > (HOURS[HOURS.length - 1] + 1) * 60) return null;
              const top = minutesToTop(startMin);
              const height = Math.max(((endMin - startMin) / 60) * HOUR_HEIGHT, 8);
              return (
                <div
                  key={`band-${prayer.key}`}
                  className="absolute z-0 pointer-events-none"
                  style={{
                    top,
                    height,
                    left: TIME_COL,
                    right: 0,
                    backgroundColor: `color-mix(in oklab, ${prayer.color} 2%, transparent)`,
                    borderTop: `1px dashed color-mix(in oklab, ${prayer.color} 12%, transparent)`,
                  }}
                />
              );
            })}

          {/* Now-line — accent hairline at the current minute, today only */}
          {nowMin !== null &&
            nowMin >= HOURS[0] * 60 &&
            nowMin <= (HOURS[HOURS.length - 1] + 1) * 60 && (
            <div
              className="absolute z-10 pointer-events-none"
              style={{ top: minutesToTop(nowMin), left: TIME_COL, right: 0 }}
              aria-hidden
            >
              <div className="relative h-px" style={{ backgroundColor: "var(--color-accent)" }}>
                <span
                  className="absolute -top-[3px] h-[7px] w-[7px] rounded-full"
                  style={{ left: -3, backgroundColor: "var(--color-accent)" }}
                />
              </div>
            </div>
          )}

          {/* Prayer time lines — colored line with label pill (z-30, ABOVE
              events at z-20; the pill stays translucent so the event shows
              through) */}
          {prayerTimes &&
            PRAYER_NAMES.map((prayer) => {
              const rawTime = prayerTimes?.[prayer.key];
              if (!rawTime) return null;
              // Asr time: display API time + 1 hour
              const time = adjTimeStr(prayer.key === "asr" ? getDisplayAsrTime(rawTime) : rawTime);
              const minutes = timeToMinutes(time);
              if (minutes < HOURS[0] * 60 || minutes > (HOURS[HOURS.length - 1] + 1) * 60) return null;
              const top = minutesToTop(minutes);
              const log = prayerLogs.find((l) => l.prayerName === prayer.key);
              const pvis = prayerStatusVisual(log?.status, haydDay);
              const isPrayed = pvis === "confirmed";
              const isAssumed = pvis === "assumed";
              const isExcused = pvis === "excused";
              const isUnmarked = pvis === "unmarked";
              const isClickable = prayer.isPrayer && !haydDay;
              return (
                <div
                  key={prayer.key}
                  className="absolute z-30 flex items-center pr-1 pointer-events-none"
                  style={{ top: top - 7, left: TIME_COL, right: 0 }}
                >
                  <div className="h-px flex-1" style={{ backgroundColor: prayer.color, opacity: 0.3 }} />
                  <button
                    onClick={(e: React.MouseEvent) => {
                      e.stopPropagation();
                      if (isClickable) setCheckinPopup({ prayer: prayer.key as PrayerKey, label: prayerLabel(prayer.key, prayer.label) });
                    }}
                    className="sk-prayer-pill relative shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium backdrop-blur-[2px] transition-transform sm:px-2 sm:text-[10px] pointer-events-auto before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
                    data-pstate={pvis}
                    style={{
                      backgroundColor: isPrayed ? "color-mix(in oklab, var(--color-success) 12%, transparent)" : isExcused ? "color-mix(in oklab, var(--color-accent) 12%, transparent)" : "color-mix(in oklab, var(--color-paper) 65%, transparent)",
                      color: prayer.color,
                      border: `1px ${isAssumed ? "dashed" : "solid"} ${isPrayed ? "var(--color-success)" : isAssumed ? "var(--color-ink-muted)" : isExcused ? "var(--color-accent)" : prayer.color}`,
                      cursor: isClickable ? "pointer" : "default",
                    }}
                    aria-disabled={!isClickable || undefined}
                  >
                    {prayerLabel(prayer.key, prayer.label)} {(time ? formatTime(time) : "—")}
                    {iqamahFor(prayer.key) && (
                      <span className="opacity-70"> · IQ {formatTime(iqamahFor(prayer.key)!)}</span>
                    )}
                    {minutes === nextPrayerMin && relUntil(minutes) && (
                      <span className="opacity-80"> · {relUntil(minutes)}</span>
                    )}
                    {isPrayed && " ✓"}
                    {isAssumed && (
                      <span className="opacity-80" style={{ color: "var(--color-ink-muted)" }} title="Assumed — auto-marked when the window closed">
                        {" "}✓ assumed
                      </span>
                    )}
                    {isUnmarked && <span className="opacity-70" style={{ color: "var(--color-ink-muted)" }}> · unmarked</span>}
                    {isExcused && " · excused"}
                  </button>
                </div>
              );
            })}

          {/* Nafl markers — imsak, ishraq, night thirds (opt-in) */}
          {prayerTimes?.showNaflTimes &&
            ([
              { key: "imsak", label: "Imsak", raw: prayerTimes.imsak },
              { key: "ishraq", label: "Ishraq", raw: prayerTimes.sunrise, plusMin: 15 },
              { key: "firstThird", label: "Night begins", raw: prayerTimes.firstThird },
              { key: "lastThird", label: "Last third", raw: prayerTimes.lastThird },
            ] as Array<{ key: string; label: string; raw: string | null | undefined; plusMin?: number }>)
              .map((m) => {
                if (!m.raw) return null;
                const minutes = timeToMinutes(adjTimeStr(m.raw)) + (m.plusMin ?? 0);
                if (minutes < HOURS[0] * 60 || minutes > (HOURS[HOURS.length - 1] + 1) * 60) return null;
                const top = minutesToTop(minutes);
                return (
                  <div
                    key={`nafl-${m.key}`}
                    className="absolute z-30 flex items-center pr-1 pointer-events-none"
                    style={{ top: top - 6, left: TIME_COL, right: 0 }}
                  >
                    <div
                      className="h-px flex-1"
                      style={{
                        backgroundImage: "repeating-linear-gradient(90deg, var(--color-ink-muted) 0 4px, transparent 4px 8px)",
                        opacity: 0.35,
                      }}
                    />
                    <span
                      className="shrink-0 px-1.5 text-[9px] font-medium uppercase tracking-wide"
                      style={{ color: "var(--color-ink-muted)" }}
                    >
                      {m.label} {formatTime(`${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`)}
                    </span>
                  </div>
                );
              })}

          {/* Jumu'ah lines on Fridays — masjid's khutbah times when set, else Dhuhr */}
          {prayerTimes && isFridayDate(date) && (() => {
            const raw = prayerTimes.masjidIqamah?.jummah;
            const jummahTimes = Array.isArray(raw) && raw.length ? raw : prayerTimes.dhuhr ? [prayerTimes.dhuhr] : [];
            // Dedupe by minute — a masjid entry identical to the Dhuhr marker
            // (which already renders a "Jumu'ah" pill) or a duplicated khutbah
            // time would stack two pills on the same spot.
            const dhuhrMin = prayerTimes.dhuhr ? timeToMinutes(adjTimeStr(prayerTimes.dhuhr)) : null;
            const jummahs = jummahTimes
              .map((j) => ({ j, min: timeToMinutes(adjTimeStr(j)) }))
              .filter((x, i, arr) => x.min !== dhuhrMin && arr.findIndex((y) => y.min === x.min) === i)
              .map((x) => x.j);
            return jummahs.map((j, i) => {
              const minutes = timeToMinutes(adjTimeStr(j));
              if (minutes < HOURS[0] * 60 || minutes > (HOURS[HOURS.length - 1] + 1) * 60) return null;
              const top = minutesToTop(minutes);
              return (
                <div
                  key={`jummah-${j}`}
                  className="absolute z-30 flex items-center pr-1 pointer-events-none"
                  style={{ top: top - 7, left: TIME_COL, right: 0 }}
                >
                  <div className="h-0.5 flex-1" style={{ backgroundColor: "var(--color-accent)", opacity: 0.35 }} />
                  <span
                    className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-[2px] sm:px-2"
                    style={{
                      backgroundColor: "color-mix(in oklab, var(--color-paper) 65%, transparent)",
                      color: "var(--color-accent)",
                      border: "1px solid var(--color-accent)",
                    }}
                  >
                    Jumu&apos;ah{jummahs.length > 1 ? ` ${i + 1}` : ""} {formatTime(adjTimeStr(j))}
                  </span>
                </div>
              );
            });
          })()}

          {/* Reminder lines — each reminder is a horizontal line with its own color */}
          {reminderEvents.map((event) => {
            const startStr = isoToLocalTime(event.startAt);
            const minutes = timeToMinutes(startStr);
            if (minutes < HOURS[0] * 60 || minutes > (HOURS[HOURS.length - 1] + 1) * 60) return null;
            const top = minutesToTop(minutes);
            const color = getReminderColor(event.title, event.color);

            return (
              <div
                key={event.id}
                className="absolute z-25 flex items-center pr-1 group"
                style={{ top: top - 7, left: TIME_COL, right: 0 }}
              >
                <div className="h-0.5 flex-1" style={{ backgroundColor: color, opacity: 0.7 }} />
                <button
                  onClick={(e: React.MouseEvent) => { e.stopPropagation(); setPeekEvent(event); }}
                  className={`sk-reminder-pill shrink-0 ${event.details ? "flex flex-col items-start rounded-lg px-2 py-1" : "rounded-full px-1.5 py-0.5 sm:px-2"} text-left text-[11px] font-medium transition-opacity [@media(hover:hover)]:hover:opacity-80 sm:text-[10px]`}
                  style={{
                    backgroundColor: "var(--color-paper)",
                    color: color,
                    border: `1px solid ${color}`,
                    cursor: "pointer",
                  }}
                >
                  <span>
                    {event.sharePublic === false && <EyeOff className="mr-0.5 inline h-2.5 w-2.5 align-[-1px]" aria-label="Hidden from public view" />}
                    {event.title} · {formatTime(startStr)}
                  </span>
                  {event.details && (
                    <span className="max-w-[14rem] truncate text-[10px] font-normal" style={{ color: "var(--color-ink-muted)" }}>
                      {event.details}
                    </span>
                  )}
                </button>
                <div className="h-0.5 w-3 sm:w-4" style={{ backgroundColor: color, opacity: 0.7 }} />
                {/* Delete — same confirm flow as event blocks; reveals on
                    hover OR keyboard focus (focus-within keeps it visible
                    while the button itself is focused). */}
                <button
                  onClick={(e: React.MouseEvent) => { e.stopPropagation(); setDeleteConfirm(event); }}
                  className="ml-1 shrink-0 rounded-full p-1.5 opacity-0 transition-opacity focus:opacity-100 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100"
                  aria-label={`Delete reminder ${event.title}`}
                  style={{ color: "var(--color-ink-muted)" }}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}

          {/* Block events — take up time slots */}
          {blockEvents.map((event) => {
            const startStr = isoToLocalTime(event.startAt);
            const endStr = isoToLocalTime(event.endAt);
            const startMin = timeToMinutes(startStr);
            const top = minutesToTop(startMin);
            // Duration from the instants, not wall times — an event ending
            // after local midnight (23:00 → 01:00) would compute negative
            // minutes from wall-clock subtraction and render as a stub.
            const durationMin = (new Date(event.endAt).getTime() - new Date(event.startAt).getTime()) / 60000;
            // Min height 26px — a 15-min event still reads as its title.
            const height = Math.max((durationMin / 60) * HOUR_HEIGHT, 26);
            // Rows revealed as the box grows: title always, time at ~30min+,
            // details at 45min+.
            const showTime = durationMin >= 30;
            const showDetails = durationMin >= 45 && event.details;

            const layout = overlapLayout.get(event.id) ?? { colIndex: 0, colCount: 1 };
            const widthPct = 100 / layout.colCount;
            const leftPct = layout.colIndex * widthPct;

            const eventColor = event.color && event.color.length >= 4 ? event.color : null;
            const viaKind = (event.createdVia || "").split(":")[0];
            const viaColor = VIA_COLORS[viaKind] || null;
            const borderColor = eventColor || viaColor || TYPE_COLORS[event.type] || "var(--color-accent)";
            const bgColor = eventColor
              ? `color-mix(in oklab, ${eventColor} 18%, transparent)`
              : viaColor
                ? `color-mix(in oklab, ${viaColor} 14%, transparent)`
                : TYPE_BG[event.type] || TYPE_BG.block;
            // Per-type signature border — each event kind gets its own frame.
            const VIA_BORDER: Record<string, { style: string; width: number; leftW: number }> = {
              workout: { style: "double", width: 3, leftW: 3 },
              goal:    { style: "dotted", width: 2, leftW: 4 },
              class:   { style: "solid", width: 2, leftW: 5 },
              study:   { style: "dashed", width: 1.5, leftW: 3 },
              homework:{ style: "dashed", width: 1.5, leftW: 3 },
              quran:   { style: "double", width: 3, leftW: 1.5 },
              deadline:{ style: "solid", width: 2, leftW: 2 },
            };
            const vb = VIA_BORDER[viaKind] || { style: event.type === "reminder" ? "dashed" : "solid", width: 1, leftW: 3 };
            const VIA_ICON: Record<string, React.ComponentType<{ className?: string; style?: React.CSSProperties }>> = {
              workout: Dumbbell, goal: Target, class: GraduationCap,
              study: BookOpen, homework: BookOpen, quran: BookOpenText,
              deadline: Flag,
            };
            const ViaIcon = VIA_ICON[viaKind] || (event.type === "hangout" ? Users : event.type === "reminder" ? AlarmClock : null);

            return (
              <div
                key={event.id}
                role="button"
                tabIndex={0}
                aria-label={`${event.title}${endStr ? `, ${formatTime(startStr)} to ${formatTime(endStr)}` : `, ${formatTime(startStr)}`}`}
                onClick={(e) => { e.stopPropagation(); setPeekEvent(event); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    setPeekEvent(event);
                  }
                }}
                className="sk-event sk-day-event absolute z-20 cursor-pointer overflow-hidden rounded-lg border transition-opacity [@media(hover:hover)]:hover:opacity-80"
                style={{
                  top,
                  height,
                  left: `calc(${TIME_COL}px + (100% - ${TIME_COL}px) * ${leftPct / 100})`,
                  width: `calc((100% - ${TIME_COL}px) * ${widthPct / 100} - 3px)`,
                  backgroundColor: bgColor,
                  borderColor,
                  borderStyle: vb.style,
                  borderWidth: vb.width,
                  borderLeftWidth: vb.leftW,
                  "--sk-event-color": borderColor,
                } as React.CSSProperties}
              >
                <div className="sk-event-body relative flex h-full flex-col items-center justify-start gap-0.5 px-1.5 py-1.5 sm:px-2">
                  {ViaIcon && (
                    <ViaIcon className="absolute left-1 top-1 h-3 w-3 opacity-70" style={{ color: borderColor }} />
                  )}
                  <p className="sk-event-title w-full truncate text-center text-[11px] font-medium leading-tight sm:text-xs" style={{ color: "var(--color-ink)" }}>
                    {event.title}
                    {event._pending && (
                      <span className="ml-1 inline-block text-[11px] align-middle" style={{ color: "var(--color-warmth)" }} title="Pending sync">
                        ●
                      </span>
                    )}
                    {event.sharePublic === false && (
                      <EyeOff className="ml-1 inline h-2.5 w-2.5 align-[-1px]" style={{ color: "var(--color-ink-muted)" }} aria-label="Hidden from public view" />
                    )}
                  </p>
                  {viaKind === "goal" && (
                    <span className="inline-flex max-w-full items-center rounded-full border px-1.5 py-0.5 text-[9px] font-semibold" style={{ borderColor: "color-mix(in oklab, var(--color-accent) 38%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, var(--color-paper))", color: "var(--color-accent)" }}>
                      Goal · {goalsList.find((goal) => goal.id === (event.createdVia || "").split(":")[1])?.title || "planned"}
                    </span>
                  )}
                  {(event.hangoutWith || event.tagPlaceName) && (
                    <div className="flex max-w-full flex-wrap items-center justify-center gap-0.5 text-[9px] font-semibold">
                      {event.hangoutWith && (event.hangoutWith.split(",").map((name) => name.trim()).filter(Boolean)).map((name, index) => {
                        const friendId = event.hangoutFriendIds?.[index] || (index === 0 ? event.hangoutFriendId : null);
                        return (
                          <span key={`${friendId || name}-${index}`} className="inline-flex max-w-full items-center">
                            {index > 0 && <span className="mr-0.5" style={{ color: "var(--color-ink-muted)" }}>,</span>}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const friend = friendsList?.find((f) => f.id === friendId);
                                if (friend) { setFriendProfile(friend); return; }
                                if (!friendId) { setFriendProfile({ id: "", name }); return; }
                                fetch("/api/friends").then((r) => r.ok ? r.json() : null).then((data) => {
                                  const list = (Array.isArray(data?.friends) ? data.friends : Array.isArray(data) ? data : []) as NonNullable<typeof friendsList>;
                                  setFriendsList(list);
                                  setFriendProfile(list.find((f) => f.id === friendId) || { id: friendId, name });
                                }).catch(() => setFriendProfile({ id: friendId, name }));
                              }}
                              className="max-w-full break-words rounded-full border px-1.5 py-0.5 text-center leading-tight transition-colors [@media(hover:hover)]:hover:brightness-95"
                              style={{ borderColor: "color-mix(in oklab, var(--color-warmth) 38%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-warmth) 12%, var(--color-paper))", color: "var(--color-warmth)" }}
                              aria-label={`Open ${name}'s friend profile`}
                              title={`Open ${name}'s friend profile`}
                            >
                              {name}
                            </button>
                          </span>
                        );
                      })}
                      {event.tagPlaceName && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); setPlaceProfile({ name: event.tagPlaceName!, address: event.tagPlaceAddress }); }} className="inline-flex max-w-full items-center rounded-full border px-1.5 py-0.5 font-semibold" style={{ borderColor: "color-mix(in oklab, var(--color-accent) 38%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, var(--color-paper))", color: "var(--color-accent)" }} title={event.tagPlaceAddress || event.tagPlaceName}>
                          <MapPin className="mr-0.5 h-2.5 w-2.5 shrink-0" />{event.tagPlaceName}
                        </button>
                      )}
                    </div>
                  )}
                  {endStr && showTime && (
                    <p className="sk-event-meta w-full truncate text-center text-[11px] font-normal leading-tight sm:text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                      {formatTime(startStr)} – {formatTime(endStr)}
                    </p>
                  )}
                  {showDetails && (
                    <p className="sk-event-details w-full truncate text-center text-[10px] font-normal leading-tight sm:text-[10px]" style={{ color: "var(--color-ink-muted)", opacity: 0.7 }}>
                      {event.details}
                    </p>
                  )}
                </div>
              </div>

            );
          })}

          {/* Study blocks — hatched bands, distinct from solid events */}
          {dayBlocks.filter((b) => b.status !== "released").map((b) => {
            const top = minutesToTop(b.startMin);
            const height = Math.max(((b.endMin - b.startMin) / 60) * HOUR_HEIGHT, 28);
            const worked = b.status === "worked";
            const label = b.assignments.map((a) => a.title).join(", ") || "Study block";
            return (
              <button
                key={b.id}
                onClick={(e) => { e.stopPropagation(); setPeekBlock(b); setExpiredPick(null); }}
                className="sk-study absolute z-10 overflow-hidden rounded-lg text-left"
                style={{
                  top,
                  height,
                  left: TIME_COL + 2,
                  right: 2,
                  backgroundImage: "repeating-linear-gradient(45deg, transparent 0 6px, color-mix(in oklab, var(--color-accent) 10%, transparent) 6px 8px)",
                  backgroundColor: "var(--color-paper-2)",
                  border: "1.5px dashed var(--color-accent)",
                  opacity: worked ? 0.7 : 1,
                }}
                aria-label={`Study block ${fmtMin(b.startMin)} to ${fmtMin(b.endMin)}: ${label}`}
              >
                {height >= 32 && (
                  <p className="truncate px-2 pt-1 text-[10px] font-medium" style={{ color: "var(--color-accent)" }}>
                    {worked ? "✓ " : ""}{b.sharePublic === false ? "⊘ " : ""}{label}
                  </p>
                )}
              </button>
            );
          })}

          {/* Pick mode — every gap is a highlighted band; a transparent
              catcher turns any tap into "plan here". */}
          {pickMode && (
            <button
              aria-label="Tap a time to plan a study block"
              className="absolute inset-0 z-30 cursor-crosshair"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const tap = Math.round(HOURS[0] * 60 + ((e.clientY - rect.top) / HOUR_HEIGHT) * 60);
                // Inside a gap → start there; otherwise snap to the next gap.
                // Past the study window (or on a busy slot) the tap still
                // works — gaps only say what's free, they don't gate creation.
                const g = gaps.find((x) => tap >= x.start && tap < x.end);
                let start = tap, end = tap + 60;
                if (g) {
                  end = Math.min(tap + 60, g.end);
                  if (end - start < 15) start = g.end - 15;
                } else {
                  end = Math.min(end, 1440);
                  if (end - start < 15) start = end - 60;
                }
                if (start < 0 || end - start < 15) return;
                setPickMode(false);
                setPlanGap({ start, end });
                setPlanOpen(true);
              }}
            >
              {gaps.map((g) => (
                <span
                  key={`pick-${g.start}`}
                  className="absolute flex items-start justify-center rounded-lg border pt-1.5 text-[10px] font-semibold"
                  style={{
                    top: minutesToTop(g.start) + 2,
                    height: Math.max(((g.end - g.start) / 60) * HOUR_HEIGHT - 4, 20),
                    left: TIME_COL + 4,
                    right: 4,
                    borderColor: "var(--color-accent)",
                    backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, transparent)",
                    color: "var(--color-accent)",
                  }}
                >
                  {fmtMin(g.start)} – {fmtMin(g.end)}
                </span>
              ))}
            </button>
          )}

          {/* Ghost gap chips — free-time slots you can claim */}
          {!isPastDay && showGapChips && !pickMode && gaps.map((g) => {
            if (g.end - g.start < 45) return null;
            return (
              <button
                key={`gap-${g.start}`}
                onClick={(e) => { e.stopPropagation(); setPlanGap(g); setPlanOpen(true); }}
                className="absolute z-10 flex items-center justify-center rounded-lg text-[10px] font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{
                  top: minutesToTop(g.start) + 2,
                  height: 32,
                  left: TIME_COL + 4,
                  right: 4,
                  color: "var(--color-ink-muted)",
                  border: "1px dashed var(--color-paper-3)",
                }}
              >
                + plan · {fmtDur(g.end - g.start)} free
              </button>
            );
          })}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowLateHours((show) => !show)}
          className="flex w-full items-center justify-start gap-1 border-t py-1.5 pl-4 text-[11px] font-medium"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
        >
          {showLateHours ? (
            <>
              <ChevronUp className="h-3 w-3" />
              Hide hours after {formatHourFull(collapsedEnd)}
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" />
              Show {formatHourFull(collapsedEnd)} – 12 AM
            </>
          )}
        </button>
      </div>

      {scrapbookItems.length > 0 && (
        <section className="sk-scrapbook-items mt-6" aria-labelledby="scrapbook-items-title">
          <p id="scrapbook-items-title" className="mb-2 text-[10px] font-medium uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
            on this page
          </p>
          <div className="flex flex-wrap items-start gap-3">
            {scrapbookItems.map((item) => (
              <ScrapbookItemView key={item.id} item={item} deleting={scrapbookDeleting.has(item.id)} onDelete={deleteScrapbookItem} onOpen={(it) => { if (it.kind === "polaroid") setScrapbookLightbox(it); }} />
            ))}
          </div>
        </section>
      )}
      {scrapbookLightbox && <PolaroidLightbox item={scrapbookLightbox} onClose={() => setScrapbookLightbox(null)} />}

      {/* Empty-day state — one sentence + one action (G8) */}
      {!loading && events.length === 0 && dayBlocks.length === 0 && (
        <div
          className="mt-3 flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5"
          style={{ borderColor: "var(--color-paper-3)" }}
        >
          <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>
            Nothing scheduled yet — tap a time on the grid to add one.
          </p>
          <button
            type="button"
            onClick={() => openNewEventForm()}
            className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold"
            style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)", minHeight: 32 }}
          >
            Add an event
          </button>
        </div>
      )}

      {/* Pick mode — big X + hint */}
      {pickMode && (
        <>
          <button
            onClick={() => setPickMode(false)}
            className="fixed right-4 z-50 flex h-11 w-11 items-center justify-center rounded-full shadow-lg transition-transform [@media(hover:hover)]:hover:scale-105"
            style={{
              top: "calc(env(safe-area-inset-top, 0px) + 64px)",
              backgroundColor: "var(--color-ink)",
              color: "var(--color-paper)",
            }}
            aria-label="Cancel picking a time"
          >
            <X className="h-5 w-5" />
          </button>
          <div
            className="pointer-events-none fixed left-4 right-20 z-50 rounded-full px-4 py-2 text-xs font-medium shadow-lg backdrop-blur-md"
            style={{
              top: "calc(env(safe-area-inset-top, 0px) + 68px)",
              backgroundColor: "color-mix(in oklab, var(--color-paper) 92%, transparent)",
              color: "var(--color-ink)",
              border: "1px solid var(--color-paper-3)",
            }}
          >
            Tap a time to plan — highlighted stretches are free
          </div>
        </>
      )}

      {/* Floating action button — opens the handoff add sheet directly */}
      <button
        onClick={() => openNewEventForm()}
        className="sk-fab sk-day-fab fixed right-5 bottom-20 z-30 flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-transform [@media(hover:hover)]:hover:scale-105 lg:bottom-6"
        style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
        aria-label="Add to the page"
      >
        <Plus className="h-5 w-5" />
      </button>

      {loading && showLoading && (
        <div className="mt-4 flex items-center gap-2" role="status" aria-label="Loading calendar">
          <span className="flex gap-1" aria-hidden>
            {[0, 1, 2].map((d) => (
              <span
                key={d}
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--color-accent)", animation: `voxDot 1.2s ease-in-out ${d * 0.18}s infinite` }}
              />
            ))}
          </span>
          <span className="text-sm" style={{ color: "var(--color-ink-muted)" }}>Loading your day…</span>
          <style>{`@keyframes voxDot { 0%,100% { opacity:.25; transform:translateY(0) } 50% { opacity:1; transform:translateY(-3px) } }`}</style>
        </div>
      )}
      {error && !showAddForm && !editingEvent && (
        <p role="alert" className="mt-4 text-sm" style={{ color: "var(--color-error)" }}>{error}</p>
      )}

      {friendProfile && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/35 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={`${friendProfile.name} — friend profile`} onClick={() => setFriendProfile(null)}>
          <div ref={friendProfileRef} tabIndex={-1} className="w-full max-w-sm rounded-2xl border p-5 shadow-xl" onClick={(e) => e.stopPropagation()} style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
            <div className="flex items-center gap-3">
              {friendsList?.find((friend) => friend.id === friendProfile.id)?.hasPhoto ? (
                // eslint-disable-next-line @next/next/no-img-element -- private friend photo endpoint
                <img src={`/api/friends/${friendProfile.id}/photo?v=${Date.parse(friendsList.find((friend) => friend.id === friendProfile.id)?.updatedAt ?? "") || 0}`} alt="" className="h-12 w-12 rounded-full object-cover" />
              ) : (
                <span className="flex h-12 w-12 items-center justify-center rounded-full text-lg font-semibold" style={{ backgroundColor: "color-mix(in oklab, var(--color-warmth) 16%, transparent)", color: "var(--color-warmth)" }}>{friendProfile.name.slice(0, 1).toUpperCase()}</span>
              )}
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold" style={{ color: "var(--color-ink)" }}>{friendProfile.name}</h2>
                <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>{friendProfile.groupLabel || friendProfile.metTag || "Friend"}</p>
              </div>
            </div>
            {friendProfile.notes && <p className="mt-4 text-sm" style={{ color: "var(--color-ink-soft)" }}>{friendProfile.notes}</p>}
            {friendProfile.id ? (
              <Link href={`/friends?friend=${encodeURIComponent(friendProfile.id)}`} onClick={() => setFriendProfile(null)} className="mt-5 flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
                Open in Friends
              </Link>
            ) : (
              <p className="mt-5 text-xs" style={{ color: "var(--color-ink-muted)" }}>This friend profile is no longer available.</p>
            )}
          </div>
        </div>
      )}

      {placeProfile && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/35 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={`${placeProfile.name} — place profile`} onClick={() => setPlaceProfile(null)}>
          <div ref={placeProfileRef} tabIndex={-1} className="w-full max-w-sm rounded-2xl border p-5 shadow-xl" onClick={(e) => e.stopPropagation()} style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-full" style={{ backgroundColor: "color-mix(in oklab, var(--color-accent) 14%, transparent)", color: "var(--color-accent)" }}><MapPin className="h-5 w-5" /></span>
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold" style={{ color: "var(--color-ink)" }}>{placeProfile.name}</h2>
                <p className="truncate text-xs" style={{ color: "var(--color-ink-muted)" }}>{placeProfile.address || "Sirat place"}</p>
              </div>
            </div>
            <a href={`/myapps/sirat/index.html?q=${encodeURIComponent(placeProfile.name)}`} onClick={() => setPlaceProfile(null)} className="mt-5 flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
              See profile in Sirat
            </a>
          </div>
        </div>
      )}

      {/* Add/Edit event modal dialog */}
      {(showAddForm || editingEvent) && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center"
          onClick={requestCloseForm}
        >
          <form
            ref={formDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={editingEvent ? "Edit event" : "New event"}
            onSubmit={editingEvent ? handleUpdateEvent : handleAddEvent}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] rounded-t-2xl border p-5 sm:rounded-2xl"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", maxHeight: "90dvh", overflowY: "auto", paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}
          >
            <div className="mb-3 flex items-start justify-between">
              <div className="min-w-0">
                <div className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                  {editingEvent ? "Edit event" : "add to the page"}
                </div>
                {!editingEvent && (
                  <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    {new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={requestCloseForm}
                className="flex -mr-1 -mt-1 h-11 w-11 items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                aria-label="Close"
              >
                <X className="h-5 w-5" style={{ color: "var(--color-ink-muted)" }} />
              </button>
            </div>
            {/* Discard guard — inline confirm instead of a second overlay */}
            {confirmDiscard && (
              <div className="mb-3 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Discard this edit?</p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(false)}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    onClick={() => formDialogRef.current?.requestSubmit()}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => closeForm()}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-error, #b42318)", color: "var(--color-paper)" }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}
            {/* Stepper — adding starts at the type picker; editing lands on fields */}
            {!editingEvent && formStep === 1 ? (
              <div className="flex flex-col gap-2.5">
                <p className="text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>
                  What type of event?
                </p>
                {([
                  { kind: "event", label: "Event", desc: "Time slot on your day" },
                  { kind: "reminder", label: "Reminder", desc: "One-time nudge" },
                  classesList.length > 0 && { kind: "class", label: "New class", desc: "Recurring schedule" },
                  { kind: "goal", label: "Plan goal", desc: "Daily or long-term" },
                  { kind: "study", label: "Study", desc: "Plan a focused study session" },
                  workoutDays.length > 0 && { kind: "workout", label: "Workout", desc: "From your split" },
                  { kind: "quran", label: "Read quran", desc: "Recitation time" },
                ].filter(Boolean) as Array<{ kind: string; label: string; desc: string }>).map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => {
                      if (opt.kind === "reminder") { setNewType("reminder"); setEventKind("event"); }
                      else if (opt.kind === "event") { setNewType("block"); setEventKind("event"); }
                      else if (opt.kind === "study") {
                        setShowAddForm(false);
                        setPlanOpen(true);
                        play("open");
                        return;
                      } else {
                        setNewType("block");
                        setEventKind(opt.kind as typeof eventKind);
                        if (opt.kind === "goal") setGoalTab("daily");
                        if (opt.kind === "class") setEnableRecurrence(true);
                        if (opt.kind === "quran" && !newTitle.trim()) setNewTitle("Quran recitation");
                      }
                      setFormStep(2);
                    }}
                    className="flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", minHeight: 52 }}
                  >
                    <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>{opt.label}</span>
                    <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{opt.desc}</span>
                  </button>
                ))}
                <div className="sk-scrapbook mt-1 pt-2">
                  <p className="mb-2 text-center text-[10px] font-medium uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
                    for the scrapbook
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { kind: "note" as const, icon: "✎" },
                      { kind: "polaroid" as const, icon: "◫" },
                      { kind: "postcard" as const, icon: "✉" },
                    ]).map((tile) => (
                      <button
                        key={tile.kind}
                        type="button"
                        onClick={() => { setShowAddForm(false); setScrapbookStudio(tile.kind); play("open"); }}
                        className="sk-scrap-tile flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-medium"
                        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
                      >
                        <span className="sk-scrap-icon" aria-hidden>{tile.icon}</span>
                        {tile.kind}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
            <div className="flex flex-col gap-3">
              {/* Back to the type picker (add flow only) */}
              {!editingEvent && (
                <button
                  type="button"
                  onClick={() => setFormStep(1)}
                  className="self-start rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                  style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)", minHeight: 32 }}
                >
                  ← Back · {eventKind === "event" ? (newType === "reminder" ? "Reminder" : "Event") : eventKind === "class" ? "New class" : eventKind === "goal" ? "Plan goal" : eventKind === "quran" ? "Read quran" : eventKind}
                </button>
              )}
              {/* Title */}
              <input
                type="text"
                placeholder="What's this about?"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                autoFocus
                required
                aria-label="Event title"
                className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-[var(--color-accent)]"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)", minHeight: 44 }}
              />

              {/* Optional relationship tag — it never changes the event title
                  or type; it only adds context to the rendered card. */}
              <div className="relative" ref={tagWrapRef}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium" style={{ color: "var(--color-ink-muted)" }}>Tags</span>
                  {hangoutFriendIds.length > 0 ? (
                    <>
                      {hangoutFriendIds.map((id, index) => {
                        const name = friendsList?.find((friend) => friend.id === id)?.name || hangoutWith.split(",")[index]?.trim() || "Friend";
                        const taggedFriend = friendsList?.find((friend) => friend.id === id);
                        return (
                          <span key={id} className="inline-flex max-w-[45%] items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium" style={{ borderColor: "color-mix(in oklab, var(--color-warmth) 38%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-warmth) 12%, var(--color-paper))", color: "var(--color-warmth)" }}>
                            {taggedFriend?.hasPhoto ? (
                              // eslint-disable-next-line @next/next/no-img-element -- private friend photo endpoint
                              <img src={`/api/friends/${id}/photo?v=${Date.parse(taggedFriend.updatedAt ?? "") || 0}`} alt="" className="h-3.5 w-3.5 shrink-0 rounded-full object-cover" />
                            ) : (
                              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[8px] font-bold" style={{ backgroundColor: "color-mix(in oklab, var(--color-warmth) 22%, transparent)" }}>{name.slice(0, 1).toUpperCase()}</span>
                            )}
                            <span className="truncate">with {name}</span>
                            <button type="button" onClick={() => {
                              const next = hangoutFriendIds.filter((friendId) => friendId !== id);
                              setHangoutFriendIds(next);
                              setHangoutFriendId(next[0] || null);
                              setHangoutWith(next.map((friendId) => friendsList?.find((friend) => friend.id === friendId)?.name || "").filter(Boolean).join(", "));
                            }} className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full [@media(hover:hover)]:hover:bg-[color-mix(in_oklab,var(--color-warmth)_18%,transparent)]" aria-label={`Remove ${name}`}>
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </span>
                        );
                      })}
                      <button type="button" onClick={() => {
                        setTagMenuOpen((open) => !open);
                        if (!friendsList || friendsList.length === 0) fetch("/api/friends").then((r) => r.ok ? r.json() : null).then((d) => setFriendsList(Array.isArray(d?.friends) ? d.friends : Array.isArray(d) ? d : [])).catch(() => setFriendsList([]));
                      }} className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }} aria-label="Add another friend">
                        <Tag className="h-3 w-3" /> Add
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => {
                      setTagMenuOpen((open) => !open);
                      if (!friendsList || friendsList.length === 0) fetch("/api/friends").then((r) => r.ok ? r.json() : null).then((d) => setFriendsList(Array.isArray(d?.friends) ? d.friends : Array.isArray(d) ? d : [])).catch(() => setFriendsList([]));
                    }} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
                      <Tag className="h-3 w-3" /> Add tag
                    </button>
                  )}
                  {tagPlace && (
                    <span className="inline-flex max-w-[48%] items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium" style={{ borderColor: "color-mix(in oklab, var(--color-accent) 38%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, var(--color-paper))", color: "var(--color-accent)" }}>
                      <span className="truncate">Place · {tagPlace.name}</span>
                      <button type="button" onClick={() => setTagPlace(null)} className="flex h-4 w-4 items-center justify-center rounded-full" aria-label="Remove place tag"><X className="h-2.5 w-2.5" /></button>
                    </span>
                  )}
                </div>
                {tagMenuOpen && (
                  <div className="absolute left-8 top-8 z-20 w-[min(19rem,calc(100vw-3rem))] rounded-xl border p-2 shadow-xl" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                    <div className="mb-2 grid grid-cols-2 gap-1 border-b pb-2" style={{ borderColor: "var(--color-paper-3)" }}>
                      <button type="button" onClick={() => { setTagType("friend"); if (!friendsList || friendsList.length === 0) fetch("/api/friends").then((r) => r.ok ? r.json() : null).then((d) => setFriendsList(Array.isArray(d?.friends) ? d.friends : Array.isArray(d) ? d : [])).catch(() => setFriendsList([])); }} className="rounded-lg py-2 text-[11px] font-semibold" style={{ backgroundColor: tagType === "friend" ? "var(--color-paper-2)" : "transparent", color: tagType === "friend" ? "var(--color-warmth)" : "var(--color-ink-muted)" }}><Users className="mr-1 inline h-3 w-3" />Friend</button>
                      <button type="button" onClick={() => {
                        setTagType("place");
                        if (placeList.length === 0 && placeStatus !== "loading") {
                          setPlaceStatus("loading");
                          fetch("/data/sirat-places.json").then((r) => r.ok ? r.json() : Promise.reject(new Error(String(r.status)))).then((places) => {
                            setPlaceList((Array.isArray(places) ? places : []).filter((p) => p?.name).map((p) => ({ id: p.id || p.name, name: p.name, address: p.address || "", kind: p.kind })));
                            setPlaceStatus("ready");
                          }).catch(() => setPlaceStatus("error"));
                        }
                      }} className="rounded-lg py-2 text-[11px] font-semibold" style={{ backgroundColor: tagType === "place" ? "var(--color-paper-2)" : "transparent", color: tagType === "place" ? "var(--color-accent)" : "var(--color-ink-muted)" }}><MapPin className="mr-1 inline h-3 w-3" />Place</button>
                    </div>
                    {tagType === "place" ? (
                      <div>
                        <div className="mb-2 flex gap-1">
                          {([["E", "Eat"], ["M", "Pray"], ["D", "Hangout"]] as const).map(([kind, label]) => (
                            <button key={kind} type="button" onClick={() => setPlaceCategory(kind)} className="flex-1 rounded-lg py-1.5 text-[10px] font-semibold" style={{ backgroundColor: placeCategory === kind ? "var(--color-paper-2)" : "transparent", color: placeCategory === kind ? "var(--color-accent)" : "var(--color-ink-muted)" }}>{label}</button>
                          ))}
                        </div>
                        <div className="relative">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
                          <input value={placeSearch} onChange={(e) => setPlaceSearch(e.target.value)} placeholder="Find a Sirat place" className="w-full rounded-lg border py-2 pl-7 pr-2 text-xs outline-none" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }} />
                        </div>
                        <div className="mt-2 max-h-48 overflow-y-auto">
                          {placeList.filter((p) => (p.kind || "D") === placeCategory && `${p.name} ${p.address}`.toLowerCase().includes(placeSearch.toLowerCase())).slice(0, 120).map((place) => (
                            <button key={place.id} type="button" onClick={() => { setTagPlace(place); setTagMenuOpen(false); }} className="flex w-full flex-col rounded-lg px-2 py-2 text-left [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]" style={{ color: "var(--color-ink)" }}>
                              <span className="truncate text-xs font-medium">{place.name}</span><span className="truncate text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{place.address}</span>
                            </button>
                          ))}
                          {placeStatus === "loading" && <p className="p-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading Sirat places…</p>}
                          {placeStatus === "error" && <p className="p-2 text-xs" style={{ color: "var(--color-error)" }}>Couldn&rsquo;t load places. Tap Place to retry.</p>}
                          {placeStatus === "ready" && placeList.filter((p) => (p.kind || "D") === placeCategory && `${p.name} ${p.address}`.toLowerCase().includes(placeSearch.toLowerCase())).length === 0 && <p className="p-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>No places match.</p>}
                        </div>
                      </div>
                    ) : friendsList ? (
                      <>
                        <div className="relative mt-1">
                          <Search className="absolute left-2 top-2.5 h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
                          <input value={friendSearch} onChange={(e) => setFriendSearch(e.target.value)} placeholder="Find a friend" className="w-full rounded-lg border py-2 pl-7 pr-2 text-xs outline-none" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }} />
                        </div>
                        <div className="mt-2 max-h-48 overflow-y-auto">
                          {Object.entries(friendsList.filter((f) => f.name.toLowerCase().includes(friendSearch.toLowerCase())).reduce<Record<string, typeof friendsList>>((groups, friend) => {
                            const group = friend.groupLabel || "Other friends";
                            (groups[group] ||= []).push(friend);
                            return groups;
                          }, {})).map(([group, groupFriends]) => (
                            <div key={group}>
                              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>{group}</p>
                              {groupFriends.map((friend) => (
                                <button key={friend.id} type="button" onClick={() => {
                                  const next = hangoutFriendIds.includes(friend.id) ? hangoutFriendIds.filter((id) => id !== friend.id) : [...hangoutFriendIds, friend.id];
                                  setHangoutFriendIds(next);
                                  setHangoutFriendId(next[0] || null);
                                  setHangoutWith(next.map((id) => friendsList.find((candidate) => candidate.id === id)?.name || "").filter(Boolean).join(", "));
                                }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]" style={{ backgroundColor: hangoutFriendIds.includes(friend.id) ? "color-mix(in oklab, var(--color-warmth) 8%, transparent)" : "transparent", color: "var(--color-ink)" }}>
                                  <span className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold" style={{ backgroundColor: "color-mix(in oklab, var(--color-warmth) 16%, transparent)", color: "var(--color-warmth)" }}>{friend.name.slice(0, 1).toUpperCase()}</span>
                                  <span className="truncate">{friend.name}</span>
                                  {hangoutFriendIds.includes(friend.id) && <Check className="ml-auto h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-warmth)" }} />}
                                </button>
                              ))}
                            </div>
                          ))}
                          {friendsList.length === 0 && <p className="p-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>No friends yet. Add one in Friends.</p>}
                        </div>
                        {hangoutFriendIds.length > 0 && <button type="button" onClick={() => { setHangoutFriendId(null); setHangoutFriendIds([]); setHangoutWith(""); setTagMenuOpen(false); }} className="mt-1 w-full border-t pt-2 text-left text-[11px]" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>Remove Hangout tag</button>}
                      </>
                    ) : <p className="p-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading friends…</p>}
                  </div>
                )}
              </div>

              {/* Details — optional note shown under the title in the calendar */}
              <textarea
                placeholder={newType === "hangout" ? "What did you do?" : "Add details (optional)"}
                value={newDetails}
                onChange={(e) => setNewDetails(e.target.value)}
                aria-label="Event details"
                rows={2}
                className="w-full resize-none rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)", minHeight: 44 }}
              />


              {/* Goal / Study pickers — one-tap chips; Class picker is below */}
              {eventKind === "goal" && (
                <div>
                  {goalTab === "daily" && (
                    <div className="mb-3 flex gap-1.5">
                      <input value={dailyGoalDraft} onChange={(e) => setDailyGoalDraft(e.target.value)} placeholder="Add a daily goal…" className="min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-[11px] outline-none" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)" }} />
                      <button type="button" disabled={!dailyGoalDraft.trim()} onClick={async () => {
                        const res = await fetch("/api/goals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: dailyGoalDraft.trim(), goalType: "daily", targetDate: date }) });
                        const data = await res.json().catch(() => ({}));
                        const goal = data.goal;
                        if (res.ok && goal) {
                          setGoalsList((items) => [...items, { id: goal.id, title: goal.title, goalType: "daily", progressCurrent: 0, progressTarget: goal.progressTarget ?? 1 }]);
                          setDailyGoals((items) => [...items, { id: goal.id, title: goal.title, progressCurrent: 0, progressTarget: goal.progressTarget ?? 1 }]);
                          setDailyGoalDraft("");
                        }
                      }} className="rounded-lg px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>Add</button>
                    </div>
                  )}
                  {/* Horizon tabs — filter goals by type before picking */}
                  <div className="mb-2 flex gap-1 overflow-x-auto" style={{ scrollbarWidth: "none" }}>
                    {["daily", "week", "month", "year", "all_time", "bucket", "rules", "all"].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setGoalTab(t)}
                        className="shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors"
                        style={{
                          borderColor: goalTab === t ? "var(--color-ink)" : "var(--color-paper-3)",
                          backgroundColor: goalTab === t ? "var(--color-ink)" : "var(--color-paper)",
                          color: goalTab === t ? "var(--color-paper)" : "var(--color-ink-muted)",
                          minHeight: 28,
                        }}
                      >
                        {t === "all" ? "All" : t === "all_time" ? "All-time" : t === "week" ? "Weekly" : t === "month" ? "Monthly" : t === "year" ? "Yearly" : t === "rules" ? "Rules" : t === "daily" ? "Daily" : t}
                      </button>
                    ))}
                  </div>
                <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto">
                  {goalsList.filter((g) => (goalTab === "all" || g.goalType === goalTab) && (goalTab !== "daily" || g.targetDate === date)).map((g) => {
                    const sel = entityId === g.id;
                    return (
                      <button key={g.id} type="button"
                        onClick={() => { setEntityId(g.id); if (!newTitle.trim()) setNewTitle(g.title); }}
                        className="rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
                        style={{ borderColor: sel ? "var(--color-ink)" : "var(--color-paper-3)", backgroundColor: sel ? "var(--color-paper-2)" : "var(--color-paper)", color: "var(--color-ink)", minHeight: 36 }}
                      >
                        {g.title}
                      </button>
                    );
                  })}
                </div>
                </div>
              )}
              {eventKind === "workout" && (
                <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
                  {workoutDays.map((d) => {
                    const sel = entityId === d.id;
                    return (
                      <button key={d.id} type="button"
                        onClick={() => { setEntityId(d.id); if (!newTitle.trim()) setNewTitle(`${d.name} workout`); }}
                        className="rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
                        style={{ borderColor: sel ? "var(--color-ink)" : "var(--color-paper-3)", backgroundColor: sel ? "var(--color-paper-2)" : "var(--color-paper)", color: "var(--color-ink)", minHeight: 36 }}
                      >
                        {d.name} ({["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.weekday]})
                      </button>
                    );
                  })}
                </div>
              )}
              {eventKind === "study" && (
                <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto">
                  {pendingHw.map((h) => {
                    const sel = entityId === h.id;
                    return (
                      <button key={h.id} type="button"
                        onClick={() => { setEntityId(h.id); if (!newTitle.trim()) setNewTitle(`Study: ${h.title}`); }}
                        className="rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
                        style={{ borderColor: sel ? "var(--color-ink)" : "var(--color-paper-3)", backgroundColor: sel ? "var(--color-paper-2)" : "var(--color-paper)", color: "var(--color-ink)", minHeight: 36 }}
                      >
                        {h.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Class picker — pick one of your classes; fills title + color */}
              {eventKind === "class" && (
                <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  {classesList.map((c) => {
                    const sel = classId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setClassId(c.id);
                          if (!newTitle.trim()) setNewTitle(c.name);
                          setNewColor(c.color);
                        }}
                        className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
                        style={{
                          borderColor: sel ? "var(--color-ink)" : "var(--color-paper-3)",
                          backgroundColor: sel ? "var(--color-paper-2)" : "var(--color-paper)",
                          color: "var(--color-ink)",
                          minHeight: 36,
                        }}
                      >
                        <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                        {c.name}
                      </button>
                    );
                  })}
                </div>
                {/* Series start date — defaults to the viewed day; end date
                    lives in the Repeat section below */}
                <div>
                  <span className="mb-1 block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    Class starts
                  </span>
                  <input
                    type="date"
                    value={classStartDate || date}
                    onChange={(e) => setClassStartDate(e.target.value)}
                    className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 44 }}
                  />
                </div>
                <div>
                  <span className="mb-1 block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    Class ends
                  </span>
                  <input
                    type="date"
                    value={recurrenceEndDate}
                    onChange={(e) => setRecurrenceEndDate(e.target.value)}
                    className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 44 }}
                  />
                  <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                    The last date this recurring class should appear.
                  </p>
                </div>
                </div>
              )}

              {/* Color picker — polished grid with label and check indicator */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>
                    Color
                  </span>
                  <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                    {newColor === null ? "Auto" : EVENT_COLORS.find((c) => c.value === newColor)?.label || "Custom"}
                  </span>
                </div>
                <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-12">
                  <button
                    type="button"
                    onClick={() => setNewColor(null)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border text-[10px] font-medium transition-all"
                    style={{
                      borderColor: newColor === null ? "var(--color-ink)" : "var(--color-paper-3)",
                      backgroundColor: "var(--color-paper-2)",
                      color: "var(--color-ink-muted)",
                      transform: newColor === null ? "scale(1.1)" : "scale(1)",
                      outline: newColor === null ? "2px solid var(--color-ink)" : "none",
                      outlineOffset: "1px",
                    }}
                    aria-label="Default color (auto)"
                    title="Auto"
                  >
                    Auto
                  </button>
                  {EVENT_COLORS.map((c) => {
                    const isSelected = newColor === c.value;
                    const inUse = events.some((e) => e.color === c.value);
                    return (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setNewColor(c.value)}
                        className="relative h-8 w-8 rounded-lg transition-all"
                        style={{
                          backgroundColor: c.value,
                          transform: isSelected ? "scale(1.1)" : "scale(1)",
                          outline: isSelected ? `2px solid ${c.value}` : "none",
                          outlineOffset: "1px",
                          boxShadow: isSelected ? `0 0 0 1px var(--color-paper)` : "none",
                          opacity: inUse && !isSelected ? 0.6 : 1,
                        }}
                        aria-label={inUse ? `${c.label} (in use today)` : c.label}
                        title={inUse ? `${c.label} — in use today` : c.label}
                  >
                        {isSelected && (
                          <Check
                            className="absolute inset-0 m-auto h-4 w-4"
                            style={{
                              color: "var(--color-paper)",
                              filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.3))",
                            }}
                          />
                        )}
                        {!isSelected && inUse && (
                          <span
                            className="absolute inset-0 m-auto h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: "var(--color-paper)" }}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Time inputs — hide end time for reminders */}
              <div className="flex gap-2">
                <div className="flex-1">
                  <input
                    type="time"
                    value={newStart}
                    onChange={(e) => setNewStart(e.target.value)}
                    aria-label="Start time"
                    className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-[var(--color-accent)]"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)", minHeight: 44 }}
                  />
                </div>
                {newType !== "reminder" && (
                  <div className="flex-1">
                    <input
                      type="time"
                      value={newEnd}
                      onChange={(e) => setNewEnd(e.target.value)}
                      aria-label="End time"
                      className="w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:border-[var(--color-accent)]"
                      style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", color: "var(--color-ink)", minHeight: 44 }}
                    />
                  </div>
                )}
              </div>

              {/* Notify toggle — per-event push notification control */}
              <button
                type="button"
                onClick={() => setNewNotify(!newNotify)}
                aria-pressed={newNotify}
                className="flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm transition-colors"
                style={{
                  borderColor: newNotify ? "var(--color-accent)" : "var(--color-paper-3)",
                  backgroundColor: newNotify ? "color-mix(in oklab, var(--color-accent) 8%, transparent)" : "var(--color-paper-2)",
                }}
              >
                <span className="flex items-center gap-2" style={{ color: "var(--color-ink)" }}>
                  {newNotify ? <Bell className="h-4 w-4" style={{ color: "var(--color-accent)" }} /> : <BellOff className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />}
                  Notify 15 min before
                </span>
                <span
                  className="relative h-5 w-9 rounded-full transition-colors"
                  style={{ backgroundColor: newNotify ? "var(--color-accent)" : "var(--color-paper-3)" }}
                >
                  <span
                    className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                    style={{ transform: newNotify ? "translateX(18px)" : "translateX(2px)" }}
                  />
                </span>
              </button>

              {/* Public-view toggle — compact; hidden events get an eye-off marker */}
              <button
                type="button"
                onClick={() => setNewSharePublic(!newSharePublic)}
                aria-pressed={newSharePublic}
                className="flex items-center justify-between rounded-md px-2 py-1.5 text-xs transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                title="Show this on your shared public calendar"
              >
                <span className="flex items-center gap-1.5" style={{ color: "var(--color-ink-muted)" }}>
                  {newSharePublic
                    ? <Eye className="h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
                    : <EyeOff className="h-3.5 w-3.5" style={{ color: "var(--color-warmth)" }} />}
                  Public view
                </span>
                <span
                  className="relative h-4 w-7 rounded-full transition-colors"
                  style={{ backgroundColor: newSharePublic ? "var(--color-accent)" : "var(--color-paper-3)" }}
                >
                  <span
                    className="absolute top-0.5 h-3 w-3 rounded-full bg-white transition-transform"
                    style={{ transform: newSharePublic ? "translateX(14px)" : "translateX(2px)" }}
                  />
                </span>
              </button>

              {/* Recurrence option — only for new events, not editing */}
              {!editingEvent && (
                <div
                  className="rounded-lg border p-2.5"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
                >
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={enableRecurrence}
                      onChange={(e) => {
                        setEnableRecurrence(e.target.checked);
                        if (e.target.checked && recurrenceDays.length === 0) {
                          // Default to the current day of the week (in user's local timezone)
                          const dow = new Date(date + "T00:00:00").getDay();
                          setRecurrenceDays([dow]);
                        }
                      }}
                      className="h-4 w-4 rounded"
                      style={{ accentColor: "var(--color-accent)" }}
                    />
                    <span className="flex items-center gap-1.5 text-xs font-medium" style={{ color: "var(--color-ink)" }}>
                      <Repeat className="h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
                      Repeat
                    </span>
                  </label>

                  {enableRecurrence && (
                    <div className="mt-2.5 flex flex-col gap-2.5">
                      {/* Day-of-week picker */}
                      <div>
                        <div className="flex flex-wrap gap-1.5 justify-center">
                          {["S", "M", "T", "W", "T", "F", "S"].map((dayLabel, idx) => {
                            const isSelected = recurrenceDays.includes(idx);
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => {
                                  if (isSelected) {
                                    setRecurrenceDays(recurrenceDays.filter((d) => d !== idx));
                                  } else {
                                    setRecurrenceDays([...recurrenceDays, idx].sort((a, b) => a - b));
                                  }
                                }}
                                className="flex h-11 w-11 items-center justify-center rounded-full text-xs font-medium transition-colors"
                                style={{
                                  backgroundColor: isSelected ? "var(--color-ink)" : "var(--color-paper)",
                                  color: isSelected ? "var(--color-paper)" : "var(--color-ink-muted)",
                                  border: `1px solid ${isSelected ? "var(--color-ink)" : "var(--color-paper-3)"}`,
                                }}
                                aria-label={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][idx]}
                              >
                                {dayLabel}
                              </button>
                            );
                          })}
                        </div>
                        {recurrenceDays.length === 0 && (
                          <p className="mt-1.5 text-[11px]" style={{ color: "var(--color-error)" }}>
                            Select at least one day.
                          </p>
                        )}
                      </div>

                      {/* End date is shown beside the class start field above. */}
                      {eventKind !== "class" && (
                        <div>
                          <label className="mb-1 block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>Repeat until</label>
                          <input
                            type="date"
                            value={recurrenceEndDate}
                            onChange={(e) => setRecurrenceEndDate(e.target.value)}
                            required={enableRecurrence}
                            className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 44 }}
                          />
                        </div>
                      )}

                      {/* Summary */}
                      {recurrenceDays.length > 0 && recurrenceEndDate && (
                        <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                          Every{" "}
                          {recurrenceDays
                            .sort((a, b) => a - b)
                            .map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d])
                            .join(", ")}{" "}
                          until {formatShortDate(new Date(recurrenceEndDate + "T00:00:00"))}.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Edit-all-in-series toggle for recurring events */}
              {editingEvent && editingEvent.seriesId && (
                <>
                  <label
                    className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-xs"
                    style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
                  >
                    <input
                      type="checkbox"
                      checked={editAllInSeries}
                      onChange={(e) => setEditAllInSeries(e.target.checked)}
                      className="h-4 w-4"
                      style={{ accentColor: "var(--color-ink)" }}
                    />
                    <span style={{ color: "var(--color-ink-soft)" }}>
                      Apply changes to <strong style={{ color: "var(--color-ink)" }}>all {seriesCount != null ? `${seriesCount} ` : ""}events</strong> in this series
                    </span>
                    {/* Clickable link to view all events in series */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!showSeriesList) {
                          fetchSeriesEvents(editingEvent.seriesId!);
                        }
                        setShowSeriesList(!showSeriesList);
                      }}
                      className="ml-auto shrink-0 text-[11px] font-medium underline underline-offset-2"
                      style={{ color: "var(--color-accent)" }}
                    >
                      {showSeriesList ? "Hide list" : "View all"}
                    </button>
                  </label>

                  {/* Extend series end date — generates new occurrences */}
                  {editAllInSeries && extendEndDate && (
                    <div className="rounded-lg border px-3 py-2.5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                      <label className="mb-1.5 block text-[11px] font-medium" style={{ color: "var(--color-ink-muted)" }}>
                        Repeat until
                      </label>
                      <input
                        type="date"
                        value={extendEndDate}
                        onChange={(e) => setExtendEndDate(e.target.value)}
                        className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 44 }}
                      />
                      <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                        Set a later date to add more occurrences to this series.
                      </p>
                    </div>
                  )}

                  {/* Series events list — expandable list of all occurrences */}
                  {showSeriesList && (
                    <div
                      className="rounded-lg border p-3"
                      style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
                    >
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                        All events in this series
                      </p>
                      {loadingSeries ? (
                        <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading...</p>
                      ) : seriesEvents.length === 0 ? (
                        <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>No events found.</p>
                      ) : (
                        <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
                          {seriesEvents.map((ev) => {
                            const evDate = new Date(ev.startAt);
                            const evDateStr = localDateStrInTz(evDate, userTimezone);
                            const isCurrent = ev.id === editingEvent.id;
                            const evEnd = new Date(ev.endAt);
                            // Display fields in the user's stored timezone
                            const evDateWall = wallDateInTz(evDate, userTimezone);
                            const evEndWall = wallDateInTz(evEnd, userTimezone);
                            return (
                              <div
                                key={ev.id}
                                className="flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs"
                                style={{
                                  borderColor: isCurrent ? "var(--color-accent)" : "var(--color-paper-3)",
                                  backgroundColor: isCurrent ? "color-mix(in oklab, var(--color-accent) 6%, var(--color-paper))" : "var(--color-paper)",
                                }}
                              >
                                <span className="min-w-0 flex-1 truncate" style={{ color: "var(--color-ink)" }}>
                                  {formatWeekdayShortDate(evDateWall)}
                                  <span className="ml-1.5 tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                                    {formatTimeFromDate(evDateWall)}
                                    {ev.endAt !== ev.startAt && ` - ${formatTimeFromDate(evEndWall)}`}
                                  </span>
                                  {isCurrent && (
                                    <span className="ml-1.5 text-[10px] font-semibold" style={{ color: "var(--color-accent)" }}>
                                      (editing)
                                    </span>
                                  )}
                                </span>
                                {/* Edit this specific occurrence */}
                                {!isCurrent && (
                                  <Link
                                    href={`/calendar/day?date=${evDateStr}`}
                                    className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                                    style={{ color: "var(--color-accent)" }}
                                    onClick={() => closeForm()}
                                  >
                                    Open
                                  </Link>
                                )}
                                {/* Delete this specific occurrence */}
                                <button
                                  type="button"
                                  onClick={() => deleteSingleEvent(ev.id, evDateStr)}
                                  className="shrink-0 rounded-md p-1 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                                  style={{ color: "var(--color-error)" }}
                                  aria-label="Delete this event"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      <p className="mt-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                        Tap &ldquo;Open&rdquo; to edit a single occurrence without affecting others.
                      </p>
                    </div>
                  )}
                </>
              )}

              {/* Error message inside modal */}
              {error && (showAddForm || editingEvent) && (
                <p role="alert" className="text-xs" style={{ color: "var(--color-error)" }}>{error}</p>
              )}

              {/* Action buttons */}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={saving || (enableRecurrence && (recurrenceDays.length === 0 || !recurrenceEndDate))}
                  className="sk-primary flex-1 rounded-lg px-4 py-2.5 text-sm font-semibold transition-opacity [@media(hover:hover)]:hover:opacity-90 disabled:opacity-40"
                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)", minHeight: 44 }}
                >
                  {editingEvent ? (editAllInSeries ? "Save all" : "Save") : enableRecurrence ? "Add recurring" : "Add"}
                </button>
                {editingEvent && (
                  <button
                    type="button"
                    onClick={() => setDeleteConfirm(editingEvent)}
                    className="rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:opacity-80"
                    style={{ borderColor: "var(--color-error)", color: "var(--color-error)", minHeight: 44 }}
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
            )}
          </form>
        </div>
      )}

      {/* Delete confirmation dialog */}
      {deleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 backdrop-blur-sm"
          onClick={() => setDeleteConfirm(null)}
        >
          <div
            ref={deleteDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Delete event"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl border p-5 text-center"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
          >
            <p className="mb-1 text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              Delete event?
            </p>
            <p className="mb-4 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              &ldquo;{deleteConfirm.title}&rdquo; will be permanently removed.
              {deleteConfirm.seriesId && (
                <span className="mt-1 block" style={{ color: "var(--color-ink-muted)" }}>
                  Past events in this series will be preserved.
                </span>
              )}
            </p>
            <div className="flex flex-col gap-2">
              <button
                onClick={() => {
                  handleDeleteEvent(deleteConfirm.id);
                  setDeleteConfirm(null);
                  closeForm();
                }}
                className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold"
                style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)", minHeight: 44 }}
              >
                Delete this one
              </button>
              {deleteConfirm.seriesId && (
                <button
                  onClick={async () => {
                    try {
                      const res = await fetch("/api/events/bulk", {
                        method: "DELETE",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ seriesId: deleteConfirm.seriesId, fromDate: date }),
                      });
                      if (res.ok) {
                        const data = await res.json().catch(() => ({}));
                        invalidateApiCache("/api/events");
                        if ("caches" in window) {
                          await caches.keys().then((names) => Promise.all(names.filter((n) => n.includes("-api")).map((n) => caches.delete(n))));
                        }
                        // Purge cached occurrences on/after this date so they
                        // don't reappear offline (past ones stay cached).
                        try {
                          const db = getOfflineDB();
                          await db.events
                            .filter((e) => e.seriesId === deleteConfirm.seriesId && e._dateKey >= date)
                            .delete();
                        } catch { /* non-critical */ }
                        const refetch = await fetch(`/api/events?date=${date}`);
                        if (refetch.ok) {
                          const refreshed = await refetch.json();
                          const filtered = refreshed.filter((ev: { startAt: string }) => {
                            return localDateStrInTz(new Date(ev.startAt), userTimezone) === date;
                          });
                          setEvents(filtered);
                        }
                        setSuccessMsg(`Deleted ${data.deleted} future events. Past events preserved.`);
                        setTimeout(() => setSuccessMsg(null), 3000);
                        play("delete");
                      } else {
                        const data = await res.json().catch(() => ({}));
                        setError(data.error || "Failed to delete future events.");
                      }
                    } catch {
                      setError("Network error.");
                    }
                    setDeleteConfirm(null);
                    closeForm();
                  }}
                  className="w-full rounded-lg border px-4 py-2.5 text-sm font-medium"
                  style={{ borderColor: "var(--color-error)", color: "var(--color-error)", minHeight: 44 }}
                >
                  Delete future events{seriesCount != null ? ` (${seriesCount} events)` : ""}
                </button>
              )}
              <button
                onClick={() => setDeleteConfirm(null)}
                className="w-full rounded-lg border px-4 py-2.5 text-sm font-medium"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)", minHeight: 44 }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prayer check-in popup */}
      {checkinPopup && prayerTimes && (
        <PrayerCheckinPopup
          prayer={checkinPopup.prayer}
          prayerLabel={checkinPopup.label}
          date={date}
          timezone={userTimezone}
          madhab={userMadhab}
          timings={{
            fajr: prayerTimes.fajr,
            sunrise: prayerTimes.sunrise,
            dhuhr: prayerTimes.dhuhr,
            asr: prayerTimes.asr,
            maghrib: prayerTimes.maghrib,
            isha: prayerTimes.isha,
          }}
          existingStatus={prayerLogs.find((l) => l.prayerName === checkinPopup.prayer)?.status}
          onClose={() => setCheckinPopup(null)}
          onCheckedIn={(result) => {
            // result.date can differ from the viewed date (post-midnight Isha
            // logs to yesterday) — only repaint the grid when it matches.
            if (result.date === date) {
              setPrayerLogs((prev) => {
                const filtered = prev.filter((l) => l.prayerName !== checkinPopup.prayer);
                return [...filtered, { prayerName: checkinPopup.prayer, status: result.status, wentToMasjid: result.wentToMasjid }];
              });
            }
            // Update IndexedDB cache so the check-in persists across page navigations
            upsertPrayerLogToCache(result.date, checkinPopup.prayer, result.status, result.wentToMasjid);
            setCheckinPopup(null);
          }}
        />
      )}

      {/* Event peek — tap shows details + actions, never jumps straight to edit */}
      {peekEvent && (
        <div ref={peekEventRef} tabIndex={-1} className="fixed inset-0 z-[65] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Event">
          <button className="absolute inset-0" style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 35%, transparent)" }} onClick={() => setPeekEvent(null)} aria-label="Close" />
          <div
            className="relative w-full max-w-sm rounded-t-2xl border-t p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-2xl sm:border sm:pb-4"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-paper-3)" }}
          >
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{peekEvent.title}</p>
            <p className="mt-0.5 text-xs tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
              {formatTime(isoToLocalTime(peekEvent.startAt))} – {formatTime(isoToLocalTime(peekEvent.endAt))}
              {peekEvent.type !== "block" && ` · ${peekEvent.type}`}
            </p>
            {peekEvent.details && (
              <p className="mt-1.5 line-clamp-3 text-xs" style={{ color: "var(--color-ink-soft)" }}>{peekEvent.details}</p>
            )}
            {/* Linked event — jump to the feature it belongs to */}
            {(() => {
              const [kind, linkId] = (peekEvent.createdVia || "").split(":");
              const cta =
                kind === "class" ? { label: "Open classes", href: "/goals?tab=homework" } :
                kind === "goal" ? { label: "Open goals", href: "/goals" } :
                kind === "study" || kind === "homework" ? { label: "Open homework", href: "/goals?tab=homework" } :
                kind === "quran" ? { label: "Open Quran", href: "/quran-tester" } :
                kind === "workout" && linkId ? { label: "Start / resume workout", href: `/workout/active?day=${linkId}` } : null;
              return cta ? (
                <>
                  {kind === "goal" && linkId && (
                    <button
                      type="button"
                      onClick={() => { toggleGoalCheck(peekEvent); setPeekEvent(null); }}
                      className="mt-3 block w-full rounded-lg border px-3 py-2.5 text-center text-sm font-semibold transition-colors"
                      style={{ borderColor: "var(--color-success)", color: "var(--color-success)", minHeight: 44 }}
                    >
                      Mark complete
                    </button>
                  )}
                  <Link
                    href={cta.href}
                    onClick={() => setPeekEvent(null)}
                    className="mt-3 block rounded-lg border px-3 py-2.5 text-center text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", minHeight: 44 }}
                  >
                    {cta.label}
                  </Link>
                </>
              ) : null;
            })()}
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => { const ev = peekEvent; setPeekEvent(null); openEditForm(ev); }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 text-sm font-medium transition-opacity [@media(hover:hover)]:hover:opacity-90"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)", minHeight: 44 }}
              >
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
              <button
                onClick={() => { const ev = peekEvent; setPeekEvent(null); setDeleteConfirm(ev); }}
                className="rounded-full px-4 py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-error)", minHeight: 44 }}
                aria-label="Delete event"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Study-block peek — Edit or launch a Vox session */}
      {peekBlock && (
        <div ref={peekBlockRef} tabIndex={-1} className="fixed inset-0 z-[65] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Study block">
          <button className="absolute inset-0" style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 35%, transparent)" }} onClick={() => { setPeekBlock(null); setExpiredPick(null); }} aria-label="Close" />
          <div
            className="relative w-full max-w-sm rounded-t-2xl border-t p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-2xl sm:border sm:pb-4"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-paper-3)" }}
          >
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              {peekBlock.assignments.map((a) => a.title).join(", ") || "Study block"}
            </p>
            <p className="mt-0.5 text-xs tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
              {fmtMin(peekBlock.startMin)} – {fmtMin(peekBlock.endMin)} · {fmtDur(peekBlock.endMin - peekBlock.startMin)}
              {peekBlock.status === "worked" && " · worked ✓"}
            </p>
            <div className="mt-3 flex flex-col gap-2">
              {!isPastDay && studySession.status === "running" && studySession.blockId === peekBlock.id ? (
                <>
                  <button
                    onClick={() => {
                      setPeekBlock(null);
                      resumeSession();
                      setOverlayOpen(true);
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-sm font-medium transition-opacity [@media(hover:hover)]:hover:opacity-90"
                    style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)", minHeight: 44 }}
                  >
                    <Play className="h-4 w-4" /> {studySession.pausedAt ? "Resume paused session" : "Return to session"}
                  </button>
                  <button
                    onClick={() => {
                      const b = peekBlock;
                      setPeekBlock(null);
                      const minutes = Math.max(10, b.endMin - b.startMin);
                      beginIntake(
                        { minutes, originalMinutes: b.endMin - b.startMin, assignments: b.assignments.map((a) => ({ title: a.title, estimatedMinutes: a.estimatedMinutes ?? null, homeworkId: a.homeworkId })) },
                        b.id,
                      );
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-full border py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", minHeight: 44 }}
                  >
                    Start a new session
                  </button>
                </>
              ) : !isPastDay && (() => {
                  // Current minutes in the user's tz — the block is "expired"
                  // when its end has already passed today.
                  let nowMin: number | null = null;
                  try {
                    const t = new Date().toLocaleTimeString("en-US", { timeZone: userTimezone || undefined, hour12: false });
                    const m = t.match(/(\d+):(\d+)/);
                    nowMin = m ? (parseInt(m[1]) % 24) * 60 + parseInt(m[2]) : null;
                  } catch { /* fall back to not-expired */ }
                  return peekBlock.status === "planned" && nowMin !== null && isToday && nowMin >= peekBlock.endMin;
                })() ? (
                expiredPick ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-[11px] font-medium" style={{ color: "var(--color-ink-muted)" }}>
                      Pick a new window — or tap the calendar
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={expiredPick.from}
                        onChange={(e) => setExpiredPick({ ...expiredPick, from: e.target.value })}
                        className="flex-1 rounded-lg border px-3 py-2 text-sm"
                        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                      />
                      <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>to</span>
                      <input
                        type="time"
                        value={expiredPick.to}
                        onChange={(e) => setExpiredPick({ ...expiredPick, to: e.target.value })}
                        className="flex-1 rounded-lg border px-3 py-2 text-sm"
                        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                      />
                    </div>
                    {(() => {
                      const pm = (v: string) => { const m = v.match(/^(\d{1,2}):(\d{2})$/); return m ? parseInt(m[1]) * 60 + parseInt(m[2]) : null; };
                      const s = pm(expiredPick.from), e = pm(expiredPick.to);
                      const dur = s !== null && e !== null ? e - s : 0;
                      return dur > 0 && s !== null && e !== null ? (
                        <button
                          onClick={() => {
                            const b = peekBlock;
                            setPeekBlock(null); setExpiredPick(null);
                            // Move the block to the chosen window so "studied"
                            // and the timeline reflect when it actually ran.
                            void fetch("/api/blocks", {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ id: b.id, startMin: s, endMin: e }),
                            }).then(() => void refreshBlocks()).catch(() => {});
                            beginIntake(
                              { minutes: dur, originalMinutes: dur, assignments: b.assignments.map((a) => ({ title: a.title, estimatedMinutes: a.estimatedMinutes ?? null, homeworkId: a.homeworkId })) },
                              b.id,
                            );
                          }}
                          className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-sm font-medium transition-opacity [@media(hover:hover)]:hover:opacity-90"
                          style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)", minHeight: 44 }}
                        >
                          <Play className="h-4 w-4" /> Use {fmtMin(s)}–{fmtMin(e)} · {fmtDur(dur)}
                        </button>
                      ) : (
                        <p className="text-center text-[11px] font-medium" style={{ color: "var(--color-warmth)" }}>
                          End must be after start
                        </p>
                      );
                    })()}
                    <div className="flex gap-2">
                      <button
                        onClick={() => { const b = peekBlock; setPeekBlock(null); setExpiredPick(null); setPlanBlock(b); setPlanOpen(true); }}
                        className="flex flex-1 items-center justify-center gap-1.5 rounded-full border py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", minHeight: 44 }}
                      >
                        Pick on calendar
                      </button>
                      <button
                        onClick={() => setExpiredPick(null)}
                        className="flex items-center justify-center rounded-full border px-4 py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)", minHeight: 44 }}
                      >
                        Back
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="text-xs" style={{ color: "var(--color-warmth)" }}>
                      This block&apos;s time has passed — {fmtMin(peekBlock.startMin)}–{fmtMin(peekBlock.endMin)} already ended.
                    </p>
                    <button
                      onClick={() => {
                        let nowMin = peekBlock.endMin;
                        try {
                          const t = new Date().toLocaleTimeString("en-US", { timeZone: userTimezone || undefined, hour12: false });
                          const m = t.match(/(\d+):(\d+)/);
                          if (m) nowMin = (parseInt(m[1]) % 24) * 60 + parseInt(m[2]);
                        } catch { /* keep block end */ }
                        const s = Math.min(nowMin, 1435);
                        const e = Math.min(s + 60, 1439);
                        const pad = (n: number) => String(n).padStart(2, "0");
                        setExpiredPick({ from: `${pad(Math.floor(s / 60))}:${pad(s % 60)}`, to: `${pad(Math.floor(e / 60))}:${pad(e % 60)}` });
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-sm font-medium transition-opacity [@media(hover:hover)]:hover:opacity-90"
                      style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)", minHeight: 44 }}
                    >
                      <Play className="h-4 w-4" /> Plan my session
                    </button>
                  </>
                )
              ) : !isPastDay && (
                <button
                  onClick={() => {
                    const b = peekBlock;
                    setPeekBlock(null);
                    // Session uses the time actually left in the block — when
                    // started mid-block it plans for what remains, not the
                    // original full length.
                    let start = b.startMin;
                    if (isToday) {
                      try {
                        const t = new Date().toLocaleTimeString("en-US", { timeZone: userTimezone || undefined, hour12: false });
                        const m = t.match(/(\d+):(\d+)/);
                        if (m) start = Math.max(b.startMin, (parseInt(m[1]) % 24) * 60 + parseInt(m[2]));
                      } catch { /* fall back to block start */ }
                    }
                    const minutes = Math.max(10, b.endMin - start);
                    beginIntake(
                      { minutes, originalMinutes: b.endMin - b.startMin, assignments: b.assignments.map((a) => ({ title: a.title, estimatedMinutes: a.estimatedMinutes ?? null, homeworkId: a.homeworkId })) },
                      b.id,
                    );
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-full py-2.5 text-sm font-medium transition-opacity [@media(hover:hover)]:hover:opacity-90"
                  style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)", minHeight: 44 }}
                >
                  <Play className="h-4 w-4" /> Start studying
                </button>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => { const b = peekBlock; setPeekBlock(null); setPlanBlock(b); setPlanOpen(true); }}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-full border py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                  style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", minHeight: 44 }}
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit block
                </button>
                {isToday && peekBlock.status !== "worked" && (
                  <button
                    onClick={() => {
                      const b = peekBlock;
                      setPeekBlock(null);
                      void fetch("/api/blocks", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: b.id, status: "worked" }),
                      }).then(() => void refreshBlocks()).catch(() => {});
                    }}
                    className="flex items-center justify-center gap-1.5 rounded-full border px-4 py-2.5 text-sm font-medium transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-success)", minHeight: 44 }}
                  >
                    <Check className="h-4 w-4" /> Worked
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {scrapbookStudio && (
        <ScrapbookStudio
          kind={scrapbookStudio}
          dateLabel={formatWeekdayShortDate(new Date(`${date}T12:00:00`))}
          onClose={() => setScrapbookStudio(null)}
          onSave={saveScrapbookItem}
        />
      )}

      {/* Study-block planner sheet */}
      {planOpen && (
        <PlanBlocksSheet
          date={date}
          isToday={isToday}
          isPast={isPastDay}
          busy={busyBase}
          blocks={dayBlocks}
          onChanged={() => void refreshBlocks()}
          onClose={() => { setPlanOpen(false); setPlanGap(null); setPlanBlock(null); }}
          onPickOnCalendar={() => { setPlanOpen(false); setPickMode(true); }}
          initialGap={planGap}
          initialBlock={planBlock}
          dayStart={planDayStart}
          dayEnd={studyEndMin}
        />
      )}
    </div>
  );
}
