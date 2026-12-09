"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  PHYSIQUE_ARCHETYPES, projectPhysique, overallMonths, fractionOfAdvanced,
  remainingLeanGainKg, simulateMonths, targetFraction,
  type MuscleProjection, type StandardLift,
} from "@/lib/workout/projection";
import { MUSCLES } from "@/lib/workout/exercises-meta";
import { LIFT_SLUGS } from "@/lib/workout/standards";

type Target = { archetype: string; emphasis: Record<string, number> };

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

export default function PeakPage() {
  const [target, setTarget] = useState<Target | null>(null);
  const [projections, setProjections] = useState<MuscleProjection[] | null>(null);
  const [leanGain, setLeanGain] = useState<number | null>(null);
  const [trainingMonths, setTrainingMonths] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [customizing, setCustomizing] = useState(false);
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

  const choose = (archKey: string) => {
    const arch = PHYSIQUE_ARCHETYPES.find((a) => a.key === archKey);
    const t: Target = { archetype: archKey, emphasis: { ...(arch?.emphasis ?? {}) } };
    setTarget(t);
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
      if (!(bwKg > 0)) setMissingBody(true);

      if (prefs?.physiqueTarget?.archetype) {
        const arch = PHYSIQUE_ARCHETYPES.find((a) => a.key === prefs.physiqueTarget.archetype);
        setTarget({
          archetype: prefs.physiqueTarget.archetype,
          emphasis: { ...(arch?.emphasis ?? {}), ...(prefs.physiqueTarget.emphasis ?? {}) },
        });
      }

      // Training age: span of logged history, floor at 1 month.
      let ageMonths = 1;
      const bestBySlug = new Map<string, number>();
      const liftGrowth: Partial<Record<StandardLift, number>> = {};
      const growthBySlug = new Map<string, number>();
      if (d?.progress?.length) {
        let earliest = Date.now();
        for (const row of d.progress as { slug: string; bestE1?: number; comparisonE1?: number; growthForecast?: { monthlyE1rmChangePct?: number | null }; points?: { d?: string; at?: string }[] }[]) {
          const e = row.comparisonE1 || row.bestE1 || 0;
          if (e > (bestBySlug.get(row.slug) || 0)) bestBySlug.set(row.slug, e);
          const g = row.growthForecast?.monthlyE1rmChangePct;
          if (typeof g === "number" && g > 0) growthBySlug.set(row.slug, g / 100);
          for (const pt of row.points ?? []) {
            const t = new Date(pt.d ?? pt.at ?? "").getTime();
            if (t && t < earliest) earliest = t;
          }
        }
        ageMonths = Math.max(1, Math.round((Date.now() - earliest) / 2592000000));
      }
      setTrainingMonths(ageMonths);

      // Per-lift fraction of advanced + growth rate (best matching slug wins).
      const liftFrac: Partial<Record<StandardLift, number>> = {};
      if (bwKg > 0) {
        for (const lift of ["bench", "squat", "deadlift", "ohp", "row"] as StandardLift[]) {
          const slugs = LIFT_SLUGS[lift] ?? [];
          let best = 0;
          let bestGrowth: number | undefined;
          for (const s of slugs) {
            const e = bestBySlug.get(s) ?? 0;
            if (e > best) { best = e; bestGrowth = growthBySlug.get(s); }
          }
          // variant coverage: any logged slug in the same lift family counts at
          // 75% carryover when the standard itself is missing (est., honest).
          if (!best) {
            for (const [s, e] of bestBySlug) {
              if (e > best && slugs.some((base) => s.startsWith(base.split("-")[0]))) {
                best = e * 0.75;
                bestGrowth = growthBySlug.get(s);
              }
            }
          }
          if (best > 0) {
            liftFrac[lift] = fractionOfAdvanced(lift, best, bwKg, sexKey);
            if (bestGrowth) liftGrowth[lift] = Math.min(bestGrowth, 0.12);
          }
        }
      }
      setLeanGain(remainingLeanGainKg(ageMonths, sexKey));

      const emphasis = {
        ...(PHYSIQUE_ARCHETYPES.find((a) => a.key === prefs?.physiqueTarget?.archetype)?.emphasis ?? {}),
        ...(prefs?.physiqueTarget?.emphasis ?? {}),
      };
      const muscles = MUSCLES.map((m) => m.key as string).filter((k) => k !== "abs" && k !== "fingers" && k !== "hip_flexors" && k !== "tibialis");
      setProjections(projectPhysique({ liftFrac, liftGrowth, trainingMonths: ageMonths, emphasis, muscles }));
      setNowMs(Date.now());
      setLoaded(true);
    })();
  }, []);

  // Re-project when emphasis changes (target edits live-update the countdown).
  const live = useMemo(() => {
    if (!projections || !target) return projections;
    return projections.map((p) => {
      const emph = target.emphasis[p.muscle] ?? 1.0;
      const tf = targetFraction(emph);
      return { ...p, targetFrac: tf, monthsToPeak: simulateMonths(p.currentFrac, tf, p.monthlyGrowth) };
    });
  }, [projections, target]);

  const overall = live ? overallMonths(live) : null;
  const targetDate = overall && nowMs ? new Date(nowMs + overall * 2592000000) : null;
  const arch = PHYSIQUE_ARCHETYPES.find((a) => a.key === target?.archetype);

  if (!loaded) {
    return <div className="mx-auto max-w-2xl px-4 py-10 text-sm" style={{ color: "var(--color-ink-muted)" }}>Loading projection…</div>;
  }

  // ── Step 1: define the peak physique (archetype choice) ──
  if (!target) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-6">
        <Link href="/workout" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>← Workout</Link>
        <h1 className="mt-3 text-2xl font-semibold" style={{ color: "var(--color-ink)" }}>Define your peak physique</h1>
        <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          Pick the physique you are building toward. Every muscle gets a target on the natural
          strength curve, scaled by how much that archetype emphasizes it — then the engine
          projects months-to-peak from your own logged progression. You can fine-tune any
          muscle afterwards.
        </p>
        <div className="mt-5 space-y-2.5">
          {PHYSIQUE_ARCHETYPES.map((a) => (
            <button key={a.key} type="button" onClick={() => choose(a.key)}
              className="block w-full rounded-xl border p-4 text-left transition-colors hover:bg-[var(--color-paper-2)]"
              style={{ borderColor: "var(--color-paper-3)" }}>
              <span className="block text-[15px] font-semibold" style={{ color: "var(--color-ink)" }}>{a.label}</span>
              <span className="mt-1 block text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>{a.tagline}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ── Step 2: the projection dashboard ──
  return (
    <div className="mx-auto max-w-2xl px-4 py-6">
      <Link href="/workout" className="text-xs" style={{ color: "var(--color-ink-muted)" }}>← Workout</Link>

      {/* Countdown headline */}
      <div className="mt-4 rounded-xl border p-5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
        <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--color-ink-muted)" }}>
          Peak physique · {arch?.label ?? "custom"}
        </p>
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
                const emph = target.emphasis[p.muscle] ?? 1.0;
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

      {/* Archetype re-pick */}
      <div className="mt-8 border-t pt-5" style={{ borderColor: "var(--color-paper-3)" }}>
        <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>Archetype</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {PHYSIQUE_ARCHETYPES.map((a) => (
            <button key={a.key} type="button" disabled={saving}
              onClick={() => choose(a.key)}
              className="rounded-full border px-3 py-1.5 text-[11px]"
              style={{
                borderColor: target.archetype === a.key ? "var(--color-ink)" : "var(--color-paper-3)",
                color: target.archetype === a.key ? "var(--color-ink)" : "var(--color-ink-muted)",
                fontWeight: target.archetype === a.key ? 600 : 400,
              }}>
              {a.label}
            </button>
          ))}
        </div>
        <p className="mt-4 text-[10px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          How this works: strength is the measurable proxy for muscle size in natural lifters.
          Your logged lifts set the current level per muscle; your own progression slope sets the
          monthly gain (population rates where unlogged, marked est.). Growth decays as you approach
          each target — fast early, grinding near the ceiling. Targets anchor to natural-advanced
          strength standards scaled by your archetype emphasis.
        </p>
      </div>
    </div>
  );
}
