// ─── Peak-physique projection engine ────────────────────────────────────────
// Answers the user's question: "if I keep training the way I train, how many
// months until I reach the physique I'm aiming at — per muscle and overall?"
//
// Model honesty notes:
// - Strength is the quantifiable proxy for muscle size (they correlate in
//   natural lifters; size without strength gain doesn't happen).
// - Targets are anchored to the Strength-Level natural standards (advanced
//   tier ≈ years of consistent training, near the practical ceiling for most).
// - Archetype emphasis scales the target per muscle: emphasis 1.0 = balanced,
//   higher = that muscle aims further up the standards curve.
// - Monthly gain comes from the user's own logged e1RM slope when it exists;
//   untrained/unknown muscles fall back to population rates, flagged est.
// - Growth decays as you approach the target (diminishing returns — the
//   well-documented logarithmic adaptation curve), so the simulation is
//   month-by-month rather than linear division.

import { thresholdsFor } from "./standards";

export type StandardLift = "bench" | "squat" | "deadlift" | "ohp" | "row";

// ─── Archetypes: named target physiques with per-muscle emphasis ────────────
// Emphasis scale: 0.5 = deprioritize, 1.0 = balanced development, 2.0 = maximal
// priority. Keys use the app's muscle taxonomy (MUSCLES in exercises-meta).
export interface PhysiqueArchetype {
  key: string;
  label: string;
  tagline: string;
  emphasis: Record<string, number>;
}

export const PHYSIQUE_ARCHETYPES: PhysiqueArchetype[] = [
  {
    key: "aesthetic",
    label: "Aesthetic V-taper",
    tagline: "Wide lats and delts, lean waist, proportional arms — the classic tapered look.",
    emphasis: {
      lats: 1.5, side_delts: 1.4, rear_delts: 1.2, chest: 1.2, upper_chest: 1.3,
      biceps: 1.2, triceps: 1.1, upper_abs: 1.2, lower_abs: 1.2, obliques: 0.8,
      quads: 1.0, hamstrings: 0.9, glutes: 1.0, gastroc: 1.1, soleus: 1.0,
      forearms: 1.0, mid_back: 1.1, upper_traps: 1.0, neck: 0.9,
    },
  },
  {
    key: "athletic",
    label: "Athletic balanced",
    tagline: "Even development everywhere — strong, mobile, nothing lagging.",
    emphasis: {},
  },
  {
    key: "powerlifter",
    label: "Powerlifter mass",
    tagline: "Posterior chain, quads and pressing mass — built around the big three.",
    emphasis: {
      quads: 1.5, glutes: 1.4, hamstrings: 1.4, erectors: 1.4, chest: 1.3,
      front_delts: 1.2, triceps: 1.3, upper_traps: 1.2, mid_back: 1.2,
      lats: 1.1, forearms: 1.2, grip: 1.2, gastroc: 0.9, soleus: 0.9,
      upper_abs: 1.1, lower_abs: 1.1, obliques: 1.1,
    },
  },
  {
    key: "bodybuilder",
    label: "Classic bodybuilder",
    tagline: "Maximum development everywhere — arms, delts and chest emphasized.",
    emphasis: {
      chest: 1.4, upper_chest: 1.4, biceps: 1.5, triceps: 1.5, side_delts: 1.4,
      front_delts: 1.3, rear_delts: 1.3, lats: 1.3, quads: 1.3, hamstrings: 1.2,
      gastroc: 1.4, soleus: 1.3, forearms: 1.3, upper_abs: 1.2, lower_abs: 1.2,
      glutes: 1.1, mid_back: 1.2, upper_traps: 1.2, neck: 1.0,
    },
  },
  {
    key: "calisthenics",
    label: "Calisthenics gymnast",
    tagline: "Back, shoulders and core dominance — the lever-and-planche physique.",
    emphasis: {
      lats: 1.5, rear_delts: 1.3, front_delts: 1.3, upper_abs: 1.4, lower_abs: 1.4,
      obliques: 1.2, triceps: 1.3, biceps: 1.2, forearms: 1.4, grip: 1.4,
      mid_back: 1.3, chest: 1.1, quads: 0.9, hamstrings: 0.9, glutes: 0.9,
      hip_flexors: 1.2, neck: 1.0,
    },
  },
];

// ─── Muscle → standard-lift proxy ───────────────────────────────────────────
// Every muscle's progress is measured through the big standard lift that most
// drives it. Muscles sharing a proxy rise together; archetype emphasis is what
// differentiates their targets.
export const MUSCLE_PROXY: Record<string, StandardLift> = {
  chest: "bench",
  upper_chest: "bench",
  lower_chest: "bench",
  lats: "row",
  mid_back: "row",
  rear_delts: "row",
  upper_traps: "deadlift",
  lower_traps: "row",
  erectors: "deadlift",
  front_delts: "ohp",
  side_delts: "ohp",
  biceps: "row",
  triceps: "bench",
  forearms: "deadlift",
  grip: "deadlift",
  fingers: "deadlift",
  neck: "deadlift",
  quads: "squat",
  hamstrings: "deadlift",
  glutes: "squat",
  glute_med: "squat",
  gastroc: "squat",
  soleus: "squat",
  adductors: "squat",
  hip_flexors: "squat",
  tibialis: "squat",
  upper_abs: "deadlift",
  lower_abs: "deadlift",
  abs: "deadlift",
  obliques: "deadlift",
};

