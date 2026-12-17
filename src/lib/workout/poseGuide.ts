// Pose guidance math for the progress-photo camera.
// MediaPipe PoseLandmarker emits 33 landmarks; we reduce them to 13 body
// keypoints and score the user's stance against a target — either their own
// previous photo's pose or a built-in stance.
//
// Scoring is JOINT-ANGLE based, not position based: each limb angle is
// compared independently, so the score is invariant to where the person
// stands, how far away they are, and torso normalization. This is the
// approach used by pose-tutor/physical-therapy apps — position-distance
// scoring punishes natural stance variation and caps out far below 100.
//
// When MediaPipe worldLandmarks (real 3D meters, hip-centered) are available
// for BOTH target and current, scoring runs in 3D — view-angle independent.
// Otherwise it falls back to 2D image-plane angles, which still beat the old
// normalized-coordinate distance score by a wide margin.

export type Pt = [number, number]; // normalized [x, y] in 0..1 image space
export type Pt3 = [number, number, number]; // world coordinates, meters

// MediaPipe landmark indices we care about.
const I = {
  nose: 0, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16,
  hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankL: 27, ankR: 28,
} as const;

export interface KeyPose {
  nose: Pt; shL: Pt; shR: Pt; elL: Pt; elR: Pt; wrL: Pt; wrR: Pt;
  hipL: Pt; hipR: Pt; kneeL: Pt; kneeR: Pt; ankL: Pt; ankR: Pt;
  /** MediaPipe landmark visibility 0..1 per joint — absent on synthetic poses. */
  vis?: Partial<Record<keyof Omit<KeyPose, "vis">, number>>;
}
export interface KeyPose3D {
  nose: Pt3; shL: Pt3; shR: Pt3; elL: Pt3; elR: Pt3; wrL: Pt3; wrR: Pt3;
  hipL: Pt3; hipR: Pt3; kneeL: Pt3; kneeR: Pt3; ankL: Pt3; ankR: Pt3;
  vis?: Partial<Record<keyof Omit<KeyPose3D, "vis">, number>>;
}
export type AnyPose = KeyPose | KeyPose3D;

/**
 * One Euro filter (Casiez et al.) — the jitter killer MediaPipe itself uses
 * internally. An EMA trades lag for smoothness at a fixed rate; the 1€
 * filter makes the cutoff *speed-adaptive*: heavy smoothing when the limb
 * is still, near-zero lag when it moves fast. Perfect for a hold-still
 * pose matcher — dead-steady overlay while frozen, responsive while the
 * user steps into position.
 */
export class OneEuro {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev = 0;
  constructor(
    private minCutoff = 1.0, // Hz — lower = smoother when still
    private beta = 2.0,      // speed coefficient — higher = less lag when moving
    private dCutoff = 1.0,   // derivative smoothing, Hz
  ) {}
  private alpha(cutoff: number, dt: number) {
    return 1 / (1 + 1 / (2 * Math.PI * cutoff) / dt);
  }
  next(x: number, tMs: number): number {
    const dt = this.tPrev ? Math.max(1e-3, (tMs - this.tPrev) / 1000) : 1 / 30;
    this.tPrev = tMs;
    if (this.xPrev === null) {
      this.xPrev = x;
      return x;
    }
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    this.dxPrev = aD * dx + (1 - aD) * this.dxPrev;
    const a = this.alpha(this.minCutoff + this.beta * Math.abs(this.dxPrev), dt);
    this.xPrev = a * x + (1 - a) * this.xPrev;
    return this.xPrev;
  }
  reset() { this.xPrev = null; this.dxPrev = 0; this.tPrev = 0; }
}

interface LM { x: number; y: number; z?: number; visibility?: number }

const visOf = (lm: LM[], i: number) => lm[i]?.visibility ?? 1;

