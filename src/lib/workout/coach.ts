// The coaching engine — learns the athlete's behavioral patterns from their
// logged history and turns them into specific, prioritized coaching.
//
// What it learns (all from existing rows — no new schema):
//   rhythm   — which weekdays you actually train, at what time, how consistently
//   affinity — which exercises you gravitate to inside each movement family,
//              recency-weighted, plus staples you've quietly abandoned
//   shape    — how your sessions are built: duration, exercises, sets-per-muscle
//
// What it never does: fabricate. Every insight cites the data it came from,
// and pattern detection needs a minimum of evidence before it speaks.
// A coach that guesses wrong once loses the athlete; silence is better.

export interface CoachSessionRow {
  sessionId: string;
  startedAt: Date;
  endedAt: Date | null;
  dayName?: string | null;
}

export interface CoachSetRow {
  sessionId: string;
  slug: string;
  done: boolean | null;
  weight: string | null;
  reps: number | null;
  rir: number | null;
  variation: string | null;
  setType: string | null;
}

export interface CoachInsight {
  /** stable key so the client can dismiss/remember */
  key: string;
  /** lower = shown first. 0-29 attention, 30-59 guidance, 60+ encouragement */
  priority: number;
  kind: "rhythm" | "affinity" | "rotation" | "shape" | "consistency" | "pattern";
  title: string;
  body: string;
  /** evidence behind the claim — the coach always shows its work */
  evidence: string;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// ─── Rhythm learning ────────────────────────────────────────────────────────
export interface RhythmModel {
  /** weekday index → share of sessions (0-1) over the window */
  dayShare: number[];
  /** weekdays that count as "your training days" — share >= 1.5x uniform */
  trainingDays: number[];
  /** median start hour (local), null when too sparse */
  medianHour: number | null;
  /** interquartile width of start hours — small = consistent creature of habit */
  hourSpreadH: number | null;
  sessionsPerWeek: number;
  weeksObserved: number;
  /** days since the most recent session */
  daysSinceLast: number;
  /** is today (local weekday) one of the usual training days? */
  todayIsTrainingDay: boolean;
  /** longest gap between sessions in the window, days */
  longestGapDays: number;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function learnRhythm(sessions: CoachSessionRow[], nowMs: number, windowWeeks = 12): RhythmModel | null {
  const cutoff = nowMs - windowWeeks * 7 * 86400000;
  const recent = sessions.filter((s) => s.startedAt.getTime() >= cutoff && s.startedAt.getTime() <= nowMs + 3600000);
  if (recent.length < 4) return null;
  const dayCount = [0, 0, 0, 0, 0, 0, 0];
  const hours: number[] = [];
  for (const s of recent) {
    dayCount[s.startedAt.getDay()] += 1;
    hours.push(s.startedAt.getHours() + s.startedAt.getMinutes() / 60);
  }
  const total = recent.length;
  const dayShare = dayCount.map((c) => c / total);
  const uniform = 1 / 7;
  // A weekday counts as "yours" at >=1.5x uniform expectation AND >=2 hits —
  // one lucky Tuesday doesn't make Tuesday your day.
  const trainingDays = dayCount
    .map((c, i) => ({ c, i }))
    .filter((x) => x.c / total >= uniform * 1.5 && x.c >= 2)
    .map((x) => x.i)
    .sort((a, b) => a - b);
  const sortedHours = [...hours].sort((a, b) => a - b);
  const q1 = sortedHours[Math.floor(sortedHours.length * 0.25)] ?? null;
  const q3 = sortedHours[Math.floor(sortedHours.length * 0.75)] ?? null;
  // gaps between consecutive sessions
  const times = recent.map((s) => s.startedAt.getTime()).sort((a, b) => a - b);
  let longestGap = 0;
  for (let i = 1; i < times.length; i++) longestGap = Math.max(longestGap, (times[i] - times[i - 1]) / 86400000);
  const lastTime = Math.max(...sessions.map((s) => s.startedAt.getTime()));
  const spanWeeks = Math.max(1, (nowMs - times[0]) / (7 * 86400000));
  const todayDow = new Date(nowMs).getDay();
  return {
    dayShare,
    trainingDays,
    medianHour: median(hours),
    hourSpreadH: q1 != null && q3 != null ? Math.round((q3 - q1) * 10) / 10 : null,
    sessionsPerWeek: Math.round((total / spanWeeks) * 10) / 10,
    weeksObserved: Math.round(spanWeeks * 10) / 10,
    daysSinceLast: Math.floor((nowMs - lastTime) / 86400000),
    todayIsTrainingDay: trainingDays.includes(todayDow),
    longestGapDays: Math.round(longestGap * 10) / 10,
  };
}

// ─── Exercise affinity learning ─────────────────────────────────────────────
export interface AffinityHit {
  family: string;
  slug: string;
  /** recency-weighted share of the family's working sets, 0-1 */
  share: number;
  sets: number;
}

export interface AbandonedStaple {
  slug: string;
  family: string;
  /** days since last performed */
  daysSince: number;
  /** its share of the family back when it was a staple */
  peakShare: number;
}

export function learnAffinities(
  rows: CoachSetRow[],
  familyOf: (slug: string) => string,
  nowMs: number,
  sessionAt: Map<string, number>,
): { affinities: AffinityHit[]; abandoned: AbandonedStaple[] } {
  // Recency-weighted set counts: work from the last 30 days counts double —
  // what you gravitate to NOW is the preference, not what you did in March.
  const famSlugW = new Map<string, Map<string, number>>();
  const famSlugRaw = new Map<string, Map<string, number>>();
  const lastDone = new Map<string, number>();
  for (const row of rows) {
    if (!row.done || !(row.reps && row.reps > 0) || row.setType === "warmup") continue;
    const at = sessionAt.get(row.sessionId);
    if (!at) continue;
    const fam = familyOf(row.slug);
    const recencyW = nowMs - at <= 30 * 86400000 ? 2 : 1;
    for (const [map, w] of [[famSlugW, recencyW], [famSlugRaw, 1]] as const) {
      const inner = map.get(fam) || new Map<string, number>();
      inner.set(row.slug, (inner.get(row.slug) || 0) + w);
      map.set(fam, inner);
    }
    if (at > (lastDone.get(row.slug) || 0)) lastDone.set(row.slug, at);
  }
  const affinities: AffinityHit[] = [];
  const abandoned: AbandonedStaple[] = [];
  for (const [fam, inner] of famSlugW) {
    const totalW = [...inner.values()].reduce((a, b) => a + b, 0);
    if (totalW < 6) continue; // thin data — don't name favorites off 2 sessions
    const entries = [...inner.entries()].sort((a, b) => b[1] - a[1]);
    const [slug, w] = entries[0];
    const share = w / totalW;
    const raw = famSlugRaw.get(fam)?.get(slug) || 0;
    if (share >= 0.4) {
      affinities.push({ family: fam, slug, share: Math.round(share * 100) / 100, sets: raw });
    }
    // Abandoned staples: once carried >=30% of the family, untouched 21+ days,
    // and NOT simply the current favorite (you can't abandon what you use).
    for (const [s2] of entries) {
      if (s2 === slug) continue;
      const last = lastDone.get(s2);
      const rawSets = famSlugRaw.get(fam)?.get(s2) || 0;
      if (!last || rawSets < 6) continue;
      const daysSince = Math.floor((nowMs - last) / 86400000);
      if (daysSince >= 21) {
        const rawTotal = [...(famSlugRaw.get(fam)?.values() ?? [])].reduce((a, b) => a + b, 0);
        const peakShare = rawTotal > 0 ? rawSets / rawTotal : 0;
        if (peakShare >= 0.2) {
          abandoned.push({ slug: s2, family: fam, daysSince, peakShare: Math.round(peakShare * 100) / 100 });
        }
      }
    }
  }
  return {
    affinities: affinities.sort((a, b) => b.share - a.share).slice(0, 8),
    abandoned: abandoned.sort((a, b) => b.daysSince - a.daysSince).slice(0, 4),
  };
}

// ─── Session shape learning ─────────────────────────────────────────────────
export interface ShapeModel {
  medianDurationMin: number | null;
  medianExercises: number | null;
  /** working sets per session, median */
  medianSets: number | null;
}

export function learnShape(sessions: CoachSessionRow[], rows: CoachSetRow[]): ShapeModel {
  const durations = sessions
    .filter((s) => s.endedAt && s.endedAt.getTime() > s.startedAt.getTime())
    .map((s) => (s.endedAt!.getTime() - s.startedAt.getTime()) / 60000)
    .filter((m) => m >= 10 && m <= 240); // outside that range the timer was forgotten
  const setsPerSession = new Map<string, number>();
  const exPerSession = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.done || row.setType === "warmup" || !(row.reps && row.reps > 0)) continue;
    setsPerSession.set(row.sessionId, (setsPerSession.get(row.sessionId) || 0) + 1);
    const ex = exPerSession.get(row.sessionId) || new Set<string>();
    ex.add(row.slug);
    exPerSession.set(row.sessionId, ex);
  }
  return {
    medianDurationMin: median(durations),
    medianExercises: median([...exPerSession.values()].map((s) => s.size)),
    medianSets: median([...setsPerSession.values()]),
  };
}

