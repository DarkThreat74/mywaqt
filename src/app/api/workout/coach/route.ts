import { NextRequest, NextResponse } from "next/server";
import { eq, and, desc, isNotNull } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { logError } from "@/lib/logError";
import { learnRhythm, learnAffinities, learnShape, coachInsights, recommendForMuscle, liftTrends, divergenceInsights, analyzeSplit, deloadCheck } from "@/lib/workout/coach";
import { exerciseFamilyKey, EXERCISES } from "@/lib/workout/exercises";

export const dynamic = "force-dynamic";

// The coach endpoint: learns the athlete's behavioral patterns — weekly
// rhythm, exercise affinities, abandoned staples, session shape — and returns
// prioritized coaching insights. Composes with /api/workout/progress on the
// client (which owns muscle state); this endpoint owns PATTERNS.
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const rows = await db
      .select({
        sessionId: schema.workoutSessions.id,
        startedAt: schema.workoutSessions.startedAt,
        endedAt: schema.workoutSessions.endedAt,
        slug: schema.workoutSets.slug,
        done: schema.workoutSets.done,
        weight: schema.workoutSets.weight,
        reps: schema.workoutSets.reps,
        rir: schema.workoutSets.rir,
        variation: schema.workoutSets.variation,
        setType: schema.workoutSets.setType,
      })
      .from(schema.workoutSets)
      .innerJoin(schema.workoutSessions, eq(schema.workoutSets.sessionId, schema.workoutSessions.id))
      .where(and(eq(schema.workoutSessions.userId, session.userId), isNotNull(schema.workoutSessions.endedAt)))
      .orderBy(desc(schema.workoutSessions.startedAt));

    const tzOffMin = parseInt(request.nextUrl.searchParams.get("tz") || "0", 10) || 0;
    const shift = -tzOffMin * 60000; // utc epoch -> user-local wallclock epoch
    const nowMs = Date.now() + shift;
    // Sessions in their own right (a session with zero sets still counts as
    // showing up) — union of ids appearing in sets plus the session query.
    const sessionRows = await db
      .select({
        id: schema.workoutSessions.id,
        startedAt: schema.workoutSessions.startedAt,
        endedAt: schema.workoutSessions.endedAt,
        readiness: schema.workoutSessions.readiness,
      })
      .from(schema.workoutSessions)
      .where(and(eq(schema.workoutSessions.userId, session.userId), isNotNull(schema.workoutSessions.endedAt)))
      .orderBy(desc(schema.workoutSessions.startedAt))
      .limit(200);

    const sessions = sessionRows.map((s) => ({
      sessionId: s.id,
      startedAt: new Date(new Date(s.startedAt).getTime() + shift),
      endedAt: s.endedAt ? new Date(new Date(s.endedAt).getTime() + shift) : null,
    }));
    // Subjective volume-response channel: the 2-tap post-session feedback,
    // now consumed. Two or more "too much" in the last five answered
    // sessions = volume is outpacing recovery; two or more "too easy" =
    // headroom. Single answers never move the needle — one noisy day is
    // noise, a repeated answer is a pattern.
    const feels = sessionRows
      .map((s) => (s.readiness as { feel?: string } | null)?.feel)
      .filter((f): f is string => f === "easy" || f === "right" || f === "much")
      .slice(0, 5);
    const muchN = feels.filter((f) => f === "much").length;
    const easyN = feels.filter((f) => f === "easy").length;
    const feedbackInsights = [];
    if (feels.length >= 3 && muchN >= 2) {
      feedbackInsights.push({
        key: "feedback-much",
        priority: 15,
        kind: "attention" as const,
        title: "Your sessions keep feeling like too much",
        body: `${muchN} of your last ${feels.length} answered sessions felt like too much. That's the subjective half of the volume picture — either trim a set or two per muscle, or look at what recovery is doing outside the gym. Sustained too-much is how stalls start.`,
        evidence: `from your last ${feels.length} feedback answers`,
      });
    } else if (feels.length >= 3 && easyN >= 2) {
      feedbackInsights.push({
        key: "feedback-easy",
        priority: 42,
        kind: "guidance" as const,
        title: "You have headroom",
        body: `${easyN} of your last ${feels.length} answered sessions felt too easy — recovery is comfortably ahead of the work. A set more per muscle, or one notch closer to failure, is cheap growth right now.`,
        evidence: `from your last ${feels.length} feedback answers`,
      });
    }
    const sessionAt = new Map(sessions.map((s) => [s.sessionId, s.startedAt.getTime()]));
    const sets = rows.map((r) => ({
      sessionId: r.sessionId,
      slug: r.slug,
      done: r.done,
      weight: r.weight,
      reps: r.reps,
      rir: r.rir,
      variation: r.variation,
      setType: r.setType,
    }));

    // Planned split — the diagnostic input for split analysis.
    const dayRows = await db
      .select({
        dayId: schema.workoutDayExercises.dayId,
        dayName: schema.workoutDays.name,
        slug: schema.workoutDayExercises.slug,
        sets: schema.workoutDayExercises.sets,
      })
      .from(schema.workoutDayExercises)
      .innerJoin(schema.workoutDays, eq(schema.workoutDayExercises.dayId, schema.workoutDays.id))
      .where(eq(schema.workoutDays.userId, session.userId));
    const dayMap = new Map<string, { name: string; exercises: { slug: string; sets: number | null }[] }>();
    for (const d of dayRows) {
      const cur = dayMap.get(d.dayId) || { name: d.dayName, exercises: [] };
      cur.exercises.push({ slug: d.slug, sets: d.sets });
      dayMap.set(d.dayId, cur);
    }
    const splitIssues = analyzeSplit({
      days: [...dayMap.values()],
      muscleOf: (slug) => EXERCISES.find((e) => e.slug === slug)?.muscle,
      patternOf: (slug) => EXERCISES.find((e) => e.slug === slug)?.pattern,
    });

    const rhythm = learnRhythm(sessions, nowMs);
    const { affinities, abandoned } = learnAffinities(sets, exerciseFamilyKey, nowMs, sessionAt);
    const shape = learnShape(sessions, sets);
    const nameOf = (slug: string) => EXERCISES.find((e) => e.slug === slug)?.name ?? slug.replace(/-/g, " ");
    const trends = liftTrends(sets, sessionAt, nowMs);
    const validTrends = trends.filter((t) => t.sessions >= 3 && t.spanDays >= 28);
    const decliningN = validTrends.filter((t) => t.changePct < -3).length;
    const climbingN = validTrends.filter((t) => t.changePct > 1).length;
    const portfolioTrend = validTrends.length < 4 ? "unknown" as const
      : decliningN >= Math.ceil(validTrends.length * 0.6) ? "falling" as const
      : climbingN >= Math.ceil(validTrends.length * 0.5) ? "rising" as const
      : "flat" as const;
    // Failure rate over the last 3 weeks — RIR 0 working sets share.
    const failCut = nowMs - 21 * 86400000;
    let failN = 0, workN = 0;
    for (const r of sets) {
      if (!r.done || r.setType === "warmup") continue;
      const at = sessionAt.get(r.sessionId);
      if (!at || at < failCut) continue;
      workN++;
      if (r.rir === 0) failN++;
    }
    const failureRate = workN >= 15 ? failN / workN : null;
    // Weeks accumulating: consecutive trained weeks, resetting on any week
    // under 40% of the trailing average volume — the deload-week signature.
    const weekVol = new Map<number, number>();
    for (const sess of sessions) {
      const wk = Math.floor((nowMs - sess.startedAt.getTime()) / (7 * 86400000));
      if (wk > 30) continue;
      const vol = sets.filter((r) => r.sessionId === sess.sessionId && r.done && r.setType !== "warmup").length;
      weekVol.set(wk, (weekVol.get(wk) || 0) + vol);
    }
    const vols = [...weekVol.values()];
    const avgVol = vols.length ? vols.reduce((a, b) => a + b, 0) / vols.length : 0;
    // Deload-week detection: a true deload is a deliberate dip, not a gap.
    // Signature: volume in the 15-60% band of average AND the week before it
 // was a full training week — distinguishing "easier on purpose" from life
    // interruption (zero volume) or a slow fade (already declining).
    const isDeloadWk = (wk: number) => {
      const v = weekVol.get(wk) || 0;
      const prev = weekVol.get(wk + 1) || 0;
      return v > avgVol * 0.15 && v < avgVol * 0.6 && prev >= avgVol * 0.8;
    };
    let weeksAccumulating = 0;
    for (let wk = 0; wk <= 30; wk++) {
      const v = weekVol.get(wk) || 0;
      if (wk === 0 && v === 0) continue; // current partial week doesn't break the streak
      if (isDeloadWk(wk)) break; // deliberate reduction — accumulation resets behind it
      if (v > 0 && v >= avgVol * 0.4) weeksAccumulating++;
      else break; // untrained or collapsed week ends accumulation
    }
    const deload = deloadCheck({ weeksAccumulating, portfolioTrend, failureRate });
    const deloadInsights = deload.reason ? [{
      key: "deload",
      priority: deload.due ? 8 : 40,
      kind: deload.due ? "attention" as const : "guidance" as const,
      title: deload.due ? (deload.overdue ? "Deload overdue" : "Time for a deload week") : "Grinding pattern forming",
      body: deload.reason,
      evidence: `${weeksAccumulating} weeks accumulating · portfolio ${portfolioTrend}${failureRate != null ? ` · ${Math.round(failureRate * 100)}% to failure` : ""}`,
    }] : [];
    const splitInsights = splitIssues.map((i) => ({
      key: `split-${i.key}`,
      priority: i.severity === "warn" ? 20 : 45,
      kind: i.severity === "warn" ? "attention" as const : "guidance" as const,
      title: i.title,
      body: i.body,
      evidence: "from your planned days",
    }));

    const insights = [
      ...feedbackInsights,
      ...deloadInsights,
      ...splitInsights,
      ...divergenceInsights(trends, nameOf),
      ...coachInsights({ rhythm, affinities, abandoned, shape, nowMs, nameOf }),
    ].sort((a, b) => a.priority - b.priority).slice(0, 8);

    // Split-builder recommendations — per muscle the user trains, the proven
    // exercises ranked. Freshness: hours since the muscle last saw a working
    // set (simple version — the full freshness model lives in the progress
    // pipeline; the coach only needs enough to avoid headlining a muscle
    // trained yesterday).
    // Per-muscle recovery windows (hours) — same SRA-curve model the
    // progress pipeline uses: large lower/back ~72h, most upper ~48h,
    // forearms/abs ~36h. Freshness is hours-since normalized by the window:
    // 36h since a quad session is HALF recovered, not "nearly there" the way
    // a flat clock reads it. Synergist loading still untracked here (the
    // progress pipeline owns that richer model).
    const RECOVERY_H: Record<string, number> = {
      lats: 72, mid_back: 72, back: 72, erectors: 72, quads: 72, hamstrings: 72,
      glutes: 72, glute_med: 60, adductors: 60,
      forearms: 36, grip: 36, fingers: 36, neck: 36,
      upper_abs: 36, lower_abs: 36, abs: 36, obliques: 36, tibialis: 36, wrist: 36,
    };
    // Synergist-credited freshness — a biceps session is also 2 days after
    // the pull session that hit them indirectly. Same synergy map as the
    // progress pipeline; indirect loading resets the clock at the same
    // weight the pipeline uses (half credit for compounds).
    const SYN: Record<string, string[]> = { lats: ["biceps", "forearms", "upper_traps"], mid_back: ["biceps", "rear_delts", "forearms", "upper_traps"], rear_delts: ["upper_traps"], chest: ["triceps", "front_delts"], upper_chest: ["front_delts", "triceps"], lower_chest: ["triceps"], quads: ["glutes", "adductors"], hamstrings: ["glutes"], front_delts: ["triceps", "side_delts"], side_delts: ["upper_traps"], glutes: ["hamstrings"], biceps: ["forearms"], back: ["biceps"] };
    const muscleLastAt = new Map<string, number>();
    const touch = (m: string, at: number) => { if (at > (muscleLastAt.get(m) || 0)) muscleLastAt.set(m, at); };
    for (const r of sets) {
      if (!r.done || r.setType === "warmup" || !(r.reps && r.reps > 0)) continue;
      const ex = EXERCISES.find((e) => e.slug === r.slug);
      const m = ex?.muscle;
      const at = sessionAt.get(r.sessionId);
      if (!m || !at) continue;
      touch(m, at);
      if (ex?.compound) for (const syn of SYN[m] || []) touch(syn, at);
    }
    const recommendations: Record<string, ReturnType<typeof recommendForMuscle>> = {};
    const trainedMuscles = [...new Set(sets.filter((r) => r.done).map((r) => EXERCISES.find((e) => e.slug === r.slug)?.muscle).filter((m): m is string => !!m))];
    for (const muscle of trainedMuscles) {
      const lastAt = muscleLastAt.get(muscle);
      recommendations[muscle] = recommendForMuscle({
        muscle, rows: sets, sessionAt, nowMs,
        catalogMuscle: (slug) => EXERCISES.find((e) => e.slug === slug)?.muscle,
        catalogTier: (slug) => EXERCISES.find((e) => e.slug === slug)?.tier,
        catalogCompound: (slug) => EXERCISES.find((e) => e.slug === slug)?.compound === true,
        nameOf,
        hoursSinceMuscle: lastAt ? ((nowMs - lastAt) / 3600000) / (RECOVERY_H[muscle] || 48) * 48 : null,
      });
    }

    return NextResponse.json({
      insights,
      rhythm: rhythm ? {
        trainingDays: rhythm.trainingDays,
        medianHour: rhythm.medianHour,
        sessionsPerWeek: rhythm.sessionsPerWeek,
        daysSinceLast: rhythm.daysSinceLast,
        todayIsTrainingDay: rhythm.todayIsTrainingDay,
      } : null,
      affinities: affinities.slice(0, 5),
      recommendations,
      coachVersion: 2,
    });
  } catch (e) {
    logError(e, { route: "workout/coach GET" });
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
