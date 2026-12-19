"use client";

// Deep grade: replay the recorded session PCM through the phoneme engine in
// a fresh worker, collecting per-word correction issues. This is the law
// layer — live MPM gives contour; this gives "which words were right/wrong".
// Requires the tester's engine assets to be installed (engineInstalled());
// when they aren't, the report shows the style tier only and says so.

import { engineInstalled, engineWorkerSource, chosenTier } from "@/features/quran-tester/engine";
import { borrowQtEngine, qtPost, releaseQtEngine, subscribeQt } from "@/features/quran-tester/session";

export interface DeepIssue {
  surah: number;
  ayah: number;
  word: number;
  kind: string;
}

export interface SpanMeasure {
  ms: number;
  /** char offset in the heard stream */
  at: number;
  /** madd class from the token the model heard: lazim 6ḥ, jaiz ~4-5ḥ, other ~2ḥ */
  cls?: "lazim" | "jaiz" | "qasr";
  /** measured length in ḥaraka units (ms / session's median phoneme duration) */
  haraka?: number;
}

export interface WordVerdict {
  wordIndex: number;
  surah?: number;
  ayah?: number;
  word?: number;
  /** "heard" | "partial" | "unheard" | "mismatch" — engine verdict state */
  state?: string;
  gop?: number;
  vowelErrors?: unknown[];
  slip?: boolean;
}

export interface WordSpan {
  surah: number;
  ayah: number;
  /** word position inside the āyah (1-based) */
  word: number;
  wordIndex: number;
  /** seconds into the session audio */
  startSec: number;
  endSec: number;
  /** phonemes the engine actually heard, joined */
  heard: string;
  madds: { ms: number; cls?: "lazim" | "jaiz" | "qasr"; haraka?: number }[];
  ghunnahMs: number;
}

export interface DeepGrade {
  issues: DeepIssue[];
  /** per-word grading — the word-for-word breakdown */
  wordVerdicts: WordVerdict[];
  /** ayahs the tracker matched — where the recitation was */
  verses: string[];
  /** per-word time spans + measured runs, via the tracker trail */
  words: WordSpan[];
  wordsHeard: number;
  /** measured elongation (madd) run durations, ms */
  madds: SpanMeasure[];
  /** measured nasal (ghunnah) run durations, ms */
  ghunnahs: SpanMeasure[];
  /** heard saktah (breathless-pause) marks — position in ms of session audio */
  saktahs: number[];
  /** ms per CTC frame, calibrated from audio length — for pause↔frame mapping */
  msPerFrame: number;
}

// Madd tokens (tilawa-atomic-v3): aa/ii/uu long-vowel tokens.
export const ELONG = /^(aa|ii|uu)$/;
// Nasal tokens: ں ghunnah marker; geminate ن/م covers shaddah nasals.
export const NASAL = /ں|نن|مم/;

export function measureRuns(chars: { ch: string; frame: number; margin: number }[], msPerFrame: number) {
  const madds: SpanMeasure[] = [];
  const ghunnahs: SpanMeasure[] = [];
  let runFrame = -1;   // CTC frame where the open run started
  let runAt = -1;      // char index where it started
  let runKind: "madd" | "ghunna" | null = null;
  const close = (endFrame: number) => {
    if (runFrame >= 0 && runKind) {
      const ms = Math.max(0, (endFrame - runFrame) * msPerFrame);
      // v3 has no lazim/jaiz glyphs — the ḥaraka measure classifies after.
      (runKind === "madd" ? madds : ghunnahs).push({ ms, at: runAt });
    }
    runFrame = -1;
    runKind = null;
  };
  chars.forEach((c, i) => {
    const kind = ELONG.test(c.ch) ? "madd" as const
      : NASAL.test(c.ch) ? "ghunna" as const : null;
    if (kind === runKind) return;
    close(c.frame);
    runKind = kind;
    runFrame = kind ? c.frame : -1;
    runAt = kind ? i : -1;
  });
  if (chars.length) close(chars[chars.length - 1].frame + 1);
  return { madds, ghunnahs };
}

