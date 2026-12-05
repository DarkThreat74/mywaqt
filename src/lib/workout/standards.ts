// Strength standards for a lifter of a given bodyweight/sex, interpolated
// from Strength Level's 1RM datasets (48M+ logged lifts). Tables are kg.
// Thresholds per lift: [beginner, novice, intermediate, advanced, elite].

interface Std { m: number[]; f: number[] }
// Reference values at 75kg bodyweight, scaled allometrically below.
const REF75: Record<string, Std> = {
  bench:    { m: [46, 68, 93, 121, 150], f: [20, 32, 50, 66, 83] },
  squat:    { m: [60, 85, 113, 147, 180], f: [32, 52, 75, 102, 128] },
  deadlift: { m: [75, 103, 136, 175, 216], f: [38, 61, 90, 122, 152] },
  ohp:      { m: [29, 44, 61, 80, 101], f: [13, 22, 34, 46, 58] },
  row:      { m: [40, 59, 82, 108, 135], f: [18, 30, 48, 65, 83] },
  // NOTE: pulldowns/pull-ups intentionally excluded from `row` — vertical
  // pulls have different strength curves and must not inflate a row grade.
};

// Strength scales sub-linearly with bodyweight: lighter lifters carry higher
// strength-to-weight ratios. Exponent fit to Strength Level male bench data
// (103kg elite at 50kg BW vs 225kg at 130kg BW → ~x^0.67).
const SCALE = 0.67;

const LEVELS = ["beginner", "novice", "intermediate", "advanced", "elite"] as const;
export type StrengthLevel = (typeof LEVELS)[number];

/** Absolute 1RM thresholds (kg) for a lifter of this bodyweight/sex. */
export function thresholdsFor(lift: keyof typeof REF75, bwKg: number, sex: "m" | "f"): number[] {
  const ref = REF75[lift]?.[sex] ?? REF75[lift].m;
  const scale = Math.pow(Math.max(bwKg, 30) / 75, SCALE);
  return ref.map((v) => Math.round(v * scale));
}

export function levelFor(lift: keyof typeof REF75, e1Kg: number, bwKg: number, sex: "m" | "f"): { level: StrengthLevel; next: StrengthLevel | null; nextKg: number | null; pctToNext: number | null } {
  const t = thresholdsFor(lift, bwKg, sex);
  let i = -1;
  while (i < 4 && e1Kg >= t[i + 1]) i++;
  const level = LEVELS[Math.max(i, 0)];
  if (i >= 4) return { level: "elite", next: null, nextKg: null, pctToNext: null };
  const floor = i >= 0 ? t[i] : 0;
  const nextKg = t[i + 1];
  return {
    level,
    next: LEVELS[i + 1],
    nextKg,
    pctToNext: Math.min(100, Math.round(((e1Kg - floor) / Math.max(nextKg - floor, 1)) * 100)),
  };
}

/** Map our exercise slugs onto the standard lift families. */
export const LIFT_SLUGS: Record<string, string[]> = {
  // Standards compare like-for-like. Incline, wide/close grip, machines, and
  // dumbbells remain visible in their own exercise history; they must not
  // silently become a barbell bench/squat/deadlift max.
  // Curated slugs + wger catalog slugs — several curated-only slugs never
  // existed, so logged barbell lifts silently graded as "not logged".
  bench: ["barbell-bench-press", "bench-press"],
  squat: ["back-squat", "barbell-squat", "squats"],
  deadlift: ["deadlift", "conventional-deadlift", "deadlifts"],
  ohp: ["overhead-press", "barbell-overhead-press", "military-press", "barbell-ohp"],
  row: ["pendlay-row", "barbell-row", "bent-over-rowing", "pendelay-rows"],
  pullup: ["pull-up", "weighted-pullup", "chin-up"],
};

// DOTS coefficient — the IPF's post-2020 scoring formula (Wilks deprecated).
// 4th-degree polynomial on bodyweight; cross-sex comparable, unlike Wilks.
// score = total × 500 / denom(bw). Coefficients: OpenPowerlifting/IPF.
const DOTS = {
  m: [-0.0000010930, 0.0007391293, -0.1918759221, 24.0900756, -307.75076],
  f: [-0.0000010706, 0.0005158568, -0.1126655495, 13.6175032, -57.96288],
} as const;

export function dotsScore(totalKg: number, bwKg: number, sex: "m" | "f"): number | null {
  if (!(totalKg > 0) || !(bwKg > 0) || bwKg < 30 || bwKg > 250) return null;
  const [a4, a3, a2, a1, a0] = DOTS[sex];
  const x = bwKg;
  const denom = a4 * x ** 4 + a3 * x ** 3 + a2 * x ** 2 + a1 * x + a0;
  return denom > 0 ? Math.round((totalKg * 500) / denom * 10) / 10 : null;
}
