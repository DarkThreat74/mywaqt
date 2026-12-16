"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CheckCheck, CornerUpLeft, Mail, MailOpen, MessageSquareText, SendHorizonal, X } from "lucide-react";
import { useUISFX } from "@/components/uisfx-provider";
import PaperEnvelope from "@/components/paper-envelope";

type Msg = {
  id: string;
  senderId: string;
  content: string;
  deleted: boolean;
  replyToId: string | null;
  replyToContent: string | null;
  attachment: { kind?: string; url?: string; name?: string; skin?: string } | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
  optimistic?: boolean;
  failed?: boolean;
};

type Friend = { id: string; name: string; avatarUrl: string | null };

const POLL_MS = 8000;

export default function ChatClient({ friendId }: { friendId: string }) {
  const router = useRouter();
  const { play } = useUISFX();
  const [friend, setFriend] = useState<Friend | null>(null);
  const [me, setMe] = useState<string>("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [postcard, setPostcard] = useState(false);
  // Postcard view is the default correspondence; "chat" is the fallback log.
  const [view, setView] = useState<"cards" | "chat">(() => {
    if (typeof window === "undefined") return "cards";
    try { return localStorage.getItem("waqt:msg-view") === "chat" ? "chat" : "cards"; }
    catch { return "cards"; }
  });
  const [openCard, setOpenCard] = useState<Msg | null>(null);
  // A sealed card opening: the paper-motion envelope plays first, then the
  // card appears. Held separately so the overlay can show either stage.
  const [envelopeStage, setEnvelopeStage] = useState<Msg | null>(null);
  // Sealed ids stick until the reader taps — markRead() stamps readAt
  // server-side on load, so the next poll would otherwise unseal every
  // card without the envelope ever playing.
  const sealedRef = useRef<Set<string>>(new Set());
  const [sealedIds, setSealedIds] = useState<ReadonlySet<string>>(new Set());

  // After the envelope finishes its open animation the card takes over.
  useEffect(() => {
    if (!envelopeStage) return;
    const t = setTimeout(() => {
      setOpenCard(envelopeStage);
      setEnvelopeStage(null);
    }, 1750);
    return () => clearTimeout(t);
  }, [envelopeStage]);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [sendErr, setSendErr] = useState(false);
  const [loadErr, setLoadErr] = useState<"offline" | "server" | "connection" | null>(null);
  const [unseen, setUnseen] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastIncoming = useRef(-1);

  const switchView = (v: "cards" | "chat") => {
    setView(v);
    try { localStorage.setItem("waqt:msg-view", v); } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("postcard")) return;
    Promise.resolve().then(() => {
      setPostcard(true);
      setDraft((d) => d || "sending you a postcard —");
    });
  }, []);

  const markRead = useCallback(() => {
    void fetch("/api/messages/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ friendId }),
    }).catch(() => {});
  }, [friendId]);

  const lastTs = useRef<string | null>(null);
  const inFlight = useRef(false);
  const lastFetchAt = useRef(0);

  const load = useCallback(async (force = false) => {
    // focus + pageshow + visibilitychange commonly fire together; collapse
    // them into one request instead of triple-polling the same thread.
    if (inFlight.current) return;
    if (!force && Date.now() - lastFetchAt.current < 3_000) return;
    inFlight.current = true;
    lastFetchAt.current = Date.now();
    try {
      const since = lastTs.current;
      const res = await fetch(`/api/messages?friend=${friendId}${since ? `&since=${encodeURIComponent(since)}` : ""}`, { cache: "no-store" });
      if (res.status === 403 || res.status === 404) { setNotFound(true); return; }
      if (!res.ok) { setLoadErr("server"); return; }
      const data = await res.json() as { friend: Friend; messages: Msg[]; me: string; unreadIncoming: number };
      setLoadErr(null);
      setFriend(data.friend);
      setMe(data.me);
      setLoaded(true);
      const newest = data.messages[data.messages.length - 1];
      // Mutation-only deltas (a readAt stamp, a delete) carry old createdAts —
      // never let the cursor regress or the next poll refetches old rows.
      if (newest) lastTs.current = new Date(Math.max(Date.parse(lastTs.current || "0"), Date.parse(newest.createdAt))).toISOString();
      setMessages((prev) => {
        const pending = prev.filter((m) => m.optimistic);
        if (!since) {
          // Full refresh — hide only the server row each still-pending
          // optimistic bubble represents. Identical later sends must stay.
          const pendingByContent = new Map<string, number>();
          for (const p of pending) {
            const key = `${p.senderId}\0${p.content}`;
            pendingByContent.set(key, (pendingByContent.get(key) ?? 0) + 1);
          }
          const fresh = data.messages.filter((m) => {
            const key = `${m.senderId}\0${m.content}`;
            const count = pendingByContent.get(key) ?? 0;
            if (count === 0) return true;
            pendingByContent.set(key, count - 1);
            return false;
          });
          return [...fresh, ...pending];
        }
        // Incremental merge: append new rows, dedupe by id, keep receipts fresh.
        const byId = new Map(prev.map((m) => [m.id, m]));
        for (const m of data.messages) byId.set(m.id, m);
        const merged = [...byId.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
        return [...merged.filter((m) => !m.optimistic), ...pending];
      });
      let sealChanged = false;
      for (const m of data.messages) {
        if (m.senderId === friendId && !m.readAt && !sealedRef.current.has(m.id)) {
          sealedRef.current.add(m.id);
          sealChanged = true;
        }
      }
      if (sealChanged) setSealedIds(new Set(sealedRef.current));
      const newIncoming = data.messages.filter((m) => m.senderId === friendId).length;
      // Since-polls return only the delta — play on any new incoming row.
      if (lastIncoming.current >= 0 ? newIncoming > 0 : false) play("notification");
      lastIncoming.current = Math.max(0, lastIncoming.current) + newIncoming;
      // New messages landing below the fold are silent — surface a
      // jump-to-latest affordance instead of pretending nothing arrived.
      if (newIncoming > 0 && !stickToBottom.current) {
        setUnseen((n) => n + newIncoming);
      }
      if (data.unreadIncoming > 0 && document.visibilityState === "visible") markRead();
    } catch {
      setLoadErr(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "connection");
    } finally {
      inFlight.current = false;
    }
  }, [friendId, markRead, play]);

  useEffect(() => {
    const kickoff = setTimeout(() => void load(), 0);
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      timer = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
    };
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    const resume = () => { void load(); start(); };
    // A message lands as a push → the SW nudges open windows. Reload on it —
    // 8s poll → instant for senders with push working, free for everyone.
    const onSw = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === "waqt:push-received") void load();
    };
    start();
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    navigator.serviceWorker?.addEventListener("message", onSw);
    return () => {
      clearTimeout(kickoff);
      stop();
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
      navigator.serviceWorker?.removeEventListener("message", onSw);
    };
  }, [load]);

  // Read receipts when the tab becomes visible mid-thread
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") markRead(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [markRead]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (stickToBottom.current) setUnseen(0);
  };

  useEffect(() => {
    if (stickToBottom.current) bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  // iOS Safari doesn't shrink the layout viewport when the keyboard opens —
  // a fixed inset-0 shell leaves the composer hidden behind it. Track
  // visualViewport so the shell hugs the visible area instead.
  const [vv, setVv] = useState<{ h: number; top: number } | null>(null);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const on = () => setVv({ h: v.height, top: v.offsetTop });
    on();
    v.addEventListener("resize", on);
    v.addEventListener("scroll", on);
    return () => { v.removeEventListener("resize", on); v.removeEventListener("scroll", on); };
  }, []);

  async function send() {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    const optimistic: Msg = {
      id: `optimistic-${crypto.randomUUID()}`,
      senderId: me,
      content,
      deleted: false,
      replyToId: replyTo?.id ?? null,
      replyToContent: replyTo?.content ?? null,
      attachment: null,
      deliveredAt: null,
      readAt: null,
      createdAt: new Date().toISOString(),
      optimistic: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    setDraft("");
    setReplyTo(null);
    stickToBottom.current = true;
    play("send");
    try {
      await deliver(optimistic);
      setSendErr(false);
    } catch {
      markFailed(optimistic.id);
    } finally {
      setSending(false);
    }
  }

  async function deliver(msg: Msg) {
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ friendId, content: msg.content, replyToId: msg.replyToId }),
    });
    if (!res.ok) throw new Error();
    const { message } = await res.json() as { message: Msg };
    message.replyToContent = msg.replyToContent;
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? message : m)));
  }

  function markFailed(id: string) {
    // Keep the text in a failed bubble with a retry — never silently
    // destroy what the user wrote.
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, failed: true } : m)));
    setSendErr(true);
    play("error");
  }

  async function retry(m: Msg) {
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, failed: false } : x)));
    try {
      await deliver(m);
      setSendErr(false);
    } catch {
      markFailed(m.id);
    }
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-base italic" style={{ color: "var(--color-ink-muted)" }}>
          Messages live between prayer friends.
        </p>
        <button onClick={() => router.back()} className="mt-4 text-sm font-medium" style={{ color: "var(--color-accent)" }}>
          Go back
        </button>
      </div>
    );
  }

  const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });

  return (
    <div
      className="fixed left-0 right-0 top-0 z-[70] flex flex-col"
      style={{
        backgroundColor: "var(--color-paper)",
        height: vv ? `${vv.h}px` : "100dvh",
        transform: vv && vv.top ? `translateY(${vv.top}px)` : undefined,
      }}
    >
      {/* Masthead — names set like a correspondence card */}
      <header
        className="border-b"
        style={{ borderColor: "var(--color-paper-3)", paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3.5 sm:px-6">
          <button onClick={() => router.push("/messages")} aria-label="Back to messages"
            className="sk-icon-btn flex h-9 w-9 items-center justify-center rounded-full transition-colors enabled:hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-soft)" }}>
            <ArrowLeft className="h-4 w-4" />
          </button>
          {friend?.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={friend.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" style={{ outline: "1px solid var(--color-paper-3)" }} />
          ) : (
            <span className="flex h-10 w-10 items-center justify-center rounded-full text-sm italic"
              style={{ backgroundColor: "var(--color-warmth-faint)", color: "var(--color-warmth)", outline: "1px solid var(--color-paper-3)" }}>
              {friend?.name?.[0]?.toUpperCase() ?? "·"}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] leading-tight" style={{ color: "var(--color-ink)" }}>
              {friend?.name ?? "…"}
            </p>
            <p className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>
              Prayer friend · private
            </p>
          </div>
          {/* view switch — postcards are the default; chat is the ledger */}
          <button
            onClick={() => switchView(view === "cards" ? "chat" : "cards")}
            className="flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition-colors"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)", backgroundColor: "var(--color-paper)" }}
            aria-label={view === "cards" ? "Switch to chat view" : "Switch to postcard view"}
            title={view === "cards" ? "Chat view" : "Postcard view"}
          >
            {view === "cards" ? <MessageSquareText className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
            {view === "cards" ? "chat" : "cards"}
          </button>
        </div>
      </header>

      {loaded && loadErr && (
        <div role="status" className="border-b px-4 py-2 text-center text-xs italic" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
          {loadErr === "offline"
            ? "You’re offline — showing the last loaded conversation."
            : loadErr === "server"
              ? "The messages server is having trouble — showing the last loaded conversation."
              : "We couldn’t refresh this conversation just now."}
        </div>
      )}

      {/* Thread — a correspondence ledger, not a bubble wall */}
      <div ref={listRef} onScroll={onScroll} className="flex-1 overflow-y-auto overscroll-contain"
        role="log" aria-live="polite" aria-label={`Conversation with ${friend?.name ?? "friend"}`}>
        <div className="mx-auto w-full max-w-3xl px-4 py-4 sm:px-6">
          {!loaded ? (
            loadErr ? (
              <div className="py-20 text-center">
                <p className="text-xl italic leading-snug" style={{ color: "var(--color-ink)" }}>
                  {loadErr === "offline" ? "You’re offline." : loadErr === "server" ? "This conversation couldn’t load." : "This conversation couldn’t be reached."}
                </p>
                <p className="mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                  {loadErr === "offline"
                    ? "Reconnect, then try again."
                    : loadErr === "server"
                      ? "The server returned an error. Please try again shortly."
                      : "The network request failed before the server answered."}
                </p>
                <button onClick={() => void load(true)}
                  className="mt-4 rounded-lg border px-3.5 py-2 text-xs font-medium"
                  style={{ borderColor: "var(--color-paper-3)", color: "var(--color-accent)" }}>
                  Try again
                </button>
              </div>
            ) : (
            <div className="space-y-3 py-6" aria-hidden="true">
              {[40, 65, 30, 55].map((w, i) => (
                <div key={i} className={`h-10 animate-pulse rounded-2xl ${i % 2 ? "ml-auto" : ""}`}
                  style={{ width: `${w}%`, backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)" }} />
              ))}
            </div>
            )
          ) : messages.length === 0 && (
            <div className="py-20 text-center">
              <p className="text-xl italic leading-snug" style={{ color: "var(--color-ink)" }}>
                Say salaam.
              </p>
              <p className="mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                Every friendship here begins with a greeting.
              </p>
            </div>
          )}
          {view === "cards" ? (
            <PostcardDesk
              messages={messages}
              me={me}
              friendName={friend?.name ?? "them"}
              sealedIds={sealedIds}
              onOpen={setOpenCard}
              onUnseal={(m) => {
                sealedRef.current.delete(m.id);
                setSealedIds(new Set(sealedRef.current));
                setEnvelopeStage(m);
              }}
              onReply={setReplyTo}
              onRetry={retry}
            />
          ) : messages.map((m, i) => {
            const day = dayOf(m.createdAt);
            const showSep = i === 0 || day !== dayOf(messages[i - 1].createdAt);
            const own = m.optimistic || m.senderId === me;
            return (
              <div key={m.id}>
                {showSep && (
                  <div className="my-4 flex items-center gap-3" role="separator" aria-label={day}>
                    <span className="h-px flex-1" style={{ backgroundColor: "var(--color-paper-3)" }} />
                    <span className="text-[10px] font-medium uppercase tracking-[0.16em]" style={{ color: "var(--color-ink-muted)" }}>
                      {day}
                    </span>
                    <span className="h-px flex-1" style={{ backgroundColor: "var(--color-paper-3)" }} />
                  </div>
                )}
                <div className={`group mb-2 flex ${own ? "justify-end" : "justify-start"}`}>
                  {!own && (
                    <button onClick={() => setReplyTo(m)} aria-label="Reply"
                      className="mr-1.5 flex h-6 w-6 items-center justify-center self-center opacity-0 transition-opacity group-hover:opacity-100 max-lg:opacity-40"
                      style={{ color: "var(--color-ink-muted)" }}>
                      <CornerUpLeft className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <div
                    className="max-w-[80%] px-3.5 py-2.5 sm:max-w-[70%]"
                    style={own ? {
                      backgroundColor: "var(--color-accent-faint)",
                      borderRadius: "14px 14px 4px 14px",
                      border: "1px solid color-mix(in oklab, var(--color-accent) 22%, var(--color-paper-3))",
                    } : {
                      backgroundColor: "var(--color-paper-2)",
                      borderRadius: "14px 14px 14px 4px",
                      border: "1px solid var(--color-paper-3)",
                    }}
                  >
                    {m.replyToId && (
                      <p className="mb-1.5 truncate border-l-2 pl-2 text-[11px] italic leading-snug"
                        style={{ borderColor: own ? "var(--color-accent)" : "var(--color-warmth)", color: "var(--color-ink-muted)" }}>
                        {m.replyToContent ?? "Message"}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed" style={{ color: "var(--color-ink)" }}>
                      {m.deleted ? <em className="opacity-60">This message was removed.</em> : m.content}
                    </p>
                    <span className="mt-1 flex items-center gap-1 text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)", justifyContent: own ? "flex-end" : "flex-start" }}>
                      {new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                      {own && (m.optimistic
                        ? <span className="opacity-60">…</span>
                        : m.readAt
                          ? <CheckCheck className="h-3 w-3" style={{ color: "var(--color-accent)" }} />
                          : m.deliveredAt
                            ? <CheckCheck className="h-3 w-3" />
                            : <Check className="h-3 w-3" />)}
                    </span>
                  </div>
                  {own && !m.optimistic && (
                    <button onClick={() => setReplyTo(m)} aria-label="Reply"
                      className="ml-1.5 flex h-6 w-6 items-center justify-center self-center opacity-0 transition-opacity group-hover:opacity-100 max-lg:opacity-40"
                      style={{ color: "var(--color-ink-muted)" }}>
                      <CornerUpLeft className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {m.failed && (
                  <div className="mb-2 flex items-center justify-end gap-2" role="alert">
                    <span className="text-[11px] italic" style={{ color: "var(--color-warmth)" }}>
                      Couldn&rsquo;t send — kept your words.
                    </span>
                    <button onClick={() => void retry(m)}
                      className="rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                      style={{ borderColor: "var(--color-paper-3)", color: "var(--color-accent)" }}>
                      Retry
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      </div>

      {sendErr && (
        <p role="alert" className="sr-only">
          Couldn&rsquo;t send — your message was kept. Use Retry on the failed bubble.
        </p>
      )}

      {/* New messages below the fold — jump to latest instead of silence */}
      {unseen > 0 && (
        <button
          onClick={() => { stickToBottom.current = true; setUnseen(0); bottomRef.current?.scrollIntoView({ block: "end" }); }}
          className="sk-chip absolute bottom-28 left-1/2 z-10 -translate-x-1/2 rounded-full border px-3.5 py-1.5 text-xs font-medium shadow-sm"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-accent)" }}
        >
          ↓ {unseen} new {unseen === 1 ? "message" : "messages"}
        </button>
      )}

      {/* Composer — a writing desk, not a chat pill */}
      <div className={`border-t ${postcard ? "sk-postcard" : ""}`} style={{ borderColor: "var(--color-paper-3)" }}>
        <div className="mx-auto w-full max-w-3xl px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2.5 sm:px-6">
          {postcard && (
            <div className="mb-2 flex items-center justify-between gap-3" aria-hidden="true">
              <p className="text-[11px] uppercase tracking-[0.18em]" style={{ color: "var(--color-ink-muted)" }}>postcard</p>
              <span className="sk-postcard-stamp">waqt</span>
            </div>
          )}
          {replyTo && (
            <div className="mb-2 flex items-center gap-2 rounded-lg px-3 py-1.5"
              style={{ backgroundColor: "var(--color-warmth-faint)" }}>
              <CornerUpLeft className="h-3 w-3 shrink-0" style={{ color: "var(--color-warmth)" }} />
              <p className="min-w-0 flex-1 truncate text-[11px] italic" style={{ color: "var(--color-ink-soft)" }}>
                {replyTo.content}
              </p>
              <button onClick={() => setReplyTo(null)} aria-label="Cancel reply" style={{ color: "var(--color-ink-muted)" }}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-end gap-3">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
              placeholder="Write to them…"
              rows={1}
              maxLength={2000}
              aria-label={`Message ${friend?.name ?? "friend"}`}
              className="max-h-36 min-h-[44px] flex-1 resize-none border-b bg-transparent px-1 py-2.5 text-[16px] italic leading-snug outline-none transition-colors focus:border-[var(--color-accent)]"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", fieldSizing: "content" } as React.CSSProperties}
            />
            <button onClick={() => void send()} disabled={!draft.trim() || sending} aria-label="Send"
              className="sk-fab mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-[transform,opacity] enabled:hover:-translate-y-0.5 disabled:opacity-30"
              style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}>
              <SendHorizonal className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Sealed card opening — the paper envelope unseals, then the card appears.
          Tap anywhere to skip the animation. */}
      {envelopeStage && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center p-5"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          role="dialog" aria-modal="true" aria-label="Opening postcard"
          onClick={() => { setOpenCard(envelopeStage); setEnvelopeStage(null); }}
        >
          <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <PaperEnvelope
              to="for you,"
              body={envelopeStage.content.split("\n").slice(0, 4)}
              from={friend?.name ?? "a friend"}
              autoOpen
            />
            <button
              onClick={() => { setOpenCard(envelopeStage); setEnvelopeStage(null); }}
              className="mx-auto mt-4 flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink-soft)" }}
            >
              Read it now
            </button>
          </div>
        </div>
      )}

      {/* Expanded postcard — tap a card on the desk to read it full-size */}
      {openCard && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center p-5"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          role="dialog" aria-modal="true" aria-label="Postcard"
          onClick={() => setOpenCard(null)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-sm">
            <PostcardFace m={openCard} own={openCard.optimistic || openCard.senderId === me} friendName={friend?.name ?? "them"} big />
            <button
              onClick={() => setOpenCard(null)}
              className="mx-auto mt-4 flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink-soft)" }}
            >
              <X className="h-3.5 w-3.5" /> Put it back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Postcard desk — the thread as a stack of kept postcards, newest on
   top. Capped so a years-long thread still renders cheaply; the chat view
   remains the complete ledger. ── */
const DESK_CAP = 30;

function PostcardDesk({ messages, me, friendName, sealedIds, onOpen, onUnseal, onReply, onRetry }: {
  messages: Msg[];
  me: string;
  friendName: string;
  /** ids the parent saw arrive unread — they stay sealed until tapped,
   *  even after the server stamps readAt. */
  sealedIds: ReadonlySet<string>;
  onOpen: (m: Msg) => void;
  onUnseal: (m: Msg) => void;
  onReply: (m: Msg) => void;
  onRetry: (m: Msg) => Promise<void>;
}) {
  // Incoming cards arrive sealed; the reader unseals them once. Ids are
  // remembered so a poll refresh can't re-seal a card they already opened.
  const [openedIds, setOpenedIds] = useState<ReadonlySet<string>>(() => new Set());
  const shown = messages.slice(-DESK_CAP).reverse(); // newest first
  const buried = messages.length - shown.length;
  return (
    <div className="space-y-4 pb-2">
      {shown.map((m, i) => {
        const own = m.optimistic || m.senderId === me;
        const sealed = !own && !m.deleted && sealedIds.has(m.id) && !openedIds.has(m.id);
        return (
          <div key={m.id}>
            {sealed ? (
              <PostcardSealed
                m={m}
                friendName={friendName}
                tilt={i}
                onOpen={() => {
                  setOpenedIds((s) => new Set(s).add(m.id));
                  onUnseal(m);
                }}
              />
            ) : (
              <PostcardFace m={m} own={own} friendName={friendName} tilt={i} onOpen={onOpen} />
            )}
            <div className={`mt-1 flex items-center gap-3 px-1 ${own ? "justify-end" : "justify-start"}`}>
              <button
                onClick={() => onReply(m)}
                className="text-[10px] font-medium"
                style={{ color: "var(--color-ink-muted)" }}
              >
                reply
              </button>
              {m.failed && (
                <button onClick={() => void onRetry(m)} role="alert"
                  className="text-[10px] font-semibold" style={{ color: "var(--color-warmth)" }}>
                  couldn&rsquo;t send — retry
                </button>
              )}
              {own && (
                <span className="flex items-center text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                  {m.optimistic ? "sealing…"
                    : m.readAt ? <><CheckCheck className="h-3 w-3" style={{ color: "var(--color-accent)" }} /> read</>
                    : m.deliveredAt ? <><CheckCheck className="h-3 w-3" /> delivered</>
                    : <Check className="h-3 w-3" />}
                </span>
              )}
            </div>
          </div>
        );
      })}
      {buried > 0 && (
        <p className="pt-1 text-center text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
          {buried} older {buried === 1 ? "letter" : "letters"} in the drawer — switch to chat view for the full ledger.
        </p>
      )}
    </div>
  );
}

/** One postcard — postmark top-left, stamp top-right, hand-set body, sign-off. */
function PostcardFace({ m, own, friendName, tilt, big, onOpen }: {
  m: Msg;
  own: boolean;
  friendName: string;
  /** deterministic stack tilt, cards only */
  tilt?: number;
  big?: boolean;
  onOpen?: (m: Msg) => void;
}) {
  const deg = tilt === undefined ? 0 : ((tilt * 137) % 7) - 3; // −3..3°
  const d = new Date(m.createdAt);
  const postmark = d.toLocaleDateString(undefined, { month: "short", day: "numeric" }).toUpperCase();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const card = (
    <article
      className="rounded-lg border px-4 pb-3 pt-3 shadow-sm transition-transform"
      style={{
        borderColor: own ? "var(--color-paper-3)" : "color-mix(in oklab, var(--color-warmth) 40%, var(--color-paper-3))",
        // Received cards get a warmer paper shade — you can tell theirs from
        // yours at a glance in the stack.
        backgroundColor: own ? "var(--color-paper)" : "color-mix(in oklab, var(--color-warmth-faint) 60%, var(--color-paper))",
        transform: `rotate(${deg}deg)`,
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-[9px] font-semibold uppercase tracking-[0.2em]" style={{ color: "var(--color-ink-muted)" }}>
          {postmark} · {time}
        </p>
        <span className="flex items-center gap-2">
          {/* rubber "received" stamp — only on cards that came from them */}
          {!own && (
            <span
              className="flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.14em]"
              style={{
                borderColor: "var(--color-warmth)",
                color: "var(--color-warmth)",
                transform: "rotate(-7deg)",
              }}
              aria-hidden
            >
              <MailOpen className="h-2.5 w-2.5" />
              received
            </span>
          )}
          {/* stamp — the sender's initial, inked */}
          <span
            className="flex h-9 w-8 shrink-0 items-center justify-center border border-dashed text-sm font-bold"
            style={{
              borderColor: own ? "var(--color-accent)" : "var(--color-warmth)",
              backgroundColor: own ? "var(--color-accent-faint)" : "var(--color-warmth-faint)",
              color: own ? "var(--color-accent)" : "var(--color-warmth)",
            }}
            aria-hidden
          >
            {own ? "me" : friendName.charAt(0).toUpperCase()}
          </span>
        </span>
      </div>
      {m.replyToId && (
        <p className="mt-1 truncate border-l-2 pl-2 text-[11px] italic"
          style={{ borderColor: "var(--color-warmth)", color: "var(--color-ink-muted)" }}>
          re: {m.replyToContent ?? "a postcard"}
        </p>
      )}
      <p
        className={`mt-2 whitespace-pre-wrap break-words leading-snug ${big ? "text-[19px]" : "text-[16px] line-clamp-6"}`}
        style={{ fontFamily: "var(--pm-hand)", color: "var(--color-ink)" }}
      >
        {m.deleted ? <em className="opacity-60">This card was removed.</em> : m.content}
      </p>
      {m.attachment?.kind === "friend-share" && m.attachment.url && (
        <a
          href={m.attachment.url}
          onClick={(e) => e.stopPropagation()}
          className="mt-2 flex items-center justify-between gap-3 rounded-md border px-3 py-2"
          style={{ borderColor: "var(--color-accent)", backgroundColor: "var(--color-accent-faint)" }}
        >
          <span className="min-w-0">
            <span className="block text-[9px] font-semibold uppercase tracking-[0.18em]" style={{ color: "var(--color-accent)" }}>
              enclosed · friend profile
            </span>
            <span className="block truncate text-[13px] font-medium" style={{ color: "var(--color-ink)" }}>
              {m.attachment.name ?? "their card"}
            </span>
          </span>
          <span className="shrink-0 text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>
            open →
          </span>
        </a>
      )}
      <p className="mt-2 text-right text-[11px]" style={{ fontFamily: "var(--pm-hand)", color: "var(--color-ink-muted)" }}>
        — {own ? "you" : friendName}
      </p>
    </article>
  );
  if (onOpen && !m.deleted) {
    return (
      <button type="button" onClick={() => onOpen(m)} className="block w-full text-left">
        {card}
      </button>
    );
  }
  return card;
}

/** A not-yet-read incoming card — shown as a sealed envelope face. */
function PostcardSealed({ friendName, tilt, onOpen }: {
  m: Msg;
  friendName: string;
  tilt: number;
  onOpen: () => void;
}) {
  const deg = ((tilt * 137) % 7) - 3;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full rounded-lg border px-4 py-5 text-left shadow-sm transition-transform"
      style={{
        borderColor: "var(--color-paper-3)",
        backgroundColor: "var(--color-paper-2)",
        transform: `rotate(${deg}deg)`,
      }}
      aria-label={`Sealed postcard from ${friendName} — tap to open`}
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-[0.2em]" style={{ color: "var(--color-ink-muted)" }}>
            sealed · just arrived
          </p>
          <p className="mt-1 text-[17px]" style={{ fontFamily: "var(--pm-hand)", color: "var(--color-ink)" }}>
            A postcard from {friendName}
          </p>
        </div>
        {/* wax seal */}
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold"
          style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
          aria-hidden
        >
          ✉
        </span>
      </div>
      <p className="mt-3 text-center text-[10px] font-medium uppercase tracking-[0.16em]" style={{ color: "var(--color-accent)" }}>
        tap to open
      </p>
    </button>
  );
}
