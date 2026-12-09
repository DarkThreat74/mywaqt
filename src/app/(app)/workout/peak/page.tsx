"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  PHYSIQUE_GOALS, ARCHETYPE_TO_GOAL, mergeGoalEmphasis,
  projectPhysique, overallMonths, fractionOfAdvanced,
  remainingLeanGainKg, simulateMonths, targetFraction,
  type MuscleProjection, type StandardLift,
} from "@/lib/workout/projection";
import { MUSCLES } from "@/lib/workout/exercises-meta";
import { SKILL_TREES } from "@/lib/workout/calisthenics";

// goals in priority order (first = primary identity) + per-muscle user overrides
type Target = { goals: string[]; emphasis: Record<string, number> };

const REGION_ORDER: [string, string[]][] = [
  ["Upper body", ["chest", "upper_chest", "lower_chest", "lats", "mid_back", "rear_delts", "front_delts", "side_delts", "upper_traps", "lower_traps", "erectors"]],
  ["Arms", ["biceps", "triceps", "forearms", "grip"]],
  ["Legs", ["quads", "hamstrings", "glutes", "glute_med", "gastroc", "soleus", "adductors"]],
  ["Core + neck", ["upper_abs", "lower_abs", "obliques", "neck"]],
];

function muscleLabel(key: string) {
  return MUSCLES.find((m) => m.key === key)?.label ?? key.replace(/_/g, " ");
}

function fmtMonths(m: number | null): string {
  if (m === null) return "there";
  if (m < 1) return "<1 mo";
  if (m < 24) return `${m} mo`;
  return `${Math.floor(m / 12)}y ${m % 12 ? `${m % 12}mo` : ""}`.trim();
}

/** Effective emphasis = merged goal blend, then user overrides win per muscle. */
function effectiveEmphasis(target: Target): Record<string, number> {
  return { ...mergeGoalEmphasis(target.goals), ...target.emphasis };
}