/** Reduce 33 image landmarks → 13 keypoints. Returns null if pose isn't detected. */
export function keyPose(lm: LM[]): KeyPose | null {
  if (!lm || lm.length < 33) return null;
  const p = (i: number): Pt => [lm[i].x, lm[i].y];
  const v = (i: number) => visOf(lm, i);
  return {
    nose: p(I.nose), shL: p(I.shL), shR: p(I.shR), elL: p(I.elL), elR: p(I.elR),
    wrL: p(I.wrL), wrR: p(I.wrR), hipL: p(I.hipL), hipR: p(I.hipR),
    kneeL: p(I.kneeL), kneeR: p(I.kneeR), ankL: p(I.ankL), ankR: p(I.ankR),
    vis: {
      nose: v(I.nose), shL: v(I.shL), shR: v(I.shR), elL: v(I.elL), elR: v(I.elR),
      wrL: v(I.wrL), wrR: v(I.wrR), hipL: v(I.hipL), hipR: v(I.hipR),
      kneeL: v(I.kneeL), kneeR: v(I.kneeR), ankL: v(I.ankL), ankR: v(I.ankR),
    },
  };
}

/** Reduce 33 world landmarks → 13 keypoints in meters (hip-centered). */
export function keyPose3D(lm: LM[]): KeyPose3D | null {
  if (!lm || lm.length < 33) return null;
  const p = (i: number): Pt3 => [lm[i].x, lm[i].y, lm[i].z ?? 0];
  const v = (i: number) => visOf(lm, i);
  return {
    nose: p(I.nose), shL: p(I.shL), shR: p(I.shR), elL: p(I.elL), elR: p(I.elR),
    wrL: p(I.wrL), wrR: p(I.wrR), hipL: p(I.hipL), hipR: p(I.hipR),
    kneeL: p(I.kneeL), kneeR: p(I.kneeR), ankL: p(I.ankL), ankR: p(I.ankR),
    vis: {
      nose: v(I.nose), shL: v(I.shL), shR: v(I.shR), elL: v(I.elL), elR: v(I.elR),
      wrL: v(I.wrL), wrR: v(I.wrR), hipL: v(I.hipL), hipR: v(I.hipR),
      kneeL: v(I.kneeL), kneeR: v(I.kneeR), ankL: v(I.ankL), ankR: v(I.ankR),
    },
  };
}

/**
 * Normalize: origin = mid-hip, unit = mid-shoulder→mid-hip distance.
 * Used ONLY for drawing the target skeleton overlay — angle scoring does
 * not need it (angles are scale/position invariant by construction).
 */
export function normalizePose(k: KeyPose): KeyPose {
  const midHip: Pt = [(k.hipL[0] + k.hipR[0]) / 2, (k.hipL[1] + k.hipR[1]) / 2];
  const midSh: Pt = [(k.shL[0] + k.shR[0]) / 2, (k.shL[1] + k.shR[1]) / 2];
  let torso = Math.hypot(midSh[0] - midHip[0], midSh[1] - midHip[1]);
  // ML Kit pose-size rule: when the torso is degenerate (shoulders/hips
  // occluded), scale by body extent instead so normalization doesn't blow up.
  if (torso < 0.05) {
    let ext = 0.001;
    for (const p of Object.values(k)) {
      if (!Array.isArray(p)) continue;
      ext = Math.max(ext, Math.hypot(p[0] - midHip[0], p[1] - midHip[1]));
    }
    torso = ext / 2.5;
  }
  const n = (p: Pt): Pt => [(p[0] - midHip[0]) / torso, (p[1] - midHip[1]) / torso];
  return {
    nose: n(k.nose), shL: n(k.shL), shR: n(k.shR), elL: n(k.elL), elR: n(k.elR),
    wrL: n(k.wrL), wrR: n(k.wrR), hipL: n(k.hipL), hipR: n(k.hipR),
    kneeL: n(k.kneeL), kneeR: n(k.kneeR), ankL: n(k.ankL), ankR: n(k.ankR),
  };
}

