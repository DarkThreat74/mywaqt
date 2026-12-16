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

// ─── Goals: multi-select traits the user builds toward ─────────────────────
// Research notes: fitness-goal onboarding research (MyFitnessPal teardown +
// personal-informatics literature) shows goals overlap heavily — forcing one
// choice throws away data. The validated pattern is multi-select capped at 3,
// order-significant: first pick is the primary identity, later picks blend in
// with decaying weight. Each goal is a per-muscle emphasis map plus objective
// milestones the engine can actually track — no vague aspirations.
export interface PhysiqueGoal {
  key: string;
  label: string;
  tagline: string;
  emphasis: Record<string, number>;
  /** objective checkpoints — the engine tracks progress against these */
  milestones: { label: string; lift?: StandardLift; timesBw?: number; skillTree?: string; skillStep?: string }[];
  /** true when low bodyweight/leanness is part of the goal (shown as guidance) */
  leanMatters?: boolean;
}

export const PHYSIQUE_GOALS: PhysiqueGoal[] = [
  {
    key: "v-taper",
    label: "V-taper",
    tagline: "Wide lats, capped delts, lean waist — the tapered silhouette.",
    emphasis: {
      lats: 1.5, side_delts: 1.4, upper_chest: 1.3, rear_delts: 1.2, chest: 1.2,
      biceps: 1.2, triceps: 1.1, upper_abs: 1.1, lower_abs: 1.1, obliques: 0.8,
      mid_back: 1.1, forearms: 1.0,
    },
    milestones: [
      { label: "Row bodyweight for reps", lift: "row", timesBw: 1.0 },
      { label: "Press 0.75× bodyweight", lift: "bench", timesBw: 0.75 },
    ],
    leanMatters: true,
  },
  {
    key: "mass",
    label: "Maximum mass",
    tagline: "Size everywhere — the classic bodybuilder build.",
    emphasis: {
      chest: 1.4, upper_chest: 1.4, biceps: 1.5, triceps: 1.5, side_delts: 1.4,
      front_delts: 1.3, rear_delts: 1.3, lats: 1.3, quads: 1.3, hamstrings: 1.2,
      gastroc: 1.4, soleus: 1.3, forearms: 1.3, glutes: 1.1, mid_back: 1.2,
      upper_traps: 1.2, upper_abs: 1.2, lower_abs: 1.2,
    },
    milestones: [
      { label: "Bench 1.25× bodyweight", lift: "bench", timesBw: 1.25 },
      { label: "Squat 1.75× bodyweight", lift: "squat", timesBw: 1.75 },
    ],
  },
  {
    key: "strength",
    label: "Powerlifting strength",
    tagline: "Big-three power — posterior chain, quads, pressing mass.",
    emphasis: {
      quads: 1.5, glutes: 1.4, hamstrings: 1.4, erectors: 1.4, chest: 1.3,
      triceps: 1.3, front_delts: 1.2, upper_traps: 1.2, mid_back: 1.2,
      lats: 1.1, forearms: 1.2, grip: 1.2, upper_abs: 1.1, lower_abs: 1.1, obliques: 1.1,
    },
    milestones: [
      { label: "Squat 2× bodyweight", lift: "squat", timesBw: 2.0 },
      { label: "Bench 1.5× bodyweight", lift: "bench", timesBw: 1.5 },
      { label: "Deadlift 2.5× bodyweight", lift: "deadlift", timesBw: 2.5 },
    ],
  },
  {
    key: "athletic",
    label: "Athletic balance",
    tagline: "Even proportions, lean, capable everywhere — nothing lagging.",
    emphasis: {},
    milestones: [
      { label: "Bench bodyweight", lift: "bench", timesBw: 1.0 },
      { label: "Squat 1.5× bodyweight", lift: "squat", timesBw: 1.5 },
      { label: "Deadlift 1.75× bodyweight", lift: "deadlift", timesBw: 1.75 },
    ],
    leanMatters: true,
  },
  {
    key: "calisthenics",
    label: "Calisthenics mastery",
    tagline: "Levers, planche, muscle-up — back, shoulder and core dominance.",
    emphasis: {
      lats: 1.5, rear_delts: 1.3, front_delts: 1.3, upper_abs: 1.4, lower_abs: 1.4,
      obliques: 1.2, triceps: 1.3, biceps: 1.2, forearms: 1.4, grip: 1.4,
      mid_back: 1.3, chest: 1.1, hip_flexors: 1.2, quads: 0.9, glutes: 0.9,
    },
    milestones: [
      { label: "Strict muscle-up", skillTree: "muscleup-tree", skillStep: "strict" },
      { label: "Full front lever", skillTree: "frontlever-tree", skillStep: "full" },
      { label: "Row bodyweight+ for reps", lift: "row", timesBw: 1.1 },
    ],
    leanMatters: true,
  },
  {
    key: "climber",
    label: "Rock climber build",
    tagline: "Forearm, grip and pull strength — light and impossibly strong.",
    emphasis: {
      forearms: 1.5, grip: 1.5, fingers: 1.4, lats: 1.4, biceps: 1.3,
      mid_back: 1.3, upper_abs: 1.2, lower_abs: 1.2, rear_delts: 1.1,
      quads: 0.8, gastroc: 0.8, chest: 0.9,
    },
    milestones: [
      { label: "One-arm hang 15s", skillTree: "grip-tree", skillStep: "one-arm-hang" },
      { label: "Archer pull-up (one-arm progression)", skillTree: "pullup-tree", skillStep: "archer" },
      { label: "Hangboard max hangs — the finger-strength protocol", skillTree: "grip-tree", skillStep: "max-hangs" },
      { label: "Row 1.1× bodyweight", lift: "row", timesBw: 1.1 },
    ],
    leanMatters: true,
  },
  {
    key: "jumper",
    label: "Power jumper",
    tagline: "Vertical power — jump high, dunk. Strength base plus explosiveness.",
    emphasis: {
      quads: 1.5, glutes: 1.4, gastroc: 1.4, soleus: 1.3, hamstrings: 1.3,
      hip_flexors: 1.2, erectors: 1.1, upper_abs: 1.1, lower_abs: 1.1,
      // jump science: max strength (squat ≥80% 1RM work) builds the force
      // base RFD depends on; power-to-weight decides the outcome → lean
    },
    milestones: [
      { label: "Squat 1.5× bodyweight (force base)", lift: "squat", timesBw: 1.5 },
      { label: "Tuck jumps — clean and quiet", skillTree: "jump-tree", skillStep: "tuck-jump" },
      { label: "Depth jumps — the shock method", skillTree: "jump-tree", skillStep: "depth-jump" },
      { label: "Squat 2× bodyweight (elite jumper)", lift: "squat", timesBw: 2.0 },
    ],
    leanMatters: true,
  },
];

