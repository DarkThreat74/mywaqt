"use client";

// Compact strength + peak-physique summary for the unified profile page.
// The detail views (/workout/profile, /workout/peak) stay the drill-in —
// this card is the one-glance answer to "how strong am I, and how far
// from the physique I picked".

import { useEffect, useState } from "react";
import Link from "next/link";
import { resolveLift, trainingMonths, type ProgressRow } from "@/lib/workout/liftSummary";
import { thresholdsFor, dotsScore } from "@/lib/workout/standards";
import { projectPhysique, overallMonths, fractionOfAdvanced, mergeGoalEmphasis, ARCHETYPE_TO_GOAL, type StandardLift } from "@/lib/workout/projection";
import { MUSCLES } from "@/lib/workout/exercises-meta";

export default function StrengthSummaryCard() {
  const [data, setData] = useState<{
    total: number; totalEst: boolean; dots: number | null;
    peakMonths: number | null; hasTarget: boolean; sessions: number;
  } | null>(null);
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    void (async () => {
      const [prefsRes, progressRes] = await Promise.all([
        fetch("/api/settings/prefs").catch(() => null),
        fetch("/api/workout/progress").catch(() => null),
      ]);
      const prefs = (await prefsRes?.json().catch(() => null))?.prefs;
      const d = progressRes?.ok ? await progressRes.json() : null;
      const rows = (d?.progress ?? []) as ProgressRow[];
      if (!rows.length) { setEmpty(true); return; }

      const bwKg = prefs?.bodyWeightKg || 0;
      const sexKey = (prefs?.sex === "f" ? "f" : "m") as "m" | "f";
      const lifts = ["squat", "bench", "deadlift"] as const;
      let total = 0;
      let anyEst = false;
      if (bwKg > 0) {
        for (const lift of lifts) {
          const res = resolveLift(lift, rows);
          if (res) {
            total += res.e1;
            if (res.kind === "est") anyEst = true;
          } else {
            // population novice baseline for this body — never a silent zero
            total += thresholdsFor(lift, bwKg, sexKey)[1] || 0;
            anyEst = true;
          }
        }
      }

      // Peak countdown — only when the user has defined a target physique.
      let peakMonths: number | null = null;
      const pt = prefs?.physiqueTarget;
      const goalKeys: string[] = Array.isArray(pt?.goals) ? pt.goals
        : pt?.archetype && ARCHETYPE_TO_GOAL[pt.archetype] ? [ARCHETYPE_TO_GOAL[pt.archetype]] : [];
      const hasTarget = goalKeys.length > 0;
      if (hasTarget && bwKg > 0) {
        const emphasis = { ...mergeGoalEmphasis(goalKeys), ...(pt?.emphasis ?? {}) };
        const liftFrac: Partial<Record<StandardLift, number>> = {};
        const liftGrowth: Partial<Record<StandardLift, number>> = {};
        for (const lift of ["bench", "squat", "deadlift", "ohp", "row"] as StandardLift[]) {
          const res = resolveLift(lift, rows);
          if (res) {
            liftFrac[lift] = fractionOfAdvanced(lift, res.e1, bwKg, sexKey);
            if (res.monthlyGrowth) liftGrowth[lift] = res.monthlyGrowth;
          }
        }
        const muscles = MUSCLES.map((m) => m.key as string).filter((k) => !["abs", "fingers", "hip_flexors", "tibialis"].includes(k));
        peakMonths = overallMonths(projectPhysique({
          liftFrac, liftGrowth, trainingMonths: trainingMonths(rows), emphasis, muscles,
        }));
      }

      setData({
        total: Math.round(total), totalEst: anyEst,
        dots: bwKg > 0 && total > 0 ? dotsScore(total, bwKg, sexKey) : null,
        peakMonths, hasTarget,
        sessions: d?.totalSessions || 0,
      });
    })();
  }, []);

  if (empty) {
    return (
      <div className="mt-8">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>Strength</p>
        <p className="mt-2 text-xs" style={{ color: "var(--color-ink-muted)" }}>
          No lifting logged yet —{" "}
          <Link href="/workout" className="underline" style={{ color: "var(--color-accent)" }}>start a workout</Link>.
        </p>
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="mt-8">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--color-ink-muted)" }}>Strength</p>
      <div className="mt-3 flex divide-x border-y py-3 text-center" style={{ borderColor: "var(--color-paper-3)" }}>
        <div className="flex-1 px-1" style={{ borderColor: "var(--color-paper-3)" }}>
          <p className="text-lg font-bold tabular-nums" style={{ color: "var(--color-ink)" }}>
            {data.total > 0 ? data.total : "—"}{data.totalEst && data.total > 0 && <span className="text-[9px] font-normal" style={{ color: "var(--color-ink-muted)" }}> est.</span>}
          </p>
          <p className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.12em]" style={{ color: "var(--color-ink-muted)" }}>big-3 kg</p>
        </div>
        <div className="flex-1 px-1" style={{ borderColor: "var(--color-paper-3)" }}>
          <p className="text-lg font-bold tabular-nums" style={{ color: "var(--color-ink)" }}>{data.dots ?? "—"}</p>
          <p className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.12em]" style={{ color: "var(--color-ink-muted)" }}>DOTS</p>
        </div>
        <div className="flex-1 px-1" style={{ borderColor: "var(--color-paper-3)" }}>
          <p className="text-lg font-bold tabular-nums" style={{ color: "var(--color-ink)" }}>
            {data.peakMonths !== null
              ? data.peakMonths < 24 ? `${data.peakMonths}mo` : `${Math.floor(data.peakMonths / 12)}y${data.peakMonths % 12 ? ` ${data.peakMonths % 12}mo` : ""}`
              : data.hasTarget ? "there" : "—"}
          </p>
          <p className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.12em]" style={{ color: "var(--color-ink-muted)" }}>to peak</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-center gap-4 text-xs font-semibold">
        <Link href="/workout/profile" className="transition-colors hover:text-[var(--color-accent)]" style={{ color: "var(--color-ink-soft)" }}>
          Strength detail →
        </Link>
        <Link href="/workout/peak" className="transition-colors hover:text-[var(--color-accent)]" style={{ color: "var(--color-ink-soft)" }}>
          {data.hasTarget ? "Peak projection →" : "Define peak physique →"}
        </Link>
      </div>
    </div>
  );
}
