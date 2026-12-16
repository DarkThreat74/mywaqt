import { NextRequest, NextResponse } from "next/server";
import { eq, and, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { isValidUUID } from "@/lib/validation";
import { getCorpus } from "@/lib/content/quran-server";
import { matchMode, tailOf } from "@/lib/mutashabih";
import { matchTarget, getMutashabihat } from "@/lib/content/mutashabihat-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/quran/match/[id]/answer { round, pick, ms } — stamps my answer.
 * Correctness is computed HERE, never trusted from the client — a self-
 * reported `correct: true` would farm ranked wins trivially.
 *  - trace game:  `pick` = chosen surah number → correct iff verse.s
 *  - mutashabih count:  `pick` = chosen count → correct iff instances.length
 *  - mutashabih ending: `pick` = chosen tail string → correct iff tailOf(target)
 *  - mutashabih homes:  `picks` = chosen surah numbers → correct iff the set
 *    exactly equals the family's distinct surah set
 * `ms` is self-reported ordering data — the 120s clamp + server timestamps
 * bound the honesty window. When both have answered, the winner resolves
 * atomically here.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request.headers);
  if (!checkRateLimit("quran-match-answer", ip, 60, 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!isValidUUID(id)) return NextResponse.json({ error: "Invalid match." }, { status: 400 });

  let body: { round?: number; pick?: number | string; picks?: number[]; ms?: number };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const { round } = body;
  const ms = Math.max(0, Math.min(Math.round(body.ms ?? 0), 120_000));
  if (!Number.isInteger(round) || round! < 1 || round! > 20) {
    return NextResponse.json({ error: "Invalid answer." }, { status: 400 });
  }

  const [m] = await db
    .select()
    .from(schema.quranMatches)
    .where(eq(schema.quranMatches.id, id))
    .limit(1);
  if (!m || m.status !== "active") {
    return NextResponse.json({ error: "Match not active." }, { status: 409 });
  }
  const meIsCreator = m.creatorId === session.userId;
  if (!meIsCreator && m.opponentId !== session.userId) {
    return NextResponse.json({ error: "Not your match." }, { status: 403 });
  }

  const [r] = await db
    .select()
    .from(schema.quranMatchRounds)
    .where(and(eq(schema.quranMatchRounds.matchId, id), eq(schema.quranMatchRounds.round, round!)))
    .limit(1);
  if (!r || !r.startedAt || r.resolvedAt) {
    return NextResponse.json({ error: "Round not open." }, { status: 409 });
  }

  // Judge the answer server-side — never trust a client-reported verdict.
  let correct: boolean;
  if (m.game === "mutashabih") {
    const fam = getMutashabihat()[r.verseIdx];
    if (!fam) return NextResponse.json({ error: "Round not open." }, { status: 409 });
    const mode = matchMode(round!);
    if (mode === "count") {
      correct = typeof body.pick === "number" && body.pick === fam.instances.length;
    } else if (mode === "ending") {
      const tIdx = matchTarget(m.seed, round!, r.verseIdx);
      const expected = tailOf(fam.instances[tIdx]);
      correct = typeof body.pick === "string" && body.pick === expected;
    } else {
      // homes — the picked surah set must equal the family's full set
      const expected = new Set(fam.instances.map((i) => i.s));
      const got = Array.isArray(body.picks) ? new Set(body.picks) : new Set<number>();
      correct = got.size === expected.size && [...expected].every((s) => got.has(s));
    }
  } else {
    const verse = getCorpus().verses[r.verseIdx];
    if (!verse) return NextResponse.json({ error: "Round not open." }, { status: 409 });
    correct = typeof body.pick === "number" && body.pick === verse.s;
  }

  // Conditional stamp — an already-answered column refuses overwrite.
  const myCol = meIsCreator ? schema.quranMatchRounds.creatorCorrect : schema.quranMatchRounds.opponentCorrect;
  const [updated] = await db
    .update(schema.quranMatchRounds)
    .set(
      meIsCreator
        ? { creatorCorrect: correct, creatorMs: ms }
        : { opponentCorrect: correct, opponentMs: ms },
    )
    .where(
      and(
        eq(schema.quranMatchRounds.matchId, id),
        eq(schema.quranMatchRounds.round, round!),
        isNull(myCol),
      ),
    )
    .returning({ round: schema.quranMatchRounds.round });
  if (!updated) {
    return NextResponse.json({ error: "Already answered." }, { status: 409 });
  }

  // Resolve as soon as the outcome is known: both answered, OR anyone
  // answered correctly — first correct takes the round, so the loser
  // still thinking shouldn't stall the match (90s felt like a hang).
  const theirsDone = meIsCreator ? r.opponentCorrect !== null : r.creatorCorrect !== null;
  if (theirsDone || correct) {
    // The winner is computed INSIDE the update, against the row's latest
    // values — our `r` snapshot can predate the opponent's committed answer,
    // and resolving from it would hand the round to the wrong player. The
    // resolvedAt IS NULL guard still makes concurrent resolves single-write.
    const cc = schema.quranMatchRounds.creatorCorrect;
    const oc = schema.quranMatchRounds.opponentCorrect;
    const cm = schema.quranMatchRounds.creatorMs;
    const om = schema.quranMatchRounds.opponentMs;
    await db
      .update(schema.quranMatchRounds)
      .set({
        winnerId: sql`CASE
          WHEN ${cc} IS TRUE AND ${oc} IS NOT TRUE THEN ${m.creatorId}::uuid
          WHEN ${oc} IS TRUE AND ${cc} IS NOT TRUE THEN ${m.opponentId}::uuid
          WHEN ${cc} IS TRUE AND ${oc} IS TRUE
            THEN CASE WHEN ${cm} <= ${om} THEN ${m.creatorId}::uuid ELSE ${m.opponentId}::uuid END
          ELSE NULL END`,
        resolvedAt: new Date(),
      })
      .where(and(
        eq(schema.quranMatchRounds.matchId, id),
        eq(schema.quranMatchRounds.round, round!),
        isNull(schema.quranMatchRounds.resolvedAt),
      ));
  }

  return NextResponse.json({ ok: true });
}
