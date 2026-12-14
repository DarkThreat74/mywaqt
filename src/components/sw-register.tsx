"use client";

import { useEffect } from "react";
import { isNativeApp } from "@/lib/native-bridge";

// Must match CACHE_VERSION in public/sw.js — a mismatch makes the client
// unregister the worker and reload forever.
const EXPECTED_SW_VERSION = "waqt-v129";

/**
 * Registers the service worker and handles:
 * 1. Auto-reload on update (clears old caches, hard reloads)
 * 2. Offline event sync notifications (shows toast when events sync)
 * 3. Push notification subscription
 *
 * NOTE: Service worker is disabled inside the Capacitor native shell.
 * The SW caches stale assets inside the WebView and breaks app updates.
 * Native apps use native push (APNs/FCM) instead of web push.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    // Version the registration URL itself. A stale controlled page can keep
    // an old /sw.js registration alive even when its response changed; the
    // query key forces the browser to create/update the new worker script.
    const SW_BUILD = "129";
    // Skip SW registration inside native app — it caches stale assets in the WebView.
    // Also unregister any worker that ever got registered on this origin in the
    // WebView (earlier build, future WebView gaining SW support) — a lingering
    // controller would keep serving stale page caches forever.
    if (isNativeApp()) {
      try {
        void navigator.serviceWorker?.getRegistrations?.().then((regs) => {
          for (const r of regs) void r.unregister();
        });
      } catch { /* no serviceWorker API in WebView */ }
      return;
    }
    if (!("serviceWorker" in navigator)) return;

    // focus + visibilitychange usually fire together; one update check per
    // minute is enough and avoids duplicate /sw.js requests on every refocus.
    let lastWorkerRefresh = 0;
    const refreshWorker = () => {
      if (Date.now() - lastWorkerRefresh < 60_000) return;
      lastWorkerRefresh = Date.now();
      void navigator.serviceWorker.getRegistration().then((reg) => reg?.update()).catch(() => {});
    };

    // Register the service worker
    // updateViaCache: 'none' ensures the browser always fetches a fresh sw.js
    // from the network, never from the HTTP cache — critical for SW updates.
    navigator.serviceWorker
      .register(`/sw.js?build=${SW_BUILD}`, { scope: "/", updateViaCache: "none" })
      .then((registration) => {
        // Browsers may defer the normal 24-hour update check. Explicitly
        // update so cache-version changes (v103 → v105, etc.) activate after
        // deployment instead of waiting for browser heuristics.
        void registration.update().catch(() => {});
        registration.active?.postMessage({ type: "GET_VERSION" });
        window.addEventListener("focus", refreshWorker);
        document.addEventListener("visibilitychange", refreshWorker);
        // Listen for new SW updates
        registration.addEventListener("updatefound", () => {
          const newWorker = registration.installing;
          if (!newWorker) return;

          newWorker.addEventListener("statechange", () => {
            if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
              newWorker.postMessage({ type: "SKIP_WAITING" });
            }
          });
        });

        // Subscribe to push notifications if permission granted
        if ("PushManager" in window) {
          subscribeToPush(registration);
        }
      })
      .catch((err) => {
        console.warn("SW registration failed:", err);
      });

    // ── Handle controller change (new SW took control) ──
    // Only reload on actual updates, not first install.
    // On first install, skipWaiting + clients.claim fires controllerchange,
    // but the page was never controlled by an old SW, so no reload needed.
    let wasControlled = !!navigator.serviceWorker.controller;
    let didReload = false;
    const handleControllerChange = () => {
      // Guard: both controllerchange and the SW_UPDATED message can fire for
      // the same update — without this, two reloads race and the second can
      // interrupt hydration of the first.
      if (wasControlled && !didReload) {
        didReload = true;
        window.location.reload();
      }
      wasControlled = true;
    };

    navigator.serviceWorker.addEventListener("controllerchange", handleControllerChange);

    // ── Handle messages from SW ──
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data) return;

      switch (data.type) {
        case "SW_RELOAD":
          // The SW served a stale page then revalidated into a NEW build —
          // the running page's chunk URLs are dead (painted but dead buttons).
          // Reload into the fresh copy the SW just cached. Keyed by build so
          // the same deploy can only trigger one reload per tab — no loops.
          if (data.build && sessionStorage.getItem("waqt:sw-build") !== data.build) {
            sessionStorage.setItem("waqt:sw-build", data.build);
            window.location.reload();
          }
          break;
        case "SW_UPDATED":
          // SW_UPDATED is sent from activate — only reload if we had a previous SW
          if (navigator.serviceWorker.controller && wasControlled) {
            handleControllerChange();
          }
          break;
        case "SW_VERSION":
          // A stale active worker can survive ordinary reloads. If it reports
          // an older build, remove that registration and reload into the
          // network page so the versioned registration can claim the origin.
          // One-shot per session: if the mismatch persists after the reload
          // (version constants out of sync), keep running rather than
          // unregister+reload forever.
          if (data.version && data.version !== EXPECTED_SW_VERSION &&
              sessionStorage.getItem("waqt:sw-version-reset") !== data.version) {
            sessionStorage.setItem("waqt:sw-version-reset", data.version);
            void navigator.serviceWorker.getRegistration().then(async (reg) => {
              if (!reg) return;
              await reg.unregister();
              window.location.reload();
            }).catch(() => {});
          }
          break;
        case "EVENT_QUEUED_OFFLINE":
          showOfflineToast("Saved offline — will sync when you're back online.");
          // Dispatch a window event so components can react (e.g. mark event as pending)
          window.dispatchEvent(new CustomEvent("waqt:offline-queued", { detail: data }));
          break;
        case "EVENT_SYNCED":
          showOfflineToast(`${data.count || 1} item${(data.count || 1) > 1 ? "s" : ""} synced to server.`);
          // Dispatch a window event so components can refetch fresh data
          window.dispatchEvent(new CustomEvent("waqt:events-synced", { detail: data }));
          break;
        case "EVENT_SYNC_FAILED":
          showOfflineToast("Some offline changes could not be synced.");
          window.dispatchEvent(new CustomEvent("waqt:sync-failed", { detail: data }));
          break;
      }
    };

    navigator.serviceWorker.addEventListener("message", handleMessage);

    // ── Check for updates every 6 hours (was 5 min — too aggressive at 100k scale) ──
    // The browser also checks for SW updates on navigation by default.
    const interval = setInterval(() => {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg) reg.update();
      });
    }, 6 * 60 * 60_000);

    // ── Ask the browser not to evict our offline data ──
    // Without persistence, iOS/Safari may wipe IndexedDB + Cache API under
    // storage pressure — destroying cached prayer logs and the write outbox.
    // Installed PWAs are usually granted this; harmless if denied.
    navigator.storage?.persist?.().catch(() => {});

    // ── Warm RSC payloads for launch routes ──
    // Next's own router cache can't serve force-dynamic pages — every tap pays
    // a full roundtrip unless the SW has the Flight payload. Firing a real
    // (non-prefetch) RSC request lets the SW store each response; first taps
    // become cache hits. Staggered to idle so hydration wins.
    const APP_ROUTES = [
      "/calendar/day", "/calendar/month", "/prayer", "/goals",
      "/quran", "/quran-tester", "/workout", "/settings",
      "/calendar/list", "/store", "/friends", "/messages",
      "/subscriptions", "/settings/misc", "/profile", "/guide",
    ];
    // Client warm stays on the launch routes; the SW warms the wider drawer
    // pages itself. Once an hour is plenty — SW caches persist across boots.
    const RSC_WARM_ROUTES = APP_ROUTES.slice(0, 8);
    const RSC_WARM_KEY = "waqt:rsc-warm";
    const warmRsc = () => {
      try {
        const last = Number(localStorage.getItem(RSC_WARM_KEY) || 0);
        if (Date.now() - last < 60 * 60 * 1000) return;
        localStorage.setItem(RSC_WARM_KEY, String(Date.now()));
      } catch { /* storage blocked — warm anyway */ }
      const idle = (cb: () => void) => {
        if (typeof requestIdleCallback === "function") {
          requestIdleCallback(cb, { timeout: 3000 });
        } else {
          setTimeout(cb, 800);
        }
      };
      let i = 0;
      const step = () => {
        if (i >= RSC_WARM_ROUTES.length) return;
        const href = RSC_WARM_ROUTES[i++];
        fetch(href, { headers: { RSC: "1", "Next-Url": location.pathname } })
          .catch(() => {})
          .finally(() => idle(step));
      };
      idle(step);
    };
    if (navigator.onLine) warmRsc();

    // ── On 'online' event, tell SW to sync outbox (don't warm cache — SW does it on activate) ──
    const handleOnline = () => {
      navigator.serviceWorker.controller?.postMessage({ type: "SYNC_OUTBOX" });
    };
    window.addEventListener("online", handleOnline);

    // ── iOS Safari fallback: Background Sync API is not supported ──
    // When the app becomes visible again, trigger a sync only (not warm cache).
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        navigator.serviceWorker.controller?.postMessage({ type: "SYNC_OUTBOX" });
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    // ── Also sync on initial load if online (catches cases where ──
    // the app was reopened while online but SW didn't fire sync)
    if (navigator.onLine) {
      navigator.serviceWorker.controller?.postMessage({ type: "SYNC_OUTBOX" });
    }

    // ── Auto-recover from stale-chunk failures after a deploy ──
    // A tab open across a deployment can request JS chunks that no longer
    // exist — without a reload the app sits on an error screen forever.
    // The guard is timestamped, not permanent: a burned flag used to
    // suppress the SECOND recovery forever, forcing manual double-reloads.
    // If the reloaded page still hits chunk errors >60s later, recover again.
    const isChunkError = (msg: unknown) =>
      typeof msg === "string" && /Loading chunk|ChunkLoadError|dynamically imported module/i.test(msg);
    const handleFatal = (event: ErrorEvent | PromiseRejectionEvent) => {
      const msg = "reason" in event ? event.reason?.message ?? String(event.reason) : event.message;
      if (!isChunkError(msg)) return;
      const last = Number(sessionStorage.getItem("waqt:chunk-reload") || 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem("waqt:chunk-reload", String(Date.now()));
      // A stale cached page references chunk URLs that no longer exist on
      // the deploy — reloading into it just re-serves the same dead page and
      // loops forever. Evict every app route's page+RSC copies (the SW can
      // also serve a fallback page cached under a different key) so reloads
      // fetch fresh HTML. Short delay lets the SW finish the deletes.
      try {
        navigator.serviceWorker.controller?.postMessage({
          type: "EVICT_ROUTES",
          urls: [...new Set([window.location.pathname + window.location.search, ...APP_ROUTES])],
        });
      } catch { /* no SW — reload straight through */ }
      setTimeout(() => window.location.reload(), 400);
    };
    window.addEventListener("error", handleFatal);
    window.addEventListener("unhandledrejection", handleFatal);
    // A failed stylesheet load is a resource error — no message string, so
    // isChunkError can't see it. Capture-phase listener catches it and uses
    // the same guarded reload; unstyled HTML should never stay on screen.
    const handleResourceError = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "LINK" && (target as HTMLLinkElement).rel === "stylesheet") {
        handleFatal({ message: "Loading chunk" } as ErrorEvent);
      }
    };
    window.addEventListener("error", handleResourceError, true);
    // Clean load → the flag's failure is over; let a future real failure recover.
    window.addEventListener("load", () => {
      sessionStorage.removeItem("waqt:chunk-reload");
    });

    return () => {
      clearInterval(interval);
      navigator.serviceWorker.removeEventListener("controllerchange", handleControllerChange);
      navigator.serviceWorker.removeEventListener("message", handleMessage);
      window.removeEventListener("focus", refreshWorker);
      document.removeEventListener("visibilitychange", refreshWorker);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("error", handleFatal);
      window.removeEventListener("unhandledrejection", handleFatal);
      window.removeEventListener("error", handleResourceError, true);
    };
  }, []);

  return null;
}