/** Backward-compat: the old single-archetype keys map onto goals. */
export const ARCHETYPE_TO_GOAL: Record<string, string> = {
  aesthetic: "v-taper", bodybuilder: "mass", powerlifter: "strength",
  athletic: "athletic", calisthenics: "calisthenics",
};

/**
 * Merge ordered goal picks into one emphasis map. First pick weighs most
 * (weights 1, 0.7, 0.5) — research-validated: primary identity first, blends
 * after. Unspecified muscles count as 1.0 in every goal, so blending never
 * accidentally deprioritizes a muscle nobody targeted.
 */
export function mergeGoalEmphasis(goalKeys: string[]): Record<string, number> {
  const WEIGHTS = [1.0, 0.7, 0.5];
  const picks = goalKeys.slice(0, 3)
    .map((k) => PHYSIQUE_GOALS.find((g) => g.key === k))
    .filter((g): g is PhysiqueGoal => !!g);
  if (!picks.length) return {};
  const muscles = new Set<string>();
  for (const g of picks) for (const m of Object.keys(g.emphasis)) muscles.add(m);
  const out: Record<string, number> = {};
  const wSum = WEIGHTS.slice(0, picks.length).reduce((a, b) => a + b, 0);
  for (const m of muscles) {
    let acc = 0;
    picks.forEach((g, i) => { acc += (g.emphasis[m] ?? 1.0) * WEIGHTS[i]; });
    const merged = acc / wSum;
    if (Math.abs(merged - 1) > 0.01) out[m] = Math.round(Math.min(2, Math.max(0.5, merged)) * 100) / 100;
  }
  return out;
}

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

