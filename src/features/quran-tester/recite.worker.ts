/// <reference lib="webworker" />
/**
 * Quran Tester inference worker — tilawa 2.x.
 *
 * Loads the tilawa v3 multi-head zipformer (onnxruntime-web WASM) via
 * createTilawa: model + ref-v3 reference download through our /qt-dl/ proxy,
 * verified against the registry's sha256 and kept in the /qt/ engine cache.
 * Receives mic PCM at the AudioContext's native rate, resamples to 16 kHz,
 * and translates the 2.x position/checker event stream into the same page
 * protocol the 0.4 worker emitted (word_progress, verse_match, correction,
 * heard, …) so session.ts/QuranTesterClient need no protocol changes.
 * Everything stays on-device.
 */
import { createTilawa } from "@tilawa/core/web";
import { loadReferenceIndex, MEMORIZATION_CLASSES } from "@tilawa/core";
import type {
  CheckerEvent,
  EngineEvent,
  MemorizationPassage,
  PhonemeEvidence,
  PositionEvent,
  ReferenceIndex,
  Tilawa,
  TilawaSession,
} from "@tilawa/core";
import MUTA_INDEX from "./muta-index.json";

declare const self: DedicatedWorkerGlobalScope;

const ENGINE_CACHE = "quran-tester-engine-v2";
const OUT_RATE = 16000;

// Model bytes are keyed by the SDK's own storage scheme and kept inside our
// engine bucket so one cache covers the whole install (and one delete wipes it).
function modelKeyUrl(key: string): string {
  return `${self.location.origin}/qt/model/${encodeURIComponent(key)}`;
}
const modelStorage = {
  async get(key: string): Promise<Uint8Array | null> {
    try {
      const hit = await (await caches.open(ENGINE_CACHE)).match(modelKeyUrl(key));
      if (!hit) return null;
      const buf = await hit.arrayBuffer();
      return buf.byteLength ? new Uint8Array(buf) : null;
    } catch {
      return null;
    }
  },
  async put(key: string, bytes: Uint8Array): Promise<void> {
    try {
      await (await caches.open(ENGINE_CACHE)).put(
        modelKeyUrl(key),
        new Response(bytes.slice().buffer, { headers: { "content-length": String(bytes.length) } }),
      );
    } catch { /* storage full/blocked — the next load just refetches */ }
  },
  async delete(key: string): Promise<void> {
    try { await (await caches.open(ENGINE_CACHE)).delete(modelKeyUrl(key)); } catch {}
  },
  async keys(): Promise<string[]> {
    try {
      const reqs = await (await caches.open(ENGINE_CACHE)).keys();
      return reqs
        .map((r) => new URL(r.url).pathname)
        .filter((p) => p.startsWith("/qt/model/"))
        .map((p) => decodeURIComponent(p.slice("/qt/model/".length)));
    } catch {
      return [];
    }
  },
};

// The engine must boot with no service worker at all — Capacitor's WebView
// has none, and a fresh offline start can precede SW control. Everything the
// engine needs sits in its own bucket, so /qt/ fetches (ort's wasmPaths)
// resolve straight from CacheStorage, and the ort .mjs is pre-blob'd so its
// internal `new Worker(import.meta.url)` pthread spawns never touch the
// network either. Page-side spawn still prefers the real URL (blob: spawn
// inherits the document CSP, which is fine — but keep the SW re-stamp path
// where a SW exists).
{
  const qtBlobs = new Map<string, string>();
  const qtBlob = (path: string) => {
    void caches.open(ENGINE_CACHE)
      .then((c) => c.match(new URL(path, self.location.origin)))
      .then(async (hit) => {
        if (hit) qtBlobs.set(path, URL.createObjectURL(await hit.blob()));
      })
      .catch(() => {});
  };
  // Warmed at script eval — resolved long before ort spawns a pthread.
  qtBlob("/qt/ort-wasm-simd-threaded.mjs");
  qtBlob("/qt/ort-wasm-simd-threaded.jsep.mjs");

  const shim = self as unknown as {
    fetch: typeof fetch;
    Worker: typeof Worker;
  };
  const realFetch = shim.fetch.bind(self);
  shim.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    const u = new URL(raw, self.location.origin);
    if (u.pathname.startsWith("/qt/")) {
      try {
        const hit = await (await caches.open(ENGINE_CACHE)).match(u);
        if (hit) return hit;
      } catch { /* bucket unreadable — fall through to the real fetch */ }
    }
    return realFetch(input, init);
  };

  const RealWorker = shim.Worker;
  shim.Worker = (function (url: string | URL, opts?: WorkerOptions): Worker {
    const path = new URL(String(url), self.location.origin).pathname;
    const blob = path.startsWith("/qt/") ? qtBlobs.get(path) : undefined;
    return new RealWorker(blob ?? url, opts);
  }) as unknown as typeof Worker;
}

