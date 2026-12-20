"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, ChevronDown, Copy, Crown, Loader2, MapPin, Plus, Shield, Users, X } from "lucide-react";

/**
 * Jamaah — masjid-attendance groups among friends. WhatsApp-style: an owner,
 * admins, a member list, and an invite code. Attendance is verified
 * server-side: GPS within 400 m of a known masjid, before the prayer's
 * makruh boundary — Fajr counts until sunrise.
 */

const PRAYERS = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;

interface GroupListRow { id: string; name: string; role: string; memberCount: number; isOwner: boolean; inviteCode?: string }
interface Member { id: string; name: string; handle: string | null; avatarUrl: string | null; role: string; status: string }
interface Checkin { userId: string; date: string; prayerName: string; masjidName: string | null; verified: boolean }
interface GroupDetail {
  id: string; name: string; me: string; isOwner: boolean; myRole: string; inviteCode: string | null; today: string;
  members: Member[]; checkins: Checkin[];
}

export default function JamaahClient() {
  const [groups, setGroups] = useState<GroupListRow[]>([]);
  const [invites, setInvites] = useState<GroupListRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [openGroup, setOpenGroup] = useState<GroupDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [manageOpen, setManageOpen] = useState<string | null>(null);

  const [logBusy, setLogBusy] = useState<string | null>(null);
  const [logMsg, setLogMsg] = useState<string | null>(null);

  const refresh = useCallback(() => {
    fetch("/api/jamaah").then((r) => (r.ok ? r.json() : null)).then((d) => {
      setGroups(d?.groups ?? []); setInvites(d?.invites ?? []); setLoaded(true);
    }).catch(() => setLoaded(true));
  }, []);
  useEffect(refresh, [refresh]);

  const openDetail = useCallback((id: string) => {
    fetch(`/api/jamaah/${id}`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.id) setOpenGroup(d); else setError("Couldn't open the group."); })
      .catch(() => setError("Couldn't open the group."));
  }, []);

  async function createGroup() {
    if (newName.trim().length < 2 || busy) return;
    setBusy(true);
    const res = await fetch("/api/jamaah", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName.trim() }),
    }).catch(() => null);
    if (res?.ok) { setNewName(""); refresh(); const d = await res.json(); if (d?.id) openDetail(d.id); }
    else setError((await res?.json().catch(() => ({})))?.error ?? "Couldn't create it.");
    setBusy(false);
  }

  async function join() {
    if (joinCode.trim().length < 4 || busy) return;
    setBusy(true);
    const res = await fetch("/api/jamaah/join", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: joinCode.trim() }),
    }).catch(() => null);
    if (res?.ok) { setJoinCode(""); refresh(); const d = await res.json(); if (d?.groupId) openDetail(d.groupId); }
    else setError((await res?.json().catch(() => ({})))?.error ?? "Couldn't join.");
    setBusy(false);
  }

  function logAttendance(prayer: string) {
    setLogMsg(null); setError(null);
    if (!navigator.geolocation) { setError("This device can't share its location."); return; }
    setLogBusy(prayer);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const res = await fetch("/api/jamaah/checkin", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prayerName: prayer, lat: pos.coords.latitude, lng: pos.coords.longitude }),
        }).catch(() => null);
        setLogBusy(null);
        if (res?.ok) {
          const d = await res.json();
          setLogMsg(d.verified ? `Verified — ${d.masjid.name}` : `Logged unverified — ${d.masjid.name}`);
          if (openGroup) openDetail(openGroup.id);
        } else {
          const d = await res?.json().catch(() => ({}));
          setError(d?.error ?? "Couldn't log it.");
        }
      },
      () => { setLogBusy(null); setError("Couldn't get your location — allow location access and try again."); },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  }

  async function memberAction(action: () => Promise<Response | null>) {
    const res = await action();
    if (res?.ok && openGroup) openDetail(openGroup.id);
    else if (res) setError((await res.json().catch(() => ({})))?.error ?? "Couldn't do that.");
  }

  // ── Group detail view ──
  if (openGroup) {
    const todayCheckins = openGroup.checkins.filter((c) => c.date === openGroup.today);
    const byUserPrayer = new Map<string, Checkin>();
    for (const c of todayCheckins) byUserPrayer.set(`${c.userId}:${c.prayerName}`, c);
    const joined = openGroup.members.filter((m) => m.status === "joined");
    const invited = openGroup.members.filter((m) => m.status === "invited");
    const canAdmin = openGroup.myRole === "owner" || openGroup.myRole === "admin";

    // Weekly tally — verified check-ins per member.
    const tally = new Map<string, number>();
    for (const c of openGroup.checkins) if (c.verified) tally.set(c.userId, (tally.get(c.userId) ?? 0) + 1);

    return (
      <div className="mx-auto w-full max-w-lg px-4 pb-16 pt-6 sm:px-6">
        <button onClick={() => { setOpenGroup(null); refresh(); }} className="inline-flex items-center gap-1.5 text-sm font-medium transition-opacity hover:opacity-60" style={{ color: "var(--color-ink-muted)" }}>
          <ArrowLeft className="h-4 w-4" /> Groups
        </button>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>{openGroup.name}</h1>

        {openGroup.inviteCode && (
          <button
            onClick={() => { void navigator.clipboard?.writeText(openGroup.inviteCode!).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
            className="mt-3 inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition-opacity hover:opacity-80"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
          >
            {copied ? <Check className="h-4 w-4" style={{ color: "var(--color-success)" }} /> : <Copy className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />}
            Invite code: {openGroup.inviteCode}
          </button>
        )}

        {/* Log a prayer at the masjid */}
        <div className="mt-5 rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
            Prayed at the masjid? Log it — verified by GPS (within 400 m, before makruh).
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PRAYERS.map((p) => {
              const done = byUserPrayer.has(`${openGroup.me}:${p}`);
              return (
                <button
                  key={p}
                  onClick={() => logAttendance(p)}
                  disabled={logBusy !== null || done}
                  className="flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium capitalize transition-opacity hover:opacity-85 disabled:opacity-60"
                  style={done
                    ? { backgroundColor: "var(--color-accent-faint)", color: "var(--color-success)" }
                    : { backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                >
                  {logBusy === p ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : done ? <Check className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
                  {done ? `${p} logged` : p}
                </button>
              );
            })}
          </div>
          {logMsg && <p className="mt-2 text-xs" style={{ color: "var(--color-success)" }}>{logMsg}</p>}
          {error && <p className="mt-2 text-xs" style={{ color: "var(--color-warmth)" }}>{error}</p>}
        </div>

        {/* Today's board */}
        <h2 className="mt-8 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Today</h2>
        <div className="mt-2 overflow-x-auto rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr style={{ color: "var(--color-ink-muted)" }}>
                <th className="px-3 py-2.5 text-xs font-medium">Member</th>
                {PRAYERS.map((p) => <th key={p} className="px-2 py-2.5 text-center text-xs font-medium capitalize">{p.slice(0, 4)}</th>)}
                <th className="px-3 py-2.5 text-right text-xs font-medium">Week</th>
              </tr>
            </thead>
            <tbody>
              {joined.map((m) => (
                <tr key={m.id} style={{ borderTop: "1px solid var(--color-paper-3)" }}>
                  <td className="max-w-[120px] truncate px-3 py-2.5 font-medium" style={{ color: "var(--color-ink)" }}>
                    {m.name}{m.role === "owner" && <Crown className="ml-1 inline h-3 w-3" style={{ color: "var(--color-warmth)" }} />}
                  </td>
                  {PRAYERS.map((p) => {
                    const c = byUserPrayer.get(`${m.id}:${p}`);
                    return (
                      <td key={p} className="px-2 py-2.5 text-center">
                        {c ? (
                          <span title={c.masjidName ?? ""} className="text-xs font-medium" style={{ color: c.verified ? "var(--color-success)" : "var(--color-ink-muted)" }}>
                            {c.verified ? "●" : "○"}
                          </span>
                        ) : <span className="text-xs" style={{ color: "var(--color-paper-3)" }}>—</span>}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2.5 text-right text-xs font-semibold" style={{ color: "var(--color-ink-soft)" }}>{tally.get(m.id) ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>● verified at a masjid · ○ logged unverified · hover/tap a dot for the masjid name</p>

        {/* Members */}
        <h2 className="mt-8 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
          Members ({joined.length}{invited.length ? ` + ${invited.length} invited` : ""})
        </h2>
        <ul className="mt-2 overflow-hidden rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
          {[...joined, ...invited].map((m, i) => (
            <li key={m.id} style={i > 0 ? { borderTop: "1px solid var(--color-paper-3)" } : undefined}>
              <button
                className="flex w-full items-center gap-3 px-4 py-3 text-left"
                onClick={() => setManageOpen(manageOpen === m.id ? null : m.id)}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                  {m.avatarUrl ? (<>
                      {/* eslint-disable-next-line @next/next/no-img-element -- data-URL avatar */}
                      <img src={m.avatarUrl} alt="" className="h-full w-full object-cover" /></>) : <Users className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                    {m.name}
                    {m.role === "owner" && <Crown className="h-3.5 w-3.5" style={{ color: "var(--color-warmth)" }} />}
                    {m.role === "admin" && <Shield className="h-3.5 w-3.5" style={{ color: "var(--color-accent)" }} />}
                    {m.status === "invited" && <span className="text-[10px] uppercase" style={{ color: "var(--color-ink-muted)" }}>invited</span>}
                  </p>
                  {m.handle && <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>@{m.handle}</p>}
                </div>
                {(canAdmin || m.role !== "owner") && <ChevronDown className="h-4 w-4 transition-transform" style={{ color: "var(--color-ink-muted)", transform: manageOpen === m.id ? "rotate(180deg)" : undefined }} />}
              </button>
              {manageOpen === m.id && (
                <div className="flex gap-2 px-4 pb-3">
                  {openGroup.myRole === "owner" && m.role !== "owner" && (
                    <button
                      onClick={() => memberAction(() => fetch(`/api/jamaah/${openGroup.id}/members`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: m.id, role: m.role === "admin" ? "member" : "admin" }) }))}
                      className="rounded-full border px-3 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
                    >
                      {m.role === "admin" ? "Remove admin" : "Make admin"}
                    </button>
                  )}
                  {m.role !== "owner" && (canAdmin || m.id === openGroup.me) && (
                    <button
                      onClick={() => {
                        const leaving = m.id === openGroup.me;
                        void fetch(`/api/jamaah/${openGroup.id}/members?userId=${m.id}`, { method: "DELETE" }).then((r) => {
                          if (r.ok) { if (leaving) { setOpenGroup(null); refresh(); } else openDetail(openGroup.id); }
                          else setError("Couldn't do that.");
                        });
                      }}
                      className="rounded-full border px-3 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--color-warmth)", color: "var(--color-warmth)" }}
                    >
                      {m.id === openGroup.me ? "Leave" : "Remove"}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>


        {openGroup.isOwner && (
          <button
            onClick={() => {
              if (!confirm("Delete this group for everyone?")) return;
              void fetch(`/api/jamaah/${openGroup.id}`, { method: "DELETE" }).then(() => { setOpenGroup(null); refresh(); });
            }}
            className="mt-6 text-sm font-medium transition-opacity hover:opacity-60"
            style={{ color: "var(--color-warmth)" }}
          >
            Delete group
          </button>
        )}
      </div>
    );
  }

  // ── Groups list ──
  return (
    <div className="mx-auto w-full max-w-lg px-4 pb-16 pt-6 sm:px-6">
      <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-medium transition-opacity hover:opacity-60" style={{ color: "var(--color-ink-muted)" }}>
        <ArrowLeft className="h-4 w-4" /> Back
      </Link>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight sm:text-3xl" style={{ color: "var(--color-ink)" }}>Jamaah</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
        Groups where masjid attendance is real — verified by GPS, before makruh.
        See who actually made Fajr.
      </p>
      {error && <p className="mt-3 text-xs" style={{ color: "var(--color-warmth)" }}>{error}</p>}

      {/* Create */}
      <div className="mt-6 flex gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New group name — Fajr squad"
          maxLength={60}
          className="min-w-0 flex-1 rounded-xl border px-4 py-3 text-base outline-none focus:border-[var(--color-accent)]"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 48 }}
        />
        <button onClick={() => void createGroup()} disabled={busy || newName.trim().length < 2} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-3 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
          <Plus className="h-4 w-4" /> Create
        </button>
      </div>

      {/* Join by code */}
      <div className="mt-3 flex gap-2">
        <input
          value={joinCode}
          onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16))}
          placeholder="Invite code"
          autoCapitalize="characters"
          className="min-w-0 flex-1 rounded-xl border px-4 py-3 font-mono text-base tracking-widest outline-none focus:border-[var(--color-accent)]"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 48 }}
        />
        <button onClick={() => void join()} disabled={busy || joinCode.trim().length < 4} className="shrink-0 rounded-xl border px-4 py-3 text-sm font-medium transition-opacity hover:opacity-80 disabled:opacity-50" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
          Join
        </button>
      </div>

      {/* Groups */}
      {loaded && groups.length === 0 && invites.length === 0 && (
        <p className="mt-10 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
          No groups yet — create one and share its code with friends.
        </p>
      )}
      <ul className="mt-6 space-y-2">
        {groups.map((g) => (
          <li key={g.id}>
            <button
              onClick={() => openDetail(g.id)}
              className="flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors hover:bg-[var(--color-paper-2)]"
              style={{ borderColor: "var(--color-paper-3)" }}
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full" style={{ backgroundColor: "var(--color-accent-faint)" }}>
                <Users className="h-5 w-5" style={{ color: "var(--color-accent)" }} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                  {g.name}
                  {g.isOwner && <Crown className="h-3.5 w-3.5" style={{ color: "var(--color-warmth)" }} />}
                  {g.role === "admin" && <Shield className="h-3.5 w-3.5" style={{ color: "var(--color-accent)" }} />}
                </p>
                <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>{g.memberCount} member{g.memberCount === 1 ? "" : "s"}</p>
              </div>
            </button>
          </li>
        ))}
      </ul>
      {invites.length > 0 && (
        <>
          <h2 className="mt-8 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Invites</h2>
          <ul className="mt-2 space-y-2">
            {invites.map((g) => (
              <li key={g.id}>
                <button onClick={() => openDetail(g.id)} className="flex w-full items-center gap-3 rounded-xl border border-dashed p-4 text-left" style={{ borderColor: "var(--color-accent)" }}>
                  <X className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
                  <span className="text-sm" style={{ color: "var(--color-ink)" }}>{g.name} — invited</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
