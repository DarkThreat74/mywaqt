/**
 * Quran Tester — on-device engine assets.
 *
 * Everything this feature needs lives under src/features/quran-tester/ so the
 * whole feature can be lifted into a standalone app later. The recognition
 * model (~68MB full / ~25MB lite) and the ref-v3 Quran index (~8.5MB) are NOT
 * bundled — they download on demand when the user taps "Install engine" and
 * live in a dedicated CacheStorage bucket + localStorage flag, under the same
 * keys @tilawa/core's own ModelStorage uses, so uninstalling frees the space.
 *
 * Model: tilawa-v3 (zipformer2-streaming-v2-multihead, INT8 ONNX) — streaming
 * phoneme CTC + articulatory heads (ghunna/tafkheem/qalqalah/shadda/madd).
 * License: CC BY 4.0. Automatic tajweed feedback can be wrong and is not a
 * substitute for a qualified teacher.
 */

export interface EngineAsset {
  /** SDK storage key — cached under /qt/model/<key>, also the worker's lookup */
  file: string;
  url: string;
  bytes: number; // expected size, for progress + integrity sanity
}

// Mirrors @tilawa/core's web autoTier: lite on phones/tablets/low-memory.
export function preferredTier(): "full" | "lite" {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  if (!nav) return "full";
  const dm = (nav as { deviceMemory?: number }).deviceMemory;
  if (typeof dm === "number" && dm < 4) return "lite";
  const ua = nav.userAgent ?? "";
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1))
    return "lite";
  const uaData = (nav as { userAgentData?: { mobile?: boolean } }).userAgentData;
  return uaData?.mobile ?? /Android|Mobile/i.test(ua) ? "lite" : "full";
}

const MODEL_TIERS = {
  full: { id: "tilawa-v3-full-c16-l256-int8", version: "1", bytes: 68_114_094 },
  lite: { id: "tilawa-v3-lite-c16-l256-int8", version: "1", bytes: 24_869_045 },
} as const;
export type EngineTier = keyof typeof MODEL_TIERS;
const REF_BYTES = 8_517_268;

/** What the setup sheet shows per tier: model + ref-v3, rounded. */
export const TIER_INFO: Record<EngineTier, { label: string; mb: number; blurb: string }> = {
  full: { label: "Full", mb: Math.round((68_114_094 + REF_BYTES) / 1e6), blurb: "Best accuracy — the reference model" },
  lite: { label: "Lite", mb: Math.round((24_869_045 + REF_BYTES) / 1e6), blurb: "A third the size — for phones and small storage" },
};

// Assets come through our own /qt-dl/ proxy (tilawa.dev upstream — or our R2
// mirror when volume grows). `file` is the SDK storage key so prefetch and
// the worker's ModelStorage hit the same cache entry — and the SDK still
// sha256-verifies whatever the proxy returned before booting.
function buildAssets(tier: EngineTier): EngineAsset[] {
  const t = MODEL_TIERS[tier];
  return [
    {
      file: `${t.id}@${t.version}/model.onnx`,
      url: `/qt-dl/models/${t.id}/${t.version}/model.onnx`,
      bytes: t.bytes,
    },
    {
      file: "reference/ref-v3.json",
      url: "/qt-dl/reference/ref-v3.json",
      bytes: REF_BYTES,
    },
    // The ort WASM runtimes are vendored static files at /qt/ (public/qt/) —
    // bundled with the app, not part of the download.
  ];
}

/** Assets for a given tier — the setup sheet and downloadEngine both read
 *  this so the size label can never drift from the real bytes. */
export function tierAssets(tier: EngineTier): EngineAsset[] {
  return buildAssets(tier);
}

export const ENGINE_ASSETS: EngineAsset[] = buildAssets(preferredTier());

export const ENGINE_CACHE = "quran-tester-engine-v2";
const LS_KEY = "qt:engine-installed";
const LS_TIER = "qt:engine-tier";

/** The tier the user actually installed (or would install by default). The
 *  worker needs this — SDK autoTier on a phone would request the lite model
 *  even when the user deliberately downloaded full. */
export function chosenTier(): EngineTier {
  try {
    const t = localStorage.getItem(LS_TIER);
    if (t === "full" || t === "lite") return t;
  } catch { /* storage unavailable */ }
  return preferredTier();
}

/** Which model file is actually in the bucket, or null. */
async function presentTier(cache: Cache): Promise<EngineTier | null> {
  for (const t of Object.keys(MODEL_TIERS) as EngineTier[]) {
    const m = MODEL_TIERS[t];
    const missing = await missingOrEmpty(cache, engineUrl({
      file: `${m.id}@${m.version}/model.onnx`, url: "", bytes: m.bytes,
    }));
    if (!missing) return t;
  }
  return null;
}

/** Installed model tier, or null when nothing is installed. */
export async function installedTier(): Promise<EngineTier | null> {
  if (typeof caches === "undefined") return null;
  if (localStorage.getItem(LS_KEY) !== "1") return null;
  return presentTier(await caches.open(ENGINE_CACHE));
}

