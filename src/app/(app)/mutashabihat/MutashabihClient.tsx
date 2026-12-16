"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, Loader2, Flame, Swords, ChevronDown } from "lucide-react";
import { SURAHS } from "@/lib/content/quran";
import MutashabihMatchView from "./MutashabihMatchView";
import FriendPicker from "@/components/friend-picker";
import { MatchHistory } from "@/components/match-history";
import { refreshInbox } from "@/lib/inbox";
import {
  tailOf, distinctSurahs, distinctTails,
  type MutashabihFamily as Family,
  type MutashabihMode as Mode,
} from "@/lib/mutashabih";

const MODES: { id: Mode; en: string; ar: string; desc: string }[] = [
  { id: "count", en: "How many times?", ar: "كم مرة", desc: "A shared fragment — how many ayahs carry it?" },
  { id: "homes", en: "Every home", ar: "كل موضع", desc: "It appears N times — mark every surah." },
  { id: "ending", en: "Which ending?", ar: "أي خاتمة", desc: "Same opening, different tails — pick the one in the named surah." },
];

const surahName = (n: number) => SURAHS[n - 1]?.name ?? `#${n}`;

export function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

interface Rating {
  rating: number; streak: number; rank: { en: string; ar: string };
}

export default function MutashabihClient({ variant = "app" }: { variant?: "app" | "public" }) {
  const isPublic = variant === "public";
  const [families, setFamilies] = useState<Family[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  // ?match= must be reactive — the toast accept does a client-side push to
  // this same path, and a useState-initializer read would never see it.
  const router = useRouter();
  const urlMatch = useSearchParams().get("match");
  const [matchId, setMatchId] = useState<string | null>(null);
  const activeMatchId = urlMatch ?? matchId;
  const [mode, setMode] = useState<Mode | null>(null);
  const [fam, setFam] = useState<Family | null>(null);
  const famIdx = useRef<number | null>(null); // index into families — rating history
  const [round, setRound] = useState(0);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [rating, setRating] = useState<Rating | null>(null);
  const [done, setDone] = useState(false);          // reveal phase
  const [picked, setPicked] = useState<number[]>([]); // homes-mode: found surah indexes
  const [missed, setMissed] = useState(false);
  const [verdict, setVerdict] = useState<"correct" | "wrong" | null>(null);
  const [deltaFlash, setDeltaFlash] = useState<{ v: number; key: number } | null>(null);
  const startedAt = useRef(0);
  const lastFrag = useRef<string | null>(null);
  // Family indexes the player has missed — re-served at a low rate so weak
  // families come back instead of disappearing into the uniform pool.
  const misses = useRef<number[]>([]);
  useEffect(() => {
    try { misses.current = JSON.parse(localStorage.getItem("muta-misses") ?? "[]"); } catch { /* ignore */ }
  }, []);
  const familySurahs = families ? [...new Set(families.flatMap((f) => f.instances.map((i) => i.s)))] : [];

  useEffect(() => {
    fetch("/data/mutashabihat.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d?.length ? setFamilies(d) : setLoadErr(true)))
      .catch(() => setLoadErr(true));
    if (!isPublic) {
      fetch("/api/mutashabihat/rating")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (d?.rank) setRating(d); })
        .catch(() => {});
    }
  }, [isPublic]);

  const postRating = useCallback((correct: boolean, ms: number, m: Mode) => {
    if (isPublic) return;
    fetch("/api/mutashabihat/rating", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ correct, ms, mode: m, verseIdx: famIdx.current ?? undefined }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.rank) setRating(d);
        // Server owns the delta — flash it when we got a real response
        // (offline queued 202s carry no delta, so nothing misleading shows).
        if (typeof d?.delta === "number" && d.delta !== 0) setDeltaFlash({ v: d.delta, key: d.played });
      })
      .catch(() => {});
  }, [isPublic]);

  const nextRound = useCallback((m: Mode) => {
    if (!families) return;
    // Pools per mode — all capped at ≤7 occurrences by the build script.
    let pool = families;
    if (m === "ending") {
      pool = families.filter((f) => {
        // Needs ≥2 distinct tails AND ≥2 distinct surahs — otherwise the
        // question "which belongs to X?" is unanswerable (all tails X's).
        return distinctTails(f) >= 2 && distinctSurahs(f) >= 2;
      });
    }
    if (m === "count") {
      // Counts 2-5 are guessable; on a streak ≥5 let the rare 6-7s in.
      pool = families.filter((f) => f.instances.length <= (streak >= 5 ? 7 : 5));
    }
    if (pool.length === 0) pool = families; // never crash on an empty filter
    // Spaced re-serving: ~1/3 of rounds prefer a family you've missed before.
    const due = pool.filter((f) => misses.current.includes(families.indexOf(f)));
    let f = due.length > 0 && Math.random() < 0.35 ? pick(due) : pick(pool);
    if (f.frag === lastFrag.current && pool.length > 1) f = pick(pool); // no back-to-back repeats
    lastFrag.current = f.frag;
    famIdx.current = families.indexOf(f);
    setFam(f);
    setDone(false);
    setPicked([]);
    setMissed(false);
    setVerdict(null);
    setDeltaFlash(null);
    startedAt.current = Date.now();
    setRound((r) => r + 1);
  }, [families, streak]);

  const settle = useCallback((correct: boolean, ptsWin: number, ptsLose: number, m: Mode) => {
    const ms = Date.now() - startedAt.current;
    setDone(true);
    setVerdict(correct ? "correct" : "wrong");
    // Haptic where supported (Android/Chrome; iOS Safari no-ops)
    try { navigator.vibrate?.(correct ? 15 : [50, 40, 50]); } catch { /* unsupported */ }
    if (correct) {
      setScore((s) => s + ptsWin);
      setStreak((s) => s + 1);
    } else {
      setScore((s) => s - ptsLose);
      setStreak(0);
    }
    postRating(correct, ms, m);
    const fi = famIdx.current;
    if (fi !== null) {
      if (correct) misses.current = misses.current.filter((i) => i !== fi);
      else if (!misses.current.includes(fi)) misses.current = [fi, ...misses.current].slice(0, 24);
      try { localStorage.setItem("muta-misses", JSON.stringify(misses.current)); } catch { /* ignore */ }
    }
  }, [postRating]);

  if (loadErr) {
    return <Shell><p className="py-16 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>Couldn&rsquo;t load the mutashabihat set. Reconnect once and it caches for offline.</p></Shell>;
  }
  if (!families) {
    return <Shell><div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--color-ink-muted)" }} /></div></Shell>;
  }

  /* ── 1v1 match mode ── */
  if (activeMatchId) {
    return (
      <MutashabihMatchView
        key={activeMatchId}
        matchId={activeMatchId}
        families={families}
        onExit={() => {
          setMatchId(null);
          router.replace("/mutashabihat");
          // A match lands on your shared rating — refresh it.
          fetch("/api/mutashabihat/rating")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d?.rank) setRating(d); })
            .catch(() => {});
        }}
      />
    );
  }

  /* ── Mode picker ── */
  if (!mode || !fam) {
    return (
      <Shell>
        {/* Collective rank — one ladder shared with AyaTrace */}
        {!isPublic && (
          <div className="mt-4 flex items-center justify-between rounded-2xl border px-4 py-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full text-base" style={{ backgroundColor: "color-mix(in oklab, var(--color-accent) 12%, var(--color-paper))", fontFamily: "var(--font-arabic)", color: "var(--color-accent)" }}>
                {rating ? rating.rank.ar.charAt(0) : "·"}
              </span>
              <div>
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{rating ? rating.rank.en : "Unranked"}</p>
                <p className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>Shared with AyaTrace</p>
              </div>
            </div>
            <span className="text-lg font-bold tabular-nums" style={{ color: "var(--color-accent)" }}>{rating ? rating.rating : "—"}</span>
          </div>
        )}
        <div className="mt-4 space-y-3">
          {MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => { setMode(m.id); nextRound(m.id); }}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-4 text-left transition-colors [@media(hover:hover)]:hover:border-[var(--color-accent)]"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
            >
              <span className="min-w-0">
                <span className="block text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{m.en}</span>
                <span className="mt-0.5 block text-xs" style={{ color: "var(--color-ink-muted)" }}>{m.desc}</span>
              </span>
              <span className="shrink-0 text-lg" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-accent)" }}>{m.ar}</span>
            </button>
          ))}
        </div>
        <p className="mt-5 text-center text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
          Only fragments that repeat 2–7 times in the Quran — the ones a hafiz can actually hold.
        </p>
        {/* Sending a challenge surfaces the global tray card instead of
            stranding you on a waiting screen. */}
        {isPublic ? (
          <div
            className="mt-6 rounded-2xl border p-5 text-center"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
          >
            <p className="text-sm" style={{ color: "var(--color-ink-soft)" }}>
              Ranked ladders, 1v1 matches and history — those live behind an account.
            </p>
            <Link
              href="/signup"
              className="mt-3 inline-block rounded-xl px-5 py-2.5 text-sm font-semibold text-white"
              style={{ backgroundColor: "var(--color-accent)" }}
            >
              Make an account — play ranked
            </Link>
          </div>
        ) : (
          <>
            <ChallengePanel onMatch={() => refreshInbox()} />
            <div className="mt-4"><MatchHistory /></div>
          </>
        )}
      </Shell>
    );
  }

  /* ── Round ── */
  const n = fam.instances.length;
  const target = fam.instances[round % n]; // ending mode target cycles

  return (
    <Shell>
      {/* Status row */}
      <div className="mt-4 flex items-center justify-between">
        <button onClick={() => setMode(null)} className="text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>
          ← Modes
        </button>
        <div className="flex items-center gap-3 text-xs tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
          {rating && <span>{rating.rank.en} · {rating.rating}</span>}
          <span className="flex items-center gap-1"><Flame className="h-3 w-3" style={{ color: "var(--color-warmth)" }} />{streak}</span>
          <span className="relative font-semibold" style={{ color: "var(--color-ink)" }}>
            {score}
            {deltaFlash && (
              <span
                key={deltaFlash.key}
                className="waqt-answer-pop absolute -top-4 right-0 text-[10px] font-bold"
                style={{ color: deltaFlash.v >= 0 ? "var(--color-accent)" : "var(--color-error)" }}
              >
                {deltaFlash.v >= 0 ? `+${deltaFlash.v}` : deltaFlash.v}
              </span>
            )}
          </span>
        </div>
      </div>

      {/* The shared fragment */}
      <div
        className={`mt-6 rounded-2xl border p-5 text-center transition-colors ${verdict === "wrong" ? "waqt-answer-shake" : ""}`}
        style={{
          borderColor: verdict === "correct" ? "var(--color-success)" : verdict === "wrong" ? "var(--color-error)" : "var(--color-paper-3)",
          backgroundColor: verdict === "correct" ? "color-mix(in oklab, var(--color-success) 8%, var(--color-paper))" : verdict === "wrong" ? "color-mix(in oklab, var(--color-error) 6%, var(--color-paper))" : "var(--color-paper)",
        }}
      >
        <p className="text-[10px] font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--color-ink-muted)" }}>
          {MODES.find((m) => m.id === mode)!.en}
        </p>
        <p dir="rtl" className="mt-3 text-2xl leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink)" }}>
          …{fam.frag}…
        </p>
        <p className="mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
          {mode === "count" && "How many ayahs in the Quran carry this fragment?"}
          {mode === "homes" && `This fragment appears in ${n} places — mark every surah. (${picked.length}/${distinctSurahs(fam)})`}
          {mode === "ending" && `Which continuation belongs to ${surahName(target.s)}?`}
        </p>
        {done && verdict && (
          <p className="waqt-answer-pop mt-3 text-sm font-semibold" style={{ color: verdict === "correct" ? "var(--color-success)" : "var(--color-error)" }}>
            {verdict === "correct" ? "Correct" : "Wrong"}
            {mode === "count" && verdict === "wrong" && ` — it appears ${n} times`}
            {mode === "ending" && verdict === "wrong" && ` — in ${surahName(target.s)} it continues …${tailOf(target)}`}
          </p>
        )}
      </div>

      {/* Options */}
      <div className="mt-4">
        {mode === "count" && !done && (
          <CountOptions key={round} n={n} onPick={(c) => settle(c === n, 10, 5, "count")} />
        )}
        {mode === "homes" && !done && (
          <HomesOptions
            key={round}
            fam={fam}
            pool={familySurahs}
            picked={picked}
            onPick={(s) => {
              // A family can hold two instances in one surah — marking the
              // surah covers all of them, or the round could never complete.
              const idxs = fam.instances.map((i, ix) => (i.s === s ? ix : -1)).filter((ix) => ix >= 0 && !picked.includes(ix));
              if (idxs.length > 0) {
                const np = [...picked, ...idxs];
                setPicked(np);
                if (new Set(np.map((i) => fam.instances[i].s)).size === distinctSurahs(fam)) settle(true, 8 + n * 4, 0, "homes");
              } else {
                setMissed(true);
                settle(false, 0, 8, "homes");
              }
            }}
          />
        )}
        {mode === "ending" && !done && (
          <EndingOptions
            key={round}
            fam={fam}
            onPick={(t) => settle(t === tailOf(target), 12, 6, "ending")}
          />
        )}
        {done && <NextButton onNext={() => nextRound(mode)} />}
      </div>

      {/* Reveal — every instance, shared span lit, tails diverging */}
      {done && <FamilyReveal fam={fam} missed={missed} />}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="muta-app mx-auto w-full max-w-lg px-4 lg:max-w-none lg:px-10 pb-10 pt-2">
      <div className="flex items-center justify-between">
        <Link href="/quran" className="inline-flex items-center gap-1 rounded-lg py-2 pr-2 text-xs font-medium [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]" style={{ color: "var(--color-ink-muted)" }}>
          <ChevronLeft className="h-3.5 w-3.5" /> AyaTrace
        </Link>
      </div>
      <div className="mt-2 text-center">
        <p className="text-lg" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-accent)" }}>مُتَشَابِه</p>
        <h1 className="sk-title sk-art-book text-xl font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>Mutashabih</h1>
        <p className="mt-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>The verses that look alike — train the difference.</p>
      </div>
      {children}
    </div>
  );
}

