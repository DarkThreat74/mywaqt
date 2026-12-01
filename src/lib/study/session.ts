"use client";

/**
 * Vox study-session store — a tiny module-level store (no context needed)
 * subscribed via useSyncExternalStore. Persisted to localStorage so a running
 * session survives navigation, tab switches, and reloads — the floating bubble
 * is mounted once in the app layout and reads from here.
 */

export interface StudySegment {
  kind: "study" | "break";
  minutes: number;
  label: string; // what to work on / "Break"
  /** Set on prayer breaks — the overlay renders the salah messaging and the
   *  "I prayed" check-in instead of the normal break UI. */
  prayer?: string;
  /** Textbook pacing — a reading chunk is ONE timeslot covering `pages`
   *  pages starting at 1-based `pageStart`, paced at `minPerPage` each.
   *  The overlay derives the live "page N of M · m:ss on this page" tracker
   *  from the segment clock — no per-page segments needed. */
  pages?: number;
  pageStart?: number;
  minPerPage?: number;
}

export interface SessionPlanInput {
  minutes: number; // usable minutes (remaining in the block, capped)
  /** Full scheduled length — when minutes < this, the session started late. */
  originalMinutes?: number;
  /** Break segments between study chunks. "none" = work straight through. */
  breaks?: "auto" | "none";
  /** When the requested estimate total exceeds the block, scale every
   *  assignment proportionally instead of feeding the first and starving
   *  the rest. Set by the over-budget prompt at intake. */
  fit?: boolean;
  assignments: { title: string; estimatedMinutes?: number | null; homeworkId?: string;
    /** Paged reading — this assignment is a textbook/reading task: N pages at
     *  M minutes each. Pacing is per-assignment: a reading and an exam can
     *  share one block and only the reading gets page-tracked segments. */
    pagePace?: { pages: number; minPerPage: number } }[];
  method?: StudyMethod;
  /** User manually arranged the assignment order — keep it instead of
   *  sorting hardest-first. */
  ordered?: boolean;
  /** Legacy session-level pace (one assignment, whole block) — mapped onto
   *  assignments[0] before planning. New intake uses per-assignment pacing. */
  pagePace?: { pages: number; minPerPage: number };
}

export type StudyMethod = "auto" | "pomodoro" | "sprint" | "deep" | "ultradian" | "interleave" | "flowtime" | "textbook";

export type SessionState =
  | { status: "idle" }
  | { status: "intake"; minutes: number; originalMinutes?: number; assignments: { title: string; estimatedMinutes: number | null; homeworkId?: string }[]; blockId?: string }
  | { status: "planning" }
  | { status: "planned"; segments: StudySegment[]; titles: string[]; blockId?: string;
      /** What was asked for — kept so the preview can re-plan or go back to
       *  intake with the same inputs. */
      planInput: SessionPlanInput }
  | { status: "running"; segments: StudySegment[]; titles: string[]; startedAt: number; overlayOpen: boolean; blockId?: string;
      /** Wall-clock pause support — elapsed time excludes paused periods. */
      pausedAt: number | null; pausedMs: number;
      /** Method chosen at intake + how many times "switch it up" fired — the
       *  habits stats read these off the session history. */
      method?: StudyMethod; switches?: number;
      /** Assignment title → homeworkId — lets the recap attach real homework
       *  ids to per-subject minutes for class rollup + per-exam history. */
      hw?: Record<string, string>;
      /** Manual page progress — segIndex → pages the user tapped through,
       *  and the in-segment second when the current page started. Drives the
       *  adaptive page clock (remaining time ÷ pages left) and the on-pace /
       *  behind readout. */
      pageDone?: Record<number, number>;
      pageMark?: Record<number, number> };

const KEY = "waqt-study-session";

let state: SessionState = { status: "idle" };
const listeners = new Set<() => void>();

function emit() {
  if (state.status === "running" || state.status === "planned") {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* non-critical */ }
  } else {
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  }
  listeners.forEach((l) => l());
}

export function subscribeSession(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getSession(): SessionState {
  return state;
}

/** Rehydrate a running/planned session on app load. */
export function hydrateSession() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as SessionState;
    if (parsed.status === "running" && Array.isArray(parsed.segments) && typeof parsed.startedAt === "number") {
      state = { ...parsed, overlayOpen: false, pausedAt: parsed.pausedAt ?? null, pausedMs: parsed.pausedMs ?? 0, switches: parsed.switches ?? 0 };
      emit();
    } else if (parsed.status === "planned" && Array.isArray(parsed.segments)) {
      state = parsed;
      emit();
    }
  } catch {
    // corrupt cache — ignore
  }
}

