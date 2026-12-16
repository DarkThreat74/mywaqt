/**
 * Waqt Service Worker
 * 
 * Strategy:
 * - Precache the app shell on install
 * - Stale-while-revalidate for navigations (instant paint from a ≤12h
 *   same-account cached page; background revalidate keeps it fresh)
 * - Cache-first for static assets (_next/static, images, fonts)
 * - Stale-while-revalidate for API GET requests (events, prayer times)
 * - Offline event writes: store in IndexedDB, sync when back online
 * - On update: skip waiting, notify client, client auto-reloads + clears old caches
 * 
 * The "no crash on update" rule:
 * - New SW installs in parallel (doesn't kill the old one)
 * - Old caches are deleted on activate (only after new SW takes control)
 * - Client is notified via postMessage, then does a hard reload
 * 
 * Offline event support:
 * - POST/PUT/DELETE to /api/events while offline → stored in IndexedDB outbox
 * - 'sync' event (Background Sync API) → replay outbox when online
 * - Fallback: replay on 'online' event from client
 */

const CACHE_VERSION = "waqt-v145";

// Instant cached-page hits younger than this still paint immediately with a
// background revalidate (the SWR path). Older hits fall into network-first —
// the stale copy is only the fallback. Keeps launches fast AND lets deploys
// surface within minutes instead of whenever the build-stamp reload fired.
const STALE_PAGE_MS = 15 * 60 * 1000;
// Stamped onto cached _next/static responses when served — a cached Response
// freezes its original headers, so a chunk cached before a CSP change can
// birth workers under the old policy. Keep in sync with next.config.ts CSP.
// TRADE-OFF: the live page CSP is now nonce-based (see src/proxy.ts), but a
// service worker cannot generate a nonce that matches anything — a cached
// HTML response is frozen bytes. This stamped fallback therefore keeps the
// pre-nonce policy including 'unsafe-inline'. That is acceptable: it only
// repairs stale worker/chunk responses, while page documents still carry
// their own fresh nonce CSP from the server (or the cached copy they were
// rendered with).
const CURRENT_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://tiles.openfreemap.org https://fonts.openfreemap.org",
  "img-src 'self' data: blob: https://*.basemaps.cartocdn.com https://tiles.openfreemap.org",
  "font-src 'self' data: https://fonts.openfreemap.org https://tiles.openfreemap.org",
  "connect-src 'self' https://nominatim.openstreetmap.org https://api.latlng.work https://router.project-osrm.org https://tiles.openfreemap.org https://fonts.openfreemap.org https://*.basemaps.cartocdn.com https://challenges.cloudflare.com https://*.r2.cloudflarestorage.com https://overpass-api.de https://overpass.kumi.systems https://overpass.private.coffee",
  "worker-src 'self' blob:",
  "media-src 'self' blob: https:",
  "frame-src 'self' https://challenges.cloudflare.com",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
// Content-hashed /_next/static chunks validate themselves by URL — keeping
// them out of the versioned runtime bucket avoids re-downloading the whole
// app on every service-worker version bump.
const CHUNK_CACHE = "waqt-next-chunks";
const API_CACHE = `${CACHE_VERSION}-api`;
const PAGE_CACHE = `${CACHE_VERSION}-pages`;
const RSC_CACHE = `${CACHE_VERSION}-rsc`;
const AUDIO_CACHE = "waqt-audio";
// AUDIO_CACHE stores talk MP3s for offline playback.
// It is intentionally not cleaned on logout (talks are shared content).

const SKETCHBOOK_ASSETS = [
  "book", "camera", "chat", "clip", "cup", "dumbbell", "heart", "moon",
  "mosque", "pencil", "pulse", "receipt", "scale", "sprout", "stopwatch",
  "tag", "trophy",
].map((name) => `/assets/sketchbook/doodles/${name}.svg`).concat([
  "/assets/sketchbook/body/body-front.svg",
  "/assets/sketchbook/body/body-back.svg",
]);

// App shell — the minimal set of files for offline boot
const PRECACHE_URLS = [
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/icon.svg",
  "/icon-badge.png",
  "/favicon-32.png",
  "/apple-touch-icon.png",
  "/sketchbook.css?v=144",
  "/offline.html",
  "/data/ayah-pages.json",
  "/data/surah-meta.json",
  "/data/sirat-places.json",
  "/worklets/qt-capture.js",
  "/rc/pitch-worklet.js",
  // ~4MB quran.json/mutashabihat.json deliberately NOT precached — the /data/
  // runtime branch caches them on first use, sparing low-data installs.
  ...SKETCHBOOK_ASSETS,
];

// Core app pages — prefetched after activate for offline boot.
// These paint first; the wider drawer surfaces warm afterwards so a large
// warm does not compete with the pages people open most.
const APP_PAGES = [
  "/calendar/day",
  "/calendar/month",
  "/prayer",
  "/goals",
  "/quran",
  "/quran-tester",
  "/workout",
  "/settings",
];
const APP_PAGES_EXTRA = [
  "/calendar/list",
  "/store",
  "/friends",
  "/messages",
  "/subscriptions",
  "/settings/misc",
  "/profile",
  "/guide",
  "/notifications",
];
// Server-redirect routes: store the target's HTML under the alias so an
// offline hit on the alias boots the real page instead of a 307 to nowhere.
const PAGE_ALIASES = {
  "/homework": "/goals",
};

// ─── IndexedDB helpers for offline event outbox ───
const DB_NAME = "waqt-offline";
const DB_VERSION = 2;
const OUTBOX_STORE = "event-outbox";
const META_STORE = "meta";

// One shared connection for the SW lifetime — previously every helper opened
// a fresh IDB connection (never closed), so an outbox sync of N items cost
// 2+N connections and hot paths paid repeated open() latency.
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };
    req.onsuccess = () => {
      // Close when a page or another context asks to delete/upgrade the DB —
      // otherwise deleteDatabase blocks forever and cross-account data leaks.
      req.result.onversionchange = () => {
        dbPromise = null;
        req.result.close();
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    // open() hangs forever when another context holds the DB at an older
    // version — and this promise gates navigation responses. Fail fast.
    req.onblocked = () => reject(new Error("waqt-offline db blocked"));
  });
  dbPromise.catch(() => {
    dbPromise = null;
  });
  return dbPromise;
}

// Key-value meta store: persists the uid + session flag across SW restarts.
// Cookies are forbidden headers inside a SW, so the client posts these via
// the SET_SESSION / CLEAR_USER_CACHE messages instead.
async function getMeta(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, "readonly");
    const req = tx.objectStore(META_STORE).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

