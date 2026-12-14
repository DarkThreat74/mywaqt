// Next-drill generator: turns this take's measured weaknesses into one or
// two concrete exercises. Priority order mirrors how a teacher corrects —
// correctness of notes first (degree intonation, madd, ghunnah), then
// delivery (pace, endings, breath).

import type { Report } from "./analyze";
import type { WordEvidence } from "./wordCoach";
import type { DegreeReport } from "./degreeCoach";
import type { MaqamResult } from "./maqam";
import { DEGREE_NAMES } from "./degreeCoach";

export interface Drill {
  title: string;
  detail: string;
}

export function buildDrills(
  report: Report,
  words: WordEvidence[] | null | undefined,
  degrees: DegreeReport | null | undefined,
  maqam: MaqamResult | null | undefined,
): Drill[] {
  const drills: Drill[] = [];
  const w = words ?? [];

  // 1. Degree intonation — the maqam-specific correction.
  const worstDegree = degrees?.worst?.[0];
  if (worstDegree && maqam) {
    const name = DEGREE_NAMES[worstDegree.degree];
    drills.push({
      title: `Tune the ${name} degree`,
      detail: `In ${maqam.top.name} your ${name} averaged ${worstDegree.meanDev > 0 ? "+" : ""}${Math.round(worstDegree.meanDev)}¢ — recite one āyah slowly, pause on each ${name === "tonic" ? "return to the tonic" : `${name} (${Math.round(worstDegree.centsFromTonic)}¢ above tonic)`}, and hold it a beat longer until it centers.`,
    });
  } else if (degrees && degrees.coverage < 0.7 && maqam) {
    drills.push({
      title: `Settle into ${maqam.top.name}`,
      detail: `Only ${Math.round(degrees.coverage * 100)}% of your notes landed near scale tones. Recite the ${maqam.top.name} scale once slowly (tonic ${maqam.tonicNote}), then the āyah — let the mode settle before adding speed.`,
    });
  }

  // 2. Word-level flags — pick the most repeated one.
  const flagCount = new Map<string, number>();
  for (const ev of w) for (const f of ev.flags) flagCount.set(f, (flagCount.get(f) ?? 0) + 1);
  const topFlag = [...flagCount.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topFlag && topFlag[1] >= 1) {
    const [flag, n] = topFlag;
    if (/madd|lāzim/.test(flag)) drills.push({ title: "Hold the madd", detail: `${n} word${n > 1 ? "s" : ""} cut an elongation short. Tap a steady count and stretch the vowel the full count — most need roughly double your current hold.` });
    else if (flag === "ghunnah not sustained") drills.push({ title: "Sustain the ghunnah", detail: `${n} nasal${n > 1 ? "s" : ""} released early. On noon/meem shaddah, hum through the nose for two full counts before moving on.` });
    else if (flag === "weak articulation") drills.push({ title: "Sharpen articulation", detail: `${n} word${n > 1 ? "s" : ""} faded or blurred. Slow down one notch and give every letter its makhraj — consonants first, melody second.` });
    else if (flag === "unstable pitch step") drills.push({ title: "Smooth the steps", detail: `${n} word${n > 1 ? "s" : ""} jumped pitch instead of sliding. Practice the same phrase as one continuous glide — imagine the note bending, not stepping.` });
    else if (flag === "pronunciation slip" || flag === "vowel error") drills.push({ title: "Re-check the flagged words", detail: `${n} word${n > 1 ? "s" : ""} had a slip or vowel issue. Tap each flagged word in the report, compare with the expected recitation, and repeat it slowly.` });
  }

  // 3. Weakest axis under 70 — delivery drill.
  const weakAxis = report.axes.slice().sort((a, b) => a.value - b.value)[0];
  if (weakAxis && weakAxis.value < 70 && drills.length < 3) {
    const fix: Record<string, Drill> = {
      cadence: { title: "Land every ending", detail: "At each āyah end, either let the pitch fall and fade, or hold the last note steady. Recite three endings back-to-back doing only that." },
      tempo: { title: "Lock the tempo", detail: "Your pace drifted. Pick a comfortable speed on the first word, then recite the same passage twice at that exact pace — use a quiet count if needed." },
      pitch: { title: "Glide, don't stair-step", detail: "Pitch jittered between frames. Recite on one breath and slide between notes — record again and watch the contour line smooth out." },
      range: { title: "Open the range", detail: "The contour stayed narrow. Read the āyah once letting the voice rise through the middle and fall at the end — then find your own shape." },
      vibrato: { title: "Settle the sustained notes", detail: "Held notes wavered irregularly. Hold the last syllable steady for one beat, then let it pulse gently — control first, warmth after." },
      breath: { title: "Plan the breath", detail: "Inhales cut into phrases. Mark where the āyah ends before you start, and take the breath at the stop — not mid-word." },
      ghunnah: { title: "Build nasal resonance", detail: "Nasal-band energy was thin. Hum 'mmm' for two seconds, feel the vibration, then carry that placement into noon/meem letters." },
    };
    const d = fix[weakAxis.key];
    if (d) drills.push(d);
  }

  if (!drills.length) drills.push({ title: "Consistency pass", detail: "No urgent flags — recite the same passage twice more and compare scores. Consistency across takes is the next level." });
  return drills.slice(0, 3);
}
