export interface LoadRecommendation {
  kg: number;
  reason: "hold-high-rir" | "small-progress" | "late-fatigue" | "unknown-effort" | "add-reps";
}

// e1RM formula set — Epley is the well-validated linear baseline (LeSuer
// 1997, Mayhew 2008); Brzycki/Lander explode past ~10 reps and are dropped
// there; Lombardi/Wathan/Mayhew stay bounded. High-rep sets are excluded
// by callers beyond 20 reps.
const epley = (w: number, r: number) => w * (1 + r / 30);
const brzycki = (w: number, r: number) => w * 36 / (37 - r);
const lombardi = (w: number, r: number) => w * Math.pow(r, 0.1);
const wathan = (w: number, r: number) => 100 * w / (48.8 + 53.8 * Math.exp(-0.075 * r));
const mayhew = (w: number, r: number) => 100 * w / (52.2 + 41.9 * Math.exp(-0.055 * r));

// Reported RIR carries ~±1 rep of noise even close to failure (Zourdos 2021,
// Halperin 2022) and collapses past ~4 — full credit to 3, half-credit after.
const effectiveRir = (rir: number | null | undefined): number =>
  rir == null ? 0 : Math.min(rir, 3) + 0.5 * Math.min(Math.max(rir - 3, 0), 3);

/** Blended estimate for a logged set: mean of formulas that stay sane at the
 *  effective rep count. Averaging damps single-formula bias (~±5-10% accuracy
 *  ≤10 reps, ~±10-15% at 15-20 — LeSuer/Mayhew error tables). */
export function estimateLoggedE1rm(weightKg: number, reps: number, rir: number | null | undefined): number {
  if (!(weightKg > 0) || !(reps > 0)) return weightKg;
  const n = Math.min(20, reps + effectiveRir(rir));
  if (n <= 1) return weightKg;
  if (n <= 10) return (epley(weightKg, n) + brzycki(weightKg, n) + lombardi(weightKg, n) + wathan(weightKg, n) + mayhew(weightKg, n)) / 5;
  // 11-20: Brzycki/Lander diverge badly (+22-27% error, Mayhew 2008) — bounded
  // formulas only.
  return (epley(weightKg, n) + lombardi(weightKg, n) + wathan(weightKg, n) + mayhew(weightKg, n)) / 4;
}

/** ±1-RIR uncertainty band — RIR self-report is ±1 rep at best, so the true
 *  estimate sits inside this range, not on the point estimate. */
export function estimateLoggedE1rmRange(weightKg: number, reps: number, rir: number | null | undefined): [number, number] {
  if (rir == null) return [estimateLoggedE1rm(weightKg, reps, null), estimateLoggedE1rm(weightKg, reps, null)];
  return [
    estimateLoggedE1rm(weightKg, reps, Math.max(0, rir - 1)),
    estimateLoggedE1rm(weightKg, reps, Math.min(10, rir + 1)),
  ];
}

// One source of truth for next-load guidance. Missing RIR is deliberately
// neutral: it must not be interpreted as failure and cause an aggressive jump.
// Double progression (Hevy/Alpha pattern): reps advance inside the rep range,
// weight only jumps once the top is reached — and the jump rounds to the
// smallest real equipment increment, because a 2.5kg dumbbell step can be
// >10% of a light working weight.
export function recommendLoadKg(
  weightKg: number,
  rir: number | null | undefined,
  position = 0,
  opts?: { reps?: number | null; repRangeTop?: number | null; incrementKg?: number | null },
): LoadRecommendation {
  if (!(weightKg > 0)) return { kg: 0, reason: "unknown-effort" };
  if (rir == null) return { kg: weightKg, reason: "unknown-effort" };
  if (rir >= 3) return { kg: weightKg, reason: "hold-high-rir" };
  if (position >= 2 && rir <= 1) return { kg: weightKg, reason: "late-fatigue" };
  const inc = opts?.incrementKg ?? 2.5;
  const top = opts?.repRangeTop ?? 12;
  const reps = opts?.reps ?? null;
  // Below the rep-range top, the next progression is a rep, not weight.
  // Same when the smallest real increment is a >10% jump (light dumbbells)
  // — a rep is the safer progression either way.
  const jumpPct = inc / weightKg;
  // Below the rep-range top the next progression is ALWAYS a rep — that is
  // the definition of double progression. (The jumpPct conditions previously
  // let heavy-barbell cases jump weight mid-range — a hole in the scheme.)
  if (reps != null && reps < top) {
    return { kg: weightKg, reason: "add-reps" };
  }
  // At the top but the smallest real increment is a >10% jump — a rep range
  // extension is safer than a weight jump the lifter can't absorb.
  if (jumpPct > 0.10) {
    return { kg: weightKg, reason: "add-reps" };
  }
  const raw = weightKg * (rir === 2 ? 1.025 : 1.05);
  // Round to the equipment increment; never recommend a step smaller than
  // what physically exists.
  const rounded = Math.max(weightKg + inc, Math.round(raw / inc) * inc);
  return { kg: rounded, reason: "small-progress" };
}
