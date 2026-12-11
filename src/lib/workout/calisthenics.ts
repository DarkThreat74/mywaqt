/**
 * Calisthenics track — bodyweight load coefficients + skill progression trees.
 *
 * Two kinds of bodyweight work, two kinds of math:
 *
 * 1. CONVERTED — moves that are mechanically near-identical to weighted work
 *    (push-up ≈ bench, pull-up ≈ pulldown, dip ≈ decline press). These get a
 *    force-plate load coefficient and feed the SAME e1RM / ratio / forecast
 *    math as barbell work. Coefficients from Ebben et al. 2011 (force-plate
 *    push-up measurements), verified against the biomechanics literature;
 *    pull-up/dip rows are coaching-consensus estimates, tagged est.
 *
 * 2. SKILL TREES — moves where progress is progression advancement, not load
 *    (front lever, planche, HSPU, flags). No meaningful "kg" exists. Each tree
 *    is an ordered chain of steps with rep/hold targets; difficulty tiers
 *    (Foundation → Elite) replace the weighted efficiency tiers. Muscle volume
 *    credit is shared with the weighted track via each step's volumeMult, so a
 *    lever session costs real recovery in the shared freshness model.
 */

// ── 1. Load coefficients ─────────────────────────────────────────────────
// Fraction of bodyweight actually moving through the prime movers.
// src: "plate" = force-plate measured (Ebben 2011), "est" = coaching consensus.
export interface BwCoeff { coeff: number; src: "plate" | "est"; note?: string }

export const BW_COEFF: Record<string, BwCoeff> = {
  // Push-up ladder — Ebben 2011 force-plate values
  "pushups":                          { coeff: 0.64, src: "plate" },
  "push-up":                          { coeff: 0.64, src: "plate" },
  "push-up-wide":                     { coeff: 0.64, src: "plate", note: "wide grip — same plate load, more pec less triceps" },
  "pushups-close-and-wide-hand-positions": { coeff: 0.64, src: "plate" },
  "diamond-pushup":                   { coeff: 0.64, src: "plate", note: "same load, triceps-biased" },
  "push-ups-close-triceps-position":  { coeff: 0.64, src: "plate" },
  "clock-push-up":                    { coeff: 0.64, src: "plate" },
  "deficit-pushup":                   { coeff: 0.65, src: "est", note: "handles add ROM, not load — small bump for deeper stretch" },
  "push-up-plus":                     { coeff: 0.64, src: "plate" },
  "push-up-to-side-plank":            { coeff: 0.64, src: "plate" },
  // Feet elevated — Ebben 2011: 30.5cm = 70%, 61cm = 74%
  "decline-push-up":                  { coeff: 0.70, src: "plate", note: "feet elevated ~30cm" },
  "push-ups-with-feet-elevated":      { coeff: 0.74, src: "plate", note: "feet elevated ~60cm" },
  "push-ups-with-feet-on-an-exercise-ball": { coeff: 0.70, src: "est", note: "ball instability — same vertical load, more stabilizer cost" },
  // Hands elevated (easier) — Ebben 2011: 30.5cm = 55%, 61cm = 41%
  "incline-push-up":                  { coeff: 0.55, src: "plate", note: "hands elevated ~30cm" },
  "incline-push-up-medium":           { coeff: 0.55, src: "plate" },
  "incline-push-up-wide":             { coeff: 0.55, src: "plate" },
  "incline-push-up-close-grip":       { coeff: 0.55, src: "plate" },
  "incline-push-up-reverse-grip":     { coeff: 0.55, src: "plate" },
  "incline-push-up-depth-jump":       { coeff: 0.55, src: "plate" },
  // Knee push-up — Ebben 2011: 49%
  "knee-push-up":                     { coeff: 0.49, src: "plate" },
  // Vertical pull — arms + scapular movers lift nearly all BW (grip width
  // changes distribution, not total)
  "pull-up":                          { coeff: 0.95, src: "est", note: "forearms supported by bar — ~95% BW" },
  "pullups":                          { coeff: 0.95, src: "est" },
  "chin-up":                          { coeff: 0.95, src: "est", note: "same vertical work, more biceps share" },
  "gironda-sternum-chins":            { coeff: 0.95, src: "est" },
  "eccentric-pullup":                 { coeff: 0.95, src: "est", note: "eccentric-only — same load, lowered not lifted" },
  "band-assisted-pullup":             { coeff: 0.75, src: "est", note: "band assistance varies — 0.75 is mid-band; enter band tension as negative added weight if you know it" },
  "one-arm-chin-up":                  { coeff: 0.97, src: "est", note: "per-arm — near full BW on one arm" },
  "one-arm-dead-hang":                { coeff: 0.97, src: "est" },
  // Dips — torso upright, arms lift nearly all BW
  "dips":                             { coeff: 0.95, src: "est" },
  "dip":                              { coeff: 0.95, src: "est" },
  "dips-chest-version":               { coeff: 0.95, src: "est" },
  "dips-triceps-version":             { coeff: 0.95, src: "est" },
  "bench-dips":                       { coeff: 0.60, src: "est", note: "feet on floor share the load" },
  "bench-dip":                        { coeff: 0.60, src: "est" },
  // Squat-family bodyweight
  "bodyweight-squat":                 { coeff: 0.80, src: "est", note: "shins stay vertical-ish — most of BW over the hips" },
  "pistol-squat":                     { coeff: 0.88, src: "est", note: "per-leg — near full BW on one leg" },
  "kettlebell-pistol-squat":          { coeff: 0.88, src: "est", note: "counterweight actually helps balance — same leg load" },
  "smith-machine-pistol-squat":       { coeff: 0.85, src: "est" },
  "sissy-squat":                      { coeff: 0.55, src: "est", note: "lever arm makes 55% feel brutal — quad isolation" },
  "weighted-sissy-squat":             { coeff: 0.55, src: "est", note: "plus the plate you hold" },
  "nordic-curl":                      { coeff: 0.50, src: "est", note: "torso lever only — the hardest 50% in the gym" },
  "glute-ham-raise":                  { coeff: 0.55, src: "est", note: "longer lever than nordic, some hip extension help" },
  "l-sit-hold":                       { coeff: 0.50, src: "est", note: "support hold — arms carry ~half, compression is skill" },
  "handstand-push-ups":               { coeff: 0.90, src: "est", note: "inverted — near full BW through shoulders; wall version slightly less" },
  "dragon-flag":                      { coeff: 0.65, src: "est", note: "torso lever on the shoulders — the ab lever" },
  "muscle-up":                        { coeff: 0.95, src: "est", note: "pull + dip — full BW through both" },
  "kipping-muscle-up":                { coeff: 0.90, src: "est", note: "hip drive shaves peak pull load" },
};

