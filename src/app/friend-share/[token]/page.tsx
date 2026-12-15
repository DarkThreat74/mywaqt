import Link from "next/link";
import { createHash } from "crypto";
import { and, desc, eq, isNull, sql, asc } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import ShareLinkExpired from "@/components/share-link-expired";
import ShareView from "./ShareView";

export const dynamic = "force-dynamic";
export const metadata = { title: "Shared friend profile · Waqt", robots: { index: false, follow: false } };

// Public share pages get a hard payload budget — base64 photos inline at
// ~1.33×, and an unbounded gallery was pushing pages past a megabyte.
const PHOTO_BUDGET = 600_000; // total base64 chars across avatar + gallery
const GALLERY_LIMIT = 12;
const MET_LABELS: Record<string, string> = {
  childhood: "childhood", family: "family", school: "school", masjid: "the masjid",
  work: "work", neighbor: "the neighborhood", mutual: "a mutual friend",
  sports: "sports", travel: "travel", online: "online", other: "somewhere along the way",
};

export default async function FriendSharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [share] = await db.select({
    friendId: schema.friendProfileShares.friendId,
    userId: schema.friendProfileShares.userId,
    skin: schema.friendProfileShares.skin,
    includeNotes: schema.friendProfileShares.includeNotes,
  }).from(schema.friendProfileShares)
    .where(and(eq(schema.friendProfileShares.tokenHash, tokenHash), isNull(schema.friendProfileShares.revokedAt))).limit(1);
  if (!share) return <ShareLinkExpired />;
  // Owner-scoped: never render a friend row that belongs to someone else.
  const [friend] = await db.select({
    name: schema.friends.name,
    groupLabel: schema.friends.groupLabel,
    metTag: schema.friends.metTag,
    photoData: schema.friends.photoData,
    photoMime: schema.friends.photoMime,
    notes: schema.friends.notes,
  })
    .from(schema.friends)
    .where(and(eq(schema.friends.id, share.friendId), eq(schema.friends.userId, share.userId))).limit(1);
  if (!friend) return <ShareLinkExpired />;
  const avatarOk = !!(friend.photoData && friend.photoMime && friend.photoData.length <= PHOTO_BUDGET);
  const photo = avatarOk ? `data:${friend.photoMime};base64,${friend.photoData}` : null;
  const avatarSize = avatarOk ? friend.photoData!.length : 0;
  // Past profile photos — the same gallery the owner sees, minus the current
  // avatar (already shown up top) and anything over the payload budget.
  const candidates = (await db.select({ data: schema.friendPhotos.photoData, mime: schema.friendPhotos.photoMime, createdAt: schema.friendPhotos.createdAt }).from(schema.friendPhotos)
    .where(and(eq(schema.friendPhotos.friendId, share.friendId), eq(schema.friendPhotos.userId, share.userId)))
    .orderBy(desc(schema.friendPhotos.createdAt)).limit(GALLERY_LIMIT))
    .filter((g) => g.data !== friend.photoData);
  const gallery = candidates
    .filter((_, i) => avatarSize + candidates.slice(0, i + 1).reduce((s, g) => s + g.data.length, 0) <= PHOTO_BUDGET)
    .map((g) => ({ src: `data:${g.mime};base64,${g.data}`, createdAt: g.createdAt.toISOString() }));

  // Hangouts where this friend was tagged — the shared calendar backbone.
  const hangouts = (await db.select({
    id: schema.events.id,
    title: schema.events.title,
    startAt: schema.events.startAt,
    placeName: schema.events.tagPlaceName,
    placeAddress: schema.events.tagPlaceAddress,
  }).from(schema.events)
    .where(and(
      eq(schema.events.userId, share.userId),
      sql`(${schema.events.hangoutFriendId} = ${share.friendId} OR ${schema.events.hangoutFriendIds} @> ARRAY[${share.friendId}]::uuid[])`,
    ))
    .orderBy(asc(schema.events.startAt)).limit(500))
    .map((e) => ({ id: e.id, title: e.title, startAt: e.startAt.toISOString(), placeName: e.placeName, placeAddress: e.placeAddress }));

  // Polaroids that tagged this friend — shown on their day and in the gallery.
  const polaroidRows = await db.select({
    id: schema.scrapbookItems.id,
    day: schema.scrapbookItems.day,
    itemJson: schema.scrapbookItems.itemJson,
    photoMime: schema.scrapbookItems.photoMime,
  }).from(schema.scrapbookItems)
    .where(and(
      eq(schema.scrapbookItems.userId, share.userId),
      eq(schema.scrapbookItems.kind, "polaroid"),
      sql`${schema.scrapbookItems.itemJson}->'taggedFriendIds' @> ${JSON.stringify([share.friendId])}::jsonb`,
    ))
    .orderBy(desc(schema.scrapbookItems.day)).limit(200);
  const polaroids = polaroidRows.map((r) => {
    const j = r.itemJson as { pic?: number; caption?: string; scribble?: boolean; sticker?: boolean; taggedFriends?: { id: string; name: string }[] };
    return {
      id: r.id,
      day: r.day,
      pic: typeof j.pic === "number" ? j.pic : 0,
      caption: typeof j.caption === "string" ? j.caption : "",
      scribble: j.scribble === true,
      sticker: j.sticker === true,
      taggedFriends: Array.isArray(j.taggedFriends) ? j.taggedFriends : [],
      imageUrl: r.photoMime ? `/friend-share/${token}/photo/${r.id}` : undefined,
    };
  });

  // The birthday row the owner linked to this friend, if any — month/day
  // always, age only when a year was saved.
  const [bday] = await db.select({
    birthMonth: schema.birthdays.birthMonth,
    birthDay: schema.birthdays.birthDay,
    birthYear: schema.birthdays.birthYear,
  }).from(schema.birthdays)
    .where(and(eq(schema.birthdays.friendId, share.friendId), eq(schema.birthdays.userId, share.userId))).limit(1);
  const MONTHS_S = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const birthday = bday
    ? `${MONTHS_S[bday.birthMonth - 1]} ${bday.birthDay}${bday.birthYear ? `, ${bday.birthYear}` : ""}`
    : null;

  const skin = share.skin === "classic" || share.skin === "sketchbook" ? share.skin : null;
  // Notes are the owner's call per-link — includeNotes=false keeps them
  // selected here but the column is dropped before render.
  const notes = share.includeNotes ? friend.notes?.trim() || null : null;

  return (
    <main data-app-root data-sk-root className="min-h-dvh bg-[var(--color-paper)] px-5 py-10 text-[var(--color-ink)]">
      {skin && (
        // The link bakes in the owner's skin — the visitor sees the page
        // exactly as it was shared, regardless of their own preference.
        <script dangerouslySetInnerHTML={{ __html: `document.documentElement.dataset.skin=${JSON.stringify(skin)};` }} />
      )}
      <div className="mx-auto max-w-md rounded-3xl border bg-[var(--color-paper)] p-6 shadow-sm" style={{ borderColor: "var(--color-paper-3)" }}>
        {/* Scope is fixed: name, crew, where-they-met tag, the birthday the
            owner linked, photos, hangouts, tagged polaroids, and notes only
            when the owner opted in. Phone is never selected. */}
        <ShareView
          name={friend.name}
          groupLabel={friend.groupLabel}
          metLabel={friend.metTag ? MET_LABELS[friend.metTag] ?? friend.metTag : null}
          birthday={birthday}
          avatar={photo}
          gallery={gallery}
          notes={notes}
          hangouts={hangouts}
          polaroids={polaroids}
        />
        <div className="mt-8 flex flex-col items-center gap-3">
          <Link
            href="/"
            className="rounded-lg px-5 py-2.5 text-sm font-medium transition-opacity hover:opacity-80"
            style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
          >
            Go to Waqt
          </Link>
          <p className="text-center text-[10px] uppercase tracking-widest text-[var(--color-ink-muted)]">Shared from Waqt</p>
        </div>
      </div>
    </main>
  );
}
