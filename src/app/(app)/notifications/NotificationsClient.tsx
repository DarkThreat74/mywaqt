"use client";

import Link from "next/link";
import { Bell, BellRing, HandHeart, Megaphone, MessageCircle, Swords, UserMinus, UserPlus } from "lucide-react";
import { useInbox, refreshInbox, type Inbox } from "@/lib/inbox";

function inboxCount(inbox: Inbox) {
  return inbox.notifications.length + inbox.friendRequests.length + inbox.gameInvites.length;
}

function icon(type: string) {
  const cls = "h-5 w-5";
  switch (type) {
    case "friend_accepted": return <UserPlus className={cls} />;
    case "friend_removed": return <UserMinus className={cls} />;
    case "match_ended": return <Swords className={cls} />;
    case "nudge": return <BellRing className={cls} />;
    case "dua_received": return <HandHeart className={cls} />;
    case "message": return <MessageCircle className={cls} />;
    default: return <Megaphone className={cls} />;
  }
}

export default function NotificationsClient() {
  const inbox = useInbox();
  const liveIds = new Set(inbox.notifications.map((n) => n.id));
  const earlier = inbox.recent.filter((n) => n.acked && !liveIds.has(n.id));

  async function act(fn: () => Promise<Response>) {
    const res = await fn().catch(() => null);
    if (res?.ok) refreshInbox();
  }

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="sk-title text-2xl font-semibold" style={{ color: "var(--color-ink)" }}>Notifications</h1>
          <p className="mt-1 text-sm" style={{ color: "var(--color-ink-muted)" }}>
            {inboxCount(inbox) ? `${inboxCount(inbox)} waiting for you` : "Everything is quiet"}
          </p>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl border" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-accent)" }}>
          <Bell className="h-5 w-5" />
        </span>
      </header>

      {inboxCount(inbox) === 0 && earlier.length === 0 ? (
        <section className="rounded-2xl border px-5 py-10 text-center" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
          <p className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>You’re all caught up.</p>
          <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>New messages, requests, and challenges will land here.</p>
        </section>
      ) : (
        <div className="flex flex-col gap-3">
          {inbox.notifications.map((n) => (
            <article key={n.id} data-kind={n.type} className="flex gap-3 rounded-2xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)" }}>{icon(n.type)}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{n.title}</p>
                {n.body && <p className={n.type === "dua_received" ? "dua-letter-body mt-1 text-sm" : "mt-1 text-sm"} style={{ color: "var(--color-ink-soft)" }}>{n.body}</p>}
                <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>{new Date(n.createdAt).toLocaleString()}</p>
              </div>
              <button
                type="button"
                onClick={() => void act(() => fetch("/api/notifications/ack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: n.id }) }))}
                className="h-fit rounded-full border px-3 py-2 text-xs font-semibold"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
              >
                Got it
              </button>
            </article>
          ))}

          {inbox.friendRequests.map((r) => (
            <article key={r.id} className="rounded-2xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{r.name} sent you a friend request</p>
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={() => void act(() => fetch("/api/prayer-friends/respond", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: r.id, action: "accept" }) }))} className="flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold" style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}>Accept</button>
                <button type="button" onClick={() => void act(() => fetch("/api/prayer-friends/respond", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: r.id, action: "reject" }) }))} className="flex-1 rounded-xl border px-3 py-2.5 text-sm font-medium" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}>Decline</button>
              </div>
            </article>
          ))}

          {inbox.gameInvites.map((g) => (
            <article key={g.id} className="rounded-2xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{g.from} challenged you</p>
              <p className="mt-1 text-sm" style={{ color: "var(--color-ink-muted)" }}>{g.game === "mutashabih" ? "Mutashabih" : "AyaTrace"} · {g.rounds} rounds</p>
              <Link href={g.game === "mutashabih" ? "/mutashabihat" : "/quran"} className="mt-3 inline-flex rounded-xl px-4 py-2.5 text-sm font-semibold" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>Open challenge</Link>
            </article>
          ))}

          {earlier.length > 0 && (
            <section className="mt-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Earlier today</h2>
              <div className="overflow-hidden rounded-2xl border" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                {earlier.map((n) => (
                  <div key={n.id} className="flex gap-3 border-b px-4 py-3 last:border-0" style={{ borderColor: "var(--color-paper-3)" }}>
                    <span className="mt-0.5" style={{ color: "var(--color-ink-muted)" }}>{icon(n.type)}</span>
                    <div className="min-w-0">
                      <p className="text-sm" style={{ color: "var(--color-ink-soft)" }}>{n.title}</p>
                      <p className="mt-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>{new Date(n.createdAt).toLocaleString()}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </main>
  );
}
