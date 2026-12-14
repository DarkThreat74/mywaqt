// Reference compare: banded multi-feature DTW between two pitch/speech
// contours. Pitch is normalized in cents relative to each contour's own
// median, so voice range does not affect the melodic-shape score.

import type { PitchFrame } from "../live/pitch";

export interface Divergence {
  tSec: number;      // start (session time)
  durSec: number;
  centsOff: number;  // mean signed gap in the window
  kind: "pitch" | "timing" | "energy";
}

export interface CompareResult {
  /** 0–100 contour match over voiced overlap */
  match: number;
  /** mean absolute cents deviation on voiced frames */
  meanCents: number;
  /** worst divergent windows, worst-first */
  divergences: Divergence[];
  /** tempo ratio mine/reference — >1 = I recited faster */
  tempoRatio: number;
  /** 0–100 rhythm envelope match */
  rhythmMatch: number;
  /** 0–100 pause-map agreement */
  pauseMatch: number;
  /** 0..1 alignment confidence based on coverage + distance */
  confidence: number;
}

const C = (hz: number, ref: number) => 1200 * Math.log2(hz / ref);
const med = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s[s.length >> 1] ?? 0;
};

// Fixed 50ms feature grid: normalized cents + energy + onset flux. Speech
// without a stable F0 remains represented by energy/onset evidence.
function featureSeries(frames: PitchFrame[], gridSec = 0.05): { cs: number[]; es: number[]; xs: number[]; act: boolean[]; t0: number } {
  if (!frames.length) return { cs: [], es: [], xs: [], act: [], t0: 0 };
  const t0 = frames[0].t, t1 = frames[frames.length - 1].t;
  const ref = med(frames.filter((f) => f.voiced).map((f) => f.hz)) || 110;
  const n = Math.max(0, Math.ceil((t1 - t0) / gridSec));
  const cs = new Array(n).fill(NaN), es = new Array(n).fill(0), xs = new Array(n).fill(0), act = new Array(n).fill(false);
  for (const f of frames) {
    const i = Math.floor((f.t - t0) / gridSec);
    if (i < 0 || i >= n) continue;
    if (f.voiced) cs[i] = C(f.hz, ref);
    es[i] = Math.max(es[i], f.rms);
    xs[i] = Math.max(xs[i], f.flux ?? 0);
    act[i] ||= f.speechActive || f.voiced || (f.snr ?? 0) >= 2.2;
  }
  // Light interpolation across one-cell pitch gaps keeps DTW from charging
  // silence for an unvoiced consonant inside a continuous phrase.
  for (let i = 1; i < n - 1; i++) {
    if (!Number.isNaN(cs[i])) continue;
    let l = i - 1, r = i + 1;
    while (l >= 0 && Number.isNaN(cs[l])) l--;
    while (r < n && Number.isNaN(cs[r])) r++;
    if (l >= 0 && r < n && r - l <= 3) cs[i] = cs[l] + (cs[r] - cs[l]) * ((i - l) / (r - l));
  }
  return { cs, es, xs, act, t0 };
}