// ─── McDonald natural muscle-gain model ─────────────────────────────────────
// Lyle McDonald's natural lean-gain rates (male / female, kg per year).
// The strength-progress analogue: growth rate decays with training age.
// Used as the fallback monthly slope when the user has no logged slope.
export const MCDONALD_YEARLY_KG: Record<"m" | "f", number[]> = {
  m: [10, 5, 2.5, 1.3],
  f: [5, 2.5, 1.3, 0.7],
};

/** Expected remaining natural lean gain (kg) given training age in months —
 *  integrates the McDonald yearly rates month-by-month out to year 6. */
export function remainingLeanGainKg(trainingMonths: number, sex: "m" | "f"): number {
  const rates = MCDONALD_YEARLY_KG[sex];
  let total = 0;
  for (let m = Math.max(0, trainingMonths); m < 72; m++) {
    const yr = Math.min(Math.floor(m / 12), rates.length - 1);
    total += rates[yr] / 12;
  }
  return Math.round(total * 10) / 10;
}

// Fallback monthly e1RM growth fraction by training age in months.
// Novices progress fast (~7%/month), intermediates ~3%, advanced ~1%.
export function fallbackMonthlyGrowth(trainingMonths: number): number {
  if (trainingMonths < 6) return 0.07;
  if (trainingMonths < 12) return 0.05;
  if (trainingMonths < 24) return 0.03;
  if (trainingMonths < 48) return 0.015;
  return 0.008;
}

// ─── Projection core ────────────────────────────────────────────────────────
export interface MuscleProjection {
  muscle: string;
  /** 0–1+ fraction of the balanced natural-advanced standard currently held */
  currentFrac: number;
  /** target fraction after archetype emphasis scaling */
  targetFrac: number;
  /** monthly relative growth rate (fraction/month) */
  monthlyGrowth: number;
  /** simulated months to reach 97% of target — null if already there */
  monthsToPeak: number | null;
  /** true when the current level is a population fallback, not user data */
  estimated: boolean;
  /** the standard lift this muscle's progress is measured through */
  proxyLift: StandardLift;
}

/** Emphasis → target fraction. 1.0 = advanced standard (frac 1.0).
 *  Each +0.5 emphasis ≈ 15% further up the curve; capped at elite (1.6). */
export function targetFraction(emphasis: number): number {
  return Math.min(1.6, Math.max(0.4, 1 + (emphasis - 1) * 0.3));
}

/**
 * Month-by-month simulation with diminishing returns:
 * effective monthly gain scales with (1 - progress)^1.5 — as you close in on
 * the target the same effort yields less, matching adaptation curves.
 * Returns months to reach 97% of target (asymptote-safe), capped at 360.
 */
export function simulateMonths(currentFrac: number, targetFrac: number, baseGrowth: number): number | null {
  if (currentFrac >= targetFrac * 0.97) return null;
  let frac = Math.max(currentFrac, 0.05);
  let months = 0;
  while (months < 360) {
    const progress = Math.min(frac / targetFrac, 0.999);
    // Cubic decay: nearly full speed below 60% of target, half speed at 80%,
    // grinding crawl in the last stretch — matches how adaptation actually
    // decays (linear-ish novice gains, hard slowdown near the ceiling).
    const gain = frac * baseGrowth * Math.max(0.12, 1 - Math.pow(progress, 3));
    frac += Math.max(gain, frac * baseGrowth * 0.02); // floor — never fully stalls
    months++;
    if (frac >= targetFrac * 0.97) return months;
  }
  return null;
}

export interface ProjectionInput {
  /** proxy lift → user's current fraction of advanced standard (undefined = untrained) */
  liftFrac: Partial<Record<StandardLift, number>>;
  /** proxy lift → user's own monthly growth rate (fraction, e.g. 0.04) */
  liftGrowth: Partial<Record<StandardLift, number>>;
  trainingMonths: number;
  emphasis: Record<string, number>;
  muscles: string[];
}

export function projectPhysique(input: ProjectionInput): MuscleProjection[] {
  const fallback = fallbackMonthlyGrowth(input.trainingMonths);
  return input.muscles.map((muscle) => {
    const lift = MUSCLE_PROXY[muscle] ?? "squat";
    const measured = input.liftFrac[lift];
    const estimated = measured === undefined;
    // Untrained lifts start at 35% of the advanced standard — the healthy
    // but untrained baseline (flagged est. everywhere it surfaces).
    const currentFrac = measured ?? 0.35;
    const emph = input.emphasis[muscle] ?? 1.0;
    const target = targetFraction(emph);
    const growth = input.liftGrowth[lift] ?? fallback;
    return {
      muscle,
      currentFrac,
      targetFrac: target,
      monthlyGrowth: growth,
      monthsToPeak: simulateMonths(currentFrac, target, growth),
      estimated,
      proxyLift: lift,
    };
  });
}

/** Overall countdown — the slowest muscle defines peak-physique arrival. */
export function overallMonths(projections: MuscleProjection[]): number | null {
  const pending = projections.map((p) => p.monthsToPeak).filter((m): m is number => m !== null);
  if (!pending.length) return null;
  return Math.max(...pending);
}

/**
 * Convert a logged e1RM into a fraction of the advanced standard for that
 * lift/bodyweight/sex. Advanced = thresholds index 3 of the standards table.
 */
export function fractionOfAdvanced(lift: StandardLift, e1Kg: number, bwKg: number, sex: "m" | "f"): number {
  const adv = thresholdsFor(lift, bwKg, sex)[3];
  return adv > 0 ? e1Kg / adv : 0;
}
