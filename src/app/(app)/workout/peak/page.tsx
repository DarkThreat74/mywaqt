"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  PHYSIQUE_GOALS, ARCHETYPE_TO_GOAL, effectiveEmphasis,
  projectPhysique, overallMonths, fractionOfAdvanced,
  remainingLeanGainKg, simulateMonths, targetFraction,
  EXPERIENCE_LEVELS, FOCUS_PARTS, VOLUME_LANDMARKS,
  simulateTrajectory, NUTRITION_PHASES, PROTEIN_LEVELS, caseyButtCeilingKg,
  berkhanCeilingKg, ffmiCeilingKg,
  type NutritionPhaseKey, type ProteinKey,
  type MuscleProjection, type StandardLift, type ExperienceKey,
} from "@/lib/workout/projection";
import { MUSCLES } from "@/lib/workout/exercises-meta";
import { SKILL_TREES } from "@/lib/workout/calisthenics";

// goals in priority order (first = primary identity) + the inputs that actually
// set rates: stated training experience, real weekly frequency, focus parts.
type Target = {
  goals: string[];
  emphasis: Record<string, number>;
  experience?: ExperienceKey;
  sessionsPerWeek?: number;
  focus?: string[];
  nutrition?: NutritionPhaseKey;
  protein?: ProteinKey;
  returning?: boolean;
  wristCm?: number;
  ankleCm?: number;
};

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
  if (m >= 300) return "25y+"; // simulation cap region — honest "not at this pattern"
  if (m < 1) return "<1 mo";
  if (m < 24) return `${m} mo`;
  return `${Math.floor(m / 12)}y ${m % 12 ? `${m % 12}mo` : ""}`.trim();
}

