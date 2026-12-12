import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { db, schema } from "@/lib/db/client";
import { eq, asc, gte, and } from "drizzle-orm";
import GoalsPageClient from "./GoalsPageClient";
import type { Goal, Homework, Class, Habit, HabitLog, Chore } from "@/lib/db/schema";

export const dynamic = "force-dynamic";
export const metadata = { title: "Planner · Waqt" };

export default async function GoalsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; h?: string; sort?: string; kind?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/api/auth/logout");

  // Only fetch habit logs from the last 90 days to keep the payload small
  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
  const habitLogCutoff = ninetyDaysAgo.toISOString().slice(0, 10); // YYYY-MM-DD

  // Fetch all data for the unified goals page in parallel.
  // Each query is individually try-caught so a single Neon cold-start
  // or connection hiccup degrades gracefully instead of crashing the
  // entire Server Component render (React error #441). A failed query
  // is tracked — returning [] silently would render a fake "no goals
  // yet" empty state that is indistinguishable from a fresh account.
  const safeQuery = async <T,>(p: Promise<T[]>): Promise<{ rows: T[]; ok: boolean }> => {
    try { return { rows: await p, ok: true }; } catch { return { rows: [], ok: false }; }
  };

  const results = await Promise.all([
    safeQuery(db.select().from(schema.goals).where(eq(schema.goals.userId, session.userId)).orderBy(schema.goals.sortOrder, schema.goals.createdAt).limit(500)),
    safeQuery(db.select().from(schema.homeworks).where(eq(schema.homeworks.userId, session.userId)).orderBy(schema.homeworks.dueDate).limit(500)),
    safeQuery(db.select().from(schema.classes).where(eq(schema.classes.userId, session.userId)).orderBy(schema.classes.sortOrder, schema.classes.createdAt).limit(200)),
    safeQuery(db.select().from(schema.habits).where(eq(schema.habits.userId, session.userId)).orderBy(schema.habits.sortOrder, schema.habits.createdAt).limit(200)),
    safeQuery(db.select().from(schema.habitLogs).where(and(eq(schema.habitLogs.userId, session.userId), gte(schema.habitLogs.date, habitLogCutoff))).limit(5000)),
    safeQuery(db.select().from(schema.homeworkSubtasks).where(eq(schema.homeworkSubtasks.userId, session.userId)).orderBy(asc(schema.homeworkSubtasks.sortOrder), asc(schema.homeworkSubtasks.createdAt)).limit(2000)),
    safeQuery(db.select().from(schema.chores).where(eq(schema.chores.userId, session.userId)).orderBy(schema.chores.sortOrder, schema.chores.createdAt).limit(200)),
  ]);

  // Index individually — Promise.all's tuple types keep each row set's own type.
  const goals = results[0].rows;
  const homework = results[1].rows;
  const classes = results[2].rows;
  const habits = results[3].rows;
  const habitLogs = results[4].rows;
  const subtasks = results[5].rows;
  const chores = results[6].rows;
  const loadFailed = results.some((r) => !r.ok);

  // Attach checklist steps to their homework (one grouped pass, no N+1)
  const subtasksByHw = new Map<string, typeof subtasks>();
  for (const st of subtasks) {
    if (!subtasksByHw.has(st.homeworkId)) subtasksByHw.set(st.homeworkId, []);
    subtasksByHw.get(st.homeworkId)!.push(st);
  }
  const homeworkWithSubs = homework.map((h) => ({ ...h, subtasks: subtasksByHw.get(h.id) ?? [] }));

  // habitLogs already filtered by date in SQL (last 90 days)

  const params = await searchParams;

  return (
    <GoalsPageClient
      initialTabParam={params.tab ?? null}
      initialHorizonParam={params.h ?? null}
      initialHomeworkSortParam={params.sort ?? null}
      initialHomeworkKindParam={params.kind ?? null}
      // Per-request render timestamp, embedded in this RSC payload so a later
      // SW-cached copy can tell how stale its server data is.
      // eslint-disable-next-line react-hooks/purity -- server renders are per request
      serverLoadedAt={Date.now()}
      initialGoals={goals as Goal[]}
      initialHomework={homeworkWithSubs as Homework[]}
      initialClasses={classes as Class[]}
      initialHabits={habits as Habit[]}
      initialHabitLogs={habitLogs as HabitLog[]}
      initialChores={chores as Chore[]}
      loadFailed={loadFailed}
    />
  );
}
