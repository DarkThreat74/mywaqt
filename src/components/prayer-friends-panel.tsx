"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Check, ChevronDown, Eye, Flame, Link2, MessageCircle, Pencil, User, UserPlus, Users } from "lucide-react";
import { getSunnahsForMadhab } from "@/lib/prayer/sunnahs";
import { todayInTimezone, sanitizeTimings } from "@/lib/prayer/checkin";
import { getCachedPrayerSettings } from "@/lib/offline/settings-cache";
import { invalidateApiCache } from "@/lib/sw-helpers";
import { shareNative } from "@/lib/native-bridge";
import { useUISFX } from "@/components/uisfx-provider";
import { cacheBlob } from "@/lib/offline/cache-writers";
import { PrayerDots, type Friend, type PrayerTimes } from "@/components/prayer-league";

interface Analytics {
  timezone: string | null;
  madhab?: string;
  streak?: number;
  thisWeekPrayed?: number;
  weekCompleteDays?: number;
  weekSunnah?: number;
}
interface TodayLog { prayerName: string; status: string }

/**
 * The whole friends surface — moved here from the Prayer tab so the Social
 * app owns people while Prayer stays prayer-focused. Self-contained: fetches
 * its own friends, requests, visibility settings, and today's league data.
 */
export default function PrayerFriendsPanel() {
  const [friendError, setFriendError] = useState<string | null>(null);
  const [friendSuccess, setFriendSuccess] = useState<string | null>(null);
  const [addingFriend, setAddingFriend] = useState(false);
  const [pendingRequests, setPendingRequests] = useState<Array<{
    id: string;
    createdAt: string;
    requester: { id: string; firstName: string | null; displayName: string | null; avatarUrl: string | null };
  }>>([]);
  const [sentRequests, setSentRequests] = useState<Array<{
    id: string;
    name: string;
    avatarUrl: string | null;
    status: "pending" | "accepted" | "rejected" | "expired";
    createdAt: string;
    expiresAt: string | null;
  }>>([]);
  const [friendsView, setFriendsView] = useState<"mine" | "add">("mine");
  // Nickname editing — id of the friend whose field is open.
  const [nickEditing, setNickEditing] = useState<string | null>(null);
  const [nickValue, setNickValue] = useState("");
  // Friends opt-in gate — null until the activate endpoint answers.
  const [friendsActive, setFriendsActive] = useState<boolean | null>(null);
  const [activating, setActivating] = useState(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);

  async function activateFriends() {
    if (activating) return;
    setActivating(true);
    try {
      const res = await fetch("/api/prayer-friends/activate", { method: "POST" });
      if (res.ok) {
        setFriendsActive(true);
        invalidateApiCache("/api/prayer-friends");
      }
    } catch { /* offline */ }
    setActivating(false);
  }

  async function toggleLeagueHide(friendId: string, hidden: boolean) {
    // Optimistic — the eye flips instantly; server reconciles.
    setFriends((prev) => prev.map((f) => (f.id === friendId ? { ...f, hiddenFromLeague: hidden } : f)));
    const res = await fetch("/api/prayer-friends/nickname", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ friendId, hiddenFromLeague: hidden }),
    }).catch(() => null);
    if (res?.ok) {
      invalidateApiCache("/api/prayer-friends");
    } else {
      setFriends((prev) => prev.map((f) => (f.id === friendId ? { ...f, hiddenFromLeague: !hidden } : f)));
      showNudgeToast("Couldn't update — try again.", false);
    }
  }

  async function saveNickname(friendId: string) {
    const res = await fetch("/api/prayer-friends/nickname", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ friendId, nickname: nickValue }),
    }).catch(() => null);
    if (res?.ok) {
      setNickEditing(null);
      void refreshFriends();
    }
  }
  const [visOpen, setVisOpen] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<{
    friendsSeeStreak: boolean;
    friendsSeeTodayStatus: boolean;
    friendsSeeSunnah: boolean;
    friendsSeeMasjidPct: boolean;
    friendsNotifyComplete: boolean;
    friendsSearchable: boolean;
  }>({ friendsSeeStreak: true, friendsSeeTodayStatus: true, friendsSeeSunnah: false, friendsSeeMasjidPct: true, friendsNotifyComplete: false, friendsSearchable: true });
  const [nameQuery, setNameQuery] = useState("");
  const [nameResults, setNameResults] = useState<{ name: string; code: string; relation: string | null; avatarUrl: string | null }[] | null>(null);
  const [raceSort, setRaceSort] = useState<"streak" | "week">("week");
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [todayLogs, setTodayLogs] = useState<TodayLog[]>([]);
  const [todaySunnahs, setTodaySunnahs] = useState<string[]>([]);
  const [prayerTimes, setPrayerTimes] = useState<PrayerTimes | null>(null);
  const [madhab, setMadhab] = useState<string>("hanafi");
  const [currentTime, setCurrentTime] = useState<Date | null>(null);

  const cachedTimezone = getCachedPrayerSettings()?.timezone ?? null;
  const userTimezone = analytics?.timezone ?? cachedTimezone;
  const todayStr = currentTime ? todayInTimezone(userTimezone) : null;
  const myStreak = analytics?.streak || 0;
  const myWeekPrayed = analytics?.thisWeekPrayed || 0;
  const myComplete = analytics?.weekCompleteDays || 0;

  useEffect(() => {
    Promise.resolve().then(() => setCurrentTime(new Date()));
    const t = setInterval(() => setCurrentTime(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const refreshFriends = useCallback(async () => {
    const res = await fetch("/api/prayer-friends").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => []);
      if (Array.isArray(data)) {
        setFriends(data);
        cacheBlob("friends", data);
      }
    }
  }, []);

  // Initial load — friends data plus whatever the league rows need
  // (own today's logs/times and weekly analytics).
  useEffect(() => {
    if (!todayStr) return;
    let cancelled = false;
    (async () => {
      const [friendsRes, pendingRes, outgoingRes, visibilityRes, profileRes, activateRes, analyticsRes, logsRes, sunnahRes, timesRes] = await Promise.all([
        fetch("/api/prayer-friends").catch(() => null),
        fetch("/api/prayer-friends/pending").catch(() => null),
        fetch("/api/prayer-friends/outgoing").catch(() => null),
        fetch("/api/settings/prayer-settings").catch(() => null),
        fetch("/api/profile").catch(() => null),
        fetch("/api/prayer-friends/activate").catch(() => null),
        fetch("/api/prayer-log/analytics?range=weekly").catch(() => null),
        fetch(`/api/prayer-log?date=${todayStr}`).catch(() => null),
        fetch(`/api/prayer-log/sunnah?date=${todayStr}`).catch(() => null),
        fetch(`/api/prayer-times?date=${todayStr}`).catch(() => null),
      ]);
      if (cancelled) return;
      if (friendsRes?.ok) {
        const data = await friendsRes.json().catch(() => []);
        if (Array.isArray(data)) { setFriends(data); cacheBlob("friends", data); }
      }
      if (pendingRes?.ok) {
        const data = await pendingRes.json().catch(() => null);
        if (data?.requests && Array.isArray(data.requests)) setPendingRequests(data.requests);
      }
      if (outgoingRes?.ok) {
        const data = await outgoingRes.json().catch(() => null);
        if (data?.requests && Array.isArray(data.requests)) setSentRequests(data.requests);
      }
      if (profileRes?.ok) {
        const data = await profileRes.json().catch(() => null);
        if (data?.avatarUrl) setMyAvatar(data.avatarUrl);
      }
      if (activateRes?.ok) {
        const data = await activateRes.json().catch(() => null);
        if (data && typeof data.active === "boolean") setFriendsActive(data.active);
      }
      if (visibilityRes?.ok) {
        const data = await visibilityRes.json().catch(() => null);
        if (data && typeof data.friendsSeeStreak === "boolean") {
          setVisibility({
            friendsSeeStreak: data.friendsSeeStreak,
            friendsSeeTodayStatus: data.friendsSeeTodayStatus,
            friendsSeeSunnah: data.friendsSeeSunnah,
            friendsSeeMasjidPct: data.friendsSeeMasjidPct,
            friendsNotifyComplete: data.friendsNotifyComplete === true,
            friendsSearchable: data.friendsSearchable !== false,
          });
        }
      }
      if (analyticsRes?.ok) {
        const data = await analyticsRes.json().catch(() => null);
        if (data) { setAnalytics(data); if (data.madhab) setMadhab(data.madhab); }
      }
      if (logsRes?.ok) {
        const data = await logsRes.json().catch(() => null);
        if (data) setTodayLogs(Array.isArray(data) ? data : data.logs || []);
      }
      if (sunnahRes?.ok) {
        const data = await sunnahRes.json().catch(() => []);
        if (Array.isArray(data)) setTodaySunnahs(data.filter((l: { prayed: boolean }) => l.prayed).map((l: { sunnahKey: string }) => l.sunnahKey));
      }
      if (timesRes?.ok) {
        const data = await timesRes.json().catch(() => null);
        const safe = sanitizeTimings(data);
        if (safe) setPrayerTimes(safe);
      }
    })();
    return () => { cancelled = true; };
  }, [todayStr]);

  // Friends' dots refresh on prayer events + a quiet 60s poll.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUpdated = () => {
      if (!navigator.onLine || timer) return;
      timer = setTimeout(() => { timer = null; void refreshFriends(); }, 1500);
    };
    window.addEventListener("waqt:prayer-updated", onUpdated);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("waqt:prayer-updated", onUpdated);
    };
  }, [refreshFriends]);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden || !navigator.onLine) return;
      void refreshFriends();
    }, 60_000);
    return () => clearInterval(t);
  }, [refreshFriends]);

  async function handleInviteLink() {
    setFriendError(null);
    try {
      const res = await fetch("/api/prayer-friends/invite", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        setFriendError(data.error || "Couldn't create invite link.");
        setTimeout(() => setFriendError(null), 4000);
        return;
      }
      const shared = await shareNative({
        title: "Be my prayer buddy on Waqt",
        text: `Add me as a prayer buddy on Waqt — open this link: ${data.url}`,
        url: data.url,
      });
      if (!shared) {
        try {
          await navigator.clipboard.writeText(data.url);
          setFriendSuccess("Invite link copied — send it to them anywhere.");
          setTimeout(() => setFriendSuccess(null), 3000);
        } catch { /* ignore */ }
      }
    } catch {
      setFriendError("Network error.");
      setTimeout(() => setFriendError(null), 4000);
    }
  }


  useEffect(() => {
    const t = setTimeout(() => {
      const q = nameQuery.trim();
      if (q.length < 2) { setNameResults(null); return; }
      fetch(`/api/prayer-friends/search?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((d) => setNameResults(Array.isArray(d.results) ? d.results : []))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [nameQuery]);

  async function handleAddFriend(codeArg?: string) {

    const code = (codeArg ?? "").trim().toUpperCase();
    if (!code) return;
    setFriendError(null);
    setFriendSuccess(null);
    setAddingFriend(true);
    try {
      const res = await fetch("/api/prayer-friends/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.pending) {
        setFriendSuccess(data.message || "Friend request sent! They'll need to accept it.");
        setNameQuery("");
        setNameResults(null);
        setTimeout(() => setFriendSuccess(null), 5000);
      } else if (res.ok && !data.offline && data.friend && !data.pending) {
        // Auto-accepted (e.g. they had already sent us a request)
        invalidateApiCache("/api/prayer-friends");
        setFriends((prev) => {
          const updated = [...prev, data.friend];
          cacheBlob("friends", updated);
          return updated;
        });
        setPendingRequests((prev) => prev.filter((r) => r.requester.id !== data.friend.id));
        setFriendSuccess(`You are now friends with ${data.friend.firstName || data.friend.displayName || "friend"}!`);
        setNameQuery("");
        setNameResults(null);
        setTimeout(() => setFriendSuccess(null), 4000);
      } else if (data.offline) {
        setFriendSuccess("Saved offline — will sync when online.");
        setTimeout(() => setFriendSuccess(null), 3000);
      } else {
        setFriendError(data.error || "Failed to add friend.");
      }
    } catch {
      setFriendError("Network error.");
    } finally {
      setAddingFriend(false);
    }
  }


  async function handleRespondRequest(requestId: string, action: "accept" | "reject") {
    setRespondingId(requestId);
    try {
      const res = await fetch("/api/prayer-friends/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, action }),
      });
      if (res.ok) {
        await res.json().catch(() => ({}));
        setPendingRequests((prev) => prev.filter((r) => r.id !== requestId));
        if (action === "accept") {
          // Refresh friends list to include the new friend
          const friendsRes = await fetch("/api/prayer-friends");
          if (friendsRes.ok) {
            const friendsData = await friendsRes.json().catch(() => null);
            if (Array.isArray(friendsData)) {
              setFriends(friendsData);
              cacheBlob("friends", friendsData);
            }
          }
          setFriendSuccess("Friend request accepted!");
          setTimeout(() => setFriendSuccess(null), 3000);
        }
      }
    } catch {
      // ignore
    } finally {
      setRespondingId(null);
    }
  }


  const [reminding, setReminding] = useState<Set<string>>(new Set());
  const [nudgeToast, setNudgeToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const { play: playSfx } = useUISFX();

  function showNudgeToast(msg: string, ok: boolean) {
    setNudgeToast({ msg, ok });
    setTimeout(() => setNudgeToast(null), 2600);
  }

  async function handleRemindFriend(friendId: string, prayerName: string) {
    const key = `${friendId}:${prayerName}`;
    if (reminding.has(key)) return;
    setReminding((prev) => new Set(prev).add(key));
    playSfx("send"); // same cue family as the fidget/learn sounds
    const label = prayerName.charAt(0).toUpperCase() + prayerName.slice(1);
    const friendName = friends.find((f) => f.id === friendId)?.shownName || friends.find((f) => f.id === friendId)?.displayName || friends.find((f) => f.id === friendId)?.firstName || "your friend";
    try {
      const res = await fetch("/api/prayer-friends/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ friendId, prayerName }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFriends((prev) => {
          const updated = prev.map((f) =>
            f.id === friendId
              ? { ...f, remindedAt: { ...(f.remindedAt ?? {}), [prayerName]: data.remindedAt ?? new Date().toISOString() } }
              : f,
          );
          cacheBlob("friends", updated);
          return updated;
        });
        showNudgeToast(`Nudged ${friendName} to pray ${label}`, true);
      } else {
        showNudgeToast(data.error || "Couldn't send the nudge.", false);
      }
    } catch {
      showNudgeToast("Network error — try again.", false);
    } finally {
      setReminding((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  async function handleToggleVisibility(
    key: keyof typeof visibility,
    value: boolean,
  ) {
    const prev = visibility;
    const next = { ...visibility, [key]: value };
    setVisibility(next);
    try {
      const res = await fetch("/api/settings/prayer-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: value }),
      });
      if (!res.ok) throw new Error("Server rejected the change");
    } catch {
      // revert on failure (network error or non-OK response)
      setVisibility(prev);
    }
  }

  return (
    <>
      {nudgeToast && (
        <div
          className="fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-xs font-medium shadow-lg"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
        >
          {nudgeToast.ok ? <Bell className="h-3.5 w-3.5" /> : <span className="text-xs font-bold">!</span>}
          {nudgeToast.msg}
        </div>
      )}
        <div className="overflow-hidden rounded-2xl border" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
          <div className="border-b px-4 py-3 sm:px-5" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                <Users className="h-4 w-4" /> Friends
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setFriendsView("mine")}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    backgroundColor: friendsView === "mine" ? "var(--color-accent)" : "transparent",
                    color: friendsView === "mine" ? "var(--color-paper)" : "var(--color-ink-muted)",
                    border: "1px solid var(--color-paper-3)",
                  }}
                >
                  Friends{friends.length > 0 ? ` (${friends.length})` : ""}
                </button>
                <button
                  onClick={() => setFriendsView("add")}
                  aria-label={`Add friends${pendingRequests.length > 0 ? ` — ${pendingRequests.length} pending request${pendingRequests.length === 1 ? "" : "s"}` : ""}`}
                  title="Add friends"
                  className="relative flex h-7 w-7 items-center justify-center rounded-lg border transition-colors"
                  style={{
                    borderColor: "var(--color-paper-3)",
                    backgroundColor: friendsView === "add" ? "var(--color-accent)" : "transparent",
                    color: friendsView === "add" ? "var(--color-paper)" : "var(--color-ink-muted)",
                  }}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {pendingRequests.length > 0 && (
                    <span
                      className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold"
                      style={{ backgroundColor: "var(--color-warmth)", color: "var(--color-paper)" }}
                    >
                      {pendingRequests.length}
                    </span>
                  )}
                </button>
              </div>
            </div>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              You only see each other&apos;s stats after both sides accept — and only what each person shares.
            </p>
          </div>
          <div className="px-4 py-4 sm:px-5">
            {/* Friends is opt-in — until activated nobody can add you and
                you can't add anyone. One tap turns the whole tab on. */}
            {friendsActive === false && (
              <div className="rounded-xl border p-5 text-center" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                <Users className="mx-auto mb-2 h-6 w-6" style={{ color: "var(--color-accent)" }} />
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Friends is off</p>
                <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                  Activate to let people add you, join the league, and compete on streaks. You control exactly what friends see.
                </p>
                <button
                  onClick={() => void activateFriends()}
                  disabled={activating}
                  className="mt-4 w-full max-w-xs rounded-xl px-4 py-2.5 text-sm font-semibold transition-opacity disabled:opacity-60"
                  style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)", minHeight: 44 }}
                >
                  {activating ? "Activating…" : "Activate friends"}
                </button>
              </div>
            )}
            {friendsActive !== false && friendsView === "add" && (<>
            {/* ── Find by name — the only way in. Requests live 3 days;
                unanswered ones expire and can be re-sent. ── */}
            <div className="relative mb-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={nameQuery}
                  onChange={(e) => setNameQuery(e.target.value)}
                  placeholder="Search by name — e.g. “Saad”"
                  maxLength={40}
                  className="flex-1 rounded-lg border px-3 py-2 text-sm"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 40 }}
                  aria-label="Search friends by name"
                />
                <button
                  onClick={handleInviteLink}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors"
                  style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)", minHeight: 40 }}
                  title="Share an invite link — no search needed"
                >
                  <Link2 className="h-3.5 w-3.5" /> Link
                </button>
              </div>
              {nameResults !== null && nameQuery.trim().length >= 2 && (
                <div className="mt-1 space-y-1 rounded-xl border p-1.5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                  {nameResults.length === 0 && (
                    <p className="px-2 py-1.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>No one by that name — they may have hidden themselves in settings.</p>
                  )}
                  {nameResults.map((r) => (
                    <div key={r.code} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {r.avatarUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                          <img src={r.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" style={{ outline: "1px solid var(--color-paper-3)" }} />
                        ) : (
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold" style={{ backgroundColor: "var(--color-paper-2)", color: "var(--color-ink-muted)" }}>
                            {r.name.charAt(0).toUpperCase()}
                          </span>
                        )}
                        <div className="min-w-0">
                        <span className="block truncate text-sm font-medium" style={{ color: "var(--color-ink)" }}>{r.name}</span>
                        </div>
                      </div>
                      {r.relation === "accepted" ? (
                        <span className="flex items-center gap-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                          <Check className="h-3 w-3" style={{ color: "var(--color-success)" }} /> Friends
                        </span>
                      ) : r.relation === "pending" ? (
                        <span className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>Requested</span>
                      ) : (
                        <button
                          onClick={() => handleAddFriend(r.code)}
                          disabled={addingFriend}
                          className="rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                          style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }}
                        >
                          Add
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {friendError && <p className="mb-3 text-xs" style={{ color: "var(--color-warmth)" }}>{friendError}</p>}
            {friendSuccess && <p className="mb-3 text-xs" style={{ color: "var(--color-success)" }}>{friendSuccess}</p>}

            {/* ── Visibility controls — collapsed by default ── */}
            <div className="mb-4 rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
              <button
                onClick={() => setVisOpen((o) => !o)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                aria-expanded={visOpen}
                aria-controls="friend-visibility-panel"
              >
                <span>
                  <span className="block text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                    What friends can see
                  </span>
                  <span className="mt-0.5 block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    Your privacy settings — apply to every friend, current and future.
                  </span>
                </span>
                <ChevronDown
                  className="h-4 w-4 shrink-0 transition-transform"
                  style={{ color: "var(--color-ink-muted)", transform: visOpen ? "rotate(180deg)" : undefined }}
                />
              </button>
              {visOpen && (
                <div id="friend-visibility-panel" className="flex flex-col gap-3 border-t px-3 pb-3 pt-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
                  {([
                    { key: "friendsSeeStreak", label: "My streak & complete days", help: "Friends see your current streak and how many fully-complete days you've had." },
                    { key: "friendsSeeTodayStatus", label: "Today's per-prayer status", help: "Friends see which of today's five prayers you've logged — the dots under their name." },
                    { key: "friendsSeeSunnah", label: "Today's sunnah prayers", help: "Friends see which sunnahs you've logged today, alongside the fard dots." },
                    { key: "friendsSeeMasjidPct", label: "My masjid percentage", help: "Friends see what share of your logged prayers were at the masjid." },
                    { key: "friendsNotifyComplete", label: "Notify me when a friend completes all 5", help: "You get a push when a friend finishes their day — it does not share anything extra about you." },
                    { key: "friendsSearchable", label: "Let others find me by name", help: "People who aren't your friend can find you in name search. They still need to send a request you accept." },
                  ] as const).map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="block text-xs font-medium" style={{ color: "var(--color-ink-soft)" }}>{item.label}</span>
                        <span className="mt-0.5 block text-[10px] leading-snug" style={{ color: "var(--color-ink-muted)" }}>{item.help}</span>
                      </div>
                      <button
                        onClick={() => handleToggleVisibility(item.key, !visibility[item.key])}
                        className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                        style={{ backgroundColor: visibility[item.key] ? "var(--color-accent)" : "var(--color-paper-3)" }}
                        aria-label={`Toggle ${item.label}`}
                        aria-pressed={visibility[item.key]}
                      >
                        <span
                          className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                          style={{ left: visibility[item.key] ? "18px" : "2px" }}
                        />
                      </button>
                    </div>
                  ))}
                  <p className="border-t pt-2.5 text-[10px] leading-snug" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
                    Changes apply to <b>all existing friends</b> immediately — these are account-level settings, not per-friend. People who haven&apos;t accepted you (or you them) never see these stats regardless.
                  </p>
                </div>
              )}
            </div>

            {/* ── Pending friend requests ── */}
            {pendingRequests.length > 0 && (
              <div className="mb-4 space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  Friend requests ({pendingRequests.length})
                </p>
                {pendingRequests.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center gap-3 rounded-xl border p-3"
                    style={{ borderColor: "var(--color-accent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 5%, transparent)" }}
                  >
                    {req.requester.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                      <img src={req.requester.avatarUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" style={{ outline: "1px solid var(--color-paper-3)" }} />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold" style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}>
                        {(req.requester.firstName || req.requester.displayName || "?").charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                        {req.requester.firstName || req.requester.displayName || "Someone"}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                        wants to connect with you
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button
                        onClick={() => handleRespondRequest(req.id, "accept")}
                        disabled={respondingId === req.id}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50"
                        style={{ backgroundColor: "var(--color-success)", color: "var(--color-paper)", minHeight: 32 }}
                      >
                        Accept
                      </button>
                      <button
                        onClick={() => handleRespondRequest(req.id, "reject")}
                        disabled={respondingId === req.id}
                        className="rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50"
                        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)", minHeight: 32 }}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* ── Requests I've sent — status is server-authoritative;
                pending lapses to "expired" 72h after sending ── */}
            {sentRequests.length > 0 && (
              <div className="mb-4 space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  Requests you&rsquo;ve sent
                </p>
                {sentRequests.map((req) => {
                  const chip = {
                    pending: { label: "Pending", color: "var(--color-accent)" },
                    accepted: { label: "Accepted", color: "var(--color-success)" },
                    rejected: { label: "Declined", color: "var(--color-ink-muted)" },
                    expired: { label: "Expired", color: "var(--color-ink-muted)" },
                  }[req.status];
                  return (
                    <div
                      key={req.id}
                      className="flex items-center gap-3 rounded-xl border p-3"
                      style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
                    >
                      {req.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                        <img src={req.avatarUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" style={{ outline: "1px solid var(--color-paper-3)" }} />
                      ) : (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold" style={{ backgroundColor: "var(--color-paper-2)", color: "var(--color-ink-soft)" }}>
                          {req.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{req.name}</div>
                        <div className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                          sent {new Date(req.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                          {req.expiresAt && ` · expires ${new Date(req.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${new Date(req.expiresAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`}
                        </div>
                      </div>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium"
                        style={{
                          color: chip.color,
                          backgroundColor: `color-mix(in oklab, ${chip.color} 10%, transparent)`,
                        }}
                      >
                        {chip.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            </>)}

            {friendsActive !== false && friendsView === "mine" && (<>
            {friends.length === 0 ? (
              <div className="rounded-lg border border-dashed py-6 text-center" style={{ borderColor: "var(--color-paper-3)" }}>
                <Users className="mx-auto mb-2 h-6 w-6" style={{ color: "var(--color-ink-muted)" }} />
                <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>
                  No friends yet — add one in the <b>Add friends</b> tab, then compete here.
                </p>
                <button
                  onClick={() => setFriendsView("add")}
                  className="mt-3 rounded-lg border px-3 py-1.5 text-xs font-medium"
                  style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }}
                >
                  Add friends
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {/* Weekly race vs all-time streak — a fresh race every week so
                    newer friends can actually win (Duolingo league model) */}
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                    Leaderboard
                  </p>
                  <div className="flex rounded-lg border p-0.5" style={{ borderColor: "var(--color-paper-3)" }}>
                    {([
                      { key: "week", label: "This week" },
                      { key: "streak", label: "Streak" },
                    ] as const).map((opt) => (
                      <button
                        key={opt.key}
                        onClick={() => setRaceSort(opt.key)}
                        className="rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor: raceSort === opt.key ? "var(--color-accent)" : "transparent",
                          color: raceSort === opt.key ? "var(--color-paper)" : "var(--color-ink-muted)",
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                {/* One leaderboard — "You" races in the same card shape as
                    everyone else. Hidden friends drop out of the race into
                    the collapsed footer below. */}
                {(() => {
                  const visible = friends.filter((f) => !f.hiddenFromLeague);
                  const hidden = friends.filter((f) => f.hiddenFromLeague);
                  type Row = { key: string; me?: boolean; friend?: Friend; week: number; streak: number };
                  const rows: Row[] = [
                    { key: "me", me: true, week: myWeekPrayed, streak: myStreak },
                    ...visible.map((f) => ({ key: f.id, friend: f, week: f.thisWeekPrayed ?? -1, streak: f.streak ?? -1 })),
                  ];
                  rows.sort((a, b) => raceSort === "week"
                    ? b.week - a.week || b.streak - a.streak
                    : b.streak - a.streak || b.week - a.week);
                  const renderFriend = (friend: Friend, idx: number) => {
                    const streakVal = friend.streak ?? null;
                    const imWinning = streakVal !== null && myStreak >= streakVal;
                    const streakLabel = streakVal !== null ? streakVal : "—";
                    const subStats: string[] = [];
                    if (friend.thisWeekPrayed !== null) subStats.push(`${friend.thisWeekPrayed} this week`);
                    if (friend.weekCompleteDays !== null) subStats.push(`${friend.weekCompleteDays} complete`);
                    if (friend.masjidPct !== null) subStats.push(`${friend.masjidPct}% masjid`);
                    return (
                      <div
                        key={friend.id}
                        className="relative rounded-xl border p-3"
                        style={{ borderColor: "var(--color-paper-3)" }}
                      >
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            {friend.avatarUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                              <img
                                src={friend.avatarUrl}
                                alt=""
                                className="h-9 w-9 rounded-full object-cover"
                                style={{ outline: "1px solid var(--color-paper-3)" }}
                              />
                            ) : (
                              <div
                                className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold"
                                style={{
                                  backgroundColor: idx === 0 ? "color-mix(in oklab, var(--color-warmth) 20%, transparent)" : "var(--color-paper-2)",
                                  color: idx === 0 ? "var(--color-warmth)" : "var(--color-ink-muted)",
                                }}
                              >
                                {(friend.shownName || friend.firstName || friend.displayName || "?").charAt(0).toUpperCase()}
                              </div>
                            )}
                            <span
                              className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold"
                              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                            >
                              {idx + 1}
                            </span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                              <span className="truncate">{friend.shownName || friend.firstName || friend.displayName || "Friend"}</span>
                              <button
                                onClick={() => { setNickEditing(friend.id); setNickValue(friend.nickname ?? ""); }}
                                className="shrink-0 rounded p-0.5 transition-opacity hover:opacity-70"
                                style={{ color: "var(--color-ink-muted)" }}
                                aria-label={`Set a nickname for ${friend.shownName || "friend"}`}
                                title="Set nickname — only you see it"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            </div>
                            {friend.nickname && (
                              <div className="truncate text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                                {friend.firstName || friend.displayName}
                              </div>
                            )}
                            {nickEditing === friend.id && (
                              <div className="mt-1 flex items-center gap-1.5">
                                <input
                                  autoFocus
                                  value={nickValue}
                                  onChange={(e) => setNickValue(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === "Enter") void saveNickname(friend.id); if (e.key === "Escape") setNickEditing(null); }}
                                  placeholder="Nickname — only you see it"
                                  maxLength={40}
                                  className="min-w-0 flex-1 rounded-md border px-2 py-1 text-xs outline-none focus:border-[var(--color-accent)]"
                                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                                />
                                <button
                                  onClick={() => void saveNickname(friend.id)}
                                  className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium"
                                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                                >
                                  Save
                                </button>
                              </div>
                            )}
                            <div className="truncate text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                              {subStats.length > 0 ? subStats.join(" · ") : "Stats private"}
                            </div>
                            {friend.sharedStreak && friend.sharedStreak.streak > 0 && (
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium" style={{ color: "var(--color-accent)" }}>
                                <Link2 className="h-3 w-3" />
                                {friend.sharedStreak.streak}-day chain together
                                {friend.sharedStreak.bestStreak > friend.sharedStreak.streak && (
                                  <span style={{ color: "var(--color-ink-muted)" }}>(best {friend.sharedStreak.bestStreak})</span>
                                )}
                              </div>
                            )}
                          </div>
                          <Link
                            href={`/messages/${friend.id}`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors"
                            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                            aria-label={`Message ${friend.shownName || friend.firstName || friend.displayName || "friend"}`}
                            title="Message"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </Link>
                          <Link
                            href={`/profile/${friend.id}`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors"
                            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                            aria-label={`View ${friend.shownName || friend.firstName || friend.displayName || "friend"}'s profile`}
                            title="View profile"
                          >
                            <User className="h-3.5 w-3.5" />
                          </Link>
                          <div className="text-right">
                            <div className="flex items-center gap-1 text-lg font-bold tabular-nums" style={{ color: imWinning ? "var(--color-ink-soft)" : "var(--color-warmth)" }}>
                              <Flame className="h-4 w-4" /> {streakLabel}
                            </div>
                            <div className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>day streak</div>
                          </div>
                        </div>
                        {/* Today's prayers — tap an open dot to send a reminder */}
                        <div className="mt-2.5 flex items-center justify-center gap-2 border-t pt-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
                          <PrayerDots
                            name={friend.shownName || friend.firstName || friend.displayName || "Friend"}
                            isMe={false}
                            todayLogs={friend.todayLogs}
                            todaySunnahs={friend.todaySunnahs}
                            sunnahDefs={getSunnahsForMadhab(madhab)}
                            prayerTimes={friend.times ?? null}
                            currentTime={currentTime}
                            todayVisible={friend.todayVisible}
                            remindedAt={friend.remindedAt}
                            reminding={new Set([...reminding].filter((k) => k.startsWith(`${friend.id}:`)).map((k) => k.split(":")[1]))}
                            onRemind={(prayer) => handleRemindFriend(friend.id, prayer)}
                            timezone={friend.timezone}
                            compact
                          />
                        </div>
                      </div>
                    );
                  };
                  return (
                    <>
                      {rows.map((row, idx) => {
                        if (row.me) {
                          return (
                            <div
                              key="me"
                              className="relative rounded-xl border p-3"
                              style={{
                                borderColor: "var(--color-accent)",
                                backgroundColor: "color-mix(in oklab, var(--color-accent) 6%, transparent)",
                              }}
                            >
                              <div className="flex items-center gap-3">
                                <div className="relative shrink-0">
                                  {myAvatar ? (
                                    // eslint-disable-next-line @next/next/no-img-element -- data URL avatar
                                    <img src={myAvatar} alt="" className="h-9 w-9 rounded-full object-cover" style={{ outline: "1px solid var(--color-paper-3)" }} />
                                  ) : (
                                    <div className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold" style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}>
                                      {myAvatar ? "" : "Y"}
                                    </div>
                                  )}
                                  <span
                                    className="absolute -left-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full text-[8px] font-bold"
                                    style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                                  >
                                    {idx + 1}
                                  </span>
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>You</div>
                                  <div className="truncate text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                                    {analytics ? `${myWeekPrayed} this week · ${myComplete} complete days` : "—"}
                                  </div>
                                </div>
                                <div className="text-right">
                                  <div className="flex items-center gap-1 text-lg font-bold tabular-nums" style={{ color: "var(--color-accent)" }}>
                                    <Flame className="h-4 w-4" /> {analytics ? myStreak : "—"}
                                  </div>
                                  <div className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>day streak</div>
                                </div>
                              </div>
                              {/* Same dots row — tapping an open salah logs it */}
                              <div className="mt-2.5 flex items-center justify-center gap-2 border-t pt-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
                                <PrayerDots
                                  name="You"
                                  isMe
                                  todayLogs={todayLogs}
                                  todaySunnahs={todaySunnahs}
                                  sunnahDefs={getSunnahsForMadhab(madhab)}
                                  prayerTimes={prayerTimes}
                                  currentTime={currentTime}
                                  todayVisible
                                  onCheckIn={undefined}
                                  timezone={userTimezone}
                                  compact
                                />
                              </div>
                            </div>
                          );
                        }
                        return renderFriend(row.friend!, idx);
                      })}
                      {hidden.length > 0 && (
                        <div className="rounded-xl border border-dashed" style={{ borderColor: "var(--color-paper-3)" }}>
                          <button
                            onClick={() => setHiddenOpen((o) => !o)}
                            className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium"
                            style={{ color: "var(--color-ink-muted)" }}
                            aria-expanded={hiddenOpen}
                          >
                            {hidden.length} hidden from the leaderboard
                            <ChevronDown className="h-3.5 w-3.5 transition-transform" style={{ transform: hiddenOpen ? "rotate(180deg)" : undefined }} />
                          </button>
                          {hiddenOpen && (
                            <div className="space-y-1.5 border-t px-3 py-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
                              {hidden.map((f) => (
                                <div key={f.id} className="flex items-center gap-2">
                                  <span className="min-w-0 flex-1 truncate text-xs" style={{ color: "var(--color-ink-soft)" }}>
                                    {f.shownName || f.firstName || f.displayName || "Friend"}
                                  </span>
                                  <button
                                    onClick={() => void toggleLeagueHide(f.id, false)}
                                    className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                                  >
                                    <Eye className="h-3 w-3" /> Show
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            </>)}
          </div>
        </div>
    </>
  );
}
