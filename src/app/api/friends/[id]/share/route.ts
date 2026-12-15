import { createHash, randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { isValidUUID } from "@/lib/validation";
import { SITE_DOMAIN } from "@/lib/site-config";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

// Share status for the friend sheet — lets the owner see (and revoke) a live
// link. Returns only share metadata: tokens are hashed, so the URL itself is
// unrecoverable after creation, and no friend fields ever leave this route.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [share] = await db.select({ createdAt: schema.friendProfileShares.createdAt })
    .from(schema.friendProfileShares)
    .where(and(eq(schema.friendProfileShares.friendId, id), eq(schema.friendProfileShares.userId, session.userId), isNull(schema.friendProfileShares.revokedAt)))
    .orderBy(desc(schema.friendProfileShares.createdAt)).limit(1);
  return NextResponse.json({ active: !!share, createdAt: share?.createdAt ?? null });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const [friend] = await db.select({ id: schema.friends.id }).from(schema.friends).where(and(eq(schema.friends.id, id), eq(schema.friends.userId, session.userId))).limit(1);
  if (!friend) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => ({}));
  const skin = body?.skin === "classic" || body?.skin === "sketchbook" ? body.skin : null;
  const includeNotes = typeof body?.includeNotes === "boolean" ? body.includeNotes : true;
  const token = randomBytes(32).toString("base64url");
  await db.insert(schema.friendProfileShares).values({ userId: session.userId, friendId: id, tokenHash: hash(token), skin, includeNotes });
  // Always share the real domain — env.appUrl is the dev origin and leaks
  // dead localhost links into share sheets.
  return NextResponse.json({ url: `https://${SITE_DOMAIN}/friend-share/${token}` });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  await db.update(schema.friendProfileShares).set({ revokedAt: new Date() }).where(and(eq(schema.friendProfileShares.friendId, id), eq(schema.friendProfileShares.userId, session.userId)));
  return NextResponse.json({ ok: true });
}
