/**
 * Archetype layer — the drill-down taxonomy over the flat exercise bank.
 *
 * Nothing here deletes or renames slugs: every catalog entry stays exactly as
 * it is (history, PRs, ratios are keyed by slug). This layer *files* each slug
 * under (archetype, variant, implement) so the picker can present:
 *
 *   GROUP → MUSCLE/HEAD → ARCHETYPE → VARIANT CARD → IMPLEMENT → exercise
 *
 * Hand-written archetypes cover the major movement families with real
 * position/mechanics metadata. Everything else is auto-filed from its
 * (muscle, pattern) cluster + name heuristics — loose but never lost.
 */

import type { Exercise } from "./exercises-meta";

// ── Implements ────────────────────────────────────────────────────────────

export type ImplementKey =
  | "barbell" | "ez" | "dumbbell" | "cable" | "machine" | "smith"
  | "kettlebell" | "band" | "bodyweight" | "landmine" | "plate" | "other";

export interface ImplementOption {
  key: ImplementKey;
  /** Load ratio vs the archetype's reference implement (1.0). Per-hand
   *  semantics for dumbbell/cuff-style unilateral implements. */
  factor: number;
  uni?: boolean;
  note?: string;
}

/** Canonical implement display order inside a card. */
export const IMPLEMENT_ORDER: ImplementKey[] = [
  "dumbbell", "cable", "barbell", "ez", "machine", "smith", "kettlebell", "band", "landmine", "plate", "bodyweight", "other",
];

export const IMPLEMENT_LABEL: Record<ImplementKey, string> = {
  barbell: "Barbell", ez: "EZ bar", dumbbell: "Dumbbell", cable: "Cable",
  machine: "Machine", smith: "Smith", kettlebell: "Kettlebell", band: "Band",
  bodyweight: "Bodyweight", landmine: "Landmine", plate: "Plate", other: "Other",
};

// ── Positions — the drill-down filter dimension inside a family ──────────
// For elbow flexion the arm-torso relationship is the head-bias driver;
// for presses it's the body angle; for rows it's the torso support. Stored
// as free-form keys with labels so each family can use its own honest set.

export interface PositionTag {
  key: string;
  label: string;
  note?: string;
}

// ── Variants & archetypes ─────────────────────────────────────────────────

export interface ArchetypeVariant {
  key: string;               // "incline", "bayesian", "preacher"…
  label: string;
  position?: string;         // drill-down tag: "behind_body" | "front_body" | …
  /** Head/emphasis ratings 0–3 per head key (long_head, short_head…). The
   *  "target this head" filter sorts by these. */
  emphasis?: Record<string, 0 | 1 | 2 | 3>;
  note?: string;
  /** Catalog slugs that ARE this variant (exact implementations). The first
   *  curated one is the card's media/cue source. */
  members: string[];
  /** Implement availability with factors. Missing = inherit archetype. */
  implements?: ImplementOption[];
}

export interface Archetype {
  key: string;               // "curl", "bench-press", "squat"…
  label: string;             // "Curl"
  muscle: string;            // fine muscle key (biceps, quads…)
  pattern: string;           // matches catalog pattern for auto-filing
  /** Positions this family exposes as drill-down filters, in display order. */
  positions?: PositionTag[];
  variants: ArchetypeVariant[];
  /** Default implement table for variants without their own. factor is
   *  relative to the FIRST implement (the reference). */
  implements: ImplementOption[];
}

// ── Shared implement tables ───────────────────────────────────────────────

/** Curl-family implements: barbell reference. dumbbell per-hand. */
const CURL_IMPLEMENTS: ImplementOption[] = [
  { key: "barbell", factor: 1.0 },
  { key: "ez", factor: 0.97, note: "easier wrists, ~10kg bar" },
  { key: "cable", factor: 0.9, note: "constant tension through the rep" },
  { key: "dumbbell", factor: 0.44, uni: true, note: "per-hand, allows supination" },
  { key: "machine", factor: 0.9 },
  { key: "band", factor: 0.6, note: "est. — tension rises through the rep" },
  { key: "kettlebell", factor: 0.42, uni: true, note: "per-hand, offset load" },
];

/** Overhead/lying triceps-extension implements. */
const TRICEPS_IMPLEMENTS: ImplementOption[] = [
  { key: "cable", factor: 1.0 },
  { key: "barbell", factor: 1.1 },
  { key: "ez", factor: 1.08, note: "wrist-friendly" },
  { key: "dumbbell", factor: 0.48, uni: true, note: "per-hand" },
  { key: "machine", factor: 0.95 },
  { key: "band", factor: 0.6, note: "est." },
];

/** Horizontal/incline press implements: barbell reference. */
const PRESS_IMPLEMENTS: ImplementOption[] = [
  { key: "barbell", factor: 1.0 },
  { key: "smith", factor: 0.95, note: "Cotterman 2005 — fixed path" },
  { key: "machine", factor: 0.9 },
  { key: "dumbbell", factor: 0.415, uni: true, note: "per-hand — pair ≈ 83% of barbell" },
  { key: "cable", factor: 0.4, uni: true, note: "per-hand, stability-limited" },
  { key: "bodyweight", factor: 0, note: "load = bodyweight × coefficient — see calisthenics tree" },
  { key: "landmine", factor: 0.5, uni: true, note: "per-hand, arced path" },
];

/** Row-family implements. */
const ROW_IMPLEMENTS: ImplementOption[] = [
  { key: "barbell", factor: 1.0 },
  { key: "cable", factor: 0.9, note: "stack vs free weight" },
  { key: "machine", factor: 0.9 },
  { key: "dumbbell", factor: 0.45, uni: true, note: "per-hand" },
  { key: "landmine", factor: 0.6, uni: true, note: "thick end, arced path" },
  { key: "smith", factor: 0.95 },
];

/** Vertical-pull implements. */
const VERTICAL_PULL_IMPLEMENTS: ImplementOption[] = [
  { key: "bodyweight", factor: 0, note: "load ≈ 95% bodyweight + added weight" },
  { key: "cable", factor: 1.0 },
  { key: "machine", factor: 0.95 },
  { key: "band", factor: 0.6, note: "est. — assistance or resistance" },
];

