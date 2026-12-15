import { createHash } from "crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { isValidUUID } from "@/lib/validation";

export const dynamic = "force-dynamic";

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

// Serves a scrapbook photo on a public share link — only when the item is a
// polaroid whose taggedFriendIds contain the shared friend. The token hash
// is the capability; nothing else about the owner's scrapbook leaks.
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  if (!isValidUUID(id)) return new Response("Not found", { status: 404 });
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [share] = await db
    .select({ friendId: schema.friendProfileShares.friendId, userId: schema.friendProfileShares.userId })
    .from(schema.friendProfileShares)
    .where(and(eq(schema.friendProfileShares.tokenHash, tokenHash), isNull(schema.friendProfileShares.revokedAt)))
    .limit(1);
  if (!share) return new Response("Not found", { status: 404 });
  const [row] = await db
    .select({ photoData: schema.scrapbookItems.photoData, photoMime: schema.scrapbookItems.photoMime })
    .from(schema.scrapbookItems)
    .where(and(
      eq(schema.scrapbookItems.id, id),
      eq(schema.scrapbookItems.userId, share.userId),
      eq(schema.scrapbookItems.kind, "polaroid"),
      sql`${schema.scrapbookItems.itemJson}->'taggedFriendIds' @> ${JSON.stringify([share.friendId])}::jsonb`,
    ))
    .limit(1);
  if (!row?.photoData || !row.photoMime || !IMAGE_MIMES.has(row.photoMime)) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(Buffer.from(row.photoData, "base64"), {
    headers: {
      "Content-Type": row.photoMime,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