async function setMeta(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, "readwrite");
    tx.objectStore(META_STORE).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function addToOutbox(operation) {
  const db = await openDB();
  // Generate an idempotency key so retries don't double-apply mutations.
  // The server can use this to deduplicate replays of the same operation.
  const idempotencyKey = "off-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite");
    const store = tx.objectStore(OUTBOX_STORE);
    const req = store.add({ ...operation, timestamp: Date.now(), idempotencyKey });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOutbox() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readonly");
    const store = tx.objectStore(OUTBOX_STORE);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function removeFromOutbox(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite");
    const store = tx.objectStore(OUTBOX_STORE);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

// Broadcast the pending-write count so the client can render a persistent
// sync-status indicator. Fires after queue/remove/sync changes.
async function broadcastOutboxCount() {
  try {
    const outbox = await getOutbox();
    const clients = await self.clients.matchAll({ type: "window" });
    clients.forEach((c) => c.postMessage({ type: "OUTBOX_COUNT", count: outbox.length }));
  } catch {
    // non-critical
  }
}

// ─── Sync offline outbox ───
// Concurrency guard: prevent duplicate syncs from overlapping triggers
let isSyncing = false;
let lastSyncNotify = 0;

async function syncOutbox() {
  if (isSyncing) return; // Already syncing — don't duplicate
  isSyncing = true;
  try {
    const outbox = await getOutbox();
    if (outbox.length === 0) return;
    // Forced offline mode — writes stay queued until the user flips back.
    if (forcedOffline) return;

    let syncedCount = 0;
    const syncedPrefixes = new Set();

    for (const item of outbox) {
      // Outbox rows carry the uid they were queued under — a write from
      // account A must never replay under account B's session on a shared
      // device. Drop it rather than skip: the owner can never come back on
      // this session anyway, and keeping it blocks the FIFO queue.
      const itemUid = item.uid ? await requestUid() : cachedUid;
      if (item.uid && itemUid && item.uid !== itemUid) {
        await removeFromOutbox(item.id);
        continue;
      }
      // A synced prayer-log write also changes derived state cached under
      // /api/qadaa — bust it so counters don't serve pre-sync numbers.
      if (item.pathname && item.pathname.startsWith("/api/prayer-log")) {
        syncedPrefixes.add("/api/qadaa");
      }
      try {
        // Add _offlineTimestamp to the body so the server can check windows
        // against when the action was originally performed, not sync time
        const bodyToSend = item.body
          ? JSON.stringify({ ...item.body, _offlineTimestamp: item.timestamp })
          : undefined;

        // Include idempotency key so the server can deduplicate replays
        const headers = { ...(item.headers || { "Content-Type": "application/json" }) };
        if (item.idempotencyKey) {
          headers["Idempotency-Key"] = item.idempotencyKey;
        }

        const res = await fetch(item.url, {
          method: item.method,
          headers,
          body: bodyToSend,
          credentials: "include",
        });

        if (res.ok) {
          await removeFromOutbox(item.id);
          syncedCount++;
          if (item.pathname) syncedPrefixes.add(item.pathname);
        } else if (res.status === 401 || res.status === 403) {
          // Session expired — keep the item in the outbox so it can retry
          // after the user re-authenticates. Don't drop queued writes.
          const clients = await self.clients.matchAll({ type: "window" });
          clients.forEach((c) => c.postMessage({
            type: "EVENT_SYNC_FAILED",
            operation: item,
            status: res.status,
          }));
          break; // Stop — remaining items will also fail with 401
        } else if (res.status >= 500) {
          // Server error — stop replay to preserve FIFO ordering (later items
          // may depend on this one, e.g. PATCH on a POSTed entity)
          break;
        } else {
          // 4xx (validation error, conflict) — remove from outbox to avoid
          // retrying forever, but notify client so UI can surface the failure
          await removeFromOutbox(item.id);
          const clients = await self.clients.matchAll({ type: "window" });
          clients.forEach((c) => c.postMessage({
            type: "EVENT_SYNC_FAILED",
            operation: item,
            status: res.status,
          }));
        }
      } catch {
        // Network error — stop replay to preserve FIFO ordering and retry
        // the whole queue on the next sync
        break;
      }
    }

    // Invalidate stale API cache entries for synced endpoints so the next
    // read doesn't serve pre-sync data (stale-while-revalidate could
    // otherwise show the old state for up to the TTL). We bust the whole
    // collection prefix (e.g. a write to /api/events/123 busts /api/events*).
    if (syncedCount > 0) {
      await Promise.all([...syncedPrefixes].map((p) => bustApiCache(p)));
    }

    // Notify client that sync is complete so it can refetch fresh data
    if (syncedCount > 0) {
      const clients = await self.clients.matchAll({ type: "window" });
      clients.forEach((c) => c.postMessage({ type: "EVENT_SYNCED", count: syncedCount }));
    }
    await broadcastOutboxCount();
  } finally {
    isSyncing = false;
  }
}

// ─── Warm cache: prefetch all app pages so they're available offline ───
// Called on install/activate and when the client sends WARM_CACHE.
// Fetches each app page and caches the HTML. If a page fails, it's skipped
// (will be cached on next visit). This is critical for offline-first:
// without it, pages the user hasn't visited won't load offline.
// Concurrency guard: prevent overlapping warmCache calls from multiple triggers
// (install + activate + WARM_CACHE messages can fire in quick succession).
// Route HTML alone can't boot offline — the page's hashed JS/CSS chunks
// live under /_next/static and must be cached too. Extract every chunk URL
// from the HTML (script/link tags AND inline RSC push strings) and fetch
// each into RUNTIME_CACHE. A soft-200 HTML error page (custom 404,
// maintenance interstitial) cached under a chunk URL poisons hydration —
// only cache real JS/CSS/WASM bodies.
const chunkFetches = new Map();
function chunkUrls(body) {
  return new Set(body.match(/\/_next\/static\/[^"'\\\s)]+/g) ?? []);
}
async function prefetchChunkList(chunks) {
  const runtime = await cacheFor(CHUNK_CACHE);
  // Small batches warm every needed chunk without opening hundreds of
  // requests at once. Shared pages usually resolve from the first batches.
  for (let i = 0; i < chunks.length; i += 8) {
    await Promise.allSettled(
      chunks.slice(i, i + 8).map((u) => {
        if (!chunkFetches.has(u)) {
          chunkFetches.set(u, (async () => {
            if (await runtime.match(u)) return;
            const r = await timedFetch(u, 10000, true);
            const ct = r.headers.get("content-type") ?? "";
            if (r.ok && /javascript|css|wasm|octet-stream/.test(ct))
              await runtime.put(u, r);
          })().finally(() => chunkFetches.delete(u)));
        }
        return chunkFetches.get(u);
      })
    );
  }
}
async function prefetchChunks(body) {
  await prefetchChunkList([...chunkUrls(body)]);
}

// App Router has no buildId inside asset URLs (that was Pages Router) — the
// old regex captured the literal "css"/"chunks" and could never detect a
// deploy. Fingerprint the build by the first chunk URL in the body — hashed
// filenames change on every deploy. A real deploy stamp also arrives as the
// x-waqt-build response header (set by the proxy) — prefer it when present.
function buildFingerprint(res, body) {
  const header = res.headers.get("x-waqt-build");
  if (header) return header;
  return (body.match(/\/_next\/static\/[^"'\\\s)]+/) || [null])[0];
}

// API reads warmed upfront so offline tabs render data on first open, not
// only after the page was visited once online. Date-keyed endpoints use UTC
// today — the timezone-exact key also gets cached by real visits; the extra
// entry is harmless.
const API_WARM = (() => {
  const today = new Date().toISOString().slice(0, 10);
  return [
    `/api/prayer-log?date=${today}`,
    `/api/prayer-times?date=${today}`,
    `/api/prayer-log/sunnah?date=${today}`,
    "/api/prayer-log/analytics?range=week",
    "/api/goals",
    "/api/homework",
    "/api/classes",
    "/api/habits",
    "/api/events",
    "/api/hayd",
  ];
})();

async function warmPage(page, cache, uid, sharedChunks) {
  const res = await fetch(page, {
    credentials: "include",
    redirect: "manual", // Don't follow redirects to /login
  });
  // Only cache successful responses (not redirects to /login).
  // A transparent-304 body is EMPTY — caching it writes a blank page.
  if (!res.ok) return false;
  const body = await res.text();
  if (!body) return false;
  const headers = new Headers(res.headers);
  headers.set("x-waqt-cached-at", String(Date.now()));
  const build = buildFingerprint(res, body);
  if (build) headers.set("x-waqt-build", build);
  // Proxy stamps the wire response, but a missing waqt-uid cookie leaves it
  // absent — an unstamped page is never served by matchStampedPage.
  if (!headers.get("x-waqt-uid") && uid) headers.set("x-waqt-uid", uid);
  const cachedRes = new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
  await cache.put(page, cachedRes);
  for (const [alias, target] of Object.entries(PAGE_ALIASES)) {
    if (target === page) await cache.put(alias, cachedRes.clone());
  }
  chunkUrls(body).forEach((u) => sharedChunks.add(u));
  // Also warm the Flight payload — without it, offline client-side <Link>
  // navigation 503s even though the full page is cached.
  try {
    const rsc = await fetch(`${page}?_rsc=sw`, {
      credentials: "include",
      redirect: "manual",
      headers: { "RSC": "1" },
    });
    if (rsc.ok) {
      const rbody = await rsc.text();
      if (rbody) {
        const rh = new Headers(rsc.headers);
        rh.set("x-waqt-cached-at", String(Date.now()));
        const rb = buildFingerprint(rsc, rbody);
        if (rb) rh.set("x-waqt-build", rb);
        if (uid) rh.set("x-waqt-uid", uid);
        const rc = await cacheFor(RSC_CACHE);
        await rc.put(page, new Response(rbody, { status: rsc.status, headers: rh }));
      }
    }
  } catch { /* RSC warm is best-effort */ }
  return true;
}

let isWarming = false;
let lastWarmTime = 0;
async function warmCache() {
  // Deduplicate: if we warmed within the last 10 minutes, skip
  if (isWarming || (Date.now() - lastWarmTime < 10 * 60 * 1000)) return;
  isWarming = true;
  try {
    const cache = await cacheFor(PAGE_CACHE);
    // Prune stale page + RSC entries — every ?date= navigation writes one,
    // and without a cap the caches grow forever. 14 days is plenty.
    const PRUNE_AFTER = 14 * 24 * 60 * 60 * 1000;
    for (const c of [cache, await cacheFor(RSC_CACHE)])
    for (const key of await c.keys()) {
      const res = await c.match(key);
      const cachedAt = Number(res?.headers.get("x-waqt-cached-at") || 0);
      if (cachedAt && Date.now() - cachedAt > PRUNE_AFTER) {
        await c.delete(key);
      }
    }
    const uid = await requestUid();
    const saver = await dataSaver();
    const sharedChunks = new Set();
    const results = await Promise.allSettled(
      APP_PAGES.map((page) => warmPage(page, cache, uid, sharedChunks))
    );
    await prefetchChunkList([...sharedChunks]);
    if (!saver) {
      // Wider drawer/store pages warm in small batches: they matter offline,
      // but should not compete with the core launch surfaces.
      for (let i = 0; i < APP_PAGES_EXTRA.length; i += 3) {
        results.push(...await Promise.allSettled(
          APP_PAGES_EXTRA.slice(i, i + 3).map((page) =>
            warmPage(page, cache, uid, sharedChunks)
          )
        ));
      }
      await prefetchChunkList([...sharedChunks]);
    }
    // Warm API reads — stamped uid + cached-at, same shape the GET handler
    // writes, so offline tabs have real data without a first online visit.
    try {
      const apiCache = await cacheFor(API_CACHE);
      if (!saver) await Promise.allSettled(
        API_WARM.map(async (u) => {
          const res = await fetch(u, { credentials: "include" });
          if (!res.ok) return;
          const headers = new Headers(res.headers);
          headers.set("x-waqt-cached-at", String(Date.now()));
          if (uid) headers.set("x-waqt-uid", uid);
          await apiCache.put(u, new Response(await res.blob(), { status: res.status, headers }));
        })
      );
    } catch { /* API warm is best-effort */ }
    const succeeded = results.filter((r) => r.status === "fulfilled" && r.value).length;
    // Don't arm the 10-min dedup on a dead-network warm — retry next activate.
    if (succeeded > 0) lastWarmTime = Date.now();
    return succeeded;
  } finally {
    isWarming = false;
  }
}

// ─── Install: precache app shell ───
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      // Per-URL puts, not addAll — one bad/redirected entry would void the
      // whole precache (including /offline.html) with no error surfaced.
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((u) =>
            fetch(u, { cache: "no-store" }).then((r) => {
              if (r.ok) return cache.put(u, r);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
  // NOTE: warmCache is NOT awaited here — blocking install on page fetches
  // leaves the new SW stuck "installing" on slow connections. Activate warms.
});

// Navigation preload is intentionally NOT enabled: preload responses follow
// the browser's HTTP cache and can carry a stale document CSP (headers ride
// the cached response), which we fix by always revalidating navigations
// no-store. Enabling it without consuming preloadResponse just doubles every
// navigation request for zero benefit.

// ─── Activate: clear old caches, claim clients ───
self.addEventListener("activate", (event) => {
  // quran-tester-engine-v2: on-demand model/mushaf assets, owned by the
  // feature — versioned independently, never wiped on SW updates.
  const validCaches = [STATIC_CACHE, RUNTIME_CACHE, CHUNK_CACHE, API_CACHE, PAGE_CACHE, RSC_CACHE, AUDIO_CACHE, "quran-tester-engine-v2", "waqt-pose-assets-v1"];

  event.waitUntil(
    caches
      .keys()
      .then(async (cacheNames) => {
        const legacyAudioCaches = cacheNames.filter((name) => /^waqt-v\d+-audio$/.test(name));
        if (legacyAudioCaches.length > 0) {
          const audioCache = await cacheFor(AUDIO_CACHE);
          for (const cacheName of legacyAudioCaches) {
            const legacyCache = await cacheFor(cacheName);
            for (const request of await legacyCache.keys()) {
              const response = await legacyCache.match(request);
              if (response) await audioCache.put(request, response);
            }
          }
        }
        await Promise.all(
          cacheNames
            .filter((name) => !validCaches.includes(name))
            .map((name) => {
              openCaches.delete(name); // a deleted cache's handle writes nowhere — drop it
              return caches.delete(name);
            })
        );
      })
      .then(() => self.clients.claim())
      .then(() => {
        // Replay + warm run alongside, NOT in the activation chain — a lie-fi
        // waitUntil full of network work starves the launch navigation. The
        // warm is delayed 20s: post-deploy activate fires exactly while the
        // launch navigation + page mounts are competing for a bad link.
        void syncOutbox().catch(() => {});
        setTimeout(() => void warmCache().catch(() => {}), 20000);
      })
      .then(() => {
        // Notify all clients that a new SW is active
        return self.clients.matchAll({ type: "window" }).then((clients) => {
          clients.forEach((client) => {
            client.postMessage({ type: "SW_UPDATED" });
          });
        });
      })
  );
});

// ─── Background Sync — replay offline outbox ───
self.addEventListener("sync", (event) => {
  if (event.tag === "waqt-event-sync") {
    event.waitUntil(syncOutbox());
  }
});

async function audioRangeResponse(request, response) {
  const range = request.headers.get("range");
  if (!range) return response;
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!match) return response;
  // Opaque cached responses (older downloads stored the cross-origin R2
  // redirect result) can't be read — arrayBuffer() would be empty and we'd
  // return a bogus 416. Hand it back whole; the element can still play it.
  if (response.type === "opaque") return response;
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength === 0) return response;
  const start = Number(match[1]);
  const end = Math.min(match[2] ? Number(match[2]) : buffer.byteLength - 1, buffer.byteLength - 1);
  if (start > end || start >= buffer.byteLength) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${buffer.byteLength}` },
    });
  }
  const headers = new Headers(response.headers);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Range", `bytes ${start}-${end}/${buffer.byteLength}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(buffer.slice(start, end + 1), { status: 206, statusText: "Partial Content", headers });
}

// Drop cached GETs for a collection after a write — otherwise the client's
// immediate refetch serves the pre-write response for up to the TTL, which
// reads as "my entry didn't save" (sadaqah, events, …). Busts the whole
// collection prefix: /api/sadaqah/123 clears /api/sadaqah*.
async function bustApiCache(pathname) {
  try {
    const collection = pathname.split("/").slice(0, 3).join("/");
    const cache = await cacheFor(API_CACHE);
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((key) => {
          try {
            const p = new URL(key.url).pathname;
            return p === collection || p.startsWith(collection + "/");
          } catch {
            return false;
          }
        })
        .map((key) => cache.delete(key))
    );
  } catch {
    // non-critical — next TTL expiry heals it
  }
}

// The account a navigation request belongs to. Cookie headers are forbidden
// inside a service worker — the value arrives via the SET_SESSION postMessage
// (sent by UserStamp on mount) and is persisted in the meta store so it
// survives SW restarts. Cached in memory for hot-path reads.
// User-toggled offline mode — client posts FORCE_OFFLINE; session-scoped by
// design (resets when the app closes; the flag lives only in memory here).
let forcedOffline = false;

let cachedUid = null;
let uidLoaded = false;
async function requestUid() {
  if (uidLoaded) return cachedUid;
  try {
    cachedUid = await getMeta("uid");
  } catch {
    cachedUid = null;
  }
  uidLoaded = true;
  return cachedUid;
}

// Whether a live session flag was posted. Cached private API responses must
// never be served to an unauthenticated session.
let cachedSession = null;
let sessionLoaded = false;
async function hasSession() {
  if (sessionLoaded) return cachedSession === true;
  try {
    cachedSession = (await getMeta("hasSession")) === true;
  } catch {
    cachedSession = false;
  }
  sessionLoaded = true;
  return cachedSession;
}

// Lite-Mode / Save-Data users: the client posts SET_DATA_SAVER (from
// navigator.connection), and requests can carry the Save-Data hint. While
// set, background revalidation is skipped — cached copies are served
// as-is until the client (or a write) refreshes them.
let cachedDataSaver = null;
let dataSaverLoaded = false;
async function dataSaver() {
  if (dataSaverLoaded) return cachedDataSaver === true;
  try {
    cachedDataSaver = (await getMeta("dataSaver")) === true;
  } catch {
    cachedDataSaver = false;
  }
  dataSaverLoaded = true;
  return cachedDataSaver;
}
function noteDataSaver(request) {
  if (request.headers.get("Save-Data") === "on" && cachedDataSaver !== true) {
    cachedDataSaver = true;
    dataSaverLoaded = true;
    setMeta("dataSaver", true).catch(() => {});
  }
}
// Save-Data cap: serve cached copies with zero extra requests while they're
// under a day old, but never so stale that a deploy or other-device write
// never lands. Past the cap the normal revalidation path resumes.
const SAVER_MAX_AGE = 24 * 60 * 60 * 1000;
function saverFresh(res) {
  return Date.now() - Number(res.headers.get("x-waqt-cached-at") || 0) < SAVER_MAX_AGE;
}

// Serve a cached page only if it was rendered for THIS account. Cached HTML
// is server-rendered with user data — serving account A's page to account B
// (or to a logged-out session) is both a privacy leak and the "frozen zombie
// app" bug: the page hydrates with one account's data while API calls run
// under another session. Entries missing the stamp are public pages and safe
// for anyone; stamped entries fail closed.
async function matchStampedPage(cache, key, uid) {
  // A wedged/failed cache open returns null — without the guard this throws
  // and the whole respondWith falls through to the offline page even though
  // the network or other caches could have answered.
  if (!cache) return null;
  const cached = await cache.match(key);
  if (!cached) return null;
  const stamped = cached.headers.get("x-waqt-uid");
  if (!stamped) return cached;
  if (uid) return stamped === uid ? cached : null;
  // uid unverifiable (wedged meta / SW restart before SET_SESSION re-posts).
  // Serving a stamped page is only safe when this device has exactly ONE
  // account ever — with 2+ accounts the stamp could belong to the other one.
  const hist = await soft(getMeta("uidHistory"), 400, null);
  if (Array.isArray(hist) && hist.length === 1 && hist[0] === stamped) return cached;
  return null;
}

// ─── Adaptive budgets ───
// Rolling window of recent fetch outcomes. When most recent network attempts
// abort/fail the link is "degraded" — dead-but-connected lie-fi is the killer
// case: budgets must shrink so cache fallbacks win fast instead of the user
// staring at frozen UI through doomed requests. Recovers automatically: each
// success shifts the window back toward healthy. In-memory only — a fresh SW
// re-establishes the window within ~4 requests.
const NET_WINDOW = 8;
const recentFetch = [];
let netDegraded = false;
function noteFetch(ok) {
  recentFetch.push(ok);
  if (recentFetch.length > NET_WINDOW) recentFetch.shift();
  const fails = recentFetch.filter((r) => !r).length;
  netDegraded = recentFetch.length >= 4 && fails * 2 > recentFetch.length;
}

// Cache objects resolved per name — caches.open is a cross-process roundtrip;
// memoize so hot paths (every fetch) don't pay it repeatedly.
const openCaches = new Map();
function cacheFor(name) {
  if (!openCaches.has(name)) {
    const p = caches.open(name);
    // A rejected open must not stick — memoizing it would poison every
    // later request for that bucket until the SW restarts.
    p.catch(() => openCaches.delete(name));
    openCaches.set(name, p);
  }
  return openCaches.get(name);
}

// fetch() with a hard timeout — on a flaky network a bare fetch can hang for
// 30s+, which feels like the app froze. Abort so callers can fall back to cache.
// When the link is degraded the budget shrinks (floor 2.5s) so stale fallbacks
// win fast.
function timedFetch(request, ms, bypassHttpCache = false) {
  const ctrl = new AbortController();
  const t = setTimeout(
    () => ctrl.abort(),
    netDegraded ? Math.max(2500, Math.round(ms * 0.3)) : ms
  );
  // no-store: HTML pages must never come from the browser HTTP cache — a
  // stale cached document carries its birth CSP forever (headers are part
  // of the cached response), and no amount of reloading escapes it.
  const init = { signal: ctrl.signal };
  if (bypassHttpCache) init.cache = "no-store";
  return fetch(request, init)
    .then((r) => {
      noteFetch(true); // any response — even 404/503 — means the network is alive
      return r;
    })
    .catch((e) => {
      noteFetch(false);
      throw e;
    })
    .finally(() => clearTimeout(t));
}

// Promise with a soft fallback — IndexedDB and CacheStorage reads can hang
// forever on some platforms (iOS private browsing, storage pressure, a
// wedged quota lock), and a hung getMeta()/cache.match() stalls the
// respondWith promise: the page paints its loading shell and never swaps.
// Every cache/IDB read in the request path goes through this.
function soft(promise, ms, fallback) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]).catch(() => fallback);
}

// A cached Response is a frozen body+headers snapshot — a dedicated worker
// born from a stale chunk inherits its CSP from THESE headers, not the
// page's. Only re-stamp when the served policy lacks wasm-unsafe-eval, so a
// future CSP change in next.config never gets overwritten by this copy.
// Honest offline document — the last-resort body when every cache and the
// network are dead. Kept as a helper so navigation fallbacks never diverge.
function offlineResponse() {
  // The page asks the SW which routes are actually cached and links those —
  // a static "go back" breaks on fresh tabs (no history) and a hardcoded link
  // loops when that page isn't cached either.
  return new Response(
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Waqt — Offline</title><style>body{font-family:system-ui,sans-serif;background:#1a1815;color:#f5f0e8;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center}h1{font-size:18px;margin-bottom:8px}p{font-size:14px;opacity:0.7}a,button{display:inline-block;margin:16px 4px 0;padding:10px 24px;background:#f5f0e8;color:#1a1815;border:none;border-radius:8px;font-size:14px;cursor:pointer;text-decoration:none}</style></head><body><div><h1>This page isn't saved offline</h1><p id="sub">Pages you've visited stay available — this one hasn't been cached yet.</p><button id="back">Go back</button><div id="links"></div></div><script>
navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage({type:"GET_CACHED_PAGES"});
navigator.serviceWorker.addEventListener("message",function(e){
if(e.data&&e.data.type==="CACHED_PAGES"&&e.data.pages&&e.data.pages.length){
var links=document.getElementById("links");
e.data.pages.forEach(function(p){
var a=document.createElement("a");a.href=p;a.textContent=p.replace(/^\\//,"").replace(/\\//g," › ");
links.appendChild(a);});
}});
document.getElementById("back").onclick=function(){
if(history.length>1)history.back();else location.href="/calendar/day";};
</script></body></html>`,
    { status: 200, headers: { "Content-Type": "text/html" } }
  );
}

function withFixedCSP(response) {
  const csp = response.headers.get("content-security-policy") ?? "";
  // Can't re-wrap a null-body status (204/304) or a disturbed body — and
  // there's nothing to fix anyway if the policy already allows wasm.
  if (csp.includes("wasm-unsafe-eval") || response.body == null) return response;
  const headers = new Headers(response.headers);
  headers.set("content-security-policy", CURRENT_CSP);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ─── Fetch: route by request type ───
self.addEventListener("fetch", (event) => {
  const { request } = event;

  const url = new URL(request.url);

  // ── Cache _next/static JS/CSS chunks (immutable, hashed filenames) ──
  // These are critical for offline: without them, cached HTML can't hydrate.
  // Use CacheFirst — these files are content-hashed and never change.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        try {
          const cached = await soft(caches.match(request), 800, null);
          if (cached) return withFixedCSP(cached);
        } catch { /* CacheStorage broken — fall through to network */ }
        // Hydration-critical files get a real budget + one retry: a single
        // 6s timeout on lie-fi used to 503 a worker or CSS chunk — dead
        // engine bundle ("bundle failed to load") or a wall of unstyled
        // text. A retry rides out the transient before failing honestly.
        const critical = ["worker", "script", "style", "font"].includes(request.destination);
        for (let attempt = 0; attempt < (critical ? 2 : 1); attempt++) {
          try {
            if (attempt) await new Promise((r) => setTimeout(r, 400));
            const response = await timedFetch(request, critical ? 15000 : 6000);
            if (response.ok) {
              // Vercel's edge cache can replay stale headers for unchanged
              // hashed chunks — fix the wire copy too before storing/serving.
              const stamped = withFixedCSP(response);
              try {
                const cache = await cacheFor(STATIC_CACHE);
                await cache.put(request, stamped.clone());
              } catch { /* put failure shouldn't fail the fetch */ }
              return stamped;
            }
            // A 404/5xx on a hashed URL won't heal on retry for non-critical
            // assets; for critical ones the loop takes another shot anyway.
            if (attempt || !critical) return response;
          } catch {
            if (!critical) break;
          }
        }
        {
          // Offline and no cache — fail honestly with 503. Returning a fake
          // empty 200 for a missing JS chunk makes hydration silently dead
          // (page looks loaded, nothing works) instead of visibly retrying.
          return new Response("", { status: 503, statusText: "Service Unavailable" });
        }
      })()
    );
    return;
  }

  // ── Skip other _next/ requests (HMR, RSC payloads, etc.) ──
  // These are dev-only or client-navigation internals — don't intercept.
  if (url.pathname.startsWith("/_next/")) return;

  // ── Quran Tester engine assets (/qt/*) — cache-first from the dedicated
  // engine bucket. These are large binary assets (ONNX model, WASM runtime,
  // phoneme corpus) installed on demand; they must never hit the generic
  // runtime cache or the network once installed. ──
  if (url.pathname.startsWith("/qt/")) {
    event.respondWith(
      (async () => {
        try {
          const cache = await soft(cacheFor("quran-tester-engine-v2"), 1200, null);
          const hit = cache
            ? await soft(cache.match(url.pathname), 1200, null)
              ?? await soft(cache.match(url.href), 1200, null)
            : null;
          // Re-stamp CSP like the _next/static branch — an engine file cached
          // before the wasm-unsafe-eval change keeps its birth CSP forever.
          if (hit) {
            // JS glue (worker bundle, ort .mjs) changes between deploys —
            // serve the cached copy but refresh it in the background so a
            // new bundle reaches the bucket on the next spawn. Binaries
            // (wasm, onnx, fonts) are content-stable and stay cache-first.
            if (request.method === "GET" && /\.(m?js)$/.test(url.pathname)) {
              event.waitUntil(
                timedFetch(request, 15000).then(async (res) => {
                  // Only store a real body — a HEAD probe (or any bodyless
                  // 200) cached here poisons the engine bucket: an empty
                  // worker.js loads as a valid empty script and hangs.
                  if (res.ok && res.body) await cache.put(url.pathname, withFixedCSP(res));
                }).catch(() => {})
              );
            }
            return withFixedCSP(hit);
          }
        } catch { /* CacheStorage broken — fall through to network */ }
        // Static ort wasm lives at /qt/* in public/ — write through so a
        // fetched runtime file is offline-ready too. Same treatment as the
        // hydration-critical _next/static branch: misses here are the ~20MB
        // ort runtime the worker needs to boot, so give lie-fi a real budget
        // plus one retry before failing.
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            if (attempt) await new Promise((r) => setTimeout(r, 400));
            const res = await timedFetch(request, 15000);
            if (res.ok) {
              const stamped = withFixedCSP(res);
              try {
                // GET with a real body only — caching a HEAD/bodyless 200
                // writes a zero-byte poison entry into the engine bucket.
                if (request.method === "GET" && stamped.body) {
                  const cache = await soft(cacheFor("quran-tester-engine-v2"), 1500, null);
                  if (cache) await cache.put(url.pathname, stamped.clone());
                }
              } catch { /* put failure shouldn't fail the fetch */ }
              return stamped;
            }
            if (attempt) return res;
          } catch { /* retry once, then fail honestly below */ }
        }
        {
          return new Response("", { status: 503, statusText: "Service Unavailable" });
        }
      })()
    );
    return;
  }

  // ── Handle ALL API writes (POST/PATCH/PUT/DELETE) ──
  // When online: pass through to server. When offline: queue in IndexedDB.
  // A method whitelist, not !== GET — an OPTIONS/HEAD to /api/* would
  // otherwise be queued into the outbox and fake-202'd.
  if (
    ["POST", "PATCH", "PUT", "DELETE"].includes(request.method) &&
    url.pathname.startsWith("/api/") &&
    !url.pathname.startsWith("/api/auth/") &&
    !url.pathname.startsWith("/api/admin/") &&
    !url.pathname.startsWith("/api/notifications/") &&
    !url.pathname.startsWith("/api/cron/") &&
    !url.pathname.startsWith("/api/goals/share") &&
    !url.pathname.startsWith("/api/goals/shared") &&
    !url.pathname.startsWith("/api/learn/") &&
    !url.pathname.startsWith("/api/prayer-times/sync") &&
    // Talk progress writes fire on a timer — a queued old position would
    // overwrite newer progress on replay, so let them fail when offline.
    !url.pathname.startsWith("/api/talks/progress") &&
    // Prayer reminders are time-sensitive pushes — a queued reminder replayed
    // hours later would nudge a friend who may have already prayed.
    !url.pathname.startsWith("/api/prayer-friends/remind") &&
    // Cheers, invites, and group actions are time-sensitive social writes —
    // replaying them later sends stale pushes or claims expired tokens.
    !url.pathname.startsWith("/api/prayer-friends/cheer") &&
    !url.pathname.startsWith("/api/prayer-friends/invite") &&
    // Snoozing a request toast while offline would be silently ignored
    // server-side anyway — let it fail visibly instead.
    !url.pathname.startsWith("/api/prayer-friends/snooze") &&
    // A dua reply belongs to a live 2-minute toast — queueing it would send
    // a thank-you the friend never typed in context.
    !url.pathname.startsWith("/api/prayer-friends/dua") &&
    // Chat sends/marks are live-thread writes — a queued replay would
    // duplicate or reorder messages; let them fail visibly instead.
    !url.pathname.startsWith("/api/messages") &&
    !url.pathname.startsWith("/api/scrapbook") &&
    // Quran 1v1 match writes are time-sensitive — rounds resolve in ~90s and
    // invites expire in 5min, so a queued answer/ready/respond replayed later
    // would be meaningless (or corrupt the round). Let them fail offline.
    // Solo rating writes (/api/quran/rating) DO stay queueable — offline Elite
    // answers should count once you're back online.
    !url.pathname.startsWith("/api/quran/match") &&
    // Share-token generate/revoke is a live action — a queued replay would
    // silently create a public share link hours later.
    !url.pathname.startsWith("/api/share/") &&
    // Replays a live AI call long after the requesting client is gone.
    !url.pathname.startsWith("/api/study-plan") &&
    // Settings writes carry user intent that may already be superseded by a
    // newer value on another device — let them fail visibly offline instead
    // of clobbering state on replay.
    !url.pathname.startsWith("/api/settings/") &&
    // Social friend-request writes (add/respond/activate/nickname) are
    // time-sensitive like remind/cheer — replay can accept stale requests.
    !url.pathname.startsWith("/api/prayer-friends/")
  ) {
    // Clone the request body before consuming it
    const bodyPromise = request.clone().json().catch(() => null);

    event.respondWith(
      (async () => {
        try {
          // Forced offline mode — skip the network entirely so the write
          // lands straight in the outbox like a real offline request.
          if (forcedOffline) throw new Error("forced-offline");
          // Try online first — timed so a hung connection still falls through
          // to the outbox queue instead of spinning forever.
          const response = await timedFetch(request, 12000);
          // Await before responding — the client refetches right after this,
          // so the stale entry must be gone first.
          if (response.ok) {
            await bustApiCache(url.pathname);
            // A prayer-log write also changes derived state cached under other
            // prefixes — the qadaa counter and weekly analytics would otherwise
            // show the pre-check-in numbers for up to their TTL.
            if (url.pathname.startsWith("/api/prayer-log")) {
              await bustApiCache("/api/qadaa");
            }
          }
          return response;
        } catch {
          // Offline — store in outbox for later sync
          const body = await bodyPromise;

          // For entity-creating POSTs, generate a REAL uuid and inject it into
          // the queued body as clientId. The server uses it as the row's actual
          // primary key, so the id never changes between offline and synced
          // states — a queued PATCH/DELETE on /api/events/<uuid> replays
          // correctly after the POST, with no tempId→realId mapping needed.
          const isEntityPost =
            request.method === "POST" &&
            (url.pathname === "/api/events" ||
              url.pathname === "/api/goals" ||
              url.pathname === "/api/homework" ||
              url.pathname === "/api/classes" ||
              url.pathname === "/api/subscriptions" ||
              url.pathname === "/api/birthdays" ||
              url.pathname === "/api/birthday-categories" ||
              url.pathname === "/api/blocks" ||
              url.pathname === "/api/workout/sessions");
          const tempId = isEntityPost && body
            ? (() => {
                const uuid = crypto.randomUUID();
                body.clientId = uuid;
                return uuid;
              })()
            : "offline-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
          await addToOutbox({
            method: request.method,
            url: request.url,
            pathname: url.pathname,
            body: body,
            headers: { "Content-Type": "application/json" },
            tempId: tempId,
            // Stamped so syncOutbox can drop this write if a different
            // account is signed in when it replays — shared-device leak fix.
            uid: await requestUid(),
          });
          // Bust the collection's cached GETs now — the client already applied
          // this change optimistically, so a stale cached list (e.g. still
          // showing a deleted event or an unmarked prayer) must not resurface.
          await bustApiCache(url.pathname);
          // Offline prayer-log writes change the derived qadaa counter too.
          if (url.pathname.startsWith("/api/prayer-log")) {
            await bustApiCache("/api/qadaa");
          }
          broadcastOutboxCount();

          // Notify client that the write was queued offline
          const clients = await self.clients.matchAll({ type: "window" });
          clients.forEach((c) =>
            c.postMessage({
              type: "EVENT_QUEUED_OFFLINE",
              method: request.method,
              pathname: url.pathname,
              body: body,
              tempId: tempId,
            })
          );

          // Register background sync if supported
          if ("sync" in self.registration) {
            self.registration.sync.register("waqt-event-sync");
          }

          // Return a synthetic success response
          const responseData = {
            ok: true,
            offline: true,
            tempId: tempId,
            message: "Saved offline. Will sync when online.",
          };

          // For event POSTs, echo back event data so the calendar can render it
          if (request.method === "POST" && body) {
            if (url.pathname.startsWith("/api/events")) {
              responseData.id = tempId;
              responseData.title = body.title || "Untitled";
              responseData.startAt = body.startAt;
              responseData.endAt = body.endAt;
              responseData.type = body.type || "block";
              responseData.color = body.color || null;
              responseData._pending = true;
            } else if (url.pathname.startsWith("/api/goals")) {
              // For goals POST, echo back a synthetic goal object
              responseData.goal = {
                id: tempId,
                userId: null,
                parentId: body.parentId ?? null,
                title: body.title || "Untitled",
                description: body.description || null,
                status: "active",
                sortOrder: 0,
                color: body.color || null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                completedAt: null,
                _pending: true,
              };
            } else if (url.pathname.startsWith("/api/homework")) {
              // For homework POST, echo back a synthetic homework object
              responseData.id = tempId;
              responseData.title = body.title || "Untitled";
              responseData.description = body.description || null;
              responseData.classId = body.classId || null;
              responseData.dueDate = body.dueDate;
              responseData.dueTime = body.dueTime || null;
              responseData.priority = body.priority || "medium";
              responseData.status = "pending";
              responseData.kind = body.kind || "homework";
              // Echo the plan/subtask fields too — the client renders this
              // verbatim until the outbox replays; omitting them makes an
              // offline-created task look empty.
              responseData.subtasks = Array.isArray(body.subtasks) ? body.subtasks : [];
              responseData.plannedDate = body.plannedDate ?? null;
              responseData.plannedStartTime = body.plannedStartTime ?? null;
              responseData.plannedEndTime = body.plannedEndTime ?? null;
              responseData.estimatedMinutes = body.estimatedMinutes ?? null;
              responseData.plannedEventId = body.plannedEventId ?? null;
              responseData.grade = body.grade ?? null;
              responseData.completedAt = null;
              responseData._pending = true;
            } else if (url.pathname.startsWith("/api/classes")) {
              // For classes POST, echo back a synthetic class object
              responseData.id = tempId;
              responseData.name = body.name || "Untitled";
              responseData.color = body.color || "#c2410c";
              responseData.archived = false;
              responseData.sortOrder = 0;
              responseData._pending = true;
            } else if (url.pathname.startsWith("/api/subscriptions")) {
              responseData.subscription = {
                id: tempId,
                company: body.company || "Subscription",
                plan: body.plan || null,
                amountCents: body.amountCents ?? Math.round((body.amount || 0) * 100),
                currency: body.currency || "USD",
                cycle: body.cycle || "monthly",
                startDate: body.startDate,
                remindDaysBefore: body.remindDaysBefore ?? 3,
                color: body.color || "#c2410c",
                cancelledAt: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };
              responseData._pending = true;
            } else if (url.pathname.startsWith("/api/birthdays")) {
              responseData.birthday = {
                id: tempId,
                name: body.name || "Birthday",
                birthMonth: body.birthMonth || 1,
                birthDay: body.birthDay || 1,
                birthYear: body.birthYear ?? null,
                remindDays: body.remindDays || [0, 1],
                lastNotifiedOn: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };
              responseData._pending = true;
            } else if (url.pathname.startsWith("/api/birthday-categories")) {
              responseData.category = {
                id: tempId,
                name: body.name || "Category",
                color: body.color || "#B4552D",
                createdAt: new Date().toISOString(),
              };
              responseData._pending = true;
            } else if (url.pathname.startsWith("/api/blocks")) {
              responseData.block = {
                id: tempId,
                blockDate: body.date,
                startMin: body.startMin,
                endMin: body.endMin,
                status: "planned",
                assignments: [],
              };
              responseData._pending = true;
            } else if (url.pathname === "/api/workout/sessions") {
              responseData.session = {
                id: tempId,
                dayId: body.dayId || null,
                dayName: body.dayName || "Workout",
                startedAt: new Date().toISOString(),
                endedAt: null,
              };
              responseData.sets = [];
            } else {
              // For other API POSTs (prayer log, qadaa, etc.), echo back the body
              Object.assign(responseData, body);
              responseData.id = tempId;
              responseData._pending = true;
            }
          }

          return new Response(
            JSON.stringify(responseData),
            { status: 202, headers: { "Content-Type": "application/json" } }
          );
        }
      })()
    );
    return;
  }

  // Only handle GET requests beyond this point
  if (request.method !== "GET") return;

  // Don't intercept auth/captcha/admin — always need fresh
  if (url.pathname.startsWith("/api/auth") || url.pathname.startsWith("/api/admin") || url.pathname.startsWith("/admin")) return;

  // Don't intercept notification endpoints — always need fresh
  if (url.pathname.startsWith("/api/notifications")) return;

  // Don't intercept public calendar API — always need fresh
  if (url.pathname.startsWith("/api/public/")) return;

  // Don't intercept share management API
  if (url.pathname.startsWith("/api/share/")) return;

  // Don't intercept prayer-friends API — always need fresh (user-specific, auto-generates codes)
  if (url.pathname.startsWith("/api/prayer-friends/")) return;

  // Don't intercept onboarding API — always need fresh
  if (url.pathname.startsWith("/api/onboarding/")) return;

  // Don't intercept settings API — always need fresh
  if (url.pathname.startsWith("/api/settings/")) return;

  // Don't intercept quran API — live match state polls every ~1.4s and would
  // serve a frozen cached response under SWR; invites/ratings also change
  // constantly. Always fresh.
  if (url.pathname.startsWith("/api/quran/")) return;

  // Quran Tester mistakes sync — server is authoritative, local IndexedDB
  // is the offline copy; a cached list would resurrect deleted rows.
  if (url.pathname.startsWith("/api/quran-tester/")) return;

  // Don't intercept the notification inbox — toasts, invites and the active
  // match must be live; a cached inbox would keep dead toasts on screen.
  if (url.pathname.startsWith("/api/notifications/")) return;

  // Chat threads + conversation list poll constantly — a cached response
  // would freeze the thread. Always fresh.
  if (url.pathname.startsWith("/api/messages")) return;
  // Friend requests feed the same toast tray — always fresh.
  if (url.pathname.startsWith("/api/prayer-friends/pending")) return;
  if (url.pathname.startsWith("/api/prayer-friends/snooze")) return;

  // Don't intercept cron API
  if (url.pathname.startsWith("/api/cron/")) return;

  // Uploaded photos are private binary payloads — a 5-min cached copy shows
  // the OLD picture after an upload until the TTL lapses. Always fresh.
  if (url.pathname.endsWith("/photo")) return;

  // ── Navigation requests: stale-while-revalidate ──
  // Serve cached HTML instantly (offline-first), then update in background.
  // This is critical for offline: the app shell loads immediately from cache
  // and client components hydrate from IndexedDB data.
  if (request.mode === "navigate") {
    const pathname = url.pathname;

    // Landing page "/" — stale-while-revalidate (now static, safe to serve from cache first)
    if (pathname === "/") {
      event.respondWith(
        (async () => {
          const [cache, uid] = await Promise.all([
            soft(cacheFor(RUNTIME_CACHE), 1200, null),
            soft(requestUid(), 800, null),
          ]);
          // The proxy redirects logged-in "/" → /calendar/day. Serving a
          // cached marketing page here bypasses that redirect and shows the
          // landing page to a signed-in user — only serve it logged-out.
          const cached = !cache || uid ? null : await soft(cache.match(request), 800, null);
          // Fetch fresh in background (don't await — return cached immediately).
          // timedFetch: a bare fetch on a dead-but-connected socket hangs for
          // the browser's own timeout (~5min) — blank screen the whole time.
          const fetchPromise = timedFetch(request, 8000, true)
            .then((response) => {
              // A redirect-followed response (logged-in "/" → /calendar/day)
              // must not be stored under "/" — it would serve one account's
              // app shell as the public landing page.
              if (response.ok && !response.redirected) cache.put(request, response.clone());
              return response;
            })
            .catch(() => null);
          // Serve cached instantly if available, otherwise wait for network
          if (cached) {
            return cached;
          }
          // .catch(() => null) above converts failure to null — check the
          // value, the fallback below only runs when fetch truly failed.
          const res = await fetchPromise;
          if (res) return res;
          {
            // Offline with no cache — serve cached calendar (app shell)
            const pageCache = await soft(cacheFor(PAGE_CACHE), 1200, null);
            const calendarCached = pageCache
              ? await soft(pageCache.match("/calendar/day"), 800, null)
              : null;
            if (calendarCached) return calendarCached;
            return new Response(
              "<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Waqt — Offline</title><style>body{font-family:system-ui,sans-serif;background:#f5f0e8;color:#1a1815;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center}h1{font-size:18px;margin-bottom:8px}p{font-size:14px;opacity:0.7}</style></head><body><div><h1>You're offline</h1><p>Open the app again once you're back online to reload cached pages.</p></div></body></html>",
              { status: 200, headers: { "Content-Type": "text/html" } }
            );
          }
        })()
      );
      return;
    }

    // Auth pages: pass through online, but offline serve the precached
    // offline page instead of the browser's connection-error screen — a
    // logged-out user reopening the installed PWA without network still gets
    // a Waqt page.
    if (pathname === "/login" || pathname === "/signup") {
      event.respondWith(
        timedFetch(request, 8000)
          .catch(async () => {
            const offlinePage = await offlineResponse();
            return offlinePage || new Response("Offline", { status: 503 });
          })
          // A respondWith REJECTION is a browser error page — last resort.
          .catch(() => offlineResponse())
      );
      return;
    }

    // Public pages — don't intercept, let the browser handle normally
    if (
      pathname === "/privacy" ||
      pathname === "/terms" ||
      pathname === "/support" ||
      pathname.startsWith("/admin") ||
      pathname.startsWith("/user/public/") ||
      pathname.startsWith("/goals/shared/") ||
      pathname.startsWith("/api/")
    ) {
      return; // Let the browser handle it directly — no SW interference
    }

    // ── App pages: serve same-account cache INSTANTLY, revalidate behind ──
    // The 5-10s cold start was network-first waiting on a cold function +
    // Neon for every launch. Now any uid-matched copy paints immediately
    // and the network refresh happens in the background for next time.
    // No age cap: a stale shell is strictly better than a spinner —
    // chunks are content-hashed and live in the runtime caches, and page
    // client components refetch their data on mount anyway.
    // The cache key is the FULL URL (pathname+search) so ?date= variants
    // never collide — the stale copy served is always this exact URL's.
    event.respondWith(
      (async () => {
        const cacheKey = url.pathname + url.search;
        // Cache open and uid read are independent — run them together so the
        // storage round-trips don't stack onto every navigation.
        noteDataSaver(request);
        const [pageCache, uid] = await Promise.all([
          soft(cacheFor(PAGE_CACHE), 1500, null),
          soft(requestUid(), 800, null),
        ]);
        if (!pageCache) {
          // CacheStorage itself is wedged — network or honest offline page.
          try {
            return await timedFetch(request, 10000, true);
          } catch {
            return offlineResponse();
          }
        }

        // Cached pages are stamped with the deploy's buildId (pulled from
        // the /_next/static/<build>/ chunk URLs inside the HTML). A stale
        // page served after a deploy references chunks that no longer
        // exist — the paint works but hydration dies ("dead buttons").
        // The stamp lets revalidation detect that and reload the client.
        const store = async (response) => {
          const body = await response.clone().text();
          const headers = new Headers(response.headers);
          headers.set("x-waqt-cached-at", String(Date.now()));
          const build = buildFingerprint(response, body);
          if (build) headers.set("x-waqt-build", build);
          // Same backfill as the warm path — an unstamped page would be
          // treated as public and served to any account.
          if (!headers.get("x-waqt-uid") && uid) headers.set("x-waqt-uid", uid);
          await pageCache.put(cacheKey, new Response(body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          }));
          // The wall-of-text fix: caching fresh HTML without its hashed
          // chunks leaves an offline serve that 503s every <script>/<link>
          // — styled-less text or a dead worker bundle. Prefetch them now,
          // while the network is provably up.
          await prefetchChunks(body).catch(() => {});
        };

        // Best page we can serve for this account, best-match first.
        const fallbackPage = async () => {
          const pathnameCached = await soft(matchStampedPage(pageCache, pathname, uid), 800, null);
          if (pathnameCached) return pathnameCached;
          for (const page of APP_PAGES) {
            const fallback = await soft(matchStampedPage(pageCache, page, uid), 800, null);
            if (fallback) return fallback;
          }
          return offlineResponse();
        };

        // Instant path — same-account copy of THIS url: paint now,
        // revalidate in the background.
        const cachedHit = await soft(matchStampedPage(pageCache, cacheKey, uid), 1000, null);
        // Forced offline mode — stamped copy or fallback only; if NOTHING is
        // cached (cleared caches/first load), fall through to the network
        // rather than bricking the app on the offline screen.
        if (forcedOffline) {
          const forced = cachedHit || (uid ? await fallbackPage().catch(() => null) : null);
          if (forced) return forced;
        }
        // Freshness bound: an instant-hit older than STALE_PAGE_MS skips the
        // instant path and falls into the network-first race below — deploys
        // must surface in minutes, not whenever the build-stamp happens to
        // fire. The cached copy still serves as the race's fallback.
        const cachedAge = Date.now() - Number(cachedHit?.headers.get("x-waqt-cached-at") || 0);
        const isStaleHit = cachedHit && cachedAge > STALE_PAGE_MS;
        if (cachedHit && !isStaleHit) {
          // Save-Data: fresh-enough cached page wins without a request —
          // past SAVER_MAX_AGE fall through to the normal revalidate path.
          if ((await soft(dataSaver(), 400, false)) && saverFresh(cachedHit)) return cachedHit;
          event.waitUntil(
            (async () => {
              try {
                // preloadResponse honors the browser HTTP cache — a stale
                // cached document keeps its birth CSP forever, so we always
                // revalidate navigations no-store instead.
                const res = await timedFetch(request, 10000, true);
                if (res && res.ok) {
                  const freshBody = await res.clone().text();
                  const freshBuild = buildFingerprint(res, freshBody);
                  const staleBuild = cachedHit.headers.get("x-waqt-build");
                  await store(res);
                  // Deploy shipped new chunks — the page we just served is
                  // running dead JS. Tell THIS client to reload into the
                  // fresh copy we just cached (client guards against loops).
                  if (freshBuild && freshBuild !== staleBuild) {
                    // Navigations set resultingClientId (the page being
                    // created), not clientId — and it's often "" on app
                    // launch / with navigation preload. If get() can't find
                    // the client, broadcast — the client's guard is keyed by
                    // build so a message reaching other tabs can't loop.
                    const cid = event.resultingClientId || event.clientId;
                    let delivered = false;
                    for (let i = 0; i < 3 && cid; i++) {
                      const client = await self.clients.get(cid);
                      if (client) { client.postMessage({ type: "SW_RELOAD", build: freshBuild }); delivered = true; break; }
                      await new Promise((r) => setTimeout(r, 400));
                    }
                    if (!delivered) {
                      const all = await self.clients.matchAll({ type: "window" });
                      all.forEach((c) => c.postMessage({ type: "SW_RELOAD", build: freshBuild }));
                    }
                  }
                }
              } catch { /* offline — cached copy already served */ }
            })()
          );
          return cachedHit;
        }

        // No cached copy of this URL — race the network against a 2.5s
        // fallback budget. On "lie-fi" (flaky wifi) a fetch hangs with no
        // error to catch, so without the race the UI stalls the whole
        // timeout. The fetch keeps running after the timer wins and still
        // populates the cache for next time.
        const networkPromise = (async () => {
          try {
            const response = await timedFetch(request, 10000, true);
            if (response && response.ok) {
              await store(response);
              return response;
            }
            // Non-ok response (e.g. redirect to /login) — return as-is
            return response;
          } catch {
            return null;
          }
        })();
        // Keeps the fetch event alive until the network settles so the cache
        // write inside networkPromise can't be cut off mid-put — waitUntil
        // calls made after respondWith resolves can throw.
        event.waitUntil(networkPromise.catch(() => {}));

        const budgetPromise = new Promise((resolve) =>
          // No uid yet → first launch / logged out: keep waiting on the real
          // network rather than flashing the offline page on slow wifi.
          // .catch: Promise.race ADOPTS this promise's rejection — an IDB/
          // CacheStorage failure must not reject respondWith.
          setTimeout(() => resolve(fallbackPage().catch(() => null)), netDegraded ? 700 : 2500)
        );

        const first = await Promise.race([networkPromise, budgetPromise]);
        if (first) return first;

        // Network won the race with nothing (null) or the budget resolved
        // to nothing — await whatever the network produces, then fall back.
        const netResult = await networkPromise;
        if (netResult) return netResult;

        const fallback = await fallbackPage();
        return fallback || offlineResponse();
      })()
        // A respondWith REJECTION is the browser's "can't reach" error page
        // — the app appears not to open. Any failure above (IDB hang,
        // CacheStorage, a stray throw) must still yield a document.
        .catch(() => offlineResponse())
    );
    return;
  }

  // ── Next.js RSC payload fetches (client-side navigation) ──
  // Every <Link>/router.push tap pays one of these — network-only was the
  // "tap → ~1s frozen → page switches" bug on mobile data. Strategy mirrors
  // app pages: a fresh-enough uid-stamped copy answers INSTANTLY while the
  // network revalidates; beyond the window the network gets a 1.2s budget
  // before the stale copy wins (lie-fi should degrade data freshness, never
  // freeze the tap). Proxy stamps x-waqt-uid on page-path requests, so the
  // same per-account gate applies here as for HTML.
  // Cache key strips _rsc (a per-request nonce — including it would shard
  // every entry and never hit) but keeps real params like ?date=.
  if (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) {
    event.respondWith(
      (async () => {
        const params = new URLSearchParams(url.search);
        params.delete("_rsc");
        params.sort();
        // URLSearchParams.size needs iOS 17+ — toString() works everywhere.
        const qs = params.toString();
        const key = qs ? `${url.pathname}?${qs}` : url.pathname;
        // Cache open and uid read are independent — every <Link> tap pays
        // this path, so don't stack the two storage round-trips serially.
        const [cache, uid] = await Promise.all([
          soft(cacheFor(RSC_CACHE), 1200, null),
          soft(requestUid(), 800, null),
        ]);
        if (!cache) {
          // CacheStorage wedged — network or an honest empty payload, never
          // a respondWith that hangs the tap forever.
          try {
            return await timedFetch(request, 6000);
          } catch {
            return new Response("", { status: 503, headers: { "Content-Type": "text/x-component" } });
          }
        }

        // Router prefetch responses are PARTIAL Flight trees — they're never
        // stored, so the whole cache branch buys nothing. Pass straight to
        // the network: the tap itself uses the warmed full entry.
        if (request.headers.get("Next-Router-Prefetch") === "1") {
          try { return await timedFetch(request, 6000); }
          catch { return new Response("", { status: 503, headers: { "Content-Type": "text/x-component" } }); }
        }
        const store = async (res) => {
          const body = await res.clone().text();
          const headers = new Headers(res.headers);
          headers.set("x-waqt-cached-at", String(Date.now()));
          // Flight payloads embed chunk URLs — fingerprint the build so a
          // stale entry can't be served to a page running a different build.
          const build = buildFingerprint(res, body);
          if (build) headers.set("x-waqt-build", build);
          // Flight payloads carry per-user data — never store unstamped.
          if (!headers.get("x-waqt-uid") && uid) headers.set("x-waqt-uid", uid);
          await cache.put(key, new Response(body, { status: res.status, headers }));
        };
        const maybeStore = (r) => store(r);

        // Both lookups start now — the page build only matters when the RSC
        // entry carries a stamp, but running it in parallel costs nothing
        // and removes two serial storage reads from every tap.
        const pageP = soft(
          cacheFor(PAGE_CACHE).then((pc) => matchStampedPage(pc, url.pathname, uid)),
          1500, null,
        );
        let cached = await soft(matchStampedPage(cache, key, uid), 1500, null);
        if (cached) {
          // Serving a build-A Flight payload to a page running build-B JS
          // crashes hydration — compare against the cached page's build.
          const rscBuild = cached.headers.get("x-waqt-build");
          if (rscBuild) {
            const page = await pageP;
            const pageBuild = page?.headers.get("x-waqt-build");
            if (pageBuild && rscBuild !== pageBuild) cached = null;
          }
        }
        // Forced offline serves the cached payload only — a bare 503 crashes
        // the client router mid-nav; with nothing cached, fall through so
        // the tap never bricks the app.
        if (forcedOffline && cached) return cached;
        if (cached) {
          const age = Date.now() - Number(cached.headers.get("x-waqt-cached-at") || 0);
          // Save-Data: a same-build cached payload under a day old wins —
          // no revalidation fetch at all. Older entries fall through.
          if ((await soft(dataSaver(), 400, false)) && saverFresh(cached)) return cached;
          // Serve instantly — always. Freshness revalidates in the
          // background; a frozen tap is worse than a few minutes of stale.
          event.waitUntil(
            (async () => {
              try { const r = await timedFetch(request, 6000); if (r.ok) await maybeStore(r); } catch { /* keep cached */ }
            })()
          );
          return cached;
        }

        const net = (async () => {
          try {
            const r = await timedFetch(request, 6000);
            if (r.ok) await maybeStore(r);
            return r;
          } catch { return null; }
        })();
        event.waitUntil(net.catch(() => {}));

        const budget = new Promise((resolve) =>
          setTimeout(() => resolve(uid ? cached : null), netDegraded ? 400 : 1200)
        );
        const first = await Promise.race([net, budget]);
        if (first) return first;
        const netRes = await net;
        if (netRes) return netRes;
        // Offline — stale copy if we have one, else 503 so the client uses
        // cached HTML + IndexedDB.
        return cached || new Response("", { status: 503, headers: { "Content-Type": "text/x-component" } });
      })()
    );
    return;
  }

  // ── Live-state GETs: never cache — a stale copy means a missed round or a
  // ghost "waiting" screen. Match state, chat threads, friend activity and the
  // inbox are multiplayer-realtime data; freshness beats offline fallback.
  const LIVE_API = ["/api/quran/match", "/api/messages", "/api/prayer-friends", "/api/notifications"];
  if (request.method === "GET" && LIVE_API.some((p) => url.pathname.startsWith(p))) {
    // Match state long-polls up to ~24s server-side — an 8s SW timeout would
    // sever every waiting connection. Give live endpoints their own budget.
    const liveTimeout = url.pathname.startsWith("/api/quran/match") ? 35000 : 8000;
    event.respondWith(
      timedFetch(request, liveTimeout).catch(
        () => new Response(JSON.stringify({ error: "offline" }), {
          status: 503, headers: { "Content-Type": "application/json" },
        })
      )
    );
    return;
  }

  // ── API GET requests (events, prayer-times, homework): stale-while-revalidate with TTL ──
  // Per-endpoint TTL prevents stale data from being served indefinitely.
  // The cachedAt timestamp is stored in a custom response header.
  if (url.pathname.startsWith("/api/") &&
      !((url.pathname === "/api/talks" || url.pathname === "/api/recite-clips") && url.searchParams.has("stream"))) {
    // TTL per endpoint (in ms). Prayer times change daily, events change frequently,
    // talks change rarely. Default 5 min for unknown endpoints.
    const API_TTL = (() => {
      if (url.pathname.startsWith("/api/prayer-times")) return 60 * 60 * 1000;      // 1 hour
      if (url.pathname.startsWith("/api/talks")) return 6 * 60 * 60 * 1000;        // 6 hours
      if (url.pathname.startsWith("/api/events")) return 60 * 1000;                // 1 minute
      if (url.pathname.startsWith("/api/homework")) return 2 * 60 * 1000;           // 2 minutes
      if (url.pathname.startsWith("/api/prayer-log")) return 60 * 1000;             // 1 minute
      return 5 * 60 * 1000;                                                          // 5 minutes default
    })();

    event.respondWith(
      (async () => {
        // Never serve cached private data to an unauthenticated request — the
        // API cache must not outlive the session it was fetched under. Cookie
        // headers are unreadable in a SW, so the flag lives in the meta store,
        // posted by the client at login (SET_SESSION) and cleared at logout.
        // (respondWith must be called synchronously, so the check lives here —
        // a missing flag passes the request straight to the network.)
        if (!(await soft(hasSession(), 800, false))) {
          return timedFetch(request, 8000).catch(
            () => new Response(JSON.stringify({ error: "offline" }), {
              status: 503, headers: { "Content-Type": "application/json" },
            })
          );
        }
        // Client asked for fresh data (focus/mount revalidation) — go to the
        // network first so cross-device changes land immediately. But "fresh"
        // means fresh-first, not fresh-or-nothing: on a dead/flaky link a
        // stale cached copy beats a 503 that leaves the page blank.
        if (request.cache === "no-store") {
          const [cache, uid] = await Promise.all([
            soft(cacheFor(API_CACHE), 800, null),
            soft(requestUid(), 800, null),
          ]);
          // Save-Data: a fresh-enough cached copy is served without a
          // network call — stale-beyond-a-day entries still go online.
          if (url.pathname !== "/api/workout/sessions" && await soft(dataSaver(), 400, false) && cache) {
            const hit = await soft(cache.match(request), 800, null);
            // Require a verified uid AND a matching stamp — an unstamped or
            // unstamped-vs-null comparison must never pass private data.
            if (hit && uid && hit.headers.get("x-waqt-uid") === uid && saverFresh(hit)) return hit;
          }
          try {
            const response = await timedFetch(request, 8000);
            // Populate the offline fallback even though the caller bypassed
            // the cache — the next dead-network hit serves this copy.
            if (response.ok && cache) {
              const body = await response.blob();
              const headers = new Headers(response.headers);
              headers.set("x-waqt-cached-at", String(Date.now()));
              if (uid) headers.set("x-waqt-uid", uid);
              const res = new Response(body, {
                status: response.status,
                statusText: response.statusText,
                headers,
              });
              await cache.put(request, res.clone());
              return res;
            }
            return response;
          } catch {
            const cached = cache ? await soft(cache.match(request), 800, null) : null;
            if (cached && uid && cached.headers.get("x-waqt-uid") === uid) return cached;
            return new Response(JSON.stringify({ error: "offline" }), {
              status: 503, headers: { "Content-Type": "application/json" },
            });
          }
        }
        // Independent reads in parallel — serially they stack a full
        // storage round-trip onto every API call before the cache can answer.
        const [cache, uid] = await Promise.all([
          soft(cacheFor(API_CACHE), 1200, null),
          soft(requestUid(), 800, null),
        ]);
        // Entries are stamped with the uid they were fetched under — an
        // expired session leaves no CLEAR_USER_CACHE, and without the stamp
        // the next account on this device would inherit private API data.
        let cached = cache ? await soft(cache.match(request), 800, null) : null;
        // Fail closed: no verified uid → no cached API data, stamped or not.
        if (!uid || cached?.headers.get("x-waqt-uid") !== uid) cached = null;
        if (cached) {
          const cachedAt = Number(cached.headers.get("x-waqt-cached-at") || 0);
          const age = Date.now() - cachedAt;
          // If cache is fresh, serve without revalidation
          if (age < API_TTL) return cached;
          // Save-Data: stale under a day still beats a request — past that,
          // resume the normal background revalidation.
          if ((await soft(dataSaver(), 400, false)) && saverFresh(cached)) return cached;
          // Stale — serve immediately but revalidate in background, then
          // nudge open pages: they listen for EVENT_SYNCED and refetch from
          // the now-fresh cache (the refetch lands in the fresh-serve path
          // above, so this can't loop).
          event.waitUntil(
            fetch(request)
              .then(async (response) => {
                if (response.ok && (response.headers.get("content-type") || "").includes("application/json")) {
                  const body = await response.blob();
                  const headers = new Headers(response.headers);
                  headers.set("x-waqt-cached-at", String(Date.now()));
                  if (uid) headers.set("x-waqt-uid", uid);
                  const cachedRes = new Response(body, {
                    status: response.status,
                    statusText: response.statusText,
                    headers,
                  });
                  if (cache) {
                    await cache.put(request, cachedRes);
                    // Nudge open pages — rate-limited, or every stale
                    // revalidation triggers a refetch storm on navigation.
                    if (Date.now() - lastSyncNotify > 15000) {
                      lastSyncNotify = Date.now();
                      const clients = await self.clients.matchAll({ type: "window" });
                      clients.forEach((c) => c.postMessage({ type: "EVENT_SYNCED", count: 0 }));
                    }
                  }
                }
              })
              .catch(() => {})
          );
          return cached;
        }
        if (forcedOffline) {
          return new Response(JSON.stringify({ error: "offline" }), {
            status: 503, headers: { "Content-Type": "application/json" },
          });
        }
        // No cache — try network. 8s cap: on a flaky connection a bare fetch
        // can hang 30s+, which reads as a frozen app; the 503 below lets the
        // caller fall back to IndexedDB instead.
        try {
          const response = await timedFetch(request, 8000);
          if (response.ok) {
            const body = await response.blob();
            const headers = new Headers(response.headers);
            headers.set("x-waqt-cached-at", String(Date.now()));
            if (uid) headers.set("x-waqt-uid", uid);
            const cachedRes = new Response(body, {
              status: response.status,
              statusText: response.statusText,
              headers,
            });
            if (cache) await cache.put(request, cachedRes.clone());
            return cachedRes;
          }
          return response;
        } catch {
          // No cache, no network — return empty JSON
          return new Response(JSON.stringify({ error: "offline" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
      })()
    );
    return;
  }

  // ── Mushaf pages + qpc2 fonts are NOT intercepted here. They fetch
  // through the app's cachedAsset() which owns a single copy in the
  // quran-tester engine bucket — SW interception would duplicate ~90MB
  // into the runtime cache during the background warm.
  if (url.pathname.startsWith("/data/mushaf/") || url.pathname.startsWith("/fonts/qpc2/")) return;

  // ── Pose-guide + exercise-art assets: dedicated content-stable bucket.
  // Version-independent like quran-tester-engine-v2 — survives SW version
  // bumps and CLEAR_USER_CACHE (shared assets, not user data). ~60MB total,
  // so it gets the long fetch budget + one retry like the /qt/ engine.
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/models/") ||
      url.pathname.startsWith("/mediapipe/") ||
      url.pathname.startsWith("/xray/") ||
      url.pathname.startsWith("/exercise-art/"))
  ) {
    event.respondWith(
      (async () => {
        const cache = await soft(cacheFor("waqt-pose-assets-v1"), 1200, null);
        const hit = cache
          ? await soft(cache.match(url.pathname), 1200, null)
            ?? await soft(cache.match(url.href), 1200, null)
          : null;
        // /mediapipe/wasm/*.js glue can run in worker context — re-stamp CSP
        // like the /qt/ engine branch so a birth-policy can't break wasm.
        if (hit) return withFixedCSP(hit);
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            if (attempt) await new Promise((r) => setTimeout(r, 400));
            const res = await timedFetch(request, 15000);
            if (res.ok) {
              const stamped = withFixedCSP(res);
              try {
                if (request.method === "GET" && stamped.body && cache) {
                  await cache.put(url.pathname, stamped.clone());
                }
              } catch { /* put failure shouldn't fail the fetch */ }
              return stamped;
            }
          } catch { /* retry once, then fail honestly below */ }
        }
        return new Response("", { status: 503 });
      })()
    );
    return;
  }

  // ── Static assets: cache-first — same-origin only. Matching by extension
  // on any origin would stash third-party tiles/images/fonts (map tiles,
  // CDN assets) unboundedly and serve them stale forever. /worklets/ is here
  // too — it's precached but never matched before, so offline AudioWorklet
  // loads hit the network and failed ("worklet module script network error").
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") ||
      url.pathname.startsWith("/worklets/") ||
      // /rc/ holds the pitch worklet — precached but unrouted offline.
      url.pathname.startsWith("/rc/") ||
      // /data/ holds immutable statics (mushaf page JSON, ayah/surah
      // indexes) — offline mushaf loads failed without this branch and
      // left the recite engine unanchored.
      url.pathname.startsWith("/data/") ||
      url.pathname.match(/\.(css|png|jpg|jpeg|svg|gif|webp|ico|webmanifest|woff2?|ttf|otf|txt)$/))
  ) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        try {
          // Worklets + /data JSON are feature-critical (a 503 kills the
          // AudioWorklet or unanchors the mushaf) — worth a longer budget
          // than a cosmetic image on lie-fi.
          const heavy = url.pathname.startsWith("/worklets/") ||
                        url.pathname.startsWith("/rc/") ||
                        url.pathname.startsWith("/data/");
          const response = await timedFetch(request, heavy ? 12000 : 6000);
          if (response.ok) {
            const responseClone = response.clone();
            const cache = await cacheFor(
              url.pathname.startsWith("/_next/static/") ? CHUNK_CACHE : RUNTIME_CACHE
            );
            await cache.put(request, responseClone);
          }
          return response;
        } catch {
          return new Response("", { status: 503 });
        }
      })()
    );
    return;
  }

  // ── Audio requests from R2 (talks): cache-first with range support ──
  // R2 presigned URLs are long-lived (6 hours) and unique per talk.
  // We only serve from cache — we do NOT auto-cache on play.
  // Audio is cached only when the user explicitly downloads (saveAudioOffline).
  // This prevents unbounded storage growth from passive listening.
  // Range requests are sliced from the cached full response for iOS-compatible seeking.
  if (
    request.destination === "audio" ||
    (url.pathname === "/api/recite-clips" && url.searchParams.has("stream")) ||
    // Direct fetch()es here have destination "" — without this gate they fall
    // through to network-only and lose range/offline-download handling.
    (url.pathname === "/api/talks" && url.searchParams.has("stream")) ||
    url.hostname.endsWith(".r2.cloudflarestorage.com") ||
    url.pathname.endsWith(".mp3") ||
    url.pathname.endsWith(".m4a") ||
    url.pathname.endsWith(".aac") ||
    url.pathname.endsWith(".opus") ||
    url.pathname.endsWith(".ogg")
  ) {
    event.respondWith(
      (async () => {
        const audioCache = await soft(cacheFor(AUDIO_CACHE), 1200, null);
        if (!audioCache) {
          // CacheStorage wedged — stream straight from network.
          try {
            return await timedFetch(request, 15000);
          } catch {
            return new Response(null, { status: 503, headers: { "Content-Type": "audio/ogg" } });
          }
        }

        // Try exact match first (handles re-requests of the same presigned URL)
        const exactMatch = await soft(audioCache.match(request, { ignoreVary: true }), 800, null);
        if (exactMatch) {
          // Revalidate in background (presigned URLs expire — refresh the cache).
          // Request carries the player's Range header — a 206 partial response
          // must NOT overwrite the cached full file or the download is corrupted.
          event.waitUntil(
            fetch(request).then(async (response) => {
              if (response.status === 200) {
                await audioCache.put(request, response.clone());
              }
            }).catch(() => {})
          );
          return audioRangeResponse(request, exactMatch);
        }

        // Match the stable object identity when the URL shape differs — but
        // for /api/talks?stream= the stream param IS the identity; pathname
        // alone would serve whichever talk happens to be cached.
        const streamParam = (url.pathname === "/api/talks" || url.pathname === "/api/recite-clips")
          ? url.searchParams.get("stream") : null;
        const matchingKey = (await soft(audioCache.keys(), 800, [])).find((key) => {
          const keyUrl = new URL(key.url);
          if (keyUrl.origin !== url.origin || keyUrl.pathname !== url.pathname) return false;
          if (streamParam !== null) return keyUrl.searchParams.get("stream") === streamParam;
          return true;
        });
        if (matchingKey) {
          const cached = await soft(audioCache.match(matchingKey, { ignoreVary: true }), 800, null);
          if (cached) {
            event.waitUntil(
              fetch(request).then(async (response) => {
                if (response.ok && response.status === 200) {
                  await audioCache.put(request, response.clone());
                  if (matchingKey.url !== request.url) await audioCache.delete(matchingKey);
                }
              }).catch(() => {})
            );
            return audioRangeResponse(request, cached);
          }
        }

        // No cache — fetch from network but DO NOT cache.
        // Only explicit downloads (saveAudioOffline) add to the cache.
        // This prevents passive listening from filling storage.
        try {
          return await timedFetch(request, 15000);
        } catch {
          // Offline and no cache — return 503 so the player can show an error
          return new Response(null, {
            status: 503,
            headers: { "Content-Type": "audio/ogg" },
          });
        }
      })()
    );
    return;
  }

  // ── Everything else: let the browser handle it (no SW interception) ──
  // This is critical for fast client-side navigation — intercepting Next.js
  // RSC payload fetches adds overhead to every <Link> click.
});

// ─── Message handler ───
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
  if (event.data && event.data.type === "GET_VERSION" && event.source) {
    event.source.postMessage({ type: "SW_VERSION", version: CACHE_VERSION });
  }

  // "Install app" — precache a route's HTML into PAGE_CACHE so it opens
  // offline. Keys match the navigate handler: pathname+search, uid-stamped.
  if (event.data?.type === "PRECACHE_ROUTES" && Array.isArray(event.data.urls)) {
    event.waitUntil((async () => {
      const pageCache = await cacheFor(PAGE_CACHE);
      const uid = await requestUid();
      for (const p of event.data.urls.slice(0, 30)) {
        try {
          const u = new URL(p, self.location.origin);
          if (u.origin !== self.location.origin) continue;
          const res = await fetch(u.href, { credentials: "same-origin" });
          if (!res.ok) continue;
          const body = await res.text();
          const headers = new Headers(res.headers);
          headers.set("x-waqt-cached-at", String(Date.now()));
          const b = buildFingerprint(res, body);
          if (b) headers.set("x-waqt-build", b);
          if (!headers.get("x-waqt-uid") && uid) headers.set("x-waqt-uid", uid);
          await pageCache.put(u.pathname + u.search, new Response(body, { status: res.status, statusText: res.statusText, headers }));
          await prefetchChunks(body).catch(() => {});
        } catch { /* offline — install stays, page caches on next visit */ }
      }
    })());
  }

  // "Uninstall app" — drop its cached pages so it stops holding space.
  if (event.data?.type === "EVICT_ROUTES" && Array.isArray(event.data.urls)) {
    event.waitUntil((async () => {
      const pageCache = await cacheFor(PAGE_CACHE);
      const rscCache = await cacheFor(RSC_CACHE);
      for (const p of event.data.urls.slice(0, 30)) {
        try {
          const u = new URL(p, self.location.origin);
          if (u.origin !== self.location.origin) continue;
          await pageCache.delete(u.pathname + u.search);
          await pageCache.delete(u.pathname);
          await rscCache.delete(u.pathname + u.search);
          await rscCache.delete(u.pathname);
        } catch { /* ignore */ }
      }
    })());
  }
  if (event.data && event.data.type === "SYNC_OUTBOX") {
    event.waitUntil(syncOutbox());
  }
  if (event.data && event.data.type === "GET_OUTBOX_COUNT") {
    event.waitUntil(broadcastOutboxCount());
  }
  if (event.data && event.data.type === "WARM_CACHE") {
    event.waitUntil(warmCache().catch(() => {}));
  }
  if (event.data && event.data.type === "GET_CACHED_PAGES") {
    // The "not cached" fallback page asks which routes actually have a page
    // copy so its links always land somewhere real.
    event.waitUntil((async () => {
      try {
        const cache = await cacheFor(PAGE_CACHE);
        const uid = await requestUid();
        const keys = await cache.keys();
        const pages = [];
        for (const req of keys) {
          const u = new URL(req.url);
          if (!u.pathname.startsWith("/api/")) {
            const hit = await matchStampedPage(cache, u.pathname + u.search, uid);
            if (hit && !pages.includes(u.pathname)) pages.push(u.pathname);
          }
        }
        event.source?.postMessage({ type: "CACHED_PAGES", pages });
      } catch { event.source?.postMessage({ type: "CACHED_PAGES", pages: [] }); }
    })());
  }
  if (event.data && event.data.type === "CLEAR_API_CACHE") {
    // Clear API cache to prevent cross-user data leakage
    event.waitUntil(caches.delete(API_CACHE).then(() => openCaches.delete(API_CACHE)).catch(() => {}));
  }
  if (event.data && event.data.type === "INVALIDATE_API_PREFIX") {
    // Per-endpoint invalidation — delete only cache entries matching the prefix.
    // This avoids the global wipe that forces ALL cached API responses to be
    // re-downloaded on the next view. e.g. after an event write, only /api/events
    // entries are deleted, not /api/prayer-times, /api/homework, /api/talks, etc.
    const prefix = event.data.prefix || "";
    event.waitUntil(
      (async () => {
        const cache = await cacheFor(API_CACHE);
        const keys = await cache.keys();
        const toDelete = keys.filter((key) => {
          try {
            const u = new URL(key.url);
            return u.pathname.startsWith(prefix);
          } catch {
            return false;
          }
        });
        await Promise.all(toDelete.map((key) => cache.delete(key)));
      })()
    );
  }
  if (event.data && event.data.type === "FORCE_OFFLINE") {
    forcedOffline = event.data.on === true;
    // Coming back online — flush queued writes now rather than waiting
    // for the next background-sync or natural request to trigger it.
    if (!forcedOffline) event.waitUntil(syncOutbox().catch(() => {}));
    return;
  }
  if (event.data && event.data.type === "SET_DATA_SAVER") {
    // Latch only — clients without connection hints report nothing rather
    // than "off", so a false would wrongly clear a header-detected flag.
    if (event.data.on === true) {
      event.waitUntil((async () => {
        cachedDataSaver = true;
        dataSaverLoaded = true;
        await setMeta("dataSaver", true).catch(() => {});
      })());
    }
    return;
  }

  if (event.data && event.data.type === "SET_SESSION") {
    // Client posts the signed-in uid + a session flag (cookies are unreadable
    // in a SW). Persisted so stamp-matching + the API cache gate survive
    // service-worker restarts.
    const uid = typeof event.data.uid === "string" ? event.data.uid : null;
    event.waitUntil(
      (async () => {
        cachedUid = uid;
        cachedSession = !!uid;
        uidLoaded = true;
        sessionLoaded = true;
        // Persist unconditionally — a null post means the session is gone
        // (expired/logout race), and leaving a stale uid in meta would let a
        // restarted SW stamp-match the departed account's cached pages.
        await setMeta("uid", uid).catch(() => {});
        await setMeta("hasSession", !!uid).catch(() => {});
        if (uid) {
          // Distinct-account history (capped) — matchStampedPage uses it to
          // decide whether an unverifiable uid can still safely serve a
          // stamped page (only when this device has ever seen one account).
          try {
            const hist = await getMeta("uidHistory");
            const list = Array.isArray(hist) ? hist.filter((u) => typeof u === "string") : [];
            if (!list.includes(uid)) {
              list.push(uid);
              await setMeta("uidHistory", list.slice(-5)).catch(() => {});
            }
          } catch { /* history is best-effort */ }
        }
      })().catch(() => {})
    );
  }
  if (event.data && event.data.type === "CLEAR_USER_CACHE") {
    // Clear user-specific caches on logout (keep STATIC_CACHE — shared assets)
    // Note: AUDIO_CACHE is kept — offline talks are shared content, not user-specific
    cachedUid = null;
    cachedSession = false;
    event.waitUntil(
      Promise.all([
        caches.delete(API_CACHE).then(() => openCaches.delete(API_CACHE)).catch(() => {}),
        caches.delete(PAGE_CACHE).then(() => openCaches.delete(PAGE_CACHE)).catch(() => {}),
        caches.delete(RSC_CACHE).then(() => openCaches.delete(RSC_CACHE)).catch(() => {}),
        caches.delete(RUNTIME_CACHE).then(() => openCaches.delete(RUNTIME_CACHE)).catch(() => {}),
        setMeta("uid", null).catch(() => {}),
        setMeta("hasSession", false).catch(() => {}),
        setMeta("dataSaver", false).catch(() => {}),
        // Queued offline writes belong to the departing account — they must
        // not replay under the next login on this device.
        (async () => {
          const db = await openDB();
          const tx = db.transaction(OUTBOX_STORE, "readwrite");
          tx.objectStore(OUTBOX_STORE).clear();
          await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = reject;
          });
        })().catch(() => {}),
      ])
    );
  }
  if (event.data && event.data.type === "REMOVE_OUTBOX_ITEM") {
    // Remove a single queued write — e.g. the user deletes an event that was
    // created offline and hasn't synced yet. Matching is by tempId (queued
    // items carry it) or by exact url+method for member-path writes.
    event.waitUntil(
      (async () => {
        const { tempId, url: targetUrl, method: targetMethod } = event.data;
        const outbox = await getOutbox();
        for (const item of outbox) {
          if (tempId && item.tempId === tempId) {
            await removeFromOutbox(item.id);
            // Also remove dependent writes targeting the temp entity —
            // most PATCH/DELETE carry it in the url path, but collection
            // routes like /api/blocks pass it in the body instead.
            for (const dep of outbox) {
              if (dep.id !== item.id && (
                (typeof dep.url === "string" && dep.url.includes(tempId)) ||
                (dep.body && dep.body.id === tempId)
              )) {
                await removeFromOutbox(dep.id);
              }
            }
          } else if (targetUrl && item.url === targetUrl && item.method === targetMethod) {
            await removeFromOutbox(item.id);
          }
        }
        await broadcastOutboxCount();
      })().catch(() => {})
    );
  }
  if (event.data && event.data.type === "CLEAR_OUTBOX") {
    // Clear ONLY the offline outbox. User-scoped caches are handled by
    // CLEAR_USER_CACHE — deleting every cache here would wipe the static
    // app shell (breaking offline boot) and downloaded talk audio.
    event.waitUntil(
      (async () => {
        try {
          const db = await openDB();
          const tx = db.transaction(OUTBOX_STORE, "readwrite");
          tx.objectStore(OUTBOX_STORE).clear();
          await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onerror = reject;
          });
          await broadcastOutboxCount();
        } catch {
          // non-critical
        }
      })()
    );
  }
});

function safeNotificationUrl(value) {
  try {
    const url = new URL(value || "/", self.location.origin);
    return url.origin === self.location.origin ? url.href : "/";
  } catch {
    return "/";
  }
}

// ─── Push notifications ───
self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      try {
        data = { body: event.data.text() };
      } catch {
        data = {};
      }
    }
  }
  if (!data || typeof data !== "object") data = {};

  const silent = data.silent === true;
  const tag = typeof data.tag === "string" && data.tag ? data.tag : "waqt-notification";
  // Senders place the deep-link at either `url` (top level) or `data.url` —
  // support both so taps always land on the right screen.
  const targetUrl = safeNotificationUrl(data.url ?? (data.data && data.data.url));

  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: data.icon || "/icon-192.png",
    // Status-bar badge is alpha-masked by Android — an opaque tile icon shows
    // as a white blob. icon-badge.png is transparent with the 5-band glyph.
    badge: data.badge || "/icon-badge.png",
    data: { ...(data.data && typeof data.data === "object" ? data.data : {}), url: targetUrl },
    tag,
    requireInteraction: data.requireInteraction === true,
    renotify: data.renotify === true && !!tag,
  };

  // vibrate and silent are mutually exclusive — silent wins
  if (silent) {
    options.silent = true;
  } else if (data.vibrate) {
    options.vibrate = data.vibrate;
  } else {
    // default prayer vibration pattern
    options.vibrate = [200, 100, 200];
  }

  // `sound` is in the spec but unsupported by major browsers today;
  // keep it harmless so future browsers can use it
  if (data.sound) options.sound = data.sound;

  // A push that ends without a visible notification makes Chrome show its own
  // generic "updated in the background" notification — blue Chrome icon with
  // an Unsubscribe action. Guarantee a branded notification twice: retry with
  // a minimal payload if the full options object throws.
  const title = typeof data.title === "string" && data.title.trim() ? data.title : "Waqt";
  // Wake open windows — the OS notification may be suppressed (focus mode,
  // already-in-app) and the inbox polls every 60s. A nudge lets the bell,
  // toasts and invite cards refresh the instant the push lands.
  const wakeClients = self.clients
    .matchAll({ type: "window" })
    .then((ws) => ws.forEach((w) => w.postMessage({ type: "waqt:push-received" })))
    .catch(() => {});
  event.waitUntil(
    Promise.all([
      wakeClients,
      self.registration.showNotification(title, options).catch(() =>
        self.registration.showNotification("Waqt", {
          body: options.body,
          icon: "/icon-192.png",
          badge: "/icon-badge.png",
          data: { url: "/" },
          tag,
        }).catch(() => {})
      ),
    ])
  );
});

// ─── Notification click ───
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetUrl = safeNotificationUrl(event.notification.data?.url);

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      // Focus any existing app window and navigate it
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus().then((c) => {
            if ("navigate" in c) return c.navigate(targetUrl);
            return c;
          });
        }
      }
      // Open new window if none exist
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
