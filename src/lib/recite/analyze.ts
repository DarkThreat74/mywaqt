/**
 * Server-side recite-clip analysis (tilawa 2.x).
 *
 * Runs the tilawa v3 multi-head zipformer (onnxruntime-node) against an
 * uploaded clip, entirely inside the process route:
 *   pass 1 — free decode auto-locates the passage (surah:ayah range)
 *   pass 2 — locked decode against the located passage: per-word spans from
 *            position-event timings, madd runs in haraka units, ghunnah ms,
 *            pauses, memorization + pronunciation mistakes
 *
 * Model + reference download once into a tmpdir cache (the SDK verifies the
 * registry sha256) and are reused across warm invocations.
 *
 * Style is a tempo heuristic (median phoneme gap), not a certainty — the
 * admin can still override the column.
 */
import { createTilawa } from "@tilawa/core/node";
import type { CheckerEvent, EngineEvent, PhonemeEvidence, PositionEvent, Tilawa, TilawaSession } from "@tilawa/core";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import ffmpegPath from "ffmpeg-static";

const ENGINE_DIR = join(tmpdir(), "waqt-recite-engine-v3");

let engineP: Promise<Tilawa> | null = null;
function engine(): Promise<Tilawa> {
  engineP ??= createTilawa({
    cacheDir: ENGINE_DIR,
    tier: "full",
    recordEvidence: true,
    telemetry: false,
  });
  return engineP;
}

function decodePcm(path: string): Float32Array {
  if (!ffmpegPath) throw new Error("ffmpeg-static binary missing");
  const out = execFileSync(ffmpegPath, [
    "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-",
  ], { maxBuffer: 1024 * 1024 * 1024 });
  return new Float32Array(out.buffer, out.byteOffset, Math.floor(out.byteLength / 4));
}

async function decode(session: TilawaSession, pcm: Float32Array) {
  const CHUNK = 16384;
  for (let i = 0; i < pcm.length; i += CHUNK) {
    await session.pushAudio(pcm.slice(i, i + CHUNK) as Float32Array, 16000);
  }
  await session.end();
}

interface Heard { ch: string; frame: number; conf: number }

function heardChars(evs: PhonemeEvidence[]): Heard[] {
  const chars: Heard[] = [];
  for (const ev of evs)
    for (const p of ev.phonemes) chars.push({ ch: p.p, frame: p.start, conf: p.conf });
  chars.sort((a, b) => a.frame - b.frame);
  return chars;
}

// Madd tokens (tilawa-atomic-v3): aa/ii/uu long-vowel tokens.
const ELONG = /^(aa|ii|uu)$/;
// Nasal tokens: ں ghunnah marker; geminate ن/م covers shaddah nasals.
const NASAL = /ں|نن|مم/;

function measureRuns(chars: Heard[], msPerFrame: number) {
  const madds: { ms: number; at: number; cls: "lazim" | "jaiz" | "qasr"; haraka?: number }[] = [];
  const ghunnahs: { ms: number; at: number }[] = [];
  let runFrame = -1, runAt = -1, runKind: "madd" | "ghunna" | null = null;
  const close = (endFrame: number) => {
    if (runFrame >= 0 && runKind) {
      const ms = Math.max(0, (endFrame - runFrame) * msPerFrame);
      if (runKind === "madd") {
        // v3 has no lazim/jaiz glyphs — length in ḥaraka is the classifier.
        const cls = ms >= 6 * msPerFrame * 2 ? "lazim" as const : ms >= 3 * msPerFrame * 2 ? "jaiz" as const : "qasr" as const;
        madds.push({ ms, at: runAt, cls });
      } else ghunnahs.push({ ms, at: runAt });
    }
    runFrame = -1; runKind = null;
  };
  chars.forEach((c, i) => {
    const kind = ELONG.test(c.ch) ? "madd" as const : NASAL.test(c.ch) ? "ghunna" as const : null;
    if (kind === runKind) return;
    close(c.frame);
    runKind = kind; runFrame = kind ? c.frame : -1; runAt = kind ? i : -1;
  });
  if (chars.length) close(chars[chars.length - 1].frame + 1);
  return { madds, ghunnahs };
}