// Fallback regex for unlisted push-up/pull-up variants in the import tail
const BW_PATTERNS: [RegExp, BwCoeff][] = [
  [/feet.*(elevated|ball)|decline[- ]push/i, { coeff: 0.70, src: "est" }],
  [/incline[- ]push|hands?[- ]elevated/i,    { coeff: 0.55, src: "est" }],
  [/knee[- ]push/i,                           { coeff: 0.49, src: "est" }],
  [/push[- ]?up|pushup/i,                     { coeff: 0.64, src: "est" }],
  [/pull[- ]?up|chin[- ]?up/i,                { coeff: 0.95, src: "est" }],
  [/\bdips?\b/i,                              { coeff: 0.95, src: "est" }],
];

/** Bodyweight coefficient for a slug, or null if it isn't bodyweight work. */
export function bwCoeffFor(slug: string): BwCoeff | null {
  const direct = BW_COEFF[slug];
  if (direct) return direct;
  // Regex fallback must never fire on weighted equipment — "dip-machine" or
  // "cable-pull-through" are NOT bodyweight work despite the substring.
  if (/machine|cable|smith|leverage|barbell|dumbbell|kettlebell|plate/.test(slug)) return null;
  for (const [re, c] of BW_PATTERNS) if (re.test(slug)) return c;
  return null;
}

/**
 * Effective barbell-equivalent load for a bodyweight set.
 * addedKg = what the user logged (belt weight for pull-ups/dips, plate for
 * sissy squats, 0 for plain BW work). Returns null when bodyweight is unknown
 * — the honest answer, better than fabricating a number.
 */
export function effectiveBwLoadKg(slug: string, addedKg: number, bodyweightKg: number | null): number | null {
  if (!bodyweightKg || bodyweightKg <= 0) return null;
  const c = bwCoeffAnywhere(slug);
  if (!c) return addedKg > 0 ? addedKg : null;
  return c.coeff * bodyweightKg + Math.max(0, addedKg);
}

/** Parse a skill-tree synth slug (`skill:treeKey:stepKey`) into tree + step. */
export function stepFromSynth(slug: string): { tree: SkillTree; step: SkillStep; index: number } | null {
  if (!slug.startsWith("skill:")) return null;
  const [, treeKey, stepKey] = slug.split(":");
  const tree = SKILL_TREES.find((t) => t.key === treeKey);
  if (!tree) return null;
  const index = tree.steps.findIndex((s) => s.key === stepKey);
  if (index < 0) return null;
  return { tree, step: tree.steps[index], index };
}

// ── 2. Skill progression trees ───────────────────────────────────────────