/** Squat-family implements. */
const SQUAT_IMPLEMENTS: ImplementOption[] = [
  { key: "barbell", factor: 1.0 },
  { key: "smith", factor: 0.9 },
  { key: "machine", factor: 1.25, note: "hack/pendulum — no stabilization cost" },
  { key: "dumbbell", factor: 0.36, note: "goblet — grip/arm-limited" },
  { key: "kettlebell", factor: 0.36, note: "goblet" },
  { key: "bodyweight", factor: 0, note: "load = bodyweight share — see calisthenics tree" },
  { key: "landmine", factor: 0.7 },
];

/** Hinge-family implements. */
const HINGE_IMPLEMENTS: ImplementOption[] = [
  { key: "barbell", factor: 1.0 },
  { key: "dumbbell", factor: 0.45, uni: true, note: "per-hand" },
  { key: "smith", factor: 0.95 },
  { key: "cable", factor: 0.7, note: "pull-through line" },
  { key: "kettlebell", factor: 0.5, note: "swing/one-arm" },
  { key: "machine", factor: 0.95 },
  { key: "bodyweight", factor: 0, note: "back-extension line" },
];

/** Lateral/front raise implements: dumbbell reference (per-hand). */
const RAISE_IMPLEMENTS: ImplementOption[] = [
  { key: "dumbbell", factor: 1.0, uni: true },
  { key: "cable", factor: 0.95, uni: true, note: "constant tension, cuff option" },
  { key: "machine", factor: 1.05, note: "stability lets you load more" },
  { key: "band", factor: 0.7, note: "est." },
  { key: "plate", factor: 0.9, uni: true },
];

/** Flye implements. */
const FLYE_IMPLEMENTS: ImplementOption[] = [
  { key: "cable", factor: 1.0, uni: true, note: "per-hand, constant tension" },
  { key: "machine", factor: 1.15, note: "pec deck — stability" },
  { key: "dumbbell", factor: 1.0, uni: true, note: "per-hand, tension drops at top" },
  { key: "band", factor: 0.6, note: "est." },
];

// ── Hand-written archetypes ───────────────────────────────────────────────
// The major families. position keys are family-local; emphasis ratings are
// 0–3 evidence-ranked (stretch-mediated regional bias literature).