let tilawa: Tilawa | null = null;
let session: TilawaSession | null = null;
let refIndex: ReferenceIndex | null = null;
/** s:a:w → global index into refIndex.words (deep-grade wordIndex space). */
let wordGlobalIx: Map<string, number> | null = null;
/** "s:a" → word count, for word_progress.total_words. */
let ayahWordCount: Map<string, number> | null = null;
let pendingExpect: MemorizationPassage | null = null;
let sourceRate = 48000;
let queue: Promise<void> = Promise.resolve();

// Take epoch — the page bumps this on every `reset` (new take). Every event
// carries it so the page can drop messages drained from a previous take;
// page-side stamping can't distinguish pre/post-reset messages.
let takeId = 0;
function post(m: Record<string, unknown>) {
  postMessage({ ...m, take: takeId });
}

// Liveness heartbeat — a wedged WASM decode produces no events AND no
// onerror (the thread is stuck, not crashed), so the page can't distinguish
// "quiet recitation" from "dead engine" without a beat. 5s cadence lets the
// page detect a stall in ~25s instead of never.
setInterval(() => {
  try { post({ type: "beat" }); } catch {}
}, 5000);

// Audio goes through a dedicated pump, but pump calls are themselves queued —
// a control message (stop/reset/reanchor/expect) can no longer interleave with
// an in-flight feed and decode stale audio into a reset tracker. The pump
// merges pending chunks and drops the oldest past a 1.5s backlog, so latency
// self-corrects; pendingCtl lets a queued control message interrupt the drain.
let feeding = false;
let audioPending: { samples: Float32Array; rate: number }[] = [];
let pendingCtl = 0;
// Backlog cap: on single-threaded devices (no crossOriginIsolated → 1 WASM
// thread, the common case inside Capacitor) the decoder runs slower than
// realtime, so a 1s cap dropped audio CONTINUOUSLY — every dropped chunk is
// recitation the checker never heard, i.e. mistakes it can never flag.
// 3s of trailing lag is recoverable; a hole in the evidence stream is not.
const MAX_BACKLOG_SEC = 3.0;
let audioRing: { header: Int32Array; samples: Float32Array; capacity: number } | null = null;

// ── Session bookkeeping for this take ─────────────────────────────────
// Position events drive word_progress AND the per-word timing table the
// stop-dump turns into WordSpans. Checker ids dedupe so a suspected→confirmed
// escalation doesn't double-count an issue.
const seenChecker = new Set<string>();
const coveredWords = new Set<string>();          // "s:a:w" ever observed at top
const wordTimes = new Map<string, { s: number; a: number; w: number; firstMs: number; lastMs: number }>();
const confirmedMistakes = new Map<string, { s: number; a: number; w: number; kind: string }>();
let lastState: string | null = null;
let lastCandKey = "";

function resetTakeBookkeeping() {
  seenChecker.clear();
  coveredWords.clear();
  wordTimes.clear();
  confirmedMistakes.clear();
  lastState = null;
  lastCandKey = "";
}

// ── Mutashabihat divergence watcher ─────────────────────────────────────
// Our own pairwise index (scripts/build-muta-index.mjs): "s:a" → rows of
// {m:[s,a], regions:[[tag,i1,i2,j1,j2]]} — 0-based in-ayah word bounds.
// `muta_approach` fires once per differing region when the cursor steps INTO
// it; `muta_diverge` fires when a checker flag lands inside one — the page
// dings immediately instead of waiting for a pause-timed structural pass.
type MutaRow = { m: [number, number]; regions: number[][]; conf?: number };
let divLooks: Map<string, MutaRow[]> | null = null;
let divBoth: Map<string, MutaRow[]> | null = null;
let mutaIdent: Set<string> | null = null;
const mutaSeen = new Set<string>();

