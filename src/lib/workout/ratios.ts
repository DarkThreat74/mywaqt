// Lift-to-lift e1RM ratios — population defaults from the strength literature.
// variant.slug → ordered parent slugs to try + the fraction of parent weight
// the variant typically moves. Conf = reliability of the ratio (0–1).
// Sources: Rodríguez-Ridao 2020 (incline ladder), Saeterbakken 2011 (DB bench),
// Maeo 2022 (overhead vs pushdown), Rippetoe PPST (OHP), JSCR front squat,
// StrengthLog RDL, FitnessVolt CGBP, Saeterbakken & Fimland 2013 (seated OHP).
export interface RatioLink {
  from: string[];
  /** child fraction of parent weight. For per-hand (dumbbell/unilateral)
   *  children, parents may log different units — per-hand vs barbell total —
   *  so `r` applies to same-unit parents and `rByParent` overrides mixed ones. */
  r: number;
  rByParent?: Record<string, number>;
  conf: number;
  why: string;
}

export const RATIOS: Record<string, RatioLink> = {
  // ── Bench family (flat) ──────────────────────────────────────────────
  "close-grip-bench": { from: ["barbell-bench-press", "bench-press"], r: 0.9, conf: 0.75, why: "narrow grip shifts load to triceps (composite: 0.95 lab / 0.81 logged / 0.92 coaching)" },
  "wide-grip-bench": { from: ["barbell-bench-press", "bench-press"], r: 1.02, conf: 0.55, why: "wider grips are ≥flat bench — most are 0-6% STRONGER wide (Larsen 2019)" },
  "paused-bench": { from: ["barbell-bench-press", "bench-press"], r: 0.925, conf: 0.7, why: "no stretch reflex at the chest — −7.5% logged-data median" },
  "guillotine-press": { from: ["barbell-bench-press", "bench-press"], r: 0.85, conf: 0.6, why: "neck line removes leg drive + pec stretch" },
  "decline-bench-press": { from: ["barbell-bench-press", "bench-press"], r: 1.02, conf: 0.5, why: "decline is flat-or-stronger for most — shorter ROM, more sternal pec" },
  "cambered-bar-bench": { from: ["barbell-bench-press", "bench-press"], r: 0.95, conf: 0.35, why: "deeper stretch costs a few % on the bar" },
  "hex-press": { from: ["benchpress-dumbbells"], r: 0.95, conf: 0.4, why: "per-hand — squeeze press slightly below standard DB press" },
  "svend-press": { from: ["benchpress-dumbbells"], r: 0.35, conf: 0.25, why: "per-hand — squeeze isometric, not a loading lift" },
  // ── Bench incline ladder (Rodríguez-Ridao 2020, n=28, measured 1RMs) ──
  "incline-bench-15": { from: ["barbell-bench-press", "bench-press", "incline-bench-30"], r: 0.885, conf: 0.9, why: "88.5% of flat — measured 1RM (Rodríguez-Ridao 2020)" },
  "incline-bench-30": { from: ["barbell-bench-press", "bench-press", "incline-bench-15"], r: 0.778, conf: 0.9, why: "77.8% of flat — measured 1RM (Rodríguez-Ridao 2020)" },
  "incline-bench-45": { from: ["barbell-bench-press", "bench-press", "incline-bench-30"], r: 0.711, conf: 0.85, why: "71.1% of flat — measured 1RM (Rodríguez-Ridao 2020)" },
  "incline-bench-60": { from: ["barbell-bench-press", "bench-press", "incline-bench-45"], r: 0.641, conf: 0.85, why: "64.1% of flat — measured 1RM (Rodríguez-Ridao 2020)" },
  "reverse-grip-incline-press": { from: ["incline-bench-30", "barbell-bench-press"], r: 0.8, conf: 0.3, why: "reverse grip biases upper pec but limits load — low data" },
  // ── Dumbbell presses (per-hand vs barbell total) ────────────────────
  // DB pair ≈ 0.83× BB bench, level-scaled ~0.70 novice → 0.87 advanced
  // (Saeterbakken 2011; Kalibre & Strength Level aggregates). Per-hand = pair/2.
  "benchpress-dumbbells": { from: ["barbell-bench-press", "bench-press", "machine-chest-press"], r: 0.415, conf: 0.9, why: "per-hand — DB pair = 83% of barbell total (Saeterbakken 2011)" },
  "incline-dumbbell-press": { from: ["benchpress-dumbbells", "incline-bench-30"], r: 0.778, rByParent: { "incline-bench-30": 0.32 }, conf: 0.8, why: "per-hand — same 30° discount; composes to ~0.32 of BB bench" },
  "incline-db-45": { from: ["incline-dumbbell-press", "benchpress-dumbbells"], r: 0.915, conf: 0.5, why: "per-hand — 45°/30° = 71.1/77.8 (Rodríguez-Ridao 2020)" },
  // ── Machine & Smith presses ─────────────────────────────────────────
  "machine-chest-press": { from: ["barbell-bench-press", "bench-press"], r: 0.88, conf: 0.7, why: "0.93 pronated / 0.82 neutral grip vs free bench (Muyor 2019)" },
  "machine-incline-press": { from: ["machine-chest-press", "incline-bench-30", "barbell-bench-press"], r: 0.78, conf: 0.5, why: "incline discount applied to machine press" },
  "smith-press": { from: ["barbell-bench-press", "bench-press"], r: 0.95, conf: 0.7, why: "Smith bench ~5% below free barbell (Cotterman 2005)" },
  "smith-incline-press": { from: ["incline-bench-30", "smith-press", "barbell-bench-press"], r: 0.78, conf: 0.45, why: "incline discount on Smith path" },
  // ── Overhead press family ───────────────────────────────────────────
  "barbell-ohp": { from: ["barbell-bench-press", "bench-press", "incline-bench-45"], r: 0.65, conf: 0.8, why: "no bench support, smaller prime movers (coaching standard ~2/3 bench)" },
  "push-press": { from: ["barbell-ohp", "overhead-press"], r: 1.05, conf: 0.7, why: "dip-drive adds ~3-8% — logged-data median 103% (NOT the +30% myth)" },
  "seated-db-press": { from: ["barbell-ohp", "overhead-press", "barbell-bench-press"], r: 0.44, conf: 0.7, why: "per-hand — seated DB pair ~0.87× standing BB, ÷2 (Saeterbakken & Fimland 2013)" },
  "standing-db-press": { from: ["barbell-ohp", "overhead-press"], r: 0.43, conf: 0.7, why: "per-hand — standing DB pair ~7% below BB, ÷2 (Saeterbakken & Fimland 2013)" },
  "arnold-press": { from: ["seated-db-press", "standing-db-press", "barbell-ohp"], r: 0.9, rByParent: { "barbell-ohp": 0.4 }, conf: 0.4, why: "per-hand — rotation ROM costs ~10% vs strict DB press" },
  "z-press": { from: ["barbell-ohp", "overhead-press"], r: 0.75, conf: 0.4, why: "no leg drive, no back support" },
  "landmine-press": { from: ["barbell-ohp", "overhead-press", "barbell-bench-press"], r: 0.7, conf: 0.35, why: "arced path + fixed pivot — load reads differently vs straight press" },
  "machine-shoulder-press": { from: ["barbell-ohp", "overhead-press"], r: 1.1, conf: 0.55, why: "guided path removes stabilization" },
  // ── Squat family ────────────────────────────────────────────────────
  "front-squat": { from: ["back-squat", "squats", "low-bar-squat"], r: 0.8, conf: 0.85, why: "4-study composite 79-83%; weightlifters reach 0.87-0.91" },
  "low-bar-squat": { from: ["back-squat", "squats", "hack-squat"], r: 1.05, conf: 0.6, why: "posterior chain takes more load" },
  "pause-squat": { from: ["back-squat", "squats"], r: 0.93, conf: 0.6, why: "no stretch reflex in the hole — −7% typical" },
  "one-half-squat": { from: ["back-squat", "squats"], r: 1.15, conf: 0.4, why: "half ROM lifts more than full depth" },
  "zercher-squat": { from: ["back-squat", "squats"], r: 0.85, conf: 0.35, why: "elbow-held bar limits before legs" },
  "safety-bar-squat": { from: ["back-squat", "squats"], r: 1.0, conf: 0.4, why: "SSB ~free squat, camber shifts bias slightly posterior" },
  "belt-squat": { from: ["back-squat", "squats"], r: 0.85, conf: 0.3, why: "no upper-body load but also no assistance — machine-dependent" },
  "pendulum-squat": { from: ["back-squat", "squats"], r: 1.1, conf: 0.3, why: "guided arc + pad support — machine-dependent" },
  "hack-squat": { from: ["back-squat", "squats"], r: 1.25, conf: 0.45, why: "squat ≈ 0.75-0.83× hack sled (machine-dependent)" },
  "smith-squat": { from: ["back-squat", "squats"], r: 1.1, conf: 0.5, why: "free squat ≈ 85-90% of Smith (Cotterman 2005 range)" },
  "sumo-squat": { from: ["back-squat", "squats"], r: 0.95, conf: 0.4, why: "wide stance, slightly less — individual" },
  "cyclist-squat": { from: ["back-squat", "squats"], r: 0.7, conf: 0.3, why: "heels high + narrow stance, quad-only" },
  "spanish-squat": { from: ["back-squat", "squats"], r: 0.75, conf: 0.3, why: "band behind knees, upright quad isolation" },
  "sissy-squat": { from: ["back-squat", "squats"], r: 0.5, conf: 0.3, why: "bodyweight quad isolation, minimal load" },
  "cossack-squat": { from: ["back-squat", "squats"], r: 0.45, conf: 0.3, why: "mobility-limited before strength" },
  "goblet-squat": { from: ["back-squat", "squats"], r: 0.36, conf: 0.45, why: "single DB held at chest — grip-then-leg limited (Endura data)" },
  "bulgarian-split-squat": { from: ["back-squat", "squats"], r: 0.3, conf: 0.4, why: "per-hand DBs; combined ~0.55-0.60 of squat total" },
  "atg-split-squat": { from: ["back-squat", "squats"], r: 0.3, conf: 0.35, why: "per-hand DBs; long ROM split stance" },
  "leg-press": { from: ["back-squat", "squats"], r: 2.25, conf: 0.4, why: "45° sled: squat ≈ load×0.707×0.85 − 0.8×BW — very machine-dependent" },
  "leg-press-wide": { from: ["back-squat", "squats"], r: 2.25, conf: 0.4, why: "same sled estimate" },
  "single-leg-press": { from: ["leg-press"], r: 0.58, conf: 0.6, why: "bilateral deficit — each leg ~55-60% of bilateral share" },
  // ── Deadlift family ─────────────────────────────────────────────────
  "deadlift": { from: ["back-squat", "squats"], r: 1.22, conf: 0.7, why: "coaching standard ~120-125% of squat" },
  "rdl": { from: ["deadlift", "deadlifts", "stiff-leg-deadlift"], r: 0.75, conf: 0.5, why: "0.65-0.85 range — stretch-loaded hinge, wide individual spread" },
  "stiff-leg-deadlift": { from: ["deadlift", "deadlifts"], r: 0.75, conf: 0.55, why: "straight legs remove quad contribution" },
  "deficit-rdl": { from: ["rdl", "deadlift", "deadlifts"], r: 0.9, conf: 0.35, why: "deeper ROM costs ~10% off the RDL" },
  "trap-bar-deadlift": { from: ["deadlift", "deadlifts"], r: 1.07, conf: 0.75, why: "hex bar +6-8%, more quad less hip (Swinton 2011)" },
  "sumo-deadlift": { from: ["deadlift", "deadlifts"], r: 0.97, conf: 0.7, why: "94.6-100.7% of conventional across 4 studies — very individual" },
  "dumbbell-sumo-deadlift": { from: ["sumo-deadlift", "deadlift", "deadlifts"], r: 0.6, conf: 0.4, why: "per-hand dumbbells — far less than a barbell sumo" },
  // ── Row & pulldown family ───────────────────────────────────────────
  "pendlay-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.92, conf: 0.4, why: "dead-stop each rep — stricter than touch-and-go row" },
  "deficit-pendlay-row": { from: ["pendlay-row", "barbell-row"], r: 0.9, conf: 0.35, why: "elevated plates, longer pull" },
  "yates-row": { from: ["barbell-row", "bent-over-rowing"], r: 1.0, conf: 0.35, why: "underhand + upright torso ≈ same load, more biceps assist" },
  "tbar-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.95, conf: 0.4, why: "fixed arc, plate corner — ~barbell row" },
  "helms-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.55, conf: 0.3, why: "one-arm, chest-braced — per-arm load" },
  "meadows-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.45, conf: 0.3, why: "landmine one-arm — per-hand load" },
  "landmine-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.5, conf: 0.3, why: "per-hand, arced path" },
  "seal-row": { from: ["chest-supported-row", "barbell-row", "bent-over-rowing"], r: 0.9, rByParent: { "barbell-row": 0.45, "bent-over-rowing": 0.45 }, conf: 0.35, why: "per-hand — prone bench, strict, no momentum" },
  "chest-supported-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.45, conf: 0.45, why: "per-hand dumbbells — chest-braced DB pair ~0.9 of BB row total" },
  "rear-delt-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.55, conf: 0.35, why: "elbows flared wide — rear delts, lighter pull" },
  "smith-bent-row": { from: ["barbell-row", "bent-over-rowing"], r: 1.05, conf: 0.4, why: "guided path frees a few %" },
  "machine-row": { from: ["barbell-row", "bent-over-rowing", "seated-cable-row"], r: 1.0, conf: 0.35, why: "machine-dependent — treat as same-family estimate only" },
  "bent-dumbbell-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.45, conf: 0.6, why: "per-hand — DB pair ~0.90 of BB row (low-conf composite)" },
  "kroc-row": { from: ["bent-dumbbell-row", "barbell-row"], r: 1.1, rByParent: { "barbell-row": 0.55 }, conf: 0.35, why: "per-hand, heavy loose form" },
  "renegade-row": { from: ["bent-dumbbell-row"], r: 0.6, conf: 0.3, why: "per-hand — plank position limits load hard" },
  "seated-cable-row": { from: ["barbell-row", "bent-over-rowing"], r: 0.9, conf: 0.4, why: "stack ≈ 0.9× barbell row — conservative; pulley ratios vary" },
  "single-arm-cable-row": { from: ["seated-cable-row"], r: 0.52, conf: 0.45, why: "per-arm on the same stack — slight unilateral edge" },
  "wide-grip-pulldown": { from: ["barbell-row", "bent-over-rowing", "pull-up"], r: 0.9, conf: 0.35, why: "stack ≈ 0.9× barbell row — conservative; stack calibrations vary" },
  "neutral-grip-pulldown": { from: ["wide-grip-pulldown", "barbell-row"], r: 1.0, conf: 0.35, why: "neutral grip ~equal or slightly stronger" },
  "underhand-pulldown": { from: ["wide-grip-pulldown", "barbell-row"], r: 1.0, conf: 0.35, why: "supinated adds biceps assist ~equal load" },
  "vbar-pulldown": { from: ["neutral-grip-pulldown", "wide-grip-pulldown"], r: 1.0, conf: 0.35, why: "V-grip ≈ neutral pulldown" },
  "single-arm-pulldown": { from: ["wide-grip-pulldown", "seated-cable-row"], r: 0.55, conf: 0.4, why: "per-arm — unilateral edge over half the stack" },
  "half-kneeling-pulldown": { from: ["wide-grip-pulldown"], r: 0.5, conf: 0.35, why: "single-arm kneeling — per-hand load" },
  "kneeling-pulldown": { from: ["wide-grip-pulldown"], r: 0.9, conf: 0.3, why: "kneeling removes seat support" },
  "meadows-pulldown": { from: ["wide-grip-pulldown"], r: 0.5, conf: 0.3, why: "single-arm variation — per-hand load" },
  "straight-arm-pulldown": { from: ["wide-grip-pulldown"], r: 0.35, conf: 0.4, why: "pure lat isolation, no elbow flexors" },
  // ── Biceps family (per-hand where dumbbell) ─────────────────────────
  "standing-db-curl": { from: ["biceps-curls-with-barbell", "ez-bar-curl"], r: 0.44, conf: 0.6, why: "per-hand — bilateral deficit + supination work" },
  "hammer-curl": { from: ["biceps-curls-with-barbell", "standing-db-curl"], r: 0.9, conf: 0.5, why: "neutral grip recruits brachioradialis" },
  "cross-body-hammer": { from: ["hammer-curl", "standing-db-curl"], r: 0.9, conf: 0.35, why: "per-hand — cross-body line, brachialis bias" },
  "cable-rope-hammer": { from: ["hammer-curl", "biceps-curls-with-barbell"], r: 0.9, rByParent: { "biceps-curls-with-barbell": 0.42 }, conf: 0.4, why: "per-hand on the stack" },
  "preacher-curl": { from: ["biceps-curls-with-barbell", "ez-bar-curl"], r: 0.8, conf: 0.55, why: "arms braced, short-range bottom" },
  "ez-preacher-curl": { from: ["preacher-curl", "ez-bar-curl"], r: 1.0, conf: 0.4, why: "EZ preacher ≈ preacher total" },
  "machine-preacher-curl": { from: ["preacher-curl", "ez-bar-curl"], r: 0.9, conf: 0.4, why: "braced machine path" },
  "narrow-grip-ez-curl": { from: ["ez-bar-curl", "biceps-curls-with-barbell"], r: 0.9, conf: 0.4, why: "narrow grip shifts to long head, slightly less" },
  "concentration-curl": { from: ["standing-db-curl"], r: 0.9, conf: 0.4, why: "per-hand — braced, strict, no momentum" },
  "incline-curl-30": { from: ["standing-db-curl"], r: 0.85, conf: 0.4, why: "per-hand — stretched long head weakens the rep" },
  "incline-curl-60": { from: ["standing-db-curl"], r: 0.9, conf: 0.35, why: "per-hand — less stretch than low incline" },
  "zottman-curl": { from: ["standing-db-curl"], r: 0.85, conf: 0.35, why: "per-hand — pronated eccentric limits" },
  "drag-curl": { from: ["biceps-curls-with-barbell", "ez-bar-curl"], r: 0.75, conf: 0.4, why: "elbows back shorten the moment arm" },
  "cheat-curl": { from: ["biceps-curls-with-barbell", "ez-bar-curl"], r: 1.1, conf: 0.35, why: "body english overloads the eccentric" },
  "fat-grip-curl": { from: ["biceps-curls-with-barbell", "ez-bar-curl"], r: 0.85, conf: 0.35, why: "thick handle taxes grip first" },
  "behind-back-db-curl": { from: ["standing-db-curl"], r: 0.8, conf: 0.35, why: "per-hand — stretched position" },
  "bayesian-curl": { from: ["standing-db-curl"], r: 0.42, conf: 0.4, why: "per-hand on the stack, behind-the-body stretch" },
  "cable-curl": { from: ["biceps-curls-with-barbell", "ez-bar-curl"], r: 0.9, conf: 0.45, why: "constant tension — slightly under free bar" },
  "double-biceps-cable-curl": { from: ["biceps-curls-with-barbell"], r: 0.4, conf: 0.35, why: "per-arm, high-cable line" },
  "finger-roll-curl": { from: ["biceps-curls-with-barbell"], r: 0.5, conf: 0.3, why: "forearm-limited partial" },
  // ── Triceps family ──────────────────────────────────────────────────
  "rope-pressdown": { from: ["pressdown"], r: 0.9, conf: 0.5, why: "rope can't be loaded like a fixed bar" },
  "vbar-pressdown": { from: ["pressdown"], r: 0.95, conf: 0.5, why: "fixed grip ≈ straight bar, wrist-friendly" },
  "reverse-grip-pressdown": { from: ["pressdown"], r: 0.85, conf: 0.4, why: "underhand grip weakens the push" },
  "lean-back-pressdown": { from: ["pressdown"], r: 1.05, conf: 0.35, why: "lean angle adds bodyweight assist" },
  "single-arm-pressdown": { from: ["pressdown"], r: 0.45, conf: 0.45, why: "per-arm — under half the stack" },
  "cuff-pressdown": { from: ["single-arm-pressdown", "pressdown"], r: 0.45, conf: 0.4, why: "per-arm, cuff grip" },
  "db-overhead-extension": { from: ["pressdown", "rope-pressdown"], r: 0.63, conf: 0.75, why: "long head stretched → weak limb of curve" },
  "overhead-rope-extension": { from: ["rope-pressdown", "pressdown"], r: 0.63, conf: 0.75, why: "same stretched-position discount" },
  "incline-db-overhead-ext": { from: ["db-overhead-extension"], r: 0.9, conf: 0.35, why: "per-hand incline variant" },
  "crossface-overhead": { from: ["db-overhead-extension"], r: 0.5, conf: 0.3, why: "per-arm crossface" },
  "two-arm-db-overhead": { from: ["db-overhead-extension"], r: 1.05, conf: 0.4, why: "both hands on one DB ≈ single-DB load" },
  "skullcrusher": { from: ["pressdown", "close-grip-bench"], r: 0.5, conf: 0.55, why: "elbows overhead + isolation only" },
  "behind-head-skullcrusher": { from: ["skullcrusher"], r: 0.9, conf: 0.4, why: "seated overhead — slightly under lying" },
  "decline-skullcrusher": { from: ["skullcrusher"], r: 1.0, conf: 0.35, why: "decline angle ≈ flat" },
  "french-press": { from: ["skullcrusher", "db-overhead-extension"], r: 0.9, conf: 0.35, why: "standing overhead EZ — strict" },
  "cable-kickback": { from: ["pressdown"], r: 0.45, conf: 0.5, why: "top-loaded, strict isolation" },
  "db-kickback": { from: ["cable-kickback", "pressdown"], r: 0.4, conf: 0.4, why: "per-hand kickback — weakest triceps line" },
  "cuff-kickback": { from: ["cable-kickback"], r: 1.0, conf: 0.35, why: "same stack, cuff grip" },
  "jm-press": { from: ["close-grip-bench", "barbell-bench-press"], r: 0.85, conf: 0.4, why: "hybrid press/skull — between the two" },
  "california-press": { from: ["close-grip-bench", "barbell-bench-press"], r: 0.85, conf: 0.35, why: "lower-then-press hybrid" },
  "tate-press": { from: ["skullcrusher"], r: 0.5, conf: 0.3, why: "per-hand DB, elbows wide" },
  "dips": { from: ["barbell-bench-press", "bench-press", "close-grip-bench"], r: 1.0, conf: 0.4, why: "bodyweight+added — compare added load only" },
  "machine-dip": { from: ["dips", "close-grip-bench"], r: 1.05, conf: 0.35, why: "guided path adds a few % over free dips" },
  "bench-dip": { from: ["dips"], r: 0.6, conf: 0.3, why: "feet supported — partial bodyweight" },
  // ── Flyes & raises ──────────────────────────────────────────────────
  "dumbbell-flye": { from: ["benchpress-dumbbells"], r: 0.45, conf: 0.45, why: "per-hand — fly ≈ 45% of DB press/hand" },
  "cable-flye": { from: ["dumbbell-flye"], r: 1.05, conf: 0.4, why: "per-hand — constant tension allows ~5% over DB" },
  "incline-cable-flye": { from: ["cable-flye", "dumbbell-flye"], r: 0.85, conf: 0.35, why: "incline line, lighter" },
  "high-to-low-cable-flye": { from: ["cable-flye"], r: 0.95, conf: 0.3, why: "lower-pec line" },
  "low-to-high-cable-flye": { from: ["cable-flye"], r: 0.9, conf: 0.3, why: "upper-pec line" },
  "kneeling-cable-flye": { from: ["cable-flye"], r: 0.9, conf: 0.3, why: "kneeling reduces bracing" },
  "cable-lateral-raise": { from: ["db-lateral-raise"], r: 1.05, conf: 0.4, why: "per-hand — constant tension vs slack at bottom" },
  "machine-lateral-raise": { from: ["db-lateral-raise", "cable-lateral-raise"], r: 1.15, conf: 0.4, why: "guided path, no grip — up to ~15% over DB" },
  "cuffed-lateral-raise": { from: ["cable-lateral-raise", "db-lateral-raise"], r: 1.0, conf: 0.35, why: "cuff removes grip limit" },
  "leanin-lateral-raise": { from: ["cable-lateral-raise", "db-lateral-raise"], r: 1.0, conf: 0.3, why: "lean-away ≈ standard cable line" },
  "band-lateral-raise": { from: ["db-lateral-raise"], r: 0.8, conf: 0.25, why: "band load is nonlinear — rough estimate" },
  "behind-back-db-lateral": { from: ["db-lateral-raise"], r: 0.85, conf: 0.3, why: "stretch-biased line" },
  "bent-over-rear-flye": { from: ["db-lateral-raise"], r: 0.9, conf: 0.4, why: "per-hand — rear delt slightly under lateral" },
  "prone-rear-flye": { from: ["bent-over-rear-flye", "db-lateral-raise"], r: 0.9, conf: 0.35, why: "strict prone — no torso assist" },
  "single-arm-cable-rear-flye": { from: ["bent-over-rear-flye"], r: 0.55, conf: 0.35, why: "per-arm cable" },
  "cable-crossbody-rear-flye": { from: ["bent-over-rear-flye"], r: 0.55, conf: 0.3, why: "per-arm, crossbody line" },
};