function harakaMs(heard: Heard[], msPerFrame: number): number {
  const gaps: number[] = [];
  for (let i = 1; i < heard.length; i++) {
    const d = heard[i].frame - heard[i - 1].frame;
    if (d > 0 && !ELONG.test(heard[i].ch)) gaps.push(d);
  }
  gaps.sort((a, b) => a - b);
  return gaps.length ? gaps[gaps.length >> 1] * msPerFrame : 0;
}

export interface ClipAnalysisResult {
  analysis: Record<string, unknown>;
  passage: { surah: number; ayah: number; ayahEnd: number } | null;
  /** murattal | mujawwad — tempo heuristic only */
  style: string | null;
}

/** Per-word timing table: position events mark the top observed word at
 *  each event time; consecutive first-seen times become span bounds. */
function wordSpans(
  evs: PhonemeEvidence[],
  frameMs: number,
  wordTimes: Map<string, { s: number; a: number; w: number; firstMs: number; lastMs: number }>,
) {
  const recs = [...wordTimes.values()].sort((x, y) => x.firstMs - y.firstMs);
  return recs.map((r, i) => {
    const startMs = r.firstMs;
    const endMs = i + 1 < recs.length ? recs[i + 1].firstMs : r.lastMs + 40;
    const chars: Heard[] = [];
    for (const ev of evs)
      for (const p of ev.phonemes) {
        const ms = p.start * frameMs;
        if (ms >= startMs && ms < endMs) chars.push({ ch: p.p, frame: p.start, conf: p.conf });
      }
    return { ...r, startMs, endMs, chars };
  });
}

