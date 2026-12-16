"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Calendar,
  Target,
  BookOpen,
  CheckCircle2,
  X,
} from "lucide-react";
import type { Goal, Homework, Class, Habit, HabitLog, Chore } from "@/lib/db/schema";
import { getOfflineDB } from "@/lib/offline/db";
import {
  syncGoalsToCache,
  syncHomeworkToCache,
  syncClassesToCache,
  syncHabitsToCache,
  syncHabitLogsToCache,
} from "@/lib/offline/cache-writers";
import GoalsTab, { type GoalHorizon } from "./tabs/GoalsTab";
import HomeworkTab from "./tabs/HomeworkTab";
import HabitsTab from "./tabs/HabitsTab";
import TodayTab from "./tabs/TodayTab";
import DoneTab from "./tabs/DoneTab";

export type TabId = "today" | "goals" | "homework" | "done" | "habits"; // "habits" kept for legacy hash redirects → goals#habits

interface TabDef {
  id: TabId;
  label: string;
  icon: typeof Target;
}

const TABS: TabDef[] = [
  { id: "today", label: "Today", icon: Calendar },
  { id: "goals", label: "Goals", icon: Target },
  { id: "homework", label: "Homework", icon: BookOpen },
  { id: "done", label: "Done", icon: CheckCircle2 },
];

// Refresh cooldown lives at module scope — a ref dies on every remount, so
// each tab switch was refetching all six endpoints despite the 60s guard.
let lastRefreshAt = 0;

const GOAL_HORIZONS: { key: GoalHorizon; label: string }[] = [
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "year", label: "Year" },
  { key: "bucket", label: "Bucket list" },
  { key: "habits", label: "Habits" },
  { key: "all_time", label: "Deadlines" },
  { key: "rules", label: "Rules" },
];

// Old hash/bookmark values → current tabs.
const LEGACY_TAB: Record<string, TabId> = {
  "long-term": "goals",
  "short-term": "goals",
  notes: "today",
  backlog: "today",
  chores: "goals",
  habits: "goals",
};

function resolveHash(hash: string): TabId {
  if (TABS.some((t) => t.id === hash)) return hash as TabId;
  return LEGACY_TAB[hash] ?? "today";
}

function resolveTabParam(value: string | null): TabId {
  return value && TABS.some((t) => t.id === value) ? (value as TabId) : "today";
}

function resolveHorizonParam(value: string | null): GoalHorizon {
  return value && GOAL_HORIZONS.some((x) => x.key === value) ? (value as GoalHorizon) : "week";
}

function resolveHomeworkSort(value: string | null): "soonest" | "latest" | "type" {
  return value === "latest" || value === "type" || value === "soonest" ? value : "soonest";
}