function buildMutaIndex() {
  const looks = new Map<string, MutaRow[]>();
  const both = new Map<string, MutaRow[]>();
  const ident = new Set<string>();
  const idx = MUTA_INDEX as { pairs: Record<string, number[][]>; ident?: string[] };
  for (const [key, rows] of Object.entries(idx.pairs ?? {})) {
    const [s, a] = key.split(":").map(Number);
    for (const flat of rows) {
      const m: [number, number] = [flat[0], flat[1]];
      const regions: number[][] = [];
      for (let p = 2; p + 5 <= flat.length; p += 5)
        regions.push([flat[p], flat[p + 1], flat[p + 2], flat[p + 3], flat[p + 4]]);
      if (!regions.length) continue;
      // Supplemental/generated pairs are useful context but are not vetted
      // enough to justify a loud alert on their own.
      const fwd: MutaRow = { m, regions, conf: 0.8 };
      (looks.get(key) ?? looks.set(key, []).get(key)!).push(fwd);
      (both.get(key) ?? both.set(key, []).get(key)!).push(fwd);
      // `both` is bidirectional — give the partner a reversed row (tags
      // 1↔2, i↔j) so landing ON the partner sees the divergence too.
      const rev: MutaRow = {
        m: [s, a],
        regions: regions.map(([t, i1, i2, j1, j2]) => [t === 1 ? 2 : t === 2 ? 1 : t, j1, j2, i1, i2]),
        conf: 0.8,
      };
      (both.get(`${m[0]}:${m[1]}`) ?? both.set(`${m[0]}:${m[1]}`, []).get(`${m[0]}:${m[1]}`)!).push(rev);
    }
  }
  for (const k of idx.ident ?? []) ident.add(k);
  divLooks = looks;
  divBoth = both;
  mutaIdent = ident;
}

function flagDiv(s: number, a: number, w: number, mode: "approach" | "diverge", certain = false) {
  const rows = divBoth!.get(`${s}:${a}`) ?? divLooks!.get(`${s}:${a}`);
  if (!rows) return;
  for (const row of rows) {
    const conf = row.conf ?? 0;
    for (const r of row.regions) {
      const i1 = r[1], i2 = r[2]; // [tag, i1, i2, j1, j2]
      // Approach fires a word EARLY — the heads-up has to land before the
      // divergent word is recited, not as it arrives.
      if (i2 <= i1 || w < i1 - (mode === "approach" ? 1 : 0) || w >= i2) continue;
      const key = `${s}:${a}:${i1}:${row.m[0]}:${row.m[1]}:${mode}`;
      if (mutaSeen.has(key)) continue;
      mutaSeen.add(key);
      post({
        type: mode === "approach" ? "muta_approach" : "muta_diverge",
        surah: s, ayah: a, word: w + 1, // 1-based in-ayah for the page
        altSurah: row.m[0], altAyah: row.m[1],
        conf,
        certain,
        // Region bounds (1-based) — the page underlines exactly the words
        // where this ayah parts ways with the look-alike.
        from: i1 + 1, to: i2,
        // Hard families (near-identical diffs): an unsure verdict there is
        // indistinguishable from mushy audio — flag silently, never ding.
        soft: mode === "diverge" && conf >= 0.7 && !certain,
      });
    }
  }
}

/** Look-alike enrichment for a flagged word inside a divergent region. */
function mutaFor(s: number, a: number, w0: number) {
  for (const row of divBoth?.get(`${s}:${a}`) ?? divLooks?.get(`${s}:${a}`) ?? []) {
    const r = row.regions.find((x) => w0 >= x[1] && w0 < x[2]);
    if (r) {
      return {
        altS: row.m[0], altA: row.m[1],
        from: r[1] + 1, to: r[2], altFrom: r[3] + 1, altTo: r[4],
        conf: row.conf ?? 0,
      };
    }
  }
  return undefined;
}