export function compareContours(mine: PitchFrame[], ref: PitchFrame[]): CompareResult | null {
  const A = featureSeries(mine), B = featureSeries(ref);
  if (!A.cs.length || !B.cs.length) return null;
  const n = A.cs.length, m = B.cs.length;
  const band = Math.max(20, Math.floor(Math.max(n, m) * 0.25)); // ±25% warp

  const GAP = 90;
  const width = m + 1;
  const prev = new Float64Array(width);
  const path = new Uint8Array((n + 1) * (m + 1));
  for (let j = 0; j <= m; j++) { prev[j] = j * GAP; path[j] = 2; }
  prev[0] = 0;

  const cellCost = (i: number, j: number) => {
    const a = A.cs[i - 1], b = B.cs[j - 1];
    const activeDiff = A.act[i - 1] !== B.act[j - 1];
    if (activeDiff) return GAP + 30;
    if (!A.act[i - 1] && !B.act[j - 1]) return 8;
    const pitch = Number.isNaN(a) || Number.isNaN(b) ? 45 : Math.abs(a - b);
    const energy = Math.abs(A.es[i - 1] - B.es[j - 1]) * 220;
    const onset = Math.abs(A.xs[i - 1] - B.xs[j - 1]) * 45;
    return pitch * 0.72 + energy * 0.18 + onset * 0.10;
  };

  for (let i = 1; i <= n; i++) {
    let prevDiag = prev[0];
    prev[0] = i * GAP;
    const j0 = Math.max(1, Math.floor((m / n) * i) - band);
    const j1 = Math.min(m, Math.ceil((m / n) * i) + band);
    for (let j = 1; j <= m; j++) {
      const diag = prevDiag;
      prevDiag = prev[j];
      if (j < j0 || j > j1) { prev[j] = Infinity; continue; }
      const up = prev[j], left = j > 0 ? prev[j - 1] : Infinity;
      const best = Math.min(diag, up, left);
      prev[j] = cellCost(i, j) + best;
      path[i * width + j] = best === diag ? 0 : best === up ? 1 : 2;
    }
  }

  const gaps: { i: number; j: number; off: number; active: boolean; energy: number; onset: number }[] = [];
  let i = n, j = m;
  while (i > 0 && j > 0) {
    const a = A.cs[i - 1], b = B.cs[j - 1];
    const off = Number.isNaN(a) || Number.isNaN(b) ? GAP : a - b;
    gaps.push({ i: i - 1, j: j - 1, off: Number.isNaN(off) ? 0 : off, active: A.act[i - 1] && B.act[j - 1], energy: A.es[i - 1] - B.es[j - 1], onset: A.xs[i - 1] - B.xs[j - 1] });
    const p = path[i * width + j];
    if (p === 0) { i--; j--; } else if (p === 1) i--; else j--;
  }
  gaps.reverse();

  const valid = gaps.filter((g) => g.active && Math.abs(g.off) < GAP);
  const meanCents = valid.length ? valid.reduce((s, g) => s + Math.abs(g.off), 0) / valid.length : 0;
  const rhythm = gaps.length ? 1 - gaps.reduce((s, g) => s + Math.min(1, Math.abs(g.onset) * 2.2), 0) / gaps.length : 0;
  const pausePairs = gaps.filter((g) => g.active === false);
  const pauseAgreement = 1 - Math.min(1, pausePairs.length / Math.max(1, gaps.length * 0.22));
  const match = Math.max(0, Math.min(100, 100 - meanCents / 2));

  // Divergent windows: contiguous runs where pitch, timing, or energy evidence
  // disagrees for at least half a second.
  const WIN = Math.round(0.5 / 0.05);
  const divs: Divergence[] = [];
  let s = -1, acc = 0, kind: Divergence["kind"] = "pitch";
  gaps.forEach((g, idx) => {
    const badPitch = Math.abs(g.off) > 80 && Math.abs(g.off) < GAP;
    const badEnergy = Math.abs(g.energy) > 0.08;
    const badTiming = Math.abs(g.onset) > 0.18;
    const bad = badPitch || badEnergy || badTiming;
    if (bad && s < 0) { s = idx; acc = 0; kind = badTiming ? "timing" : badPitch ? "pitch" : "energy"; }
    if (bad) acc += g.off;
    if ((!bad || idx === gaps.length - 1) && s >= 0) {
      if (idx - s >= WIN) divs.push({ tSec: A.t0 + s * 0.05, durSec: (idx - s) * 0.05, centsOff: acc / (idx - s), kind });
      s = -1;
    }
  });
  divs.sort((a, b) => Math.abs(b.centsOff) - Math.abs(a.centsOff));

  const durA = mine.length ? mine[mine.length - 1].t - mine[0].t : 0;
  const durB = ref.length ? ref[ref.length - 1].t - ref[0].t : 0;
  const coverage = valid.length / Math.max(1, gaps.length);
  const confidence = Math.max(0, Math.min(1, coverage * 0.65 + (match / 100) * 0.35));
  return {
    match,
    meanCents,
    divergences: divs.slice(0, 5),
    tempoRatio: durB > 0 ? durA / durB : 1,
    rhythmMatch: Math.max(0, Math.min(100, rhythm * 100)),
    pauseMatch: Math.max(0, Math.min(100, pauseAgreement * 100)),
    confidence,
  };
}
