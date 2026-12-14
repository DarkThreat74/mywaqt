// Shared DSP primitives for the coach. Browser-only and allocation-light —
// the live worklet keeps its own inlined copy, while offline analyzers share
// this implementation so live and reference features use the same math.

export function resampleLinear(pcm: Float32Array, fromSr: number, toSr: number): Float32Array {
  if (fromSr === toSr) return pcm;
  const n = Math.max(1, Math.floor(pcm.length * toSr / fromSr));
  const out = new Float32Array(n);
  const step = fromSr / toSr;
  for (let i = 0; i < n; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const f = x - j;
    out[i] = (pcm[j] ?? pcm[pcm.length - 1] ?? 0) * (1 - f) + (pcm[j + 1] ?? pcm[j] ?? 0) * f;
  }
  return out;
}

export function hann(n: number, i: number): number {
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
}

export function fftMagnitudes(input: Float32Array): Float32Array {
  const n = input.length;
  if ((n & (n - 1)) !== 0) throw new Error("FFT size must be a power of two");
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  // Bit-reversal copy.
  let j = 0;
  for (let i = 0; i < n; i++) {
    re[j] = input[i];
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const tw = k * step;
        const c = Math.cos(tw), s = -Math.sin(tw);
        const tr = re[i + k + half] * c - im[i + k + half] * s;
        const ti = re[i + k + half] * s + im[i + k + half] * c;
        re[i + k + half] = re[i + k] - tr;
        im[i + k + half] = im[i + k] - ti;
        re[i + k] += tr;
        im[i + k] += ti;
      }
    }
  }
  const out = new Float32Array(n >> 1);
  for (let i = 0; i < out.length; i++) out[i] = Math.hypot(re[i], im[i]);
  return out;
}

export interface SpectralFrame {
  centroid: number;
  nasalRatio: number;
  flatness: number;
  flux: number;
  spectrum: Float32Array;
}

export function spectralFrame(
  pcm: Float32Array,
  offset: number,
  n: number,
  sr: number,
  prev?: Float32Array,
): SpectralFrame {
  const windowed = new Float32Array(n);
  for (let i = 0; i < n; i++) windowed[i] = (pcm[offset + i] ?? 0) * hann(n, i);
  const mag = fftMagnitudes(windowed);
  const binHz = sr / n;
  const lo = Math.max(1, Math.floor(180 / binHz));
  const hi = Math.min(mag.length - 1, Math.ceil(3400 / binHz));
  let total = 0, centroid = 0, nasal = 0, geo = 0, diff = 0, prevTotal = 0;
  const nasalLo = Math.floor(220 / binHz), nasalHi = Math.ceil(380 / binHz);
  for (let b = lo; b <= hi; b++) {
    const v = mag[b];
    total += v;
    centroid += v * b * binHz;
    geo += Math.log(v + 1e-10);
    if (b >= nasalLo && b <= nasalHi) nasal += v;
    if (prev) {
      prevTotal += prev[b];
      const d = v - prev[b];
      if (d > 0) diff += d;
    }
  }
  const count = Math.max(1, hi - lo + 1);
  const mean = total / count;
  return {
    centroid: total > 0 ? centroid / total : 0,
    nasalRatio: total > 0 ? nasal / total : 0,
    flatness: mean > 0 ? Math.exp(geo / count) / mean : 0,
    flux: prevTotal > 0 ? diff / prevTotal : 0,
    spectrum: mag,
  };
}

export function melFilterBank(sr: number, nFft: number, nMels: number): Float32Array[] {
  const hzToMel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const melToHz = (m: number) => 700 * (Math.pow(10, m / 2595) - 1);
  const lo = hzToMel(0), hi = hzToMel(sr / 2);
  const points = Array.from({ length: nMels + 2 }, (_, i) => melToHz(lo + ((hi - lo) * i) / (nMels + 1)));
  const binHz = sr / nFft;
  return Array.from({ length: nMels }, (_, m) => {
    const left = points[m], center = points[m + 1], right = points[m + 2];
    const fb = new Float32Array(nFft / 2);
    const norm = 2 / (right - left); // Slaney-style area normalization
    for (let b = Math.floor(left / binHz); b <= Math.ceil(right / binHz); b++) {
      if (b < 0 || b >= fb.length) continue;
      const f = b * binHz;
      const w = f < center ? (f - left) / (center - left) : (right - f) / (right - center);
      if (w > 0) fb[b] = w * norm;
    }
    return fb;
  });
}

export function dct2(input: Float32Array): Float32Array {
  const n = input.length;
  const out = new Float32Array(n);
  const scale = Math.sqrt(2 / n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += input[i] * Math.cos((Math.PI * k * (2 * i + 1)) / (2 * n));
    out[k] = sum * scale * (k === 0 ? Math.SQRT1_2 : 1);
  }
  return out;
}