/** 3D variant of normalizePose — world landmarks are already meters, so
 *  scaling by torso length makes them comparable across body sizes too. */
export function normalizePose3D(k: KeyPose3D): KeyPose3D {
  const midHip: Pt3 = [(k.hipL[0] + k.hipR[0]) / 2, (k.hipL[1] + k.hipR[1]) / 2, (k.hipL[2] + k.hipR[2]) / 2];
  const midSh: Pt3 = [(k.shL[0] + k.shR[0]) / 2, (k.shL[1] + k.shR[1]) / 2, (k.shL[2] + k.shR[2]) / 2];
  let torso = Math.hypot(midSh[0] - midHip[0], midSh[1] - midHip[1], midSh[2] - midHip[2]);
  if (torso < 0.02) {
    let ext = 0.001;
    for (const [j, p] of Object.entries(k)) {
      if (j === "vis") continue;
      const pt = p as Pt3;
      ext = Math.max(ext, Math.hypot(pt[0] - midHip[0], pt[1] - midHip[1], pt[2] - midHip[2]));
    }
    torso = ext / 2.5;
  }
  const n = (p: Pt3): Pt3 => [(p[0] - midHip[0]) / torso, (p[1] - midHip[1]) / torso, (p[2] - midHip[2]) / torso];
  return {
    nose: n(k.nose), shL: n(k.shL), shR: n(k.shR), elL: n(k.elL), elR: n(k.elR),
    wrL: n(k.wrL), wrR: n(k.wrR), hipL: n(k.hipL), hipR: n(k.hipR),
    kneeL: n(k.kneeL), kneeR: n(k.kneeR), ankL: n(k.ankL), ankR: n(k.ankR),
    vis: k.vis,
  };
}

// ── Joint-angle scoring ──────────────────────────────────────────────────

type NPt = readonly number[];
const sub = (a: NPt, b: NPt): NPt => a.map((v, i) => v - (b[i] ?? 0));
const dot = (a: NPt, b: NPt) => a.reduce((s, v, i) => s + v * (b[i] ?? 0), 0);
const mag = (a: NPt) => Math.hypot(...a);
const mid = (a: NPt, b: NPt): NPt => a.map((v, i) => (v + (b[i] ?? 0)) / 2);

