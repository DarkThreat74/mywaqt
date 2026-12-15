import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { isValidUUID } from "@/lib/validation";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set(["note", "polaroid", "postcard"]);
const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 1_500_000;

function text(v: unknown, max: number) {
  return typeof v === "string" ? v.slice(0, max) : "";
}
function num(v: unknown, max: number) {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;
}
function bool(v: unknown) {
  return v === true;
}

function cleanItem(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !isValidUUID(item.id) || !KINDS.has(String(item.kind))) return null;
  const base = {
    id: item.id,
    kind: item.kind,
    createdAt: text(item.createdAt, 40) || new Date().toISOString(),
  };
  if (item.kind === "note") {
    return {
      ...base,
      text: text(item.text, 2_000).trim(),
      color: num(item.color, 20),
      paper: num(item.paper, 20),
      shape: num(item.shape, 20),
    };
  }
  if (item.kind === "polaroid") {
    return {
      ...base,
      pic: num(item.pic, 20),
      caption: text(item.caption, 120).trim(),
      scribble: bool(item.scribble),
      sticker: bool(item.sticker),
      ...(() => {
        const tags = Array.isArray(item.taggedFriends)
          ? item.taggedFriends
              .filter((t): t is { id: string; name: string } => !!t && typeof t === "object" && typeof (t as { id?: unknown }).id === "string" && isValidUUID((t as { id: string }).id))
              .slice(0, 20)
              .map((t) => ({ id: t.id, name: text(t.name, 80).trim() }))
          : [];
        return tags.length
          ? { taggedFriends: tags, taggedFriendIds: tags.map((t) => t.id) }
          : {};
      })(),
    };
  }
  return {
    ...base,
    to: text(item.to, 80).trim(),
    text: text(item.text, 2_000).trim(),
    flipped: bool(item.flipped),
  };
}

function imagePayload(raw: unknown, mime: unknown) {
  if (typeof raw !== "string" || typeof mime !== "string" || !IMAGE_MIMES.has(mime)) {
    return { data: null, mime: null };
  }
  const bytes = Buffer.from(raw, "base64");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error("Image is too large.");
  }
  return { data: raw, mime };
}

function toClient(row: typeof schema.scrapbookItems.$inferSelect) {
  return {
    ...(row.itemJson as Record<string, unknown>),
    id: row.id,
    kind: row.kind,
    createdAt: row.createdAt.toISOString(),
    ...(row.photoMime ? { imageUrl: `/api/scrapbook/${row.id}/image` } : {}),
  };
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const day = new URL(request.url).searchParams.get("date") ?? "";
    if (!DAY_RE.test(day)) return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    const rows = await db.select().from(schema.scrapbookItems)
      .where(and(eq(schema.scrapbookItems.userId, session.userId), eq(schema.scrapbookItems.day, day)))
      .orderBy(asc(schema.scrapbookItems.createdAt));
    return NextResponse.json({ items: rows.map(toClient) });
  } catch (err) {
    logError(err, { route: "scrapbook/GET" });
    return NextResponse.json({ error: "Failed to load scrapbook" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const ip = getClientIp(request.headers);
    if (!checkRateLimit("scrapbook-write", ip, 60, 15 * 60 * 1000)) {
      return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    }
    const body = await request.json().catch(() => null) as { date?: unknown; item?: unknown; imageData?: unknown; imageMime?: unknown } | null;
    if (!body || typeof body.date !== "string" || !DAY_RE.test(body.date)) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    const item = cleanItem(body.item);
    if (!item) return NextResponse.json({ error: "Invalid scrapbook item" }, { status: 400 });
    // A day that needs more than 60 scraps is a bug, not a diary — caps keep
    // a looped client or a token script from filling the table.
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.scrapbookItems)
      .where(and(eq(schema.scrapbookItems.userId, session.userId), eq(schema.scrapbookItems.day, body.date)));
    if (n >= 60) return NextResponse.json({ error: "That day is full — remove something first." }, { status: 400 });
    const photo = imagePayload(body.imageData, body.imageMime);
    const [row] = await db.insert(schema.scrapbookItems).values({
      id: item.id as string,
      userId: session.userId,
      day: body.date,
      kind: item.kind as string,
      itemJson: item,
      photoData: photo.data,
      photoMime: photo.mime,
    }).returning();
    return NextResponse.json({ item: toClient(row) }, { status: 201 });
  } catch (err) {
    logError(err, { route: "scrapbook/POST" });
    return NextResponse.json({ error: err instanceof Error && err.message === "Image is too large." ? err.message : "Failed to save scrapbook item" }, { status: err instanceof Error && err.message === "Image is too large." ? 413 : 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!isValidUUID(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const rows = await db.delete(schema.scrapbookItems)
      .where(and(eq(schema.scrapbookItems.id, id), eq(schema.scrapbookItems.userId, session.userId)))
      .returning({ id: schema.scrapbookItems.id });
    if (!rows.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    logError(err, { route: "scrapbook/DELETE" });
    return NextResponse.json({ error: "Failed to delete scrapbook item" }, { status: 500 });
  }
}