// Equipment/attachment caveats — surfaced as tips, not ratio entries, because
// they change the *reading*, not the lift. Dual-pulley cable stacks mechanically
// halve the pin load; bars aren't all 20kg.
export const EQUIP_NOTES: Record<string, string> = {
  // cable machines
  "pressdown": "on a dual-stack pulley the pin reads ~2× the real load — log what the pin says, compare same-machine only",
  "rope-pressdown": "rope allows an outward pull at the bottom — slightly more long head than a straight bar",
  "vbar-pressdown": "v-bar is fixed-grip — same line as a bar, easier on the wrists",
  "cable-lateral-raise": "cable keeps tension at the bottom — no slack at the start like a dumbbell",
  "overhead-rope-extension": "rope on the dual stack reads ~2× — also lets hands separate at lockout",
  // bars & machines
  "ez-bar-curl": "EZ bar is ~10kg, not 20 — a 30kg 'barbell curl' on EZ is really ~25kg",
  "smith-press": "Smith bar is often ~7-15kg counterbalanced, not 20 — check the machine's label",
  "smith-squat": "Smith bar is often ~7-15kg counterbalanced, not 20 — check the machine's label",
  "machine-preacher-curl": "plate-loaded machines vary — same number isn't comparable across brands",
};

// Exercise variations — foot/grip/attachment positions that change muscle
// emphasis. Stored per set so history tracks which position was used.
// `factor` = expected load as a fraction of the exercise's first (standard)
// variation — same sources as RATIOS. Only set where the variation truly
// changes load; emphasis-only variants (toe angles, grip feel) omit it.
export const VARIATIONS: Record<string, { key: string; label: string; note: string; factor?: number }[]> = {
  "standing-leg-curl": [
    { key: "neutral", label: "toes straight", note: "even hamstring emphasis" },
    { key: "out", label: "toes out", note: "more inner hamstrings (semitendinosus)" },
    { key: "in", label: "toes in", note: "more outer hamstrings (biceps femoris)" },
  ],
  "lying-leg-curl": [
    { key: "neutral", label: "toes straight", note: "even hamstring emphasis" },
    { key: "out", label: "toes out", note: "more inner hamstrings" },
    { key: "in", label: "toes in", note: "more outer hamstrings" },
  ],
  "ez-bar-curl": [
    { key: "barbell", label: "barbell", note: "heaviest load, both arms", factor: 1.05 },
    { key: "ez", label: "EZ bar", note: "easier wrists, ~10kg bar" },
    { key: "cable", label: "cable", note: "constant tension through the rep", factor: 0.9 },
    { key: "dumbbell", label: "dumbbell", note: "per-hand, allows supination", factor: 0.44 },
  ],
  "standing-db-curl": [
    { key: "supinating", label: "supinating", note: "twist up — full biceps" },
    { key: "hammer", label: "hammer", note: "neutral — brachialis + forearm", factor: 0.9 },
    { key: "cross", label: "cross-body", note: "brachialis emphasis", factor: 0.9 },
  ],
  "pressdown": [
    { key: "bar", label: "straight bar", note: "stable, heaviest" },
    { key: "rope", label: "rope", note: "hands separate at lockout — more long head", factor: 0.9 },
    { key: "vbar", label: "V-bar", note: "bar line, wrist-friendly", factor: 0.95 },
    { key: "cuff", label: "cuff/single", note: "one arm, strict isolation", factor: 0.45 },
  ],
  "overhead-rope-extension": [
    { key: "rope", label: "rope", note: "hands apart at top — long head" },
    { key: "bar", label: "bar", note: "fixed grip, heavier", factor: 1.05  },
    { key: "cuff", label: "cuff single-arm", note: "unilateral, crossface option", factor: 0.5  },
  ],
  "single-arm-pressdown": [
    { key: "overhand", label: "overhand", note: "lateral head emphasis" },
    { key: "underhand", label: "underhand", note: "medial head emphasis" },
    { key: "crossface", label: "crossface", note: "long head — arm across body" },
  ],
  "seated-cable-row": [
    { key: "vbar", label: "V-bar", note: "lats + squeeze" },
    { key: "wide", label: "wide bar", note: "upper back, rear delts" },
    { key: "single", label: "single arm", note: "unilateral, more ROM", factor: 0.55  },
  ],
  "cable-lateral-raise": [
    { key: "standard", label: "standard", note: "tension at bottom — better SFR than DB" },
    { key: "cuff", label: "cuffed", note: "on the wrist — pure delt, no grip limit" },
    { key: "lean", label: "lean-away", note: "stretched position bias" },
    { key: "crossbody", label: "crossbody", note: "cable across body — deep stretch" },
  ],
  "machine-lateral-raise": [
    { key: "standard", label: "seated", note: "fixed path — pure side delt" },
    { key: "partial", label: "lengthened partials", note: "bottom-half reps — stretch bias" },
  ],
  "db-lateral-raise": [
    { key: "standard", label: "standard", note: "classic — slack at bottom" },
    { key: "lean", label: "lean on bench", note: "arm hangs free — stretch bias" },
    { key: "partial", label: "lengthened partials", note: "bottom half only" },
  ],
  "barbell-bench-press": [
    { key: "medium", label: "medium grip", note: "balanced pec+triceps" },
    { key: "wide", label: "wide grip", note: "more pec, less triceps, shorter ROM", factor: 1.02  },
    { key: "close", label: "close grip", note: "more triceps", factor: 0.9  },
  ],
  "pull-up": [
    { key: "overhand", label: "overhand", note: "lats + teres, hardest" },
    { key: "neutral", label: "neutral", note: "easiest on shoulders, brachialis", factor: 1.03  },
    { key: "chin", label: "underhand", note: "biceps assist — usually strongest", factor: 1.05  },
  ],
  "leg-extension": [
    { key: "neutral", label: "toes straight", note: "even quad emphasis" },
    { key: "out", label: "toes out", note: "more inner quad (VMO/teardrop)" },
    { key: "in", label: "toes in", note: "more outer quad (vastus lateralis)" },
    { key: "single", label: "single leg", note: "unilateral — exposes imbalances", factor: 0.52  },
  ],
  "leg-press": [
    { key: "mid", label: "feet mid", note: "balanced quad+glute" },
    { key: "high", label: "feet high", note: "glutes + hamstrings" },
    { key: "low", label: "feet low", note: "more quads, more knee stress" },
    { key: "wide", label: "feet wide", note: "adductors + glutes" },
    { key: "narrow", label: "feet narrow", note: "outer quad sweep" },
  ],
  "back-squat": [
    { key: "high-bar", label: "high bar", note: "upright torso, quad-dominant" },
    { key: "low-bar", label: "low bar", note: "hip hinge, posterior chain — usually heaviest", factor: 1.05  },
    { key: "heels", label: "heels elevated", note: "quad bias, deeper knees", factor: 0.95  },
  ],
  "leg-press-wide": [
    { key: "high", label: "feet high", note: "glutes + hamstrings" },
    { key: "mid", label: "feet mid", note: "balanced" },
    { key: "low", label: "feet low", note: "more quads" },
  ],
  "single-leg-press": [
    { key: "mid", label: "foot mid", note: "balanced" },
    { key: "high", label: "foot high", note: "glute bias" },
    { key: "low", label: "foot low", note: "quad bias" },
  ],
  "smith-calf-raise": [
    { key: "neutral", label: "toes straight", note: "even calf" },
    { key: "out", label: "toes out", note: "inner head (medial gastroc)" },
    { key: "in", label: "toes in", note: "outer head (lateral gastroc)" },
  ],
  "standing-calf-raise": [
    { key: "neutral", label: "toes straight", note: "even calf" },
    { key: "out", label: "toes out", note: "inner head" },
    { key: "in", label: "toes in", note: "outer head" },
  ],
  "seated-calf-raise": [
    { key: "neutral", label: "toes straight", note: "even soleus" },
    { key: "out", label: "toes out", note: "inner soleus" },
    { key: "in", label: "toes in", note: "outer soleus" },
  ],
  "skullcrusher": [
    { key: "ez", label: "EZ bar", note: "angled grip — wrist-friendly" },
    { key: "barbell", label: "barbell", note: "straight bar, heaviest" },
    { key: "dumbbell", label: "dumbbells", note: "independent arms", factor: 0.45  },
    { key: "cable", label: "cable", note: "tension at top, no rest point", factor: 1.05  },
  ],
  "two-arm-db-overhead": [
    { key: "both", label: "two hands one DB", note: "heaviest load" },
    { key: "single", label: "single arm", note: "unilateral, strict", factor: 0.5  },
    { key: "cable", label: "cable low pulley", note: "constant tension overhead", factor: 0.9  },
  ],
  "cable-kickback": [
    { key: "cuff", label: "cuff", note: "ankle strap on wrist — no grip limit" },
    { key: "handle", label: "handle", note: "standard single handle" },
    { key: "db", label: "dumbbell", note: "no cable needed", factor: 0.9  },
  ],
  "cuff-kickback": [
    { key: "cuff", label: "cuff", note: "ankle strap — pure triceps" },
    { key: "handle", label: "handle", note: "single handle grip" },
  ],
  "neutral-grip-pulldown": [
    { key: "wide", label: "wide overhand", note: "lats + teres major" },
    { key: "neutral", label: "neutral V-bar", note: "stretch-heavy lat path" },
    { key: "underhand", label: "underhand", note: "biceps assist, lower lats" },
    { key: "single", label: "single arm", note: "unilateral, full range", factor: 0.55  },
  ],
  "wide-grip-pulldown": [
    { key: "wide", label: "wide overhand", note: "lats + teres" },
    { key: "underhand", label: "wide underhand", note: "lower lats + biceps" },
    { key: "close", label: "close grip", note: "more elbow flexion + lower lats" },
    { key: "vbar", label: "V-grip", note: "neutral wrists, strong mid-lat line" },
  ],
  "chest-supported-row": [
    { key: "wide-overhand", label: "wide overhand", note: "upper back + rear delts" },
    { key: "neutral", label: "neutral handles", note: "balanced mid-back and lats" },
    { key: "close-underhand", label: "close underhand", note: "lower lats + biceps" },
    { key: "elbows-out", label: "elbows out", note: "more rear delt + upper back" },
  ],
  "rope-face-pull": [
    { key: "rope", label: "rope", note: "ends pulled apart — rear delt + rotation" },
    { key: "forehead", label: "to forehead", note: "rear delts, less rotation" },
    { key: "er", label: "with rotation", note: "external rotate at end — rotator cuff" },
  ],
  "dumbbell-flye": [
    { key: "flat", label: "flat bench", note: "mid pec stretch" },
    { key: "incline", label: "incline", note: "upper pec" },
    { key: "deep", label: "deep stretch", note: "slight decline — max lengthened" },
  ],
  "cable-flye": [
    { key: "mid", label: "mid height", note: "mid pec" },
    { key: "low-high", label: "low→high", note: "upper pec line" },
    { key: "high-low", label: "high→low", note: "lower pec line" },
  ],
  "ab-wheel": [
    { key: "knees", label: "from knees", note: "standard" },
    { key: "standing", label: "standing", note: "elite — full anti-extension" },
    { key: "ramp", label: "to ramp", note: "reduced ROM while building" },
  ],
  "rkc-plank": [
    { key: "elbows", label: "elbows", note: "standard anti-extension" },
    { key: "side", label: "side", note: "obliques + QL" },
    { key: "rkc", label: "RKC hardstyle", note: "max tension, short holds" },
  ],
  "wrist-curl": [
    { key: "palms-up", label: "palms up", note: "flexors" },
    { key: "palms-down", label: "palms down", note: "extensors", factor: 0.5  },
    { key: "behind-back", label: "behind back", note: "long-range flexor stretch" },
  ],
  "hanging-leg-raise": [
    { key: "straight", label: "straight legs", note: "harder, hip flexors + abs" },
    { key: "knees", label: "bent knees", note: "easier entry" },
    { key: "toes", label: "toes to bar", note: "full ROM, advanced" },
    { key: "twist", label: "with twist", note: "obliques" },
  ],
  "rdl": [
    { key: "barbell", label: "barbell", note: "heaviest" },
    { key: "dumbbell", label: "dumbbells", note: "independent hands", factor: 0.5  },
    { key: "single", label: "single leg", note: "unilateral + balance", factor: 0.45  },
  ],
  "hip-thrust": [
    { key: "barbell", label: "barbell", note: "heaviest glute load" },
    { key: "single", label: "single leg", note: "unilateral", factor: 0.55  },
    { key: "feet-fwd", label: "feet forward", note: "hamstring bias" },
    { key: "wide", label: "feet wide", note: "glute med bias" },
  ],
  "incline-dumbbell-press": [
    { key: "15", label: "15°", note: "mostly flat-pec feel, some upper", factor: 1.14  },
    { key: "30", label: "30°", note: "best upper-pec line (Rodríguez-Ridao 2020)" },
    { key: "45", label: "45°", note: "front delts take over", factor: 0.91  },
  ],
  "incline-db-45": [
    { key: "15", label: "15°", note: "mostly flat-pec feel", factor: 1.14  },
    { key: "30", label: "30°", note: "best upper-pec line", factor: 0.91  },
    { key: "45", label: "45°", note: "front delts take over" },
  ],
};