// ort WASM runtime + capture worklet + basmala font — vendored statics,
// prefetched into the bucket so "installed" means truly offline-ready.
// (QPC2BSML holds the ﭑﭒﭓ glyph codepoints — without it every basmala
// renders as plain letters offline.)
const RUNTIME_FILES: [string, string][] = [
  ["ort-wasm-simd-threaded.mjs", "/qt/ort-wasm-simd-threaded.mjs"],
  ["ort-wasm-simd-threaded.wasm", "/qt/ort-wasm-simd-threaded.wasm"],
  // The worker bundle itself — a hashed /_next/static URL dies on every
  // deploy; pinning it here makes the engine fully self-contained.
  ["recite-worker.js", "/qt/recite-worker.js"],
  ["qt-capture.js", "/worklets/qt-capture.js"],
  ["QPC2BSML.ttf", "/fonts/qpc2/QPC2BSML.ttf"],
  // Recite-coach pitch worklet — same no-SW story as qt-capture.js.
  ["rc-pitch-worklet.js", "/rc/pitch-worklet.js"],
];
// The .jsep/.asyncify ORT variants sit in public/qt but the wasm-only build
// never loads them — keeping them required made a prefetch gap permanently
// report "not installed". They're still served static-first when present.

// Shared offline assets — cached by the service worker, not the engine
// bucket, but "installed" must mean the whole listener works offline.
// NOTE: /data/quran.json is deliberately NOT required — the listener never
// reads it (quiz/match features fetch it themselves), and the only writer
// is warmMushaf(), which is gated behind engineInstalled(). Requiring it
// deadlocked installs: "not downloaded" forever with the model in the bucket.
const SHARED_FILES = [
  "/data/ayah-pages.json",
  "/data/surah-meta.json",
  "/data/mutashabihat.json",
  "/rc/pitch-worklet.js",
];
// Engine-bucket keys that don't match the public path's basename —
// downloadEngine stores the pitch worklet as /qt/rc-pitch-worklet.js.
const SHARED_QT_KEYS: Record<string, string> = {
  "/rc/pitch-worklet.js": "/qt/rc-pitch-worklet.js",
};

// A cached entry whose body is empty is poison, not an install — a HEAD
// response (or a truncated download) put() under the key still *matches*,
// and an empty worker.js loads as a valid empty script that hangs forever.
// Delete it so the next fetch/install repairs the bucket.
async function missingOrEmpty(cache: Cache, key: string): Promise<boolean> {
  const res = await cache.match(key);
  if (!res) return true;
  // Do not materialize the model/corpus just to check whether the cache hit
  // exists. Reading those bodies here added ~75 MB of I/O to every mount.
  if (res.headers.get("content-length") === "0") {
    await cache.delete(key);
    return true;
  }
  return false;
}

export async function engineInstalled(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  if (localStorage.getItem(LS_KEY) !== "1") return false;
  const cache = await caches.open(ENGINE_CACHE);
  // Whichever model tier is present counts — the user picks at setup, and
  // autoTier would otherwise reject a full install on a lite device.
  const [refMissing, tier] = await Promise.all([
    missingOrEmpty(cache, engineUrl({ file: "reference/ref-v3.json", url: "", bytes: REF_BYTES })),
    presentTier(cache),
  ]);
  if (refMissing || !tier) return false;
  // Legacy installs predate the runtime prefetch — check those files too,
  // or an offline first-run would fail on a missing ort wasm/worklet.
  const runtimeOk = await Promise.all(
    RUNTIME_FILES.map(([key]) => missingOrEmpty(cache, `${self.location.origin}/qt/${key}`)),
  );
  if (runtimeOk.some(Boolean)) return false;
  const sharedOk = await Promise.all(SHARED_FILES.map(async (p) => {
    // These land under two keys depending on who cached them: the SW writes
    // through under the public path (/data/…), while cachedAsset/prefetch
    // stores the same bytes under /qt/<basename> so no-SW contexts survive.
    const qtKey = SHARED_QT_KEYS[p]
      ? `${self.location.origin}${SHARED_QT_KEYS[p]}`
      : `${self.location.origin}/qt/${p.split("/").pop()}`;
    return Boolean((await caches.match(p)) || (await caches.match(qtKey)));
  }));
  if (sharedOk.some((ok) => !ok)) return false;
  return true;
}

export function engineUrl(a: EngineAsset) {
  // Same key URL the worker's ModelStorage adapter stores under.
  return `${self.location.origin}/qt/model/${encodeURIComponent(a.file)}`;
}

/** Fetch a cached asset body. Returns null when not installed. */
export async function engineAsset(file: string): Promise<Response | null> {
  const cache = await caches.open(ENGINE_CACHE);
  return (await cache.match(`${self.location.origin}/qt/${file}`)) ?? null;
}

let workerBlobUrl: string | null = null;
/** Worker script source that's as offline-proof as the engine it boots: a
 * blob: of the bucket-pinned copy needs no service worker and no network —
 * /qt/ URLs only resolve through the SW, which Capacitor's WebView lacks.
 * Falls back to the URL when the bucket copy is unreadable. */
