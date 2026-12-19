// Maqam identification for Qur'anic recitation.
//
// Two evidence paths are fused:
//  1. A published ANN trained on the Maqam-478 Qur'an recitation corpus:
//     mean librosa MFCC(26) at 22050Hz -> 128/64/32 dense ReLU -> 8-way softmax.
//  2. A musicological check inspired by MORTY/MaqamNet: octave-wrapped
//     pitch-class histograms are circularly correlated with canonical 7-degree
//     maqam templates, so the result carries a tonic + scale explanation.

import type { PitchFrame } from "../live/pitch";
import { dct2, hann, melFilterBank, resampleLinear, fftMagnitudes } from "./dsp";
import { MAQAM_MODEL } from "./maqam-weights";

export interface MaqamCandidate {
  key: string;
  name: string;
  arabic: string;
  probability: number;
  modelProbability: number;
  theoryProbability: number;
}

export interface MaqamSegment {
  startSec: number;
  endSec: number;
  name: string;
  arabic: string;
  conf: number;
  tonicNote: string;
  /** Best upper tetrachord heard in this window — a mid-āyah modulation that
   *  swaps only the upper jins still splits the segment. */
  upJins?: string;
  upJinsArabic?: string;
}

export interface MaqamResult {
  top: MaqamCandidate;
  candidates: MaqamCandidate[];
  confidence: number;
  agreement: "model+theory" | "model-led" | "uncertain";
  tonicHz: number | null;
  tonicNote: string;
  scaleCents: number[];
  evidence: string;
  segments?: MaqamSegment[];
  /** The detected lower+upper tetrachords — the explainable "why" behind
   *  the scale verdict (e.g. Bayat = Bayati on tonic + Nahawand on 5th). */
  ajnas?: { low: string; lowArabic: string; up: string; upArabic: string };
}

const ARABIC: Record<string, string> = {
  Ajam: "عجم", Bayat: "بيات", Hijaz: "حجاز", Kurd: "كرد",
  Nahawand: "نهاوند", Rast: "رست", Saba: "صبا", Seka: "سيكا",
};

// Canonical 7-degree scales (cents above tonic), matched to the model labels.
// DiArMaqAr/Cairo-Congress-derived values rounded to the nearest practical bin.
const SCALES: Record<string, number[]> = {
  Ajam: [0, 200, 400, 500, 700, 900, 1100],
  Bayat: [0, 150, 300, 500, 700, 800, 1000],
  Hijaz: [0, 100, 400, 500, 700, 850, 1000],
  Kurd: [0, 100, 300, 500, 700, 800, 1000],
  Nahawand: [0, 200, 300, 500, 700, 800, 1100],
  Rast: [0, 200, 350, 500, 700, 900, 1050],
  Saba: [0, 150, 300, 400, 700, 800, 1000],
  Seka: [0, 150, 350, 550, 700, 850, 1050],
};