/** Interior angle at `b` formed by points a-b-c, in degrees. */
function angleAt(a: NPt, b: NPt, c: NPt): number {
  const u = sub(a, b), v = sub(c, b);
  const d = dot(u, v) / (mag(u) * mag(v) || 1e-9);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

const midSh = (k: AnyPose) => mid(k.shL as NPt, k.shR as NPt);
const midHip = (k: AnyPose) => mid(k.hipL as NPt, k.hipR as NPt);
const midKnee = (k: AnyPose) => mid(k.kneeL as NPt, k.kneeR as NPt);

type Joint = keyof Omit<KeyPose, "vis">;
// Each entry: joint name (for UI hints), weight, angle definition, and the
// body joints it depends on (for visibility gating).
const ANGLES: { name: string; w: number; joints: Joint[]; get: (k: AnyPose) => number }[] = [
  { name: "left elbow", w: 1.0, joints: ["shL", "elL", "wrL"], get: (k) => angleAt(k.shL as NPt, k.elL as NPt, k.wrL as NPt) },
  { name: "right elbow", w: 1.0, joints: ["shR", "elR", "wrR"], get: (k) => angleAt(k.shR as NPt, k.elR as NPt, k.wrR as NPt) },
  { name: "left shoulder", w: 1.0, joints: ["elL", "shL", "hipL"], get: (k) => angleAt(k.elL as NPt, k.shL as NPt, k.hipL as NPt) },
  { name: "right shoulder", w: 1.0, joints: ["elR", "shR", "hipR"], get: (k) => angleAt(k.elR as NPt, k.shR as NPt, k.hipR as NPt) },
  { name: "left hip", w: 1.2, joints: ["shL", "hipL", "kneeL"], get: (k) => angleAt(k.shL as NPt, k.hipL as NPt, k.kneeL as NPt) },
  { name: "right hip", w: 1.2, joints: ["shR", "hipR", "kneeR"], get: (k) => angleAt(k.shR as NPt, k.hipR as NPt, k.kneeR as NPt) },
  { name: "left knee", w: 1.2, joints: ["hipL", "kneeL", "ankL"], get: (k) => angleAt(k.hipL as NPt, k.kneeL as NPt, k.ankL as NPt) },
  { name: "right knee", w: 1.2, joints: ["hipR", "kneeR", "ankR"], get: (k) => angleAt(k.hipR as NPt, k.kneeR as NPt, k.ankR as NPt) },
  { name: "torso", w: 1.0, joints: ["shL", "shR", "hipL", "hipR", "kneeL", "kneeR"], get: (k) => angleAt(midSh(k), midHip(k), midKnee(k)) },
  { name: "neck", w: 0.6, joints: ["nose", "shL", "shR"], get: (k) => angleAt(midHip(k), midSh(k), k.nose as NPt) },
];

// Angles built mostly from low-visibility landmarks are excluded — an
// occluded wrist shouldn't drag the score down.
const MIN_VIS = 0.35;

function angleVis(k: AnyPose, joints: Joint[]): number {
  if (!k.vis) return 1;
  let sum = 0;
  for (const j of joints) sum += k.vis[j] ?? 1;
  return sum / joints.length;
}

// Degrees of joint-angle difference that still earns partial credit.
// ~30° is forgiving enough for natural stance variation, strict enough that
// a genuinely different pose (arms raised, legs apart) scores low.
const ANGLE_TOLERANCE = 30;

function jointAngles(k: AnyPose): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of ANGLES) out[a.name] = a.get(k);
  return out;
}

// How squarely the person faces the camera: +1 = anatomical left on image
// right (front view), -1 = back view, ~0 = side-on. Scale-invariant — it's
// the hip-axis direction cosine, so it works in both 2D and 3D space.
function facingness(k: AnyPose): number {
  const dx = (k.hipL as NPt)[0] - (k.hipR as NPt)[0];
  const dy = (k.hipL as NPt)[1] - (k.hipR as NPt)[1];
  const dz = ((k.hipL as NPt)[2] ?? 0) - ((k.hipR as NPt)[2] ?? 0);
  return dx / (Math.hypot(dx, dy, dz) || 1e-9);
}

// ── Positional scoring (OKS — COCO Object Keypoint Similarity) ──────────
//
// Angles alone are blind to *placement*: a wrist can sit a foot out of
// position while the elbow angle reads identically. OKS scores per-keypoint
// distance with a Gaussian falloff — k_i acts as the per-joint tolerance
// (distal joints like wrists/ankles get looser k, mirroring COCO's sigmas).
// Both poses are torso-normalized first, so distance is proportion, not
// pixels — a taller user's "same stance" scores the same.
const POS_K: Record<Joint, { k: number; w: number }> = {
  nose: { k: 0.10, w: 0.8 },
  shL: { k: 0.10, w: 1.0 }, shR: { k: 0.10, w: 1.0 },
  elL: { k: 0.16, w: 1.0 }, elR: { k: 0.16, w: 1.0 },
  wrL: { k: 0.22, w: 1.2 }, wrR: { k: 0.22, w: 1.2 },
  hipL: { k: 0.10, w: 1.0 }, hipR: { k: 0.10, w: 1.0 },
  kneeL: { k: 0.16, w: 1.0 }, kneeR: { k: 0.16, w: 1.0 },
  ankL: { k: 0.22, w: 1.2 }, ankR: { k: 0.22, w: 1.2 },
};
const POS_JOINTS = Object.keys(POS_K) as Joint[];
// Human-readable names for position-based hints (ANGLE names are angle-centric).
const JOINT_WORD: Record<Joint, string> = {
  nose: "head position", shL: "left shoulder", shR: "right shoulder",
  elL: "left elbow", elR: "right elbow", wrL: "left wrist", wrR: "right wrist",
  hipL: "left hip", hipR: "right hip", kneeL: "left knee", kneeR: "right knee",
  ankL: "left ankle", ankR: "right ankle",
};