export const ARCHETYPES: Archetype[] = [
  // ═══ BICEPS ═══
  {
    key: "curl", label: "Curl", muscle: "biceps", pattern: "elbow_flexion",
    positions: [
      { key: "behind_body", label: "Arm behind body", note: "long-head bias — stretch under load" },
      { key: "at_side", label: "Arm at side", note: "balanced" },
      { key: "front_body", label: "Arm in front", note: "short-head bias — shortened position" },
    ],
    implements: CURL_IMPLEMENTS,
    variants: [
      { key: "incline", label: "Incline curl", position: "behind_body",
        emphasis: { long_head: 3, short_head: 1, brachialis: 1 },
        note: "deepest stretch of any curl",
        members: ["incline-curl", "incline-curl-30", "incline-curl-60", "incline-hammer-curl"] },
      { key: "bayesian", label: "Bayesian curl", position: "behind_body",
        emphasis: { long_head: 3, short_head: 1, brachialis: 1 },
        note: "incline-stretch with cable's constant tension",
        members: ["bayesian-curl"] },
      { key: "drag", label: "Drag curl", position: "behind_body",
        emphasis: { long_head: 2, short_head: 1, brachialis: 1 },
        note: "elbows driven back — long head, front-delt friendly",
        members: ["drag-curl"] },
      { key: "standing", label: "Standing curl", position: "at_side",
        emphasis: { long_head: 2, short_head: 2, brachialis: 1 },
        members: ["ez-bar-curl", "barbell-curl", "standing-db-curl", "cable-curl", "machine-curl", "biceps-curls-with-dumbbell"] },
      { key: "hammer", label: "Hammer curl", position: "at_side",
        emphasis: { long_head: 1, short_head: 1, brachialis: 3 },
        note: "neutral grip — brachialis + brachioradialis",
        members: ["hammer-curl", "cross-body-hammer", "cable-rope-hammer"] },
      { key: "reverse", label: "Reverse curl", position: "at_side",
        emphasis: { long_head: 0, short_head: 1, brachialis: 3 },
        note: "overhand — brachialis/forearm, weak grip",
        members: ["reverse-curl"] },
      { key: "preacher", label: "Preacher curl", position: "front_body",
        emphasis: { long_head: 1, short_head: 3, brachialis: 1 },
        note: "arm braced in front — strict, short-head bias",
        members: ["preacher-curl", "machine-preacher-curl", "preacher-hammer-curl"] },
      { key: "spider", label: "Spider curl", position: "front_body",
        emphasis: { long_head: 1, short_head: 3, brachialis: 1 },
        note: "prone incline — no cheating possible",
        members: ["spider-curl"] },
      { key: "concentration", label: "Concentration curl", position: "front_body",
        emphasis: { long_head: 1, short_head: 3, brachialis: 1 },
        members: ["concentration-curl"] },
    ],
  },

  // ═══ TRICEPS ═══
  {
    key: "triceps-extension", label: "Triceps extension", muscle: "triceps", pattern: "elbow_extension",
    positions: [
      { key: "overhead", label: "Overhead", note: "long head — shoulder flexed, stretched" },
      { key: "at_side", label: "Arm at side", note: "lateral head" },
      { key: "lying", label: "Lying", note: "long head, heavy" },
    ],
    implements: TRICEPS_IMPLEMENTS,
    variants: [
      { key: "overhead", label: "Overhead extension", position: "overhead",
        emphasis: { long_head: 3, lateral_head: 1, medial_head: 1 },
        note: "largest triceps growth stimulus measured (Maeo 2023 — overhead vs pressdown)",
        members: ["overhead-cable-extension", "overhead-rope-extension", "seated-overhead-rope", "db-overhead-extension", "two-arm-db-overhead", "overhead-bar-extension"] },
      { key: "skullcrusher", label: "Skullcrusher", position: "lying",
        emphasis: { long_head: 3, lateral_head: 1, medial_head: 1 },
        members: ["skullcrusher", "skullcrusher-dumbbells", "behind-head-skullcrusher"] },
      { key: "pressdown", label: "Pressdown", position: "at_side",
        emphasis: { long_head: 1, lateral_head: 3, medial_head: 1 },
        members: ["pressdown", "rope-pressdown", "vbar-pressdown", "cuff-pressdown", "single-arm-pressdown", "reverse-grip-pressdown"] },
      { key: "kickback", label: "Kickback", position: "at_side",
        emphasis: { long_head: 1, lateral_head: 3, medial_head: 1 },
        note: "peak tension at lockout only",
        members: ["cable-kickback", "db-kickback"] },
      { key: "katana", label: "Katana extension", position: "at_side",
        emphasis: { long_head: 3, lateral_head: 1, medial_head: 1 },
        note: "behind-back cable line — long head without shoulder strain",
        members: ["katana-extension"] },
    ],
  },

  // ═══ CHEST PRESS ═══
  {
    key: "bench-press", label: "Bench press", muscle: "chest", pattern: "horizontal_push",
    positions: [
      { key: "flat", label: "Flat" },
      { key: "incline", label: "Incline", note: "upper chest — 15–30° is the sweet spot" },
      { key: "decline", label: "Decline", note: "lower chest" },
    ],
    implements: PRESS_IMPLEMENTS,
    variants: [
      { key: "flat", label: "Flat bench press", position: "flat",
        emphasis: { mid: 3, upper: 1, lower: 1 },
        members: ["barbell-bench-press", "benchpress-dumbbells", "machine-chest-press", "paused-bench", "wide-grip-bench", "cambered-bar-bench", "close-grip-bench", "neutral-grip-db-bench"] },
      { key: "incline", label: "Incline press", position: "incline",
        emphasis: { upper: 3, mid: 2, lower: 0 },
        note: "30° ≈ 88.5% of flat load; 45° ≈ 78% (Rodríguez-Ridao 2020)",
        members: ["incline-dumbbell-press", "incline-bench-15", "incline-bench-30", "incline-bench-45", "incline-db-45", "smith-incline-press", "machine-incline-press", "reverse-grip-incline-press"] },
      { key: "decline", label: "Decline press", position: "decline",
        emphasis: { lower: 3, mid: 2, upper: 0 },
        members: ["decline-bench-press"] },
      { key: "pushup", label: "Push-up", position: "flat",
        emphasis: { mid: 3, upper: 1, lower: 1 },
        note: "load = ~64% bodyweight — see calisthenics tree for the full progression",
        members: ["deficit-pushup", "weighted-pushup", "pushups", "push-up-wide"] },
    ],
  },

  // ═══ CHEST FLYE ═══
  {
    key: "flye", label: "Flye", muscle: "chest", pattern: "horizontal_flye",
    positions: [
      { key: "mid", label: "Mid line" },
      { key: "low_high", label: "Low → high", note: "upper chest" },
      { key: "high_low", label: "High → low", note: "lower chest" },
    ],
    implements: FLYE_IMPLEMENTS,
    variants: [
      { key: "standard", label: "Flye", position: "mid",
        members: ["cable-flye", "pec-deck", "dumbbell-flye", "kneeling-cable-flye"] },
      { key: "low-to-high", label: "Low-to-high flye", position: "low_high",
        emphasis: { upper: 3, mid: 1 },
        members: ["low-to-high-cable-flye", "incline-cable-flye"] },
      { key: "high-to-low", label: "High-to-low flye", position: "high_low",
        emphasis: { lower: 3, mid: 1 },
        members: ["high-to-low-cable-flye"] },
      { key: "press-around", label: "Press-around", position: "mid",
        note: "press + flye hybrid — inner chest stays loaded",
        members: ["cable-press-around"] },
    ],
  },

  // ═══ VERTICAL PULL ═══
  {
    key: "vertical-pull", label: "Pulldown / pull-up", muscle: "lats", pattern: "vertical_pull",
    positions: [
      { key: "wide", label: "Wide / overhand", note: "shorter range, upper lats" },
      { key: "neutral", label: "Neutral / close", note: "deepest lat stretch" },
      { key: "single", label: "Single arm", note: "longest range, unilateral" },
    ],
    implements: VERTICAL_PULL_IMPLEMENTS,
    variants: [
      { key: "pulldown-wide", label: "Wide pulldown", position: "wide",
        members: ["wide-grip-pulldown"] },
      { key: "pulldown-neutral", label: "Neutral pulldown", position: "neutral",
        emphasis: { lats: 3 },
        note: "deepest stretch + longest range of the pulldowns",
        members: ["neutral-grip-pulldown"] },
      { key: "pulldown-single", label: "Single-arm pulldown", position: "single",
        members: ["half-kneeling-pulldown"] },
      { key: "pull-up", label: "Pull-up", position: "wide",
        note: "load ≈ 95% bodyweight + belt weight",
        members: ["pull-up", "chin-up", "scapular-pullup"] },
      { key: "pullover", label: "Pullover", position: "neutral",
        note: "pure shoulder extension — no biceps",
        members: ["cable-pullover", "db-pullover", "straight-arm-pulldown"] },
    ],
  },

  // ═══ ROW ═══
  {
    key: "row", label: "Row", muscle: "mid_back", pattern: "horizontal_pull",
    positions: [
      { key: "supported", label: "Chest supported", note: "zero lower-back tax" },
      { key: "free", label: "Free standing", note: "erectors work too" },
      { key: "seated", label: "Seated cable" },
    ],
    implements: ROW_IMPLEMENTS,
    variants: [
      { key: "chest-supported", label: "Chest-supported row", position: "supported",
        members: ["chest-supported-row", "tbar-row", "seal-row"] },
      { key: "seated-cable", label: "Seated cable row", position: "seated",
        members: ["seated-cable-row"] },
      { key: "barbell-row", label: "Barbell row", position: "free",
        members: ["deficit-pendlay-row", "pendlay-row", "barbell-row-overhand", "barbell-row-underhand", "yates-row"] },
      { key: "dumbbell-row", label: "Dumbbell row", position: "free",
        members: ["bent-dumbbell-row", "kroc-row"] },
      { key: "landmine-row", label: "Meadows / landmine row", position: "free",
        members: ["meadows-row"] },
    ],
  },

  // ═══ OVERHEAD PRESS ═══
  {
    key: "ohp", label: "Overhead press", muscle: "front_delts", pattern: "vertical_push",
    positions: [
      { key: "seated", label: "Seated", note: "stricter" },
      { key: "standing", label: "Standing" },
    ],
    implements: [
      { key: "barbell", factor: 1.0 },
      { key: "dumbbell", factor: 0.44, uni: true, note: "per-hand" },
      { key: "machine", factor: 0.9 },
      { key: "smith", factor: 0.95 },
      { key: "landmine", factor: 0.55, uni: true },
      { key: "cable", factor: 0.4, uni: true },
    ],
    variants: [
      { key: "barbell-ohp", label: "Barbell OHP", position: "standing",
        members: ["barbell-ohp", "push-press", "z-press"] },
      { key: "db-press", label: "Dumbbell shoulder press", position: "seated",
        members: ["seated-db-press", "standing-db-press", "arnold-press"] },
      { key: "machine-press", label: "Machine shoulder press", position: "seated",
        members: ["machine-shoulder-press"] },
      { key: "landmine-press", label: "Landmine press", position: "standing",
        note: "arced path — shoulder-friendly",
        members: ["landmine-press"] },
    ],
  },

  // ═══ LATERAL RAISE ═══
  {
    key: "lateral-raise", label: "Lateral raise", muscle: "side_delts", pattern: "lateral_raise",
    positions: [
      { key: "standard", label: "Standard" },
      { key: "lean_in", label: "Lean-in", note: "bigger range overhead" },
      { key: "behind_back", label: "Behind back", note: "stretch-position bias" },
    ],
    implements: RAISE_IMPLEMENTS,
    variants: [
      { key: "standard", label: "Lateral raise", position: "standard",
        members: ["db-lateral-raise", "cable-lateral-raise", "machine-lateral-raise", "seated-strict-lateral", "scaption-raise"] },
      { key: "lean-in", label: "Lean-in lateral raise", position: "lean_in",
        members: ["leanin-lateral-raise"] },
      { key: "behind-back", label: "Behind-back lateral raise", position: "behind_back",
        members: ["behind-back-db-lateral", "cuffed-lateral-raise"] },
      { key: "y-raise", label: "Y-raise", position: "standard",
        members: ["cable-y-raise", "prone-incline-lateral"] },
    ],
  },

  // ═══ REAR FLYE ═══
  {
    key: "rear-flye", label: "Rear-delt flye", muscle: "rear_delts", pattern: "rear_flye",
    implements: FLYE_IMPLEMENTS,
    variants: [
      { key: "standard", label: "Rear flye",
        members: ["reverse-pec-deck", "reverse-cable-crossover", "prone-rear-flye", "bent-over-rear-flye", "cable-crossbody-rear-flye", "single-arm-cable-rear-flye"] },
      { key: "face-pull", label: "Face pull",
        note: "rear delts + rotator cuff — shoulder health staple",
        members: ["rope-face-pull", "seated-face-pull", "face-pull-to-forehead", "face-pull-er"] },
    ],
  },

  // ═══ SQUAT ═══
  {
    key: "squat", label: "Squat", muscle: "quads", pattern: "squat",
    positions: [
      { key: "free", label: "Free weight" },
      { key: "machine", label: "Machine", note: "no stabilization — more quad per rep" },
      { key: "single_leg", label: "Single leg" },
    ],
    implements: SQUAT_IMPLEMENTS,
    variants: [
      { key: "back-squat", label: "Back squat", position: "free",
        members: ["back-squat", "squats", "pause-squat", "front-squat", "zercher-squat"] },
      { key: "hack", label: "Hack squat", position: "machine",
        note: "≈ 1.25× back-squat load — no stabilization cost",
        members: ["hack-squat", "pendulum-squat", "smith-squat"] },
      { key: "split-squat", label: "Split squat / BSS", position: "single_leg",
        members: ["bulgarian-split-squat"] },
      { key: "goblet", label: "Goblet squat", position: "free",
        note: "≈ 0.36× back squat — grip/arm limited",
        members: ["goblet-squat"] },
      { key: "pistol", label: "Pistol squat", position: "single_leg",
        note: "bodyweight — full progression in the calisthenics tree",
        members: ["pistol-squat"] },
      { key: "sissy", label: "Sissy squat", position: "free",
        note: "maximal knee flexion — quad isolation, bodyweight",
        members: ["sissy-squat"] },
    ],
  },

  // ═══ LEG PRESS ═══
  {
    key: "leg-press", label: "Leg press", muscle: "quads", pattern: "leg_press",
    positions: [
      { key: "standard", label: "Standard sled" },
      { key: "foot_high", label: "Feet high", note: "more glute/ham" },
      { key: "foot_low", label: "Feet low", note: "more quad" },
    ],
    implements: [
      { key: "machine", factor: 1.0, note: "sled weight — not comparable to squat kg" },
    ],
    variants: [
      { key: "standard", label: "Leg press", position: "standard",
        members: ["leg-press"] },
    ],
  },

  // ═══ KNEE EXTENSION ═══
  {
    key: "leg-extension", label: "Leg extension", muscle: "quads", pattern: "knee_extension",
    implements: [
      { key: "machine", factor: 1.0 },
      { key: "cable", factor: 0.6, note: "ankle strap" },
      { key: "band", factor: 0.5, note: "est." },
      { key: "bodyweight", factor: 0, note: "reverse nordic — bodyweight lever" },
    ],
    variants: [
      { key: "standard", label: "Leg extension",
        members: ["leg-extension", "reclined-leg-extension", "single-leg-extension"] },
      { key: "reverse-nordic", label: "Reverse nordic",
        note: "bodyweight quad isolation — brutal stretch",
        members: ["reverse-nordic"] },
    ],
  },

  // ═══ LEG CURL ═══
  {
    key: "leg-curl", label: "Leg curl", muscle: "hamstrings", pattern: "knee_flexion",
    positions: [
      { key: "seated", label: "Seated", note: "hip flexed — longer muscle, more growth (Maeo 2021)" },
      { key: "lying", label: "Lying" },
      { key: "standing", label: "Standing" },
    ],
    implements: [
      { key: "machine", factor: 1.0 },
      { key: "cable", factor: 0.6, note: "ankle strap" },
      { key: "band", factor: 0.5, note: "est." },
      { key: "bodyweight", factor: 0, note: "nordic — bodyweight lever, mostly eccentric" },
    ],
    variants: [
      { key: "seated", label: "Seated leg curl", position: "seated",
        members: ["seated-leg-curl"] },
      { key: "lying", label: "Lying leg curl", position: "lying",
        members: ["lying-leg-curl", "leg-curl-toes-out", "leg-curl-toes-in"] },
      { key: "standing", label: "Standing leg curl", position: "standing",
        members: ["standing-leg-curl"] },
      { key: "nordic", label: "Nordic curl", position: "lying",
        note: "bodyweight eccentric — strongest hamstring stimulus measured",
        members: ["nordic-curl", "glute-ham-raise"] },
    ],
  },

  // ═══ HINGE ═══
  {
    key: "hinge", label: "Hinge / deadlift", muscle: "hamstrings", pattern: "hinge",
    positions: [
      { key: "conventional", label: "Conventional" },
      { key: "sumo", label: "Sumo", note: "≈ 97% of conventional — more quads, less back" },
      { key: "romanian", label: "Romanian", note: "hamstring stretch, no floor pull" },
    ],
    implements: HINGE_IMPLEMENTS,
    variants: [
      { key: "deadlift", label: "Deadlift", position: "conventional",
        members: ["deadlift", "trap-bar-deadlift"] },
      { key: "sumo", label: "Sumo deadlift", position: "sumo",
        members: ["sumo-deadlift"] },
      { key: "rdl", label: "Romanian deadlift", position: "romanian",
        members: ["rdl", "rdl-hamstrings", "stiff-leg-deadlift", "single-leg-rdl", "deficit-rdl"] },
      { key: "good-morning", label: "Good morning", position: "romanian",
        members: ["good-morning", "good-morning-ham"] },
      { key: "hip-thrust", label: "Hip thrust", position: "romanian",
        emphasis: { glutes: 3 },
        members: ["hip-thrust", "cable-pull-through", "back-extension-glute", "reverse-hyper", "kb-swing"] },
    ],
  },

  // ═══ LUNGE ═══
  {
    key: "lunge", label: "Lunge", muscle: "glutes", pattern: "lunge",
    implements: [
      { key: "dumbbell", factor: 1.0, uni: true, note: "per-hand" },
      { key: "barbell", factor: 1.1 },
      { key: "smith", factor: 1.05 },
      { key: "bodyweight", factor: 0 },
      { key: "kettlebell", factor: 0.9, uni: true },
    ],
    variants: [
      { key: "walking", label: "Walking lunge",
        members: ["walking-lunge"] },
      { key: "reverse", label: "Reverse lunge",
        members: ["reverse-lunge", "deficit-reverse-lunge"] },
      { key: "front-foot-elevated", label: "Front-foot-elevated lunge",
        note: "deepest glute stretch of the lunges",
        members: ["ffe-lunge"] },
      { key: "step-up", label: "Step-up",
        members: ["high-step-up"] },
    ],
  },

  // ═══ CALF RAISE ═══
  {
    key: "calf-raise", label: "Calf raise", muscle: "gastroc", pattern: "plantar_flexion",
    positions: [
      { key: "straight_knee", label: "Straight knee", note: "gastroc — stretched" },
      { key: "bent_knee", label: "Bent knee", note: "soleus" },
    ],
    implements: [
      { key: "machine", factor: 1.0 },
      { key: "smith", factor: 0.95 },
      { key: "dumbbell", factor: 0.6, uni: true, note: "per-hand, single-leg option" },
      { key: "bodyweight", factor: 0 },
      { key: "leg_press_sled" as ImplementKey, factor: 0.9, note: "on the press sled" },
    ],
    variants: [
      { key: "standing", label: "Standing calf raise", position: "straight_knee",
        emphasis: { gastroc: 3, soleus: 1 },
        members: ["standing-calf-raise", "leg-press-calf", "donkey-calf", "smith-calf-raise", "single-leg-calf"] },
      { key: "seated", label: "Seated calf raise", position: "bent_knee",
        emphasis: { gastroc: 1, soleus: 3 },
        members: ["seated-calf-raise"] },
    ],
  },

  // ═══ ABS: CRUNCH ═══
  {
    key: "crunch", label: "Crunch / sit-up", muscle: "upper_abs", pattern: "spinal_flexion",
    implements: [
      { key: "cable", factor: 1.0, note: "kneeling — heaviest progressive ab load" },
      { key: "machine", factor: 0.95 },
      { key: "bodyweight", factor: 0 },
      { key: "plate", factor: 0.5, note: "held at chest" },
      { key: "band", factor: 0.5, note: "est." },
    ],
    variants: [
      { key: "cable-crunch", label: "Cable crunch",
        members: ["kneeling-cable-crunch", "lat-pulldown-crunch", "standing-cable-crunch"] },
      { key: "machine-crunch", label: "Machine crunch",
        members: ["machine-crunch", "ab-crunch-machine"] },
      { key: "floor-crunch", label: "Floor crunch / sit-up",
        members: ["ab-mat-crunch", "janda-situp", "mcgill-curl-up", "3-4-sit-up"] },
    ],
  },

  // ═══ ABS: REVERSE / RAISE ═══
  {
    key: "reverse-crunch", label: "Reverse crunch / leg raise", muscle: "lower_abs", pattern: "pelvic_curl",
    implements: [
      { key: "bodyweight", factor: 0 },
      { key: "band", factor: 0.5, note: "est." },
    ],
    variants: [
      { key: "reverse-crunch", label: "Reverse crunch",
        members: ["reverse-crunch-abmat", "banded-reverse-crunch"] },
      { key: "hanging-raise", label: "Hanging leg raise",
        note: "biggest lower-ab load — grip-limited",
        members: ["captains-chair-raise", "garhammer-raise", "stabilized-hanging-raise", "hanging-leg-raise"] },
    ],
  },

  // ═══ ABS: ANTI-EXTENSION ═══
  {
    key: "anti-extension", label: "Anti-extension (wheel/plank)", muscle: "abs", pattern: "anti_extension",
    implements: [
      { key: "bodyweight", factor: 0 },
      { key: "barbell", factor: 0.4, note: "plate-loaded barbell rollout" },
    ],
    variants: [
      { key: "ab-wheel", label: "Ab wheel / rollout",
        members: ["ab-wheel", "barbell-rollout", "standing-ab-wheel", "ab-roller"] },
      { key: "hollow", label: "Hollow body / dead bug",
        members: ["hollow-body-hold", "dead-bug"] },
      { key: "dragon-flag", label: "Dragon flag",
        note: "calisthenics tree — lever progression",
        members: ["dragon-flag"] },
    ],
  },

  // ═══ TRAPS ═══
  {
    key: "shrug", label: "Shrug", muscle: "mid_back", pattern: "scapular_elevation",
    positions: [
      { key: "front", label: "Bar in front", note: "classic — upper traps" },
      { key: "behind", label: "Bar behind body", note: "scapular retraction added — mid traps join" },
      { key: "incline", label: "Incline/overhead", note: "lower-trap line of pull" },
    ],
    implements: [
      { key: "barbell", factor: 1.0 },
      { key: "dumbbell", factor: 0.48, uni: true, note: "per-hand — neutral grip, no thigh collision" },
      { key: "smith", factor: 1.05, note: "stable vertical path" },
      { key: "machine", factor: 0.95, note: "calf-raise machine shrugs included" },
      { key: "cable", factor: 0.85 },
      { key: "kettlebell", factor: 0.45, uni: true, note: "per-hand" },
    ],
    variants: [
      { key: "front", label: "Front shrug", position: "front",
        emphasis: { upper: 3, mid: 1, lower: 0 },
        members: ["barbell-shrug", "db-shrug", "shrug", "cable-shrug", "cable-shrugs", "leverage-shrug", "calf-machine-shoulder-shrug", "trap-bar-shrug"] },
      { key: "behind-back", label: "Behind-the-back shrug", position: "behind",
        emphasis: { upper: 2, mid: 2, lower: 0 },
        members: ["barbell-shrug-behind-the-back", "behind-back-shrug", "smith-machine-behind-the-back-shrug"] },
      { key: "incline", label: "Incline shrug", position: "incline",
        emphasis: { upper: 1, mid: 2, lower: 2 },
        note: "chest on incline bench — lower-trap line",
        members: ["incline-db-shrug", "kelso-shrug", "middle-back-shrug", "overhead-shrug"] },
    ],
  },
  {
    key: "upright-row", label: "Upright row", muscle: "mid_back", pattern: "scapular_elevation",
    positions: [],
    implements: [
      { key: "barbell", factor: 1.0 },
      { key: "ez", factor: 0.97, note: "kinder wrists" },
      { key: "dumbbell", factor: 0.45, uni: true, note: "per-hand — free path is shoulder-safer" },
      { key: "cable", factor: 0.85, note: "constant tension" },
      { key: "smith", factor: 0.95 },
      { key: "kettlebell", factor: 0.42, uni: true, note: "per-hand" },
      { key: "band", factor: 0.6, note: "est." },
    ],
    variants: [
      { key: "standard", label: "Upright row",
        emphasis: { upper: 2, mid: 1 },
        note: "wide grip > narrow for shoulder comfort — stop at chest height",
        members: ["standing-dumbbell-upright-row", "smith-machine-upright-row", "smith-machine-one-arm-upright-row", "dumbbell-one-arm-upright-row", "upright-row-with-bands", "low-pulley-row-to-neck"] },
    ],
  },

  // ═══ FOREARMS ═══
  {
    key: "wrist-curl", label: "Wrist curl", muscle: "forearms", pattern: "wrist_flexion",
    positions: [
      { key: "palms_up", label: "Palms up", note: "flexors — the mass builders" },
      { key: "palms_down", label: "Palms down", note: "extensors — half the weight, never skip" },
    ],
    implements: [
      { key: "barbell", factor: 1.0 },
      { key: "dumbbell", factor: 0.48, uni: true, note: "per-hand — full supination range" },
      { key: "cable", factor: 0.9, note: "constant tension" },
    ],
    variants: [
      { key: "flexion", label: "Wrist curl (palms up)", position: "palms_up",
        emphasis: { flexors: 3, extensors: 0 },
        note: "let the bar roll to the fingertips at the bottom for full ROM",
        members: ["wrist-curl", "palms-up-barbell-wrist-curl-over-a-bench", "palms-up-dumbbell-wrist-curl-over-a-bench", "seated-palm-up-barbell-wrist-curl", "seated-dumbbell-palms-up-wrist-curl", "seated-one-arm-dumbbell-palms-up-wrist-curl", "cable-wrist-curl", "db-wrist-curl", "seated-two-arm-palms-up-low-pulley-wrist-curl", "standing-palms-up-barbell-behind-the-back-wrist-curl", "behind-back-wrist-curl"] },
      { key: "extension", label: "Reverse wrist curl (palms down)", position: "palms_down",
        emphasis: { flexors: 0, extensors: 3 },
        note: "~half the flexor weight — the side that prevents elbow issues",
        members: ["reverse-wrist-curl", "palms-down-wrist-curl-over-a-bench", "palms-down-dumbbell-wrist-curl-over-a-bench", "seated-dumbbell-palms-down-wrist-curl", "seated-palms-down-barbell-wrist-curl", "seated-one-arm-dumbbell-palms-down-wrist-curl"] },
      { key: "roller", label: "Wrist roller",
        emphasis: { flexors: 2, extensors: 2 },
        note: "both directions — brutal pump",
        members: ["wrist-roller", "wrist-roller-830"] },
    ],
  },
  {
    key: "grip-hold", label: "Grip hold / carry", muscle: "grip", pattern: "isometric_grip",
    positions: [
      { key: "support", label: "Support grip", note: "hanging — dead hangs, carries" },
      { key: "crush", label: "Crushing grip", note: "grippers" },
      { key: "pinch", label: "Pinch grip", note: "thumb + fingers — plates, blocks" },
    ],
    implements: [
      { key: "bodyweight", factor: 0, note: "hangs — load is BW share" },
      { key: "plate", factor: 1.0 },
      { key: "barbell", factor: 1.0, note: "holds and carries" },
      { key: "other", factor: 0.8, note: "grippers, hangboard edges" },
    ],
    variants: [
      { key: "dead-hang", label: "Dead hang", position: "support",
        emphasis: { grip: 2, fingers: 1 },
        members: ["dead-hang", "active-hang", "hang", "one-arm-dead-hang", "one-handed-hang"] },
      { key: "carry", label: "Farmer's carry", position: "support",
        emphasis: { grip: 3 },
        note: "heaviest support-grip load available",
        members: ["farmer-s-walk", "farmers-carry"] },
      { key: "crush", label: "Gripper crush", position: "crush",
        emphasis: { grip: 2, fingers: 2 },
        members: ["gripper-crush"] },
      { key: "pinch", label: "Pinch hold", position: "pinch",
        emphasis: { fingers: 3, grip: 1 },
        note: "the grip type dead hangs don't cover",
        members: ["plate-pinch", "plate-pinch-518", "pinch-block-hang"] },
      { key: "hangboard", label: "Hangboard", position: "support",
        emphasis: { fingers: 3 },
        note: "climbing-specific finger loading — edge depth progression",
        members: ["hangboard-half-crimp", "hangboard-max-hang", "hangboard-one-arm", "hangboard-repeaters"] },
    ],
  },

  // ═══ NECK ═══
  {
    key: "neck-curl", label: "Neck curl / extension", muscle: "neck", pattern: "neck_flexion",
    positions: [
      { key: "front", label: "Front (flexion)", note: "SCM + deep flexors" },
      { key: "back", label: "Back (extension)", note: "upper-trap neck fibers, suboccipitals" },
      { key: "side", label: "Sides (lateral)", note: "scalenes" },
    ],
    implements: [
      { key: "plate", factor: 1.0, note: "towel + plate on forehead — the classic" },
      { key: "bodyweight", factor: 0, note: "iso holds — hand resistance" },
      { key: "band", factor: 0.6, note: "est." },
      { key: "machine", factor: 0.95, note: "4-way neck machine, harness" },
    ],
    variants: [
      { key: "flexion", label: "Neck flexion", position: "front",
        emphasis: { front: 3 },
        members: ["neck-flexion", "harness-neck-flexion", "partner-neck-curl", "lying-face-up-plate-neck-resistance"] },
      { key: "extension", label: "Neck extension", position: "back",
        emphasis: { back: 3 },
        note: "start light — the most neglected muscle in the book",
        members: ["neck-extension", "harness-neck-extension", "banded-neck-extension", "seated-head-harness-neck-resistance", "lying-face-down-plate-neck-resistance", "prone-neck-y-lift"] },
      { key: "lateral", label: "Lateral neck", position: "side",
        emphasis: { side: 3 },
        members: ["neck-lateral", "isometric-neck-exercise-sides"] },
      { key: "isometric", label: "Isometric / 4-way",
        emphasis: { front: 1, back: 1, side: 1 },
        members: ["iso-neck-4way", "isometric-neck-exercise-front-and-back", "neck-4way-machine", "neck-press", "chin-tuck"] },
    ],
  },

  // ═══ GLUTE MED ═══
  {
    key: "hip-abduction", label: "Hip abduction", muscle: "glute_med", pattern: "hip_abduction",
    positions: [
      { key: "seated", label: "Seated machine", note: "lean forward isolates med/min" },
      { key: "standing", label: "Standing / cable", note: "free path, stability cost" },
      { key: "lying", label: "Lying raise", note: "bodyweight — side-lying" },
    ],
    implements: [
      { key: "machine", factor: 1.0 },
      { key: "cable", factor: 0.5, uni: true, note: "per-leg, ankle cuff" },
      { key: "band", factor: 0.5, note: "est." },
      { key: "bodyweight", factor: 0 },
    ],
    variants: [
      { key: "machine", label: "Abduction machine", position: "seated",
        emphasis: { glute_med: 3 },
        note: "lean forward for med/min, back lets glute max take over",
        members: ["hip-abduction-machine", "abduction", "abduction-lean-back", "abduction-upright"] },
      { key: "cable", label: "Cable abduction", position: "standing",
        emphasis: { glute_med: 2 },
        members: ["cable-hip-abduction"] },
      { key: "lying", label: "Side-lying raise", position: "lying",
        emphasis: { glute_med: 2 },
        members: ["side-leg-raises", "rear-leg-raises", "band-hip-adductions"] },
    ],
  },

  // ═══ ADDUCTORS ═══
  {
    key: "hip-adduction", label: "Hip adduction", muscle: "adductors", pattern: "hip_adduction",
    positions: [
      { key: "seated", label: "Seated machine", note: "loadable, progressive" },
      { key: "plank", label: "Copenhagen plank", note: "bodyweight lever — adductor hypertrophy king" },
    ],
    implements: [
      { key: "machine", factor: 1.0 },
      { key: "cable", factor: 0.5, uni: true, note: "per-leg" },
      { key: "band", factor: 0.5, note: "est." },
      { key: "bodyweight", factor: 0, note: "copenhagen — BW lever" },
    ],
    variants: [
      { key: "machine", label: "Adduction machine", position: "seated",
        members: ["adduction"] },
      { key: "copenhagen", label: "Copenhagen plank", position: "plank",
        note: "short lever first, long lever when strong — the injury-prevention standard",
        members: ["copenhagen-long", "copenhagen-short", "slider-adduction"] },
    ],
  },

  // ═══ HIP FLEXORS ═══
  {
    key: "hip-flexion", label: "Hip flexor raise", muscle: "hip_flexors", pattern: "hip_flexion",
    positions: [],
    implements: [
      { key: "bodyweight", factor: 0 },
      { key: "band", factor: 0.5, note: "est." },
      { key: "cable", factor: 0.5, uni: true, note: "per-leg, ankle cuff" },
    ],
    variants: [
      { key: "lying-raise", label: "Lying/hanging leg raise (hip flexor bias)",
        note: "no posterior tilt = pure hip flexor; tilt the pelvis and abs take over",
        members: ["lying-straight-leg-raise", "flat-bench-lying-leg-raise", "front-leg-raises", "standing-hip-flexors", "hanging-knee-raise"] },
    ],
  },

  // ═══ TIBIALIS ═══
  {
    key: "tibialis-raise", label: "Tibialis raise", muscle: "tibialis", pattern: "dorsiflexion",
    positions: [],
    implements: [
      { key: "bodyweight", factor: 0, note: "wall lean version" },
      { key: "machine", factor: 1.0, note: "tib bar / dorsiflexion machine" },
      { key: "band", factor: 0.5, note: "est." },
    ],
    variants: [
      { key: "raise", label: "Tibialis raise",
        note: "shin splints' opposite — the only front-shin builder",
        members: ["tibialis-raise", "tibialis"] },
    ],
  },
];