// ── 2.x event → page protocol translation ──────────────────────────────

function onPosition(ev: PositionEvent) {
  const top = ev.observed[0];
  if (top) {
    // ref-v3 WordRef.word is 1-BASED in-ayah — our whole page protocol is 0-based.
    const { surah: s, ayah: a } = top.word;
    const w0 = top.word.word - 1;
    coveredWords.add(`${s}:${a}:${w0}`);
    const key = `${s}:${a}:${w0}`;
    const rec = wordTimes.get(key);
    if (rec) rec.lastMs = ev.timeMs;
    else wordTimes.set(key, { s, a, w: w0, firstMs: ev.timeMs, lastMs: ev.timeMs });
    flagDiv(s, a, w0, "approach");
    post({
      type: "word_progress",
      surah: s, ayah: a,
      word_index: w0, // 0-based in-ayah — same space the client expects
      total_words: ayahWordCount?.get(`${s}:${a}`) ?? 0,
      words_heard: coveredWords.size,
    });
  }

  // State transitions drive the locate/jump events the page classifies.
  const st = ev.state;
  if (ev.relocated) {
    // Parallel-phrase resolution — the engine's mutashabih signal. The
    // landing word is what the page needs; the Watcher treats this as a
    // confirmed divergence.
    mutaSeen.clear();
    const to = top?.word;
    if (to) {
      post({
        type: "relocated",
        to: { surah: to.surah, ayah: to.ayah, word: to.word - 1 },
      });
      flagDiv(to.surah, to.ayah, to.word - 1, "diverge", true);
    }
  }
  if (st === "locked") {
    if (lastState !== "locked" && top) {
      post({
        type: "verse_match",
        surah: top.word.surah, ayah: top.word.ayah,
        candidates: ev.observed.map((o) => ({ surah: o.word.surah, ayah: o.word.ayah })),
      });
    }
    lastCandKey = "";
  } else if (st === "ambiguous") {
    // Unstable discovery lock — the page dwells ~0.75s before following.
    if (top) {
      const ck = `${top.word.surah}:${top.word.ayah}`;
      if (ck !== lastCandKey) {
        lastCandKey = ck;
        post({ type: "verse_candidate", surah: top.word.surah, ayah: top.word.ayah });
      }
    }
  } else if (st === "lost") {
    if (lastState !== "lost") post({ type: "lost" });
    lastCandKey = "";
  }
  lastState = st;
}

// 0.4 correction kinds the client already renders — pronunciation classes go
// out as tajweed_note instead (advisory, never a suspect banner).
const KIND: Record<string, string> = {
  wrong_word: "possible_substitution",
  omitted_word: "possible_omission",
  added_word: "possible_substitution",
  skipped_passage: "possible_skipped_ayah",
};

function onChecker(ev: CheckerEvent) {
  const { surah: s, ayah: a } = ev.location;
  const w0 = ev.location.word - 1; // 1-based → 0-based
  const mem = (MEMORIZATION_CLASSES as readonly string[]).includes(ev.errorClass);
  const kind = KIND[ev.errorClass] ?? ev.errorClass;

  if (!mem) {
    // Pronunciation Mode note — advisory detail for the report, not a flag.
    post({
      type: "tajweed_note",
      surah: s, ayah: a, word: w0 + 1,
      kind: ev.errorClass, state: ev.state,
      conf: ev.confidence,
      expected: ev.expected, observed: ev.observed,
    });
    if (ev.state === "confirmed" && !seenChecker.has(`n:${ev.id}`)) {
      seenChecker.add(`n:${ev.id}`);
      post({
        type: "correction_note",
        issue: { surah: s, ayah: a, word: w0, wordIndex: wordGlobalIx?.get(`${s}:${a}:${w0 + 1}`) ?? 0, kind: ev.errorClass },
      });
    }
    return;
  }

  if (ev.state === "resolved" || ev.state === "uncertain") {
    confirmedMistakes.delete(`${s}:${a}:${w0}`);
    // The engine re-judged the flag away — clear the yellow.
    post({
      type: "correction",
      state: { outcome: "corrected", issue: { surah: s, ayah: a, word: w0, kind } },
    });
    return;
  }

  // `suspected` is the checker's working state — withdrawn as often as
  // confirmed. It still feeds the look-alike watcher (early heads-up), but
  // only `confirmed` and `due` (an omission still owed) raise the flag —
  // upstream's display rule, and it halves the false-banner rate.
  flagDiv(s, a, w0, "diverge");
  if (ev.state === "suspected" && !ev.due) return;

  const issue = { surah: s, ayah: a, word: w0, kind };
  const out: Record<string, unknown> = {
    type: "correction",
    state: { phase: "open", outcome: null, issue },
    issue,
    heard: ev.observed ?? "",
    expected: ev.expected,
  };
  const muta = mutaFor(s, a, w0);
  if (muta) out.muta = muta;
  post(out);

  if (ev.state === "confirmed") {
    confirmedMistakes.set(`${s}:${a}:${w0}`, { s, a, w: w0, kind });
    if (!seenChecker.has(`n:${ev.id}`)) {
      seenChecker.add(`n:${ev.id}`);
      post({
        type: "correction_note",
        issue: { surah: s, ayah: a, word: w0, wordIndex: wordGlobalIx?.get(`${s}:${a}:${w0 + 1}`) ?? 0, kind },
      });
    }
  }
}