// ── Ajnās (tetrachords) — the structural layer a flat scale can't see ──
// A maqam is lower jins + upper jins anchored on a degree (the ghammaz),
// not a free 7-note list — and modulations are almost always a tetrachord
// swap, not a whole-scale swap. Scoring the two ajnās separately means two
// maqamat that share five degrees but stack DIFFERENT ajnās no longer tie:
// the upper jins's distinguishing degrees carry their own evidence.
// This mirrors the jins-first analysis of Oriental-Maqam-Analyzer and the
// tetrachord priors in maqam-music theory (MaqamWorld/DiArMaqAr).
const JINS: Record<string, number[]> = {
  nahawand: [0, 200, 300, 500],
  hijaz:    [0, 100, 500, 700],
  kurd:     [0, 100, 300, 500],
  rast:     [0, 200, 350, 500],
  bayati:   [0, 150, 300, 500],
  ajam:     [0, 200, 400, 500],
  saba:     [0, 150, 300, 400],
  sikah:    [0, 150, 300, 350],
};
const JINS_AR: Record<string, string> = {
  nahawand: "نهاوند", hijaz: "حجاز", kurd: "كرد", rast: "رست",
  bayati: "بياتي", ajam: "عجم", saba: "صبا", sikah: "سيكا",
};
/** @internal exported so the report can flag a non-standard upper jins. */
export const AJNAS: Record<string, { low: string; up: string; upBase: number }> = {
  Ajam:     { low: "ajam",     up: "ajam",     upBase: 700 },
  Bayat:    { low: "bayati",   up: "nahawand", upBase: 700 },
  Hijaz:    { low: "hijaz",    up: "nahawand", upBase: 700 },
  Kurd:     { low: "kurd",     up: "kurd",     upBase: 500 },
  Nahawand: { low: "nahawand", up: "hijaz",    upBase: 700 },
  Rast:     { low: "rast",     up: "rast",     upBase: 700 },
  Saba:     { low: "saba",     up: "hijaz",    upBase: 400 },
  Seka:     { low: "sikah",    up: "hijaz",    upBase: 350 },
};

/** Fraction of a jins's degrees the histogram actually visits (±50¢). */
function jinsFit(hist: Float32Array, degrees: number[], tonicBin: number): number {
  let s = 0;
  for (const d of degrees) s += Math.min(1, massNear(hist, tonicBin + Math.round(d / 10), 5) * 3);
  return s / degrees.length;
}

const N_FFT = 2048;
const HOP = 512;
const N_MELS = 128;
const N_MFCC = 26;
const MODEL_SR = 22050;
const PITCH_BINS = 120;

function dense(input: Float32Array, kernel: readonly number[], bias: readonly number[], inN: number, outN: number): Float32Array {
  const out = new Float32Array(outN);
  for (let o = 0; o < outN; o++) {
    let s = bias[o];
    for (let i = 0; i < inN; i++) s += input[i] * kernel[i * outN + o];
    out[o] = s;
  }
  return out;
}
const relu = (x: Float32Array) => {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(0, x[i]);
  return out;
};
function softmax(x: Float32Array): Float32Array {
  const m = Math.max(...x);
  const e = new Float32Array(x.length);
  let s = 0;
  for (let i = 0; i < x.length; i++) { e[i] = Math.exp(x[i] - m); s += e[i]; }
  for (let i = 0; i < e.length; i++) e[i] /= s || 1;
  return e;
}