// ── Auto-filing — every slug lands somewhere ───────────────────────────────

export interface Filing {
  archetypeKey: string;      // hand-written archetype, or auto cluster key
  variantKey: string | null; // null = filed loose, no confident variant
  implementKey: ImplementKey;
  exact: boolean;            // true = hand-mapped member, false = heuristic
}

const IMPLEMENT_SYNONYMS: [RegExp, ImplementKey][] = [
  [/ez[- ]bar|ez-curl|ezbar/i, "ez"],
  [/barbell/i, "barbell"],
  [/dumbbell|\bdb\b|db-/i, "dumbbell"],
  [/cable|pulley|cuff/i, "cable"],
  [/smith/i, "smith"],
  [/machine|lever(?!age)|pec-deck|t-bar|tbar/i, "machine"],
  [/kettlebell|\bkb\b/i, "kettlebell"],
  [/band|elastic/i, "band"],
  [/landmine|meadows/i, "landmine"],
  [/plate/i, "plate"],
  [/bodyweight|push[- ]?up|pull[- ]?up|chin[- ]?up|dip\b|plank|hang|nordic|pistol|dragon/i, "bodyweight"],
];

export function implementOf(ex: Exercise): ImplementKey {
  const hay = `${ex.slug} ${ex.name}`.toLowerCase();
  for (const [re, key] of IMPLEMENT_SYNONYMS) if (re.test(hay)) return key;
  const eq = (ex.equip ?? "").toLowerCase();
  if (eq in IMPLEMENT_LABEL) return eq as ImplementKey;
  return "other";
}

