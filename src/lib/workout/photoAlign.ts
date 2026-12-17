// Comparison normalization for progress photos.
//
// Two problems make raw back-to-back photos look inconsistent:
//   1. Framing drift — the user stands closer/further/tilted each check-in.
//      Fix: a similarity transform (scale + rotation + translation) solved
//      from body anchors — eye pair first (like the photo-a-day aligners),
//      falling back to the shoulder line, then the torso axis. Bodies
//      morph seamlessly when these anchors coincide.
//   2. Lighting/tone drift — different days, different bulbs. Fix:
//      per-channel RGB gain matching measured on the SUBJECT region
//      (bounding box of the pose landmarks), not the whole frame — walls
//      and floors shouldn't decide the skin tone. This is the approach
//      matthewearl/photo-a-day-aligner uses ("RGB scaling so all faces
//      have the same average RGB"), extended to the torso for full-body
//      shots. Gain-only (no offset) preserves blacks — an offset term
//      lifts noise floors and looks washed out.
//
// Everything is best-effort: photos without landmarks render centered
// and unfiltered, exactly like before. Originals are never rewritten —
// alignment is a display-time transform, so it can always be recomputed.

// MediaPipe pose indices used as anchors.
const IDX = { nose: 0, eyeL: 2, eyeR: 5, shL: 11, shR: 12, hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankL: 27, ankR: 28 } as const;

export interface AnchorSet {
  /** ordered anchor pairs for the similarity solve: vectors whose direction
   *  is anatomically meaningful */
  hPair: [[number, number], [number, number]] | null; // horizontal axis (eyes or shoulders)
  vPair: [[number, number], [number, number]]; // vertical axis (mid-shoulder → mid-hip)
  /** anchor point for translation (mid-shoulder) */
  center: [number, number];
  /** subject bounding box for tone stats */
  box: { x: number; y: number; w: number; h: number };
  /** skin-dominant region (torso trunk) for tone stats — tighter than box:
   *  shorts, shoes and wall edges inside the bbox pollute the RGB mean;
   *  the shoulder→hip trunk is the bare-skin area that survives across
   *  front, side and back shots. */
  tone: { x: number; y: number; w: number; h: number };
}

const pt = (pose: number[][], i: number): [number, number] | null =>
  pose[i] && Number.isFinite(pose[i][0]) && Number.isFinite(pose[i][1]) ? [pose[i][0], pose[i][1]] : null;

const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Extract the alignment anchors from stored 33-point landmarks. */
export function bodyAnchors(pose: number[][] | null | undefined): AnchorSet | null {
  if (!pose || pose.length < 33) return null;
  const eyeL = pt(pose, IDX.eyeL), eyeR = pt(pose, IDX.eyeR);
  const shL = pt(pose, IDX.shL), shR = pt(pose, IDX.shR);
  const hipL = pt(pose, IDX.hipL), hipR = pt(pose, IDX.hipR);
  if (!shL || !shR || !hipL || !hipR) return null;
  const mSh = mid(shL, shR), mHip = mid(hipL, hipR);
  if (Math.hypot(mSh[0] - mHip[0], mSh[1] - mHip[1]) < 0.02) return null;
  // Eyes beat shoulders for roll/scale when both are detected and far
  // enough apart — shoulder landmarks jitter ±a few px, eyes barely move.
  let hPair: AnchorSet["hPair"] = null;
  if (eyeL && eyeR && Math.hypot(eyeL[0] - eyeR[0], eyeL[1] - eyeR[1]) > 0.008) {
    hPair = [eyeL, eyeR];
  } else if (Math.hypot(shL[0] - shR[0], shL[1] - shR[1]) > 0.02) {
    hPair = [shL, shR];
  }
  const vPair: AnchorSet["vPair"] = [mSh, mHip];
  // Subject bbox — padded, clamped — used for tone sampling.
  const xs: number[] = [], ys: number[] = [];
  for (const p of pose) {
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) { xs.push(p[0]); ys.push(p[1]); }
  }
  const x0 = Math.max(0, Math.min(...xs) - 0.04), x1 = Math.min(1, Math.max(...xs) + 0.04);
  const y0 = Math.max(0, Math.min(...ys) - 0.04), y1 = Math.min(1, Math.max(...ys) + 0.04);
  // Torso tone box: the trunk quad (shoulder→hip span) shrunk inward —
  // limb landmarks wander, the trunk is the stable skin sample.
  const sw = Math.hypot(shL[0] - shR[0], shL[1] - shR[1]) || 0.15;
  const tx0 = Math.max(0, Math.min(shL[0], shR[0], hipL[0], hipR[0]) - sw * 0.15);
  const tx1 = Math.min(1, Math.max(shL[0], shR[0], hipL[0], hipR[0]) + sw * 0.15);
  const ty0 = Math.max(0, mSh[1] - sw * 0.2);
  const ty1 = Math.min(1, mHip[1] + sw * 0.35);
  return {
    hPair, vPair, center: mSh,
    box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
    tone: { x: tx0, y: ty0, w: Math.max(0.02, tx1 - tx0), h: Math.max(0.02, ty1 - ty0) },
  };
}

/**
 * Similarity transform from `cur` anchors to `ref` anchors.
 * Rotation comes from the horizontal axis (eyes/shoulders) when both poses
 * have one; scale is the geometric mean of the horizontal + vertical axis
 * ratios so neither limb jitter nor tilt dominates.
 */