// ── 3. Step → media wiring ─────────────────────────────────────────────────
// Most tree steps have no bank exercise of their own, but the pose library
// already covers the positions — each step maps to the exact media file stem
// where it exists, or the nearest same-position donor (marked by reuse).
// Human-flag/one-arm push-up/skin-the-cat use self-authored simplified poses
// (no open-licensed art exists — these are schematic, not Everkinetic style)
// (checked Everkinetic/Open-GYM/workout-guide upstreams) — those stay unmapped
// rather than faking wrong visuals.
export const STEP_MEDIA: Record<string, string> = {
  // human flag — self-authored simplified poses (no licensed art exists)
  "humanflag-tree:vertical-flag": "human-flag-hold",
  "humanflag-tree:tuck-flag": "human-flag-hold",
  "humanflag-tree:straddle-flag": "human-flag-hold",
  "humanflag-tree:full": "human-flag-hold",
  "pullup-tree:typewriter": "typewriter-pullup",
  "pushup-tree:one-arm": "one-arm-push-up",
  "backlever-tree:skin-cat": "skin-the-cat",
  // jump tree — real catalog gifs
  "jump-tree:jump-rope": "fast-skipping",
  "jump-tree:tuck-jump": "knee-tuck-jump",
  "jump-tree:bounding": "alternate-leg-diagonal-bound",
  "jump-tree:box-jump": "box-jumps",
  "jump-tree:depth-jump": "depth-jump-leap",
  // grip tree — real catalog gifs
  "grip-tree:dead-hang": "dead-hang",
  "grip-tree:active-hang": "active-hang",
  "grip-tree:farmers": "farmers-carry",
  // pull-up tree
  "pullup-tree:scap-pull": "scapular-pullup",
  "pullup-tree:weighted": "weighted-pullup",
  "pullup-tree:archer": "commando-pull-up",       // lateral pull — nearest position
  "pullup-tree:one-arm-ecc": "negative-pull-up",  // eccentric pulling, same pattern
  // muscle-up tree
  "muscleup-tree:explosive": "pull-up",           // same pull, higher chest — donor
  "muscleup-tree:straight-bar-dip": "dips",
  // front lever tree
  "frontlever-tree:tuck": "front-lever-tuck",
  "frontlever-tree:adv-tuck": "front-lever-tuck",
  "frontlever-tree:one-leg": "front-lever",
  "frontlever-tree:straddle": "front-lever",
  "frontlever-tree:full": "front-lever",
  // back lever tree — skin-the-cat has no art; lever positions reuse the hold
  "backlever-tree:tuck": "back-lever",
  "backlever-tree:adv-tuck": "back-lever",
  "backlever-tree:one-leg": "back-lever",
  "backlever-tree:straddle": "back-lever",
  "backlever-tree:full": "back-lever",
  // planche tree
  "planche-tree:plank-lean": "planche-lean-hold",
  "planche-tree:frog": "frog-stand",
  "planche-tree:tuck": "tuck-planche",
  "planche-tree:adv-tuck": "tuck-planche",
  "planche-tree:straddle": "dynamic-planche",
  "planche-tree:full": "dynamic-planche",
  // hspu tree
  "hspu-tree:pike": "pike-push-up",
  "hspu-tree:elevated-pike": "feet-elevated-pike-push-up",
  "hspu-tree:deficit-wall": "wall-handstand-push-up",
  "hspu-tree:freestanding": "handstand-push-up",
  // dragon flag tree
  "dragonflag-tree:hollow": "hollow-body-hold",
  "dragonflag-tree:tuck-flag": "dragon-flag",
  "dragonflag-tree:one-leg-flag": "dragon-flag",
  // human flag tree — no open art exists; unmapped on purpose
  // pistol tree
  "pistol-tree:box-pistol": "pistol-squat",
  "pistol-tree:assisted": "pistol-squat",
  "pistol-tree:full": "pistol-squat",
  // nordic tree
  "nordic-tree:eccentric": "nordic-curl",
  "nordic-tree:band": "nordic-curl",
  "nordic-tree:one-leg": "nordic-curl",
  // push-up tree
  "pushup-tree:archer": "archer-push-up",
};

/** Media file stem for a tree step — real bank slug wins, then the curated
 *  donor map. Undefined means no honest visual exists (human flag, planche
 *  fulls for some steps) — the placeholder renders instead of a wrong pose. */
export function stepMediaSlug(treeKey: string, step: SkillStep): string | undefined {
  if (step.slug) return step.slug;
  return STEP_MEDIA[`${treeKey}:${step.key}`];
}

export type DifficultyTier = "foundation" | "intermediate" | "advanced" | "elite";

export const DIFFICULTY_COLORS: Record<DifficultyTier, string> = {
  foundation: "var(--color-tier-b)",
  intermediate: "var(--color-tier-a)",
  advanced: "var(--color-tier-s)",
  elite: "var(--color-tier-m)",
};

export interface SkillStep {
  key: string;             // tree-local key — becomes synth slug when no bank slug
  slug?: string;           // real bank slug when one exists
  name: string;
  target: { reps?: number; holdSec?: number };  // hit this to advance
  minReps?: number;        // below this 3 sessions straight → regress
  tier: DifficultyTier;
  volumeMult: number;      // muscle-volume credit vs a normal weighted set (1.0 = parity)
  coeff?: number;          // BW coefficient when the step also converts (est.)
  cue: string;
}

export interface SkillTree {
  key: string;
  name: string;
  muscles: string[];       // volume credit destinations
  steps: SkillStep[];      // ordered easiest → hardest
  note?: string;
}