function onEngineEvent(ev: EngineEvent) {
  if (ev.type === "position") onPosition(ev);
  else if (ev.type === "checker") onChecker(ev);
}

function newSession() {
  session?.dispose();
  const policy = { pronunciation: true };
  session = pendingExpect
    ? tilawa!.startMemorization(pendingExpect, policy)
    : tilawa!.startFreeRecitation(policy);
  session.subscribe(onEngineEvent);
}

async function pumpAudio() {
  if (feeding) return;
  feeding = true;
  try {
    while (audioPending.length && session && !pendingCtl) {
      const chunks = audioPending.splice(0);
      // Pending chunks can carry different source rates (ctx swapped
      // mid-warm) — resample each at its own rate, then merge.
      const parts = chunks.map((c) => resample(c.samples, c.rate));
      const outLen = parts.reduce((s, p) => s + p.length, 0);
      const merged = new Float32Array(outLen);
      let off = 0;
      for (const p of parts) { merged.set(p, off); off += p.length; }
      await session.pushAudio(merged, OUT_RATE);
    }
  } catch (err) {
    void reportErr(err);
  } finally {
    feeding = false;
  }
}

function drainAudioRing(): Float32Array | null {
  if (!audioRing) return null;
  const { header, samples, capacity } = audioRing;
  const read = Atomics.load(header, 0);
  const write = Atomics.load(header, 1);
  if (read === write) return null;
  const count = write > read ? write - read : capacity - read + write;
  const out = new Float32Array(count);
  if (write > read) {
    out.set(samples.subarray(read, write));
  } else {
    const first = capacity - read;
    out.set(samples.subarray(read), 0);
    out.set(samples.subarray(0, write), first);
  }
  Atomics.store(header, 0, write);
  return out;
}

/** Drain every buffered chunk into the engine (used by stop — the tail of
 *  the take must be judged too, never silently dropped). */
async function drainAudio() {
  const ringTail = drainAudioRing();
  // Ring samples are native-rate mic PCM — they need the same resample every
  // other path applies, or the take's tail decodes at the wrong speed.
  if (ringTail) await session?.pushAudio(resample(ringTail, sourceRate), OUT_RATE);
  while (audioPending.length && session) {
    const chunks = audioPending.splice(0);
    const parts = chunks.map((c) => resample(c.samples, c.rate));
    const merged = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
    let off = 0;
    for (const p of parts) { merged.set(p, off); off += p.length; }
    await session.pushAudio(merged, OUT_RATE);
  }
}

// A dedicated worker's CSP comes from its own script's RESPONSE headers — a
// stale cached response can carry an old policy while the page is fine.
// Refetching our own URL shows what the server NOW sends, and whether the
// worker was born under a stale policy.
async function reportErr(err: unknown) {
  let wCsp = "?";
  try {
    const r = await fetch(self.location.href, { cache: "no-store" });
    const csp = r.headers.get("content-security-policy") ?? "";
    wCsp = csp.includes("unsafe-eval") ? "fresh" : `stale: ${csp.slice(0, 120)}`;
  } catch {
    wCsp = "unreachable";
  }
  post({
    type: "error",
    message: `${err instanceof Error ? err.message : String(err)} [worker-csp: ${wCsp}]`,
  });
}

