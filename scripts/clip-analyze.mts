/**
 * Recite-clip analysis pipeline (runs locally, per upload batch).
 *
 *   pnpm tsx scripts/clip-analyze.mts <audio-file> [--passage 1:1-7] [--yes] [--out file.analysis.json]
 *
 * Thin wrapper over src/lib/recite/analyze.ts (tilawa v3, onnxruntime-node):
 *   1. ffmpeg → 16kHz mono PCM
 *   2. free decode auto-locates the passage (or --passage S:A-B)
 *   3. locked decode: per-word spans, madd runs (ḥaraka), ghunnah ms,
 *      pauses, memorization + pronunciation mistakes
 *   4. Writes <name>.analysis.json — attach it in Admin → Recite Clips upload
 *
 * The engine downloads into the OS tmpdir on first run (sha256-verified).
 */
import { createInterface } from "node:readline";
import { basename } from "node:path";
import { writeFileSync } from "node:fs";
import { analyzeClipAudio } from "../src/lib/recite/analyze.js";

const args = process.argv.slice(2);
const audioPath = args.find((a) => !a.startsWith("--"));
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
const YES = args.includes("--yes");
const passageArg = opt("passage");
if (!audioPath) {
  console.error("usage: pnpm tsx scripts/clip-analyze.mts <audio-file> [--passage 1:1-7] [--yes] [--out x.json]");
  process.exit(1);
}

let override: { surah: number; ayah: number; ayahEnd: number } | undefined;
if (passageArg) {
  const m = passageArg.match(/^(\d+):(\d+)(?:-(\d+))?$/);
  if (!m) { console.error("--passage must look like 1:1-7"); process.exit(1); }
  override = { surah: +m[1], ayah: +m[2], ayahEnd: +(m[3] ?? m[2]) };
}

console.log("analyzing…");
const r = await analyzeClipAudio(audioPath, { passage: override });

let passage = r.passage;
if (passage && !override && !YES) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ans = await new Promise<string>((res) =>
    rl.question(`located ${passage!.surah}:${passage!.ayah}-${passage!.ayahEnd} — keep? [Y/n or S:A-B] `, res));
  rl.close();
  const t = ans.trim();
  if (/^\d+:\d+(-\d+)?$/.test(t)) {
    const m = t.match(/^(\d+):(\d+)(?:-(\d+))?$/)!;
    // Re-run locked to the corrected range.
    const rr = await analyzeClipAudio(audioPath, {
      passage: { surah: +m[1], ayah: +m[2], ayahEnd: +(m[3] ?? m[2]) },
    });
    rr.analysis.locatedFromUser = true;
    r.analysis = rr.analysis;
    passage = rr.passage;
  } else if (!(t === "" || /^y/i.test(t))) {
    console.log("aborted — rerun with --passage S:A-B");
    process.exit(1);
  }
}

if (!passage) {
  console.error("couldn't locate the passage — pass --passage S:A-B");
  process.exit(1);
}
console.log(`passage: ${passage.surah}:${passage.ayah}-${passage.ayahEnd}`);

const outPath = opt("out") ?? audioPath.replace(/\.[^.]+$/, "") + ".analysis.json";
writeFileSync(outPath, JSON.stringify(r.analysis, null, 1));
const words = (r.analysis.words as unknown[]) ?? [];
const madds = (r.analysis.madds as unknown[]) ?? [];
const ghunnahs = (r.analysis.ghunnahs as unknown[]) ?? [];
const pauses = (r.analysis.pauses as unknown[]) ?? [];
const issues = (r.analysis.issues as unknown[]) ?? [];
console.log(`\nwrote ${outPath}`);
console.log(`  ${words.length} words · ${madds.length} madds · ${ghunnahs.length} ghunnah holds · ${pauses.length} pauses · ${issues.length} issues`);
console.log(`  attach "${basename(outPath)}" in Admin → Recite Clips when uploading`);