export default function PeakPage() {
  const [target, setTarget] = useState<Target | null>(null);
  const [draft, setDraft] = useState<string[]>([]); // goal keys in pick order
  const [projections, setProjections] = useState<MuscleProjection[] | null>(null);
  const [leanGain, setLeanGain] = useState<number | null>(null);
  const [trainingMonths, setTrainingMonths] = useState(0);
  const [liftE1, setLiftE1] = useState<Partial<Record<StandardLift, number>>>({});
  const [skillPos, setSkillPos] = useState<Record<string, { stepIndex: number; totalSteps: number; verdict: string; reason: string }>>({});
  const [bw, setBw] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [editingGoals, setEditingGoals] = useState(false);
  const [missingBody, setMissingBody] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [expandRegions, setExpandRegions] = useState<Set<string>>(new Set(["Upper body"]));

  const persist = async (t: Target) => {
    setSaving(true);
    await fetch("/api/settings/prefs", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ physiqueTarget: t }),
    }).catch(() => null);
    setSaving(false);
  };

  const toggleDraftGoal = (key: string) => {
    setDraft((d) => {
      if (d.includes(key)) return d.filter((k) => k !== key);
      if (d.length >= 3) return d; // research-validated cap — first pick weighs most
      return [...d, key];
    });
  };

  const commitGoals = (goals: string[]) => {
    if (!goals.length) return;
    const t: Target = { goals, emphasis: target?.emphasis ?? {} };
    setTarget(t);
    setEditingGoals(false);
    void persist(t);
  };

  const setEmphasis = (muscle: string, v: number) => {
    if (!target) return;
    const t = { ...target, emphasis: { ...target.emphasis, [muscle]: v } };
    setTarget(t);
    void persist(t);
  };

  useEffect(() => {
    void (async () => {
      const [prefsRes, progressRes] = await Promise.all([
        fetch("/api/settings/prefs").catch(() => null),
        fetch("/api/workout/progress").catch(() => null),
      ]);
      const prefs = (await prefsRes?.json().catch(() => null))?.prefs;
      const d = progressRes?.ok ? await progressRes.json() : null;
      const bwKg = prefs?.bodyWeightKg || 0;
      const sexKey = (prefs?.sex === "f" ? "f" : "m") as "m" | "f";
      setBw(bwKg);
      if (!(bwKg > 0)) setMissingBody(true);

      // Load saved target — goals array, or migrate the legacy single archetype.
      const pt = prefs?.physiqueTarget;
      if (pt) {
        let goals: string[] = Array.isArray(pt.goals)
          ? pt.goals.filter((k: unknown) => PHYSIQUE_GOALS.some((g) => g.key === k))
          : [];
        if (!goals.length && typeof pt.archetype === "string") {
          const mapped = ARCHETYPE_TO_GOAL[pt.archetype];
          if (mapped) goals = [mapped];
        }
        if (goals.length) setTarget({ goals, emphasis: pt.emphasis ?? {} });
      }

      // Training age + per-lift resolution — the shared lift summary is the
      // single home for this chain (real > ratio-estimated), also used by the
      // strength profile and the unified profile card.
      const liftGrowth: Partial<Record<StandardLift, number>> = {};
      const rows = (d?.progress ?? []) as import("@/lib/workout/liftSummary").ProgressRow[];
      const { resolveLift, trainingMonths: ageOf } = await import("@/lib/workout/liftSummary");
      const ageMonths = rows.length ? ageOf(rows) : 1;
      setTrainingMonths(ageMonths);

      const liftFrac: Partial<Record<StandardLift, number>> = {};
      const e1s: Partial<Record<StandardLift, number>> = {};
      if (bwKg > 0 && rows.length) {
        for (const lift of ["bench", "squat", "deadlift", "ohp", "row"] as StandardLift[]) {
          const res = resolveLift(lift, rows);
          if (res) {
            liftFrac[lift] = fractionOfAdvanced(lift, res.e1, bwKg, sexKey);
            e1s[lift] = res.e1;
            if (res.monthlyGrowth) liftGrowth[lift] = res.monthlyGrowth;
          }
        }
      }
      setLiftE1(e1s);
      // Skill-tree positions — milestone checkoffs read the highest step the
      // user has logged per tree (absent tree = not started = not done).
      const pos: Record<string, { stepIndex: number; totalSteps: number; verdict: string; reason: string }> = {};
      for (const sp of (d?.skillProgress ?? []) as { treeKey: string; stepIndex: number; totalSteps: number; verdict: string; reason: string }[]) {
        pos[sp.treeKey] = { stepIndex: sp.stepIndex, totalSteps: sp.totalSteps, verdict: sp.verdict, reason: sp.reason };
      }
      setSkillPos(pos);
      setLeanGain(remainingLeanGainKg(ageMonths, sexKey));

      const muscles = MUSCLES.map((m) => m.key as string).filter((k) => k !== "abs" && k !== "fingers" && k !== "hip_flexors" && k !== "tibialis");
      setProjections(projectPhysique({ liftFrac, liftGrowth, trainingMonths: ageMonths, emphasis: {}, muscles }));
      setNowMs(Date.now());
      setLoaded(true);
    })();
  }, []);

  // Re-project when goals/overrides change — the countdown live-updates.
  const live = useMemo(() => {
    if (!projections || !target) return projections;
    const eff = effectiveEmphasis(target);
    return projections.map((p) => {
      const emph = eff[p.muscle] ?? 1.0;
      const tf = targetFraction(emph);
      return { ...p, targetFrac: tf, monthsToPeak: simulateMonths(p.currentFrac, tf, p.monthlyGrowth) };
    });
  }, [projections, target]);

  const overall = live ? overallMonths(live) : null;
  const targetDate = overall && nowMs ? new Date(nowMs + overall * 2592000000) : null;
  const pickedGoals = (target?.goals ?? []).map((k) => PHYSIQUE_GOALS.find((g) => g.key === k)).filter((g): g is NonNullable<typeof g> => !!g);

  if (!loaded) {
    return <div className="mx-auto max-w-2xl px-4 py-10 text-sm" style={{ color: "var(--color-ink-muted)" }}>Loading projection…</div>;
  }

  // ── Goal picker — used for first-run AND later edits ──
  const goalPicker = (onCommit: (goals: string[]) => void) => {
    const sel = draft;
    return (
      <div className="mt-5 space-y-2.5">
        {PHYSIQUE_GOALS.map((g) => {
          const idx = sel.indexOf(g.key);
          const picked = idx >= 0;
          const full = !picked && sel.length >= 3;
          return (
            <button key={g.key} type="button" disabled={full}
              onClick={() => toggleDraftGoal(g.key)}
              className="relative block w-full rounded-xl border p-4 text-left transition-colors hover:bg-[var(--color-paper-2)] disabled:opacity-40"
              style={{ borderColor: picked ? "var(--color-ink)" : "var(--color-paper-3)", borderWidth: picked ? 2 : 1 }}>
              {picked && (
                <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold"
                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
                  {idx + 1}
                </span>
              )}
              <span className="block text-[15px] font-semibold" style={{ color: "var(--color-ink)" }}>{g.label}</span>
              <span className="mt-1 block text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>{g.tagline}</span>
              {g.leanMatters && (
                <span className="mt-1.5 block text-[10px]" style={{ color: "var(--color-ink-muted)" }}>◦ leanness matters for this goal</span>
              )}
            </button>
          );
        })}
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          Pick up to 3 — they blend. <b style={{ color: "var(--color-ink)" }}>Order matters:</b> your first pick
          weighs most in the mix, the second and third round it out.
        </p>
        <button type="button"
          disabled={sel.length === 0 || saving}
          onClick={() => onCommit(sel)}
          className="w-full rounded-xl py-3 text-sm font-semibold disabled:opacity-40"
          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
          {saving ? "Saving…" : "Build my projection"}
        </button>
      </div>
    );
  };

  // ── Step 1: define the peak physique (first run) ──
  if (!target) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-6">
        <Link href="/workout" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>← Workout</Link>
        <h1 className="mt-3 text-2xl font-semibold" style={{ color: "var(--color-ink)" }}>Define your peak physique</h1>
        <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          What are you building toward? Pick the traits you want — they combine into per-muscle
          targets on the natural strength curve, and the engine projects months-to-peak from
          your own logged progression.
        </p>
        {goalPicker(commitGoals)}
      </div>
    );
  }

  // ── Step 2: the projection dashboard ──
  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <Link href="/workout" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>← Workout</Link>

      {/* Countdown headline */}
      <div className="mt-4 rounded-xl border p-5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--color-ink-muted)" }}>
            Peak physique
          </p>
          <button type="button" onClick={() => {
            if (!editingGoals) setDraft(target.goals);
            setEditingGoals(!editingGoals);
          }}
            className="text-[11px] underline" style={{ color: "var(--color-accent)" }}>
            {editingGoals ? "cancel" : "edit goals"}
          </button>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {pickedGoals.map((g, i) => (
            <span key={g.key} className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
              style={{ borderColor: i === 0 ? "var(--color-ink)" : "var(--color-paper-3)", color: "var(--color-ink)" }}>
              {i + 1} · {g.label}
            </span>
          ))}
        </div>
        {overall !== null ? (
          <>
            <p className="mt-2 text-4xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
              {fmtMonths(overall)}
            </p>
            <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              at your current progression — arriving around{" "}
              <b style={{ color: "var(--color-ink)" }}>{targetDate?.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b>
              {trainingMonths < 6 && " · your rates are novice-fast right now and will slow as you advance"}
            </p>
          </>
        ) : (
          <p className="mt-2 text-2xl font-semibold" style={{ color: "var(--color-ink)" }}>You are at your target.</p>
        )}
        {leanGain !== null && leanGain > 0 && (
          <p className="mt-3 border-t pt-3 text-xs leading-relaxed" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
            Natural ceiling model (McDonald): roughly <b style={{ color: "var(--color-ink)" }}>{leanGain} kg</b> of lean
            mass still available to you over your training career — the countdown above is the
            strength-and-size path to using it.
          </p>
        )}
        {missingBody && (
          <p className="mt-3 text-xs" style={{ color: "var(--color-ink-muted)" }}>
            Bodyweight is not set — projections below use population baselines.{" "}
            <Link href="/workout/profile" className="underline">Set your body details</Link> for personal numbers.
          </p>
        )}
      </div>

      {editingGoals && goalPicker(commitGoals)}

      {/* Milestones — objective checkpoints per goal, tracked where measurable */}
      {!editingGoals && pickedGoals.some((g) => g.milestones.length) && (
        <div className="mt-6">
          <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Milestones</h2>
          <p className="mt-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
            The objective checkpoints inside your goals — strength ratios the engine tracks,
            skill positions you unlock in the calisthenics trees.
          </p>
          {pickedGoals.map((g) => (
            <div key={g.key} className="mt-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>{g.label}</p>
              {g.milestones.map((mst) => {
                const current = mst.lift && bw > 0 ? liftE1[mst.lift] : undefined;
                const targetKg = mst.lift && mst.timesBw && bw > 0 ? mst.timesBw * bw : null;
                // Skill milestones: done when the logged tree position reaches
                // the target step; progress = fraction of the ladder climbed.
                let skillPct: number | null = null;
                let skillDone = false;
                if (mst.skillTree && mst.skillStep) {
                  const tree = SKILL_TREES.find((t) => t.key === mst.skillTree);
                  const targetIdx = tree?.steps.findIndex((st) => st.key === mst.skillStep) ?? -1;
                  const pos = skillPos[mst.skillTree];
                  if (tree && targetIdx >= 0) {
                    const at = pos?.stepIndex ?? -1;
                    // Validated completion, not mere arrival: past the target
                    // step, or AT it with the target hit 2 sessions running
                    // ("advance") — top-of-tree steps report the own-it hold.
                    skillDone = at > targetIdx
                      || (at === targetIdx && pos?.verdict === "advance")
                      || (at === targetIdx && (pos?.reason ?? "").startsWith("Top of the tree"));
                    skillPct = at >= 0 ? Math.min(100, Math.round(((at + 1) / (targetIdx + 1)) * 100)) : 0;
                    if (skillDone) skillPct = 100;
                  }
                }
                const pct = current && targetKg ? Math.min(100, Math.round((current / targetKg) * 100)) : skillPct;
                const done = skillDone || (pct !== null && !mst.skillTree && pct >= 100);
                return (
                  <div key={mst.label} className="mt-1.5 flex items-center gap-2.5">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[9px]"
                      style={{
                        borderColor: done ? "var(--color-accent)" : "var(--color-paper-3)",
                        backgroundColor: done ? "var(--color-accent)" : "transparent",
                        color: "var(--color-paper)",
                      }}>
                      {done ? "✓" : ""}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs" style={{ color: done ? "var(--color-ink-muted)" : "var(--color-ink)", textDecoration: done ? "line-through" : "none" }}>
                        {mst.label}
                        {mst.skillTree && <span className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}> · skill tree</span>}
                      </p>
                      {pct !== null && !done && (
                        <div className="mt-1 h-1 w-full max-w-[200px] overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                          <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: "var(--color-ink)", opacity: 0.5 }} />
                        </div>
                      )}
                    </div>
                    {current !== undefined && targetKg !== null && (
                      <span className="shrink-0 text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        {Math.round(current)}/{Math.round(targetKg)}kg
                      </span>
                    )}
                    {mst.skillTree && skillPos[mst.skillTree] && !done && (
                      <span className="shrink-0 text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        step {skillPos[mst.skillTree].stepIndex + 1}/{skillPos[mst.skillTree].totalSteps}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Per-muscle projection, grouped by region */}
      <div className="mt-6">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Every muscle, month by month</h2>
          <button type="button" onClick={() => setCustomizing(!customizing)}
            className="text-xs underline" style={{ color: "var(--color-accent)" }}>
            {customizing ? "done" : "adjust emphasis"}
          </button>
        </div>
        <p className="mt-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
          % = share of the natural-advanced standard. est. = no logged data yet — population baseline.
        </p>

        {REGION_ORDER.map(([region, keys]) => {
          const rows = (live ?? []).filter((p) => keys.includes(p.muscle));
          if (!rows.length) return null;
          const open = expandRegions.has(region);
          return (
            <div key={region} className="mt-3">
              <button type="button"
                onClick={() => setExpandRegions((s) => { const n = new Set(s); if (n.has(region)) n.delete(region); else n.add(region); return n; })}
                className="flex w-full items-center justify-between py-1.5 text-left">
                <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink)" }}>{region}</span>
                <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>{open ? "−" : "+"}</span>
              </button>
              {open && rows.map((p) => {
                const pct = Math.min(100, Math.round((p.currentFrac / p.targetFrac) * 100));
                const emph = effectiveEmphasis(target)[p.muscle] ?? 1.0;
                return (
                  <div key={p.muscle} className="border-t py-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[13px] font-medium" style={{ color: "var(--color-ink)" }}>
                        {muscleLabel(p.muscle)}
                        {p.estimated && <span className="ml-1 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>est.</span>}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums" style={{ color: "var(--color-ink)" }}>
                        {p.monthsToPeak === null
                          ? <span style={{ color: "var(--color-accent)" }}>at target</span>
                          : fmtMonths(p.monthsToPeak)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: pct >= 97 ? "var(--color-accent)" : "var(--color-ink)", opacity: pct >= 97 ? 1 : 0.55 }} />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                      <span>{Math.round(p.currentFrac * 100)}% of standard → target {Math.round(p.targetFrac * 100)}%</span>
                      <span>+{(p.monthlyGrowth * 100).toFixed(1)}%/mo</span>
                    </div>
                    {customizing && (
                      <div className="mt-2 flex items-center gap-2">
                        <span className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>emphasis</span>
                        <input type="range" min={0.5} max={2} step={0.1} value={emph}
                          onChange={(e) => setEmphasis(p.muscle, parseFloat(e.target.value))}
                          className="min-w-0 flex-1" aria-label={`${muscleLabel(p.muscle)} emphasis`} />
                        <span className="w-8 text-right text-[11px] tabular-nums" style={{ color: "var(--color-ink)" }}>{emph.toFixed(1)}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <p className="mt-8 border-t pt-4 text-[10px] leading-relaxed" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
        How this works: your picks blend into per-muscle targets — first pick weighs most
        (weights 1 / 0.7 / 0.5). Strength is the measurable proxy for muscle size in natural
        lifters; your logged lifts set current levels, your own progression slope sets monthly
        gain (population rates where unlogged, marked est.). Growth decays as you approach
        each target — fast early, grinding near the ceiling.
      </p>
    </div>
  );
}
