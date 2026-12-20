import { NextRequest, NextResponse } from "next/server";
import { and, eq, gte, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { isValidUUID } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** GET — group detail: member list with roles + today's attendance board. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah", getClientIp(request.headers), 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const [myMembership] = await db
    .select({ role: schema.jamaahMembers.role, status: schema.jamaahMembers.status })
    .from(schema.jamaahMembers)
    .where(and(eq(schema.jamaahMembers.groupId, id), eq(schema.jamaahMembers.userId, session.userId)))
    .limit(1);
  if (!myMembership) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const [group] = await db
    .select({ id: schema.jamaahGroups.id, name: schema.jamaahGroups.name, ownerId: schema.jamaahGroups.ownerId, inviteCode: schema.jamaahGroups.inviteCode })
    .from(schema.jamaahGroups)
    .where(eq(schema.jamaahGroups.id, id))
    .limit(1);
  if (!group) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const memberRows = await db
    .select({
      userId: schema.jamaahMembers.userId,
      role: schema.jamaahMembers.role,
      status: schema.jamaahMembers.status,
      name: schema.users.firstName,
      displayName: schema.users.displayName,
      handle: schema.users.handle,
      avatarUrl: schema.users.avatarUrl,
    })
    .from(schema.jamaahMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.jamaahMembers.userId))
    .where(eq(schema.jamaahMembers.groupId, id));

  const memberIds = memberRows.filter((m) => m.status === "joined").map((m) => m.userId);

  // Today's + this week's check-ins for joined members — drives the board.
  const today = new Date().toISOString().slice(0, 10);
  const weekStart = new Date(Date.now() - new Date().getDay() * 86400000).toISOString().slice(0, 10);
  const checkins = memberIds.length
    ? await db
        .select({
          userId: schema.masjidCheckins.userId,
          date: schema.masjidCheckins.date,
          prayerName: schema.masjidCheckins.prayerName,
          masjidName: schema.masjidCheckins.masjidName,
          verified: schema.masjidCheckins.verified,
        })
        .from(schema.masjidCheckins)
        .where(and(inArray(schema.masjidCheckins.userId, memberIds), gte(schema.masjidCheckins.date, weekStart)))
    : [];

  return NextResponse.json({
    id: group.id,
    name: group.name,
    me: session.userId,
    isOwner: group.ownerId === session.userId,
    myRole: myMembership.role,
    // Invitees see members but not the code — joining first, then sharing.
    inviteCode: myMembership.status === "joined" ? group.inviteCode : null,
    today,
    members: memberRows.map((m) => ({
      id: m.userId,
      name: m.name || m.displayName || "Member",
      handle: m.handle,
      avatarUrl: m.avatarUrl,
      role: m.role,
      status: m.status,
    })),
    checkins,
  });
}

/** PATCH { name } — rename; owner or admin. DELETE — owner only, dissolves the group. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah-admin", getClientIp(request.headers), 30, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const [me] = await db
    .select({ role: schema.jamaahMembers.role })
    .from(schema.jamaahMembers)
    .where(and(eq(schema.jamaahMembers.groupId, id), eq(schema.jamaahMembers.userId, session.userId)))
    .limit(1);
  if (!me || (me.role !== "owner" && me.role !== "admin")) {
    return NextResponse.json({ error: "Only an admin can do that." }, { status: 403 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const name = String((body as { name?: unknown }).name ?? "").trim().slice(0, 60);
  if (name.length < 2) return NextResponse.json({ error: "Name too short." }, { status: 400 });

  await db.update(schema.jamaahGroups).set({ name }).where(eq(schema.jamaahGroups.id, id));
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const [group] = await db
    .select({ ownerId: schema.jamaahGroups.ownerId })
    .from(schema.jamaahGroups)
    .where(eq(schema.jamaahGroups.id, id))
    .limit(1);
  if (!group || group.ownerId !== session.userId) {
    return NextResponse.json({ error: "Only the owner can delete the group." }, { status: 403 });
  }
  await db.delete(schema.jamaahGroups).where(eq(schema.jamaahGroups.id, id));
  return NextResponse.json({ ok: true });
}