const is3D = (k: AnyPose): k is KeyPose3D => (k.nose as number[]).length === 3;
const normOf = (k: AnyPose): AnyPose => (is3D(k) ? normalizePose3D(k) : normalizePose(k));

/** 0–100 positional match (normalized Gaussian kernel, visibility-weighted). */
function positionalScore(target: AnyPose, current: AnyPose): number {
  const t = normOf(target), c = normOf(current);
  let sum = 0, wsum = 0;
  for (const j of POS_JOINTS) {
    const v = Math.min(target.vis?.[j] ?? 1, current.vis?.[j] ?? 1);
    if (v < MIN_VIS) continue;
    const d = Math.hypot(...sub(t[j] as NPt, c[j] as NPt));
    const { k, w } = POS_K[j];
    sum += w * v * Math.exp(-(d * d) / (2 * k * k));
    wsum += w * v;
  }
  return wsum > 0 ? 100 * (sum / wsum) : 0;
}

// ── Bone-direction scoring (ML Kit pose-embedding approach) ─────────────
//
// Google's pose classifier embeds poses as *limb direction vectors*, not
// positions — directions survive rotation of the whole body and camera
// angle better than either channel above. Each bone gets a cosine-
// similarity credit; the square sharpens it (45° off ≈ 25% credit).
const BONES: [Joint, Joint, number][] = [
  ["shL", "shR", 0.8], ["hipL", "hipR", 0.8],
  ["shL", "hipL", 1.0], ["shR", "hipR", 1.0],
  ["shL", "elL", 1.2], ["elL", "wrL", 1.4],
  ["shR", "elR", 1.2], ["elR", "wrR", 1.4],
  ["hipL", "kneeL", 1.2], ["kneeL", "ankL", 1.4],
  ["hipR", "kneeR", 1.2], ["kneeR", "ankR", 1.4],
];

function boneScore(target: AnyPose, current: AnyPose): number {
  const t = normOf(target), c = normOf(current);
  let sum = 0, wsum = 0;
  for (const [a, b, w] of BONES) {
    const v = Math.min(
      target.vis?.[a] ?? 1, target.vis?.[b] ?? 1,
      current.vis?.[a] ?? 1, current.vis?.[b] ?? 1,
    );
    if (v < MIN_VIS) continue;
    const tv = sub(t[b] as NPt, t[a] as NPt), cv = sub(c[b] as NPt, c[a] as NPt);
    const cos = dot(tv, cv) / (mag(tv) * mag(cv) || 1e-9);
    sum += w * v * Math.max(0, cos) ** 2;
    wsum += w * v;
  }
  return wsum > 0 ? 100 * (sum / wsum) : 0;
}

/** Physical mirror: swap L/R joints and flip x. A left-facing side stance
 *  should match a right-facing side target — silhouettes are symmetric. */
function mirrorPose(k: AnyPose): AnyPose {
  const flip = (p: NPt): NPt => p.map((v, i) => (i === 0 ? -v : v));
  const m = {
    nose: flip(k.nose as NPt), shL: flip(k.shR as NPt), shR: flip(k.shL as NPt),
    elL: flip(k.elR as NPt), elR: flip(k.elL as NPt), wrL: flip(k.wrR as NPt), wrR: flip(k.wrL as NPt),
    hipL: flip(k.hipR as NPt), hipR: flip(k.hipL as NPt),
    kneeL: flip(k.kneeR as NPt), kneeR: flip(k.kneeL as NPt),
    ankL: flip(k.ankR as NPt), ankR: flip(k.ankL as NPt),
  };
  if (!k.vis) return m as AnyPose;
  const mv: Record<string, number> = {};
  for (const [j, v] of Object.entries(k.vis)) {
    const jm = j.endsWith("L") ? j.slice(0, -1) + "R" : j.endsWith("R") ? j.slice(0, -1) + "L" : j;
    mv[jm] = v as number;
  }
  return { ...m, vis: mv } as AnyPose;
}