// ─── The coaching rules engine ──────────────────────────────────────────────
// Rules are ordered by priority and each requires its evidence threshold.
// The coach speaks less than it knows — max output is the client's concern,
// but low-confidence pattern detection doesn't ship from here at all.
export function coachInsights(input: {
  rhythm: RhythmModel | null;
  affinities: AffinityHit[];
  abandoned: AbandonedStaple[];
  shape: ShapeModel;
  nowMs: number;
  nameOf: (slug: string) => string;
  familyLabel?: (fam: string) => string;
}): CoachInsight[] {
  const out: CoachInsight[] = [];
  const { rhythm, affinities, abandoned, shape, nowMs, nameOf } = input;

  if (rhythm) {
    const days = rhythm.trainingDays.map((d) => DAY_SHORT[d]).join("/");
    const hourText = rhythm.medianHour != null
      ? ` around ${Math.floor(rhythm.medianHour)}:${String(Math.round((rhythm.medianHour % 1) * 60)).padStart(2, "0")}`
      : "";
    // 1. Rhythm established — tell them what their week actually looks like.
    if (rhythm.trainingDays.length >= 2) {
      out.push({
        key: "rhythm-established",
        priority: 40,
        kind: "rhythm",
        title: `Your week: ${days}${hourText}`,
        body: `${rhythm.sessionsPerWeek} sessions/week over the last ${Math.round(rhythm.weeksObserved)} weeks, mostly ${days}.${rhythm.hourSpreadH != null && rhythm.hourSpreadH <= 2 ? " You train at a consistent time — that habit is doing real work for adherence." : ""}`,
        evidence: `${rhythm.trainingDays.length} training days detected from ${Math.round(rhythm.weeksObserved)} weeks of logs`,
      });
    }
    // 2. Missed rhythm — highest-value nudge a coach can give. Only fires
    //    when a pattern exists to violate.
    if (rhythm.trainingDays.length >= 2 && rhythm.daysSinceLast >= 4 && rhythm.daysSinceLast <= 21) {
      const usual = Math.max(1, 7 / Math.max(rhythm.sessionsPerWeek, 1));
      if (rhythm.daysSinceLast > usual * 1.8) {
        out.push({
          key: "rhythm-broken",
          priority: 5,
          kind: "rhythm",
          title: `${rhythm.daysSinceLast} days since your last session`,
          body: `You usually train ${days} — that's every ~${Math.round(usual)} days. The pattern you built is your biggest asset; one session today protects it. Even a short one counts.`,
          evidence: `gap is ${(rhythm.daysSinceLast / usual).toFixed(1)}x your usual interval`,
        });
      }
    }
    // 3. Today is a training day — small reinforcing nudge.
    if (rhythm.todayIsTrainingDay && rhythm.daysSinceLast >= 1) {
      out.push({
        key: "rhythm-today",
        priority: 35,
        kind: "rhythm",
        title: `${DAY_NAMES[new Date(nowMs).getDay()]} is one of your days`,
        body: `You usually train today${hourText}. Your rhythm says today counts.`,
        evidence: "weekday pattern, last 12 weeks",
      });
    }
  }

  // 4. Abandoned staple — the coach notices what you stopped doing.
  for (const a of abandoned.slice(0, 1)) {
    out.push({
      key: `abandoned-${a.slug}`,
      priority: 30,
      kind: "affinity",
      title: `You drifted away from ${nameOf(a.slug)}`,
      body: `It was ${Math.round(a.peakShare * 100)}% of your ${a.family.replace(/-/g, " ")} work and you haven't touched it in ${a.daysSince} days. If that's deliberate variety, fine — if it's accidental, it's a gap forming in a pattern that was working.`,
      evidence: `last performed ${a.daysSince}d ago`,
    });
  }

  // 5. Affinity — naming the preference makes it usable for programming.
  for (const aff of affinities.slice(0, 2)) {
    out.push({
      key: `affinity-${aff.slug}`,
      priority: 55,
      kind: "affinity",
      title: `${nameOf(aff.slug)} is your ${aff.family.replace(/-/g, " ")}`,
      body: `${Math.round(aff.share * 100)}% of your recent work in that family. Sticking with one main lift is good — it's how progress becomes measurable. Rotate the others in as accessories, not replacements.`,
      evidence: `${aff.sets} working sets, recency-weighted`,
    });
  }

  // 6. Duration-shape observation — only when there's something worth saying.
  if (shape.medianDurationMin != null && shape.medianSets != null) {
    if (shape.medianDurationMin > 105) {
      out.push({
        key: "shape-long",
        priority: 45,
        kind: "shape",
        title: "Your sessions run long",
        body: `Median ${Math.round(shape.medianDurationMin)} minutes. Past ~75-90 minutes, work quality usually degrades — if the tail of your sessions feels weak, splitting the volume across another day beats stretching the session.`,
        evidence: `median of your timed sessions`,
      });
    }
  }

  return out.sort((a, b) => a.priority - b.priority);
}

