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

export interface MaqamResult {
  top: MaqamCandidate;
  candidates: MaqamCandidate[];
  confidence: number;
  agreement: "model+theory" | "model-led" | "uncertain";
  tonicHz: number | null;
  tonicNote: string;
  scaleCents: number[];
  evidence: string;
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

function xcorrScore(hist: Float32Array, template: Float32Array): { score: number; shift: number } {
  let best = -Infinity, shift = 0;
  for (let sh = 0; sh < PITCH_BINS; sh++) {
    let s = 0;
    for (let i = 0; i < PITCH_BINS; i++) s += hist[(i + sh) % PITCH_BINS] * template[i];
    if (s > best) { best = s; shift = sh; }
  }
  return { score: best, shift };
}

function theoryScores(frames: PitchFrame[]): { probs: Float32Array; tonicShift: number } {
  // Section-aware weighting: reciters establish the mode early and resolve it
  // at cadences, so opening/final distributions carry extra evidence.
  const parts = [pitchHistogram(frames), pitchHistogram(frames, 0, 0.25), pitchHistogram(frames, 0.75, 1)];
  const weights = [0.6, 0.2, 0.2];
  const raw = MAQAM_MODEL.classes.map((name) => {
    const t = TEMPLATES[name];
    let score = 0;
    let shift = 0;
    for (let i = 0; i < parts.length; i++) {
      const r = xcorrScore(parts[i], t);
      score += r.score * weights[i];
      if (i === 0) shift = r.shift;
    }
    return { score, shift };
  });
  const scores = raw.map((r) => r.score);
  const m = Math.max(...scores);
  const exps = scores.map((s) => Math.exp((s - m) * 220));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  const topIndex = scores.indexOf(m);
  return { probs: new Float32Array(exps.map((x) => x / sum)), tonicShift: raw[topIndex].shift };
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
  const probs = new Float32Array(model.length);
  for (let i = 0; i < probs.length; i++) probs[i] = model[i] * 0.78 + theory.probs[i] * 0.22;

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
  const agreement = top.modelProbability === Math.max(...model)
    ? top.theoryProbability >= 0.12 ? "model+theory" : "model-led"
    : "uncertain";
  const modelTopIndex = model.indexOf(Math.max(...model));
  return {
    top,
    candidates: candidates.slice(0, 4),
    confidence,
    agreement,
    tonicHz,
    tonicNote: noteName(tonicHz),
    scaleCents: SCALES[top.name],
    evidence: `ANN ${MAQAM_MODEL.classes[modelTopIndex]} ${(model[modelTopIndex] * 100).toFixed(0)}% · scale ${SCALES[top.name].join("/")}¢${topIndex >= 0 ? "" : ""}`,
  };
}
