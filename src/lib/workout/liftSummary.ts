// Shared standard-lift resolution — the single home for "what is this user's
// squat/bench/deadlift/ohp/row e1RM right now". Consumed by the strength
// profile, the peak projection, and the unified profile strength card.
//
// Resolution chain per lift, best evidence first:
//   1. real  — a directly logged standard variation (exact slug match)
//   2. est   — inverse-estimated from logged variants through the studied
//              ratio matrix (dumbbell/machine/smith work → barbell equivalent),
//              with recency decay
//   3. null  — nothing logged; the consumer decides whether to population-fill
import { estimateStandardE1 } from "./ratios";
import { LIFT_SLUGS } from "./standards";

export interface ProgressRow {
  slug: string;
  bestE1?: number;
  comparisonE1?: number;
  gainPct?: number | null;
  growthForecast?: { monthlyE1rmChangePct?: number | null };
  points?: { d?: string; at?: string }[];
}

export interface LiftResolution {
  e1: number;
  kind: "real" | "est";
  /** slug the estimate was derived from (undefined for direct matches) */
  from?: string;
  /** user's own monthly growth fraction for the winning slug, if forecast exists */
  monthlyGrowth?: number;
  /** ms timestamp of the winning slug's most recent logged point, if known */
  lastAt?: number;
}

const latestPoint = (r: ProgressRow | undefined): number | undefined => {
  let t = 0;
  for (const pt of r?.points ?? []) {
    const x = new Date(pt.d ?? pt.at ?? "").getTime();
    if (x > t) t = x;
  }
  return t || undefined;
};

export function resolveLift(
  lift: keyof typeof LIFT_SLUGS,
  rows: ProgressRow[],
): LiftResolution | null {
  const slugs = LIFT_SLUGS[lift] ?? [];
  const bySlug = new Map(rows.map((r) => [r.slug, r]));

  // 1. Direct standard match — comparisonE1 is the bodyweight-aware e1RM.
  let best = 0;
  let bestRow: ProgressRow | undefined;
  for (const s of slugs) {
    const row = bySlug.get(s);
    const e = row?.comparisonE1 ?? row?.bestE1 ?? 0;
    if (e > best) { best = e; bestRow = row; }
  }
  if (best > 0) {
    const g = bestRow?.growthForecast?.monthlyE1rmChangePct;
    return {
      e1: best, kind: "real",
      monthlyGrowth: typeof g === "number" ? Math.max(-0.06, Math.min(g / 100, 0.12)) : undefined,
      lastAt: latestPoint(bestRow),
    };
  }

  // 2. Inverse estimation through the ratio matrix.
  const bestBySlug = new Map<string, number>();
  const lastAt = new Map<string, number>();
  for (const r of rows) {
    const e = r.comparisonE1 ?? r.bestE1 ?? 0;
    if (e > (bestBySlug.get(r.slug) || 0)) bestBySlug.set(r.slug, e);
    for (const pt of r.points ?? []) {
      const t = new Date(pt.d ?? pt.at ?? "").getTime();
      if (t && t > (lastAt.get(r.slug) || 0)) lastAt.set(r.slug, t);
    }
  }
  const est = estimateStandardE1(slugs, bestBySlug, lastAt);
  if (!est || est.e1 <= 0) return null;
  const growRow = bySlug.get(est.from);
  const g = growRow?.growthForecast?.monthlyE1rmChangePct;
  return {
    e1: est.e1, kind: "est", from: est.from,
    monthlyGrowth: typeof g === "number" ? Math.max(-0.06, Math.min(g / 100, 0.12)) : undefined,
    lastAt: lastAt.get(est.from),
  };
}

/** Training age in months from the earliest logged point, floor 1. */
export function trainingMonths(rows: ProgressRow[]): number {
  let earliest = Date.now();
  for (const r of rows) {
    for (const pt of r.points ?? []) {
      const t = new Date(pt.d ?? pt.at ?? "").getTime();
      if (t && t < earliest) earliest = t;
    }
  }
  return Math.max(1, Math.round((Date.now() - earliest) / 2592000000));
}