export async function engineWorkerSource(): Promise<string> {
  if (workerBlobUrl) return workerBlobUrl;
  try {
    const blob = await (await engineAsset("recite-worker.js"))?.blob();
    if (blob && blob.size > 0) return (workerBlobUrl = URL.createObjectURL(blob));
  } catch { /* fall through to the URL */ }
  return "/qt/recite-worker.js";
}

/**
 * Download all engine assets into CacheStorage with byte-level progress.
 * Resumable-ish: already-cached assets are skipped.
 */
export async function downloadEngine(
  onProgress: (doneBytes: number, totalBytes: number, current: string) => void,
  tier: EngineTier = preferredTier(),
): Promise<void> {
  const assets = buildAssets(tier);
  const total = assets.reduce((s, a) => s + a.bytes, 0);
  let done = 0;
  const cache = await caches.open(ENGINE_CACHE);

  for (const a of assets) {
    if (await cache.match(engineUrl(a))) {
      done += a.bytes;
      continue;
    }
    onProgress(done, total, a.file);
    // no-store: the proxy response is HTTP-cacheable, so a re-install would
    // otherwise pull 68MB from the disk cache in seconds and look like the
    // delete never happened. Every install must really download.
    const res = await fetch(a.url, { cache: "no-store" });
    if (!res.ok || !res.body) throw new Error(`download failed: ${a.file}`);

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done: fin, value } = await reader.read();
      if (fin) break;
      chunks.push(value);
      onProgress(
        Math.min(done + chunks.reduce((s, c) => s + c.length, 0), total),
        total,
        a.file,
      );
    }
    const blob = new Blob(chunks as BlobPart[]);
    // A cleanly-terminated truncated stream is still a corrupt model — and
    // the resume-skip above would keep it forever. Reject anything short.
    if (blob.size < a.bytes * 0.9) {
      await cache.delete(engineUrl(a));
      throw new Error(`download truncated: ${a.file} (${blob.size}B)`);
    }
    await cache.put(
      engineUrl(a),
      new Response(blob, {
        headers: { "content-type": res.headers.get("content-type") ?? "application/octet-stream" },
      }),
    );
    done += blob.size;
    onProgress(done, total, a.file);
  }

  // Vendored statics prefetched into the bucket so "installed" means truly
  // offline-ready. The worklet lives under /qt/ too because Capacitor's
  // WebView has no reliable service worker: the session falls back to a
  // blob: module URL built from this cached copy when the plain /worklets/
  // load fails. Always re-put — an onnxruntime-web upgrade would otherwise
  // leave a stale ort-wasm pair in the bucket forever (engineInstalled
  // checks existence, not version).
  for (const [key, url] of RUNTIME_FILES) {
    const k = `${self.location.origin}/qt/${key}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`download failed: ${key}`);
    await cache.put(k, res);
  }

  // ~160MB sits in best-effort storage by default — the browser can silently
  // evict the whole bucket under disk pressure. Ask for durable storage;
  // denial is normal (engagement heuristic) and harmless.
  try { await navigator.storage.persist(); } catch {}

  // A tier switch leaves the other ~25-68MB model in the bucket — evict it.
  const other = MODEL_TIERS[tier === "full" ? "lite" : "full"];
  await cache.delete(engineUrl({ file: `${other.id}@${other.version}/model.onnx`, url: "", bytes: other.bytes }));

  localStorage.setItem(LS_KEY, "1");
  try { localStorage.setItem(LS_TIER, tier); } catch {}
}

/**
 * Wipe ONLY Quran Tester's on-device storage: the shared cache bucket
 * (engine + mushaf pages + glyph fonts), its IndexedDB (local mistake
 * mirror — server copy resyncs on next load), and its localStorage flag.
 * Nothing else in the app is touched.
 */
export async function wipeQuranTesterData(): Promise<void> {
  try { localStorage.removeItem(LS_KEY); } catch {}
  for (const k of Object.keys(localStorage)) {
    if (k.startsWith("qt:")) { try { localStorage.removeItem(k); } catch {} }
  }
  if (typeof caches !== "undefined") {
    try { await caches.delete(ENGINE_CACHE); } catch {}
  }
  try {
    await new Promise<void>((res) => {
      const rq = indexedDB.deleteDatabase("quran-tester");
      rq.onsuccess = rq.onerror = rq.onblocked = () => res();
    });
  } catch {}
}

export async function uninstallEngine(): Promise<void> {
  localStorage.removeItem(LS_KEY);
  localStorage.removeItem(LS_TIER);
  if (typeof caches === "undefined") return;
  // Mushaf pages/fonts share this bucket via write-through — nuking the
  // whole bucket is correct (they re-download lazily on next view).
  await caches.delete(ENGINE_CACHE);
  // Verify: if the bucket somehow still holds the model, evict keys one by
  // one — a half-deleted engine is worse than a clean one either way.
  const still = await engineInstalled();
  if (still) {
    const cache = await caches.open(ENGINE_CACHE);
    for (const a of [...buildAssets("full"), ...buildAssets("lite")]) await cache.delete(engineUrl(a));
  }
}
