// Offline pitch extraction: the same MPM/NSDF algorithm as the live worklet,
// run on a decoded PCM buffer. Used for reference clips (practice mode) —
// where latency doesn't matter and every sample is already known.

import type { PitchFrame } from "../live/pitch";
import { spectralFrame } from "./dsp";

const N = 2048;

export async function extractContour(pcm: Float32Array, sr: number): Promise<PitchFrame[]> {
  const frames: PitchFrame[] = [];
  const hop = Math.floor(sr / 93); // ~10.7ms hop, matches the worklet
  const tauMin = Math.floor(sr / 1000);
  const tauMax = Math.min(Math.floor(sr / 65), N >> 1);
  const r = new Float32Array(tauMax + 1);
  const m = new Float32Array(tauMax + 1);
  let runStart = -1;
  const med: number[] = [];
  let sinceYield = 0;
  let noiseFloor = 1e-4;
  let prevSpectrum: Float32Array | undefined;

  for (let off = 0; off + N <= pcm.length; off += hop) {
    // Yield every ~2s of audio — a long clip must not freeze the tab.
    if (++sinceYield >= 186) {
      sinceYield = 0;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const t = off / sr;
    let e = 0, zc = 0;
    for (let i = 0; i < N; i++) {
      e += pcm[off + i] * pcm[off + i];
      if (i && pcm[off + i] * pcm[off + i - 1] < 0) zc++;
    }
    const rms = Math.sqrt(e / N);
    const zcr = zc / N;
    if (rms < noiseFloor * 4) noiseFloor = noiseFloor * 0.98 + rms * 0.02;
    const spec = spectralFrame(pcm, off, N, sr, prevSpectrum);
    prevSpectrum = spec.spectrum;
    const snr = noiseFloor > 0 ? rms / noiseFloor : 0;
    const speechActive = snr >= 2.2 || (snr >= 1.4 && spec.flatness > 0.18);

    for (let tau = tauMin; tau <= tauMax; tau++) {
      let ac = 0, mm = 0;
      for (let j = 0; j < N - tau; j++) {
        const a = pcm[off + j], b = pcm[off + j + tau];
        ac += a * b;
        mm += a * a + b * b;
      }
      r[tau] = ac;
      m[tau] = mm;
    }
    let maxPeak = 0;
    const peaks: number[] = [];
    for (let tau = tauMin + 1; tau < tauMax; tau++) {
      const v = m[tau] > 0 ? (2 * r[tau]) / m[tau] : 0;
      if (v > 0 && v >= (2 * r[tau - 1]) / (m[tau - 1] || 1) && v > (2 * r[tau + 1]) / (m[tau + 1] || 1)) {
        peaks.push(tau);
        if (v > maxPeak) maxPeak = v;
      }
    }
    let hz = 0, clarity = 0;
    if (peaks.length && maxPeak > 0.3) {
      let pick = peaks[peaks.length - 1];
      for (const tau of peaks) {
        if ((2 * r[tau]) / m[tau] >= maxPeak * 0.82) { pick = tau; break; }
      }
      const a = (2 * r[pick - 1]) / m[pick - 1];
      const b = (2 * r[pick]) / m[pick];
      const c = (2 * r[pick + 1]) / m[pick + 1];
      hz = sr / (pick + (a - c) / (2 * (a - 2 * b + c) || 1));
      clarity = b;
    }

    // same contour hygiene as the live path: median-of-3 + octave snap + blip drop
    med.push(hz);
    if (med.length > 3) med.shift();
    const s = [...med].sort((x, y) => x - y);
    let f0 = s[s.length >> 1];
    const prev = frames.length ? frames[frames.length - 1].hz : 0;
    const voiced = hz > 0 && clarity >= 0.55 && rms > noiseFloor * 4;
    if (voiced && prev > 0 && f0 > 0) {
      let best = f0, bestCost = Infinity;
      for (const cand of [f0 / 4, f0 / 2, f0, f0 * 2, f0 * 4]) {
        if (cand < 65 || cand > 1000) continue;
        const cost = Math.abs(1200 * Math.log2(cand / prev)) + (cand === f0 ? 0 : 35);
        if (cost < bestCost) { bestCost = cost; best = cand; }
      }
      if (bestCost < 700) f0 = best;
    }
    if (voiced && runStart < 0) runStart = t;
    if (!voiced) {
      med.length = 0;
      if (runStart >= 0 && (t - runStart) * 1000 < 80) {
        while (frames.length && frames[frames.length - 1].t >= runStart) frames.pop();
      }
      runStart = -1;
    }
    frames.push({
      hz: voiced ? f0 : 0, clarity, rms, voiced, speechActive, t,
      zcr, centroid: spec.centroid, nasalRatio: spec.nasalRatio,
      flatness: spec.flatness, flux: spec.flux, snr,
    });
  }
  return frames;
}