export const SKILL_TREES: SkillTree[] = [
  {
    key: "pullup-tree", name: "Pull-up → one-arm", muscles: ["lats", "biceps", "forearms"],
    steps: [
      { key: "dead-hang", slug: "dead-hang", name: "Dead hang", target: { holdSec: 30 }, minReps: 1, tier: "foundation", volumeMult: 0.3, coeff: 0.95, cue: "Full grip, shoulders engaged not loose — build the support base" },
      { key: "scap-pull", name: "Scapular pull-up", target: { reps: 10 }, minReps: 4, tier: "foundation", volumeMult: 0.5, coeff: 0.95, cue: "Straight arms — pull shoulders down away from ears only" },
      { key: "eccentric", slug: "eccentric-pullup", name: "Eccentric pull-up", target: { reps: 8 }, minReps: 3, tier: "foundation", volumeMult: 0.8, coeff: 0.95, cue: "Jump to the top, lower 5 seconds — the negative builds the positive" },
      { key: "band", slug: "band-assisted-pullup", name: "Band-assisted pull-up", target: { reps: 10 }, minReps: 4, tier: "foundation", volumeMult: 0.8, coeff: 0.75, cue: "Full ROM, chest to bar — thin band beats thick band with half reps" },
      { key: "pullup", slug: "pull-up", name: "Pull-up", target: { reps: 12 }, minReps: 4, tier: "intermediate", volumeMult: 1.0, coeff: 0.95, cue: "Dead hang to chest-to-bar, no kip — this is the base everything stands on" },
      { key: "weighted", name: "Weighted pull-up", target: { reps: 8 }, minReps: 3, tier: "advanced", volumeMult: 1.1, coeff: 0.95, cue: "the strongest one-arm predictor: 3RM at +60% BW (elite athlete data) — build the belt number" },
      { key: "archer", name: "Archer pull-up", target: { reps: 6 }, minReps: 2, tier: "advanced", volumeMult: 1.1, coeff: 0.95, cue: "One arm pulls, other stays straight — shift more weight each month" },
      { key: "typewriter", name: "Typewriter pull-up", target: { reps: 5 }, minReps: 2, tier: "advanced", volumeMult: 1.15, coeff: 0.95, cue: "Stay at the top, travel side to side — brutal time under tension" },
      { key: "one-arm-ecc", name: "One-arm eccentric", target: { reps: 5 }, minReps: 2, tier: "elite", volumeMult: 1.2, coeff: 0.97, cue: "Both arms up, one arm down 8+ seconds — the final stepping stone" },
      { key: "one-arm", slug: "one-arm-chin-up", name: "One-arm chin-up", target: { reps: 1 }, tier: "elite", volumeMult: 1.3, coeff: 0.97, cue: "Years of work in one rep — shoulder warm, no half reps" },
    ],
  },
  {
    key: "muscleup-tree", name: "Muscle-up", muscles: ["lats", "triceps", "chest"],
    steps: [
      { key: "pullup-base", slug: "pull-up", name: "Pull-up base", target: { reps: 12 }, minReps: 5, tier: "foundation", volumeMult: 1.0, coeff: 0.95, cue: "You need ~12 strict pull-ups before the transition is possible" },
      { key: "dip-base", slug: "dips", name: "Dip base", target: { reps: 15 }, minReps: 6, tier: "foundation", volumeMult: 1.0, coeff: 0.95, cue: "And ~15 deep dips — the top half is a dip, not a press-out" },
      { key: "explosive", name: "Explosive chest-to-bar", target: { reps: 5 }, minReps: 2, tier: "intermediate", volumeMult: 1.1, coeff: 0.95, cue: "Pull high enough that the bar hits your sternum — height is the whole game" },
      { key: "straight-bar-dip", name: "Straight-bar dip", target: { reps: 8 }, minReps: 3, tier: "intermediate", volumeMult: 1.1, coeff: 0.95, cue: "Dip on top of a single bar — the exact position you'll land in" },
      { key: "kipping", slug: "kipping-muscle-up", name: "Kipping muscle-up", target: { reps: 3 }, minReps: 1, tier: "advanced", volumeMult: 1.1, coeff: 0.90, cue: "Hip pop carries you through the transition — learn the groove first" },
      { key: "strict", slug: "muscle-up", name: "Strict muscle-up", target: { reps: 3 }, minReps: 1, tier: "elite", volumeMult: 1.25, coeff: 0.95, cue: "No kip, slow transition — false grip shortens the lever" },
    ],
  },
  {
    key: "frontlever-tree", name: "Front lever", muscles: ["lats", "abs", "rear_delts"],
    steps: [
      { key: "dead-hang", slug: "dead-hang", name: "Dead hang", target: { holdSec: 45 }, tier: "foundation", volumeMult: 0.3, coeff: 0.95, cue: "Support grip endurance — you can't hold a lever you can't hang from" },
      { key: "tuck", name: "Tuck front lever", target: { holdSec: 15 }, minReps: 1, tier: "foundation", volumeMult: 0.9, coeff: 0.55, cue: "Knees to chest, body horizontal, arms straight — scapulas pulled down" },
      { key: "adv-tuck", name: "Advanced tuck", target: { holdSec: 12 }, minReps: 1, tier: "intermediate", volumeMult: 1.0, coeff: 0.65, cue: "Back flat, knees out to 90° — flat back is what separates adv from tuck" },
      { key: "one-leg", name: "One-leg front lever", target: { holdSec: 10 }, minReps: 1, tier: "advanced", volumeMult: 1.1, coeff: 0.75, cue: "One leg extended, alternate — the longest plateau, expect months" },
      { key: "straddle", name: "Straddle front lever", target: { holdSec: 8 }, minReps: 1, tier: "advanced", volumeMult: 1.15, coeff: 0.85, cue: "Legs wide and straight — wider straddle = shorter lever = easier" },
      { key: "full", name: "Full front lever", target: { holdSec: 5 }, tier: "elite", volumeMult: 1.3, coeff: 0.95, cue: "Body arrow-straight, horizontal — pull the bar to your hips" },
    ],
    note: "Holds, not reps — log hold seconds in the time field.",
  },
  {
    key: "backlever-tree", name: "Back lever", muscles: ["chest", "front_delts", "biceps"],
    steps: [
      { key: "skin-cat", name: "Skin the cat", target: { reps: 5 }, minReps: 1, tier: "foundation", volumeMult: 0.5, coeff: 0.8, cue: "Slow rotation over the bar — shoulder mobility is the limiter here" },
      { key: "tuck", name: "Tuck back lever", target: { holdSec: 15 }, minReps: 1, tier: "foundation", volumeMult: 0.9, coeff: 0.55, cue: "Knees tucked, face-down horizontal — biceps stay under tension, elbows straight" },
      { key: "adv-tuck", name: "Advanced tuck", target: { holdSec: 12 }, minReps: 1, tier: "intermediate", volumeMult: 1.0, coeff: 0.65, cue: "Flat back, hips open — keep arms glued to your sides" },
      { key: "one-leg", name: "One-leg back lever", target: { holdSec: 10 }, minReps: 1, tier: "advanced", volumeMult: 1.1, coeff: 0.75, cue: "Alternate legs — progress is faster here than front lever for most" },
      { key: "straddle", name: "Straddle back lever", target: { holdSec: 8 }, minReps: 1, tier: "advanced", volumeMult: 1.15, coeff: 0.85, cue: "Wide straddle first, close it over months" },
      { key: "full", name: "Full back lever", target: { holdSec: 5 }, tier: "elite", volumeMult: 1.3, coeff: 0.95, cue: "Straight body face-down — the biceps tendon is the weak link, never rush it" },
    ],
  },
  {
    key: "planche-tree", name: "Planche", muscles: ["front_delts", "chest", "abs"],
    steps: [
      { key: "plank-lean", name: "Planche lean", target: { holdSec: 30 }, minReps: 1, tier: "foundation", volumeMult: 0.5, coeff: 0.4, cue: "Plank with shoulders far past hands, arms locked — scapular protraction is everything" },
      { key: "frog", name: "Frog stand", target: { holdSec: 20 }, minReps: 1, tier: "foundation", volumeMult: 0.7, coeff: 0.6, cue: "Knees on elbows, balance on hands — the first handbalance" },
      { key: "tuck", name: "Tuck planche", target: { holdSec: 12 }, minReps: 1, tier: "intermediate", volumeMult: 1.0, coeff: 0.7, cue: "Feet off the floor, knees tucked — lean forward until it balances" },
      { key: "adv-tuck", name: "Advanced tuck", target: { holdSec: 10 }, minReps: 1, tier: "advanced", volumeMult: 1.1, coeff: 0.78, cue: "Flat back — the biggest jump in the tree, train leans alongside" },
      { key: "straddle", name: "Straddle planche", target: { holdSec: 6 }, minReps: 1, tier: "elite", volumeMult: 1.25, coeff: 0.88, cue: "Legs wide and straight — most people's first 'real' planche" },
      { key: "full", name: "Full planche", target: { holdSec: 4 }, tier: "elite", volumeMult: 1.4, coeff: 0.95, cue: "Legs together, body parallel — multi-year elite skill" },
    ],
  },
  {
    key: "hspu-tree", name: "Handstand push-up", muscles: ["front_delts", "side_delts", "triceps"],
    steps: [
      { key: "pike", name: "Pike push-up", target: { reps: 12 }, minReps: 4, tier: "foundation", volumeMult: 0.8, coeff: 0.55, cue: "Hips high, head toward floor between hands — vertical pressing begins" },
      { key: "elevated-pike", name: "Elevated pike push-up", target: { reps: 10 }, minReps: 3, tier: "intermediate", volumeMult: 0.9, coeff: 0.65, cue: "Feet on a box — more BW shifts onto the shoulders" },
      { key: "wall-hspu", slug: "handstand-push-ups", name: "Wall handstand push-up", target: { reps: 8 }, minReps: 2, tier: "advanced", volumeMult: 1.1, coeff: 0.90, cue: "Back to wall, full ROM to head-touch — the wall is balance, not rest" },
      { key: "deficit-wall", name: "Deficit wall HSPU", target: { reps: 5 }, minReps: 2, tier: "advanced", volumeMult: 1.15, coeff: 0.90, cue: "Hands on parallettes/plates — head travels below hand level" },
      { key: "freestanding", name: "Freestanding HSPU", target: { reps: 3 }, tier: "elite", volumeMult: 1.3, coeff: 0.90, cue: "No wall — balance and strength together, the full skill" },
    ],
  },
  {
    key: "dragonflag-tree", name: "Dragon flag", muscles: ["abs", "lats"],
    steps: [
      { key: "hollow", name: "Hollow body hold", target: { holdSec: 30 }, minReps: 1, tier: "foundation", volumeMult: 0.6, coeff: 0.3, cue: "Lower back glued to the floor — the anti-extension base" },
      { key: "tuck-flag", name: "Tuck dragon flag", target: { reps: 8 }, minReps: 3, tier: "intermediate", volumeMult: 0.9, coeff: 0.45, cue: "Knees tucked, lower as one rigid unit — shoulders on the bench, never the neck" },
      { key: "one-leg-flag", name: "One-leg dragon flag", target: { reps: 5 }, minReps: 2, tier: "advanced", volumeMult: 1.05, coeff: 0.55, cue: "One leg straight, alternate — control the bottom half" },
      { key: "full", slug: "dragon-flag", name: "Dragon flag", target: { reps: 5 }, minReps: 1, tier: "advanced", volumeMult: 1.2, coeff: 0.65, cue: "Body straight as a plank — Bruce Lee's move, eccentric-first for months" },
    ],
  },
  {
    key: "humanflag-tree", name: "Human flag", muscles: ["lats", "obliques", "side_delts"],
    steps: [
      { key: "side-plank", name: "Side plank", target: { holdSec: 45 }, minReps: 1, tier: "foundation", volumeMult: 0.4, cue: "Lateral chain base — obliques and shoulder support" },
      { key: "vertical-flag", name: "Vertical flag hold", target: { holdSec: 15 }, minReps: 1, tier: "intermediate", volumeMult: 0.9, coeff: 0.7, cue: "Body vertical on the pole, bottom arm pushes top arm pulls" },
      { key: "tuck-flag", name: "Tuck human flag", target: { holdSec: 10 }, minReps: 1, tier: "advanced", volumeMult: 1.1, coeff: 0.6, cue: "Horizontal but knees tucked — press the bottom arm HARD" },
      { key: "straddle-flag", name: "Straddle human flag", target: { holdSec: 5 }, minReps: 1, tier: "elite", volumeMult: 1.2, coeff: 0.75, cue: "Legs split wide — shorter lever, first horizontal flag" },
      { key: "full", name: "Full human flag", target: { holdSec: 3 }, tier: "elite", volumeMult: 1.35, coeff: 0.85, cue: "Body straight horizontal — one of the rarest skills in the world" },
    ],
  },
  {
    key: "pistol-tree", name: "Pistol squat", muscles: ["quads", "glutes"],
    steps: [
      { key: "bw-squat", slug: "bodyweight-squat", name: "Bodyweight squat base", target: { reps: 30 }, minReps: 10, tier: "foundation", volumeMult: 0.7, coeff: 0.8, cue: "Deep, controlled — you need the ankle mobility first" },
      { key: "box-pistol", name: "Box pistol squat", target: { reps: 8 }, minReps: 3, tier: "intermediate", volumeMult: 1.0, coeff: 0.88, cue: "Sit to a box, stand on one leg — remove the balance fear" },
      { key: "assisted", name: "Assisted pistol", target: { reps: 6 }, minReps: 2, tier: "intermediate", volumeMult: 1.0, coeff: 0.88, cue: "Hold a post lightly — less hand help every week" },
      { key: "full", name: "Pistol squat", target: { reps: 8 }, minReps: 2, tier: "advanced", volumeMult: 1.2, coeff: 0.88, cue: "Full depth, free leg extended — control the negative" },
      { key: "weighted", slug: "kettlebell-pistol-squat", name: "Weighted pistol", target: { reps: 5 }, minReps: 1, tier: "elite", volumeMult: 1.3, coeff: 0.88, cue: "Counterweight out front — load it like a squat once the shape is owned" },
    ],
  },
  {
    key: "nordic-tree", name: "Nordic curl", muscles: ["hamstrings"],
    steps: [
      { key: "eccentric", name: "Nordic eccentric", target: { reps: 5 }, minReps: 2, tier: "intermediate", volumeMult: 1.1, coeff: 0.5, cue: "Lower as slowly as you can, push back up with hands — the negative IS the exercise" },
      { key: "band", name: "Band-assisted nordic", target: { reps: 6 }, minReps: 2, tier: "intermediate", volumeMult: 1.1, coeff: 0.5, cue: "Band around chest helps the way up — concentric starts here" },
      { key: "full", slug: "nordic-curl", name: "Nordic curl", target: { reps: 5 }, minReps: 1, tier: "advanced", volumeMult: 1.3, coeff: 0.5, cue: "Full up AND down under control — strongest hamstring stimulus measured" },
      { key: "one-leg", name: "One-leg nordic", target: { reps: 2 }, tier: "elite", volumeMult: 1.5, coeff: 0.5, cue: "One leg does all the work — almost nobody on earth owns this" },
    ],
  },
  {
    key: "pushup-tree", name: "Push-up → one-arm", muscles: ["chest", "triceps", "front_delts"],
    steps: [
      { key: "incline", slug: "incline-push-up", name: "Incline push-up", target: { reps: 15 }, minReps: 5, tier: "foundation", volumeMult: 0.6, coeff: 0.55, cue: "Hands elevated — lower the surface as you grow" },
      { key: "full", slug: "pushups", name: "Push-up", target: { reps: 20 }, minReps: 6, tier: "foundation", volumeMult: 0.8, coeff: 0.64, cue: "Rigid plank, chest to floor — 20 clean before progressing" },
      { key: "decline", slug: "push-ups-with-feet-elevated", name: "Feet-elevated push-up", target: { reps: 15 }, minReps: 5, tier: "intermediate", volumeMult: 0.95, coeff: 0.74, cue: "74% BW — the plateau-buster for push-up specialists" },
      { key: "archer", name: "Archer push-up", target: { reps: 6 }, minReps: 2, tier: "advanced", volumeMult: 1.1, coeff: 0.8, cue: "One arm bends, other straight — shift the weight over months" },
      { key: "one-arm", name: "One-arm push-up", target: { reps: 3 }, tier: "elite", volumeMult: 1.3, coeff: 0.95, cue: "Feet wide, body rigid — no twisting hips" },
    ],
  },
  // ── Vertical power — plyometric progression, NSCA/Markovic evidence base ──
  // Volume is measured in FOOT CONTACTS, not reps-with-weight: beginner
  // 80-100/session, intermediate 100-120, advanced 120-140 — high-intensity
  // work (depth jumps) capped at 40-60 (Chmielewski/NSCA). Plyometrics improve
  // CMJ +8.7% over 4-12wk (Markovic 2007 meta) and squat+jump combined beats
  // either alone (ES 1.02-1.11, Ulloa-Sanchez 2025) — this tree is the jump
  // half, the squat is the strength half. reps = contacts where applicable.
  {
    key: "jump-tree", name: "Vertical power", muscles: ["quads", "glutes", "gastroc", "soleus"],
    note: "Power is quality, not fatigue — full recovery between sets (2-3 min), stop when jump height drops. After heavy squats wait 4-7 min before jumping: potentiated but not fatigued (PAPE meta, Dobbs 2019).",
    steps: [
      { key: "jump-rope", slug: "fast-skipping", name: "Jump rope rhythm", target: { holdSec: 60 }, minReps: 1, tier: "foundation", volumeMult: 0.4, cue: "60s continuous — the ankle-stiffness and rhythm base everything elastic is built on" },
      { key: "pogo", name: "Pogo hops", target: { reps: 20 }, minReps: 8, tier: "foundation", volumeMult: 0.5, cue: "Stiff ankles, almost no knee bend — short ground contact IS the adaptation, not height" },
      { key: "squat-jump", name: "Squat jump", target: { reps: 10 }, minReps: 4, tier: "intermediate", volumeMult: 0.9, cue: "Full countermovement, max height every rep — log height mentally, stop when it drops" },
      { key: "tuck-jump", slug: "knee-tuck-jump", name: "Tuck jump", target: { reps: 8 }, minReps: 3, tier: "intermediate", volumeMult: 1.0, cue: "Knees to chest, land quiet — quiet landings mean controlled force absorption" },
      { key: "bounding", slug: "alternate-leg-diagonal-bound", name: "Bounding", target: { reps: 20 }, minReps: 8, tier: "advanced", volumeMult: 1.1, cue: "30m stretches building toward 100m/session — horizontal power, single-leg stiffness" },
      { key: "box-jump", slug: "box-jumps", name: "Box jump", target: { reps: 8 }, minReps: 3, tier: "advanced", volumeMult: 1.0, cue: "Step down, never jump down — the jump down is where Achilles injuries live" },
      { key: "depth-jump", slug: "depth-jump-leap", name: "Depth jump", target: { reps: 5 }, minReps: 2, tier: "elite", volumeMult: 1.3, cue: "40-60cm box, explode up on contact — the shock method. Prerequisite: squat ~1.5x BW, max 60 contacts/session" },
    ],
  },
  // ── Grip & finger strength — climbing research base ──────────────────────
  // Tendons adapt 2-3 weeks SLOWER than muscle — finger strength progression
  // is paced in months, not weeks. Hangboard evidence (Lopez-Rivera 2019 RCT):
  // repeaters beat max hangs for endurance (+45% vs +34%), max hangs drive
  // peak force. 18mm+ edges, 13s hangs with a 3s margin, 3min rests.
  {
    key: "grip-tree", name: "Grip & finger strength", muscles: ["forearms", "grip", "fingers"],
    note: "Tendons adapt 2-3 weeks slower than muscle — ramp volume gradually or the elbow pain arrives at week 4-6. Never train fingers fatigued.",
    steps: [
      { key: "dead-hang", slug: "dead-hang", name: "Dead hang", target: { holdSec: 30 }, minReps: 1, tier: "foundation", volumeMult: 0.4, cue: "The support-grip base — shoulders engaged, breathe behind the shield" },
      { key: "active-hang", slug: "active-hang", name: "Active hang", target: { holdSec: 20 }, minReps: 1, tier: "foundation", volumeMult: 0.5, cue: "Shoulders pulled down and in — the scapular position all pulling stands on" },
      { key: "farmers", slug: "farmers-carry", name: "Farmer's carry", target: { holdSec: 40 }, minReps: 1, tier: "intermediate", volumeMult: 1.0, cue: "Heavy bells, tall chest, 40m at a time — support grip under real load" },
      { key: "one-arm-hang", slug: "one-arm-dead-hang", name: "One-arm hang", target: { holdSec: 15 }, minReps: 1, tier: "advanced", volumeMult: 1.1, coeff: 0.97, cue: "Each side — the gateway drug to one-arm pulling strength" },
      { key: "max-hangs", name: "Hangboard max hangs", target: { holdSec: 13 }, minReps: 1, tier: "elite", volumeMult: 1.2, cue: "18mm+ edge, 13s hangs with 3s in reserve, rest 3min — the Lopez protocol, 4-8 week cycles" },
      { key: "repeaters", name: "Hangboard repeaters", target: { reps: 6 }, minReps: 3, tier: "elite", volumeMult: 1.2, cue: "7s on / 3s off x6 per set — beat max hangs for endurance (+45% vs +34%, Lopez-Rivera 2019)" },
    ],
  },
];

