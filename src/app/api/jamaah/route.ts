import { NextRequest, NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/** GET — groups I'm in (joined first, invites last). */
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah", getClientIp(request.headers), 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const memberships = await db
    .select({
      groupId: schema.jamaahMembers.groupId,
      role: schema.jamaahMembers.role,
      status: schema.jamaahMembers.status,
    })
    .from(schema.jamaahMembers)
    .where(eq(schema.jamaahMembers.userId, session.userId));

  if (memberships.length === 0) return NextResponse.json({ groups: [], invites: [] });

  const groups = await db
    .select({
      id: schema.jamaahGroups.id,
      name: schema.jamaahGroups.name,
      ownerId: schema.jamaahGroups.ownerId,
      inviteCode: schema.jamaahGroups.inviteCode,
    })
    .from(schema.jamaahGroups)
    .where(inArray(schema.jamaahGroups.id, memberships.map((m) => m.groupId)));

  // Member counts per group — one grouped query, not N+1.
  const counts = await db
    .select({ groupId: schema.jamaahMembers.groupId, userId: schema.jamaahMembers.userId })
    .from(schema.jamaahMembers)
    .where(inArray(schema.jamaahMembers.groupId, groups.map((g) => g.id)));
  const countOf = new Map<string, number>();
  for (const c of counts) countOf.set(c.groupId, (countOf.get(c.groupId) ?? 0) + 1);

  const byId = new Map(groups.map((g) => [g.id, g]));
  const joined: object[] = [];
  const invites: object[] = [];
  for (const m of memberships) {
    const g = byId.get(m.groupId);
    if (!g) continue;
    const row = {
      id: g.id, name: g.name, role: m.role,
      memberCount: countOf.get(g.id) ?? 0,
      isOwner: g.ownerId === session.userId,
      // Invite code only for members — an invitee who hasn't joined can't share it.
      ...(m.status === "joined" ? { inviteCode: g.inviteCode } : {}),
    };
    (m.status === "joined" ? joined : invites).push(row);
  }
  return NextResponse.json({ groups: joined, invites });
}

/** POST — create a group { name }. Creator becomes owner + joined member. */
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah-create", getClientIp(request.headers), 10, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const name = String((body as { name?: unknown }).name ?? "").trim().slice(0, 60);
  if (name.length < 2) {
    return NextResponse.json({ error: "Give the group a name (at least 2 characters)." }, { status: 400 });
  }

  // Retry-safe code generation — unique column is the backstop.
  for (let attempt = 0; attempt < 5; attempt++) {
    const inviteCode = randomBytes(4).toString("hex").toUpperCase(); // 8 chars
    try {
      const [g] = await db
        .insert(schema.jamaahGroups)
        .values({ name, ownerId: session.userId, inviteCode })
        .returning({ id: schema.jamaahGroups.id, inviteCode: schema.jamaahGroups.inviteCode });
      await db.insert(schema.jamaahMembers).values({
        groupId: g.id, userId: session.userId, role: "owner", status: "joined",
      });
      return NextResponse.json({ id: g.id, name, inviteCode: g.inviteCode });
    } catch (e) {
      if (!(e instanceof Error && /duplicate|unique/i.test(e.message))) throw e;
    }
  }
  return NextResponse.json({ error: "Couldn't create the group — try again." }, { status: 500 });
}
