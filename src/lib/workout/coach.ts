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
