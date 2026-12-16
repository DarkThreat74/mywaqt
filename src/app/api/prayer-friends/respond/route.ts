import { NextRequest, NextResponse } from "next/server";
import { eq, and, or, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimitAsync } from "@/lib/rateLimit";
import { sendPrayerPush } from "@/lib/notifications/push";
import { FRIEND_REQUEST_TTL_MS } from "@/lib/friend-requests";

export const dynamic = "force-dynamic";

// POST /api/prayer-friends/respond — accept or reject a friend request
// Body: { requestId: string, action: "accept" | "reject" }
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const ip = getClientIp(request.headers);
  if (!await checkRateLimitAsync("prayer-friend-respond", ip, 20, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const { requestId, action } = body as { requestId?: string; action?: string };

  if (!requestId || typeof requestId !== "string") {
    return NextResponse.json({ error: "Missing request ID." }, { status: 400 });
  }

  if (action !== "accept" && action !== "reject") {
    return NextResponse.json({ error: "Invalid action. Use 'accept' or 'reject'." }, { status: 400 });
  }

  // Find the pending request — must be addressed to the current user
  const [friendReq] = await db
    .select({
      id: schema.prayerFriends.id,
      userId: schema.prayerFriends.userId,
      friendId: schema.prayerFriends.friendId,
      status: schema.prayerFriends.status,
      createdAt: schema.prayerFriends.createdAt,
    })
    .from(schema.prayerFriends)
    .where(
      and(
        eq(schema.prayerFriends.id, requestId),
        eq(schema.prayerFriends.friendId, session.userId),
      ),
    )
    .limit(1);

  if (!friendReq) {
    return NextResponse.json({ error: "Request not found." }, { status: 404 });
  }

  if (friendReq.status !== "pending") {
    return NextResponse.json({ error: `Request already ${friendReq.status}.` }, { status: 409 });
  }

  // 72h expiry is enforced here too — a stale pending row can't be accepted.
  if (Date.now() - new Date(friendReq.createdAt).getTime() > FRIEND_REQUEST_TTL_MS) {
    await db
      .update(schema.prayerFriends)
      .set({ status: "expired", respondedAt: new Date() })
      .where(eq(schema.prayerFriends.id, requestId));
    return NextResponse.json({ error: "This request has expired." }, { status: 410 });
  }

  if (action === "accept") {
    // A block in EITHER direction vetoes the accept — otherwise a blocked
    // requester could be re-friended and regain messaging + status access.
    const [block] = await db
      .select({ id: schema.prayerBlocks.id })
      .from(schema.prayerBlocks)
      .where(
        or(
          and(eq(schema.prayerBlocks.userId, session.userId), eq(schema.prayerBlocks.blockedUserId, friendReq.userId)),
          and(eq(schema.prayerBlocks.userId, friendReq.userId), eq(schema.prayerBlocks.blockedUserId, session.userId)),
        ),
      )
      .limit(1);
    if (block) {
      return NextResponse.json({ error: "Cannot accept this request." }, { status: 403 });
    }

    // Cap accepted friends at 100 for both parties — bounds fan-out
    const [myCount, theirCount] = await Promise.all([
      db
        .select({ id: schema.prayerFriends.id })
        .from(schema.prayerFriends)
        .where(and(eq(schema.prayerFriends.userId, session.userId), eq(schema.prayerFriends.status, "accepted"))),
      db
        .select({ id: schema.prayerFriends.id })
        .from(schema.prayerFriends)
        .where(and(eq(schema.prayerFriends.userId, friendReq.userId), eq(schema.prayerFriends.status, "accepted"))),
    ]);
    if (myCount.length >= 100 || theirCount.length >= 100) {
      return NextResponse.json(
        { error: "One of you has reached the 100-friend limit." },
        { status: 429 },
      );
    }

    // The pending-guard UPDATE lands FIRST: a racing reject that slipped
    // between our SELECT and here must win — otherwise the requester gets
    // "accepted" + a reverse row while their own row reads rejected, and the
    // friendship is one-way. Reverse upsert only runs once accept is real.
    const [won] = await db
      .update(schema.prayerFriends)
      .set({ status: "accepted", respondedAt: new Date() })
      .where(and(eq(schema.prayerFriends.id, requestId), eq(schema.prayerFriends.status, "pending")))
      .returning({ id: schema.prayerFriends.id });
    if (!won) {
      return NextResponse.json({ error: "Request already resolved." }, { status: 409 });
    }

    await db
      .insert(schema.prayerFriends)
      .values({
        userId: session.userId,
        friendId: friendReq.userId,
        status: "accepted",
        respondedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [schema.prayerFriends.userId, schema.prayerFriends.friendId],
        set: { status: "accepted", respondedAt: new Date() },
      });

    // Notify the original requester that their request was accepted
    try {
      const [accepter] = await db
        .select({ firstName: schema.users.firstName, displayName: schema.users.displayName })
        .from(schema.users)
        .where(eq(schema.users.id, session.userId))
        .limit(1);

      const accepterName = accepter?.firstName || accepter?.displayName || "Someone";

      await db.insert(schema.appNotifications).values({
        userId: friendReq.userId,
        type: "friend_accepted",
        title: "Friend request accepted",
        body: `${accepterName} accepted your friend request.`,
      });

      const subs = await db
        .select()
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.userId, friendReq.userId));

      const expiredIds: string[] = [];
      for (const sub of subs) {
        try {
          const r = await sendPrayerPush(sub, JSON.stringify({
            title: "Friend request accepted",
            body: `${accepterName} accepted your friend request on Waqt!`,
            url: "/prayer",
          }));
          if (r.expired) expiredIds.push(sub.id);
        } catch { /* one dead sub must not starve the rest */ }
      }
      if (expiredIds.length > 0) {
        await db.delete(schema.pushSubscriptions).where(inArray(schema.pushSubscriptions.id, expiredIds));
      }
    } catch {
      // Push is best-effort
    }

    return NextResponse.json({ ok: true, status: "accepted" });
  } else {
    // Reject — pending guard so a racing accept isn't stomped.
    const [won] = await db
      .update(schema.prayerFriends)
      .set({ status: "rejected", respondedAt: new Date() })
      .where(and(eq(schema.prayerFriends.id, requestId), eq(schema.prayerFriends.status, "pending")))
      .returning({ id: schema.prayerFriends.id });
    if (!won) {
      return NextResponse.json({ error: "Request already resolved." }, { status: 409 });
    }

    return NextResponse.json({ ok: true, status: "rejected" });
  }
}
