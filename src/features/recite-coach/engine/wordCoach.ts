// Joins the phoneme engine's word timeline to the acoustic frame timeline.
// This is the layer that turns "word 4 was flagged" into a coachable reason:
// unstable pitch, weak articulation, short madd, missing nasal hold, or a
// rushed transition.

import type { PitchFrame } from "../live/pitch";
import type { DeepGrade, WordSpan, WordVerdict } from "./deepGrade";

export interface WordEvidence {
  span: WordSpan;
  verdict?: WordVerdict;
  durationMs: number;
  voicedRatio: number;
  speechRatio: number;
  medianHz: number;
  rangeCents: number;
  jitterCents: number;
  slopeCents: number;
  energyDrop: number;
  nasalRatio: number;
  clarity: number;
  flags: string[];
  strengths: string[];
}

const C = (a: number, b: number) => 1200 * Math.log2(a / b);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const med = (xs: number[]) => { const s = xs.slice().sort((a, b) => a - b); return s[s.length >> 1] ?? 0; };
const minMaddH = (cls?: string) => cls === "lazim" ? 5.5 : cls === "jaiz" ? 3.5 : 1.5;

export function analyzeWords(frames: PitchFrame[], deep: DeepGrade | null | undefined, recT0 = 0): WordEvidence[] {
  if (!deep?.words?.length) return [];
  return deep.words.map((span) => {
    const t0 = recT0 + span.startSec;
    const t1 = recT0 + span.endSec;
    const fs = frames.filter((f) => f.t >= t0 - 0.03 && f.t <= t1 + 0.03);
    const voiced = fs.filter((f) => f.voiced && f.hz > 0);
    const speech = fs.filter((f) => f.speechActive || f.voiced || (f.snr ?? 0) >= 2.2);
    const cs = voiced.map((f) => C(f.hz, med(voiced.map((x) => x.hz)) || 110));
    const jit: number[] = [];
    for (let i = 1; i < voiced.length; i++) {
      if (voiced[i].t - voiced[i - 1].t < 0.06) jit.push(Math.abs(C(voiced[i].hz, voiced[i - 1].hz)));
    }
    const durMs = Math.max(1, (t1 - t0) * 1000);
    const verdict = deep.wordVerdicts.find((v) => v.wordIndex === span.wordIndex || (v.surah === span.surah && v.ayah === span.ayah && v.word === span.word));
    const first = fs[0], last = fs[fs.length - 1];
    const flags: string[] = [];
    const strengths: string[] = [];
    const shortMadd = span.madds.find((m) => m.haraka != null && m.haraka < minMaddH(m.cls));
    if (shortMadd) flags.push(`long vowel cut short — held ~${Math.max(1, Math.round(shortMadd.haraka!))} of ${shortMadd.cls === "lazim" ? "6" : shortMadd.cls === "jaiz" ? "4–5" : "2"} counts`);
    if (span.ghunnahMs > 0) {
      const nasal = mean(voiced.map((f) => f.nasalRatio));
      if (span.ghunnahMs < 140 || nasal < 0.10) flags.push("ghunnah not sustained");
      else strengths.push("nasal hold present");
    }
    if (fs.length && speech.length / fs.length < 0.55) flags.push("weak articulation");
    if (voiced.length && jit.length && mean(jit) > 75) flags.push("unstable pitch step");
    if (verdict?.slip) flags.push("pronunciation slip");
    if ((verdict?.vowelErrors?.length ?? 0) > 0) flags.push("vowel error");
    if (!flags.length && voiced.length && mean(jit) < 45) strengths.push("stable line");
    if (span.madds.some((m) => m.haraka != null && m.haraka >= minMaddH(m.cls))) strengths.push("madd length held");
    const range = cs.length ? Math.max(...cs) - Math.min(...cs) : 0;
    const slope = cs.length > 1 ? cs[cs.length - 1] - cs[0] : 0;
    return {
      span,
      verdict,
      durationMs: durMs,
      voicedRatio: fs.length ? voiced.length / fs.length : 0,
      speechRatio: fs.length ? speech.length / fs.length : 0,
      medianHz: voiced.length ? med(voiced.map((f) => f.hz)) : 0,
      rangeCents: range,
      jitterCents: mean(jit),
      slopeCents: slope,
      energyDrop: first && last ? first.rms - last.rms : 0,
      nasalRatio: mean(voiced.map((f) => f.nasalRatio)),
      clarity: mean(voiced.map((f) => f.clarity)),
      flags,
      strengths,
    };
  });
}
