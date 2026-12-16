import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/auth/session";
import { db, schema } from "@/lib/db/client";
import { eq, and, count } from "drizzle-orm";
import { getClientIp, checkRateLimitAsync } from "@/lib/rateLimit";
import { isValidUUID } from "@/lib/validation";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";

// Goal horizons: week | month | year | all_time | rules.
// Legacy long_term/short_term values from older clients (incl. the offline
// write queue) map forward so queued writes don't die after the rebrand.
const GOAL_TYPES = new Set(["daily", "week", "month", "year", "all_time", "bucket", "rules"]);
const LEGACY_GOAL_TYPE: Record<string, string> = { long_term: "year", short_term: "month" };
function normalizeGoalType(v: string | undefined): string {
  if (!v) return "month";
  if (GOAL_TYPES.has(v)) return v;
  return LEGACY_GOAL_TYPE[v] ?? "month";
}

// Optional dream details — flat string record on a fixed key set; unknown
// keys and empty values dropped so `details` stays a tight shape.
const DETAIL_KEYS = new Set(["where", "link", "price", "address", "perPerson"]);
function cleanDetails(v: unknown): Record<string, string> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (DETAIL_KEYS.has(k) && typeof val === "string" && val.trim()) out[k] = val.trim().slice(0, 300);
  }
  return Object.keys(out).length ? out : null;
}

