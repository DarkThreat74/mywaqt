"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MUSCLE_GROUP, GROUPS, DAY_TEMPLATES, type Exercise } from "@/lib/workout/exercises-meta";
import { ExerciseMedia } from "@/lib/workout/diagrams";
import { SCIENCE } from "@/lib/workout/science";
import { getOfflineDB } from "@/lib/offline/db";
import { syncPendingWorkouts } from "@/lib/workout/sync";
import { recommendLoadKg } from "@/lib/workout/recommend";
import { LIFT_SLUGS } from "@/lib/workout/standards";
import { tierColor } from "@/lib/workout/tiers";
import CoachPrompt, { promptSnoozed, snoozePrompt } from "@/components/workout/CoachPrompt";

interface DayExercise { slug: string; name: string; sets: number; reps: string; supersetGroup?: number | null; }
interface WDay { id: string; weekday: number | null; name: string; exercises: DayExercise[]; }

// ── Auto-insights helpers (Phase 3) ──────────────────────────────────────
const PLATE_SIZES = [25, 20, 15, 10, 5, 2.5, 1.25];
/** Smallest total (kg, incl. 20kg bar) loadable with standard plates >= target. */
function nextLoadableKg(target: number): number | null {
  for (let v = Math.ceil(target / 2.5) * 2.5; v <= target + 60; v += 2.5) {
    const perSide = (v - 20) / 2;
    if (perSide < 0) continue;
    let rem = perSide;
    for (const p of PLATE_SIZES) rem -= Math.floor(rem / p + 1e-9) * p;
    if (rem <= 0.01) return Math.round(v * 10) / 10;
  }
  return null;
}
/** Per-side plate text for a total load, e.g. "2×20 + 2×10 + bar". */
function plateText(totalKg: number): string | null {
  const perSide = (totalKg - 20) / 2;
  if (perSide < 0) return null;
  let rem = perSide;
  const parts: string[] = [];
  for (const p of PLATE_SIZES) {
    const n = Math.floor(rem / p + 1e-9);
    if (n > 0) { parts.push(`${n}×${p}`); rem -= n * p; }
  }
  return rem <= 0.01 ? `${parts.join(" + ")} + bar` : null;
}