// ─── Split-builder exercise recommendations ─────────────────────────────────
// When the athlete builds a day around a muscle, the coach should already
// know their proven options. Ranking: recency-weighted usage share (what you
// actually gravitate to) + progression signal (it's still going up) +
// catalog science tier + freshness fit. Alternatives always ship — a
// recommendation you can't reject or swap is a prescription, not coaching.
export interface ExerciseRec {
  slug: string;
  reason: string;
  /** 0-1 composite — for the client to sort/trim, never displayed raw */
  score: number;
  kind: "proven" | "science" | "variety";
}

const TIER_BONUS: Record<string, number> = { "S+": 0.25, S: 0.22, A: 0.15, B: 0.08, C: 0.02 };

export function recommendForMuscle(input: {
  muscle: string;
  rows: CoachSetRow[];
  sessionAt: Map<string, number>;
  nowMs: number;
  catalogMuscle: (slug: string) => string | undefined;
  catalogTier: (slug: string) => string | undefined;
  catalogCompound: (slug: string) => boolean;
  nameOf: (slug: string) => string;
  /** hours since this muscle was last trained — for freshness fit */
  hoursSinceMuscle: number | null;
}): ExerciseRec[] {
  const { muscle, rows, sessionAt, nowMs } = input;
  // Recency-weighted working-set counts per slug hitting this muscle.
  const useW = new Map<string, number>();
  const firstLast = new Map<string, { first: number; last: number; firstAt: number; lastAt: number }>();
  for (const row of rows) {
    if (!row.done || row.setType === "warmup" || !(row.reps && row.reps > 0)) continue;
    if (input.catalogMuscle(row.slug) !== muscle) continue;
    const at = sessionAt.get(row.sessionId);
    if (!at) continue;
    const recencyW = nowMs - at <= 30 * 86400000 ? 2 : 1;
    useW.set(row.slug, (useW.get(row.slug) || 0) + recencyW);
    const w = parseFloat(row.weight || "0") || 0;
    const e1 = w * (1 + Math.min(row.reps, 12) / 30);
    const fl = firstLast.get(row.slug);
    if (!fl) firstLast.set(row.slug, { first: e1, last: e1, firstAt: at, lastAt: at });
    else {
      if (at < fl.firstAt) { fl.firstAt = at; fl.first = e1; }
      if (at > fl.lastAt) { fl.lastAt = at; fl.last = e1; }
    }
  }
  const totalW = [...useW.values()].reduce((a, b) => a + b, 0);
  const out: ExerciseRec[] = [];
  // Freshness fit: a muscle trained <36h ago dampens everything — the athlete
  // CAN still pick it, but the coach shouldn't headline it.
  const freshFit = input.hoursSinceMuscle == null ? 1 : input.hoursSinceMuscle >= 48 ? 1 : input.hoursSinceMuscle >= 24 ? 0.85 : 0.6;
  for (const [slug, w] of [...useW.entries()].sort((a, b) => b[1] - a[1])) {
    const share = totalW > 0 ? w / totalW : 0;
    const fl = firstLast.get(slug)!;
    const spanDays = (fl.lastAt - fl.firstAt) / 86400000;
    const growing = spanDays > 21 && fl.first > 0 && fl.last > fl.first * 1.02;
    const tier = input.catalogTier(slug);
    const score = (share * 0.55 + (growing ? 0.2 : 0.05) + (TIER_BONUS[tier ?? ""] ?? 0.05) + (input.catalogCompound(slug) ? 0.05 : 0)) * freshFit;
    const pct = Math.round(share * 100);
    out.push({
      slug, score: Math.round(score * 100) / 100, kind: "proven",
      reason: growing
        ? `${pct}% of your recent ${muscle.replace(/_/g, " ")} work — and still progressing`
        : `${pct}% of your recent ${muscle.replace(/_/g, " ")} work`,
    });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 4);
}