/** Worst misplaced joint by position — for hints when no angle is off. */
function worstPlacedJoint(target: AnyPose, current: AnyPose): { name: string; diff: number } | null {
  const t = normOf(target), c = normOf(current);
  let worst: { name: string; diff: number } | null = null;
  for (const j of POS_JOINTS) {
    const v = Math.min(target.vis?.[j] ?? 1, current.vis?.[j] ?? 1);
    if (v < MIN_VIS) continue;
    const d = Math.hypot(...sub(t[j] as NPt, c[j] as NPt));
    const tol = POS_K[j].k * 1.5; // ~65% credit boundary
    if (d > tol && (!worst || d / tol > worst.diff)) worst = { name: `${JOINT_WORD[j]} placement`, diff: d / tol };
  }
  return worst;
}

/** Per-joint breakdown for UI hints — null when everything is within tolerance. */
export function worstJoint(target: AnyPose, current: AnyPose): { name: string; diff: number } | null {
  const ta = jointAngles(target), ca = jointAngles(current);
  let worst: { name: string; diff: number } | null = null;
  for (const a of ANGLES) {
    // Gate on the WORSE of current/target visibility — an unreliable joint
    // on either side makes the angle comparison meaningless.
    const v = Math.min(angleVis(current, a.joints), angleVis(target, a.joints));
    if (v < MIN_VIS) continue;
    const d = Math.abs(ta[a.name] - ca[a.name]);
    if (d > ANGLE_TOLERANCE && (!worst || d / ANGLE_TOLERANCE > worst.diff)) {
      worst = { name: a.name, diff: d / ANGLE_TOLERANCE };
    }
  }
  // Position errors with fine angles (limb misplaced without changing bend).
  const placed = worstPlacedJoint(target, current);
  if (placed && (!worst || placed.diff > worst.diff)) return placed;
  return worst;
}

/**
 * 0–100 stance match. Three-channel blend:
 *   40% joint angles — bent-vs-straight, proportion-invariant.
 *   30% OKS positions — placement errors angles can't see; smooth gradient.
 *   30% bone directions — the ML Kit embedding approach: limb axes as
 *       vectors, robust to whole-body rotation and camera tilt.
 * Side-ish targets also score against the mirrored pose — a left-facing
 * side stance is a right-facing target flipped. Facing gate: opposite
 * facings on a square-on target are capped.
 */
export function scorePose(target: AnyPose, current: AnyPose): number {
  const ta = jointAngles(target), ca = jointAngles(current);
  let sum = 0, wsum = 0;
  for (const a of ANGLES) {
    // Weight by the worse of current/target visibility; skip occluded angles.
    const v = Math.min(angleVis(current, a.joints), angleVis(target, a.joints));
    if (v < MIN_VIS) continue;
    const d = Math.abs(ta[a.name] - ca[a.name]);
    sum += a.w * v * Math.max(0, 100 * (1 - d / ANGLE_TOLERANCE));
    wsum += a.w * v;
  }
  const angleScore = wsum > 0 ? sum / wsum : 0;
  let posScore = positionalScore(target, current);
  let dirScore = boneScore(target, current);
  const tf = facingness(target), cf = facingness(current);
  if (Math.abs(tf) < 0.35) {
    // Profile target: the mirrored stance is equally valid.
    const mt = mirrorPose(target);
    posScore = Math.max(posScore, positionalScore(mt, current));
    dirScore = Math.max(dirScore, boneScore(mt, current));
  }
  let score = wsum > 0 ? angleScore * 0.4 + posScore * 0.3 + dirScore * 0.3 : (posScore + dirScore) / 2;
  // Both clearly square-on but opposite facings → wrong side of the body.
  if (Math.abs(tf) > 0.5 && Math.abs(cf) > 0.5 && Math.sign(tf) !== Math.sign(cf)) score *= 0.45;
  return Math.round(score);
}