/** Open the intake step — confirm each assignment's time + pick a method. */
export function beginIntake(input: Omit<SessionPlanInput, "method">, blockId?: string) {
  state = {
    status: "intake",
    minutes: input.minutes,
    originalMinutes: input.originalMinutes,
    assignments: input.assignments.map((a) => ({
      title: a.title,
      estimatedMinutes: a.estimatedMinutes ?? null,
      homeworkId: a.homeworkId,
    })),
    blockId,
  };
  emit();
}

/** Planning failure path — land back on the intake sheet (inputs intact)
 *  rather than silently dumping to idle and discarding what was typed. */
function backToIntake(input: Omit<SessionPlanInput, "method">, blockId?: string) {
  beginIntake(input, blockId);
}

/** Total study minutes the assignments ask for — paced rows count
 *  pages × minPerPage. */
function requestedMinutes(assignments: SessionPlanInput["assignments"]): number {
  return assignments.reduce(
    (s, a) => s + (a.pagePace ? a.pagePace.pages * a.pagePace.minPerPage : a.estimatedMinutes ?? 25),
    0,
  );
}

/** "Cut it down" path — every assignment shrinks by the same factor so the
 *  plan fits the block, instead of the first one eating the budget and the
 *  rest starving. Breaks reserve ~5 min between chunks before scaling. */
function fitToBudget(input: SessionPlanInput): SessionPlanInput {
  const need = requestedMinutes(input.assignments);
  if (!input.fit || need <= input.minutes) return input;
  const breakReserve = input.breaks === "none" ? 0 : 5 * Math.max(0, input.assignments.length - 1);
  const scale = Math.max(0.1, (input.minutes - breakReserve) / need);
  return {
    ...input,
    assignments: input.assignments.map((a) =>
      a.pagePace
        ? { ...a, pagePace: { ...a.pagePace, pages: Math.max(1, Math.floor(a.pagePace.pages * scale)) } }
        : { ...a, estimatedMinutes: Math.max(5, Math.round((a.estimatedMinutes ?? 25) * scale)) },
    ),
  };
}

/** Paged reading chunks — ≤5 pages per timeslot carrying page metadata for
 *  the in-session tracker, with a short eyes-off break between chunks.
 *  Bounded by `budget` minutes; returns the segments it could fit. */
function pagedChunks(budget: number, per: number, pages: number, title: string, allowBreak = true): StudySegment[] {
  const segs: StudySegment[] = [];
  let remaining = budget;
  let page = 0;
  while (page < pages && remaining >= per) {
    const take = Math.min(5, pages - page, Math.floor(remaining / per));
    segs.push({
      kind: "study",
      minutes: take * per,
      label: take > 1 ? `Read ${title} — pages ${page + 1}–${page + take}` : `Read ${title} — page ${page + 1}`,
      pageStart: page + 1,
      pages: take,
      minPerPage: per,
    });
    page += take;
    remaining -= take * per;
    if (allowBreak && page < pages && remaining >= per + 3) {
      segs.push({ kind: "break", minutes: 3, label: "Rest your eyes" });
      remaining -= 3;
    }
  }
  return segs;
}

/** Mixed plan — a block can hold a paged reading AND plain assignments.
 *  Paced assignments become page-tracked chunks; the rest become estimate-
 *  sized study chunks (≤35m) with short breaks between. Deterministic and
 *  on-device — an LLM can't hold a per-page clock anyway. */
