// Comparison normalization for progress photos.
//
// Two problems make raw back-to-back photos look inconsistent:
//   1. Framing drift — the user stands closer/further each check-in, so the
//      body jumps size between slides. Fix: anchor on the head segment
//      (nose → mid-shoulder) and scale/translate every photo so heads are
//      the same on-screen size at the same spot — a seamless morph.
//   2. Exposure/lighting drift — different days, different bulbs. Fix:
//      Reinhard-style mean/std luminance matching — measure each photo
//      downscaled, then gain/offset it toward the reference photo's
//      statistics via a canvas/CSS filter. Whole-image stats are robust
//      here because the photos share framing and background.
//
// Both are best-effort: photos without stored landmarks render centered
// and unfiltered, exactly like before.

export interface LumStats { mean: number; std: number }

const SAMPLE = 64; // downsample grid for stats — cheap and noise-averaging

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

const statsCache = new Map<string, Promise<LumStats | null>>();
export function luminanceStats(src: string): Promise<LumStats | null> {
  let p = statsCache.get(src);
  if (!p) {
    p = (async () => {
      const img = await loadImage(src);
      if (!img) return null;
      const c = document.createElement("canvas");
      c.width = c.height = SAMPLE;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
      const d = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data;
      let sum = 0, sq = 0;
      const n = SAMPLE * SAMPLE;
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        sum += l; sq += l * l;
      }
      const mean = sum / n;
      return { mean, std: Math.sqrt(Math.max(1, sq / n - mean * mean)) };
    })();
    statsCache.set(src, p);
  }
  return p;
}

/** CSS/canvas filter matching `cur`'s luminance distribution to `ref`'s. */
export function exposureFilter(cur: LumStats, ref: LumStats): string {
  const gain = Math.min(1.6, Math.max(0.6, ref.mean / Math.max(1, cur.mean)));
  const spread = Math.min(1.4, Math.max(0.7, ref.std / Math.max(1, cur.std)));
  if (Math.abs(gain - 1) < 0.04 && Math.abs(spread - 1) < 0.04) return "none";
  return `brightness(${gain.toFixed(3)}) contrast(${spread.toFixed(3)})`;
}

export interface FaceAnchor {
  /** face anchor in image-normalized coords (nose) */
  x: number;
  y: number;
  /** head-segment length, nose → mid-shoulder, normalized */
  size: number;
}

/** Nose + mid-shoulder anchor from stored 33-point landmarks. */
export function faceAnchor(pose: number[][] | null | undefined): FaceAnchor | null {
  if (!pose || pose.length < 33) return null;
  const nose = pose[0], shL = pose[11], shR = pose[12];
  if (!nose || !shL || !shR) return null;
  const mx = (shL[0] + shR[0]) / 2, my = (shL[1] + shR[1]) / 2;
  const size = Math.hypot(nose[0] - mx, nose[1] - my);
  if (!(size > 0.01)) return null;
  return { x: nose[0], y: nose[1], size };
}

/**
 * Destination rect (in frame px) for a photo drawn inside a W×H frame so
 * its face lands on the reference anchor at the reference size.
 * Base fit is contain; the scale multiplies that.
 */
export function alignRect(
  imgW: number, imgH: number, cur: FaceAnchor | null, ref: FaceAnchor | null,
  W: number, H: number,
): { x: number; y: number; w: number; h: number } {
  const s = Math.min(W / imgW, H / imgH); // contain fit
  let w = imgW * s, h = imgH * s;
  if (!cur || !ref) return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  const k = Math.min(2.5, Math.max(0.4, ref.size / cur.size));
  w *= k; h *= k;
  // The reference anchor sits in the contain-fit box; place the scaled
  // image so the current anchor lands on the same frame position.
  const cw = w / k, ch = h / k;
  const refX = (W - cw) / 2 + ref.x * cw, refY = (H - ch) / 2 + ref.y * ch;
  return { x: refX - cur.x * w, y: refY - cur.y * h, w, h };
}
