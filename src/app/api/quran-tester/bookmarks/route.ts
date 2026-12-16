import { NextRequest, NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimitAsync } from "@/lib/rateLimit";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";

/**
 * GET /api/quran-tester/bookmarks — the user's labeled mushaf page marks.
 * LocalStorage is the offline cache; this copy follows the account across
 * devices (and survives reinstalls).
 */
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!await checkRateLimitAsync("qt-bookmarks", getClientIp(request.headers), 30, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  try {
    const rows = await db
      .select({
        clientId: schema.quranTesterBookmarks.clientId,
        page: schema.quranTesterBookmarks.page,
        label: schema.quranTesterBookmarks.label,
        updatedAt: schema.quranTesterBookmarks.updatedAt,
      })
      .from(schema.quranTesterBookmarks)
      .where(eq(schema.quranTesterBookmarks.userId, session.userId))
      .orderBy(schema.quranTesterBookmarks.updatedAt);
    return NextResponse.json({ bookmarks: rows });
  } catch (err) {
    logError(err, { route: "quran-tester/bookmarks:get" });
    return NextResponse.json({ error: "Failed to load." }, { status: 500 });
  }
}

/** POST — add a bookmark, or re-point it (upsert on user+clientId). */
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!await checkRateLimitAsync("qt-bookmarks", getClientIp(request.headers), 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  try {
    const body = await request.json().catch(() => null);
    const clientId = typeof body?.clientId === "string" ? body.clientId.slice(0, 64) : "";
    const page = Number(body?.page);
    const label = typeof body?.label === "string" ? body.label.trim().slice(0, 80) : "";
    if (!clientId || !Number.isInteger(page) || page < 1 || page > 604 || !label) {
      return NextResponse.json({ error: "Invalid bookmark." }, { status: 400 });
    }
    await db
      .insert(schema.quranTesterBookmarks)
      .values({ userId: session.userId, clientId, page, label })
      .onConflictDoUpdate({
        target: [schema.quranTesterBookmarks.userId, schema.quranTesterBookmarks.clientId],
        set: { page, label, updatedAt: new Date() },
      });
    return NextResponse.json({ ok: true });
  } catch (err) {
    logError(err, { route: "quran-tester/bookmarks:post" });
    return NextResponse.json({ error: "Failed to save." }, { status: 500 });
  }
}

/** DELETE — remove a bookmark by clientId. */
export async function DELETE(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!await checkRateLimitAsync("qt-bookmarks", getClientIp(request.headers), 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  try {
    const body = await request.json().catch(() => null);
    const clientId = typeof body?.clientId === "string" ? body.clientId.slice(0, 64) : "";
    if (!clientId) {
      return NextResponse.json({ error: "Invalid bookmark." }, { status: 400 });
    }
    await db
      .delete(schema.quranTesterBookmarks)
      .where(and(
        eq(schema.quranTesterBookmarks.userId, session.userId),
        eq(schema.quranTesterBookmarks.clientId, clientId),
      ));
    return NextResponse.json({ ok: true });
  } catch (err) {
    logError(err, { route: "quran-tester/bookmarks:delete" });
    return NextResponse.json({ error: "Failed to delete." }, { status: 500 });
  }
}