/**
 * Coefficient lookup that also understands skill-tree synth slugs
 * (`skill:treeKey:stepKey`) — steps carry their own est. coefficient.
 */
export function bwCoeffAnywhere(slug: string): BwCoeff | null {
  if (slug.startsWith("skill:")) {
    const [, treeKey, stepKey] = slug.split(":");
    const tree = SKILL_TREES.find((t) => t.key === treeKey);
    const step = tree?.steps.find((s) => s.key === stepKey);
    if (step?.coeff != null) return { coeff: step.coeff, src: "est" };
    return null;
  }
  return bwCoeffFor(slug);
}

/** Find the tree + step index for a slug or synth step key. */
export function findInTrees(slugOrKey: string): { tree: SkillTree; index: number } | null {
  for (const tree of SKILL_TREES) {
    const index = tree.steps.findIndex((s) => s.slug === slugOrKey || s.key === slugOrKey);
    if (index >= 0) return { tree, index };
  }
  return null;
}

/** All trees a muscle participates in — for volume accounting and browse. */
export function treesForMuscle(muscle: string): SkillTree[] {
  return SKILL_TREES.filter((t) => t.muscles.includes(muscle));
}

// ── 3. Advancement logic ─────────────────────────────────────────────────
export interface StepPerformance {
  at: string;            // ISO date of session
  reps?: number;         // reps hit at the best set (0 for pure holds)
  holdSec?: number;      // best hold length
  rir?: number | null;
}

