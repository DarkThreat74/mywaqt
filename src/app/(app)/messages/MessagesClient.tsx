"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Feather } from "lucide-react";

type Convo = {
  friendId: string;
  name: string;
  avatarUrl: string | null;
  lastMessage: string | null;
  lastAt: string | null;
  lastFromMe: boolean;
  unread: number;
};

const SEED_KEY = "messages:convos";

export default function MessagesClient() {
  // localStorage is only readable after hydration. Seeding it in the state
  // initializer made the first client render disagree with the server HTML.
  const [convos, setConvos] = useState<Convo[] | null>(null);
  type NetError = "offline" | "server" | "connection";
  const [netErr, setNetErr] = useState<NetError | null>(null);
  const inFlight = useRef(false);
  const lastFetchAt = useRef(0);

  const load = useCallback(async (force = false) => {
    // focus, pageshow and visibilitychange often fire for the same activation.
    // Coalesce them instead of issuing two or three identical list requests.
    if (inFlight.current) return;
    if (!force && Date.now() - lastFetchAt.current < 5_000) return;
    inFlight.current = true;
    lastFetchAt.current = Date.now();
    try {
      const r = await fetch("/api/messages", { cache: "no-store" });
      if (!r.ok) {
        // A response came back — this is a server/API failure, not offline.
        setNetErr("server");
        return;
      }
      const d = await r.json() as { conversations: Convo[] };
      setConvos(Array.isArray(d.conversations) ? d.conversations : []);
      setNetErr(null);
      try { localStorage.setItem(SEED_KEY, JSON.stringify(d.conversations)); } catch {}
    } catch {
      setNetErr(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "connection");
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => {
      try {
        const raw = localStorage.getItem(SEED_KEY);
        if (raw) setConvos(JSON.parse(raw) as Convo[]);
      } catch { /* no usable cache seed */ }
    });
  }, []);

  useEffect(() => {
    const kickoff = setTimeout(() => void load(), 0);
    // 15s, not 8s — new-message badges already arrive via the 30s inbox
    // poll + push; this list doesn't need faster freshness.
    const t = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    const onFocus = () => void load();
    const onSw = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === "waqt:push-received") void load();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    navigator.serviceWorker?.addEventListener("message", onSw);
    return () => { clearTimeout(kickoff); clearInterval(t); window.removeEventListener("focus", onFocus); window.removeEventListener("pageshow", onFocus); document.removeEventListener("visibilitychange", onFocus); navigator.serviceWorker?.removeEventListener("message", onSw); };
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      <header className="mb-6">
        <p className="text-[10px] font-medium uppercase tracking-[0.18em]" style={{ color: "var(--color-accent)" }}>
          Correspondence
        </p>
        <h1 className="sk-title sk-art-chat mt-1 text-2xl font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>
          Messages
        </h1>
        <p className="mt-1 text-sm italic" style={{ color: "var(--color-ink-muted)" }}>
          Private words between prayer friends.
        </p>
      </header>

      {convos && convos.length > 0 && (
        <section className="sk-postcard sk-only mb-6 hidden" aria-labelledby="postcard-title">
          <div>
            <p id="postcard-title" className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>send a postcard</p>
            <p className="mt-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>pick a friend — the message opens as a stamped card.</p>
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {convos.slice(0, 4).map((c) => (
              <Link
                key={c.friendId}
                href={`/messages/${c.friendId}?postcard=1`}
                className="sk-postcard-chip shrink-0 rounded-lg border px-3 py-2 text-xs font-medium"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
              >
                to {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {netErr && convos !== null && convos.length > 0 && (
        <p role="status" className="mb-4 rounded-lg border px-3 py-2 text-center text-xs italic" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
          {netErr === "offline"
            ? "You’re offline — showing your last conversations. New messages won’t arrive until you’re back. "
            : netErr === "server"
              ? "The messages server is having trouble — showing your last conversations. "
              : "We couldn’t reach messages just now — showing your last conversations. "}
          <button onClick={() => void load(true)} className="font-medium underline underline-offset-2" style={{ color: "var(--color-accent)" }}>
            Try again
          </button>
        </p>
      )}
      {convos === null ? (
        netErr ? (
          <div className="py-16 text-center">
            <Feather className="mx-auto h-6 w-6" style={{ color: "var(--color-warmth)" }} />
            <p className="mt-3 text-xl italic" style={{ color: "var(--color-ink)" }}>
              {netErr === "offline" ? "You’re offline." : netErr === "server" ? "Messages are having trouble." : "Messages couldn’t be reached."}
            </p>
            <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {netErr === "offline"
                ? "Messages need a connection the first time."
                : netErr === "server"
                  ? "The server returned an error. Please try again shortly."
                  : "The network request failed before the server answered."}
            </p>
            <button onClick={() => void load(true)}
              className="mt-3 rounded-lg border px-3.5 py-2 text-xs font-medium"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-accent)" }}>
              Try again
            </button>
          </div>
        ) : (
          <p className="py-16 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading…</p>
        )
      ) : convos.length === 0 ? (
        <div className="py-16 text-center">
          <Feather className="mx-auto h-6 w-6" style={{ color: "var(--color-warmth)" }} />
          <p className="mt-3 text-xl italic" style={{ color: "var(--color-ink)" }}>No one to write to yet.</p>
          <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
            Add prayer friends from the Prayer tab — then their letters land here.
          </p>
        </div>
      ) : (
        <ul role="list" className="divide-y" style={{ borderColor: "var(--color-paper-3)" }}>
          {convos.map((c) => (
            <li key={c.friendId}>
              <Link
                href={`/messages/${c.friendId}`}
                className="group flex items-center gap-3.5 py-3.5 transition-colors"
              >
                {c.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.avatarUrl} alt="" className="h-11 w-11 rounded-full object-cover" style={{ outline: "1px solid var(--color-paper-3)" }} />
                ) : (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base italic"
                    style={{ backgroundColor: "var(--color-warmth-faint)", color: "var(--color-warmth)", outline: "1px solid var(--color-paper-3)" }}>
                    {c.name[0]?.toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold leading-snug" style={{ color: "var(--color-ink)" }}>
                    {c.name}
                  </p>
                  <p
                    className="truncate text-[13px] italic leading-snug"
                    style={{ color: c.unread > 0 ? "var(--color-ink-soft)" : "var(--color-ink-muted)", fontWeight: c.unread > 0 ? 600 : 400 }}
                  >
                    {c.lastMessage ? (c.lastFromMe ? `You — ${c.lastMessage}` : c.lastMessage) : "Begin with salaam"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {c.lastAt && (
                    <span className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>
                      {new Date(c.lastAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                    </span>
                  )}
                  {c.unread > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold"
                      style={{ backgroundColor: "var(--color-warmth)", color: "var(--color-paper)" }}>
                      {c.unread}
                    </span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