// ─── Progression-signal divergence — pure set-data intelligence ─────────────
// The single most useful thing a coach can see in logs: WHICH lifts are
// climbing and which are stuck. When most exercises rise while one stalls,
// the problem is local (technique, exercise fit, or volume) — not systemic
// recovery. When everything stalls together, it IS systemic (food, sleep,
// stress). Same data, opposite prescriptions — and the coach can tell them
// apart without asking anything.
export interface LiftTrend {
  slug: string;
  /** fractional change in best-e1 over the window, e.g. 0.06 */
  changePct: number;
  sessions: number;
  spanDays: number;
}

export function liftTrends(rows: CoachSetRow[], sessionAt: Map<string, number>, nowMs: number, windowDays = 70): LiftTrend[] {
  // Best e1 per slug per session, then compare the best of the first third
  // of the window to the best of the last third — robust to single-day noise.
  const cutoff = nowMs - windowDays * 86400000;
  const perSlugSession = new Map<string, Map<string, { e1: number; at: number }>>();
  for (const row of rows) {
    if (!row.done || row.setType === "warmup" || !(row.reps && row.reps > 0) || row.reps > 20) continue;
    const at = sessionAt.get(row.sessionId);
    if (!at || at < cutoff) continue;
    const w = parseFloat(row.weight || "0") || 0;
    if (!(w > 0)) continue;
    const e1 = w * (1 + Math.min(row.reps, 12) / 30);
    const inner = perSlugSession.get(row.slug) || new Map();
    const cur = inner.get(row.sessionId);
    if (!cur || e1 > cur.e1) inner.set(row.sessionId, { e1, at });
    perSlugSession.set(row.slug, inner);
  }
  const out: LiftTrend[] = [];
  const mid = cutoff + (windowDays * 86400000) / 2;
  for (const [slug, inner] of perSlugSession) {
    const pts = [...inner.values()].sort((a, b) => a.at - b.at);
    if (pts.length < 3) continue;
    const early = pts.filter((p) => p.at < mid).map((p) => p.e1);
    const late = pts.filter((p) => p.at >= mid).map((p) => p.e1);
    if (!early.length || !late.length) continue;
    const eBest = Math.max(...early), lBest = Math.max(...late);
    if (!(eBest > 0)) continue;
    out.push({
      slug,
      changePct: Math.round(((lBest - eBest) / eBest) * 1000) / 10,
      sessions: pts.length,
      spanDays: Math.round((pts[pts.length - 1].at - pts[0].at) / 86400000),
    });
  }
  return out.sort((a, b) => b.changePct - a.changePct);
}

