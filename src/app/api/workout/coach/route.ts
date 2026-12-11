import { NextRequest, NextResponse } from "next/server";
import { eq, and, desc, isNotNull } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { logError } from "@/lib/logError";
import { learnRhythm, learnAffinities, learnShape, coachInsights } from "@/lib/workout/coach";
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

    const rhythm = learnRhythm(sessions, nowMs);
    const { affinities, abandoned } = learnAffinities(sets, exerciseFamilyKey, nowMs, sessionAt);
    const shape = learnShape(sessions, sets);
    const nameOf = (slug: string) => EXERCISES.find((e) => e.slug === slug)?.name ?? slug.replace(/-/g, " ");
    const insights = coachInsights({ rhythm, affinities, abandoned, shape, nowMs, nameOf });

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
      coachVersion: 1,
    });
  } catch (e) {
    logError(e, { route: "workout/coach GET" });
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
