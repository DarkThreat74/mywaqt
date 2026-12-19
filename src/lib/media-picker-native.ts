import { isNativeApp, getPlatform } from "@/lib/native-bridge";

interface MediaPickerHandle {
  pickImage(): Promise<{ data?: string; mime?: string }>;
}

let plugin: MediaPickerHandle | null = null;
let tried = false;

async function getPlugin(): Promise<MediaPickerHandle | null> {
  if (!isNativeApp() || getPlatform() !== "android") return null;
  if (plugin || tried) return plugin;
  tried = true;
  try {
    const { registerPlugin } = await import("@capacitor/core");
    plugin = registerPlugin<MediaPickerHandle>("MediaPicker");
  } catch {
    plugin = null;
  }
  return plugin;
}

function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Native photo pick for the APK — the WebView file-chooser mangles provider
 * URIs (Google Photos / Messages-saved images), so the plugin reads the URI
 * itself, honors EXIF rotation, and returns a clean JPEG. Returns a Blob on
 * success, null on cancel, and undefined-ish null when not in the Android
 * shell (callers fall back to <input type=file>).
 */
export async function pickImageNative(): Promise<Blob | null | undefined> {
  const p = await getPlugin();
  if (!p) return undefined;
  try {
    const r = await p.pickImage();
    if (!r?.data) return null;
    return b64ToBlob(r.data, r.mime || "image/jpeg");
  } catch {
    return null;
  }
}

/** True when the native picker exists — inside the Android Capacitor shell. */
export function mediaPickerNativeAvailable(): boolean {
  return isNativeApp() && getPlatform() === "android";
}