function mixedPlan(minutes: number, assignments: SessionPlanInput["assignments"], breaksMode: "auto" | "none" = "auto", cap = true): StudySegment[] {
  const segs: StudySegment[] = [];
  let remaining = cap ? minutes : Number.MAX_SAFE_INTEGER;
  const rest = (m = 5, label = "Break") => {
    if (breaksMode === "none" || remaining < 10) return;
    const b = Math.min(m, remaining);
    segs.push({ kind: "break", minutes: b, label });
    remaining -= b;
  };
  for (const [ai, a] of assignments.entries()) {
    if (remaining <= 0) break;
    if (a.pagePace && a.pagePace.pages > 0) {
      const per = Math.min(10, Math.max(1, Math.round(a.pagePace.minPerPage)));
      const pages = Math.min(400, Math.max(1, Math.round(a.pagePace.pages)));
      const chunks = pagedChunks(remaining, per, pages, a.title, breaksMode !== "none");
      segs.push(...chunks);
      remaining -= chunks.reduce((s, x) => s + x.minutes, 0);
    } else {
      let need = Math.min(a.estimatedMinutes ?? 25, remaining);
      while (need > 0 && remaining > 0) {
        const chunk = Math.min(35, need, remaining);
        segs.push({ kind: "study", minutes: chunk, label: a.title });
        remaining -= chunk;
        need -= chunk;
        if (need > 0) rest();
      }
    }
    // Breaks belong between items — a trailing break is dead time.
    if (ai < assignments.length - 1) rest();
  }
  if (cap && remaining >= 10 && assignments.length > 0) {
    segs.push({ kind: "study", minutes: remaining, label: `Review ${assignments[0].title}` });
  } else if (cap && remaining > 0) {
    // A scrap of leftover time folds into the last study segment — a 2-min
    // "review" row reads as a bug, not a plan.
    const lastStudy = [...segs].reverse().find((s) => s.kind === "study");
    if (lastStudy) lastStudy.minutes += remaining;
  }
  return segs;
}

/** Ask Vox for a plan; lands in 'planned' (preview) state. */
export async function planSession(input: SessionPlanInput, blockId?: string) {
  state = { status: "planning" };
  emit();
  // Legacy session-level pace → the first assignment's pages.
  if (input.method === "textbook" && input.pagePace && !input.assignments.some((a) => a.pagePace) && input.assignments[0]) {
    input = { ...input, assignments: input.assignments.map((a, i) => i === 0 ? { ...a, pagePace: input.pagePace } : a) };
  }
  // Any paced assignment → deterministic on-device plan (an LLM can't hold
  // a per-page clock, and mixed reading + normal work must interleave by rule).
  input = fitToBudget(input);
  if (input.assignments.some((a) => a.pagePace)) {
    // "Keep it as is" → the plan may run past the block end rather than
    // starving the tail; "fit" already scaled everything down to fit.
    const segments = mixedPlan(input.minutes, input.assignments, input.breaks ?? "auto", !!input.fit);
    if (segments.length > 0) {
      state = { status: "planned", segments, titles: input.assignments.map((a) => a.title), blockId, planInput: input };
      emit();
    } else {
      backToIntake(input, blockId);
    }
    return;
  }
  try {
    // Study profile — aggregate habits so the planner can adapt: preferred
    // method, how often breaks get taken, how often the user jumps between
    // assignments. Computed locally; stays private to this device+account.
    const history = getDiscipline().history;
    const sessions = history.length;
    const profile = sessions === 0 ? undefined : {
      sessions,
      avgBreaks: history.reduce((s, e) => s + (e.breaks ?? 0), 0) / sessions,
      avgSwitches: history.reduce((s, e) => s + (e.switches ?? 0), 0) / sessions,
      finishRate: history.filter((e) => e.finished).length / sessions,
      prefMethod: topKey(history.map((e) => e.method).filter(Boolean) as string[]),
    };
    const res = await fetch("/api/study-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...input,
        profile,
        // "Keep it as is" → plan the full requested total (plus the breaks
        // between items) even past the block end; "fit" keeps the capped
        // block minutes (estimates already scaled down by fitToBudget).
        minutes: input.fit
          ? input.minutes
          : Math.max(input.minutes, requestedMinutes(input.assignments) +
              (input.breaks === "none" ? 0 : 5 * Math.max(0, input.assignments.length - 1))),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const data = await res.json().catch(() => null);
    // The user may have cancelled while the request was in flight — don't
    // resurrect a plan they already walked away from.
    if (state.status !== "planning") return;
    const segments = Array.isArray(data?.segments) ? (data.segments as StudySegment[]) : null;
    if (res.ok && segments && segments.length > 0) {
      state = {
        status: "planned",
        segments: segments.filter((s) => (s.kind === "study" || s.kind === "break") && s.minutes > 0),
        titles: input.assignments.map((a) => a.title),
        blockId,
        planInput: input,
      };
    } else {
      backToIntake(input, blockId);
      return;
    }
  } catch {
    backToIntake(input, blockId);
    return;
  }
  emit();
}

export function confirmSession() {
  if (state.status !== "planned") return;
  // Ask for notification permission at the natural moment — segment transitions
  // push an OS notification while the app is minimized/in a background tab.
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission();
    }
  } catch { /* non-critical */ }
  state = {
    status: "running",
    segments: state.segments,
    titles: state.titles,
    startedAt: Date.now(),
    overlayOpen: true,
    pausedAt: null,
    pausedMs: 0,
    method: state.planInput.method,
    switches: 0,
    blockId: state.blockId,
    hw: Object.fromEntries(
      state.planInput.assignments.filter((a) => a.homeworkId).map((a) => [a.title, a.homeworkId!]),
    ),
  };
  emit();
}

