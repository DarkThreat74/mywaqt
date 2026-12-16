import { NextRequest, NextResponse } from "next/server";
import { eq, and, or, gt, ne } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { isValidUUID } from "@/lib/validation";
import { notifyUser, INVITE_TTL_MS, expireStaleMatches } from "@/lib/quran-match";

export const dynamic = "force-dynamic";

// POST /api/quran/match/[id]/respond — accept or decline a challenge.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request.headers);
  if (!checkRateLimit("quran-match-respond", ip, 30, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Invalid match." }, { status: 400 });

  let body: { accept?: boolean };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (typeof body.accept !== "boolean") {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  // Accepting a second match while one is live would strand the first — one
  // live match at a time. Expire abandoned actives before the check.
  if (body.accept) {
    await expireStaleMatches();
    const [live] = await db
      .select({ id: schema.quranMatches.id })
      .from(schema.quranMatches)
      .where(
        and(
          ne(schema.quranMatches.id, id),
          eq(schema.quranMatches.status, "active"),
          or(
            eq(schema.quranMatches.creatorId, session.userId),
            eq(schema.quranMatches.opponentId, session.userId),
          ),
        ),
      )
      .limit(1);
    if (live) {
      return NextResponse.json(
        { error: "Finish your current match first — or surrender it from the match pill." },
        { status: 409 },
      );
    }
  }

  const [updated] = await db
    .update(schema.quranMatches)
    .set(
      body.accept
        ? { status: "active", startedAt: new Date() }
        : { status: "declined", endedAt: new Date() },
    )
    .where(
      and(
        eq(schema.quranMatches.id, id),
        eq(schema.quranMatches.opponentId, session.userId), // only the challenged may respond
        eq(schema.quranMatches.status, "pending"),
        gt(schema.quranMatches.createdAt, new Date(Date.now() - INVITE_TTL_MS)),
      ),
    )
    .returning({ creatorId: schema.quranMatches.creatorId, game: schema.quranMatches.game });

  if (!updated) {
    // Lazily close stale pending invites so both sides see "expired", and a
    // fresh challenge can be sent without waiting for a sweeper.
    await db
      .update(schema.quranMatches)
      .set({ status: "expired", endedAt: new Date() })
      .where(
        and(
          eq(schema.quranMatches.id, id),
          eq(schema.quranMatches.opponentId, session.userId),
          eq(schema.quranMatches.status, "pending"),
        ),
      );
    return NextResponse.json({ error: "This challenge has expired." }, { status: 410 });
  }

  if (body.accept) {
    // The acceptor-side check above isn't enough: the CREATOR may have
    // entered a different live match since sending the invite. If so,
    // unwind this one to 'expired' (no rounds played, no rating) rather
    // than stranding the creator in two matches.
    const [creatorLive] = await db
      .select({ id: schema.quranMatches.id })
      .from(schema.quranMatches)
      .where(
        and(
          ne(schema.quranMatches.id, id),
          eq(schema.quranMatches.status, "active"),
          or(
            eq(schema.quranMatches.creatorId, updated.creatorId),
            eq(schema.quranMatches.opponentId, updated.creatorId),
          ),
        ),
      )
      .limit(1);
    if (creatorLive) {
      await db
        .update(schema.quranMatches)
        .set({ status: "expired", endedAt: new Date() })
        .where(eq(schema.quranMatches.id, id));
      return NextResponse.json(
        { error: "Your opponent is already in another match." },
        { status: 409 },
      );
    }

    const [me] = await db
      .select({ firstName: schema.users.firstName, displayName: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, session.userId))
      .limit(1);
    const name = me?.firstName || me?.displayName || "Your opponent";
    const base = updated.game === "mutashabih" ? "/mutashabihat" : "/quran";
    await notifyUser(updated.creatorId, "Challenge accepted", `${name} accepted — your match is on.`, `${base}?match=${id}`);
  } else {
    // Declines must notify too — a creator with the app closed would
    // otherwise never learn the invite died, and the inbox card just
    // vanishes on the next poll.
    const [me] = await db
      .select({ firstName: schema.users.firstName, displayName: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, session.userId))
      .limit(1);
    const name = me?.firstName || me?.displayName || "Your opponent";
    const base = updated.game === "mutashabih" ? "/mutashabihat" : "/quran";
    await notifyUser(updated.creatorId, "Challenge declined", `${name} can't play right now.`, base);
  }

  return NextResponse.json({ ok: true });
}