export default function WorkoutClient() {
  const [days, setDays] = useState<WDay[]>([]);
  const [step, setStep] = useState<number | null>(null); // 0=type, 1=name, 2=exercises
  const [view, setView] = useState<Exercise | null>(null);
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [pickerAll, setPickerAll] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [progress, setProgress] = useState<Array<{ slug: string; points: { at: string; e1: number }[]; last: { w: number; r: number; rir: number | null; at: string } | null; sets: number; bestE1?: number; comparisonE1?: number; firstE1?: number | null; lastE1?: number | null; gainPct?: number | null; carryoverKg?: number; carryoverFrom?: string; familyVariations?: number;
    daysSince?: number | null; retained?: number; recommendedKg?: number | null; recommendationReason?: string | null; averageRir?: number | null; averageReps?: number | null; predictionConfidence?: number; uncertaintyRangeKg?: [number, number] | null; recommendationEvidence?: string; plateau?: boolean;
    limbs?: Record<string, { bestE1?: number; lastE1?: number; gainPct?: number | null }>;
    variations?: Array<{ key: string; sets: number; bestE1: number; lastE1: number }>;
    growthForecast?: { status: string; monthlyE1rmChangePct: number | null; confidence: number } }>>([]);
  const [tonnage, setTonnage] = useState(0);
  const [tonWeek, setTonWeek] = useState(0);
  const [tonPrevWeek, setTonPrevWeek] = useState(0);
  const [volumeSpike, setVolumeSpike] = useState(false);
  const [coachCards, setCoachCards] = useState<Array<{
    key: string; priority: number; kind: string; title: string; body: string; evidence: string;
  }>>([]);
  const [coachDismissed, setCoachDismissed] = useState<Set<string>>(new Set());
  const [exRecs, setExRecs] = useState<Record<string, Array<{ slug: string; reason: string; score: number; kind: string }>>>({});
  const [recDismissed, setRecDismissed] = useState<Set<string>>(new Set());
  // Timed coach prompts: post-session 2-tap feedback and the bodyweight
  // clarification question. One at a time, never a nuisance.
  const [prompt, setPrompt] = useState<
    | { kind: "feel"; sessionId: string; dayName: string }
    | { kind: "bw" }
    | { kind: "bw-recheck" }
    | null
  >(null);
  const [skillProgress, setSkillProgress] = useState<Array<{
    treeKey: string; treeName: string; stepIndex: number; stepName: string; tier: string;
    totalSteps: number; verdict: string; reason: string; nextStepName: string | null;
  }>>([]);
  const [bodyWeight, setBodyWeight] = useState("");
  const [weightAt, setWeightAt] = useState(0); // ms — when bodyWeightKg was last confirmed
  const [heightCm, setHeightCm] = useState("");
  const [bodyfat, setBodyfat] = useState<number | null>(null);
  const [units, setUnits] = useState<"kg" | "lb">("kg");
  // Weights are stored in kg — convert for display when the user prefers lb.
  const dispW = (kg: number) => (units === "lb" ? Math.round(kg * 2.205) : Math.round(kg * 10) / 10);
  const dispTon = (kg: number) => (units === "lb" ? `${(kg * 2.205 / 1000).toFixed(1)}k lb` : `${(kg / 1000).toFixed(1)}t`);
  const confidenceLabel = (value?: number) => value == null ? null : value >= 0.75 ? "high confidence" : value >= 0.5 ? "medium confidence" : "early estimate";
  const evidenceLabel = (value?: string) => value === "3 similar exposures" ? "3 similar workouts" : value === "recent performance rising" ? "recent workouts improving" : value === "Needs more exposures" ? "needs more workouts" : value;
  const rirLabel = (rir: number | null) => rir == null ? null : rir === 0 ? "to failure" : `${rir} ${rir === 1 ? "rep" : "reps"} left`;
  const actionLabel = (reason?: string | null) => {
    if (!reason) return "repeat the movement to collect more data";
    if (reason.includes("hold and change")) return "change the rep range or variation";
    if (reason.includes("hold-high-rir")) return "keep this weight and work closer to your target reps";
    if (reason.includes("late-fatigue")) return "keep this weight — you were already fatigued";
    if (reason.includes("small-progress")) return "a small increase looks reasonable";
    return "repeat this weight and record your reps";
  };

  const [actionDay, setActionDay] = useState<WDay | null>(null);
  const [confirmDeleteDay, setConfirmDeleteDay] = useState(false);
  const router = useRouter();
  const [muscles, setMuscles] = useState<Array<{ muscle: string; effSetsWeek: number; directSetsWeek?: number; indirectSetsWeek?: number; landmark: [number, number]; slopePct: number; status: string; freshness: number; advice?: string | null }>>([]);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [now, setNow] = useState(0);
  const [history, setHistory] = useState<Array<{
    id: string; dayId?: string; dayName: string; startedAt: string; endedAt: string | null; syncPending?: boolean; syncError?: string | null;
    completedExercises?: Array<{ slug: string; setCount: number; recommendedWeightKg: number; pr?: boolean }>;
  }>>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [historyShown, setHistoryShown] = useState(10);

  // Decide which prompt (if any) the coach asks right now. Priority:
  // session feedback first (it's perishable — memory of how it felt fades),
  // then the bodyweight clarification (it unlocks calisthenics tracking).
  useEffect(() => {
    if (prompt) return;
    // Deferred so the prompt decision never renders synchronously inside the
    // effect pass (react-hooks/set-state-in-effect) — and so the hub paints
    // first; the coach speaks second, never blocking the UI.
    const t = setTimeout(() => {
      const recent = history.find((h) => h.endedAt && Date.now() - new Date(h.endedAt).getTime() < 48 * 3600000);
      if (recent && !promptSnoozed(`feel:${recent.id}`)) {
        setPrompt({ kind: "feel", sessionId: recent.id, dayName: recent.dayName });
        return;
      }
      if (!bodyWeight && !promptSnoozed("bw-ask")) {
        setPrompt({ kind: "bw" });
        return;
      }
      // Weight drifts — re-confirm every two weeks so load math stays honest.
      if (bodyWeight && weightAt && Date.now() - weightAt > 14 * 86400000 && !promptSnoozed("bw-recheck")) {
        setPrompt({ kind: "bw-recheck" });
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [history, bodyWeight, weightAt, prompt]);

  const [dayName, setDayName] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [headFilter, setHeadFilter] = useState<string>("all");
  const [muscleOpen, setMuscleOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<DayExercise[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  // The ~2k-entry catalog is a separate async chunk — the hub renders and
  // navigates instantly; exercise names/details fill in when it lands.
  const [catalog, setCatalog] = useState<Exercise[] | null>(null);
  const exName = (slug: string) => catalog?.find((e) => e.slug === slug)?.name || slug.replace(/-/g, " ");

  async function load() {
    const [res, pr, prefs, cr] = await Promise.all([
      fetch("/api/workout/days").catch(() => null),
      fetch("/api/workout/progress").catch(() => null),
      fetch("/api/settings/prefs").catch(() => null),
      fetch(`/api/workout/coach?tz=${new Date().getTimezoneOffset()}`).catch(() => null),
    ]);
    if (cr?.ok) {
      const data = await cr.json();
      if (Array.isArray(data.insights)) setCoachCards(data.insights);
      if (data.recommendations && typeof data.recommendations === "object") setExRecs(data.recommendations);
    }
    if (res?.ok) {
      const data = await res.json();
      setDays(data.days || []);
    }
    if (pr?.ok) {
      const data = await pr.json();
      setProgress(data.progress || []);
      setMuscles(data.muscles || []);
      setTonnage(data.totalTonnage || 0);
      setTonWeek(data.tonWeek || 0);
      setTonPrevWeek(data.tonPrevWeek || 0);
      setVolumeSpike(!!data.volumeSpike);
      if (Array.isArray(data.skillProgress)) setSkillProgress(data.skillProgress);
    }
    if (prefs?.ok) {
      const { prefs: p } = await prefs.json();
      const uw = p?.unitWeight === "lb" ? "lb" : "kg";
      setUnits(uw);
      if (p?.bodyWeightKg) setBodyWeight(String(uw === "lb" ? Math.round(p.bodyWeightKg * 2.205) : p.bodyWeightKg));
      if (typeof p?.weightUpdatedAt === "string") { const t = Date.parse(p.weightUpdatedAt); if (!Number.isNaN(t)) setWeightAt(t); }
      if (p?.heightCm) setHeightCm(String(p.heightCm));
      if (typeof p?.bodyfatPct === "number") setBodyfat(p.bodyfatPct);
      if (!p?.bodyWeightKg || !p?.heightCm) router.push("/workout/profile");
    }
    // Push any pending offline drafts first so the server answer is current.
    await syncPendingWorkouts();
    const hr = await fetch("/api/workout/sessions", { cache: "no-store" }).catch(() => null);
    let serverHistory: typeof history = [];
    if (hr?.ok) {
      const data = await hr.json();
      serverHistory = data.sessions || [];
    }
    // Merge locally-held sessions: offline-finished workouts appear
    // immediately, marked unsynced until the sweep confirms them.
    try {
      const db = getOfflineDB();
      const [localSessions, localSets] = await Promise.all([
        db.workoutSessions.toArray(),
        db.workoutSets.toArray(),
      ]);
      const serverIds = new Set(serverHistory.map((s) => s.id));
      const localEntries = localSessions
        .filter((s) => !serverIds.has(s.id))
        .map((s) => {
          const bySlug = new Map<string, { setCount: number; recommendedWeightKg: number }>();
          for (const set of localSets.filter((x) => x.sessionId === s.id && x.done)) {
            const weight = parseFloat(set.weight || "");
            if (!(weight > 0) || !(set.reps && set.reps > 0)) continue;
            const prev = bySlug.get(set.slug) || { setCount: 0, recommendedWeightKg: 0 };
            prev.setCount += 1;
            prev.recommendedWeightKg = Math.max(prev.recommendedWeightKg, recommendLoadKg(weight, set.rir ?? null).kg);
            bySlug.set(set.slug, prev);
          }
          return {
            id: s.id,
            dayId: s.dayId ?? undefined,
            dayName: s.dayName,
            startedAt: s.startedAt,
            endedAt: s.endedAt ?? null,
            syncPending: s.syncState !== "synced",
            syncError: s.syncError ?? null,
            completedExercises: [...bySlug].map(([slug, v]) => ({
              slug, setCount: v.setCount,
              recommendedWeightKg: Math.round(v.recommendedWeightKg * 10) / 10,
            })),
          };
        });
      setHistory([...serverHistory, ...localEntries]
        .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()));
    } catch {
      setHistory(serverHistory);
    }
  }
  useEffect(() => { Promise.resolve().then(() => { void load(); setNow(Date.now()); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- mount-only
  useEffect(() => {
    let on = true;
    // .catch is load-bearing: an unhandled chunk-load rejection trips the
    // global ChunkLoadError auto-reload and loops the page forever. Catalog
    // failure just means slug-text names until next load.
    void import("@/lib/workout/exercises")
      .then((m) => { if (on) setCatalog(m.EXERCISES); })
      .catch(() => {});
    return () => { on = false; };
  }, []);

  const filtered = useMemo(() => {
    let list = catalog ?? [];
    if (groupFilter !== "all") {
      list = list.filter((x) => MUSCLE_GROUP[x.muscle] === groupFilter);
      // heads that equal a muscle key (lats, erectors…) match via muscle;
      // sub-heads (long_head…) match via head tag. Fallback covers both.
      if (headFilter !== "all") list = list.filter((x) => (x.head ?? x.muscle) === headFilter);
    }
    if (tierFilter !== "all") list = list.filter((x) => x.tier === tierFilter);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((x) => x.name.toLowerCase().includes(q) || x.cue.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => (a.tier || "Z").localeCompare(b.tier || "Z"));
  }, [catalog, groupFilter, headFilter, search, tierFilter]);

  // ── Auto-insights: everything below is computed from logged data ──────
  const insights = useMemo(() => {
    type Row = (typeof progress)[number];
    const pick = (slugs: string[]) =>
      slugs.map((s) => progress.find((p) => p.slug === s)).filter((r): r is Row => !!r)
        .sort((a, b) => (b.recommendedKg ?? b.comparisonE1 ?? b.bestE1 ?? 0) - (a.recommendedKg ?? a.comparisonE1 ?? a.bestE1 ?? 0))[0];
    const liftE1 = (slugs: string[]) => {
      const r = pick(slugs);
      return r ? (r.comparisonE1 ?? r.bestE1 ?? 0) : 0;
    };
    const bench = pick(["barbell-bench-press"]);
    const squat = pick(["barbell-squat", "back-squat"]);
    const dead = pick(["conventional-deadlift", "deadlift"]);
    const big3 = liftE1(["barbell-bench-press"]) + liftE1(["barbell-squat", "back-squat"]) + liftE1(["conventional-deadlift", "deadlift"]);
    // Bench e1RM trend — first vs latest point.
    let benchTrend: number | null = null;
    if (bench && bench.points.length >= 2) {
      const f = bench.points[0]?.e1 ?? 0, l = bench.points[bench.points.length - 1]?.e1 ?? 0;
      if (f > 0) benchTrend = Math.round(((l - f) / f) * 1000) / 10;
    }
    // Next loadable plate weight for the lift with the strongest recommendation.
    const plateLift = [bench && { name: "Bench", r: bench }, squat && { name: "Squat", r: squat }, dead && { name: "Deadlift", r: dead }]
      .filter((x): x is { name: string; r: Row } => !!x && (x.r.recommendedKg ?? 0) > 0)
      .sort((a, b) => (b.r.recommendedKg ?? 0) - (a.r.recommendedKg ?? 0))[0];
    let plate: { name: string; kg: number; text: string } | null = null;
    if (plateLift) {
      const target = plateLift.r.recommendedKg!;
      const next = nextLoadableKg(target);
      const text = next ? plateText(next) : null;
      if (next && text) plate = { name: plateLift.name, kg: next, text };
    }
    // Nutrition — Katch-McArdle needs no age: BMR from lean mass, ×1.5 for
    // a training week. Protein at 1.8 g/kg supports hypertrophy + recovery.
    const bwRaw = parseFloat(bodyWeight);
    const bwKg = units === "lb" ? bwRaw / 2.205 : bwRaw;
    let nutrition: { tdee: number; protein: number } | null = null;
    if (bwKg > 0 && bodyfat != null && bodyfat > 2 && bodyfat < 60) {
      const lean = bwKg * (1 - bodyfat / 100);
      nutrition = { tdee: Math.round((370 + 21.6 * lean) * 1.5), protein: Math.round(bwKg * 1.8) };
    }
    const recovering = muscles.filter((m) => m.freshness < 60 && m.effSetsWeek > 0).length;
    return { big3, benchTrend, plate, nutrition, tonWeek, tonPrevWeek, recovering, hasData: progress.length > 0 || tonnage > 0 };
  }, [progress, muscles, bodyWeight, units, bodyfat, tonWeek, tonPrevWeek, tonnage]);

  // Header context — days since the last session + a one-line summary of it.
  const lastSession = useMemo(() => {
    const s = history.find((h) => h.startedAt);
    if (!s) return null;
    const start = new Date(s.startedAt), t = new Date();
    const days = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
      - new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime()) / 86400000);
    const exs = s.completedExercises ?? [];
    const mins = s.endedAt ? Math.max(0, Math.round((new Date(s.endedAt).getTime() - start.getTime()) / 60000)) : null;
    return {
      days,
      dayName: s.dayName,
      when: s.endedAt ?? s.startedAt,
      mins,
      exercises: exs.length,
      sets: exs.reduce((a, x) => a + x.setCount, 0),
      prs: exs.filter((x) => x.pr).length,
    };
  }, [history]);


  const deleteSession = async (id: string) => {
    await fetch(`/api/workout/sessions?id=${id}`, { method: "DELETE" }).catch(() => {});
    try {
      const db = getOfflineDB();
      await db.workoutSessions.delete(id);
      await db.workoutSets.where("sessionId").equals(id).delete();
    } catch { /* noop */ }
    setConfirmDelete(null);
    setHistory((h) => h.filter((x) => x.id !== id));
  };

  const syncNow = async () => {
    setSyncingNow(true);
    await syncPendingWorkouts();
    await load();
    setSyncingNow(false);
  };

  const openProfile = (d?: WDay) => {
    setStep(d ? 2 : 0);
    setEditId(d?.id || null);
    setDayName(d?.name || "");
    setPicked(d?.exercises?.map((x) => ({ slug: x.slug, name: x.name, sets: x.sets, reps: x.reps, supersetGroup: x.supersetGroup ?? null })) || []);
    setSearch(""); setGroupFilter("all"); setHeadFilter("all"); setTierFilter("all");
  };

  const pickType = (t: { name: string; muscles: string[] }) => {
    setDayName(t.name);
    setStep(1);
  };

  const saveDay = async () => {
    if (!dayName.trim()) return;
    const res = await fetch("/api/workout/days", {
      method: editId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: editId, name: dayName, exercises: picked }),
    });
    if (res.ok) {
      setMsg(editId ? "Updated." : "Day created.");
      setTimeout(() => setMsg(null), 2000);
      setStep(null);
      await load();
    } else {
      const data = await res.json().catch(() => ({}));
      setMsg(data.error || "Couldn't save.");
    }
  };



  const addExercise = (x: Exercise) => {
    if (picked.some((p) => p.slug === x.slug)) return;
    setPicked((p) => [...p, { slug: x.slug, name: x.name, sets: 1, reps: "8-12", supersetGroup: null }]);
  };

  // Superset link — groups this exercise with the one above it
  const toggleLink = (i: number) => {
    setPicked((p) => p.map((q, j) => {
      if (j === i) {
        const linked = q.supersetGroup != null;
        return { ...q, supersetGroup: linked ? null : (p[i - 1]?.supersetGroup ?? i - 1) };
      }
      return q;
    }));
  };

  const detailOverlay = view ? (() => {
    const sci = SCIENCE[view.slug];
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true"
        style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setView(null)}>
        <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl sm:rounded-2xl border p-5"
          style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-paper-3)" }}
          onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>{view.name}</h2>
              <div className="mt-1 flex items-center gap-2">
                {view.tier && <span className="rounded px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: tierColor(view.tier), color: "#fff" }}>{view.tier}-tier</span>}
                <span className="text-[10px] capitalize" style={{ color: "var(--color-ink-muted)" }}>{view.muscle.replace(/_/g, " ")} · {view.equip}</span>
              </div>
            </div>
            <button type="button" onClick={() => setView(null)} className="text-lg" style={{ color: "var(--color-ink-muted)" }}>✕</button>
          </div>
          <ExerciseMedia slug={view.slug} pattern={view.pattern}
            className="mt-4 aspect-square w-full rounded-xl"
            style={{ backgroundColor: "var(--color-paper-2)" }} />
          <p className="mt-4 text-sm font-medium" style={{ color: "var(--color-ink)" }}>{view.cue}</p>
          {view.tierWhy && (
            <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              <span className="font-semibold" style={{ color: "var(--color-ink)" }}>Why {view.tier}:</span> {view.tierWhy}
            </p>
          )}
          {view.howto && (
            <div className="mt-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>How to do it</p>
              <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--color-ink)" }}>{view.howto}</p>
            </div>
          )}
          {(view.pros || view.cons) && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {view.pros && (
                <div className="rounded-xl border p-3" style={{ borderColor: "var(--color-success)", backgroundColor: "color-mix(in oklab, var(--color-success) 5%, var(--color-paper))" }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-success)" }}>Why it&rsquo;s good</p>
                  <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink)" }}>{view.pros}</p>
                </div>
              )}
              {view.cons && (
                <div className="rounded-xl border p-3" style={{ borderColor: "var(--color-warmth)", backgroundColor: "color-mix(in oklab, var(--color-warmth) 5%, var(--color-paper))" }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-warmth)" }}>Where it falls short</p>
                  <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink)" }}>{view.cons}</p>
                </div>
              )}
            </div>
          )}
          {sci && (
            <div className="mt-3 rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>The science</p>
              <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--color-ink)" }}>{sci.science}</p>
              <p className="mt-2 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{sci.source}</p>
            </div>
          )}
          <button type="button" onClick={() => { addExercise(view); setView(null); }}
            className="mt-4 w-full rounded-xl px-4 py-3 text-sm font-semibold"
            style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
            Add to workout
          </button>
        </div>
      </div>
    );
  })() : null;

  if (step === 0) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-12" style={{ animation: "fadeIn .25s ease" }}>
        <button type="button" onClick={() => setStep(null)} className="mb-8 text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>← Workouts</button>
        <h1 className="sk-title sk-art-dumbbell text-xl font-semibold" style={{ color: "var(--color-ink)" }}>What are we building?</h1>
        <div className="mt-6 grid grid-cols-2 gap-2">
          {DAY_TEMPLATES.map((t) => (
            <button key={t.name} type="button" onClick={() => pickType(t)}
              className="sk-card rounded-xl border px-4 py-4 text-left text-sm font-medium transition-colors hover:bg-[var(--color-paper-2)]"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
              {t.name}
            </button>
          ))}
          <button type="button" onClick={() => { setDayName(""); setStep(1); }}
            className="sk-card col-span-2 rounded-xl border border-dashed px-4 py-4 text-sm font-medium"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
            Other — name it myself
          </button>
        </div>
        {detailOverlay}
      </div>
    );
  }

  if (step === 1) {
    return (
      <div className="mx-auto w-full max-w-md px-4 py-12" style={{ animation: "fadeIn .25s ease" }}>
        <button type="button" onClick={() => setStep(0)} className="mb-8 text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>← Back</button>
        <h1 className="sk-title sk-art-dumbbell text-xl font-semibold" style={{ color: "var(--color-ink)" }}>What should we call it?</h1>
        <input
          autoFocus value={dayName} onChange={(e) => setDayName(e.target.value)}
          placeholder="Push day, Legs…"
          className="mt-6 w-full rounded-lg border px-3 py-3 text-sm outline-none"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
        />
        <button type="button" onClick={() => setStep(2)} disabled={!dayName.trim()}
          className="sk-primary mt-4 w-full rounded-lg px-4 py-3 text-sm font-semibold disabled:opacity-40"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
          Pick exercises →
        </button>
        {detailOverlay}
      </div>
    );
  }

  if (step !== null) {
    return (
      <div className="mx-auto w-full px-4 py-6">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setStep(editId ? null : 1)} className="text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>
            ←
          </button>
          <span className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
            {dayName || "Untitled"}
          </span>
        </div>

        {picked.length > 0 && (
          <div className="mt-4 space-y-2">
            {picked.map((p, i) => (
              <div key={p.slug} className="flex items-center gap-3 rounded-lg border px-3 py-2" style={{ borderColor: p.supersetGroup != null ? "var(--color-accent)" : "var(--color-paper-3)" }}>
                <span className="flex flex-col" style={{ color: "var(--color-ink-muted)" }}>
                  <button type="button" disabled={i === 0} aria-label={`Move ${p.name} up`}
                    onClick={() => setPicked((prev) => { const n = [...prev]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}
                    className="text-[10px] leading-none disabled:opacity-30">▲</button>
                  <button type="button" disabled={i === picked.length - 1} aria-label={`Move ${p.name} down`}
                    onClick={() => setPicked((prev) => { const n = [...prev]; [n[i], n[i + 1]] = [n[i + 1], n[i]]; return n; })}
                    className="text-[10px] leading-none disabled:opacity-30">▼</button>
                </span>
                {i > 0 && (
                  <button type="button" onClick={() => toggleLink(i)} title={p.supersetGroup != null ? "Unlink superset" : "Superset with exercise above"}
                    className="text-xs" style={{ color: p.supersetGroup != null ? "var(--color-accent)" : "var(--color-ink-muted)" }}>
                    {p.supersetGroup != null ? "⛓" : "○"}
                  </button>
                )}
                <span className="flex-1 text-sm font-medium" style={{ color: "var(--color-ink)" }}>{p.name}</span>
                <button type="button" onClick={() => setPicked((prev) => prev.filter((_, j) => j !== i))} className="text-xs" style={{ color: "var(--color-error)" }}>✕</button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 flex items-center gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search exercises…"
            className="flex-1 rounded-lg border px-3 py-2 text-sm outline-none"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
          />
        </div>
        <div className="mt-2 flex gap-1">
          {["all", "S", "A", "B", "C", "D", "F"].map((t) => (
            <button key={t} type="button" onClick={() => setTierFilter(t)}
              className="rounded-full border px-2.5 py-1 text-[10px] font-bold"
              style={{ borderColor: tierFilter === t ? "var(--color-ink)" : "var(--color-paper-3)", color: t === "all" ? (tierFilter === t ? "var(--color-ink)" : "var(--color-ink-muted)") : tierColor(t) }}>
              {t === "all" ? "All" : t}
            </button>
          ))}
        </div>
        <div className="relative mt-2">
          <button type="button" onClick={() => setMuscleOpen((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}>
            <span>{groupFilter === "all" ? "All muscles" : GROUPS.find((g) => g.key === groupFilter)?.label}</span>
            <span style={{ color: "var(--color-ink-muted)", transform: muscleOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }}>▾</span>
          </button>
          {muscleOpen && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-64 overflow-y-auto rounded-lg border shadow-lg"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              {[{ key: "all", label: "All muscles" }, ...GROUPS].map((g) => (
                <button key={g.key} type="button"
                  onClick={() => { setGroupFilter(g.key); setHeadFilter("all"); setMuscleOpen(false); }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--color-paper-2)]"
                  style={{ color: groupFilter === g.key ? "var(--color-accent)" : "var(--color-ink)" }}>
                  {g.label}
                  {groupFilter === g.key && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {groupFilter !== "all" && (
          <div className="mt-2 flex flex-wrap gap-1">
            {[{ key: "all", label: "All heads" }, ...(GROUPS.find((g) => g.key === groupFilter)?.heads || [])].map((h) => (
              <button key={h.key} type="button" onClick={() => setHeadFilter(h.key)}
                className="rounded-full border px-2.5 py-1 text-[10px]"
                style={{ borderColor: headFilter === h.key ? "var(--color-ink)" : "var(--color-paper-3)", color: headFilter === h.key ? "var(--color-ink)" : "var(--color-ink-muted)" }}>
                {h.label}
              </button>
            ))}
          </div>
        )}

        {groupFilter !== "all" && (() => {
          const recs = Object.entries(exRecs)
            .filter(([m]) => (MUSCLE_GROUP as Record<string, string>)[m] === groupFilter)
            .flatMap(([, rs]) => rs)
            .filter((r) => !recDismissed.has(r.slug) && !picked.some((pk) => pk.slug === r.slug))
            .sort((a, b) => b.score - a.score)
            .slice(0, 4);
          if (!recs.length) return null;
          return (
            <div className="mt-3 rounded-xl border p-2.5" style={{ borderColor: "color-mix(in oklab, var(--color-accent) 40%, var(--color-paper-3))", backgroundColor: "color-mix(in oklab, var(--color-accent) 5%, var(--color-paper))" }}>
              <p className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-accent)" }}>Proven for you</p>
              <div className="mt-1.5 space-y-1">
                {recs.map((r) => {
                  const ex = catalog?.find((e) => e.slug === r.slug);
                  if (!ex) return null;
                  return (
                    <div key={r.slug} className="flex items-center gap-2">
                      <button type="button"
                        onClick={() => { if (!picked.some((pk) => pk.slug === ex.slug)) setPicked((prev) => [...prev, { slug: ex.slug, name: ex.name, sets: 1, reps: "8-12", supersetGroup: null }]); }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition-colors hover:bg-[var(--color-paper-2)]"
                        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                        <span className="min-w-0">
                          <span className="block truncate text-[11px] font-medium" style={{ color: "var(--color-ink)" }}>{ex.name}</span>
                          <span className="block truncate text-[9px]" style={{ color: "var(--color-ink-faint)" }}>{r.reason}</span>
                        </span>
                        {ex.tier && <span className="shrink-0 rounded px-1 py-0.5 text-[8px] font-bold" style={{ backgroundColor: tierColor(ex.tier), color: "#fff" }}>{ex.tier}</span>}
                        <span className="ml-auto shrink-0 text-[10px] font-medium" style={{ color: "var(--color-accent)" }}>+ add</span>
                      </button>
                      <button type="button" aria-label="Dismiss suggestion"
                        onClick={() => setRecDismissed((prev) => new Set([...prev, r.slug]))}
                        className="shrink-0 px-1 text-xs" style={{ color: "var(--color-ink-faint)" }}>×</button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
          {(pickerAll ? filtered : filtered.slice(0, 120)).map((x) => (
            <div key={x.slug}
              className="flex items-center gap-2.5 rounded-lg border p-2 transition-colors hover:bg-[var(--color-paper-2)]" style={{ borderColor: "var(--color-paper-3)" }}>
              <button type="button" onClick={() => setView(x)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                <ExerciseMedia
                  slug={x.slug} pattern={x.pattern}
                  className="h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: "var(--color-paper-2)" }}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium" style={{ color: "var(--color-ink)" }}>{x.name}</span>
                    {x.tier && (
                      <span className="shrink-0 rounded px-1 py-0.5 text-[8px] font-bold" style={{ backgroundColor: tierColor(x.tier), color: "#fff" }}>
                        {x.tier}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{x.cue}</span>
                </span>
              </button>
              <button type="button" onClick={() => addExercise(x)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                aria-label={`Add ${x.name}`}>
                +
              </button>
            </div>
          ))}
          {catalog === null && (
            <p className="py-6 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading exercise library…</p>
          )}
          {catalog !== null && filtered.length === 0 && (
            <p className="py-6 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>No exercises match.</p>
          )}
          {!pickerAll && filtered.length > 120 && (
            <button type="button" onClick={() => setPickerAll(true)}
              className="w-full rounded-lg border py-2 text-[11px] font-medium"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
              Show all {filtered.length}
            </button>
          )}
        </div>

        <button type="button" onClick={saveDay}
          disabled={!dayName.trim()}
          className="sk-primary mt-4 w-full rounded-lg px-4 py-3 text-sm font-semibold disabled:opacity-40"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
          {editId ? "Save workout" : "Create workout"}
        </button>
        {msg && <p className="mt-2 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>{msg}</p>}
        {detailOverlay}
      </div>
    );
  }

  return (
    <div className="sk-page-workout mx-auto w-full px-4 py-6">
      <div className="sk-topbar relative flex items-center justify-between">
        <button type="button" onClick={() => router.back()} className="sk-back" aria-label="Back">‹</button>
        <h1 className="sk-title text-lg font-semibold" style={{ color: "var(--color-ink)" }}>workout</h1>
        <span className="sk-topchip">
          {lastSession === null ? "no sessions yet"
            : lastSession.days <= 0 ? "worked out today"
            : lastSession.days === 1 ? "1 day since last workout"
            : `${lastSession.days} days since last workout`}
        </span>
      </div>
      <div className="sk-crow mt-3 flex items-center gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: "none" }}>
        {/* train group — where you go to work */}
        <div className="flex shrink-0 overflow-hidden rounded-full border" style={{ borderColor: "var(--color-paper-3)" }}>
          <Link href="/workout" aria-current="page" className="sk-chip px-3 py-1 text-[10px] font-medium"
            style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>today</Link>
          <Link href="/workout/muscles" className="sk-chip border-l px-3 py-1 text-[10px] font-medium"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>muscles</Link>
          <Link href="/workout/library" className="sk-chip border-l px-3 py-1 text-[10px] font-medium"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>library</Link>
        </div>
        {/* peak — the projection, its own thing */}
        <Link href="/workout/peak" className="sk-chip shrink-0 rounded-full border px-3 py-1 text-[10px] font-semibold"
          style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }}>peak</Link>
        {/* profile — settings-ish, plain text link */}
        <Link href="/workout/profile" className="sk-chip shrink-0 rounded-full border border-dashed px-3 py-1 text-[10px] font-medium"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>profile</Link>
      </div>
      {lastSession && (
        <p className="mt-3 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
          last: <b style={{ color: "var(--color-ink)" }}>{lastSession.dayName}</b>
          {" · "}{new Date(lastSession.when).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          {lastSession.mins !== null && ` · ${lastSession.mins} min`}
          {lastSession.exercises > 0 && ` · ${lastSession.exercises} exercises · ${lastSession.sets} sets`}
          {lastSession.prs > 0 && ` · ${lastSession.prs} PR${lastSession.prs === 1 ? "" : "s"}`}
        </p>
      )}





      {insights.hasData && (
        <div className="sk-stats mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {insights.big3 > 0 && (
            <div className="sk-card sk-st rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Big-3 est. max</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{dispW(insights.big3)}{units}</p>
              <p className="text-[9px]" style={{ color: "var(--color-ink-faint)" }}>bench + squat + deadlift</p>
            </div>
          )}
          {insights.benchTrend != null && (
            <div className="sk-card sk-st rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Bench trend</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: insights.benchTrend < 0 ? "var(--color-warmth)" : "var(--color-ink)" }}>
                {insights.benchTrend >= 0 ? "+" : ""}{insights.benchTrend}%
              </p>
              <p className="text-[9px]" style={{ color: "var(--color-ink-faint)" }}>estimated max, all-time</p>
            </div>
          )}
          {insights.plate && (
            <div className="sk-card sk-st rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Next {insights.plate.name.toLowerCase()} load</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{dispW(insights.plate.kg)}{units}</p>
              <p className="truncate text-[9px]" style={{ color: "var(--color-ink-faint)" }} title={insights.plate.text}>{insights.plate.text}</p>
            </div>
          )}
          {insights.nutrition && (
            <div className="sk-card sk-st rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Est. TDEE · protein</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{insights.nutrition.tdee.toLocaleString()}<span className="text-[10px] font-normal" style={{ color: "var(--color-ink-muted)" }}> kcal</span></p>
              <p className="text-[9px]" style={{ color: "var(--color-ink-faint)" }}>{insights.nutrition.protein}g protein/day</p>
            </div>
          )}
          {insights.tonWeek > 0 && (
            <div className="sk-card sk-st rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>This week</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{dispTon(insights.tonWeek)}</p>
              <p className="text-[9px]" style={{ color: "var(--color-ink-faint)" }}>
                {insights.tonPrevWeek > 0 ? `${Math.round(((insights.tonWeek - insights.tonPrevWeek) / insights.tonPrevWeek) * 100) > 0 ? "+" : ""}${Math.round(((insights.tonWeek - insights.tonPrevWeek) / insights.tonPrevWeek) * 100)}% vs last wk` : "first tracked week"}
              </p>
            </div>
          )}
          {insights.recovering > 0 && (
            <div className="sk-card sk-st rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
              <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Still recovering</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-warmth)" }}>{insights.recovering}</p>
              <p className="text-[9px]" style={{ color: "var(--color-ink-faint)" }}>muscles trained &lt;48h ago</p>
            </div>
          )}
        </div>
      )}

      <div className="mt-6 space-y-2">
        {days.map((d) => (
          <button key={d.id} type="button" onClick={() => { setActionDay(d); setConfirmDeleteDay(false); }}
            className="sk-card sk-dayrow flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors hover:bg-[var(--color-paper-2)]"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "color-mix(in oklab, var(--color-accent) 6%, var(--color-paper))" }}>
            <div className="min-w-0">
              <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>{d.name}</span>
              <span className="ml-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{d.exercises.length} exercises</span>
              {/* Hevy-style sets-per-muscle mini bars */}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {(() => {
                  const counts = new Map<string, number>();
                  for (const x of d.exercises || []) {
                    const m = catalog?.find((e) => e.slug === x.slug)?.muscle;
                    if (m) counts.set(m, (counts.get(m) || 0) + (x.sets || 3));
                  }
                  const max = Math.max(...counts.values(), 1);
                  return [...counts.entries()].slice(0, 5).map(([m, n]) => (
                    <span key={m} className="flex items-center gap-1">
                      <span className="text-[9px]" style={{ color: "var(--color-ink-muted)" }}>{m.replace(/_/g, " ")}</span>
                      <span className="h-1 rounded-full" style={{ width: 6 + 22 * (n / max), backgroundColor: "var(--color-accent)" }} />
                    </span>
                  ));
                })()}
              </div>
            </div>
            <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>›</span>
          </button>
        ))}
        <button type="button" onClick={() => openProfile()}
          className="mx-auto mt-1 block px-3 py-1.5 text-[11px]"
          style={{ color: "var(--color-ink-muted)" }}>
          + New workout profile
        </button>
      </div>

      {volumeSpike && (
        <div className="sk-warn mt-3 rounded-lg border px-3 py-2 text-[11px]"
          style={{ borderColor: "var(--color-warmth)", color: "var(--color-warmth)" }}>
          Volume spiked &gt;30% over last week — injury-risk territory. Consider holding this week&apos;s load.
        </div>
      )}

      {/* Skill-tree progressions — where you are on each ladder and what the
          advancement algorithm says next. */}
      {skillProgress.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>
            Calisthenics progressions
          </p>
          <div className="flex flex-col gap-1.5">
            {skillProgress.map((sp) => (
              <div key={sp.treeKey} className="sk-card sk-mrow rounded-xl border px-3 py-2"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>{sp.treeName}</span>
                  <span className="text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                    step {sp.stepIndex + 1}/{sp.totalSteps}
                  </span>
                </div>
                {/* ladder progress rail */}
                <div className="mt-1.5 flex gap-0.5">
                  {Array.from({ length: sp.totalSteps }, (_, i) => (
                    <span key={i} className="h-1 flex-1 rounded-full"
                      style={{ backgroundColor: i <= sp.stepIndex ? "var(--color-accent)" : "var(--color-paper-3)" }} />
                  ))}
                </div>
                <p className="mt-1.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                  <b style={{ color: "var(--color-ink)" }}>{sp.stepName}</b>
                  {sp.verdict === "advance" && sp.nextStepName && (
                    <span style={{ color: "var(--color-success)" }}> — ready: advance to {sp.nextStepName}</span>
                  )}
                  {sp.verdict === "regress" && sp.nextStepName && (
                    <span style={{ color: "var(--color-warmth, var(--color-accent))" }}> — rebuild at {sp.nextStepName}</span>
                  )}
                  {(sp.verdict === "hold" || sp.verdict === "insufficient") && (
                    <span> — {sp.reason}</span>
                  )}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
      {progress.length > 0 && (
        <div className="sk-segment mt-4 flex rounded-xl border p-1" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
          {(["progress", "history"] as const).map((tab) => {
            const active = tab === "progress" ? showProgress : showHistory;
            const label = tab === "progress" ? `Progress${progress.length ? ` · ${progress.length}` : ""}` : `History${history.length ? ` · ${history.length}` : ""}`;
            return (
              <button key={tab} type="button"
                onClick={() => {
                  if (tab === "progress") { setShowProgress((v) => !v); setShowHistory(false); }
                  else { setShowHistory((v) => !v); setShowProgress(false); }
                }}
                aria-pressed={active}
                className="flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: active ? "var(--color-ink)" : "transparent",
                  color: active ? "var(--color-paper)" : "var(--color-ink-muted)",
                }}>
                {label}
              </button>
            );
          })}
        </div>
      )}

      {showProgress && (
        <div className="mt-3 space-y-3">
          {(() => {
            const under = muscles.filter((m) => m.status === "under" || m.status === "low");
            const over = muscles.filter((m) => m.status === "over");
            const next = under[0] || muscles.find((m) => m.advice) || null;
            return (
              <div className="rounded-xl border p-3" style={{ borderColor: "var(--color-accent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 6%, var(--color-paper))" }}>
                <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-accent)" }}>At a glance</p>
                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <p style={{ color: "var(--color-ink-muted)" }}>Exercises tracked</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{progress.length}</p>
                  </div>
                  <div>
                    <p style={{ color: "var(--color-ink-muted)" }}>Muscles needing attention</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: under.length + over.length > 0 ? "var(--color-warmth)" : "var(--color-ink)" }}>{under.length + over.length}</p>
                  </div>
                </div>
                <p className="mt-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                  {next ? `Next focus: ${next.muscle.replace(/_/g, " ")} — ${next.advice || "keep building"}`
                    : over.length ? "Volume is high across some muscles — consider an easier week."
                    : "Your current workload looks balanced."}
                </p>
              </div>
            );
          })()}
          <div className="rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)" }}>
          <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Your stats</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="flex items-center gap-1.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
              weight
              <input value={bodyWeight} onChange={(e) => setBodyWeight(e.target.value)}
                onBlur={() => { const v = parseFloat(bodyWeight); if (v > 0) void fetch("/api/settings/prefs", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bodyWeightKg: units === "lb" ? Math.round(v / 2.205 * 10) / 10 : v, weightUpdatedAt: new Date().toISOString() }) }).catch(() => {}); }}
                placeholder={units} className="w-14 rounded border px-1.5 py-1 text-[10px]" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
              {units}
            </label>
            <label className="flex items-center gap-1.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
              height
              <input value={heightCm} onChange={(e) => setHeightCm(e.target.value)}
                onBlur={() => { const v = parseFloat(heightCm); if (v > 0) void fetch("/api/settings/prefs", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ heightCm: v }) }).catch(() => {}); }}
                placeholder="cm" className="w-14 rounded border px-1.5 py-1 text-[10px]" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
              cm
            </label>
          </div>
          {(() => {
            const bw = parseFloat(bodyWeight), ht = parseFloat(heightCm);
            const bmi = bw > 0 && ht > 0 ? bw / ((ht / 100) ** 2) : null;
            // Symmetric-Strength-style categories — the best lift in each
            // family scores the category; the mean is your overall score.
            // Slug lists come from LIFT_SLUGS so this card and the profile
            // page grade the same exercises — they used to diverge.
            const LIFTS: [string[], string, [number, number, number]][] = [
              [LIFT_SLUGS.squat, "squat", [1.0, 1.5, 2.0]],
              [LIFT_SLUGS.deadlift, "pull", [1.25, 2.0, 2.5]],
              [LIFT_SLUGS.bench, "press", [0.75, 1.0, 1.5]],
              [LIFT_SLUGS.ohp, "ohp", [0.5, 0.75, 1.0]],
              [LIFT_SLUGS.pullup, "pull-up", [0.9, 1.2, 1.5]],
            ];
            const levelOf = (ratio: number, [b, i, a]: [number, number, number]) =>
              ratio >= a ? "advanced" : ratio >= i ? "intermediate" : ratio >= b ? "novice" : "beginner";
            const lifts = bw > 0 ? LIFTS.map(([slugs, name, marks]) => {
              const best = Math.max(0, ...slugs.map((s) => {
                const row = progress.find((p) => p.slug === s);
                return row?.comparisonE1 ?? row?.bestE1 ?? 0;
              }));
              return best > 0 ? { name, ratio: best / bw, level: levelOf(best / bw, marks) } : null;
            }).filter(Boolean) : [];
            const gains = progress.filter((p) => p.gainPct != null && p.gainPct !== 0).sort((a, b) => (b.gainPct || 0) - (a.gainPct || 0)).slice(0, 4);
            // Overall score: mean of category ratios normalized to elite (100).
            const score = lifts.length > 0
              ? Math.round(lifts.reduce((s, l) => s + l!.ratio, 0) / (LIFTS.length * 2.2) * 100)
              : null;
            const scoreLabel = score === null ? null : score >= 90 ? "elite" : score >= 60 ? "advanced" : score >= 40 ? "intermediate" : score >= 20 ? "novice" : "beginner";
            const weekDelta = tonPrevWeek > 0 ? Math.round(((tonWeek - tonPrevWeek) / tonPrevWeek) * 100) : null;
            return (
              <>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                  {score !== null && (
                    <span>strength score <b style={{ color: "var(--color-ink)" }}>{score} <span style={{ color: "var(--color-accent)" }}>{scoreLabel}</span></b></span>
                  )}
                  {bmi && <span>BMI <b style={{ color: "var(--color-ink)" }}>{bmi.toFixed(1)}</b></span>}
                  {tonnage > 0 && <span>volume <b style={{ color: "var(--color-ink)" }}>{dispTon(tonnage)}</b></span>}
                  {tonWeek > 0 && (
                    <span>this week <b style={{ color: weekDelta !== null && weekDelta < 0 ? "var(--color-warmth)" : "var(--color-ink)" }}>{dispTon(tonWeek)}{weekDelta !== null ? ` (${weekDelta > 0 ? "+" : ""}${weekDelta}%)` : ""}</b></span>
                  )}
                  {progress.length > 0 && <span>PRs <b style={{ color: "var(--color-ink)" }}>{progress.filter((p) => (p.bestE1 || 0) > 0).length}</b></span>}
                </div>
                {lifts.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {lifts.map((l) => l && (
                      <div key={l.name} className="flex items-center gap-2">
                        <span className="w-14 text-[10px]" style={{ color: "var(--color-ink)" }}>{l.name}</span>
                        <div className="h-1.5 flex-1 rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                          <div className="h-1.5 rounded-full" style={{ width: `${Math.min((l.ratio / 2.5) * 100, 100)}%`, backgroundColor: "var(--color-accent)" }} />
                        </div>
                        <span className="w-20 text-right text-[9px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                          {l.ratio.toFixed(2)}×bw · {l.level}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {gains.length > 0 && (
                  <p className="mt-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                    biggest gains: {gains.map((g) => `${catalog?.find((e) => e.slug === g.slug)?.name || g.slug} ${g.gainPct! > 0 ? "+" : ""}${g.gainPct}%`).join(" · ")}
                  </p>
                )}
              </>
            );
          })()}
          </div>
        </div>
      )}

      {showProgress && muscles.length > 0 && (
        <div className="mt-3 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)" }}>
          <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>
            Muscle workload this week
          </p>
          <div className="mt-2 space-y-1.5">
            {muscles.filter((m) => m.effSetsWeek > 0).map((m) => {
              const color = m.status === "over" ? "var(--color-warmth)" : "var(--color-ink-muted)";
              return (
                <div key={m.muscle} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate text-[10px] capitalize" style={{ color: "var(--color-ink)" }}>{m.muscle.replace(/_/g, " ")}</span>
                  <span className="shrink-0 text-right text-[9px]" style={{ color: color }}>
                    {m.effSetsWeek} effective sets
                  </span>
                  <p className="col-span-2 min-w-0 text-[9px] tabular-nums"
                    style={{ color: m.freshness < 50 ? "var(--color-warmth)" : "var(--color-ink-muted)" }}>
                    {m.freshness}% recovered
                  </p>
                  {m.advice && (
                    <p className="col-span-2 min-w-0 text-[9px]" style={{ color: "var(--color-accent)" }}>{m.advice}</p>
                  )}
                  <p className="col-span-2 min-w-0 text-[9px]" style={{ color: "var(--color-ink-faint)" }}>
                    {m.directSetsWeek ?? m.effSetsWeek} main-target sets
                    {(m.indirectSetsWeek ?? 0) > 0 ? ` · ${(m.indirectSetsWeek ?? 0).toFixed(1)} helper estimate` : ""}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showProgress && (
        <div className="mt-3 space-y-2">
          {progress.map((p) => {
            const ex = catalog?.find((e) => e.slug === p.slug);
            if (!ex || !p.last) return null;
            // The server's recommendation already accounts for RIR, exercise
            // position/fatigue, and recency — don't re-derive it here.
            const suggest = p.recommendedKg ?? p.last.w;
            const target = targets[p.slug] ?? String(dispW(suggest));
            const daysSince = p.daysSince ?? ((now - new Date(p.last.at).getTime()) / 86400000);
            const max = Math.max(...p.points.map((pt) => pt.e1));
            const min = Math.min(...p.points.map((pt) => pt.e1));
            const e1 = Math.round(p.points[p.points.length - 1]?.e1 || 0);
            const limbs = p.limbs || {};
            const limbPairs = (["left", "right"] as const).filter((h) => limbs[h]?.lastE1);
            const forecast = p.growthForecast;
            return (
              <div key={p.slug} className="rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)" }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[13px] font-medium" style={{ color: "var(--color-ink)" }}>{ex.name}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-[10px]">
                    {p.gainPct != null && (
                      <span style={{ color: p.gainPct < 0 ? "var(--color-warmth)" : "var(--color-ink)" }}>
                        {p.gainPct >= 0 ? "▲" : "▼"}{Math.abs(p.gainPct)}%
                      </span>
                    )}
                    <span title="A training estimate from your recent logged sets; it is not a tested one-rep maximum." style={{ color: "var(--color-ink-muted)" }}>
                      estimated max {dispW(e1)}{units}{(p.familyVariations || 0) > 1 ? ` · ${p.familyVariations} variations` : ""}
                    </span>
                  </span>
                </div>
                {p.carryoverKg != null && p.carryoverFrom && (
                  <p className="mt-0.5 text-[9px]" style={{ color: "var(--color-accent)" }}>
                    New variation — family history suggests ~{dispW(p.carryoverKg)}{units} from {exName(p.carryoverFrom)}
                  </p>
                )}
                {(p.predictionConfidence != null || p.plateau || p.averageRir != null) && (
                  <p className="mt-1 text-[9px]" style={{ color: p.plateau ? "var(--color-warmth)" : "var(--color-ink-muted)" }}>
                    {p.plateau ? "Same result for a month+ · " : ""}
                    {confidenceLabel(p.predictionConfidence) || ""}
                    {p.uncertaintyRangeKg ? ` · range ${dispW(p.uncertaintyRangeKg[0])}–${dispW(p.uncertaintyRangeKg[1])}${units}` : ""}
                    {p.averageReps != null ? ` · avg ${p.averageReps} reps` : ""}
                    {p.averageRir != null ? ` @RIR${p.averageRir}` : ""}
                    {evidenceLabel(p.recommendationEvidence) ? ` · ${evidenceLabel(p.recommendationEvidence)}` : ""}
                  </p>
                )}
                <svg viewBox="0 0 100 18" className="mt-2 h-5 w-full" preserveAspectRatio="none" aria-hidden="true">
                  <polyline
                    points={p.points.map((pt, i) => `${(i / Math.max(p.points.length - 1, 1)) * 100},${16 - ((pt.e1 - min) / Math.max(max - min, 1)) * 14}`).join(" ")}
                    fill="none" stroke="var(--color-accent)" strokeWidth="1.5"
                  />
                </svg>
                <div className="mt-1 flex items-center justify-between gap-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                  <span>
                    {dispW(p.last.w)}{units} × {p.last.r}{p.last.rir != null ? ` · ${rirLabel(p.last.rir)}` : ""}
                    {daysSince >= 1 ? ` · ${Math.floor(daysSince)}d ago` : ""}
                    {daysSince > 14 ? " — detraining, hold" : ""}
                  </span>
                  <span className="flex items-center gap-1">
                    next session
                    <input
                      value={target}
                      onChange={(e) => setTargets((t) => ({ ...t, [p.slug]: e.target.value }))}
                      className="w-12 rounded border px-1 py-0.5 text-center text-[10px]"
                      style={{ borderColor: "var(--color-warmth)", color: "var(--color-ink)" }}
                    />
                    {units}
                  </span>
                </div>
                <p className="mt-1 text-[9px]" style={{ color: "var(--color-accent)" }}>
                  {actionLabel(p.recommendationReason)}
                </p>
                {(p.variations || []).length > 1 && (
                  <p className="mt-1 text-[9px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                    {p.variations!.length} variations tracked · best {dispW(Math.max(...p.variations!.map((v) => v.bestE1)))}{units}
                  </p>
                )}
                {(limbPairs.length > 0 || (forecast && forecast.status === "forecast")) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t pt-1.5 text-[9px]"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
                    {limbPairs.map((h) => (
                      <span key={h}>{h === "left" ? "L" : "R"} {dispW(limbs[h]?.lastE1 ?? 0)}{units}
                        {limbs[h]?.gainPct != null ? ` (${limbs[h]!.gainPct! >= 0 ? "+" : ""}${limbs[h]!.gainPct}%)` : ""}
                      </span>
                    ))}
                    {forecast?.status === "forecast" && forecast.monthlyE1rmChangePct != null && (
                      <span style={{ color: "var(--color-ink-muted)" }}>
                        {forecast.monthlyE1rmChangePct >= 0 ? "+" : ""}{forecast.monthlyE1rmChangePct}% per month trend · {confidenceLabel(forecast.confidence)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {history.length > 0 && !progress.length && (
        <button type="button" onClick={() => setShowHistory((v) => !v)}
          className="mt-3 w-full rounded-xl border px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-[var(--color-paper-2)]"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
          {showHistory ? "Hide" : "Show"} history{history.length ? ` — ${history.length} sessions` : ""}
        </button>
      )}
      {history.some((x) => x.syncPending) && (
        <button type="button" onClick={() => void syncNow()} disabled={syncingNow}
          className="mt-1.5 w-full rounded-lg border border-dashed px-3 py-2 text-[11px] font-semibold disabled:opacity-50"
          style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }}>
          {syncingNow
            ? "Syncing offline workouts…"
            : `${history.filter((x) => x.syncPending).length} saved on this device — tap to sync now`}
        </button>
      )}
      {showHistory && (
        <div className="mt-2 space-y-1.5">
          {history.length === 0 && (
            <p className="px-2 py-3 text-center text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              No sessions yet — finish your first workout and it lands here.
            </p>
          )}
          {history.slice(0, historyShown).map((s) => {
            const exs = s.completedExercises ?? [];
            const totalSets = exs.reduce((a, x) => a + x.setCount, 0);
            const prs = exs.filter((x) => x.pr).length;
            const mins = s.endedAt
              ? Math.max(0, Math.round((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60000))
              : null;
            const dur = mins == null ? "in progress" : mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h${mins % 60 ? ` ${mins % 60}m` : ""}`;
            const d = new Date(s.startedAt), t = new Date();
            const dayDiff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
            const dayLabel = dayDiff <= 0 ? "Today" : dayDiff === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
            return (
              <div key={s.id} className="rounded-xl border px-3 py-2.5"
                style={{ borderColor: s.endedAt ? "var(--color-paper-3)" : "var(--color-accent)", backgroundColor: "var(--color-paper)" }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium" style={{ color: "var(--color-ink)" }}>{s.dayName}</p>
                    <p className="mt-0.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                      {dayLabel} · {dur}
                      {exs.length ? ` · ${exs.length} ${exs.length === 1 ? "exercise" : "exercises"} · ${totalSets} ${totalSets === 1 ? "set" : "sets"}` : ""}
                      {prs ? ` · ${prs} PR${prs === 1 ? "" : "s"}` : ""}
                    </p>
                  </div>
                  <span className="flex shrink-0 items-center gap-2 pt-0.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                    {s.syncPending && (
                      <span style={{ color: "var(--color-accent, #b45309)" }}
                        title={s.syncError || "Saved on this device — syncs when back online"}>
                        unsynced
                      </span>
                    )}
                    {!s.endedAt && (
                      <a href={`/workout/active?day=${s.dayId}`} style={{ color: "var(--color-accent)" }} className="font-medium">Resume →</a>
                    )}
                    {confirmDelete === s.id ? (
                      <span className="flex items-center gap-1.5">
                        <button type="button" onClick={() => void deleteSession(s.id)}
                          className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}>
                          Delete
                        </button>
                        <button type="button" onClick={() => setConfirmDelete(null)}
                          className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button type="button" aria-label="Delete session"
                        onClick={() => setConfirmDelete(s.id)}
                        className="text-[11px]" style={{ color: "var(--color-error)" }}>✕</button>
                    )}
                  </span>
                </div>
                {exs.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {exs.slice(0, 6).map((x) => (
                      <span key={x.slug} className="max-w-full truncate rounded-full border px-2 py-0.5 text-[9px]"
                        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
                        {exName(x.slug)} · {x.setCount}×{dispW(x.recommendedWeightKg)}{units}{x.pr ? " ★" : ""}
                      </span>
                    ))}
                    {exs.length > 6 && (
                      <span className="px-1 py-0.5 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>+{exs.length - 6} more</span>
                    )}
                  </div>
                ) : (
                  <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                    {s.endedAt ? "No completed sets" : "No sets logged yet"}
                  </p>
                )}
              </div>
            );
          })}
          {history.length > historyShown && (
            <button type="button" onClick={() => setHistoryShown((n) => n + 20)}
              className="w-full rounded-lg border py-2 text-[11px] font-medium"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
              Show more — {history.length - historyShown} older sessions
            </button>
          )}
        </div>
      )}

      {days.length === 0 && (
        <p className="mt-6 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>
          No workouts yet — pick a template or build a profile from scratch.
        </p>
      )}
      {msg && <p className="mt-4 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>{msg}</p>}

      {/* coach notes — quiet footer, under progress + history */}
      {(() => {
        const visible = coachCards.filter((c) => !coachDismissed.has(c.key)).slice(0, 3);
        if (!visible.length) return null;
        return (
          <div className="mt-6 border-t pt-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <p className="sk-coach-label text-[11px]" style={{ color: "var(--color-ink-muted)" }}>coach notes</p>
            <div className="mt-2 space-y-2">
              {visible.map((c) => (
                <div key={c.key} className="sk-card sk-coach rounded-xl border p-3"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium leading-snug" style={{ color: "var(--color-ink)" }}>{c.title}</p>
                      <p className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>{c.body}</p>
                      <p className="mt-1.5 text-[9px]" style={{ color: "var(--color-ink-faint)" }}>{c.evidence}</p>
                    </div>
                    <button type="button" aria-label="Dismiss"
                      onClick={() => setCoachDismissed((prev) => new Set([...prev, c.key]))}
                      className="sk-dx shrink-0 rounded-full px-1.5 text-sm leading-none"
                      style={{ color: "var(--color-ink-faint)" }}>×</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {actionDay && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true"
          style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => { setActionDay(null); setConfirmDeleteDay(false); }}>
          <div className="w-full max-w-xs rounded-t-2xl sm:rounded-2xl border p-4 pt-3"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-paper-3)" }}
            onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto h-1 w-9 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <p className="mt-3 text-center text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{actionDay.name}</p>
            <p className="mt-0.5 text-center text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{actionDay.exercises.length} exercises</p>
            <div className="mt-4 space-y-1.5">
              <Link href={`/workout/active?day=${actionDay.id}`}
                className="flex w-full items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
                <span>▶ Start workout</span>
                <span className="text-[10px] font-normal opacity-70">resumes if in progress</span>
              </Link>
              <button type="button" onClick={() => { const d = actionDay; setActionDay(null); openProfile(d); }}
                className="flex w-full items-center justify-between rounded-xl border px-4 py-3 text-sm font-medium transition-colors hover:bg-[var(--color-paper-2)]"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
                <span>✎ Edit profile</span>
                <span className="text-[10px] font-normal" style={{ color: "var(--color-ink-muted)" }}>name & exercises</span>
              </button>
              {confirmDeleteDay ? (
                <div className="rounded-xl border px-4 py-3" style={{ borderColor: "var(--color-error)" }}>
                  <p className="text-center text-[12px]" style={{ color: "var(--color-ink)" }}>
                    Delete “{actionDay.name}”? Logged workouts stay in history; the routine is gone.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => setConfirmDeleteDay(false)}
                      className="flex-1 rounded-xl border px-3 py-2.5 text-sm"
                      style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>Keep it</button>
                    <button type="button" onClick={async () => {
                      await fetch(`/api/workout/days?id=${actionDay.id}`, { method: "DELETE" }).catch(() => {});
                      setConfirmDeleteDay(false); setActionDay(null); await load();
                    }}
                      className="flex-1 rounded-xl px-3 py-2.5 text-sm font-semibold"
                      style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}>Delete profile</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmDeleteDay(true)}
                  className="flex w-full items-center justify-between rounded-xl border px-4 py-2.5 text-[12px] font-medium transition-colors hover:bg-[var(--color-paper-2)]"
                  style={{ borderColor: "var(--color-error)", color: "var(--color-error)", opacity: 0.8 }}>
                  <span>Delete profile</span>
                  <span className="text-[9px] opacity-70">removes the routine</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {detailOverlay}
    {prompt?.kind === "feel" && (
        <CoachPrompt
          id={`feel:${prompt.sessionId}`}
          question={`How did ${prompt.dayName} feel overall?`}
          hint="Two taps — the coach uses this to tune volume, nothing else."
          timeoutSec={30}
          options={[
            { key: "easy", label: "Too easy" },
            { key: "right", label: "About right" },
            { key: "much", label: "Too much" },
          ]}
          onAnswer={(key) => {
            snoozePrompt(`feel:${prompt.sessionId}`, 3650);
            setPrompt(null);
            fetch("/api/workout/sessions", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: prompt.sessionId, readiness: { feel: key } }),
            }).catch(() => {});
          }}
          onClose={() => { snoozePrompt(`feel:${prompt.sessionId}`, 30); setPrompt(null); }}
        />
      )}
      {prompt?.kind === "bw" && (
        <CoachPrompt
          id="bw-ask"
          question="Your bodyweight unlocks pull-up & dip tracking — what do you weigh?"
          hint="Stored once, editable anytime. Used only for load math."
          timeoutSec={30}
          input={{ placeholder: units === "lb" ? "lb" : "kg", unit: units }}
          options={[]}
          onAnswer={(val) => {
            snoozePrompt("bw-ask", 3650);
            setPrompt(null);
            const kg = units === "lb" ? Math.round(parseFloat(val) / 2.205 * 10) / 10 : parseFloat(val);
            if (Number.isFinite(kg) && kg > 30 && kg < 300) {
              setBodyWeight(String(kg));
              setWeightAt(Date.now());
              fetch("/api/settings/prefs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ bodyWeightKg: kg, weightUpdatedAt: new Date().toISOString() }),
              }).catch(() => {});
            }
          }}
          onClose={() => { snoozePrompt("bw-ask", 30); setPrompt(null); }}
        />
      )}
      {prompt?.kind === "bw-recheck" && (
        <CoachPrompt
          id="bw-recheck"
          question={`Weight check — still around ${bodyWeight} ${units}?`}
          hint="Bodyweight shifts drive the load math. Confirm or update."
          timeoutSec={30}
          input={{ placeholder: bodyWeight || (units === "lb" ? "lb" : "kg"), unit: units }}
          options={[{ key: "same", label: "Still the same" }]}
          onAnswer={(val) => {
            if (val === "same") {
              snoozePrompt("bw-recheck", 14);
              setWeightAt(Date.now());
              setPrompt(null);
              fetch("/api/settings/prefs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ weightUpdatedAt: new Date().toISOString() }),
              }).catch(() => {});
              return;
            }
            snoozePrompt("bw-recheck", 14);
            setPrompt(null);
            const kg = units === "lb" ? Math.round(parseFloat(val) / 2.205 * 10) / 10 : parseFloat(val);
            if (Number.isFinite(kg) && kg > 30 && kg < 300) {
              setBodyWeight(String(kg));
              setWeightAt(Date.now());
              fetch("/api/settings/prefs", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ bodyWeightKg: kg, weightUpdatedAt: new Date().toISOString() }),
              }).catch(() => {});
            }
          }}
          onClose={() => { snoozePrompt("bw-recheck", 7); setPrompt(null); }}
        />
      )}
      </div>
  );
}