export default function GoalsPageClient({
  initialGoals,
  initialHomework,
  initialClasses,
  initialHabits,
  initialHabitLogs,
  initialChores,
  loadFailed = false,
  initialTabParam = null,
  initialHorizonParam = null,
  initialHomeworkSortParam = null,
  initialHomeworkKindParam = null,
  serverLoadedAt,
}: {
  initialGoals: Goal[];
  initialHomework: Homework[];
  initialClasses: Class[];
  initialHabits: Habit[];
  initialHabitLogs: HabitLog[];
  initialChores: Chore[];
  /** Server-side fetch failed — the empty lists below are missing data, not real empties. */
  loadFailed?: boolean;
  initialTabParam?: string | null;
  initialHorizonParam?: string | null;
  initialHomeworkSortParam?: string | null;
  initialHomeworkKindParam?: string | null;
  /** Render timestamp embedded in this HTML/RSC payload. The SW can serve the
   * payload later; its age — not mount alone — decides whether to revalidate. */
  serverLoadedAt: number;
}) {
  const [activeTab, setActiveTab] = useState<TabId>(() => resolveTabParam(initialTabParam));
  const [goalHorizon, setGoalHorizon] = useState<GoalHorizon>(() => resolveHorizonParam(initialHorizonParam));
  const [goals, setGoals] = useState<Goal[]>(initialGoals);
  const [homework, setHomework] = useState<Homework[]>(initialHomework);
  const [classes, setClasses] = useState<Class[]>(initialClasses);
  const [habits, setHabits] = useState<Habit[]>(initialHabits);
  const [habitLogs, setHabitLogs] = useState<HabitLog[]>(initialHabitLogs);
  const [chores, setChores] = useState<Chore[]>(initialChores);
  const [mountNow] = useState(() => Date.now());
  // Server fetch partially failed — banner stays up until a successful
  // refresh proves the lists are whole again (or the user dismisses it).
  const [loadBanner, setLoadBanner] = useState(loadFailed);
  // Ambient nudge on the Habits tab chip (chores live under Habits) — a chore
  // ≥80% through its interval, never done, or due on a scheduled weekday today.
  const choresDue = chores.some((c) => {
    if (c.weekdays && c.weekdays.length > 0) {
      const now = new Date(mountNow);
      for (let back = 0; back < 7; back++) {
        if (c.weekdays.includes((now.getDay() - back + 7) % 7)) {
          const sched = new Date(now);
          sched.setDate(now.getDate() - back);
          sched.setHours(0, 0, 0, 0);
          return !c.lastDoneAt || new Date(c.lastDoneAt).getTime() < sched.getTime();
        }
      }
      return false;
    }
    return !c.lastDoneAt ||
      (mountNow - new Date(c.lastDoneAt).getTime()) / 86400000 >= c.frequencyDays * 0.8;
  });

  // Legacy #tab links are applied after hydration. Hashes never reach the
  // server, so making them initial state produces the #418 mismatch: server
  // paints Today while the first client render paints another tab.
  useEffect(() => {
    const applyHash = () => {
      const hash = window.location.hash.slice(1);
      if (!hash) return;
      setActiveTab(resolveHash(hash));
      if (hash === "habits") setGoalHorizon("habits");
    };
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, []);

  // Canonical tab state lives in the query string, which the server can see —
  // deep links paint the right tab on the first frame instead of hydrating the
  // wrong one and regenerating the tree.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (activeTab === "today") params.delete("tab");
    else params.set("tab", activeTab);
    if (activeTab === "goals" && goalHorizon !== "week") params.set("h", goalHorizon);
    else params.delete("h");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [activeTab, goalHorizon]);

  // ── Cache initial data in IndexedDB for offline use ──
  useEffect(() => {
    try {
      const db = getOfflineDB();
      if (initialGoals.length > 0) {
        db.goals.clear().then(() =>
          db.goals.bulkPut(initialGoals.map((g) => ({
            id: g.id, userId: g.userId, parentId: g.parentId, title: g.title,
            description: g.description, status: g.status, sortOrder: g.sortOrder,
            color: g.color, goalType: g.goalType, targetDate: g.targetDate,
            progressCurrent: g.progressCurrent, progressTarget: g.progressTarget,
            tags: g.tags, sessionsTarget: g.sessionsTarget, checklist: g.checklist,
            hiddenFromToday: g.hiddenFromToday, homeworkId: g.homeworkId,
            createdAt: g.createdAt.toISOString(), updatedAt: g.updatedAt.toISOString(),
            completedAt: g.completedAt ? g.completedAt.toISOString() : null,
            _cachedAt: Date.now(),
          })))
        ).catch(() => {});
      }
      if (initialHomework.length > 0) {
        db.homework.clear().then(() =>
          db.homework.bulkPut(initialHomework.map((h) => ({
            id: h.id, title: h.title, description: h.description, classId: h.classId,
            dueDate: h.dueDate, dueTime: h.dueTime, priority: h.priority, status: h.status,
            kind: h.kind, plannedDate: h.plannedDate, plannedStartTime: h.plannedStartTime,
            plannedEndTime: h.plannedEndTime, estimatedMinutes: h.estimatedMinutes,
            plannedEventId: h.plannedEventId,
            seriesId: h.seriesId,
            subtasks: (h as { subtasks?: { id: string; title: string; done: boolean }[] }).subtasks,
            completedAt: h.completedAt ? h.completedAt.toISOString() : null,
            _cachedAt: Date.now(),
          })))
        ).catch(() => {});
      }
      if (initialClasses.length > 0) {
        db.classes.clear().then(() =>
          db.classes.bulkPut(initialClasses.map((c) => ({
            id: c.id, name: c.name, color: c.color, archived: c.archived, sortOrder: c.sortOrder,
            _cachedAt: Date.now(),
          })))
        ).catch(() => {});
      }
      if (initialHabits.length > 0) {
        db.habits.clear().then(() =>
          db.habits.bulkPut(initialHabits.map((h) => ({
            id: h.id, name: h.name, description: h.description, frequency: h.frequency,
            timeOfDay: h.timeOfDay, reminderTime: h.reminderTime,
            color: h.color, targetCount: h.targetCount, archived: h.archived, sortOrder: h.sortOrder,
            _cachedAt: Date.now(),
          })))
        ).catch(() => {});
      }
      if (initialHabitLogs.length > 0) {
        db.habitLogs.clear().then(() =>
          db.habitLogs.bulkPut(initialHabitLogs.map((l) => ({
            id: l.id, habitId: l.habitId, date: l.date, count: l.count, _cachedAt: Date.now(),
          })))
        ).catch(() => {});
      }
    } catch {
      // non-critical
    }
  }, [initialGoals, initialHomework, initialClasses, initialHabits, initialHabitLogs]);

  // ── Offline-first: when the (possibly stale-cache) page shell shipped empty
  // props, rehydrate from IndexedDB so the page isn't blank on dead networks.
  // Skip when online — refreshAll() would race and lose to a late Dexie read.
  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.onLine) return;
    if (
      initialGoals.length > 0 || initialHomework.length > 0 ||
      initialClasses.length > 0 || initialHabits.length > 0 ||
      initialHabitLogs.length > 0
    ) return;
    let cancelled = false;
    (async () => {
      try {
        const db = getOfflineDB();
        const [g, hw, cls, hab, logs] = await Promise.all([
          db.goals.toArray(), db.homework.toArray(), db.classes.toArray(),
          db.habits.toArray(), db.habitLogs.toArray(),
        ]);
        if (cancelled) return;
        if (g.length > 0) setGoals(g.map((r) => ({
          ...r,
          createdAt: new Date(r.createdAt),
          updatedAt: new Date(r.updatedAt),
          completedAt: r.completedAt ? new Date(r.completedAt) : null,
        } as unknown as Goal)));
        if (hw.length > 0) setHomework(hw.map((r) => ({
          ...r,
          // Dexie stores notified* as ISO strings — HomeworkTab calls
          // .toISOString() on them, so they must be real Dates here.
          completedAt: r.completedAt ? new Date(r.completedAt) : null,
          notified3dAt: r.notified3dAt ? new Date(r.notified3dAt) : null,
          notified1dAt: r.notified1dAt ? new Date(r.notified1dAt) : null,
          notifiedMorningAt: r.notifiedMorningAt ? new Date(r.notifiedMorningAt) : null,
        } as unknown as Homework)));
        if (cls.length > 0) setClasses(cls.map((r) => ({
          id: r.id, name: r.name, color: r.color, archived: r.archived,
          sortOrder: r.sortOrder ?? 0,
        } as Class)));
        if (hab.length > 0) setHabits(hab as unknown as Habit[]);
        if (logs.length > 0) setHabitLogs(logs as unknown as HabitLog[]);
      } catch {
        // IndexedDB unavailable — the API refresh below still runs
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshAll = useCallback(async () => {
    // Focus/mount can fire back-to-back — one fetch pass per 60s is plenty.
    // Module-level so the cooldown survives tab-switch remounts.
    if (Date.now() - lastRefreshAt < 60_000) return;
    lastRefreshAt = Date.now();
    const [goalsRes, hwRes, clsRes, habitsRes, logsRes, choresRes] = await Promise.all([
      fetch("/api/goals", { cache: "no-store" }).catch(() => null),
      fetch("/api/homework", { cache: "no-store" }).catch(() => null),
      fetch("/api/classes", { cache: "no-store" }).catch(() => null),
      fetch("/api/habits", { cache: "no-store" }).catch(() => null),
      fetch("/api/habit-logs", { cache: "no-store" }).catch(() => null),
      fetch("/api/chores", { cache: "no-store" }).catch(() => null),
    ]);
    if (goalsRes?.ok) { const d = await goalsRes.json(); if (d.goals) { setGoals(d.goals); syncGoalsToCache(d.goals); } }
    if (hwRes?.ok) { const d = await hwRes.json(); if (Array.isArray(d)) { setHomework(d); syncHomeworkToCache(d); } }
    if (clsRes?.ok) { const d = await clsRes.json(); if (Array.isArray(d)) { setClasses(d); syncClassesToCache(d); } }
    if (habitsRes?.ok) { const d = await habitsRes.json(); if (Array.isArray(d)) { setHabits(d); syncHabitsToCache(d); } }
    if (logsRes?.ok) { const d = await logsRes.json(); if (Array.isArray(d)) { setHabitLogs(d); syncHabitLogsToCache(d); } }
    if (choresRes?.ok) { const d = await choresRes.json(); if (Array.isArray(d)) setChores(d); }
    const responses = [goalsRes, hwRes, clsRes, habitsRes, logsRes, choresRes];
    if (responses.every((r) => r?.ok)) {
      setLoadBanner(false);
    } else if (responses.some((r) => r && !r.ok) || (typeof navigator !== "undefined" && navigator.onLine)) {
      // HTTP 4xx/5xx are server failures, never offline states. A network
      // failure while the browser still reports online is unknown too —
      // surface it rather than letting stale data masquerade as current.
      setLoadBanner(true);
    }
  }, []);

  // ── Listen for SW sync events to refetch all data ──
  useEffect(() => {
    function onSynced() { refreshAll(); }
    // Refocus also revalidates — picks up changes made on other devices.
    function onVisible() { if (document.visibilityState === "visible") refreshAll(); }
    window.addEventListener("waqt:events-synced", onSynced);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("waqt:events-synced", onSynced);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshAll]);

  // ── Revalidate only when this payload itself is stale ──
  // A fresh network/RSC render already queried the database once; refetching
  // six endpoints on mount duplicated the whole page load. SW-cached HTML
  // carries its original serverLoadedAt, so staleness is still detected.
  useEffect(() => {
    const t = setTimeout(() => {
      if (typeof navigator !== "undefined" && navigator.onLine &&
          (loadFailed || Date.now() - serverLoadedAt > 60_000)) {
        void refreshAll();
      }
    }, 0);
    return () => clearTimeout(t);
  }, [refreshAll, serverLoadedAt, loadFailed]);

  // ── Tab bar (scrollable on mobile) ──

  return (
    <div className="flex min-h-dvh flex-col" style={{ backgroundColor: "var(--color-paper)" }}>
      <p aria-hidden="true" className="sk-title sk-art-pencil sk-only hidden pt-5 text-xl font-semibold tracking-tight">planner</p>
      {/* ── Tab bar ── */}
      <div
        className="sticky top-0 z-30 border-b lg:top-0"
        style={{
          borderColor: "var(--color-paper-3)",
          // Flat + opaque — glassmorphism over scrolling content was flagged
          // in the craft audit (blur + translucency reads as slop here).
          backgroundColor: "var(--color-paper)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        {/* Desktop: full tab bar */}
        <div className="hidden lg:flex">
          <div className="sk-segment mx-auto flex w-full max-w-4xl items-center gap-1 px-4 py-2">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  aria-pressed={isActive}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
                  style={{
                    backgroundColor: isActive ? "var(--color-paper-2)" : "transparent",
                    color: isActive ? "var(--color-ink)" : "var(--color-ink-muted)",
                  }}
                >
                  <span className="relative">
                    <Icon className="h-4 w-4" />
                    {tab.id === "goals" && choresDue && (
                      <span
                        className="absolute -right-1 -top-1 h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--color-warmth)" }}
                        aria-label="Chores due"
                      />
                    )}
                  </span>
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile: horizontal scrollable tab bar */}
        <div className="lg:hidden">
          <div className="sk-segment flex items-center gap-1 overflow-x-auto px-3 py-2" style={{ scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}>
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  aria-pressed={isActive}
                  className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: isActive ? "var(--color-ink)" : "var(--color-paper-2)",
                    color: isActive ? "var(--color-paper)" : "var(--color-ink-muted)",
                  }}
                >
                  <span className="relative">
                    <Icon className="h-3.5 w-3.5" />
                    {tab.id === "goals" && choresDue && (
                      <span
                        className="absolute -right-1 -top-1 h-2 w-2 rounded-full"
                        style={{ backgroundColor: "var(--color-warmth)" }}
                        aria-label="Chores due"
                      />
                    )}
                  </span>
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Tab content ── */}
      <div className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-8">
        {loadBanner && (
          <div
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5"
            role="alert"
            style={{ borderColor: "var(--color-warmth)", backgroundColor: "var(--color-warmth-faint)", color: "var(--color-ink)" }}
          >
            <p className="text-sm">
              Some of your planner data didn&apos;t load — the lists below may be incomplete.
            </p>
            <div className="flex shrink-0 items-center gap-1">
              <button
                onClick={() => { lastRefreshAt = 0; void refreshAll(); }}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                Retry
              </button>
              <button
                onClick={() => setLoadBanner(false)}
                className="rounded-lg px-2 py-1.5 text-xs font-medium"
                style={{ color: "var(--color-ink-muted)" }}
                aria-label="Dismiss"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        {activeTab === "today" && (
          <TodayTab goals={goals} setGoals={setGoals} homework={homework} classes={classes} habits={habits} habitLogs={habitLogs} setHabitLogs={setHabitLogs} onNavigate={(t) => {
            // "goals:all_time" deep-links the Goals tab at the all-time horizon
            // (Life milestones on Today opens the milestones, not this week).
            if (t === "goals:all_time") { setGoalHorizon("all_time"); setActiveTab("goals"); }
            else if (t === "goals:year") { setGoalHorizon("year"); setActiveTab("goals"); }
            else setActiveTab(t as TabId);
          }} />
        )}
        {activeTab === "goals" && (
          <div className="flex flex-col gap-4">
            {/* Horizon chips — week / month / year / all-time / rules */}
            <div className="sk-segment flex gap-1 overflow-x-auto rounded-xl border p-1" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)", scrollbarWidth: "none" }}>
              {GOAL_HORIZONS.map((h) => (
                <button
                  key={h.key}
                  onClick={() => setGoalHorizon(h.key)}
                  aria-pressed={goalHorizon === h.key}
                  className="min-h-10 flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: goalHorizon === h.key ? "var(--color-paper)" : "transparent",
                    color: goalHorizon === h.key ? "var(--color-ink)" : "var(--color-ink-muted)",
                  }}
                >
                  {h.label}
                </button>
              ))}
            </div>
            {goalHorizon === "habits" ? (
              <HabitsTab habits={habits} setHabits={setHabits} habitLogs={habitLogs} setHabitLogs={setHabitLogs} chores={chores} setChores={setChores} />
            ) : (
              <GoalsTab goals={goals} setGoals={setGoals} goalType={goalHorizon} />
            )}
          </div>
        )}
        {activeTab === "homework" && (
          <HomeworkTab
            homework={homework}
            classes={classes}
            onHomeworkChange={setHomework}
            initialSort={resolveHomeworkSort(initialHomeworkSortParam)}
            initialKind={initialHomeworkKindParam}
          />
        )}
        {activeTab === "habits" && (
          // Legacy hash: #habits lands here before redirect — show habits under goals
          <HabitsTab habits={habits} setHabits={setHabits} habitLogs={habitLogs} setHabitLogs={setHabitLogs} chores={chores} setChores={setChores} />
        )}
        {activeTab === "done" && (
          <DoneTab goals={goals} homework={homework} setGoals={setGoals} setHomework={setHomework} classes={classes} />
        )}
      </div>
    </div>
  );
}