// ─── Experience levels — the questionnaire input that actually sets rates ──
// Training age is THE determinant of monthly progress (McDonald model). The
// app infers it from log length, but that misses years trained before the
// first logged session — the stated answer wins when the user gives one.
export const EXPERIENCE_LEVELS = [
  { key: "new", label: "Just starting out", months: 3, hint: "first few months of real training" },
  { key: "novice", label: "Under a year", months: 9, hint: "training consistently, still learning movements" },
  { key: "intermediate", label: "1–3 years", months: 24, hint: "progressive overload is familiar, gains have slowed" },
  { key: "advanced", label: "3+ years", months: 48, hint: "years of consistent serious training" },
] as const;
export type ExperienceKey = (typeof EXPERIENCE_LEVELS)[number]["key"];

// Revised RP volume landmarks [MEV, MRV] — single home, shared by the progress
// route (growth status) and the peak projection (volume-adjusted rates).
// Chest MEV is ~10 not 6-8, biceps 6-8, front delts/glutes grow on near-zero
// direct work because compounds cover them.
export const VOLUME_LANDMARKS: Record<string, [number, number]> = {
  chest: [10, 20], upper_chest: [8, 14], lower_chest: [6, 12], lats: [10, 18], mid_back: [8, 16],
  rear_delts: [6, 14], erectors: [4, 10], front_delts: [0, 6], side_delts: [8, 16],
  upper_traps: [4, 10], lower_traps: [3, 8], biceps: [6, 14], triceps: [4, 12],
  forearms: [4, 10], grip: [2, 6], fingers: [2, 6], neck: [4, 8], quads: [8, 14],
  hamstrings: [4, 12], glutes: [0, 12], glute_med: [4, 10], gastroc: [6, 14], soleus: [6, 14],
  upper_abs: [2, 10], lower_abs: [2, 10], abs: [2, 10], obliques: [2, 10],
  adductors: [4, 10], hip_flexors: [2, 8], tibialis: [4, 8], other: [4, 10],
};

// ─── Volume-adjusted growth — the core honesty fix ─────────────────────────
// The old model assumed every muscle is trained optimally, so even a muscle
// you never touch counted down at full speed. Real growth scales with actual
// weekly effective sets against the RP volume landmarks (MEV floor, MRV cap):
//   0 sets        → ×0.15 — near-zero growth, the countdown stretches brutally
//   below MEV     → ×0.5  — suboptimal: some growth, half of potential
//   MEV–MRV       → ×1.0  — the productive zone
//   above MRV     → ×0.8  — junk volume / recovery-limited, flagged
export type VolumeZone = "none" | "low" | "optimal" | "over" | "unknown";
export function volumeZone(effSets: number | undefined, mev: number, mrv: number): VolumeZone {
  if (effSets === undefined) return "unknown";
  if (effSets < 0.5) return "none";
  if (effSets < mev) return "low";
  if (effSets > mrv) return "over";
  return "optimal";
}
export function volumeMultiplier(zone: VolumeZone): number {
  return zone === "none" ? 0.15 : zone === "low" ? 0.5 : zone === "over" ? 0.8 : 1.0;
}

/** Smooth dose-response: hypertrophy vs weekly volume is a diminishing-returns
 *  curve, not a step — control points interpolated piecewise-linearly:
 *  0 sets -> 0.1, MEV -> 0.7 (the growth floor is ~70% of best), MAV midpoint
 *  -> 1.0, MRV -> 0.95, beyond MRV junk volume decays the return. */