/** Read the reference asset createTilawa just verified + cached. */
async function loadRefIndex(): Promise<ReferenceIndex | null> {
  try {
    const hit = await (await caches.open(ENGINE_CACHE)).match(modelKeyUrl("reference/ref-v3.json"));
    if (hit) {
      const asset = await hit.json();
      return loadReferenceIndex(asset);
    }
  } catch {}
  return null;
}

async function init(sampleRate: number, tier?: string) {
  // Re-init must still adopt the live AudioContext's rate — a warm ctx at
  // 48k followed by a recite ctx at 44.1k would otherwise resample wrong.
  sourceRate = sampleRate;
  if (tilawa) {
    post({ type: "ready" });
    return;
  }
  post({ type: "loading_status", message: "Warming up the engine…" });

  buildMutaIndex();

  tilawa = await createTilawa({
    // Same-origin proxy → tilawa.dev/v3 (or our R2 mirror). The registry
    // sha256 is verified by the SDK, so a truncated/mismatched CDN copy
    // can never boot a poisoned model.
    assetBase: "/qt-dl/",
    storage: modelStorage,
    wasmPaths: "/qt/",
    // Threaded WASM needs cross-origin isolation; without COOP/COEP it
    // degrades silently to single-thread, never a hard failure.
    threads:
      self.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined"
        ? Math.min(4, navigator.hardwareConcurrency || 4)
        : 1,
    // The page tells us which model the user actually installed — "auto"
    // would request the wrong tier's file on a deliberately-chosen install.
    tier: tier === "full" || tier === "lite" ? tier : "auto",
    // Keeps session.evidence() — the phoneme stream + multi-head posteriors
    // the stop-dump and deep-grade measurements read.
    recordEvidence: true,
    telemetry: false,
    onProgress: (p) => {
      const pct = p.total ? Math.round((p.loaded / p.total) * 100) : 0;
      post({
        type: "loading_status",
        message: p.stage === "model"
          ? `Downloading the engine… ${pct}%`
          : p.stage === "reference"
            ? `Loading the Quran index… ${pct}%`
            : "Warming up the engine…",
      });
    },
  });

  // Word counts + the global word index — loaded from the verified copy the
  // SDK already cached (no second fetch).
  refIndex = await loadRefIndex();
  if (refIndex) {
    wordGlobalIx = new Map();
    ayahWordCount = new Map();
    refIndex.words.forEach((w, i) => {
      wordGlobalIx!.set(`${w.surah}:${w.ayah}:${w.word}`, i);
      const k = `${w.surah}:${w.ayah}`;
      ayahWordCount!.set(k, Math.max(ayahWordCount!.get(k) ?? 0, w.word));
    });
  }

  newSession();

  // Identical-text ayahs (refrains like Ar-Rahman's) — relocations and
  // flags between them are undecidable, so the page suppresses the
  // similar_verse accusation on landings inside this set.
  if (mutaIdent?.size) post({ type: "muta_ident", ayahs: [...mutaIdent] });
  post({ type: "muta_ready", pairs: (divBoth?.size ?? 0) + (divLooks?.size ?? 0) });
  post({ type: "ready" });
}

/** Cheap linear resampler — fine for 16kHz speech ASR. */
function resample(input: Float32Array, from: number): Float32Array {
  if (from === OUT_RATE) return input;
  const ratio = from / OUT_RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const src = i * ratio;
    const lo = Math.floor(src);
    const hi = Math.min(lo + 1, input.length - 1);
    out[i] = input[lo] + (input[hi] - input[lo]) * (src - lo);
  }
  return out;
}

/** Flatten every evidence chunk's phonemes into the heard stream. */
function heardChars(evs: PhonemeEvidence[]) {
  const chars: { ch: string; frame: number; margin: number }[] = [];
  for (const ev of evs)
    for (const p of ev.phonemes) chars.push({ ch: p.p, frame: p.start, margin: p.conf });
  chars.sort((a, b) => a.frame - b.frame);
  return chars;
}