/** librosa-compatible-enough MFCC mean: STFT 2048/512, 128 slaney mels, DCT-II. */
async function mfccMean(pcm: Float32Array): Promise<Float32Array> {
  const pad = N_FFT >> 1;
  const padded = new Float32Array(pcm.length + pad * 2);
  padded.set(pcm, pad);
  for (let i = 0; i < pad; i++) {
    padded[i] = pcm[pad - i] ?? pcm[0] ?? 0;
    padded[pad + pcm.length + i] = pcm[pcm.length - 1 - i] ?? pcm[pcm.length - 1] ?? 0;
  }
  const filters = melFilterBank(MODEL_SR, N_FFT, N_MELS);
  const acc = new Float32Array(N_MFCC);
  const win = new Float32Array(N_FFT);
  const mel = new Float32Array(N_MELS);
  let frames = 0, sinceYield = 0;

  for (let off = 0; off + N_FFT <= padded.length; off += HOP) {
    for (let i = 0; i < N_FFT; i++) win[i] = padded[off + i] * hann(N_FFT, i);
    const mag = fftMagnitudes(win);
    mel.fill(0);
    for (let m = 0; m < N_MELS; m++) {
      const fb = filters[m];
      let e = 0;
      for (let b = 0; b < fb.length; b++) e += mag[b] * mag[b] * fb[b];
      mel[m] = 10 * Math.log10(Math.max(e, 1e-10));
    }
    const mfcc = dct2(mel);
    for (let i = 0; i < N_MFCC; i++) acc[i] += mfcc[i];
    frames++;
    if (++sinceYield >= 160) {
      sinceYield = 0;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  for (let i = 0; i < acc.length; i++) acc[i] /= Math.max(1, frames);
  return acc;
}

function predictModel(features: Float32Array): Float32Array {
  const scaled = new Float32Array(features.length);
  for (let i = 0; i < features.length; i++) {
    scaled[i] = (features[i] - MAQAM_MODEL.mean[i]) / (MAQAM_MODEL.scale[i] || 1);
  }
  let x: Float32Array = scaled;
  for (let li = 0; li < MAQAM_MODEL.layers.length; li++) {
    const l = MAQAM_MODEL.layers[li];
    x = dense(x, l.kernel, l.bias, l.shape[0], l.shape[1]);
    if (li < MAQAM_MODEL.layers.length - 1) x = relu(x);
  }
  return softmax(x);
}

function gaussianTemplate(degrees: number[]): Float32Array {
  const out = new Float32Array(PITCH_BINS);
  const width = 1200 / PITCH_BINS;
  for (let b = 0; b < PITCH_BINS; b++) {
    for (const d of degrees) {
      const dist = Math.min(Math.abs(b * width - d), 1200 - Math.abs(b * width - d));
      out[b] += Math.exp(-0.5 * Math.pow(dist / 18, 2));
    }
  }
  const s = out.reduce((a, b) => a + b, 0) || 1;
  return out.map((v) => v / s) as Float32Array;
}

const TEMPLATES = Object.fromEntries(
  Object.entries(SCALES).map(([k, d]) => [k, gaussianTemplate(d)]),
) as Record<string, Float32Array>;

function pitchHistogram(frames: PitchFrame[], from = 0, to = 1): Float32Array {
  const voiced = frames.filter((f) => f.voiced && f.hz >= 60 && f.hz <= 800 && f.clarity >= 0.55);
  const out = new Float32Array(PITCH_BINS);
  if (!voiced.length) return out;
  const lo = Math.floor(voiced.length * from), hi = Math.max(lo + 1, Math.ceil(voiced.length * to));
  for (const f of voiced.slice(lo, hi)) {
    const c = ((1200 * Math.log2(f.hz / 110)) % 1200 + 1200) % 1200;
    const x = (c / 1200) * PITCH_BINS;
    const a = Math.floor(x) % PITCH_BINS, b = (a + 1) % PITCH_BINS, w = x - Math.floor(x);
    out[a] += (1 - w) * f.clarity;
    out[b] += w * f.clarity;
  }
  // Small wrap-aware smoothing keeps maqam microtones sharp but survives
  // ordinary vibrato/jitter.
  const sm = new Float32Array(PITCH_BINS);
  for (let i = 0; i < PITCH_BINS; i++) {
    sm[i] = out[(i + PITCH_BINS - 1) % PITCH_BINS] * 0.18 + out[i] * 0.64 + out[(i + 1) % PITCH_BINS] * 0.18;
  }
  const s = sm.reduce((a, b) => a + b, 0) || 1;
  return sm.map((v) => v / s) as Float32Array;
}

// Tonic is no longer pre-estimated: candidates come from the top-3
// tail-weighted peaks inside theoryScores (MaqamNet's latent-tonic idea —
// a single brittle pick used to poison every template score).

/**
 * Anchored template score: maqamat are NOT transpositions of each other,
 * so the tonic is fixed by estimateTonic and each template may only drift
 * ±TUNE_BINS to absorb tuning error — a free circular shift lets a wrong
 * scale's mid-degrees line up with the right scale's tail (Kurd vs Ajam,
 * Seka vs Rast collapse into each other).
 */
const TUNE_BINS = 3; // ±30¢
function anchoredScore(hist: Float32Array, template: Float32Array, tonicBin: number): number {
  let best = 0;
  for (let d = -TUNE_BINS; d <= TUNE_BINS; d++) {
    let s = 0;
    for (let i = 0; i < PITCH_BINS; i++) s += hist[(tonicBin + i + d + PITCH_BINS) % PITCH_BINS] * template[i];
    if (s > best) best = s;
  }
  return best;
}

/** Histogram mass within ±radius bins of a pitch-class bin (wrap-aware). */
function massNear(hist: Float32Array, center: number, radius = 5): number {
  let s = 0;
  for (let d = -radius; d <= radius; d++) s += hist[(center + d + PITCH_BINS) % PITCH_BINS];
  return s;
}

/**
 * Pairwise re-rank: when the two leaders are close, the overall dot-product
 * can't separate them — the scales share nearly every degree. Score ONLY
 * the degrees where they differ ≥50¢: whichever scale's distinguishing
 * positions collect more of the observed histogram wins the pair.
 */
function distinguishingWinner(
  hist: Float32Array, nameA: string, tonicA: number, nameB: string, tonicB: number,
): { winner: string; margin: number } {
  const sA = SCALES[nameA], sB = SCALES[nameB];
  let eA = 0, eB = 0;
  for (let d = 0; d < Math.min(sA.length, sB.length); d++) {
    if (Math.abs(sA[d] - sB[d]) < 50) continue;
    eA += massNear(hist, tonicA + Math.round(sA[d] / 10));
    eB += massNear(hist, tonicB + Math.round(sB[d] / 10));
  }
  return { winner: eA >= eB ? nameA : nameB, margin: Math.abs(eA - eB) / Math.max(1e-9, eA + eB) };
}

/** @internal exported for scripts/maqam-test */
export function theoryScores(frames: PitchFrame[]): { probs: Float32Array; tonicShift: number } {
  const hist = pitchHistogram(frames);
  const tail = pitchHistogram(frames, 0.6, 1);
  // Joint (maqam × tonic) search — MaqamNet's core insight: tonic
  // estimation is the dominant bottleneck, so don't make ONE brittle pick
  // that poisons every template. Score each scale at the top-3 plausible
  // tonics (tail-weighted: the qaṛār resolves at cadences) and let each
  // maqam keep its best anchoring.
  const weighted = Array.from(hist, (h, i) => h + tail[i] * 1.5);
  const tonicCandidates = weighted
    .map((w, i) => ({ w, i }))
    .sort((a, b) => b.w - a.w)
    .slice(0, 3)
    .map((c) => c.i);
  const scored = MAQAM_MODEL.classes.map((name) => {
    let best = 0, bestTonic = tonicCandidates[0];
    for (const t of tonicCandidates) {
      const s = anchoredScore(hist, TEMPLATES[name], t);
      if (s > best) { best = s; bestTonic = t; }
    }
    // Jins prior: the scale score gets boosted/discounted by whether the
    // histogram actually carries BOTH ajnās at that tonic. Multiplicative —
    // a wrong jins can't be rescued by the shared degrees.
    const aj = AJNAS[name];
    if (aj) {
      const low = jinsFit(hist, JINS[aj.low], bestTonic);
      const up = jinsFit(hist, JINS[aj.up], bestTonic + Math.round(aj.upBase / 10));
      best *= 0.62 + 0.38 * (0.6 * low + 0.4 * up);
    }
    return { name, s: best, tonic: bestTonic };
  });
  const ranked = scored.slice().sort((a, b) => b.s - a.s);
  // Distinguishing-degree re-rank between the two leaders when they're
  // within reach — Bayat vs Kurd differ on exactly ONE degree; the overall
  // template score can't see it, the pairwise test only looks at it.
  if (ranked.length >= 2 && ranked[0].s > 0 && ranked[1].s / ranked[0].s > 0.85) {
    const { winner, margin } = distinguishingWinner(hist, ranked[0].name, ranked[0].tonic, ranked[1].name, ranked[1].tonic);
    if (winner === ranked[1].name && margin > 0.15) ranked[0].s = ranked[1].s * 0.92;
  }
  const scores = MAQAM_MODEL.classes.map((n) => scored.find((x) => x.name === n)!.s);
  const m = Math.max(...scores);
  const exps = scores.map((s) => Math.exp((s - m) * 220));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return { probs: new Float32Array(exps.map((x) => x / sum)), tonicShift: ranked[0].tonic };
}

/** Ghammaz candidates for the upper jins — 4th (500), 5th (700), and the
 *  lower anchor Saba-family modulations use (~400). */
const UP_BASES = [400, 500, 700];

/** The upper tetrachord a window actually sounds like — best jins over the
 *  plausible anchors, not just the declared one. Null when nothing fits
 *  (too sparse to call). */
function upperJinsOf(hist: Float32Array, tonicBin: number): string | null {
  let bestName: string | null = null, bestScore = 0;
  for (const [n, deg] of Object.entries(JINS)) {
    for (const b of UP_BASES) {
      const s = jinsFit(hist, deg, tonicBin + Math.round(b / 10));
      if (s > bestScore) { bestScore = s; bestName = n; }
    }
  }
  return bestScore > 0.45 ? bestName : null;
}

/**
 * Modulation tracking: a recitation isn't one maqam — reciters modulate
 * mid-āyah. Sliding windows (5s, 2.5s hop) each get a full joint
 * (maqam × tonic) decision PLUS the best upper jins heard — so a partial
 * modulation that swaps only the upper tetrachord (the common case) still
 * splits the segment instead of being absorbed into the surrounding scale.
 * A single-window label or jins that disagrees with both neighbors is
 * noise and gets smoothed; consecutive same-(maqam, jins) windows merge
 * into a timestamped segment. Boundaries land where the mode actually
 * changes, not on fixed āyah lines.
 */
export function detectMaqamSegments(frames: PitchFrame[]): MaqamSegment[] {
  const voiced = frames.filter((f) => f.voiced && f.hz >= 60 && f.hz <= 800 && f.clarity >= 0.55);
  if (voiced.length < 80) return [];
  const t0 = voiced[0].t, tEnd = voiced[voiced.length - 1].t;
  const WIN = 5, HOP = 2.5;
  interface Win { t0: number; t1: number; idx: number; conf: number; tonic: number; upJins: string | null }
  const wins: Win[] = [];
  for (let s = t0; s + WIN * 0.5 <= tEnd; s += HOP) {
    const seg = voiced.filter((f) => f.t >= s && f.t < s + WIN);
    if (seg.length < 20) continue;
    const { probs, tonicShift } = theoryScores(seg);
    const idx = probs.indexOf(Math.max(...probs));
    wins.push({ t0: s, t1: s + WIN, idx, conf: probs[idx], tonic: tonicShift, upJins: upperJinsOf(pitchHistogram(seg), tonicShift) });
  }
  if (!wins.length) return [];
  for (let i = 1; i < wins.length - 1; i++) {
    if (wins[i].idx !== wins[i - 1].idx && wins[i].idx !== wins[i + 1].idx && wins[i - 1].idx === wins[i + 1].idx) {
      wins[i].idx = wins[i - 1].idx;
    }
    // Same for the jins label within a stable-maqam run — a lone upper-jins
    // flip between identical neighbors is a vibrato artifact, not a
    // modulation.
    if (wins[i].idx === wins[i - 1].idx && wins[i].idx === wins[i + 1].idx &&
        wins[i].upJins !== wins[i - 1].upJins && wins[i - 1].upJins === wins[i + 1].upJins) {
      wins[i].upJins = wins[i - 1].upJins;
    }
  }
  const segs: MaqamSegment[] = [];
  for (const w of wins) {
    const name = MAQAM_MODEL.classes[w.idx];
    const last = segs[segs.length - 1];
    if (last && last.name === name && last.upJins === (w.upJins ?? undefined)) {
      last.endSec = w.t1;
      last.conf = (last.conf + w.conf) / 2;
    } else {
      segs.push({
        startSec: w.t0, endSec: w.t1, name,
        arabic: ARABIC[name] ?? name, conf: w.conf,
        tonicNote: noteName(110 * Math.pow(2, (w.tonic * (1200 / PITCH_BINS)) / 1200)),
        upJins: w.upJins ?? undefined,
        upJinsArabic: w.upJins ? JINS_AR[w.upJins] : undefined,
      });
    }
  }
  return segs;
}

function noteName(hz: number): string {
  if (!hz) return "—";
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export async function detectMaqam(pcm: Float32Array, sampleRate: number, frames: PitchFrame[]): Promise<MaqamResult | null> {
  const voiced = frames.filter((f) => f.voiced).length;
  if (pcm.length < sampleRate * 1.2 || voiced < 40) return null;
  const down = resampleLinear(pcm, sampleRate, MODEL_SR);
  const mfcc = await mfccMean(down);
  const model = predictModel(mfcc);
  const theory = theoryScores(frames);
  // Fusion: the MFCC net was trained on studio recitations and collapses on
  // phone-mic input — its OOD failure mode is locking one class (Kurd, the
  // feature-space centroid), and at any meaningful weight that lock is
  // mathematically unbeatable. Worse, Kurd's scale sits within ~50¢ of
  // Bayat/Saba on nearly every degree, so it's also the theory channel's
  // generic runner-up — Kurd wins unless BOTH channels are restrained.
  //
  // The tonic-anchored scale match is the verifiable channel (it passes all
  // 8 canonical-scale tests and explains its answer), so it leads. The net
  // only survives as a weak prior that breaks near-ties — and votes zero
  // when it saturates, the signature of collapse.
  const modelTop = Math.max(...model);
  const modelArgmax = model.indexOf(modelTop);
  const theoryArgmax = theory.probs.indexOf(Math.max(...theory.probs));
  const saturated = modelTop >= 0.97;
  const wModel = saturated ? 0 : 0.15;
  const probs = new Float32Array(model.length);
  for (let i = 0; i < probs.length; i++) probs[i] = model[i] * wModel + theory.probs[i] * (1 - wModel);

  const candidates: MaqamCandidate[] = MAQAM_MODEL.classes.map((name, i) => ({
    key: name.toLowerCase(), name, arabic: ARABIC[name] ?? name,
    probability: probs[i], modelProbability: model[i], theoryProbability: theory.probs[i],
  })).sort((a, b) => b.probability - a.probability);
  const top = candidates[0];
  const second = candidates[1];
  const topIndex = MAQAM_MODEL.classes.indexOf(top.name as (typeof MAQAM_MODEL.classes)[number]);
  const tonicHz = 110 * Math.pow(2, (theory.tonicShift * (1200 / PITCH_BINS)) / 1200);
  const margin = top.probability - (second?.probability ?? 0);
  const confidence = Math.max(0, Math.min(1, top.probability * 0.75 + margin * 2.5));
  const agreement = modelArgmax === theoryArgmax
    ? "model+theory"
    : saturated || top.theoryProbability === Math.max(...theory.probs)
      ? "uncertain"
      : "model-led";
  return {
    top,
    candidates: candidates.slice(0, 4),
    confidence,
    agreement,
    tonicHz,
    tonicNote: noteName(tonicHz),
    scaleCents: SCALES[top.name],
    segments: detectMaqamSegments(frames),
    ajnas: AJNAS[top.name]
      ? { low: AJNAS[top.name].low, lowArabic: JINS_AR[AJNAS[top.name].low], up: AJNAS[top.name].up, upArabic: JINS_AR[AJNAS[top.name].up] }
      : undefined,
    evidence: `ANN ${MAQAM_MODEL.classes[modelArgmax]} ${(model[modelArgmax] * 100).toFixed(0)}% · scale ${SCALES[top.name].join("/")}¢${topIndex >= 0 ? "" : ""}`,
  };
}