// Unilateral-capable exercises — each set can be tagged left/right/both.
// One-hand load ≈ 55–60% of the two-hand weight (bilateral deficit ~18–20%).
// Only free-weight moves qualify — a fixed bar/machine path can't be split.
export const HANDED = new Set([
  "bayesian-curl", "preacher-curl", "preacher-hammer-curl", "ez-preacher-curl",
  "machine-preacher-curl", "concentration-curl", "standing-db-curl",
  "incline-curl-30", "incline-curl-60", "hammer-curl", "zottman-curl",
  "behind-back-db-curl", "single-arm-pressdown", "cable-kickback",
  "cuff-kickback", "two-arm-db-overhead",
  "db-lateral-raise", "cable-lateral-raise", "db-front-raise",
  "wrist-curl", "db-wrist-curl", "standing-leg-curl", "leg-extension",
  "leg-curl-toes-in", "leg-curl-toes-out", "single-leg-press",
  "single-arm-cable-rear-flye", "chest-supported-row", "bent-dumbbell-row",
  "reverse-pec-deck",
  "kroc-row", "seated-cable-row", "renegade-row", "incline-db-overhead-ext",
  "dips", "incline-dumbbell-press", "benchpress-dumbbells", "cable-curl",
]);

// Inverse direction: what does logged variant work imply for a standard lift?
// Fills barbell-standard comparisons (bench/squat/deadlift/ohp/row) from
// dumbbell, machine, and angle-variant history — flagged "est." downstream,
// never counted as a logged lift. bestBySlug holds raw per-implement bests
// (dumbbells per hand) so the ratio inverts cleanly.
export function estimateStandardE1(
  targetSlugs: string[],
  bestBySlug: Map<string, number>,
  lastAt?: Map<string, number>,
): { e1: number; from: string; conf: number; why: string } | null {
  const now = Date.now();
  let best: { e1: number; from: string; conf: number; why: string } | null = null;
  for (const [slug, link] of Object.entries(RATIOS)) {
    if (!link.from.some((p) => targetSlugs.includes(p))) continue;
    const e = bestBySlug.get(slug);
    if (!e || e <= 0) continue;
    const at = lastAt?.get(slug);
    const decay = at ? Math.max(0.4, Math.exp(-((now - at) / 604800000) / 12)) : 0.6;
    const est = (e / link.r) * decay;
    // Highest confidence-weighted estimate wins, not the biggest number —
    // picking max(e1) would let a fluky variant inflate the standard.
    if (!best || est * link.conf > best.e1 * best.conf) {
      best = { e1: Math.round(est * 10) / 10, from: slug, conf: link.conf, why: link.why };
    }
  }
  return best;
}