/** Find which hand-written archetype + variant a slug belongs to, if any. */
export function fileSlug(slug: string, ex: Exercise): Filing {
  // 1. Exact membership in a hand-written variant
  for (const a of ARCHETYPES) {
    for (const v of a.variants) {
      if (v.members.includes(slug)) {
        return { archetypeKey: a.key, variantKey: v.key, implementKey: implementOf(ex), exact: true };
      }
    }
  }
  // 2. Same muscle+pattern as a hand-written archetype → loose member of its
  //    first variant cluster is wrong — instead file under the archetype with
  //    no variant (the picker shows loose members under "more").
  for (const a of ARCHETYPES) {
    if (a.muscle === ex.muscle && a.pattern === ex.pattern) {
      return { archetypeKey: a.key, variantKey: null, implementKey: implementOf(ex), exact: false };
    }
  }
  // 3. No hand-written archetype — auto cluster key. The picker derives these
  //    on the fly so nothing is lost.
  return { archetypeKey: `auto:${ex.muscle}:${ex.pattern}`, variantKey: null, implementKey: implementOf(ex), exact: false };
}

// ── Combo synthesis ────────────────────────────────────────────────────────

export interface ComboCard {
  /** Existing slug when the exact combo is in the bank, else null = synthesized. */
  slug: string | null;
  name: string;
  synthesized: boolean;
  implementFactor: number;
  uni: boolean;
  note?: string;
}