/**
 * GET /api/goals — list all goals for the authenticated user (flat array)
 * POST /api/goals — create a new goal
 * PATCH /api/goals — update a goal
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!await checkRateLimitAsync("goals-read", getClientIp(request.headers), 60, 60000)) {
      return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    }

    const rows = await db
      .select()
      .from(schema.goals)
      .where(eq(schema.goals.userId, session.userId))
      .orderBy(schema.goals.sortOrder, schema.goals.createdAt)
      .limit(500);

    return NextResponse.json({ goals: rows });
  } catch (err) {
    logError(err, { route: "goals", method: "GET" });
    return NextResponse.json({ error: "Failed to fetch goals" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(request.headers);
    if (!await checkRateLimitAsync("goals-post", ip, 30, 60 * 1000)) {
      return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    }

    let body: {
      title?: string;
      parentId?: string | null;
      description?: string;
      color?: string;
      goalType?: string;
      targetDate?: string | null;
      progressTarget?: number | null;
      details?: Record<string, unknown> | null;
      clientId?: string;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 });
    }
    if (title.length > 200) {
      return NextResponse.json({ error: "Title must be 200 characters or less" }, { status: 400 });
    }
    if (typeof body.description === "string" && body.description.length > 2000) {
      return NextResponse.json({ error: "Description must be 2000 characters or less" }, { status: 400 });
    }

    // Validate parentId belongs to the user if provided
    if (body.parentId) {
      const [parent] = await db
        .select({ id: schema.goals.id })
        .from(schema.goals)
        .where(and(eq(schema.goals.id, body.parentId), eq(schema.goals.userId, session.userId)))
        .limit(1);
      if (!parent) {
        return NextResponse.json({ error: "Invalid parent goal" }, { status: 400 });
      }
    }

    // Validate goalType if provided
    const goalType = normalizeGoalType(body.goalType);

    // Validate targetDate if provided (YYYY-MM-DD)
    let targetDate: string | null = null;
    if (body.targetDate) {
      const parsed = new Date(body.targetDate);
      if (!isNaN(parsed.getTime())) {
        targetDate = body.targetDate;
      }
    }

    // New goals append to the end of their type's list
    const [{ value: goalCount }] = await db
      .select({ value: count() })
      .from(schema.goals)
      .where(and(eq(schema.goals.userId, session.userId), eq(schema.goals.goalType, goalType)));

    // Offline-created goals carry a client-generated uuid — using it as the
    // row's real id makes queued dependent writes + retried POSTs work.
    const validClientId = body.clientId && isValidUUID(body.clientId) ? body.clientId : undefined;

    const inserted = await db
      .insert(schema.goals)
      .values({
        id: validClientId,
        userId: session.userId,
        parentId: body.parentId ?? null,
        title,
        description: typeof body.description === "string" ? body.description.trim() || null : null,
        details: cleanDetails(body.details),
        color: typeof body.color === "string" ? body.color : null,
        goalType,
        targetDate,
        progressTarget: typeof body.progressTarget === "number" && body.progressTarget > 0 && body.progressTarget <= 1_000_000
          ? Math.round(body.progressTarget) : null,
        sortOrder: goalCount,
      })
      .onConflictDoNothing({ target: schema.goals.id })
      .returning();

    if (inserted.length === 0 && validClientId) {
      const [existing] = await db
        .select()
        .from(schema.goals)
        .where(and(eq(schema.goals.id, validClientId), eq(schema.goals.userId, session.userId)))
        .limit(1);
      if (existing) return NextResponse.json({ goal: existing });
    }

    return NextResponse.json({ goal: inserted[0] });
  } catch (err) {
    logError(err, { route: "goals", method: "POST" });
    return NextResponse.json({ error: "Failed to create goal" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(request.headers);
    if (!await checkRateLimitAsync("goals-patch", ip, 60, 60 * 1000)) {
      return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    }

    let body: {
      id?: string;
      title?: string;
      description?: string;
      status?: string;
      color?: string;
      parentId?: string | null;
      sortOrder?: number;
      goalType?: string;
      targetDate?: string | null;
      progressCurrent?: number;
      progressTarget?: number | null;
      tags?: string[] | null;
      sessionsTarget?: number | null;
      hiddenFromToday?: boolean;
      checklist?: { id?: string; text?: string; done?: boolean }[] | null;
      details?: Record<string, unknown> | null;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    if (!body.id) {
      return NextResponse.json({ error: "Goal ID is required" }, { status: 400 });
    }

    // Verify ownership
    const [existing] = await db
      .select()
      .from(schema.goals)
      .where(and(eq(schema.goals.id, body.id), eq(schema.goals.userId, session.userId)))
      .limit(1);
    if (!existing) {
      return NextResponse.json({ error: "Goal not found" }, { status: 404 });
    }

    // Prevent circular parent references
    if (body.parentId && body.parentId !== null) {
      if (body.parentId === body.id) {
        return NextResponse.json({ error: "A goal cannot be its own parent" }, { status: 400 });
      }
      // Verify the parent belongs to this user (IDOR)
      const [parent] = await db
        .select({ id: schema.goals.id })
        .from(schema.goals)
        .where(and(eq(schema.goals.id, body.parentId), eq(schema.goals.userId, session.userId)))
        .limit(1);
      if (!parent) {
        return NextResponse.json({ error: "Invalid parent goal" }, { status: 400 });
      }
      // Check the potential parent isn't a descendant of this goal
      let currentParent: string | null = body.parentId;
      const visited = new Set<string>();
      while (currentParent && !visited.has(currentParent)) {
        if (currentParent === body.id) {
          return NextResponse.json(
            { error: "Circular reference detected" },
            { status: 400 },
          );
        }
        visited.add(currentParent);
        const [p] = await db
          .select({ parentId: schema.goals.parentId })
          .from(schema.goals)
          .where(and(eq(schema.goals.id, currentParent), eq(schema.goals.userId, session.userId)))
          .limit(1);
        currentParent = p?.parentId ?? null;
      }
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.title !== undefined) {
      const trimmed = typeof body.title === "string" ? body.title.trim() : "";
      if (!trimmed) return NextResponse.json({ error: "Title cannot be empty" }, { status: 400 });
      updates.title = trimmed.slice(0, 200);
    }
    if (body.description !== undefined) {
      const desc = typeof body.description === "string" ? body.description : "";
      if (desc.length > 2000) {
        return NextResponse.json({ error: "Description must be 2000 characters or less" }, { status: 400 });
      }
      updates.description = desc.trim() || null;
    }
    if (body.status !== undefined) {
      if (!["active", "done", "archived", "backlog"].includes(body.status)) {
        return NextResponse.json({ error: "Invalid status" }, { status: 400 });
      }
      updates.status = body.status;
      updates.completedAt = body.status === "done" ? new Date() : null;
    }
    if (body.goalType !== undefined) {
      if (!GOAL_TYPES.has(body.goalType) && !LEGACY_GOAL_TYPE[body.goalType]) {
        return NextResponse.json({ error: "Invalid goal type" }, { status: 400 });
      }
      updates.goalType = normalizeGoalType(body.goalType);
    }
    if (body.targetDate !== undefined) {
      if (body.targetDate === null || body.targetDate === "") {
        updates.targetDate = null;
      } else {
        const parsed = new Date(body.targetDate);
        if (isNaN(parsed.getTime())) {
          return NextResponse.json({ error: "Invalid target date" }, { status: 400 });
        }
        updates.targetDate = body.targetDate;
      }
    }
    if (body.progressTarget !== undefined) {
      if (body.progressTarget !== null && (typeof body.progressTarget !== "number" || body.progressTarget <= 0 || body.progressTarget > 1_000_000)) {
        return NextResponse.json({ error: "Invalid progress target" }, { status: 400 });
      }
      updates.progressTarget = body.progressTarget === null ? null : Math.round(body.progressTarget);
      if (body.progressTarget === null) updates.progressCurrent = 0;
    }
    if (body.progressCurrent !== undefined) {
      const cap = body.progressTarget ?? existing.progressTarget ?? 1_000_000;
      if (typeof body.progressCurrent !== "number" || body.progressCurrent < 0 || body.progressCurrent > cap) {
        return NextResponse.json({ error: "Invalid progress" }, { status: 400 });
      }
      updates.progressCurrent = Math.round(body.progressCurrent);
    }
    if (body.details !== undefined) updates.details = cleanDetails(body.details);
    if (body.color !== undefined) updates.color = typeof body.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(body.color) ? body.color : null;
    if (body.parentId !== undefined) updates.parentId = body.parentId;
    if (body.sortOrder !== undefined) updates.sortOrder = Number.isFinite(body.sortOrder) ? Math.round(body.sortOrder as number) : 0;
    if (body.tags !== undefined) {
      const clean = Array.isArray(body.tags)
        ? [...new Set(body.tags.filter((t): t is string => typeof t === "string").map((t) => t.trim().toLowerCase()).filter((t) => t && t.length <= 24))].slice(0, 10)
        : [];
      updates.tags = clean.length ? clean : null;
    }
    if (body.sessionsTarget !== undefined) {
      if (body.sessionsTarget === null) {
        updates.sessionsTarget = null;
      } else {
        if (typeof body.sessionsTarget !== "number" || body.sessionsTarget <= 0 || body.sessionsTarget > 10_000) {
          return NextResponse.json({ error: "Invalid sessions target" }, { status: 400 });
        }
        updates.sessionsTarget = Math.round(body.sessionsTarget);
      }
    }
    if (body.hiddenFromToday !== undefined) updates.hiddenFromToday = Boolean(body.hiddenFromToday);
    if (body.checklist !== undefined) {
      updates.checklist = Array.isArray(body.checklist)
        ? body.checklist
            .filter((c): c is { id?: string; text: string; done?: boolean } => typeof c?.text === "string" && c.text.trim().length > 0)
            .slice(0, 50)
            .map((c) => ({
              id: c.id && isValidUUID(c.id) ? c.id : crypto.randomUUID(),
              text: c.text.trim().slice(0, 300),
              done: c.done === true,
            }))
        : null;
      if (updates.checklist && (updates.checklist as unknown[]).length === 0) updates.checklist = null;
    }

    const [updated] = await db
      .update(schema.goals)
      .set(updates)
      .where(and(eq(schema.goals.id, body.id), eq(schema.goals.userId, session.userId)))
      .returning();

    // ── "test" tag ⇄ shadow homework ─────────────────────────────────
    // A study-target goal needs a homework row so the Plan sheet can pick it
    // and sessions count against it (subjects[].hw). Created on first tag,
    // deleted when the tag comes off.
    const finalTags = updated.tags ?? [];
    const wantsTest = finalTags.includes("test") && (updated.sessionsTarget ?? 0) > 0;
    if (wantsTest && !updated.homeworkId) {
      const [hwRow] = await db
        .insert(schema.homeworks)
        .values({
          userId: session.userId,
          title: `Study for: ${updated.title}`.slice(0, 200),
          description: `Auto-linked study target for the goal "${updated.title.slice(0, 120)}"`,
          dueDate: updated.targetDate ?? "2099-12-31",
          kind: "study",
        })
        .returning({ id: schema.homeworks.id });
      if (hwRow) {
        const [withHw] = await db
          .update(schema.goals)
          .set({ homeworkId: hwRow.id })
          .where(eq(schema.goals.id, updated.id))
          .returning();
        return NextResponse.json({ goal: withHw ?? updated });
      }
    } else if (!wantsTest && updated.homeworkId) {
      await db
        .delete(schema.homeworks)
        .where(and(eq(schema.homeworks.id, updated.homeworkId), eq(schema.homeworks.userId, session.userId)));
      const [cleared] = await db
        .update(schema.goals)
        .set({ homeworkId: null })
        .where(eq(schema.goals.id, updated.id))
        .returning();
      return NextResponse.json({ goal: cleared ?? updated });
    }

    return NextResponse.json({ goal: updated });
  } catch (err) {
    logError(err, { route: "goals", method: "PATCH" });
    return NextResponse.json({ error: "Failed to update goal" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(request.headers);
    if (!await checkRateLimitAsync("goals-delete", ip, 20, 60 * 60 * 1000)) {
      return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    }

    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Goal ID is required" }, { status: 400 });
    }

    // Verify ownership before delete (cascade will handle children)
    const [existing] = await db
      .select({ id: schema.goals.id, homeworkId: schema.goals.homeworkId })
      .from(schema.goals)
      .where(and(eq(schema.goals.id, id), eq(schema.goals.userId, session.userId)))
      .limit(1);
    if (!existing) {
      return NextResponse.json({ error: "Goal not found" }, { status: 404 });
    }

    await db.delete(schema.goals).where(and(eq(schema.goals.id, id), eq(schema.goals.userId, session.userId)));
    // A "test" goal's shadow homework goes with it.
    if (existing.homeworkId) {
      await db
        .delete(schema.homeworks)
        .where(and(eq(schema.homeworks.id, existing.homeworkId), eq(schema.homeworks.userId, session.userId)));
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    logError(err, { route: "goals", method: "DELETE" });
    return NextResponse.json({ error: "Failed to delete goal" }, { status: 500 });
  }
}