export function volumeDoseResponse(effSets: number | undefined, mev: number, mrv: number): number {
  if (effSets === undefined) return 1.0; // unknown — no evidence to adjust
  const mav = (mev + mrv) / 2;
  // 2025 weekly-volume meta-regressions (Pelland et al, Sports Med; Hamaide
  // MSSE): growth keeps increasing with weekly volume — no cap found even
  // past 40 fractional sets/week. Returns diminish per-set, but total growth
  // never reverses — the old decay-to-0.55 contradicted the evidence.
  // (Inefficiency is real but is a per-SESSION phenomenon — handled by the
  // junk-volume ceiling — and a recovery/fatigue cost, which the freshness
  // model prices separately.)
  const pts: [number, number][] = [
    [0, 0.1], [mev * 0.5, 0.4], [mev, 0.7], [mav, 1.0], [mrv, 1.0], [mrv * 2, 1.0],
  ];
  if (effSets <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (effSets <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((effSets - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return pts[pts.length - 1][1];
}

// ─── Focus parts — concrete anatomy beats abstract sliders ─────────────────
// "Which body parts matter most to you" is a question users can actually
// answer; each pick bumps that region's muscles ×1.25 emphasis.
export const FOCUS_PARTS: { key: string; label: string; muscles: string[] }[] = [
  { key: "chest", label: "Chest", muscles: ["chest", "upper_chest", "lower_chest"] },
  { key: "back", label: "Back width + thickness", muscles: ["lats", "mid_back", "rear_delts", "lower_traps"] },
  { key: "shoulders", label: "Shoulders", muscles: ["side_delts", "front_delts", "rear_delts"] },
  { key: "arms", label: "Arms", muscles: ["biceps", "triceps", "forearms"] },
  { key: "legs", label: "Legs", muscles: ["quads", "hamstrings", "gastroc", "soleus"] },
  { key: "glutes", label: "Glutes", muscles: ["glutes", "glute_med"] },
  { key: "core", label: "Core", muscles: ["upper_abs", "lower_abs", "obliques"] },
];
export const FOCUS_EMPHASIS = 1.25;

// ─── Nutrition, protein, age, frame — the rest of the evidence base ────────
// MUSCLE GAIN IS COUPLED TO ENERGY BALANCE — the biggest realistic scenario
// the engine was blind to. Evidence anchors: novice recomposition in a
// deficit is documented (beginners gain lean while losing fat); trained
// lifters in a deficit mostly maintain at best (Garthe 2011).
export const NUTRITION_PHASES = [
  { key: "bulk", label: "Eating to gain", hint: "small surplus — fastest muscle gain, some fat comes along", mult: 1.15 },
  { key: "recomp", label: "Maintaining / recomp", hint: "eating at roughly maintenance — slow steady gain", mult: 1.0 },
  { key: "cut", label: "Eating to lose fat", hint: "deficit — muscle gain nearly stalls once past novice stage", mult: 1.0 },
] as const;
export type NutritionPhaseKey = (typeof NUTRITION_PHASES)[number]["key"];
export function nutritionMultiplier(phase: NutritionPhaseKey | undefined, trainingMonths: number): number {
  if (phase === "bulk") return 1.15;
  if (phase === "cut") return trainingMonths < 12 ? 0.55 : 0.25; // novice recomp is real; trained is not
  return 1.0; // recomp or unspecified — never punish for not answering
}

// PROTEIN is the rate-limiting nutrient for hypertrophy — meta-analytic
// consensus ~1.6g/kg/day as the response ceiling, meaningful shortfall below
// ~1.2g/kg. Inconsistent intake caps the response roughly 10-20%.
export const PROTEIN_LEVELS = [
  { key: "hit", label: "Mostly yes", hint: "roughly bodyweight x 1.6g+ most days", mult: 1.0 },
  { key: "inconsistent", label: "Inconsistent", hint: "some days yes, some days nowhere near", mult: 0.9 },
  { key: "rarely", label: "Rarely think about it", hint: "no deliberate protein intake", mult: 0.78 },
] as const;
export type ProteinKey = (typeof PROTEIN_LEVELS)[number]["key"];
export function proteinMultiplier(key: ProteinKey | undefined): number {
  return PROTEIN_LEVELS.find((p) => p.key === key)?.mult ?? 1.0;
}

// ANABOLIC RESISTANCE — muscle protein synthesis response blunts with age
// from the 40s onward; recovery capacity declines in parallel.
export function ageMultiplier(birthYear: number | undefined, nowYear: number): number {
  if (!birthYear) return 1.0;
  const age = nowYear - birthYear;
  if (age < 40) return 1.0;
  if (age < 50) return 0.85;
  if (age < 60) return 0.7;
  return 0.55;
}

// FRAME CEILING — Casey Butt's maximum muscular potential, derived from ~300
// drug-free champions 1947-2010: M = H^1.5 (sqrt(W)/322.4 + sqrt(A)/241.9)
// (F/224 + 1), kg with cm inputs. 95% of max = realistically achievable.
export function caseyButtCeilingKg(heightCm: number, wristCm: number, ankleCm: number, bfPct = 10, sex: "m" | "f" = "m"): number {
  const m = Math.pow(heightCm, 1.5) * (Math.sqrt(wristCm) / 322.4 + Math.sqrt(ankleCm) / 241.9) * (bfPct / 224 + 1);
  // Butt's formula is derived from ~300 male champions — female muscular
  // potential runs ~70% of the male figure at matched frame (his own
  // women's data and the FFMI literature's ~22 vs 25 ceilings both agree).
  const adj = sex === "f" ? m * 0.7 : m;
  return Math.round(adj * 10) / 10;
}

// Triangulation — the spread between independent methods is a better guide
// than any single number (each makes different frame assumptions):
// - Berkhan: height(cm) − 100 ≈ max stage weight at 5-6%bf → lean ≈ ×0.95.
// - FFMI 25: Kouri 1995's observed non-user ceiling; lean = FFMI·h². 24.5 is
//   the honest cut — a handful of naturals touched 25, almost nobody past it.
// Neither needs wrist/ankle, so they cover users who never measure.
export function berkhanCeilingKg(heightCm: number, sex: "m" | "f" = "m"): number {
  return Math.round((heightCm - (sex === "f" ? 105 : 100)) * 0.95 * 10) / 10;
}
export function ffmiCeilingKg(heightCm: number, sex: "m" | "f" = "m"): number {
  const h = heightCm / 100;
  const ffmi = sex === "f" ? 21.5 : 24.5; // Kouri's non-user ceiling, sex-adjusted
  return Math.round(ffmi * h * h * 10) / 10;
}

// MUSCLE MEMORY — myonuclei acquired during prior training persist for
// years; regaining lost muscle is dramatically faster than building it the
// first time. Returning trainees: first 12 simulation months at 1.5x.
export const RETRAIN_BOOST = 1.5;
export const RETRAIN_MONTHS = 12;

// ─── Realism layer ─────────────────────────────────────────────────────────
// 1. NEURAL ADAPTATION: the first months of strength gain are mostly motor
//    learning, not hypertrophy (documented since Moritani & deVries 1979 —
//    neural factors dominate ~the first 8-10 weeks, hypertrophy only becomes
//    the driver after). Projecting SIZE from an early strength slope without
//    discounting is the single biggest inflation source for novices.
//    Ramps 0.5 → 1.0 linearly across the first 9 training months.
export function neuralSizeFactor(trainingMonths: number): number {
  return Math.min(1, 0.5 + (Math.max(0, trainingMonths) / 9) * 0.5);
}

// 2. SLOPE EVIDENCE: a slope fitted on two or three noisy weeks is not a
//    measurement — it's a guess. Blend it toward the population prior with
//    weight proportional to evidence depth (full trust at 4+ months of logs).
export function blendGrowth(measured: number | undefined, prior: number, evidenceMonths: number): number {
  if (measured === undefined) return prior;
  const w = Math.min(1, Math.max(0.2, evidenceMonths / 4));
  return measured * w + prior * (1 - w);
}

// 3. TRAJECTORY: the month-by-month path matters more than the endpoint —
//    showing the curve flatten is what makes the projection believable.
export function simulateTrajectory(currentFrac: number, targetFrac: number, baseGrowth: number, months: number): number[] {
  const out: number[] = [];
  let frac = Math.max(currentFrac, 0.05);
  for (let m = 0; m <= months; m++) {
    out.push(Math.min(frac / targetFrac, 1));
    const progress = Math.min(frac / targetFrac, 0.999);
    const gain = frac * baseGrowth * Math.max(0.12, 1 - Math.pow(progress, 3));
    frac += Math.max(gain, frac * baseGrowth * 0.02);
  }
  return out;
}

/** Weighted overall physique completion (0-1): emphasis-weighted mean of
 *  per-muscle target completion. The single number the trajectory charts. */
export function physiqueCompletion(projections: MuscleProjection[], emphasis: Record<string, number>): number {
  let acc = 0, wSum = 0;
  for (const p of projections) {
    const w = emphasis[p.muscle] ?? 1;
    acc += Math.min(p.currentFrac / p.targetFrac, 1) * w;
    wSum += w;
  }
  return wSum > 0 ? acc / wSum : 0;
}

// ─── Projection core ────────────────────────────────────────────────────────
export interface MuscleProjection {
  muscle: string;
  /** 0–1+ fraction of the balanced natural-advanced standard currently held */
  currentFrac: number;
  /** target fraction after archetype emphasis scaling */
  targetFrac: number;
  /** monthly relative growth rate (fraction/month) — volume-adjusted */
  monthlyGrowth: number;
  /** the unadjusted potential rate if volume were optimal (for reality-check deltas) */
  potentialGrowth: number;
  /** simulated months to reach 97% of target — null if already there */
  monthsToPeak: number | null;
  /** optimistic/pessimistic bounds (×0.7 / ×1.5) — kills false precision */
  monthsLo: number | null;
  monthsHi: number | null;
  /** true when the current level is a population fallback, not user data */
  estimated: boolean;
  /** true when the lift behind this muscle has ≥4 months of logs showing
   *  ~zero growth — deep evidence that the current stimulus isn't working */
  stalled?: boolean;
  /** weeks since the proxy lift was last trained — current level is stale */
  staleWeeks?: number;
  /** the standard lift this muscle's progress is measured through */
  proxyLift: StandardLift;
  /** training-volume zone vs RP landmarks — drives the growth multiplier */
  volumeZone: VolumeZone;
  /** actual weekly effective sets when known */
  effSetsWeek?: number;
  /** [MEV, MRV] landmark pair when known */
  landmark?: [number, number];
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
 * Returns months to reach 97% of target, null when already there.
 * Hitting the 360-month cap returns 360 — NOT null: null means "achieved",
 * and rendering an unreachable muscle as achieved inverts the meaning.
 * 30 years at the current pattern is the honest way of saying "never —
 *  change the pattern" (the volume reality-check shows how).
 */
export function simulateMonths(currentFrac: number, targetFrac: number, baseGrowth: number, retrainBoost = false): number | null {
  if (currentFrac >= targetFrac * 0.97) return null;
  let frac = Math.max(currentFrac, 0.05);
  let months = 0;
  while (months < 360) {
    const progress = Math.min(frac / targetFrac, 0.999);
    // Cubic decay: nearly full speed below 60% of target, half speed at 80%,
    // grinding crawl in the last stretch — matches how adaptation actually
    // decays (linear-ish novice gains, hard slowdown near the ceiling).
    // Muscle memory: returning trainees regain at boosted speed for the
    // first year (myonuclei persist — retraining is not training).
    const boost = retrainBoost && months < RETRAIN_MONTHS ? RETRAIN_BOOST : 1;
    const gain = frac * baseGrowth * boost * Math.max(0.12, 1 - Math.pow(progress, 3));
    frac += Math.max(gain, frac * baseGrowth * 0.02); // floor — never fully stalls
    months++;
    if (frac >= targetFrac * 0.97) return months;
  }
  return 360;
}

export interface ProjectionInput {
  /** proxy lift → user's current fraction of advanced standard (undefined = untrained) */
  liftFrac: Partial<Record<StandardLift, number>>;
  /** proxy lift → user's own monthly growth rate (fraction, e.g. 0.04) */
  liftGrowth: Partial<Record<StandardLift, number>>;
  trainingMonths: number;
  emphasis: Record<string, number>;
  muscles: string[];
  /** muscle → actual weekly effective sets + landmarks, from the progress API */
  volume?: Record<string, { effSets: number; mev: number; mrv: number }>;
  /** depth of logged history in months — the evidence weight for measured
   *  slopes. Distinct from trainingMonths (stated experience): an advanced
   *  lifter with two weeks of logs still has noisy slopes. */
  evidenceMonths?: number;
  /** the rest of the evidence base — all optional, all defaulting neutral */
  nutrition?: NutritionPhaseKey;
  protein?: ProteinKey;
  birthYear?: number;
  /** true when the user is returning after a long layoff — muscle memory boost */
  returning?: boolean;
  /** proxy lift → ms timestamp of last trained session (direct matches only —
   *  ratio estimates already decay internally). Strength detrains measurably
   *  past ~8 weeks; currentFrac is discounted to match. */
  liftLastAt?: Partial<Record<StandardLift, number>>;
  /** measured sessions/week from logged history — replaces the flat 0.85
   *  population adherence discount on the fallback rate */
  sessionsPerWeek?: number;
  nowYear?: number;
}

export function projectPhysique(input: ProjectionInput): MuscleProjection[] {
  // Adherence reality: population rates assume perfect programming executed
  // perfectly. Even consistent trainees miss ~15% of sessions to life —
  // illness, travel, motivation dips. Measured slopes already contain the
  // user's real adherence; the fallback prior must price it in explicitly.
  // When actual logged frequency is known it replaces the flat discount:
  // 5+/wk ≈ full adherence, 2/wk ≈ 0.8 of it.
  const adherence = input.sessionsPerWeek != null
    ? 0.6 + 0.4 * Math.min(1, input.sessionsPerWeek / 4)
    : 0.85;
  const fallback = fallbackMonthlyGrowth(input.trainingMonths) * adherence;
  const evidence = input.evidenceMonths ?? input.trainingMonths;
  return input.muscles.map((muscle) => {
    const lift = MUSCLE_PROXY[muscle] ?? "squat";
    const measured = input.liftFrac[lift];
    const estimated = measured === undefined;
    // Detraining: strength measurably decays past ~8 weeks off a lift (size
    // persists longer, but strength is our proxy — and muscle memory makes
    // the regain fast, so the discount is modest, floored at 0.8).
    const lastAt = input.liftLastAt?.[lift];
    const staleWeeks = lastAt ? Math.max(0, (Date.now() - lastAt) / 604800000) : 0;
    const staleDecay = staleWeeks > 8 ? Math.max(0.8, Math.pow(0.97, (staleWeeks - 8) / 4.33)) : 1;
    // Untrained lifts start at 35% of the advanced standard — the healthy
    // but untrained baseline (flagged est. everywhere it surfaces).
    const currentFrac = (measured ?? 0.35) * staleDecay;
    const emph = input.emphasis[muscle] ?? 1.0;
    const target = targetFraction(emph);
    const measuredSlope = input.liftGrowth[lift];
    // STALL HONESTY: with ≥4 months of logged evidence, a ~flat slope is not
    // noise to blend away — it's a measurement that the current stimulus
    // isn't producing growth. The blend still tempers it, but the flag
    // surfaces so the UI can say "change something" instead of showing a
    // quietly-inflated countdown.
    const stalled = measuredSlope !== undefined && measuredSlope <= 0.005 && evidence >= 4;
    // Blend noisy measured slopes toward the population prior, then discount
    // for neural adaptation — early strength gain is motor learning, not size.
    const blended = blendGrowth(measuredSlope, fallback, evidence);
    const potential = blended * neuralSizeFactor(input.trainingMonths);
    // Volume honesty: growth scales with how the muscle is ACTUALLY trained.
    // Full strength on the fallback rate (which assumes optimal training);
    // sqrt-softened on measured slopes — a slope derived from real logs
    // already prices in the real volume, so applying the full multiplier
    // would punish the same cause twice. The residual correction covers
    // muscles that lag their proxy lift's prime movers (side delts vs bench).
    const vol = input.volume?.[muscle];
    const zone = volumeZone(vol?.effSets, vol?.mev ?? 4, vol?.mrv ?? 10);
    // Smooth dose-response curve — step functions misprice the middle ground.
    const mult = volumeDoseResponse(vol?.effSets, vol?.mev ?? 4, vol?.mrv ?? 10);
    // The rest of the evidence base, multiplicative: energy balance, protein,
    // age. All default to 1.0 when unanswered — never punish a skip.
    const life = nutritionMultiplier(input.nutrition, input.trainingMonths)
      * proteinMultiplier(input.protein)
      * ageMultiplier(input.birthYear, input.nowYear ?? new Date().getFullYear());
    const growth = potential * (measuredSlope !== undefined ? Math.sqrt(mult) : mult) * life;
    const months = simulateMonths(currentFrac, target, growth, input.returning === true);
    return {
      muscle,
      currentFrac,
      targetFrac: target,
      monthlyGrowth: growth,
      potentialGrowth: potential,
      monthsToPeak: months,
      monthsLo: months !== null ? Math.max(1, Math.round(months * 0.7)) : null,
      monthsHi: months !== null ? Math.round(months * 1.5) : null,
      estimated,
      stalled,
      staleWeeks: staleWeeks > 8 ? Math.round(staleWeeks) : undefined,
      proxyLift: lift,
      volumeZone: zone,
      effSetsWeek: vol?.effSets,
      landmark: vol ? [vol.mev, vol.mrv] : undefined,
    };
  });
}

/** Overall countdown — the slowest RELEVANT muscle defines peak-physique
 *  arrival. Relevant = goal-emphasized (the physique the user actually defined)
 *  or actually trained. A muscle the user neither trains nor cares about —
 *  neck, tibialis, adductors for most — must not drag the headline into
 *  decades; it sits in its own row where the honest number still shows. */
export function overallMonths(projections: MuscleProjection[], emphasis?: Record<string, number>): number | null {
  const relevant = projections.filter((p) =>
    (emphasis?.[p.muscle] ?? 1) > 1.02 ||
    p.volumeZone === undefined ||          // legacy callers without volume data
    p.volumeZone === "low" || p.volumeZone === "optimal" || p.volumeZone === "over"
  );
  const pool = relevant.length ? relevant : projections;
  const pending = pool.map((p) => p.monthsToPeak).filter((m): m is number => m !== null);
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

/** Effective emphasis = merged goal blend, then focus-part bumps, then the
 *  user's manual slider overrides win per muscle. Shared by the peak page
 *  and the profile summary card — the two countdowns must agree. */
export function effectiveEmphasis(target: { goals: string[]; emphasis: Record<string, number>; focus?: string[] }): Record<string, number> {
  const base = mergeGoalEmphasis(target.goals);
  for (const fk of target.focus ?? []) {
    const part = FOCUS_PARTS.find((f) => f.key === fk);
    if (!part) continue;
    for (const m of part.muscles) base[m] = Math.round(Math.min(2, (base[m] ?? 1.0) * FOCUS_EMPHASIS) * 100) / 100;
  }
  return { ...base, ...target.emphasis };
}