export function CountOptions({ n, onPick }: { n: number; onPick: (c: number) => void }) {
  const [opts] = useState(() => {
    const s = new Set<number>([n]);
    while (s.size < Math.min(4, 6)) s.add(2 + Math.floor(Math.random() * 6));
    return shuffle([...s]);
  });
  return (
    <div className="grid grid-cols-4 gap-2">
      {opts.map((c) => (
        <button key={c} onClick={() => onPick(c)}
          className="sk-card rounded-xl border py-4 text-xl font-bold tabular-nums transition-colors [@media(hover:hover)]:hover:border-[var(--color-accent)]"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}>
          {c}
        </button>
      ))}
    </div>
  );
}

export function HomesOptions({ fam, picked, pool, onPick }: { fam: Family; picked: number[]; pool: number[]; onPick: (s: number) => void }) {
  const [opts] = useState(() => {
    const real = [...new Set(fam.instances.map((i) => i.s))];
    const need = Math.max(4, real.length * 2);
    const distract = new Set<number>();
    // Confusable first: surahs that host OTHER mutashabih families (memory
    // conflates those), then neighbors of the real homes (same-juz feel).
    const cands = shuffle(pool.filter((s) => !real.includes(s)));
    const neigh = new Set<number>();
    for (const r of real) for (const d of [-2, -1, 1, 2]) {
      const x = r + d;
      if (x >= 1 && x <= 114 && !real.includes(x)) neigh.add(x);
    }
    for (const s of [...cands, ...shuffle([...neigh])]) {
      if (distract.size >= need) break;
      distract.add(s);
    }
    while (distract.size < need) {
      const s = 1 + Math.floor(Math.random() * 114);
      if (!real.includes(s)) distract.add(s);
    }
    return shuffle([...real, ...distract]);
  });
  const foundSurahs = picked.map((i) => fam.instances[i].s);
  return (
    <div className="grid grid-cols-2 gap-2">
      {opts.map((s) => {
        const found = foundSurahs.includes(s);
        return (
          <button key={s} onClick={() => onPick(s)} disabled={found}
            className="sk-card rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-colors disabled:opacity-50"
            style={{
              borderColor: found ? "var(--color-success)" : "var(--color-paper-3)",
              backgroundColor: found ? "color-mix(in oklab, var(--color-success) 10%, var(--color-paper))" : "var(--color-paper)",
              color: "var(--color-ink)",
            }}>
            {surahName(s)} {found && "✓"}
          </button>
        );
      })}
    </div>
  );
}