/** Divergence insights: one stalling lift among climbers, or systemic stall. */
export function divergenceInsights(trends: LiftTrend[], nameOf: (slug: string) => string): CoachInsight[] {
  const out: CoachInsight[] = [];
  // Need a meaningful portfolio before divergence means anything.
  const valid = trends.filter((t) => t.sessions >= 3 && t.spanDays >= 28);
  if (valid.length < 4) return out;
  const climbing = valid.filter((t) => t.changePct > 1);
  const stalled = valid.filter((t) => t.changePct <= 0.5 && t.changePct >= -3);
  const declining = valid.filter((t) => t.changePct < -3);
  // Systemic stall: most of the portfolio flat or worse — the honest message
  // is about recovery inputs, not any single exercise.
  if (valid.length >= 5 && stalled.length + declining.length >= Math.ceil(valid.length * 0.7)) {
    out.push({
      key: "divergence-systemic",
      priority: 12,
      kind: "pattern",
      title: "Everything is flat at once",
      body: `${stalled.length + declining.length} of ${valid.length} tracked lifts have gone nowhere for weeks. When it's one lift, it's the lift — when it's all of them, it's recovery: food, sleep, stress, or a body asking for a lighter week. The data can't tell which, but it's pointing at the pattern.`,
      evidence: `${valid.length} lifts tracked over 4+ weeks`,
    });
    return out;
  }
  // Local stall: portfolio climbing, one lift stuck — isolate the variable.
  if (climbing.length >= 3 && stalled.length >= 1) {
    const worst = stalled.sort((a, b) => a.changePct - b.changePct)[0];
    out.push({
      key: `divergence-local-${worst.slug}`,
      priority: 18,
      kind: "pattern",
      title: `${nameOf(worst.slug)} is stuck while everything else climbs`,
      body: `${climbing.length} of your lifts are progressing — recovery is fine. When one movement stalls in isolation, the cause is usually local: the exercise fit, the technique, or the volume it gets. The cheapest experiment: swap the variation for 3-4 weeks and watch what the numbers do.`,
      evidence: `${worst.changePct}% over ${worst.spanDays}d while others rose`,
    });
  }
  // Positive reinforcement from data — the cheapest motivation there is.
  const best = climbing[0];
  if (best && best.changePct >= 5) {
    out.push({
      key: `divergence-win-${best.slug}`,
      priority: 65,
      kind: "pattern",
      title: `${nameOf(best.slug)}: +${best.changePct}% — whatever you're doing, keep doing it`,
      body: `Fastest-climbing lift in your log right now. Progress this clean usually means the volume and frequency are right for it — that's a pattern worth copying, not just celebrating.`,
      evidence: `best-of-window comparison, ${best.spanDays}d`,
    });
  }
  return out;
}

