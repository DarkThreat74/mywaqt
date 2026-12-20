import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// "done" is deliberately absent — a crafted ?s=done could otherwise persist
// step='done' server-side and erase the user's real resume point.
const STEPS = new Set([
  "terms", "name", "avatar", "gender", "hayd", "theme", "location",
  "madhab", "hifidh", "notifications", "install", "tour", "celebrate", "guide",
]);

/** POST — persist the wizard position so onboarding resumes after logout. */
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request.headers);
  // Generous but bounded: the debounced saver can legitimately fire ~1/sec
  // during sustained typing — a tight cap would silently drop drafts.
  if (!checkRateLimit("onboarding-progress", ip, 240, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const { step, firstName, lastName, middleInitial } = body as {
    step?: string; firstName?: string; lastName?: string; middleInitial?: string;
  };
  if (typeof step !== "string" || !STEPS.has(step)) {
    return NextResponse.json({ error: "Invalid step." }, { status: 400 });
  }

  // Progress doubles as the server-side draft: any name fields typed so far
  // are saved with the step, so leaving mid-onboarding never loses answers.
  const fn = typeof firstName === "string" ? firstName.trim().slice(0, 50) : "";
  const ln = typeof lastName === "string" ? lastName.trim().slice(0, 50) : "";
  const mi = typeof middleInitial === "string" ? middleInitial.trim().slice(0, 1) : "";
  const set: Record<string, unknown> = { onboardingStep: step };
  if (fn) set.firstName = fn;
  if (ln) set.lastName = ln;
  if (mi) set.middleInitial = mi;
  if (fn || ln) set.displayName = [fn, ln].filter(Boolean).join(" ");

  // Incomplete rows only — a debounced write can land after /complete and
  // must not roll onboardingStep (or the name) back to mid-flow state.
  await db
    .update(schema.users)
    .set(set)
    .where(and(eq(schema.users.id, session.userId), eq(schema.users.onboardingCompleted, false)));
  try { revalidateTag(`user-gate-${session.userId}`, "max"); } catch { /* non-critical */ }
  return NextResponse.json({ ok: true });
}
