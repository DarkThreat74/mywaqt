import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/** POST { code } — join a group by invite code. Idempotent. */
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah-join", getClientIp(request.headers), 20, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const code = String((body as { code?: unknown }).code ?? "").trim().toUpperCase();
  if (code.length < 4 || code.length > 16) {
    return NextResponse.json({ error: "That code doesn't look right." }, { status: 400 });
  }

  const [group] = await db
    .select({ id: schema.jamaahGroups.id, name: schema.jamaahGroups.name })
    .from(schema.jamaahGroups)
    .where(eq(schema.jamaahGroups.inviteCode, code))
    .limit(1);
  if (!group) return NextResponse.json({ error: "No group with that code." }, { status: 404 });

  try {
    await db.insert(schema.jamaahMembers).values({
      groupId: group.id, userId: session.userId, role: "member", status: "joined",
    });
  } catch (e) {
    if (e instanceof Error && /duplicate|unique/i.test(e.message)) {
      // Already a member — treat as success (idempotent join).
      return NextResponse.json({ ok: true, groupId: group.id, name: group.name, already: true });
    }
    throw e;
  }
  return NextResponse.json({ ok: true, groupId: group.id, name: group.name });
}