export function EndingOptions({ fam, onPick }: { fam: Family; onPick: (t: string) => void }) {
  const [opts] = useState(() => shuffle([...new Set(fam.instances.map(tailOf))]));
  return (
    <div className="space-y-2">
      {opts.map((t) => (
        <button key={t} onClick={() => onPick(t)}
          className="sk-card w-full rounded-xl border px-4 py-3 text-right text-lg leading-loose transition-colors [@media(hover:hover)]:hover:border-[var(--color-accent)]"
          dir="rtl"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", fontFamily: "var(--font-arabic)" }}>
          …{t}
        </button>
      ))}
    </div>
  );
}

function NextButton({ onNext }: { onNext: () => void }) {
  return (
    <button onClick={onNext}
      className="mt-2 w-full rounded-xl py-3 text-sm font-semibold transition-opacity [@media(hover:hover)]:hover:opacity-90"
      style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
      Next fragment →
    </button>
  );
}

/** Post-answer reveal: every instance rendered with the shared span lit in
 *  accent and the divergent remainder in warmth — the difference is the lesson. */
export function FamilyReveal({ fam, missed }: { fam: Family; missed: boolean }) {
  return (
    <div className="waqt-fade-up mt-5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.15em]" style={{ color: "var(--color-ink-muted)" }}>
        {missed ? "Missed — here's every home" : `Every home — ${fam.instances.length} places`}
      </p>
      <div className="mt-2 space-y-2">
        {fam.instances.map((inst, ix) => {
          const w = inst.ar.split(/\s+/).filter(Boolean);
          return (
            <div key={ix} className="sk-card rounded-xl border px-4 py-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-accent)" }}>
                {surahName(inst.s)} · {inst.a}
              </p>
              <p dir="rtl" className="text-base leading-loose" style={{ fontFamily: "var(--font-arabic)" }}>
                {w.map((word, wi) => (
                  <span
                    key={wi}
                    style={{
                      color: wi >= inst.i0 && wi < inst.i1
                        ? "var(--color-accent)"
                        : "color-mix(in oklab, var(--color-ink) 70%, var(--color-warmth))",
                    }}
                  >
                    {word}{" "}
                  </span>
                ))}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-center text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
        Accent = the shared fragment · warm ink = what differs.
      </p>
    </div>
  );
}

/* ── 1v1 challenge setup ── ranked only — Mutashabih matches always run
   on the shared ladder (Elite stakes, tier-adjacent opponents). */

const ROUND_CHOICES = [3, 5, 7, 10];

function ChallengePanel({ onMatch }: { onMatch: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [friends, setFriends] = useState<{ id: string; name: string; avatarUrl?: string | null }[] | null>(null);
  const [friendId, setFriendId] = useState("");
  const [rounds, setRounds] = useState(5);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function toggle() {
    setOpen((o) => !o);
    if (!friends) {
      fetch("/api/prayer-friends")
        .then((r) => (r.ok ? r.json() : []))
        .then((rows: { id: string; firstName: string | null; displayName: string | null; avatarUrl?: string | null }[]) =>
          setFriends(rows.map((f) => ({ id: f.id, name: (f as { shownName?: string }).shownName || f.firstName || f.displayName || "Friend", avatarUrl: f.avatarUrl }))),
        )
        .catch(() => setFriends([]));
    }
  }

  async function send() {
    if (!friendId || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/quran/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opponentId: friendId, rounds, game: "mutashabih" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error || "Couldn’t create the match."); return; }
      onMatch(data.matchId);
    } catch {
      setErr("Couldn’t create the match — try again.");
    } finally {
      setBusy(false);
    }
  }

  const friend = friends?.find((f) => f.id === friendId);

  return (
    <div className="mt-4 rounded-2xl border" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
      <button
        onClick={toggle}
        className="flex w-full items-center justify-between rounded-2xl px-5 py-4 text-left transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2">
          <Swords className="h-4 w-4" style={{ color: "var(--color-accent)" }} />
          <span className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>1v1 a friend</span>
        </span>
        <ChevronDown className="h-4 w-4 transition-transform" style={{ color: "var(--color-ink-muted)", transform: open ? "rotate(180deg)" : undefined }} />
      </button>

      {open && (
        <div className="border-t px-5 py-4" style={{ borderColor: "var(--color-paper-3)" }}>
          {friends === null ? (
            <p className="text-sm motion-safe:animate-pulse" style={{ color: "var(--color-ink-muted)" }}>Loading friends…</p>
          ) : friends.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>
              No friends yet — add one in Prayer → Friends, then challenge them here.
            </p>
          ) : (
            <>
              <label className="block text-xs font-medium" style={{ color: "var(--color-ink-muted)" }} htmlFor="muta-friend">Opponent</label>
              <FriendPicker id="muta-friend" friends={friends} value={friendId} onChange={setFriendId} />

              <label className="mt-3 block text-xs font-medium" style={{ color: "var(--color-ink-muted)" }} htmlFor="muta-rounds">Rounds</label>
              <select
                id="muta-rounds"
                value={rounds}
                onChange={(e) => setRounds(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border px-3 py-2.5 text-sm"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
              >
                {ROUND_CHOICES.map((n) => <option key={n} value={n}>Best of {n}</option>)}
              </select>

              <p className="mt-3 text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                Best of {rounds} — {rounds === 1 ? "one question" : `${rounds} questions`}. You both get the same fragment at the same time; the first correct answer takes the round. Rounds cycle How many times → Every home → Which ending. Leaving mid-match forfeits (−5 rating).{friend ? ` ${friend.name} gets a notification to accept.` : ""}
              </p>

              <p className="mt-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed" style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 6%, transparent)" }}>
                Ranked — same ladder as AyaTrace. Finish the whole match: winner +48, loser −6. Rank-adjacent opponents only.
              </p>

              {err && <p className="mt-2 text-xs" role="alert" style={{ color: "var(--color-error)" }}>{err}</p>}

              <button
                onClick={send}
                disabled={!friendId || busy}
                className="mt-3 w-full rounded-xl px-4 py-3 text-sm font-semibold transition-opacity enabled:[@media(hover:hover)]:hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
              >
                {busy ? "Sending challenge…" : "Send challenge"}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
