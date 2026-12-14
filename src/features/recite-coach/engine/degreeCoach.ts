// Per-degree intonation analysis against the detected maqam's scale.
// Once the maqam engine names the mode and tonic, every voiced frame can be
// assigned to its nearest scale degree and measured for how far it sat from
// the canonical interval — this turns "you're in Hijaz" into "your 3rd
// degree runs flat", which is what a muqriʾ actually corrects.

import type { PitchFrame } from "../live/pitch";
import type { MaqamResult } from "./maqam";

export interface DegreeStat {
  degree: number;         // 0 = tonic
  centsFromTonic: number; // canonical position in the scale
  hits: number;           // voiced frames assigned to this degree
  meanDev: number;        // signed cents: + = sharp, − = flat
  spread: number;         // mean absolute deviation
}

export interface DegreeReport {
  degrees: DegreeStat[];  // degrees with enough evidence, in scale order
  worst: DegreeStat[];    // up to 3, worst-signed deviation first
  coverage: number;       // share of voiced frames within 60¢ of a scale tone
  driftCents: number;     // overall signed bias vs the scale
  note: string;
}

export const DEGREE_NAMES = ["tonic", "2nd", "3rd", "4th", "5th", "6th", "7th"];

export function analyzeDegrees(frames: PitchFrame[], maqam: MaqamResult | null | undefined): DegreeReport | null {
  if (!maqam?.tonicHz || !maqam.scaleCents?.length) return null;
  const voiced = frames.filter((f) => f.voiced && f.hz > 40 && f.clarity >= 0.55);
  if (voiced.length < 40) return null;

  const bins = maqam.scaleCents.map(() => [] as number[]);
  let nearCount = 0, devSum = 0;
  for (const f of voiced) {
    const c = ((1200 * Math.log2(f.hz / maqam.tonicHz)) % 1200 + 1200) % 1200;
    // nearest scale degree, wrap-aware
    let best = 0, bestDist = Infinity;
    for (let d = 0; d < maqam.scaleCents.length; d++) {
      const raw = Math.abs(c - maqam.scaleCents[d]);
      const dist = Math.min(raw, 1200 - raw);
      if (dist < bestDist) { bestDist = dist; best = d; }
    }
    // signed deviation: shortest direction from scale tone to sung pitch
    let dev = c - maqam.scaleCents[best];
    if (dev > 600) dev -= 1200;
    if (dev < -600) dev += 1200;
    bins[best].push(dev);
    if (bestDist <= 60) nearCount++;
    devSum += dev;
  }

  const degrees: DegreeStat[] = bins
    .map((ds, d) => ({
      degree: d,
      centsFromTonic: maqam.scaleCents[d],
      hits: ds.length,
      meanDev: ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : 0,
      spread: ds.length ? ds.reduce((a, b) => a + Math.abs(b), 0) / ds.length : 0,
    }))
    .filter((d) => d.hits >= Math.max(6, voiced.length * 0.02));

  const worst = degrees
    .filter((d) => Math.abs(d.meanDev) >= 20)
    .sort((a, b) => Math.abs(b.meanDev) - Math.abs(a.meanDev))
    .slice(0, 3);

  const coverage = nearCount / voiced.length;
  const driftCents = devSum / voiced.length;
  const note = worst.length
    ? `${worst.map((d) => `${DEGREE_NAMES[d.degree]} ${d.meanDev > 0 ? "+" : ""}${Math.round(d.meanDev)}¢`).join(" · ")}`
    : coverage > 0.8
      ? "Degrees land on the scale."
      : "Many notes fall between scale tones — check the mode or steady the pitch.";
  return { degrees, worst, coverage, driftCents, note };
}