export default function PeakPage() {
  const [target, setTarget] = useState<Target | null>(null);
  const [draft, setDraft] = useState<string[]>([]); // goal keys in pick order
  const [step, setStep] = useState(0); // onboarding wizard position
  const [draftExp, setDraftExp] = useState<ExperienceKey | null>(null);
  const [draftFreq, setDraftFreq] = useState<number | null>(null);
  const [draftFocus, setDraftFocus] = useState<string[]>([]);
  const [draftNutrition, setDraftNutrition] = useState<NutritionPhaseKey | null>(null);
  const [draftProtein, setDraftProtein] = useState<ProteinKey | null>(null);
  const [draftReturning, setDraftReturning] = useState(false);
  const [projections, setProjections] = useState<MuscleProjection[] | null>(null);
  const [leanGain, setLeanGain] = useState<number | null>(null);
  const [trainingMonths, setTrainingMonths] = useState(0);
  const [evidenceMo, setEvidenceMo] = useState(0);
  const [liftE1, setLiftE1] = useState<Partial<Record<StandardLift, number>>>({});
  const [liftGrowthMap, setLiftGrowthMap] = useState<Partial<Record<StandardLift, number>>>({});
  const [sexKey, setSexKey] = useState<"m" | "f">("m");
  const [skillPos, setSkillPos] = useState<Record<string, { stepIndex: number; totalSteps: number; verdict: string; reason: string }>>({});
  const [bw, setBw] = useState(0);
  const [bodyfatPct, setBodyfatPct] = useState<number | null>(null);
  const [heightCm, setHeightCm] = useState<number | null>(null);
  const [wristIn, setWristIn] = useState("");
  const [ankleIn, setAnkleIn] = useState("");
  const [frameOpen, setFrameOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [editingGoals, setEditingGoals] = useState(false);
  const [missingBody, setMissingBody] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const [expandRegions, setExpandRegions] = useState<Set<string>>(new Set(["Upper body"]));
  const [overallBefore, setOverallBefore] = useState<number | null>(null);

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
    const t: Target = {
      goals,
      emphasis: target?.emphasis ?? {},
      experience: draftExp ?? target?.experience,
      sessionsPerWeek: draftFreq ?? target?.sessionsPerWeek,
      focus: draftFocus.length ? draftFocus : target?.focus,
      nutrition: draftNutrition ?? target?.nutrition,
      protein: draftProtein ?? target?.protein,
      returning: draftReturning || target?.returning,
      wristCm: target?.wristCm,
      ankleCm: target?.ankleCm,
    };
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
      setSexKey(sexKey);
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
        if (goals.length) {
          setTarget({
            goals,
            emphasis: pt.emphasis ?? {},
            experience: typeof pt.experience === "string" ? pt.experience : undefined,
            sessionsPerWeek: typeof pt.sessionsPerWeek === "number" ? pt.sessionsPerWeek : undefined,
            focus: Array.isArray(pt.focus) ? pt.focus : undefined,
          });
          if (typeof pt.experience === "string") setDraftExp(pt.experience as ExperienceKey);
          if (typeof pt.sessionsPerWeek === "number") setDraftFreq(pt.sessionsPerWeek);
          if (Array.isArray(pt.focus)) setDraftFocus(pt.focus);
          if (typeof pt.nutrition === "string") setDraftNutrition(pt.nutrition as NutritionPhaseKey);
          if (typeof pt.protein === "string") setDraftProtein(pt.protein as ProteinKey);
          if (pt.returning === true) setDraftReturning(true);
          if (typeof pt.wristCm === "number") setWristIn(String(pt.wristCm));
          if (typeof pt.ankleCm === "number") setAnkleIn(String(pt.ankleCm));
        }
      }

      // Training age + per-lift resolution — the shared lift summary is the
      // single home for this chain (real > ratio-estimated), also used by the
      // strength profile and the unified profile card.
      const liftGrowth: Partial<Record<StandardLift, number>> = {};
      const rows = (d?.progress ?? []) as import("@/lib/workout/liftSummary").ProgressRow[];
      const { resolveLift, trainingMonths: ageOf } = await import("@/lib/workout/liftSummary");
      const inferredMonths = rows.length ? ageOf(rows) : 1;
      const stated = prefs?.physiqueTarget?.experience as string | undefined;
      const statedMonths = EXPERIENCE_LEVELS.find((e) => e.key === stated)?.months;
      // The questionnaire answer wins — log length misses years trained before
      // the first session in this app, which is most users.
      const ageMonths = statedMonths ?? inferredMonths;
      setTrainingMonths(ageMonths);
      setEvidenceMo(inferredMonths);

      const liftFrac: Partial<Record<StandardLift, number>> = {};
      const liftLastAt: Partial<Record<StandardLift, number>> = {};
      const e1s: Partial<Record<StandardLift, number>> = {};
      if (bwKg > 0 && rows.length) {
        for (const lift of ["bench", "squat", "deadlift", "ohp", "row"] as StandardLift[]) {
          const res = resolveLift(lift, rows);
          if (res) {
            liftFrac[lift] = fractionOfAdvanced(lift, res.e1, bwKg, sexKey);
            e1s[lift] = res.e1;
            if (res.monthlyGrowth != null) liftGrowth[lift] = res.monthlyGrowth;
            // Staleness only for direct matches — ratio estimates already
            // decay internally inside estimateStandardE1.
            if (res.kind === "real" && res.lastAt) liftLastAt[lift] = res.lastAt;
          }
        }
      }
      setLiftE1(e1s);
      setLiftGrowthMap(liftGrowth);
      // Measured adherence — real sessions/week replaces the population guess.
      const sess = (d?.totalSessions ?? 0) as number;
      const spwMeasured = inferredMonths >= 1 && sess > 0
        ? Math.min(7, sess / Math.max(4.33, inferredMonths * 4.33))
        : undefined;
      // Skill-tree positions — milestone checkoffs read the highest step the
      // user has logged per tree (absent tree = not started = not done).
      const pos: Record<string, { stepIndex: number; totalSteps: number; verdict: string; reason: string }> = {};
      for (const sp of (d?.skillProgress ?? []) as { treeKey: string; stepIndex: number; totalSteps: number; verdict: string; reason: string }[]) {
        pos[sp.treeKey] = { stepIndex: sp.stepIndex, totalSteps: sp.totalSteps, verdict: sp.verdict, reason: sp.reason };
      }
      setSkillPos(pos);
      // Per-muscle weekly volume vs RP landmarks — the input that stops the
      // countdown from pretending untrained muscles grow at full speed.
      const vol: Record<string, { effSets: number; mev: number; mrv: number }> = {};
      for (const m of (d?.muscles ?? []) as { muscle: string; avgSetsWeek?: number; effSetsWeek?: number; landmark?: [number, number] }[]) {
        // avgSetsWeek (28-day mean) is the stable signal — one skipped week
        // shouldn't stretch a countdown; one big week shouldn't shrink it.
        const eff = m.avgSetsWeek ?? m.effSetsWeek ?? 0;
        vol[m.muscle] = { effSets: eff, mev: m.landmark?.[0] ?? 4, mrv: m.landmark?.[1] ?? 10 };
      }
      // The API only returns muscles the user has trained — absent means ZERO
      // volume, which is exactly what the honesty fix needs. But only once any
      // history exists; a brand-new user stays "unknown" rather than despair.
      if (rows.length || (d?.totalSessions ?? 0) > 0) {
        for (const key of MUSCLES.map((m) => m.key as string)) {
          if (!vol[key]) {
            const lm = VOLUME_LANDMARKS[key] ?? [4, 10];
            vol[key] = { effSets: 0, mev: lm[0], mrv: lm[1] };
          }
        }
      }
      setLeanGain(remainingLeanGainKg(ageMonths, sexKey));

      const muscles = MUSCLES.map((m) => m.key as string).filter((k) => k !== "abs" && k !== "fingers" && k !== "hip_flexors" && k !== "tibialis");
      const pt0 = prefs?.physiqueTarget ?? {};
      setBodyfatPct(typeof prefs?.bodyfatPct === "number" && prefs.bodyfatPct > 3 && prefs.bodyfatPct < 60 ? prefs.bodyfatPct : null);
      setHeightCm(typeof prefs?.heightCm === "number" ? prefs.heightCm : null);
      setProjections(projectPhysique({
        liftFrac, liftGrowth, trainingMonths: ageMonths, evidenceMonths: inferredMonths,
        emphasis: {}, muscles, volume: vol, liftLastAt, sessionsPerWeek: spwMeasured,
        nutrition: typeof pt0.nutrition === "string" ? pt0.nutrition : undefined,
        protein: typeof pt0.protein === "string" ? pt0.protein : undefined,
        birthYear: typeof prefs?.birthYear === "number" ? prefs.birthYear : undefined,
        returning: pt0.returning === true,
      }));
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
      const months = simulateMonths(p.currentFrac, tf, p.monthlyGrowth);
      return {
        ...p, targetFrac: tf, monthsToPeak: months,
        monthsLo: months !== null ? Math.max(1, Math.round(months * 0.7)) : null,
        monthsHi: months !== null ? Math.round(months * 1.5) : null,
      };
    });
  }, [projections, target]);

  const overall = live && target ? overallMonths(live, effectiveEmphasis(target)) : live ? overallMonths(live) : null;

  // ── Trajectory: the month-by-month path of overall physique completion.
  // Seeing the curve flatten is what makes the projection believable — a bare
  // number reads as arbitrary, a curve reads as physics. 24-month window.
  const trajectory = useMemo(() => {
    if (!live || !target) return null;
    const eff = effectiveEmphasis(target);
    const MONTHS = 24;
    // per-muscle simulated paths, then emphasis-weighted mean per month
    const paths = live.map((p) => ({
      w: eff[p.muscle] ?? 1,
      path: simulateTrajectory(p.currentFrac, p.targetFrac, p.monthlyGrowth, MONTHS),
    }));
    const wSum = paths.reduce((a, b) => a + b.w, 0) || 1;
    const curve: number[] = [];
    for (let m = 0; m <= MONTHS; m++) {
      curve.push(paths.reduce((acc, pp) => acc + pp.path[m] * pp.w, 0) / wSum);
    }
    const now = curve[0];
    // visible-change threshold: ~8 points of overall completion is the honest
    // "people notice" delta — a novice gains it in months, advanced in a year+
    const visIdx = curve.findIndex((v) => v >= now + 0.08);
    return {
      curve,
      now,
      at6: curve[6], at12: curve[12], at24: curve[24],
      visibleMonths: visIdx > 0 ? visIdx : null,
    };
  }, [live, target]);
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
              className="sk-card relative block w-full rounded-xl border p-4 text-left transition-colors hover:bg-[var(--color-paper-2)] disabled:opacity-40"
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
        {editingGoals && (
          <button type="button"
            disabled={sel.length === 0 || saving}
            onClick={() => onCommit(sel)}
            className="w-full rounded-xl py-3 text-sm font-semibold disabled:opacity-40"
            style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
            {saving ? "Saving…" : "Save goals"}
          </button>
        )}
      </div>
    );
  };

  // ── First run: the stepped questionnaire. Every answer changes the math —
  // no decorative questions. experience sets the base rate, frequency anchors
  // feasibility, goals shape targets, focus parts concentrate emphasis. ──
  if (!target) {
    const STEPS = ["experience", "frequency", "nutrition", "goals", "focus"] as const;
    const cur = STEPS[Math.min(step, 4)];
    const canNext =
      cur === "experience" ? draftExp !== null :
      cur === "frequency" ? draftFreq !== null :
      cur === "nutrition" ? draftNutrition !== null && draftProtein !== null :
      cur === "goals" ? draft.length > 0 :
      true;
    const last = cur === "focus";
    const next = () => {
      if (!canNext) return;
      if (last) commitGoals(draft);
      else setStep((v) => v + 1);
    };
    const card = (active: boolean) => ({
      borderColor: active ? "var(--color-ink)" : "var(--color-paper-3)",
      borderWidth: active ? 2 : 1,
    }) as const;
    return (
      <div className="mx-auto max-w-2xl px-4 py-6">
        <Link href="/workout" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>← Workout</Link>
        <h1 className="sk-title sk-art-trophy mt-3 text-2xl font-semibold" style={{ color: "var(--color-ink)" }}>Define your peak physique</h1>
        <div className="mt-3 flex gap-1.5">
          {STEPS.map((st, i) => (
            <span key={st} className="h-1 flex-1 rounded-full"
              style={{ backgroundColor: i <= step ? "var(--color-ink)" : "var(--color-paper-2)" }} />
          ))}
        </div>

        {cur === "experience" && (
          <div className="mt-5">
            <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>How long have you been training seriously?</h2>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              This sets your monthly progress rate — it matters more than anything else here.
              Count all consistent training, even before this app.
            </p>
            <div className="mt-3 space-y-2">
              {EXPERIENCE_LEVELS.map((e) => (
                <button key={e.key} type="button" onClick={() => setDraftExp(e.key)}
                  className="block w-full rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--color-paper-2)]"
                  style={card(draftExp === e.key)}>
                  <span className="block text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{e.label}</span>
                  <span className="mt-0.5 block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{e.hint}</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setDraftReturning((v) => !v)}
              className="mt-3 flex w-full items-center gap-2.5 rounded-xl border p-3 text-left transition-colors hover:bg-[var(--color-paper-2)]"
              style={card(draftReturning)}>
              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]"
                style={{ borderColor: "var(--color-ink)", backgroundColor: draftReturning ? "var(--color-ink)" : "transparent", color: "var(--color-paper)" }}>
                {draftReturning ? "✓" : ""}
              </span>
              <span>
                <span className="block text-sm font-medium" style={{ color: "var(--color-ink)" }}>I&apos;m returning after a long break</span>
                <span className="block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  Muscle memory is real — regaining what you had is much faster than building it
                </span>
              </span>
            </button>
          </div>
        )}

        {cur === "frequency" && (
          <div className="mt-5">
            <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>How many days a week do you actually train?</h2>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Honestly — the realistic number, not the plan. This anchors how much
              volume your goals can realistically fit.
            </p>
            <div className="mt-3 grid grid-cols-4 gap-2">
              {[2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setDraftFreq(n)}
                  className="rounded-xl border py-4 text-center transition-colors hover:bg-[var(--color-paper-2)]"
                  style={card(draftFreq === n)}>
                  <span className="block text-xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{n}{n === 5 ? "+" : ""}</span>
                  <span className="block text-[10px]" style={{ color: "var(--color-ink-muted)" }}>days</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {cur === "nutrition" && (
          <div className="mt-5">
            <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>How are you eating?</h2>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Muscle is built in the kitchen as much as the gym — a deficit nearly halts
              growth once you&apos;re past the novice stage.
            </p>
            <div className="mt-3 space-y-2">
              {NUTRITION_PHASES.map((n) => (
                <button key={n.key} type="button" onClick={() => setDraftNutrition(n.key)}
                  className="block w-full rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--color-paper-2)]"
                  style={card(draftNutrition === n.key)}>
                  <span className="block text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{n.label}</span>
                  <span className="mt-0.5 block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{n.hint}</span>
                </button>
              ))}
            </div>
            <h3 className="mt-5 text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Do you hit your protein target?</h3>
            <div className="mt-2 space-y-2">
              {PROTEIN_LEVELS.map((pl) => (
                <button key={pl.key} type="button" onClick={() => setDraftProtein(pl.key)}
                  className="block w-full rounded-xl border p-3 text-left transition-colors hover:bg-[var(--color-paper-2)]"
                  style={card(draftProtein === pl.key)}>
                  <span className="block text-sm font-medium" style={{ color: "var(--color-ink)" }}>{pl.label}</span>
                  <span className="block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{pl.hint}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {cur === "goals" && (
          <div className="mt-5">
            <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>What are you building toward?</h2>
            {goalPicker(() => undefined)}
          </div>
        )}

        {cur === "focus" && (
          <div className="mt-5">
            <h2 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>Which body parts matter most to you?</h2>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Pick up to 3 — these get extra emphasis in your targets. Skip if everything
              matters equally.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {FOCUS_PARTS.map((f) => {
                const on = draftFocus.includes(f.key);
                const full = !on && draftFocus.length >= 3;
                return (
                  <button key={f.key} type="button" disabled={full}
                    onClick={() => setDraftFocus((d) => on ? d.filter((k) => k !== f.key) : [...d, f.key])}
                    className="rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--color-paper-2)] disabled:opacity-40"
                    style={card(on)}>
                    <span className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{f.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-5 flex gap-2">
          {step > 0 && (
            <button type="button" onClick={() => setStep((v) => v - 1)}
              className="rounded-xl border px-4 py-3 text-sm"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
              Back
            </button>
          )}
          <button type="button" disabled={!canNext || saving} onClick={next}
            className="flex-1 rounded-xl py-3 text-sm font-semibold disabled:opacity-40"
            style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
            {saving ? "Saving…" : last ? "Build my projection" : "Continue"}
          </button>
        </div>
      </div>
    );
  }

  // ── Step 2: the projection dashboard ──
  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <Link href="/workout" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>← Workout</Link>

      {/* Countdown headline */}
      <div className="sk-card mt-4 rounded-xl border p-5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--color-ink-muted)" }}>
            Peak physique
          </p>
          <button type="button" onClick={() => {
            if (!editingGoals) { setDraft(target.goals); setOverallBefore(overall); }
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
        {overall !== null ? (() => {
          const eff = effectiveEmphasis(target);
          const binding = [...(live ?? [])]
            .filter((p) => (eff[p.muscle] ?? 1) > 1.02 || p.volumeZone === undefined || p.volumeZone === "low" || p.volumeZone === "optimal" || p.volumeZone === "over")
            .sort((a, b) => (b.monthsToPeak ?? -1) - (a.monthsToPeak ?? -1))[0];
          const capped = overall >= 300;
          return (
            <>
              <p className="mt-2 text-4xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
                {capped ? "not on this path" : `${fmtMonths(Math.max(1, Math.round(overall * 0.7)))}–${fmtMonths(Math.round(overall * 1.5))}`}
              </p>
              <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
                {capped
                  ? "at the current pattern your peak is decades out — the projection is real, but the pace isn't. The fix is volume, shown below."
                  : <>
                      at your current training pattern — midpoint around{" "}
                      <b style={{ color: "var(--color-ink)" }}>{targetDate?.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b>.
                      The range is honest: consistency, sleep and food decide where you land in it.
                    </>}
                {binding && <>{" Paced by "}<b style={{ color: "var(--color-ink)" }}>{binding.muscle.replace(/_/g, " ")}</b>{binding.monthsToPeak !== null ? ` — ${fmtMonths(binding.monthsToPeak)}` : " — there"}.</>}
                {trainingMonths < 6 && " Your rates are novice-fast right now and will slow as you advance."}
                {overallBefore !== null && !editingGoals && Math.abs(overall - overallBefore) >= 1 && (
                  <>{" "}<b style={{ color: "var(--color-accent)" }}>
                    Goal edit re-scoped the path: {overall > overallBefore
                      ? `~${fmtMonths(Math.round(overall - overallBefore))} further out`
                      : `~${fmtMonths(Math.round(overallBefore - overall))} closer`}.</b>
                  </>
                )}
              </p>
            </>
          );
        })() : (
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
        {(() => {
          // Confidence is a data-quality statement, not false precision —
          // Symmetric Strength's own honesty rule: a missing lift is no
          // evidence, not a zero. Show what the number is built on.
          const coverage = Object.keys(liftE1).length;
          const conf = coverage >= 4 && evidenceMo >= 4 ? "high"
            : coverage >= 2 || evidenceMo >= 2 ? "moderate" : "low";
          return (
            <p className="mt-3 text-[10px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              projection confidence: <b style={{ color: "var(--color-ink)" }}>{conf}</b>
              {" — "}{coverage}/5 key lifts measured{evidenceMo > 0 ? `, ${evidenceMo} mo of logs` : ""}
              {conf !== "high" && ". Log more lifts and weeks to sharpen the range."}
            </p>
          );
        })()}
      </div>

      {/* Trajectory — the shape of the next two years, not just the endpoint */}
      {!editingGoals && trajectory && trajectory.now < 0.98 && (
        <div className="sk-card mt-4 rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>The path, month by month</h2>
            <span className="text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
              {Math.round(trajectory.now * 100)}% there
            </span>
          </div>
          <svg viewBox="0 0 300 80" className="mt-2 w-full" style={{ display: "block" }} aria-hidden="true">
            {/* gridlines at 25/50/75% */}
            {[0.25, 0.5, 0.75].map((g) => (
              <line key={g} x1="0" x2="300" y1={72 - g * 64} y2={72 - g * 64}
                stroke="var(--color-paper-2)" strokeWidth="1" />
            ))}
            <polyline
              fill="none"
              stroke="var(--color-ink)"
              strokeWidth="2"
              strokeLinejoin="round"
              points={trajectory.curve.map((v, i) => `${(i / 24) * 300},${72 - Math.min(v, 1) * 64}`).join(" ")}
            />
            {/* checkpoint dots at 6/12/24 months */}
            {[6, 12, 24].map((m) => (
              <circle key={m} cx={(m / 24) * 300} cy={72 - Math.min(trajectory.curve[m], 1) * 64}
                r="2.5" fill="var(--color-accent)" />
            ))}
          </svg>
          <div className="mt-1 flex justify-between text-[9px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
            <span>now</span><span>6 mo · {Math.round(trajectory.at6 * 100)}%</span>
            <span>1 y · {Math.round(trajectory.at12 * 100)}%</span><span>2 y · {Math.round(trajectory.at24 * 100)}%</span>
          </div>
          {trajectory.visibleMonths !== null && (
            <p className="mt-2.5 border-t pt-2.5 text-xs leading-relaxed" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
              Visible difference — the point where people who know you start commenting —
              in about <b style={{ color: "var(--color-ink)" }}>{fmtMonths(trajectory.visibleMonths)}</b> at
              your current pattern. The curve flattens because it must: adaptation is
              logarithmic, and the last 10% costs more than the first 90%.
            </p>
          )}
        </div>
      )}

      {/* Frame ceiling — the skeletal reality anchor. Optional: without wrist/
          ankle the generic McDonald budget is all we know; with them the
          ceiling personalizes. */}
      {!editingGoals && heightCm && (
        <div className="sk-card mt-4 rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
          <button type="button" onClick={() => setFrameOpen((v) => !v)}
            className="flex w-full items-center justify-between text-left">
            <div>
              <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Your frame&apos;s natural ceiling</h2>
              {!frameOpen && (
                <p className="mt-0.5 text-[11px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                  ~{berkhanCeilingKg(heightCm, sexKey)}–{ffmiCeilingKg(heightCm, sexKey)} kg lean mass (height-only estimate)
                </p>
              )}
            </div>
            <span className="shrink-0 text-xs" style={{ color: "var(--color-ink-muted)" }}>{frameOpen ? "−" : "+"}</span>
          </button>
          {frameOpen && (
            <div className="mt-2">
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                Three independent estimates of maximum lean mass — their spread is
                the honest answer. Berkhan (height alone): <b style={{ color: "var(--color-ink)" }}>~{berkhanCeilingKg(heightCm, sexKey)} kg</b> ·
                FFMI-25, the observed drug-free ceiling (Kouri 1995): <b style={{ color: "var(--color-ink)" }}>~{ffmiCeilingKg(heightCm, sexKey)} kg</b>.
                Casey Butt&apos;s formula sharpens it with your frame — derived from ~300 drug-free
                champions: skeleton size bounds how much muscle you can ever carry. Measure wrist
                below the bony lump, ankle at its smallest point.
              </p>
              <div className="mt-2.5 flex gap-2">
                <label className="flex-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  Wrist cm
                  <input inputMode="decimal" value={wristIn} onChange={(e) => setWristIn(e.target.value)}
                    className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm tabular-nums"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper)" }} />
                </label>
                <label className="flex-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  Ankle cm
                  <input inputMode="decimal" value={ankleIn} onChange={(e) => setAnkleIn(e.target.value)}
                    className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm tabular-nums"
                    style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper)" }} />
                </label>
                <button type="button"
                  disabled={saving || !(parseFloat(wristIn) > 10 && parseFloat(ankleIn) > 15)}
                  onClick={() => {
                    const t: Target = { ...target, wristCm: parseFloat(wristIn), ankleCm: parseFloat(ankleIn) };
                    setTarget(t);
                    void persist(t);
                  }}
                  className="self-end rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
                  Save
                </button>
              </div>
              {target.wristCm != null && target.ankleCm != null && (() => {
                const bf = bodyfatPct ?? 10;
                const ceiling = caseyButtCeilingKg(heightCm, target.wristCm, target.ankleCm, bf, sexKey);
                const realistic = Math.round(ceiling * 0.95 * 10) / 10;
                const leanNow = bw > 0 ? Math.round(bw * (1 - (bodyfatPct ?? 15) / 100) * 10) / 10 : null;
                return (
                  <div className="mt-3 border-t pt-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
                    <p className="text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                      Casey Butt (frame-adjusted):{" "}
                      <b style={{ color: "var(--color-ink)" }}>~{ceiling} kg</b> at {bodyfatPct ?? 10}% body fat
                      (realistically achievable: ~{realistic} kg) — the third estimate.
                      {leanGain !== null && leanGain > 0 && (
                        <> The career budget model says you have <b style={{ color: "var(--color-ink)" }}>~{leanGain} kg</b> of
                        growth left — where the two disagree, the smaller number is the truth.</>
                      )}
                      {leanNow !== null && (
                        <> Your current lean mass is roughly {leanNow} kg{bodyfatPct === null ? " (assuming ~15% bf — set body fat in your profile to sharpen this)" : ""}.</>
                      )}
                    </p>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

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
                // Milestone ETA — compounding at the lift's measured monthly
                // growth (months = ln(t/c) / ln(1+g)). No measured trend →
                // honest "no trend" rather than a population guess.
                const g = mst.lift ? liftGrowthMap[mst.lift] : undefined;
                const eta = !done && current && targetKg && current > 0
                  ? (g !== undefined && g > 0.002
                      ? Math.ceil(Math.log(targetKg / current) / Math.log(1 + g))
                      : null)
                  : undefined;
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
                      <span className="shrink-0 text-right text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        {Math.round(current)}/{Math.round(targetKg)}kg
                        {eta !== undefined && (
                          <span className="block">
                            {eta === null ? "no trend" : `≈${fmtMonths(eta)} at your rate`}
                          </span>
                        )}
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

      {/* Reality check — the section that turns fortune-telling into coaching:
          goal-critical muscles compared against the volume you ACTUALLY do. */}
      {!editingGoals && live && (() => {
        const eff = effectiveEmphasis(target);
        const critical = live.filter((p) =>
          (eff[p.muscle] ?? 1) >= 1.15 &&
          p.monthsToPeak !== null &&
          (p.volumeZone === "none" || p.volumeZone === "low" || p.stalled === true)
        );
        // dedupe muscles sharing one fix (same proxy region noise) — show top 4 worst
        const worst = critical.sort((a, b) => (a.effSetsWeek ?? 0) - (b.effSetsWeek ?? 0)).slice(0, 4);
        if (!worst.length) return null;
        return (
          <div className="sk-card mt-6 rounded-xl border p-4" style={{ borderColor: "var(--color-accent)", backgroundColor: "var(--color-paper)" }}>
            <h2 className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Reality check</h2>
            <p className="mt-1 text-[11px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              These muscles are central to your goals but your current week doesn&apos;t
              give them the volume to grow at the rate the countdown assumes. Fix the
              volume and the timeline shortens — this is the highest-leverage change you can make.
            </p>
            <div className="mt-2.5 space-y-2">
              {worst.map((p) => {
                const mev = p.landmark?.[0] ?? 4;
                const need = Math.max(1, Math.ceil(mev - (p.effSetsWeek ?? 0)));
                const potential = simulateMonths(p.currentFrac, p.targetFrac, p.potentialGrowth);
                const saved = p.monthsToPeak !== null && potential !== null ? p.monthsToPeak - potential : 0;
                return (
                  <div key={p.muscle} className="flex items-center justify-between gap-2 text-xs">
                    <span style={{ color: "var(--color-ink)" }}>
                      <b>{muscleLabel(p.muscle)}</b>
                      <span style={{ color: "var(--color-ink-muted)" }}>
                        {p.stalled && p.volumeZone !== "none" && p.volumeZone !== "low"
                          ? " — progress flat for months: change exercise, rep range or add a set"
                          : ` — ${(p.effSetsWeek ?? 0).toFixed(0)} sets/wk, needs ~${mev}+`}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] font-medium" style={{ color: "var(--color-accent)" }}>
                      {p.stalled && p.volumeZone !== "none" && p.volumeZone !== "low"
                        ? "change stimulus"
                        : `+${need} sets/wk${saved > 2 ? ` · saves ~${fmtMonths(saved)}` : ""}`}
                    </span>
                  </div>
                );
              })}
            </div>
            {target.sessionsPerWeek != null && target.sessionsPerWeek <= 3 && (
              <p className="mt-3 border-t pt-2.5 text-[11px] leading-relaxed" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
                At {target.sessionsPerWeek} sessions/week, fitting everything is tight — compound
                lifts that hit several of these at once are your highest-yield moves.
              </p>
            )}
          </div>
        );
      })()}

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
                          : <>{fmtMonths(p.monthsToPeak)}
                              {(p.volumeZone === "none" || p.volumeZone === "low") && (
                                <span className="ml-1 text-[9px] font-semibold uppercase" style={{ color: "var(--color-accent)" }}>
                                  {p.volumeZone === "none" ? "untrained" : "low vol"}
                                </span>
                              )}
                              {p.stalled && (
                                <span className="ml-1 text-[9px] font-semibold uppercase" style={{ color: "var(--color-accent)" }}>
                                  stalled
                                </span>
                              )}
                              {p.staleWeeks != null && (
                                <span className="ml-1 text-[9px] uppercase" style={{ color: "var(--color-ink-muted)" }}>
                                  {p.staleWeeks}w old data
                                </span>
                              )}
                            </>}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: pct >= 97 ? "var(--color-accent)" : "var(--color-ink)", opacity: pct >= 97 ? 1 : 0.55 }} />
                      </div>
                      {/* this muscle's own 24-month flattening curve */}
                      <svg viewBox="0 0 48 12" className="h-3 w-12 shrink-0" aria-hidden="true">
                        <polyline fill="none" stroke="var(--color-ink)" strokeWidth="1.2" opacity="0.5"
                          points={simulateTrajectory(p.currentFrac, p.targetFrac, p.monthlyGrowth, 24)
                            .map((v, i) => `${(i / 24) * 48},${11 - Math.min(v, 1) * 10}`).join(" ")} />
                      </svg>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                      <span>{Math.round(p.currentFrac * 100)}% of standard → target {Math.round(p.targetFrac * 100)}%</span>
                      <span>
                        +{(p.monthlyGrowth * 100).toFixed(1)}%/mo
                        {p.volumeZone !== "unknown" && p.monthlyGrowth < p.potentialGrowth - 0.001 && (
                          <span style={{ color: "var(--color-accent)" }}> (of {(p.potentialGrowth * 100).toFixed(1)} possible)</span>
                        )}
                      </span>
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
        (weights 1 / 0.7 / 0.5), focus parts add emphasis. Strength is the measurable proxy
        for muscle size in natural lifters; your logged lifts set current levels, your own
        progression slope sets the potential monthly gain — then reality adjusts it: a muscle
        only grows at the rate your actual weekly volume (vs research-backed set landmarks)
        can support. Untrained muscles count down slowly, as they should. Growth decays as
        you approach each target; ranges are ±uncertainty, not promises.
      </p>
    </div>
  );
}