export async function analyzeClipAudio(
  inputPath: string,
  opts?: { passage?: { surah: number; ayah: number; ayahEnd: number } },
): Promise<ClipAnalysisResult> {
  const tilawa = await engine();
  const pcm = decodePcm(inputPath);
  const audioMs = (pcm.length / 16000) * 1000;

  let passage = opts?.passage ?? null;
  if (!passage) {
  // ── pass 1: locate ──
  // Position events carry observed candidates + tracker state — locked hits
  // are strong, ambiguous tops are weak. Modal surah + min/max ayah of
  // confirmed matches = the recited range.
  const strong: { surah: number; ayah: number }[] = [];
  const weak: { surah: number; ayah: number }[] = [];
  const s1 = tilawa.startFreeRecitation({ pronunciation: false });
  s1.subscribe((ev: EngineEvent) => {
    if (ev.type !== "position") return;
    const p = ev as PositionEvent;
    const top = p.observed[0];
    if (!top) return;
    if (p.relocated || p.state === "locked") strong.push({ surah: top.word.surah, ayah: top.word.ayah });
    else if (p.state === "ambiguous") weak.push({ surah: top.word.surah, ayah: top.word.ayah });
  });
  await decode(s1, pcm);
  s1.dispose();

  const hits = strong.length ? strong : weak;
  if (!hits.length) {
    // Couldn't anchor the recitation — still return what we heard so the
    // admin sees the attempt; passage/style stay unset for manual entry.
    return { analysis: { version: 1, located: false, durationSec: +(pcm.length / 16000).toFixed(1) }, passage: null, style: null };
  }
  const bySurah = new Map<number, number[]>();
  for (const h of hits) {
    const arr = bySurah.get(h.surah) ?? [];
    arr.push(h.ayah);
    bySurah.set(h.surah, arr);
  }
  const [surah, ayahs] = [...bySurah.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  passage = { surah, ayah: Math.min(...ayahs), ayahEnd: Math.max(...ayahs) };
  }

  // ── pass 2: locked decode → mistakes + word spans ──
  const issues: Record<string, unknown>[] = [];
  const wordTimes = new Map<string, { s: number; a: number; w: number; firstMs: number; lastMs: number }>();
  const seenChecker = new Set<string>();
  const s2 = tilawa.startMemorization(
    { surah: passage.surah, fromAyah: passage.ayah, toAyah: passage.ayahEnd },
    { pronunciation: true },
  );
  s2.subscribe((ev: EngineEvent) => {
    if (ev.type === "position") {
      const top = (ev as PositionEvent).observed[0];
      if (!top) return;
      const key = `${top.word.surah}:${top.word.ayah}:${top.word.word}`;
      const rec = wordTimes.get(key);
      if (rec) rec.lastMs = ev.timeMs;
      else wordTimes.set(key, { s: top.word.surah, a: top.word.ayah, w: top.word.word, firstMs: ev.timeMs, lastMs: ev.timeMs });
    } else if (ev.type === "checker") {
      const c = ev as CheckerEvent;
      if (c.state === "confirmed" && !seenChecker.has(c.id)) {
        seenChecker.add(c.id);
        issues.push({
          kind: c.errorClass,
          surah: c.location.surah, ayah: c.location.ayah, word: c.location.word + 1,
          expected: c.expected, observed: c.observed, conf: +c.confidence.toFixed(3),
        });
      }
    }
  });
  await decode(s2, pcm);
  const evs = s2.evidence();
  s2.dispose();

  const heard = heardChars(evs);
  const frameMs = evs[0]?.frameMs ?? 40;
  const framesDecoded = Math.max(
    evs.reduce((mx, ev) => Math.max(mx, ev.decodedTo ?? 0), 0),
    heard.length ? heard[heard.length - 1].frame + 1 : 0,
  );
  const msPerFrame = framesDecoded > 0 ? audioMs / framesDecoded : 40;
  const hk = harakaMs(heard, msPerFrame);
  const { madds, ghunnahs } = measureRuns(heard, msPerFrame);
  for (const m of madds) if (hk > 0) m.haraka = +(m.ms / hk).toFixed(2);
  const saktahs = heard.filter((c) => c.ch.includes("ۜ")).map((c) => +(c.frame * msPerFrame).toFixed(0));

  // per-word spans from the position-event timing table
  interface WordStat {
    surah: number; ayah: number; word: number; wordIndex: number;
    startMs: number; endMs: number; heard: string;
    madds: { ms: number; haraka?: number; cls: string }[];
    ghunnahMs: number;
  }
  const words: WordStat[] = wordSpans(evs, frameMs, wordTimes).map((w, i) => {
    const runs = measureRuns(w.chars, msPerFrame);
    for (const m of runs.madds) if (hk > 0) m.haraka = +(m.ms / hk).toFixed(2);
    return {
      surah: w.s, ayah: w.a, word: w.w + 1, wordIndex: i,
      startMs: +w.startMs.toFixed(0), endMs: +w.endMs.toFixed(0),
      heard: w.chars.map((c) => c.ch).join(""),
      madds: runs.madds.map((m) => ({ ms: +m.ms.toFixed(0), haraka: m.haraka, cls: m.cls })),
      ghunnahMs: +runs.ghunnahs.reduce((s, g) => s + g.ms, 0).toFixed(0),
    };
  });

  const pauses: { atMs: number; ms: number }[] = [];
  for (let i = 1; i < heard.length; i++) {
    const gap = (heard[i].frame - heard[i - 1].frame) * msPerFrame;
    if (gap >= 400) pauses.push({ atMs: +(heard[i - 1].frame * msPerFrame).toFixed(0), ms: +gap.toFixed(0) });
  }

  const analysis = {
    version: 1,
    engine: "tilawa-v3",
    located: true,
    passage,
    durationSec: +(pcm.length / 16000).toFixed(1),
    msPerFrame: +msPerFrame.toFixed(2),
    harakaMs: +hk.toFixed(0),
    words,
    madds: madds.map((m) => ({ ms: +m.ms.toFixed(0), haraka: m.haraka, cls: m.cls })),
    ghunnahs: ghunnahs.map((g) => +g.ms.toFixed(0)),
    saktahs,
    pauses,
    issues,
  };

  // Style heuristic: mujawwad stretches phonemes (~150ms+ median gap);
  // murattal runs tighter. Deliberately a guess — admin can override.
  const style = hk >= 150 ? "mujawwad" : "murattal";

  return { analysis, passage, style };
}
