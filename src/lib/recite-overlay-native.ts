// Native background-listening bridge — keeps the Android foreground service
// + floating chip in sync with the web recitation session. On web/PWA every
// call is a no-op.
//
// Why native at all: on Android 12+ a backgrounded WebView loses mic
// capture; only a microphone-type FGS keeps the process alive. The chip
// (TYPE_APPLICATION_OVERLAY) mirrors "listening + current ayah" on top of
// whatever app the user switched to — so leaving Waqt mid-recitation is
// visible and one tap returns.
//
// Session.ts calls the three entry points; this module owns the plugin
// lookup, the quran.json snippet cache (for the chip's second line), and
// update throttling so a word_progress burst can't flood the binder.

import { isNativeApp, getPlatform } from "./native-bridge";

interface ReciteOverlayHandle {
  start(): Promise<{ started: boolean; overlay: boolean }>;
  update(o: { text?: string; sub?: string; state?: string }): Promise<unknown>;
  stop(): Promise<unknown>;
  hasOverlayPermission(): Promise<{ granted: boolean }>;
  requestOverlayPermission(): Promise<unknown>;
}

let plugin: ReciteOverlayHandle | null = null;
let tried = false;
let running = false;
let paused = false;
let locText = "";
let lastSub = "";
let lastState = "ok";
let lastPushAt = 0;

async function getPlugin(): Promise<ReciteOverlayHandle | null> {
  if (!isNativeApp() || getPlatform() !== "android") return null;
  if (plugin || tried) return plugin;
  tried = true;
  try {
    const { registerPlugin } = await import("@capacitor/core");
    plugin = registerPlugin<ReciteOverlayHandle>("ReciteOverlay");
  } catch {
    plugin = null;
  }
  return plugin;
}

let quranP: Promise<Map<string, string>> | null = null;
function loadQuran(): Promise<Map<string, string>> {
  quranP ??= fetch("/data/quran.json")
    .then((r) => r.json())
    .then((surs: { s: number; verses: [number, string, string][] }[]) => {
      const m = new Map<string, string>();
      for (const su of surs) for (const v of su.verses) m.set(`${su.s}:${v[0]}`, v[1]);
      return m;
    });
  return quranP;
}

/** Called when the session transitions to listening/warming (tap gesture
 *  context — FGS start requires foreground). */
export async function reciteOverlayStart(): Promise<boolean | undefined> {
  const p = await getPlugin();
  if (!p) return undefined;
  try {
    const r = await p.start();
    running = true;
    paused = false;
    locText = "Listening — recite anywhere";
    lastSub = "";
    lastState = "ok";
    push(true);
    return r.overlay;
  } catch {
    return undefined; /* overlay is decoration — never block the session */
  }
}

/** Session ended — kill the service and the chip. */
export async function reciteOverlayStop(): Promise<void> {
  running = false;
  const p = await getPlugin();
  if (!p) return;
  try { await p.stop(); } catch {}
}

/** Cursor moved — refresh the chip's "s:a" + snippet. Throttled: word
 *  progress fires per word; the binder doesn't need every one. */
export function reciteOverlayLoc(s: number, a: number): void {
  if (!running) return;
  locText = `Listening — ${s}:${a}`;
  if (!paused) lastState = "ok";
  void loadQuran()
    .then((m) => {
      const t = m.get(`${s}:${a}`);
      lastSub = t ? t.split(/\s+/).slice(0, 7).join(" ") + " …" : "";
      push();
    })
    .catch(() => { lastSub = ""; push(); });
}

/** A flag opened while backgrounded — flip the chip red until resolved. */
export function reciteOverlayAlert(): void {
  if (!running) return;
  lastState = "alert";
  push(true);
}

export function reciteOverlayPaused(isPaused: boolean): void {
  if (!running) return;
  paused = isPaused;
  lastState = isPaused ? "paused" : "ok";
  push(true);
}

function push(force = false): void {
  const now = Date.now();
  if (!force && now - lastPushAt < 900) return;
  lastPushAt = now;
  void getPlugin().then((p) => {
    if (!p) return;
    p.update({ text: paused ? "Paused" : locText, sub: paused ? "" : lastSub, state: lastState }).catch(() => {});
  });
}

/** Overlay permission flow for the settings UI. */
export async function reciteOverlayPermission(): Promise<{ available: boolean; granted: boolean }> {
  const p = await getPlugin();
  if (!p) return { available: false, granted: false };
  try {
    const r = await p.hasOverlayPermission();
    return { available: true, granted: r.granted };
  } catch {
    return { available: false, granted: false };
  }
}

export async function requestReciteOverlayPermission(): Promise<void> {
  const p = await getPlugin();
  if (!p) return;
  try { await p.requestOverlayPermission(); } catch {}
}