// ── Subscribe to push notifications ──
// Only subscribes if permission is ALREADY granted.
// Permission is requested from the Settings page (user gesture required).
async function subscribeToPush(registration: ServiceWorkerRegistration) {
  try {
    // Don't request permission here — that must come from a user gesture (Settings button)
    if (!("Notification" in window) || Notification.permission !== "granted") return;

    // Check if already subscribed
    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      // Only re-send to server if the subscription changed since last time.
      // Storing the last-sent endpoint in localStorage avoids a POST on every load.
      const lastSent = localStorage.getItem("waqt:push-endpoint");
      if (lastSent === existing.endpoint) return; // Already registered — skip
      await sendSubscriptionToServer(existing);
      localStorage.setItem("waqt:push-endpoint", existing.endpoint);
      return;
    }

    // Get VAPID public key from server
    const res = await fetch("/api/notifications/vapid-public-key");
    if (!res.ok) return;
    const { publicKey } = await res.json().catch(() => ({ publicKey: null }));
    if (!publicKey) return;

    // Subscribe
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    });

    await sendSubscriptionToServer(subscription);
    localStorage.setItem("waqt:push-endpoint", subscription.endpoint);
  } catch (err) {
    console.warn("Push subscription failed:", err);
  }
}

async function sendSubscriptionToServer(subscription: PushSubscription) {
  try {
    await fetch("/api/notifications/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(subscription),
    });
  } catch {
    // Will retry on next load
  }
}

// Convert VAPID key from base64url to Uint8Array
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// ── Show a small toast for offline/sync events ──
function showOfflineToast(message: string) {
  if (typeof document === "undefined") return;

  const existing = document.getElementById("waqt-toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.id = "waqt-toast";
  toast.textContent = message;
  toast.style.cssText = `
    position: fixed;
    bottom: 80px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--color-ink, #1a1815);
    color: var(--color-paper, #f5f0e8);
    padding: 12px 20px;
    border-radius: 999px;
    font-size: 13px;
    font-family: inherit;
    z-index: 9999;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    opacity: 0;
    transition: opacity 0.3s ease;
    max-width: 90vw;
    text-align: center;
  `;
  document.body.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
  });

  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}