type RawWord = { surah: number; ayah: number; word: number; wordIndex: number; chars: { ch: string; frame: number; margin: number }[] };
// Worker events are heterogeneous — one loose-but-typed bag covers them all.
type EngineMsg = {
  type: string;
  message?: string;
  issue?: { surah: number; ayah: number; wordIndex?: number; word?: number; kind: string };
  surah?: number;
  ayah?: number;
  word?: number;
  kind?: string;
  state?: string;
  conf?: number;
  changes?: { wordIndex?: number; surah: number; ayah: number; word: number; state: string; gop: number; vowelErrors?: string[]; slip?: boolean }[];
  matched_indices?: number[];
  words_heard?: number;
  chars?: { ch: string; frame: number; margin: number }[];
  words?: RawWord[];
  framesDecoded?: number;
  to?: { surah: number; ayah: number; word: number };
};

interface GradeBag {
  issues: DeepIssue[];
  wordVerdicts: WordVerdict[];
  verses: string[];
  rawWords: RawWord[];
  wordsHeard: number;
  heard: { ch: string; frame: number; margin: number }[];
  framesDecoded: number;
  /** A relocation landed outside the locked passage — "recited elsewhere". */
  drift: { surah: number; ayah: number } | null;
}

export interface LiveGrade {
  /** Feed recorded PCM as it arrives — chunks are queued and decode keeps
   *  pace with the take, so finish() only waits for the tail. */
  feed(samples: Float32Array): void;
  /** Set when the engine relocated outside the locked passage — "you seem
   *  to be somewhere else". Caller can surface it live. */
  drifted(): { surah: number; ayah: number } | null;
  /** Posts stop, waits for the drain, builds the grade. */
  finish(): Promise<DeepGrade>;
}

/**
 * Open a grading decode on the shared warm worker (borrowed) or a dedicated
 * one. Chunks feed at the caller's sampleRate — the worker resamples each
 * message (m.rate overrides its session rate, so a borrowed engine inited
 * at a different ctx rate still decodes correctly).
 */
