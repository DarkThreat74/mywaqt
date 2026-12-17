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
    const dir = worstDegree.meanDev > 0 ? "sharp" : "flat";
    drills.push({
      title: `Your ${name} note keeps landing ${dir}`,
      detail: `In ${maqam.top.name}, the ${name === "tonic" ? "home note" : `${name} note of the scale`} came out a little ${dir} on average. Recite one āyah slowly and hold each ${name === "tonic" ? "return to the home note" : `${name} note`} a beat longer until it sits right.`,
    });
  } else if (degrees && degrees.coverage < 0.7 && maqam) {
    drills.push({
      title: `Settle into ${maqam.top.name}`,
      detail: `Only ${Math.round(degrees.coverage * 100)}% of your notes landed on the ${maqam.top.name} scale. Hum the scale's home note (${maqam.tonicNote}) first, then recite slowly and let the mode settle before speeding up.`,
    });
  }

  // 2. Word-level flags — pick the most repeated one.
  const flagCount = new Map<string, number>();
  for (const ev of w) for (const f of ev.flags) flagCount.set(f, (flagCount.get(f) ?? 0) + 1);
  const topFlag = [...flagCount.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topFlag && topFlag[1] >= 1) {
    const [flag, n] = topFlag;
    if (/madd|lāzim/.test(flag)) drills.push({ title: "Hold your long vowels longer", detail: `${n} word${n > 1 ? "s" : ""} cut a long vowel short — it should ring out for roughly double what you're giving it. Tap a slow count and stretch the vowel the full count.` });
    else if (flag === "ghunnah not sustained") drills.push({ title: "Let the ghunnah buzz", detail: `The nasal hum on doubled noon/meem released early ${n} time${n > 1 ? "s" : ""}. Hum "mmm" for two slow counts, then carry that same buzz into the letter.` });
    else if (flag === "weak articulation") drills.push({ title: "Say every letter clearly", detail: `${n} word${n > 1 ? "s" : ""} came out faded or blurred. Slow down one notch and give every consonant its full sound — clarity first, melody second.` });
    else if (flag === "unstable pitch step") drills.push({ title: "Glide between notes", detail: `Your voice jumped between notes ${n} time${n > 1 ? "s" : ""} instead of sliding. Recite the same phrase on one breath as a continuous hum — bend the note, don't step it.` });
    else if (flag === "pronunciation slip" || flag === "vowel error") drills.push({ title: "Repeat the flagged words slowly", detail: `${n} word${n > 1 ? "s" : ""} had a slip or vowel issue. Tap each flagged word below, compare with the expected text, and repeat it slowly.` });
  }

  // 3. Weakest axis under 70 — delivery drill.
  const weakAxis = report.axes.slice().sort((a, b) => a.value - b.value)[0];
  if (weakAxis && weakAxis.value < 70 && drills.length < 3) {
    const fix: Record<string, Drill> = {
      cadence: { title: "Finish every āyah properly", detail: "A clean ending is one of three moves at the last syllable: let the pitch fall, hold the note steady, or fade out. Recite three endings doing only that." },
      tempo: { title: "Hold one speed", detail: "Your pace drifted. Pick a comfortable speed on the first word, then recite the same passage twice at that exact pace." },
      pitch: { title: "Glide between notes", detail: "Your voice jumped between notes instead of sliding. Recite on one breath as a continuous hum — record again and watch the line smooth out." },
      range: { title: "Let the melody move", detail: "Your voice stayed nearly flat. Read the āyah once letting the voice rise through the middle and fall at the end — then find your own shape." },
      vibrato: { title: "Warm up the long notes", detail: "Held notes wavered unevenly. Hold the last syllable steady for a beat, then let it pulse gently — control first, warmth after." },
      breath: { title: "Breathe at the ends", detail: "You ran out of air mid-phrase. Mark where the āyah ends before you start, and breathe there — not mid-word." },
      ghunnah: { title: "Let the ghunnah buzz", detail: "The nasal hum was thin. Hum 'mmm' for two seconds, feel it buzz in your nose, then carry that into doubled noon and meem." },
    };
    const d = fix[weakAxis.key];
    if (d) drills.push(d);
  }

  if (!drills.length) drills.push({ title: "Keep it consistent", detail: "Nothing urgent flagged — recite the same passage twice more and compare scores. Sounding the same every time is the next level." });
  return drills.slice(0, 3);
}
