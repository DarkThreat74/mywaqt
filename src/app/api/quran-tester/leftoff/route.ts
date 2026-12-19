import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimitAsync } from "@/lib/rateLimit";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";

function validEntries(raw: unknown): { s: number; a: number; w: number; at: number }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (e): e is { s: number; a: number; w: number; at: number } =>
        Number.isInteger(e?.s) && e.s >= 1 && e.s <= 114 &&
        Number.isInteger(e?.a) && e.a >= 1 &&
        Number.isInteger(e?.w) && e.w >= 0 &&
        typeof e?.at === "number",
    )
    .slice(0, 3);
}

/**
 * GET /api/quran-tester/leftoff — the user's ≤3 recent reading stops.
 * LocalStorage is the offline cache; this copy follows the account across
 * devices. Whole-document last-writer-wins via `updatedAt`.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!await checkRateLimitAsync("qt-leftoff", getClientIp(request.headers), 30, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  try {
    const rows = await db
      .select({ entries: schema.quranTesterLeftoff.entries, updatedAt: schema.quranTesterLeftoff.updatedAt })
      .from(schema.quranTesterLeftoff)
      .where(eq(schema.quranTesterLeftoff.userId, session.userId));
    return NextResponse.json(rows[0] ?? { entries: [], updatedAt: null });
  } catch (err) {
    logError(err, { route: "quran-tester/leftoff:get" });
    return NextResponse.json({ error: "Failed to load." }, { status: 500 });
  }
}

/** PUT — replace the whole trail (upsert on userId). */
export async function PUT(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!await checkRateLimitAsync("qt-leftoff", getClientIp(request.headers), 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  try {
    const body = await request.json().catch(() => null);
    const entries = validEntries(body?.entries);
    await db
      .insert(schema.quranTesterLeftoff)
      .values({ userId: session.userId, entries })
      .onConflictDoUpdate({
        target: schema.quranTesterLeftoff.userId,
        set: { entries, updatedAt: new Date() },
      });
    return NextResponse.json({ ok: true });
  } catch (err) {
    logError(err, { route: "quran-tester/leftoff:put" });
    return NextResponse.json({ error: "Failed to save." }, { status: 500 });
  }
}
