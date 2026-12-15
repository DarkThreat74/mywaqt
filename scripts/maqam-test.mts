/**
 * Maqam classifier sanity test.
 *   pnpm tsx scripts/maqam-test.mts
 *
 * Feeds synthetic pitch tracks that trace each canonical scale and checks
 * the theory path picks the right maqam (model path needs real audio).
 */
import { theoryScores } from "../src/features/recite-coach/engine/maqam.js";
import { MAQAM_MODEL } from "../src/features/recite-coach/engine/maqam-weights.js";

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

// Weight scale degrees like a reciter: tonic + 5th + octave dominate.
const DEG_W = [3, 1, 1, 1.5, 2, 1, 2.5];
const TONIC = 110;

let failures = 0;
for (const [name, cents] of Object.entries(SCALES)) {
  const frames = [];
  for (let rep = 0; rep < 60; rep++) {
    for (let d = 0; d < cents.length; d++) {
      for (let w = 0; w < DEG_W[d] * 4; w++) {
        // ±15¢ jitter like a real voice
        const jitter = (Math.random() - 0.5) * 30;
        frames.push({ hz: TONIC * Math.pow(2, (cents[d] + jitter) / 1200), voiced: true, clarity: 0.9 });
      }
    }
  }
  const { probs } = theoryScores(frames as never);
  const ranked = MAQAM_MODEL.classes
    .map((c, i) => ({ c, p: probs[i] }))
    .sort((a, b) => b.p - a.p)
    .slice(0, 3);
  const ok = ranked[0].c === name;
  if (!ok) failures++;
  console.log(
    `${ok ? "✓" : "✗"} ${name.padEnd(9)} → ${ranked.map((r) => `${r.c} ${(r.p * 100).toFixed(0)}%`).join(" | ")}`,
  );
}
console.log(failures === 0 ? "\nall pass" : `\n${failures} misclassified`);