/** Per-word spans + chars, reconstructed from position-event word timings
 *  bucketed against the evidence phoneme frames. */
function heardWords(evs: PhonemeEvidence[], frameMs: number) {
  const recs = [...wordTimes.values()].sort((x, y) => x.firstMs - y.firstMs);
  const words: {
    surah: number; ayah: number; word: number; wordIndex: number;
    chars: { ch: string; frame: number }[];
  }[] = [];
  for (let i = 0; i < recs.length; i++) {
    const startMs = recs[i].firstMs;
    const endMs = i + 1 < recs.length ? recs[i + 1].firstMs : recs[i].lastMs + 40;
    const key = `${recs[i].s}:${recs[i].a}:${recs[i].w + 1}`; // ref key is 1-based
    const chars: { ch: string; frame: number }[] = [];
    for (const ev of evs) {
      for (const p of ev.phonemes) {
        const ms = p.start * frameMs;
        if (ms >= startMs && ms < endMs) chars.push({ ch: p.p, frame: p.start });
      }
    }
    words.push({
      surah: recs[i].s, ayah: recs[i].a, word: recs[i].w + 1,
      wordIndex: wordGlobalIx?.get(key) ?? i,
      chars,
    });
  }
  return words;
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  // Control messages interrupt the audio drain — count them while they wait
  // so pumpAudio yields instead of starving stop/reset behind a live stream.
  if (m.type !== "audio" && m.type !== "audio-ring" && m.type !== "init") pendingCtl++;
  // Serialize work — feed() and init() must never interleave.
  queue = queue.then(async () => {
    try {
      if (m.type === "init") {
        audioRing = m.audioRing && m.ringCapacity
          ? {
              header: new Int32Array(m.audioRing, 0, 2),
              samples: new Float32Array(m.audioRing, 8, m.ringCapacity),
              capacity: m.ringCapacity,
            }
          : null;
        await init(m.sampleRate, m.tier as string | undefined);
      } else if (m.type === "audio") {
        // Capture the rate at enqueue — the engine's sourceRate can change
        // on re-init while old chunks still wait.
        audioPending.push({ samples: m.samples as Float32Array, rate: sourceRate });
        // Drop the oldest frames past the backlog cap — better to skip a
        // syllable than to trail the reciter by a growing delay. The drop is
        // surfaced (never silent): the heard stream has a hole and every
        // later word's timing shifts early by the dropped duration.
        let backlog = audioPending.reduce((s, c) => s + c.samples.length / c.rate, 0);
        let dropped = 0;
        while (backlog > MAX_BACKLOG_SEC && audioPending.length > 1) {
          backlog -= audioPending[0].samples.length / audioPending[0].rate;
          dropped += audioPending[0].samples.length;
          audioPending.shift();
        }
        if (dropped) post({ type: "audio-gap", seconds: dropped / sourceRate });
        queue = queue.then(pumpAudio);
      } else if (m.type === "audio-ring") {
        const out = drainAudioRing();
        if (out) {
          audioPending.push({ samples: out, rate: sourceRate });
          queue = queue.then(pumpAudio);
        }
      } else if (m.type === "audio-sync" && session) {
        // Offline replay (recite-coach deep grade): every chunk MUST decode —
        // the realtime pump drops backlog, which corrupts the heard stream
        // and breaks frame→ms calibration. Serialized in the queue; slower
        // than realtime is fine, there is no live cursor to keep up with.
        // m.rate overrides sourceRate — a borrowed worker was inited with the
        // LISTEN session's ctx rate, which can differ from the coach's stream.
        await session.pushAudio(resample(m.samples, (m.rate as number) || sourceRate), OUT_RATE);
      } else if (m.type === "expect" && tilawa) {
        // Two shapes arrive: {surah, fromAyah, toAyah} (memorization) and
        // deepGrade's {surah, ayah, ayahEnd} — normalize both.
        const raw = m.passage as
          | { surah: number; fromAyah?: number; toAyah?: number; ayah?: number; ayahEnd?: number }
          | null
          | undefined;
        const p: MemorizationPassage | null = raw && typeof raw.surah === "number"
          ? {
              surah: raw.surah,
              fromAyah: raw.fromAyah ?? raw.ayah ?? 1,
              toAyah: raw.toAyah ?? raw.ayahEnd ?? raw.fromAyah ?? raw.ayah ?? 1,
            }
          : null;
        // A null window must NOT rebuild the session — the page posts it on
        // every verse match (free-locate hint). Only a real passage swap
        // re-creates the session.
        const same = p && pendingExpect &&
          p.surah === pendingExpect.surah && p.fromAyah === pendingExpect.fromAyah &&
          p.toAyah === pendingExpect.toAyah;
        const changed = !!p !== !!pendingExpect || (p && !same);
        pendingExpect = p;
        if (changed) newSession();
      } else if (m.type === "stop" && session) {
        await drainAudio(); // the tail of the take is judged too — never dropped
        await session.end(); // drains the listener — tail evidence lands here
        const evsAll = session.evidence();
        const frameMs = evsAll[0]?.frameMs ?? 40;
        const chars = heardChars(evsAll);
        const lastFrame = Math.max(
          evsAll.reduce((mx, ev) => Math.max(mx, ev.decodedTo ?? 0), 0),
          chars.length ? chars[chars.length - 1].frame + 1 : 0,
        );
        // Synthesized per-word verdicts for the report: covered words heard,
        // confirmed mistakes flagged. (2.x has no verdict array — words the
        // checker never flagged ARE the ok words.)
        const changes = [...wordTimes.values()].map((r) => ({
          wordIndex: wordGlobalIx?.get(`${r.s}:${r.a}:${r.w + 1}`) ?? 0,
          surah: r.s, ayah: r.a, word: r.w, // 0-based — deepGrade adds 1
          state: confirmedMistakes.has(`${r.s}:${r.a}:${r.w}`) ? "wrong" : "heard",
          gop: 0,
        }));
        for (const [, mk] of confirmedMistakes) {
          if (!wordTimes.has(`${mk.s}:${mk.a}:${mk.w}`))
            changes.push({
              wordIndex: wordGlobalIx?.get(`${mk.s}:${mk.a}:${mk.w + 1}`) ?? 0,
              surah: mk.s, ayah: mk.a, word: mk.w,
              state: mk.kind === "possible_omission" || mk.kind === "possible_skipped_ayah" ? "skipped" : "wrong",
              gop: 0,
            });
        }
        if (changes.length) post({ type: "verdicts", changes });
        post({
          type: "heard",
          chars,
          words: heardWords(evsAll, frameMs),
          framesDecoded: lastFrame,
        });
        post({ type: "stopped" });
      } else if (m.type === "reset") {
        // Bookkeeping must run even before init: a reset queued ahead of
        // init on a cold/replacement worker would otherwise leave takeId
        // stale and the page would drop every event of the new session.
        audioPending = [];
        // Stale ring bytes are the previous take's audio — snap the read
        // pointer to the write pointer so they can't leak into the new one.
        if (audioRing) Atomics.store(audioRing.header, 0, Atomics.load(audioRing.header, 1));
        if (typeof m.take === "number") takeId = m.take;
        mutaSeen.clear(); // fresh take — divergent regions may ding again
        pendingExpect = null;
        resetTakeBookkeeping();
        if (tilawa) newSession();
      } else if (m.type === "correction-act") {
        // 2.x has no correction controller — the checker decides and ends
        // issues itself. Acts are accepted (the page still sends them) and
        // intentionally do nothing.
      } else if (m.type === "reanchor") {
        // No public reanchor in 2.x — the tracker's own recovery is good
        // enough that snapping the cursor back is no longer needed. The
        // client's pin UI is unaffected.
        mutaSeen.clear();
      } else if (m.type === "mode") {
        // Correction mode no longer exists — memorization + pronunciation
        // checking are always on via the session policy.
      }
    } catch (err) {
      void reportErr(err);
    } finally {
      if (m.type !== "audio" && m.type !== "audio-ring" && m.type !== "init") pendingCtl--;
      // A control message may have paused the drain — resume feeding.
      if (audioPending.length) queue = queue.then(pumpAudio);
    }
  });
};