// ─── Split analysis — diagnose the plan itself ──────────────────────────────
// Reads the athlete's PLANNED days (not logs) and finds structural problems:
// junk volume inside a day, coverage gaps across the week, synergist
// collisions between days, missing movement patterns.
export interface SplitDay {
  name: string;
  exercises: { slug: string; sets: number | null }[];
}

export interface SplitIssue {
  key: string;
  severity: "warn" | "info";
  title: string;
  body: string;
}

const PATTERN_GROUPS: { key: string; label: string; test: (pattern: string) => boolean }[] = [
  { key: "hinge", label: "a hip hinge (RDL/deadlift family)", test: (p) => /hinge|deadlift|rdl/.test(p) },
  { key: "squat", label: "a squat pattern", test: (p) => /squat|leg-press|lunge|split/.test(p) },
  { key: "hpush", label: "a horizontal push", test: (p) => /horizontal-push|bench/.test(p) && !/overhead|vertical/.test(p) },
  { key: "hpull", label: "a horizontal pull (row family)", test: (p) => /row/.test(p) },
  { key: "vpull", label: "a vertical pull (pulldown/pull-up)", test: (p) => /pulldown|pull-up|pullup|vertical-pull/.test(p) },
];

const COLLIDERS: Record<string, string[]> = {
  chest: ["triceps", "front_delts"],
  upper_chest: ["front_delts", "triceps"],
  front_delts: ["triceps"],
  lats: ["biceps", "forearms"],
  mid_back: ["biceps", "rear_delts"],
};