export function discardPlan() {
  state = { status: "idle" };
  emit();
}

export function endSession() {
  state = { status: "idle" };
  emit();
}

function topKey(arr: string[]): string | undefined {
  const m = new Map<string, number>();
  for (const k of arr) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** True elapsed seconds excluding paused time — the only clock math callers
 *  should use, so a paused timer never ticks forward. */
function runningElapsedSec(): number {
  if (state.status !== "running") return 0;
  const pauseMs = state.pausedMs + (state.pausedAt ? Date.now() - state.pausedAt : 0);
  return Math.max(0, Math.floor((Date.now() - state.startedAt - pauseMs) / 1000));
}

/** Freeze the session — the timer stops but the plan stays put. */
export function pauseSession() {
  if (state.status !== "running" || state.pausedAt) return;
  state = { ...state, pausedAt: Date.now() };
  emit();
}

export function resumeSession() {
  if (state.status !== "running" || !state.pausedAt) return;
  state = { ...state, pausedMs: state.pausedMs + (Date.now() - state.pausedAt), pausedAt: null };
  emit();
}

/** "I only have 10/15/20 minutes" — a single-segment sprint that skips
 *  planning entirely. Labelled by the first assignment when present. */
export function startSprint(minutes: number, label = "Focus sprint", blockId?: string, hw?: Record<string, string>) {
  state = {
    status: "running",
    segments: [{ kind: "study", minutes, label }],
    titles: [label],
    startedAt: Date.now(),
    overlayOpen: true,
    pausedAt: null,
    pausedMs: 0,
    method: "sprint",
    switches: 0,
    blockId,
    hw,
  };
  emit();
}

// ─── Focus discipline record — the consequence layer ───
// A completed session grows the streak; ending early (not finished) or
// abandoning resets it. Persisted locally, surfaced in the intake sheet.
export interface SessionEntry {
  /** Client uuid — dedupes server sync and offline outbox replays. */
  id?: string;
  date: string; minutes: number; finished: boolean; label: string; reason?: string;
  /** Study habits telemetry — feeds the planner's stats section. */
  method?: string;
  /** Break segments actually used (0.5m+), focus minutes, mid-session switches. */
  breaks?: number; focusMin?: number; switches?: number;
  /** Of `breaks`, how many were prayer breaks — "left the desk for salah". */
  salahBreaks?: number;
  /** Per-assignment minutes — `hw` carries the homeworkId for class rollup
   *  and "how long did I study for that exam" lookups. */
  subjects?: { label: string; min: number; hw?: string }[];
  /** The study block this session ran against — powers the ≥10m "studied" tag. */
  blockId?: string;
}
export interface Discipline { streak: number; completed: number; abandoned: number; history: SessionEntry[] }

const DISC_KEY = "waqt-vox-discipline";

export function getDiscipline(): Discipline {
  try {
    const d = JSON.parse(localStorage.getItem(DISC_KEY) ?? "null");
    if (d && typeof d.streak === "number") return { history: [], ...d };
  } catch { /* fresh */ }
  return { streak: 0, completed: 0, abandoned: 0, history: [] };
}

/** Record the outcome. finished=true grows the streak; false breaks it.
 *  `entry` logs the session into the local history (newest first, cap 400)
 *  and mirrors it to /api/study-history so stats follow the account, not the
 *  device. Offline: the SW outbox queues the POST automatically. */
export function recordOutcome(finished: boolean, entry?: Omit<SessionEntry, "finished">): Discipline {
  const d = getDiscipline();
  const stamped = entry ? { ...entry, id: entry.id ?? crypto.randomUUID(), finished } : null;
  const history = stamped ? [stamped, ...d.history].slice(0, 400) : d.history;
  const next = finished
    ? { streak: d.streak + 1, completed: d.completed + 1, abandoned: d.abandoned, history }
    : { streak: 0, completed: d.completed, abandoned: d.abandoned + 1, history };
  try { localStorage.setItem(DISC_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  if (stamped) {
    try {
      void fetch("/api/study-history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stamped),
      }).catch(() => { /* offline — SW outbox replays it */ });
    } catch { /* non-critical */ }
  }
  return next;
}

/** Merge server-side history into the local log (cross-device sync). Entries
 *  dedupe by id; pre-id local entries fall back to a content key so a row
 *  synced from another device can't duplicate the local copy of itself. */
export function mergeSessionHistory(rows: SessionEntry[]): SessionEntry[] {
  if (!Array.isArray(rows) || rows.length === 0) return getDiscipline().history;
  const d = getDiscipline();
  const key = (e: SessionEntry) => e.id ?? `${e.date}|${e.label}|${e.minutes}|${e.finished}`;
  const seen = new Set(d.history.map(key));
  const merged = [...d.history];
  for (const r of rows) {
    if (r && typeof r.date === "string" && !seen.has(key(r))) {
      seen.add(key(r));
      merged.push(r);
    }
  }
  merged.sort((a, b) => b.date.localeCompare(a.date));
  const next = { ...d, history: merged.slice(0, 400) };
  try { localStorage.setItem(DISC_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  return next.history;
}

/** Minutes focused today across finished sessions — the Forest-style
 *  "your forest grew" number that keeps a studier coming back. */
export function todayFocusMinutes(): number {
  const today = new Date().toDateString();
  return getDiscipline().history
    // "YYYY-MM-DD" parses as UTC midnight — in UTC− zones .toDateString()
    // lands on the previous day. Noon anchor keeps the date in local time.
    .filter((e) => e.finished && new Date(e.date + "T12:00:00").toDateString() === today)
    .reduce((s, e) => s + (e.focusMin ?? e.minutes ?? 0), 0);
}

export function runningBlockId(): string | undefined {
  return state.status === "running" ? state.blockId : undefined;
}

/** "Not finished yet" — append a short study segment and keep running.
 *  If the plan had already run out, the clock rewinds so the new segment
 *  gets its full length starting now. */
export function extendSession(minutes = 5, label = "Finish up") {
  if (state.status !== "running") return;
  const segments = [...state.segments, { kind: "study" as const, minutes, label }];
  const priorSec = segments.slice(0, -1).reduce((s, x) => s + x.minutes * 60, 0);
  const elapsedSec = Math.min(runningElapsedSec(), priorSec);
  // Preserve pause state — extending must not silently resume a session the
  // user parked. Fold the paused span into startedAt so the math stays true.
  const pauseMs = state.pausedMs + (state.pausedAt ? Date.now() - state.pausedAt : 0);
  state = { ...state, segments, startedAt: Date.now() - elapsedSec * 1000 - pauseMs };
  emit();
}

export function setOverlayOpen(open: boolean) {
  if (state.status === "running") {
    state = { ...state, overlayOpen: open };
    emit();
  }
}

/** "I need a quick break" — pauses the current study segment exactly where it
 *  is, inserts a short break, and re-queues the remaining work right after.
 *  Vigilance research: brief diversions restore focus better than pushing through. */
export function takeBreakNow(minutes = 5) {
  insertBreakNow(minutes, "Quick break");
}

/** Split the current position and insert a break. Shared by manual breaks and
 *  the forced prayer break (which is allowed even while paused — the window
 *  doesn't wait). If the current segment is already a break it is *converted*
 *  in place: label + prayer flag change and it is topped up to `minutes`. */
function insertBreakNow(minutes: number, label: string, prayer?: string) {
  if (state.status !== "running") return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  if (p.done) return;

  const segs = [...state.segments];
  const usedMin = (p.segment.minutes * 60 - p.remainingSec) / 60;

  if (p.segment.kind === "break") {
    // Convert the running break into a prayer break, topped up to `minutes`
    // of fresh time. Elapsed math is preserved — the window doesn't wait.
    segs[p.index] = { ...p.segment, minutes: usedMin + minutes, label, prayer: prayer ?? p.segment.prayer };
    state = { ...state, segments: segs };
    if (state.pausedAt) resumeSession();
    else emit();
    return;
  }

  const leftMin = p.segment.minutes - usedMin;
  const next: StudySegment[] = segs.slice(0, p.index);
  if (usedMin > 0.1) next.push({ ...p.segment, minutes: usedMin });
  next.push({ kind: "break", minutes, label, prayer });
  if (leftMin > 0.1) next.push({ ...p.segment, minutes: leftMin });
  state = { ...state, segments: [...next, ...segs.slice(p.index + 1)] };
  if (state.pausedAt) resumeSession();
  else emit();
}

/** Forced break when a prayer window is about to close — fires from the
 *  overlay's tick when the salah is unmarked and <15 min remain. */
export function prayerBreakNow(prayerName: string, minutes = 10) {
  insertBreakNow(minutes, `Pray ${prayerName} — window closing`, prayerName);
}

/** Queue a prayer break right after the current segment — used when <30 min
 *  remain and the plan has no break before the window ends. */
export function insertPrayerBreakAfterCurrent(prayerName: string, minutes = 10) {
  if (state.status !== "running") return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  if (p.done) return;
  const segs = [...state.segments];
  segs.splice(p.index + 1, 0, {
    kind: "break", minutes,
    label: `Pray ${prayerName} — window closing`, prayer: prayerName,
  });
  state = { ...state, segments: segs };
  emit();
}

/** "Done resting" — end the current break early; the next segment starts
 *  right now. Shrinks the break to the time already used so the shared
 *  elapsed-clock math just works. */
export function endBreakEarly() {
  if (state.status !== "running" || state.pausedAt) return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  if (p.done || p.segment.kind !== "break") return;
  const usedMin = (p.segment.minutes * 60 - p.remainingSec) / 60;
  const segs = [...state.segments];
  segs[p.index] = { ...p.segment, minutes: usedMin };
  state = { ...state, segments: segs };
  emit();
}

/** "I've lost interest" — jump straight to the next STUDY segment (skipping
 *  any queued break — switching means you want to work, not rest) and park
 *  the leftover minutes right after it so the skipped work comes back
 *  promptly instead of getting buried at the end of the plan. */
export function switchFocus() {
  if (state.status !== "running" || state.pausedAt) return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  if (p.done || p.segment.kind !== "study") return;

  const segs = [...state.segments];
  const usedMin = (p.segment.minutes * 60 - p.remainingSec) / 60;
  const leftMin = p.segment.minutes - usedMin;
  const next: StudySegment[] = segs.slice(0, p.index);
  if (usedMin > 0.1) next.push({ ...p.segment, minutes: usedMin });

  const rest = segs.slice(p.index + 1);
  const nextStudyIdx = rest.findIndex((s) => s.kind === "study");
  // Pull the next study segment forward so the switch lands on work.
  const after = nextStudyIdx === -1 ? rest : [rest[nextStudyIdx], ...rest.filter((_, i) => i !== nextStudyIdx)];
  if (leftMin > 0.5) {
    // Re-queue the abandoned remainder after the LAST remaining study block,
    // not right after the next one — parking it at position 1 made switches
    // ping-pong between two items while the rest never surfaced. Stripping
    // prior "(finish)" tags stops the label accumulating on repeat switches.
    const label = p.segment.label.replace(/( \(finish\))+$/, "");
    const lastStudy = after.reduce((last, s, i) => (s.kind === "study" ? i : last), -1);
    after.splice(lastStudy + 1, 0, { ...p.segment, minutes: leftMin, label: `${label} (finish)` });
  }
  next.push(...after);
  state = { ...state, segments: next, switches: (state.switches ?? 0) + 1 };
  emit();
}

/** "Switch it up" chooser — jump to a specific upcoming study segment rather
 *  than the next one. Same mechanics as switchFocus: the current block is
 *  truncated at now and its leftover minutes are re-queued after the last
 *  remaining study block so the skipped work comes back. */
export function switchFocusTo(targetIndex: number) {
  if (state.status !== "running" || state.pausedAt) return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  if (p.done || p.segment.kind !== "study") return;

  const segs = [...state.segments];
  const usedMin = (p.segment.minutes * 60 - p.remainingSec) / 60;
  const leftMin = p.segment.minutes - usedMin;
  const next: StudySegment[] = segs.slice(0, p.index);
  if (usedMin > 0.1) next.push({ ...p.segment, minutes: usedMin });

  const rest = segs.slice(p.index + 1);
  const targetRestIdx = targetIndex - (p.index + 1);
  if (targetRestIdx < 0 || targetRestIdx >= rest.length || rest[targetRestIdx].kind !== "study") return;
  const after = [rest[targetRestIdx], ...rest.filter((_, i) => i !== targetRestIdx)];
  if (leftMin > 0.5) {
    const label = p.segment.label.replace(/( \(finish\))+$/, "");
    const lastStudy = after.reduce((last, s, i) => (s.kind === "study" ? i : last), -1);
    after.splice(lastStudy + 1, 0, { ...p.segment, minutes: leftMin, label: `${label} (finish)` });
  }
  next.push(...after);
  state = { ...state, segments: next, switches: (state.switches ?? 0) + 1 };
  emit();
}

/** "Finished this assignment" — the work is done, not abandoned. Truncates the
 *  current study segment at now, drops its queued "(finish)" remainder, and
 *  lands on whatever comes next (next study item, or the end). Unlike
 *  switchFocus, leftover minutes are NOT re-queued — the user said it's done. */
export function finishAssignment() {
  if (state.status !== "running" || state.pausedAt) return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  if (p.done || p.segment.kind !== "study") return;

  const base = p.segment.label.replace(/( \(finish\))+$/, "");
  const usedMin = (p.segment.minutes * 60 - p.remainingSec) / 60;
  const next: StudySegment[] = state.segments.slice(0, p.index);
  if (usedMin > 0.1) next.push({ ...p.segment, minutes: usedMin });
  // Drop any queued remainder of the same task — finishing removes it all.
  next.push(...state.segments.slice(p.index + 1).filter(
    (s) => !(s.kind === "study" && s.label.replace(/( \(finish\))+$/, "") === base),
  ));
  state = { ...state, segments: next };
  emit();
}

/** "Next page" / "back a page" — records actual page progress inside the
 *  current paged segment. The mark re-anchors the page clock: each page's
 *  budget is (chunk time left ÷ pages left), so finishing early banks time
 *  and falling behind genuinely tightens the next page. */
export function bumpPage(delta: 1 | -1) {
  if (state.status !== "running") return;
  const elapsedSec = runningElapsedSec();
  const p = segmentAt(state.segments, elapsedSec);
  const seg = p.segment;
  if (p.done || !seg.pages || !seg.minPerPage) return;
  const elapsedInSeg = seg.minutes * 60 - p.remainingSec;
  const done = Math.min(seg.pages, Math.max(0, (state.pageDone?.[p.index] ?? 0) + delta));
  if (delta === 1 && done === seg.pages) {
    // Tapped through the last page — close the timeslot at the actual time
    // used and roll straight into the next segment. Banked minutes stay
    // banked: the session ends early rather than idling a dead clock.
    const next = state.segments.slice();
    next[p.index] = { ...seg, minutes: Math.max(0.1, elapsedInSeg / 60) };
    state = { ...state, segments: next, pageDone: { ...state.pageDone, [p.index]: done } };
    emit();
    return;
  }
  state = {
    ...state,
    pageDone: { ...state.pageDone, [p.index]: done },
    pageMark: { ...state.pageMark, [p.index]: Math.max(0, Math.min(elapsedInSeg, seg.minutes * 60)) },
  };
  emit();
}

/** Elapsed seconds since the session started — call inside a ticking component. */
export function sessionElapsed(now: number): number {
  if (state.status !== "running") return 0;
  const pauseMs = state.pausedMs + (state.pausedAt ? now - state.pausedAt : 0);
  return Math.max(0, Math.floor((now - state.startedAt - pauseMs) / 1000));
}

export interface SegmentProgress {
  index: number;
  segment: StudySegment;
  remainingSec: number;   // seconds left in current segment
  done: boolean;          // all segments complete
}

export function segmentAt(segments: StudySegment[], elapsedSec: number): SegmentProgress {
  if (segments.length === 0) {
    return { index: 0, segment: { kind: "break", minutes: 0, label: "" }, remainingSec: 0, done: true };
  }
  let acc = 0;
  for (let i = 0; i < segments.length; i++) {
    const segSec = segments[i].minutes * 60;
    if (elapsedSec < acc + segSec) {
      return { index: i, segment: segments[i], remainingSec: Math.ceil(acc + segSec - elapsedSec), done: false };
    }
    acc += segSec;
  }
  return { index: segments.length - 1, segment: segments[segments.length - 1], remainingSec: 0, done: true };
}