/** Resolve archetype+variant+implement into a concrete exercise.
 *  Exact member match wins; otherwise synthesize the combo with the
 *  implement factor applied (the caller tags it "est."). */
export function resolveCombo(
  archetype: Archetype,
  variant: ArchetypeVariant,
  implement: ImplementKey,
  catalog: Map<string, Exercise>,
): ComboCard {
  const impls = variant.implements ?? archetype.implements;
  const opt = impls.find((i) => i.key === implement) ?? { key: implement, factor: 1 };
  // Exact: a member whose implement matches
  for (const slug of variant.members) {
    const ex = catalog.get(slug);
    if (ex && implementOf(ex) === implement) {
      return { slug, name: ex.name, synthesized: false, implementFactor: opt.factor, uni: opt.uni === true, note: opt.note };
    }
  }
  // Synthesize from the variant's canonical card
  const baseSlug = variant.members[0];
  const baseName = (baseSlug && catalog.get(baseSlug)?.name) || variant.label;
  return {
    slug: null,
    name: `${baseName} — ${IMPLEMENT_LABEL[implement]}`,
    synthesized: true,
    implementFactor: opt.factor,
    uni: opt.uni === true,
    note: opt.note,
  };
}

/** Archetypes for a muscle key, in stable order — hand-written first, then
 *  auto clusters discovered in the catalog. */
