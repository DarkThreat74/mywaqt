import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { isValidUUID } from "@/lib/validation";

export const dynamic = "force-dynamic";

async function myRole(groupId: string, userId: string) {
  const [m] = await db
    .select({ role: schema.jamaahMembers.role })
    .from(schema.jamaahMembers)
    .where(and(eq(schema.jamaahMembers.groupId, groupId), eq(schema.jamaahMembers.userId, userId)))
    .limit(1);
  return m?.role ?? null;
}

/** PATCH { userId, role: 'admin'|'member' } — promote/demote. Owner only. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah-admin", getClientIp(request.headers), 30, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });

  if (await myRole(id, session.userId) !== "owner") {
    return NextResponse.json({ error: "Only the owner can change roles." }, { status: 403 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const { userId, role } = body as { userId?: string; role?: string };
  if (!userId || !isValidUUID(userId) || (role !== "admin" && role !== "member")) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  // Owner's own row is immutable — ownership transfers separately, never demotes itself.
  if (userId === session.userId) {
    return NextResponse.json({ error: "You can't change your own owner role." }, { status: 400 });
  }

  await db
    .update(schema.jamaahMembers)
    .set({ role })
    .where(and(eq(schema.jamaahMembers.groupId, id), eq(schema.jamaahMembers.userId, userId)));
  return NextResponse.json({ ok: true });
}

/** DELETE ?userId= — remove a member (admin/owner) or leave (self). */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const target = request.nextUrl.searchParams.get("userId") ?? session.userId;
  if (!isValidUUID(target)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const role = await myRole(id, session.userId);
  if (!role) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const removingSelf = target === session.userId;
  if (!removingSelf && role !== "owner" && role !== "admin") {
    return NextResponse.json({ error: "Only an admin can remove members." }, { status: 403 });
  }
  // Admins can remove members but not each other or the owner.
  if (!removingSelf && role === "admin") {
    const targetRole = await myRole(id, target);
    if (targetRole === "owner" || targetRole === "admin") {
      return NextResponse.json({ error: "Only the owner can remove an admin." }, { status: 403 });
    }
  }
  // Owner can't leave without deleting or transferring — keep it simple: they can't leave.
  if (removingSelf && role === "owner") {
    return NextResponse.json({ error: "The owner can't leave — transfer ownership or delete the group." }, { status: 400 });
  }

  await db
    .delete(schema.jamaahMembers)
    .where(and(
      eq(schema.jamaahMembers.groupId, id),
      eq(schema.jamaahMembers.userId, target),
      ne(schema.jamaahMembers.role, "owner"),
    ));
  return NextResponse.json({ ok: true });
}