export function analyzeSplit(input: {
  days: SplitDay[];
  muscleOf: (slug: string) => string | undefined;
  patternOf: (slug: string) => string | undefined;
}): SplitIssue[] {
  const out: SplitIssue[] = [];
  const { days, muscleOf, patternOf } = input;
  if (!days.length) return out;

  // 1. Per-day junk volume: >11 direct sets for one muscle in a single day —
  //    the 2025 per-session ceiling.
  for (const day of days) {
    const perMuscle = new Map<string, number>();
    for (const x of day.exercises) {
      const m = muscleOf(x.slug);
      if (!m) continue;
      perMuscle.set(m, (perMuscle.get(m) || 0) + (x.sets ?? 3));
    }
    for (const [m, n] of perMuscle) {
      if (n > 11) {
        out.push({
          key: `junk-${day.name}-${m}`,
          severity: "warn",
          title: `${day.name}: ${n} sets of ${m.replace(/_/g, " ")} in one day`,
          body: `Past ~11 sets in a single session the returns are marginal — the 2025 dose-response meta is unambiguous. Moving ${n - 10}+ of those sets to another day grows the same muscle for free.`,
        });
      }
    }
  }

  // 2. Coverage gaps: major muscles absent from the ENTIRE split.
  const covered = new Set<string>();
  for (const day of days) for (const x of day.exercises) {
    const m = muscleOf(x.slug);
    if (m) covered.add(m);
  }
  const majorGaps: string[] = [];
  for (const [m, label] of [["quads", "quads"], ["hamstrings", "hamstrings"], ["chest", "chest"], ["lats", "lats"], ["side_delts", "side delts"], ["glutes", "glutes"]] as const) {
    if (!covered.has(m)) majorGaps.push(label);
  }
  const totalEx = days.reduce((a, d) => a + d.exercises.length, 0);
  if (majorGaps.length && (days.length >= 4 || totalEx >= 12)) {
    out.push({
      key: "coverage-gaps",
      severity: "warn",
      title: `No direct work for ${majorGaps.slice(0, 3).join(", ")}`,
      body: `Across all ${days.length} days there is no direct ${majorGaps[0]} work at all. Compounds cover some of it indirectly — but indirect volume is roughly half credit, and zero direct sets usually means the muscle falls behind.`,
    });
  }

  // 3. Synergist collisions between separate days.
  const dayMuscles = days.map((d) => {
    const ms = new Set<string>();
    for (const x of d.exercises) {
      const m = muscleOf(x.slug);
      if (m) {
        ms.add(m);
        for (const syn of COLLIDERS[m] || []) ms.add(syn);
      }
    }
    return ms;
  });
  const collisions: SplitIssue[] = [];
  const directSets = days.map((d) => {
    const ms = new Set<string>();
    for (const x of d.exercises) { const m = muscleOf(x.slug); if (m) ms.add(m); }
    return ms;
  });
  for (let i = 0; i < days.length; i++) {
    for (let j = i + 1; j < days.length; j++) {
      const shared = [...dayMuscles[i]].filter((m) => dayMuscles[j].has(m) && COLLIDERS_FLAT.includes(m) && !directSets[i].has(m) && !directSets[j].has(m));
      if (shared.length) collisions.push({
        key: `collision-${i}-${j}`,
        severity: "info",
        title: `${days[i].name} + ${days[j].name} both tax ${shared[0].replace(/_/g, " ")}`,
        body: `Both days load the same helper muscles indirectly. Fine with 48h+ between them — costly back-to-back.`,
      });
    }
  }

  // 4. Missing movement patterns across the whole split.
  const allPatterns = days.flatMap((d) => d.exercises.map((x) => patternOf(x.slug) || ""));
  const missing = PATTERN_GROUPS.filter((g) => !allPatterns.some((p) => g.test(p)));
  if (missing.length && totalEx >= 8) {
    out.push({
      key: "pattern-gaps",
      severity: "info",
      title: `No ${missing[0].label} anywhere`,
      body: `Movement patterns, not just muscles, need coverage — a week without ${missing[0].label} leaves strength and muscle on the table no matter how the volume math looks.`,
    });
  }

  const warns = out.filter((i) => i.severity === "warn");
  const infos = [...out.filter((i) => i.severity === "info"), ...collisions].slice(0, 3);
  return [...warns, ...infos];
}

