import { NextRequest, NextResponse } from "next/server";
import { eq, and, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// GET /api/qadaa — get the user's per-salah qadaa ledger
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit("qadaa", getClientIp(request.headers), 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const [ledger] = await db
    .select()
    .from(schema.qadaaLedger)
    .where(eq(schema.qadaaLedger.userId, session.userId))
    .limit(1);

  if (!ledger) {
    return NextResponse.json({
      fajrOwed: 0,
      dhuhrOwed: 0,
      asrOwed: 0,
      maghribOwed: 0,
      ishaOwed: 0,
      setupCompleted: false,
    });
  }

  // Review pool — two kinds of rows surface in the "add to qadaa" card:
  //   missed  — prayers the user explicitly marked missed since the waterline
  //   pending — prayers from fully-past days that were never marked at all
  //             (assumed_prayed is retired; these are the honest unmarked).
  const waterline = ledger.unloggedSeenThrough ?? new Date(0);
  const markedExpr = sql`coalesce(${schema.prayerLog.markedAt}, ${schema.prayerLog.lastCheckinAt}, ${schema.prayerLog.date}::timestamptz)`;

  // The user's local "today" — pending rows for today are still open
  // windows, so only strictly-past dates count as unmarked.
  const [ps] = await db
    .select({ timezone: schema.prayerSettings.timezone })
    .from(schema.prayerSettings)
    .where(eq(schema.prayerSettings.userId, session.userId))
    .limit(1);
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: ps?.timezone || "UTC" });

  const rows = await db
    .select({ date: schema.prayerLog.date, prayerName: schema.prayerLog.prayerName, status: schema.prayerLog.status })
    .from(schema.prayerLog)
    .where(
      and(
        eq(schema.prayerLog.userId, session.userId),
        sql`(${schema.prayerLog.status} = 'missed' OR (${schema.prayerLog.status} = 'pending' AND ${schema.prayerLog.date} < ${todayStr}))`,
        sql`${markedExpr} > ${waterline}`,
      ),
    )
    .orderBy(schema.prayerLog.date);

  const unloggedByPrayer: Record<string, number> = {};
  const unloggedRows: { date: string; prayerName: string }[] = [];
  for (const r of rows) {
    unloggedByPrayer[r.prayerName] = (unloggedByPrayer[r.prayerName] ?? 0) + 1;
    unloggedRows.push({ date: String(r.date), prayerName: r.prayerName });
  }
  const unloggedMissed = unloggedRows.length;

  return NextResponse.json({
    fajrOwed: ledger.fajrOwed,
    dhuhrOwed: ledger.dhuhrOwed,
    asrOwed: ledger.asrOwed,
    maghribOwed: ledger.maghribOwed,
    ishaOwed: ledger.ishaOwed,
    setupCompleted: ledger.setupCompleted,
    balighDate: ledger.balighDate ?? null,
    balighAge: ledger.balighAge ?? null,
    initialOwed: ledger.initialOwed ?? null,
    unloggedMissed,
    unloggedByPrayer,
    unloggedRows,
  });
}