// Built-in targets (normalized space: mid-hip origin, torso = 1 unit,
// y grows downward so shoulders are negative). Approximate relaxed stances —
// a prior photo of the user's own pose always beats these.
export const DEFAULT_POSES: Record<"front" | "side" | "back" | "flexFront" | "flexBack", KeyPose> = {
  // NOTE: x is mirrored vs a viewer's perspective — landmark "L" joints sit
  // on image-right for a front-facing person, which is what facingness()
  // checks. Getting this wrong caps first-time users below the threshold.
  front: {
    nose: [0, -1.62], shL: [0.45, -1.02], shR: [-0.45, -1.02],
    elL: [0.66, -0.5], elR: [-0.66, -0.5], wrL: [0.72, 0.02], wrR: [-0.72, 0.02],
    hipL: [0.16, -0.02], hipR: [-0.16, -0.02],
    kneeL: [0.2, 0.95], kneeR: [-0.2, 0.95], ankL: [0.24, 1.95], ankR: [-0.24, 1.95],
  },
  // Side-on: body profile, arms relaxed. Approximate — prior photos refine it.
  side: {
    nose: [0.1, -1.6], shL: [-0.05, -1.0], shR: [0.12, -1.0],
    elL: [-0.18, -0.48], elR: [0.2, -0.48], wrL: [-0.2, 0.04], wrR: [0.24, 0.04],
    hipL: [-0.04, 0], hipR: [0.1, 0],
    kneeL: [-0.05, 0.95], kneeR: [0.12, 0.95], ankL: [-0.06, 1.95], ankR: [0.14, 1.95],
  },
  // Back: same stance as front, head slightly lower signal.
  back: {
    nose: [0, -1.6], shL: [-0.45, -1.02], shR: [0.45, -1.02],
    elL: [-0.66, -0.5], elR: [0.66, -0.5], wrL: [-0.72, 0.02], wrR: [0.72, 0.02],
    hipL: [-0.16, -0.02], hipR: [0.16, -0.02],
    kneeL: [-0.2, 0.95], kneeR: [0.2, 0.95], ankL: [-0.24, 1.95], ankR: [0.24, 1.95],
  },
  // Front double-biceps: upper arms out to ~shoulder height, fists up.
  flexFront: {
    nose: [0, -1.62], shL: [0.45, -1.02], shR: [-0.45, -1.02],
    elL: [0.88, -0.98], elR: [-0.88, -0.98], wrL: [0.8, -1.5], wrR: [-0.8, -1.5],
    hipL: [0.16, -0.02], hipR: [-0.16, -0.02],
    kneeL: [0.2, 0.95], kneeR: [-0.2, 0.95], ankL: [0.24, 1.95], ankR: [-0.24, 1.95],
  },
  // Back double-biceps — same arm position, back to camera (x mirrored).
  flexBack: {
    nose: [0, -1.6], shL: [-0.45, -1.02], shR: [0.45, -1.02],
    elL: [-0.88, -0.98], elR: [0.88, -0.98], wrL: [-0.8, -1.5], wrR: [0.8, -1.5],
    hipL: [-0.16, -0.02], hipR: [0.16, -0.02],
    kneeL: [-0.2, 0.95], kneeR: [0.2, 0.95], ankL: [-0.24, 1.95], ankR: [0.24, 1.95],
  },
};