export const COLLIDERS_UNUSED = null; const COLLIDERS_FLAT = [...new Set(Object.values(COLLIDERS).flat())];

// ─── Periodization — deload timing from pure data ───────────────────────────
export interface DeloadSignal {
  due: boolean;
  overdue: boolean;
  reason: string | null;
  weeksAccumulating: number;
}

export function deloadCheck(input: {
  weeksAccumulating: number;
  portfolioTrend: "rising" | "flat" | "falling" | "unknown";
  failureRate: number | null;
}): DeloadSignal {
  const { weeksAccumulating, portfolioTrend, failureRate } = input;
  if (weeksAccumulating >= 4 && portfolioTrend === "falling") {
    return {
      due: true, overdue: weeksAccumulating >= 8, weeksAccumulating,
      reason: `${weeksAccumulating} weeks of accumulation and performance is falling across most lifts — fatigue is outpacing fitness. A deload week (half the sets, same weights, no failure work) usually restores both within 7 days.`,
    };
  }
  if (weeksAccumulating >= 7) {
    return {
      due: true, overdue: weeksAccumulating >= 9, weeksAccumulating,
      reason: `${weeksAccumulating} weeks without a deload. Muscle adapts in weeks; tendons and central fatigue lag — scheduled easier weeks are what let the next block start higher than the last.`,
    };
  }
  if (weeksAccumulating >= 5 && failureRate != null && failureRate > 0.3) {
    return {
      due: false, overdue: false, weeksAccumulating,
      reason: `Over 30% of working sets are going to failure ${weeksAccumulating} weeks in — that's the grinding pattern that forces unplanned deloads. Keep most sets 1-2 reps shy.`,
    };
  }
  return { due: false, overdue: false, reason: null, weeksAccumulating };
}