// Estimate a target lift's e1RM from the user's logged bests on related lifts.
// Parents are tried in order — the first logged one wins (they're ordered by
// confidence). When the user has logged BOTH lifts of a pair, their personal
// ratio blends 50/50 with the population default (one session is noisy data).
// Returns { e1, from } or null when nothing is logged yet.
export function estimateE1(
  slug: string,
  bestBySlug: Map<string, number>,
  lastAt?: Map<string, number>, // slug → ms timestamp of last logged session
  familyOf?: (slug: string) => string, // exerciseFamilyKey — enables the fallback
): { e1: number; from: string; conf: number; why: string; personal?: boolean } | null {
  const link = RATIOS[slug];
  const myE = bestBySlug.get(slug);
  const now = Date.now();
  // Recency decay — strength estimates fade: full weight <4wk, half at ~12wk.
  const decay = (slugKey: string) => {
    const at = lastAt?.get(slugKey);
    if (!at) return 0.6; // unknown age → cautious
    const weeks = (now - at) / 604800000;
    return Math.max(0.4, Math.exp(-weeks / 12));
  };
  // Fallback for the ~2000 catalog exercises with no literature ratio: if any
  // exercise in the same movement family is logged, start at 75% of its best
  // (the same carryover discount the API uses). Low confidence, but a value.
  const familyFallback = () => {
    if (!familyOf) return null;
    const fam = familyOf(slug);
    let bestSlug = "", best = 0;
    for (const [s, e] of bestBySlug) {
      if (s !== slug && e > best && familyOf(s) === fam) { best = e; bestSlug = s; }
    }
    if (!best) return null;
    return { e1: Math.round(best * 0.75 * decay(bestSlug) * 10) / 10, from: bestSlug, conf: 0.3, why: "same movement family — no studied ratio" };
  };
  if (!link) return familyFallback();
  for (const parent of link.from) {
    const pe = bestBySlug.get(parent);
    if (pe && pe > 0) {
      // Calibrate only from siblings sharing this parent family. The old
      // implementation used the first pair in the entire table, so a curl
      // ratio could silently alter squat or deadlift estimates.
      const siblingAdjustments = Object.entries(RATIOS)
        .filter(([, sibling]) => sibling.from.includes(parent))
        .map(([siblingSlug, sibling]) => {
          const siblingE = bestBySlug.get(siblingSlug);
          const sibR = sibling.rByParent?.[parent] ?? sibling.r;
          return siblingE && siblingE > 0 && sibR > 0
            ? { adjustment: (siblingE / pe) / sibR, weight: sibling.conf }
            : null;
        })
        .filter((x): x is { adjustment: number; weight: number } => x !== null)
        .filter((x) => x.adjustment >= 0.7 && x.adjustment <= 1.4);
      const familyAdj = siblingAdjustments.length
        ? Math.max(0.7, Math.min(1.4, siblingAdjustments.reduce((sum, x) => sum + x.adjustment * x.weight, 0) / siblingAdjustments.reduce((sum, x) => sum + x.weight, 0)))
        : 1;
      let r = (link.rByParent?.[parent] ?? link.r) * familyAdj, personal = familyAdj !== 1;
      if (myE && myE > 0) {
        r = (myE / pe) * 0.5 + r * 0.5;
        personal = true;
      }
      return { e1: Math.round(pe * r * decay(parent) * 10) / 10, from: parent, conf: link.conf, why: link.why, personal };
    }
  }
  return familyFallback();
}
