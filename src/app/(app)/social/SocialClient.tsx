"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, AtSign, Check, Loader2, Search, UserPlus, Users, X, Gamepad2, Flame } from "lucide-react";

/**
 * Social — the people layer. Three tabs:
 *   People  — search by name or @handle, send/answer requests
 *   Friends — your accepted circle (full management stays in Prayer → Friends)
 *   Games   — Jamaah groups and what's next
 */

type Tab = "people" | "friends" | "games";

interface SearchResult {
  name: string; code: string | null; handle: string | null; avatarUrl: string | null;
  relation: "accepted" | "pending" | null;
}
interface PendingReq { id: string; requester: { id: string; firstName: string | null; displayName: string | null; avatarUrl: string | null } }
interface OutgoingReq { id: string; name: string; status: string }
interface FriendRow { id: string; name: string; nickname: string | null; streak: number; avatarUrl: string | null }

export default function SocialClient() {
  const [tab, setTab] = useState<Tab>("people");
  const [myCode, setMyCode] = useState<string | null>(null);
  const [myHandle, setMyHandle] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [addError, setAddError] = useState<string | null>(null);

  const [pending, setPending] = useState<PendingReq[]>([]);
  const [outgoing, setOutgoing] = useState<OutgoingReq[]>([]);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(() => {
    fetch("/api/profile").then((r) => (r.ok ? r.json() : null)).then((d) => {
      setMyCode(d?.prayerCode ?? null); setMyHandle(d?.handle ?? null);
    }).catch(() => {});
    fetch("/api/prayer-friends/pending").then((r) => (r.ok ? r.json() : null)).then((d) => setPending(d?.requests ?? [])).catch(() => {});
    fetch("/api/prayer-friends/outgoing").then((r) => (r.ok ? r.json() : null)).then((d) => setOutgoing(d?.requests ?? [])).catch(() => {});
    fetch("/api/prayer-friends").then((r) => (r.ok ? r.json() : null))
      .then((d) => setFriends(Array.isArray(d) ? d : [])).catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    const query = q.trim();
    // Deferred — synchronous setState in the effect body trips the
    // cascading-render lint; a microtask still lands before paint matters.
    Promise.resolve().then(() => {
      if (query.length < 2) setResults([]);
      else setSearching(true);
    });
    if (query.length < 2) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      fetch(`/api/prayer-friends/search?q=${encodeURIComponent(query)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setResults(d?.results ?? []))
        .catch(() => {})
        .finally(() => setSearching(false));
    }, 350);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [q]);

  async function addByHandle(handle: string | null, code: string | null) {
    setAddError(null);
    const res = await fetch("/api/prayer-friends/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(handle ? { handle } : { code }),
    }).catch(() => null);
    if (!res) return;
    if (res.ok) {
      setAdded((s) => new Set(s).add(handle ?? code ?? ""));
      refresh();
    } else {
      const d = await res.json().catch(() => ({}));
      setAddError(d.error ?? "Couldn't send the request.");
    }
  }

  async function respond(requestId: string, action: "accept" | "reject") {
    await fetch("/api/prayer-friends/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, action }),
    }).catch(() => null);
    refresh();
  }

  const tabs: { id: Tab; label: string; icon: typeof Users }[] = [
    { id: "people", label: "People", icon: Search },
    { id: "friends", label: `Friends${friends.length ? ` · ${friends.length}` : ""}`, icon: Users },
    { id: "games", label: "Games", icon: Gamepad2 },
  ];

  return (
    <div className="mx-auto w-full max-w-lg px-4 pb-16 pt-6 sm:px-6">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-medium transition-opacity hover:opacity-60" style={{ color: "var(--color-ink-muted)" }}>
        <ArrowLeft className="h-4 w-4" /> Back
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl" style={{ color: "var(--color-ink)" }}>Social</h1>
      <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
        {myHandle ? `You're @${myHandle}` : "Your people and your games."}
        {myCode ? ` · Your code: ${myCode}` : ""}
      </p>

      <div className="mt-6 flex gap-2" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className="flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors"
            style={{
              backgroundColor: tab === t.id ? "var(--color-ink)" : "transparent",
              color: tab === t.id ? "var(--color-paper)" : "var(--color-ink-soft)",
              border: "1px solid var(--color-paper-3)",
            }}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      {/* ── People: search + requests ── */}
      {tab === "people" && (
        <div className="mt-6">
          <div
            className="flex items-center gap-2 rounded-xl border px-4 focus-within:border-[var(--color-accent)]"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
          >
            <Search className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Name or @handle"
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full bg-transparent py-3.5 text-base outline-none"
              style={{ color: "var(--color-ink)", minHeight: 48 }}
            />
          </div>
          {addError && <p className="mt-2 text-xs" style={{ color: "var(--color-warmth)" }}>{addError}</p>}

          {searching && <p className="mt-3 flex items-center gap-2 text-xs" style={{ color: "var(--color-ink-muted)" }}><Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching…</p>}

          {results.length > 0 && (
            <ul className="mt-3 overflow-hidden rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
              {results.map((r) => {
                const key = r.handle ?? r.code ?? r.name;
                const sent = added.has(key) || r.relation === "pending";
                return (
                  <li key={key} className="flex items-center gap-3 px-4 py-3" style={{ borderTop: "1px solid var(--color-paper-3)" }}>
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                      {r.avatarUrl ? (<>
                      {/* eslint-disable-next-line @next/next/no-img-element -- data-URL avatar */}
                      <img src={r.avatarUrl} alt="" className="h-full w-full object-cover" /></>) : <Users className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>{r.name}</p>
                      {r.handle && <p className="flex items-center gap-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}><AtSign className="h-3 w-3" />{r.handle}</p>}
                    </div>
                    {r.relation === "accepted" ? (
                      <span className="text-xs font-medium" style={{ color: "var(--color-success)" }}>Friends</span>
                    ) : sent ? (
                      <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>Requested</span>
                    ) : (
                      <button
                        onClick={() => void addByHandle(r.handle, r.code)}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-80"
                        style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                      >
                        <UserPlus className="h-3.5 w-3.5" /> Add
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {pending.length > 0 && (
            <>
              <h2 className="mt-8 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                Requests ({pending.length})
              </h2>
              <ul className="mt-2 overflow-hidden rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
                {pending.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-4 py-3" style={{ borderTop: "1px solid var(--color-paper-3)" }}>
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                      {r.requester.avatarUrl ? (<>
                      {/* eslint-disable-next-line @next/next/no-img-element -- data-URL avatar */}
                      <img src={r.requester.avatarUrl} alt="" className="h-full w-full object-cover" /></>) : <Users className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />}
                    </div>
                    <p className="min-w-0 flex-1 truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                      {r.requester.firstName || r.requester.displayName || "Someone"}
                    </p>
                    <button onClick={() => void respond(r.id, "accept")} className="rounded-full p-2 transition-opacity hover:opacity-80" style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-success)" }} aria-label="Accept">
                      <Check className="h-4 w-4" />
                    </button>
                    <button onClick={() => void respond(r.id, "reject")} className="rounded-full p-2 transition-opacity hover:opacity-60" style={{ color: "var(--color-ink-muted)" }} aria-label="Decline">
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {outgoing.length > 0 && (
            <>
              <h2 className="mt-8 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Sent</h2>
              <ul className="mt-2 space-y-1.5">
                {outgoing.map((r) => (
                  <li key={r.id} className="flex items-center justify-between rounded-lg px-1 py-1 text-sm" style={{ color: "var(--color-ink-soft)" }}>
                    <span>{r.name}</span>
                    <span className="text-xs capitalize" style={{ color: "var(--color-ink-muted)" }}>{r.status}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {!searching && results.length === 0 && pending.length === 0 && q.trim().length < 2 && (
            <p className="mt-8 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
              Search a name or @handle, or share your code {myCode ? `(${myCode})` : ""}.
            </p>
          )}
        </div>
      )}

      {/* ── Friends: the list, with a door into full management ── */}
      {tab === "friends" && (
        <div className="mt-6">
          {friends.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>No friends yet — search in People to add some.</p>
          ) : (
            <ul className="overflow-hidden rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
              {friends.map((f, i) => (
                <li key={f.id} className="flex items-center gap-3 px-4 py-3" style={i > 0 ? { borderTop: "1px solid var(--color-paper-3)" } : undefined}>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                    {f.avatarUrl ? (<>
                      {/* eslint-disable-next-line @next/next/no-img-element -- data-URL avatar */}
                      <img src={f.avatarUrl} alt="" className="h-full w-full object-cover" /></>) : <Users className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />}
                  </div>
                  <p className="min-w-0 flex-1 truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                    {f.nickname || f.name}
                    {f.nickname && <span className="ml-1.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>({f.name})</span>}
                  </p>
                  {f.streak > 0 && (
                    <span className="flex items-center gap-1 text-xs font-medium" style={{ color: "var(--color-warmth)" }}>
                      <Flame className="h-3.5 w-3.5" />{f.streak}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/prayer?tab=friends"
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium transition-opacity hover:opacity-60"
            style={{ color: "var(--color-accent)" }}
          >
            Manage nudges, duas &amp; privacy in Prayer → Friends
          </Link>
        </div>
      )}

      {/* ── Games ── */}
      {tab === "games" && (
        <div className="mt-6 space-y-3">
          <Link
            href="/jamaah"
            className="flex items-center gap-3 rounded-xl border p-4 transition-colors hover:bg-[var(--color-paper-2)]"
            style={{ borderColor: "var(--color-paper-3)" }}
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-full" style={{ backgroundColor: "var(--color-accent-faint)" }}>
              <Gamepad2 className="h-5 w-5" style={{ color: "var(--color-accent)" }} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Jamaah</p>
              <p className="text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                Masjid-attendance groups — verified by GPS. Who really made Fajr at the masjid?
              </p>
            </div>
          </Link>
          <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>More games coming.</p>
        </div>
      )}
    </div>
  );
}