export type AdvanceVerdict = "advance" | "hold" | "regress" | "insufficient";

/**
 * Advancement rule (user-approved): hit the step's target at 2 consecutive
 * sessions with RIR ≤ 2 → recommend the next step. Miss minimums 3 sessions
 * straight → recommend stepping down. Otherwise hold. Performances must be
 * for THIS step (callers filter by step key/slug).
 */
export function evaluateProgression(tree: SkillTree, stepIndex: number, perf: StepPerformance[]): {
  verdict: AdvanceVerdict;
  nextStep: SkillStep | null;
  reason: string;
} {
  const step = tree.steps[stepIndex];
  const ordered = [...perf].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)); // newest first
  if (ordered.length < 2) {
    return { verdict: "insufficient", nextStep: null, reason: "Log this step in two sessions to unlock progression tracking" };
  }
  const hit = (p: StepPerformance) => {
    const rirOk = (p.rir ?? 2) <= 2;
    if (step.target.holdSec != null) return rirOk && (p.holdSec ?? 0) >= step.target.holdSec;
    if (step.target.reps != null) return rirOk && (p.reps ?? 0) >= step.target.reps;
    return false;
  };
  const missed = (p: StepPerformance) => {
    // Hold steps: clearly-below-target holds (under half the target) count as
    // misses — the old holdSec===0 test could never fire because hold seconds
    // live in the reps field and are always positive once logged.
    if (step.target.holdSec != null) return (p.holdSec ?? 0) < step.target.holdSec * 0.5;
    if (step.minReps == null) return false;
    return (p.reps ?? 0) < step.minReps;
  };
  // Regression first — safety beats advancement
  if (ordered.length >= 3 && ordered.slice(0, 3).every(missed) && stepIndex > 0) {
    return {
      verdict: "regress",
      nextStep: tree.steps[stepIndex - 1],
      reason: `Below minimums 3 sessions straight — rebuild at ${tree.steps[stepIndex - 1].name} and come back stronger`,
    };
  }
  if (hit(ordered[0]) && hit(ordered[1])) {
    const next = tree.steps[stepIndex + 1] ?? null;
    if (!next) return { verdict: "hold", nextStep: null, reason: `Top of the tree — you own ${step.name}. Maintain, or load it.` };
    const targetDesc = step.target.holdSec != null ? `${step.target.holdSec}s hold` : `${step.target.reps} reps`;
    return { verdict: "advance", nextStep: next, reason: `${targetDesc} hit 2 sessions running at RIR ≤ 2 — time for ${next.name}` };
  }
  return { verdict: "hold", nextStep: null, reason: "Keep working the target — consistency unlocks the next step" };
}