export function archetypesForMuscle(muscle: string, catalog: Exercise[]): { hand: Archetype[]; autoClusters: { key: string; pattern: string; count: number }[] } {
  const hand = ARCHETYPES.filter((a) => a.muscle === muscle);
  const covered = new Set(hand.map((a) => a.pattern));
  const autoMap = new Map<string, number>();
  for (const ex of catalog) {
    if (ex.muscle !== muscle || covered.has(ex.pattern)) continue;
    const k = `auto:${ex.muscle}:${ex.pattern}`;
    autoMap.set(k, (autoMap.get(k) ?? 0) + 1);
  }
  return {
    hand,
    autoClusters: [...autoMap.entries()]
      .map(([key, count]) => ({ key, pattern: key.split(":")[2], count }))
      .sort((a, b) => b.count - a.count),
  };
}

/** Implement siblings of a slug inside its archetype variant — the mid-session
 *  cable↔dumbbell↔barbell switcher. Only REAL bank cards are offered
 *  (synthesized combos are a picker concern, not a swap target). Returns
 *  [] when the slug is not an exact member of a hand-written variant. */
export function implementSiblings(
  slug: string,
  catalog: Map<string, Exercise>,
): { implement: ImplementKey; slug: string; name: string }[] {
  const ex = catalog.get(slug);
  if (!ex) return [];
  const filing = fileSlug(slug, ex);
  const out: { implement: ImplementKey; slug: string; name: string }[] = [];
  const seenImpl = new Set<ImplementKey>([filing.implementKey]);
  const push = (memberSlug: string, mex: Exercise) => {
    const impl = implementOf(mex);
    if (seenImpl.has(impl) || out.length >= 4) return;
    seenImpl.add(impl);
    out.push({ implement: impl, slug: memberSlug, name: mex.name });
  };

  if (filing.variantKey) {
    // Exact member — siblings are the variant's other-implement bank cards.
    const arch = ARCHETYPES.find((a) => a.key === filing.archetypeKey);
    const variant = arch?.variants.find((v) => v.key === filing.variantKey);
    if (!arch || !variant) return [];
    for (const memberSlug of variant.members) {
      if (memberSlug === slug) continue;
      const mex = catalog.get(memberSlug);
      if (mex) push(memberSlug, mex);
    }
    return out;
  }

  // Loose filing (heuristic member or auto-cluster) — the honest fallback is
  // the muscle+pattern peer group: same movement, different equipment.
  // Position never mixes because position is encoded in the pattern itself.
  for (const [memberSlug, mex] of catalog) {
    if (memberSlug === slug) continue;
    if (mex.muscle === ex.muscle && mex.pattern === ex.pattern) push(memberSlug, mex);
    if (out.length >= 4) break;
  }
  return out;
}
