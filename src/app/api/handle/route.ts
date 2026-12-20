import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * @handle — IG-style unique identity used by people search and games.
 *
 * GET  ?q=umar   → { available: true|false, normalized }
 * PUT  { handle } → claim it for the session user (one-way unique; changing
 *                   releases the old one for someone else)
 */

const HANDLE_RE = /^[a-z0-9](?:[a-z0-9._]{1,18}[a-z0-9])?$/;

export function normalizeHandle(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, "");
}

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request.headers);
  if (!checkRateLimit("handle-check", ip, 60, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const normalized = normalizeHandle(request.nextUrl.searchParams.get("q") ?? "");
  if (!HANDLE_RE.test(normalized)) {
    return NextResponse.json({ available: false, normalized });
  }
  const [row] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(sql`lower(${schema.users.handle}) = ${normalized}`)
    .limit(1);
  // Own handle counts as available so the form doesn't fight the current value.
  return NextResponse.json({ available: !row || row.id === session.userId, normalized });
}

export async function PUT(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request.headers);
  if (!checkRateLimit("handle-claim", ip, 20, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const normalized = normalizeHandle(typeof (body as { handle?: unknown }).handle === "string" ? (body as { handle: string }).handle : "");

  if (!HANDLE_RE.test(normalized)) {
    return NextResponse.json(
      { error: "Handles are 3–20 characters: letters, numbers, dots, underscores — no spaces." },
      { status: 400 },
    );
  }

  try {
    await db
      .update(schema.users)
      .set({ handle: normalized })
      .where(eq(schema.users.id, session.userId));
  } catch (e) {
    // Unique-index collision → someone else holds it (case-insensitive index).
    if (e instanceof Error && /users_handle_lower_uidx|duplicate/i.test(e.message)) {
      return NextResponse.json({ error: "That handle is taken." }, { status: 409 });
    }
    throw e;
  }
  return NextResponse.json({ ok: true, handle: normalized });
}