async function openGrade(
  sampleRate: number,
  expected: { surah: number; ayah: number; ayahEnd?: number } | null | undefined,
  dedicated: boolean,
): Promise<LiveGrade | null> {
  const borrowed = dedicated ? null : borrowQtEngine(sampleRate);
  // engineWorkerSource: a blob: of the bucket-pinned script — the /qt/ URL
  // alone dies offline wherever no service worker controls the page.
  const worker = borrowed ?? (dedicated ? new Worker(await engineWorkerSource()) : null);
  if (!worker) return null;

  const bag: GradeBag = {
    issues: [], wordVerdicts: [], verses: [], rawWords: [],
    wordsHeard: 0, heard: [], framesDecoded: 0, drift: null,
  };
  const handlers = new Set<(m: EngineMsg) => void>();
  let unsub: (() => void) | null = null;
  if (borrowed) {
    unsub = subscribeQt((ev) => { for (const h of handlers) h(ev as EngineMsg); });
  } else {
    worker.onmessage = (ev: MessageEvent) => { for (const h of handlers) h(ev.data); };
    worker.onerror = () => { for (const h of handlers) h({ type: "engine-dead" }); };
  }
  const post = (msg: Record<string, unknown>) =>
    borrowed ? qtPost(msg) : worker.postMessage(msg);

  const inPassage = (s: number, a: number) =>
    !expected || (s === expected.surah && a >= expected.ayah && a <= (expected.ayahEnd ?? expected.ayah));

  // Collector lives for the whole grade — issues land as they happen.
  handlers.add((m: EngineMsg) => {
    // The correction controller PARKS the tracker in `retrying` until an act
    // arrives — act immediately so a flag can't freeze the rest of the take.
    if (m.type === "correction") post({ type: "correction-act", action: "continue" });
    else if (m.type === "correction_note" && m.issue) {
      // issue.word is 0-BASED in-ayah; wordIndex is GLOBAL. Display is
      // 1-based; ayah-level kinds carry no word at all (0).
      const ayahLevel = m.issue.kind === "possible_skipped_ayah" || m.issue.kind === "unclear_ayah";
      bag.issues.push({
        surah: m.issue.surah, ayah: m.issue.ayah,
        word: ayahLevel ? 0 : (m.issue.word ?? 0) + 1, kind: m.issue.kind,
      });
    } else if (m.type === "relocated" && m.to && !inPassage(m.to.surah, m.to.ayah)) {
      // Locked decode wandered outside the expected passage — the reciter
      // is somewhere else; finish() still reports it and the caller can
      // swap to a free re-grade.
      bag.drift = { surah: m.to.surah, ayah: m.to.ayah };
    } else if (m.type === "verse_match" && m.surah) {
      const v = `${m.surah}:${m.ayah}`;
      if (!bag.verses.includes(v)) bag.verses.push(v);
    } else if (m.type === "verdicts" && Array.isArray(m.changes)) {
      for (const c of m.changes) {
        bag.wordVerdicts.push({
          wordIndex: c.wordIndex ?? 0,
          surah: c.surah, ayah: c.ayah, word: c.word + 1, // 0-based in-ayah → 1-based display
          state: c.state, gop: c.gop,
          vowelErrors: c.vowelErrors, slip: c.slip,
        });
      }
    } else if (m.type === "tajweed_note" && m.state === "confirmed") {
      if (typeof m.surah === "number" && typeof m.ayah === "number") {
        bag.issues.push({
          surah: m.surah, ayah: m.ayah, word: m.word ?? 0, kind: m.kind ?? "tajweed",
        });
      }
    } else if (m.type === "word_progress") {
      bag.wordsHeard = Math.max(bag.wordsHeard, (m.matched_indices?.length ?? m.words_heard ?? 0));
    } else if (m.type === "heard") {
      bag.heard = m.chars ?? [];
      bag.rawWords = m.words ?? [];
      bag.framesDecoded = m.framesDecoded ?? 0;
    }
  });

  if (!borrowed) worker.postMessage({ type: "init", sampleRate, tier: chosenTier() });
  // Free-decode when no reference: a wrong read must stay wrong. When an
  // analyzed clip is loaded, lock to its passage for real per-word verdicts.
  // Queued behind init on a dedicated worker — ordering is guaranteed.
  post({ type: "expect", passage: expected ?? null });

  let fed = 0;
  const dispose = () => {
    unsub?.();
    if (borrowed) {
      post({ type: "reset" });
      releaseQtEngine();
    } else {
      worker.terminate();
    }
  };

  return {
    feed(samples) {
      fed += samples.length;
      post({ type: "audio-sync", samples, rate: sampleRate });
    },
    drifted: () => bag.drift,
    finish: () =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { handlers.delete(h); reject(new Error("engine decode timed out")); }, 300_000);
        const h = (m: EngineMsg) => {
          if (m.type === "stopped") { clearTimeout(timer); handlers.delete(h); resolve(); }
          else if (m.type === "error" || m.type === "engine-dead") {
            clearTimeout(timer); handlers.delete(h);
            reject(new Error(m.message ?? "engine error"));
          }
        };
        handlers.add(h);
        post({ type: "stop" });
      }).then(() => buildGrade(bag, fed, sampleRate)).finally(dispose),
  };
}

