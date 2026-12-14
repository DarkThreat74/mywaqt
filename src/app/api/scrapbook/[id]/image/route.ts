import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { isValidUUID } from "@/lib/validation";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    if (!isValidUUID(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const [row] = await db
      .select({ photoData: schema.scrapbookItems.photoData, photoMime: schema.scrapbookItems.photoMime })
      .from(schema.scrapbookItems)
      .where(and(eq(schema.scrapbookItems.id, id), eq(schema.scrapbookItems.userId, session.userId)))
      .limit(1);
    if (!row?.photoData || !row.photoMime) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return new NextResponse(Buffer.from(row.photoData, "base64"), {
      headers: {
        "Content-Type": row.photoMime,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    logError(err, { route: "scrapbook/image" });
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}