export function similarity(cur: AnchorSet, ref: AnchorSet): { scale: number; angle: number } {
  const len = (v: [number, number][]) => Math.hypot(v[1][0] - v[0][0], v[1][1] - v[0][1]);
  const rotOf = (v: [number, number][]) => Math.atan2(v[1][1] - v[0][1], v[1][0] - v[0][0]);
  const sH = cur.hPair && ref.hPair ? len(ref.hPair) / (len(cur.hPair) || 1e-9) : null;
  const sV = len(ref.vPair) / (len(cur.vPair) || 1e-9);
  const scale = Math.min(2.5, Math.max(0.4, sH !== null ? Math.sqrt(sH * sV) : sV));
  // Roll is detected only where both poses expose the same axis — a side
  // shot's eye line means something different than a front shot's.
  const angle = cur.hPair && ref.hPair
    ? Math.max(-0.35, Math.min(0.35, rotOf(ref.hPair) - rotOf(cur.hPair)))
    : 0;
  return { scale, angle };
}

export interface LumStats { r: number; g: number; b: number }

const statsCache = new Map<string, Promise<LumStats | null>>();

const imgCache = new Map<string, Promise<HTMLImageElement | null>>();
export function loadImage(src: string): Promise<HTMLImageElement | null> {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((res) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}

/** Mean RGB over the subject region (or center 50% when no pose). */
export function subjectStats(src: string, box?: { x: number; y: number; w: number; h: number } | null): Promise<LumStats | null> {
  const key = `${src}#${box ? `${box.x.toFixed(3)},${box.y.toFixed(3)},${box.w.toFixed(3)},${box.h.toFixed(3)}` : "c"}`;
  let p = statsCache.get(key);
  if (!p) {
    p = (async () => {
      const img = await loadImage(src);
      if (!img) return null;
      const b = box ?? { x: 0.25, y: 0.15, w: 0.5, h: 0.7 };
      const S = 48; // downsample — noise-averaging + fast
      const c = document.createElement("canvas");
      c.width = c.height = S;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, b.x * img.width, b.y * img.height, b.w * img.width, b.h * img.height, 0, 0, S, S);
      const d = ctx.getImageData(0, 0, S, S).data;
      let r = 0, g = 0, bl = 0;
      const n = S * S;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; }
      return { r: r / n, g: g / n, b: bl / n };
    })();
    statsCache.set(key, p);
  }
  return p;
}

/** Per-channel gains matching `cur`'s subject tone to `ref`'s — clamped so
 *  a bad sample can't nuke a photo. */
export function rgbGain(cur: LumStats, ref: LumStats): [number, number, number] {
  const g = (c: number, r: number) => Math.min(1.8, Math.max(0.55, r / Math.max(8, c)));
  return [g(cur.r, ref.r), g(cur.g, ref.g), g(cur.b, ref.b)];
}

/**
 * Draw `img` into ctx (frame W×H px) aligned to `ref` anchors: contain-fit,
 * similarity-corrected about the current anchor center, then per-channel
 * gain toward `gains` (skip the pixel pass when ~identity).
 */
export function drawAligned(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  cur: AnchorSet | null, ref: AnchorSet | null,
  gains: [number, number, number] | null,
  W: number, H: number,
): void {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const s0 = Math.min(W / img.width, H / img.height);
  if (!cur || !ref) {
    const w = img.width * s0, h = img.height * s0;
    drawGained(ctx, img, (W - w) / 2, (H - h) / 2, w, h, gains, W, H);
    return;
  }
  const { scale, angle } = similarity(cur, ref);
  const cx = cur.center[0] * img.width, cy = cur.center[1] * img.height;
  // Reference anchor position in frame coords (reference drawn contain-fit).
  const rx = (W - img.width * s0) / 2 + ref.center[0] * img.width * s0;
  const ry = (H - img.height * s0) / 2 + ref.center[1] * img.height * s0;
  // Draw: translate so anchor → rx,ry after scale+rotate about the anchor.
  ctx.save();
  ctx.translate(rx, ry);
  ctx.rotate(angle);
  ctx.scale(s0 * scale, s0 * scale);
  ctx.translate(-cx, -cy);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
  if (gains && (Math.abs(gains[0] - 1) > 0.03 || Math.abs(gains[1] - 1) > 0.03 || Math.abs(gains[2] - 1) > 0.03)) {
    applyGain(ctx, W, H, gains);
  }
}

function drawGained(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement,
  x: number, y: number, w: number, h: number,
  gains: [number, number, number] | null, W: number, H: number,
): void {
  ctx.drawImage(img, x, y, w, h);
  if (gains && (Math.abs(gains[0] - 1) > 0.03 || Math.abs(gains[1] - 1) > 0.03 || Math.abs(gains[2] - 1) > 0.03)) {
    applyGain(ctx, W, H, gains);
  }
}

/** Multiply RGB channels over the painted frame — gain-only tone match. */
function applyGain(ctx: CanvasRenderingContext2D, W: number, H: number, g: [number, number, number]): void {
  try {
    const d = ctx.getImageData(0, 0, W, H);
    const px = d.data;
    for (let i = 0; i < px.length; i += 4) {
      px[i] = Math.min(255, px[i] * g[0]);
      px[i + 1] = Math.min(255, px[i + 1] * g[1]);
      px[i + 2] = Math.min(255, px[i + 2] * g[2]);
    }
    ctx.putImageData(d, 0, 0);
  } catch { /* tainted canvas / OOM — show unfiltered rather than blank */ }
}