export async function gradeAudio(
  pcm: Float32Array,
  sampleRate: number,
  /** When practicing against an analyzed reference clip, lock the decode to its
   *  passage — verdicts then grade against what the clip actually recited
   *  (the clip's standard becomes the reference). Omit for free assess. */
  expected?: { surah: number; ayah: number; ayahEnd?: number } | null,
): Promise<DeepGrade | null> {
  if (!(await engineInstalled())) return null;
  // Borrow the warm singleton when it's free — a fresh worker pays the
  // ~68MB model load every take.
  const grade = (await openGrade(sampleRate, expected, false)) ?? (await openGrade(sampleRate, expected, true));
  if (!grade) return null;
  const CHUNK = 16384;
  for (let i = 0; i < pcm.length; i += CHUNK) grade.feed(pcm.slice(i, i + CHUNK));
  try {
    return await grade.finish();
  } catch {
    return null;
  }
}

/**
 * Live grade: decodes WHILE the reciter is still recording — the ~1×-realtime
 * replay wait disappears entirely; finish() only drains the tail. Returns
 * null when the shared engine can't be borrowed (busy/not installed) — the
 * caller then falls back to gradeAudio's post-hoc replay.
 */
export async function beginLiveGrade(
  sampleRate: number,
  expected: { surah: number; ayah: number; ayahEnd?: number } | null | undefined,
): Promise<LiveGrade | null> {
  if (!(await engineInstalled())) return null;
  return openGrade(sampleRate, expected, false);
}

function buildGrade(bag: GradeBag, fedSamples: number, sampleRate: number): DeepGrade {
  const { issues, wordVerdicts, verses, rawWords, wordsHeard, heard, framesDecoded } = bag;
  // framesDecoded vs actual audio length self-calibrates ms/frame — no need
  // to know the model's subsampling factor.
  const audioMs = (fedSamples / sampleRate) * 1000;
  const msPerFrame = framesDecoded > 0 ? audioMs / framesDecoded : 40;
  const { madds, ghunnahs } = measureRuns(heard, msPerFrame);

  // Ḥaraka unit: median inter-token gap over non-elongation tokens — one
  // phoneme ≈ one ḥaraka, calibrated to this reciter's own tempo so a slow
  // mujawwid reader isn't punished for a fast-reader scale.
  const gaps: number[] = [];
  for (let i = 1; i < heard.length; i++) {
    const d = heard[i].frame - heard[i - 1].frame;
    if (d > 0 && !ELONG.test(heard[i].ch)) gaps.push(d);
  }
  gaps.sort((a, b) => a - b);
  const harakaMs = gaps.length ? gaps[gaps.length >> 1] * msPerFrame : 0;
  for (const m of madds) {
    if (harakaMs > 0) m.haraka = m.ms / harakaMs;
  }

  // ۜ = saktah (breathless pause). Not in the v3 inventory — the report's
  // pause detection now relies on the acoustic pauses instead. Kept so a
  // future inventory that exposes it lights up automatically.
  const saktahs = heard.filter((c) => c.ch.includes("ۜ")).map((c) => c.frame * msPerFrame);

  // Per-word spans: same tracker-trail segmentation the clip-analyze script
  // uses, now emitted by the worker. Each word gets its time window (for the
  // report's click-a-word pitch view) plus its own madd/ghunnah measures.
  const words: WordSpan[] = rawWords.map((w) => {
    const runs = measureRuns(w.chars, msPerFrame);
    for (const m of runs.madds) if (harakaMs > 0) m.haraka = m.ms / harakaMs;
    return {
      surah: w.surah, ayah: w.ayah, word: w.word, wordIndex: w.wordIndex,
      startSec: (w.chars[0]?.frame ?? 0) * msPerFrame / 1000,
      endSec: ((w.chars[w.chars.length - 1]?.frame ?? 0) + 1) * msPerFrame / 1000,
      heard: w.chars.map((c) => c.ch).join(""),
      madds: runs.madds,
      ghunnahMs: runs.ghunnahs.reduce((s, g) => s + g.ms, 0),
    };
  });

  return { issues, wordVerdicts, verses, words, wordsHeard, madds, ghunnahs, saktahs, msPerFrame };
}
