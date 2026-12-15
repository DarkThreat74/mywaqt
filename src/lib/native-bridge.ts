// ── Platform detection (synchronous, safe during SSR) ──
// Avoid importing @capacitor/core at the top level — it adds ~10KB to the
// initial bundle on every page including the marketing page. The Capacitor
// global is injected by the native shell; on web it's undefined.
// Plugin imports (haptics, share, etc.) still pull @capacitor/core lazily.

// Minimal type for the Capacitor global we read from window
interface CapacitorGlobal {
  isNativePlatform(): boolean;
  getPlatform(): string;
}

function getCapacitor(): CapacitorGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
}

export function isNativeApp(): boolean {
  const cap = getCapacitor();
  return !!cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform();
}

export function getPlatform(): "ios" | "android" | "web" {
  const cap = getCapacitor();
  if (!cap || typeof cap.getPlatform !== "function") return "web";
  return cap.getPlatform() as "ios" | "android" | "web";
}

/**
 * True on iOS/iPadOS — including iPadOS 13+ which sends a "Macintosh" UA
 * with touch support. Use instead of a bare /iPad|iPhone|iPod/ UA test.
 */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  if (getPlatform() === "ios") return true;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ desktop-mode UA: "Macintosh" + multi-touch
  return ua.includes("Macintosh") && (navigator.maxTouchPoints ?? 0) > 1;
}

// ── Haptics ──

export async function hapticImpact(
  style: "light" | "medium" | "heavy" = "light",
): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { Haptics, ImpactStyle } = await import("@capacitor/haptics");
    const styleMap = {
      light: ImpactStyle.Light,
      medium: ImpactStyle.Medium,
      heavy: ImpactStyle.Heavy,
    };
    await Haptics.impact({ style: styleMap[style] });
  } catch {
    /* no-op */
  }
}

export async function hapticNotification(
  type: "success" | "warning" | "error",
): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { Haptics, NotificationType } = await import("@capacitor/haptics");
    const typeMap = {
      success: NotificationType.Success,
      warning: NotificationType.Warning,
      error: NotificationType.Error,
    };
    await Haptics.notification({ type: typeMap[type] });
  } catch {
    /* no-op */
  }
}

// ── Share ──

export async function shareNative(opts: {
  title: string;
  text: string;
  url?: string;
}): Promise<boolean> {
  if (isNativeApp()) {
    try {
      const { Share } = await import("@capacitor/share");
      await Share.share({
        title: opts.title,
        text: opts.text,
        url: opts.url,
        dialogTitle: opts.title,
      });
      return true;
    } catch {
      return false;
    }
  }
  // Web fallback
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share(opts);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

// ── Biometric Auth ──

export async function checkBiometricAvailability(): Promise<{
  available: boolean;
  reason: string;
}> {
  if (!isNativeApp()) return { available: false, reason: "Not a native app" };
  try {
    const { BiometricAuth } = await import(
      "@aparajita/capacitor-biometric-auth"
    );
    const result = await BiometricAuth.checkBiometry();
    return {
      available: result.isAvailable ?? false,
      reason: result.biometryType ? "Available" : "Not available",
    };
  } catch {
    return { available: false, reason: "Plugin not available" };
  }
}

export async function biometricVerify(
  reason: string,
): Promise<{ verified: boolean; reason: string }> {
  if (!isNativeApp()) return { verified: true, reason: "Web mode" };
  try {
    const { BiometricAuth } = await import(
      "@aparajita/capacitor-biometric-auth"
    );
    await BiometricAuth.authenticate({
      reason,
      iosFallbackTitle: "Use Passcode",
      allowDeviceCredential: true,
    });
    return { verified: true, reason: "Success" };
  } catch {
    return { verified: false, reason: "Failed or cancelled" };
  }
}

// ── Push Notifications ──

/**
 * Is native push actually wired? PushNotifications.register() calls
 * FirebaseMessaging.getInstance() unconditionally — with no
 * google-services.json there's no default FirebaseApp, it throws, and the
 * Capacitor bridge rethrows it as a RuntimeException on a Handler thread:
 * process death, no JS catch possible. SalahShield.pushReady() checks
 * FirebaseApp.getApps() natively; call it BEFORE register() every time.
 */
async function isNativePushReady(): Promise<boolean> {
  try {
    const { registerPlugin } = await import("@capacitor/core");
    const Shield = registerPlugin<{ pushReady(): Promise<{ ready: boolean }> }>("SalahShield");
    const res = await Shield.pushReady();
    return !!res.ready;
  } catch {
    return false;
  }
}

export async function requestPushPermission(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    if (!(await isNativePushReady())) return false;
    // Devices without Google Play services / FCM can leave these calls
    // pending forever instead of rejecting — cap the whole flow.
    return await Promise.race([
      (async () => {
        const { PushNotifications } = await import(
          "@capacitor/push-notifications"
        );
        const result = await PushNotifications.requestPermissions();
        if (result.receive !== "granted") return false;
        await PushNotifications.register();
        return true;
      })(),
      new Promise<boolean>((r) => setTimeout(() => r(false), 15_000)),
    ]);
  } catch {
    return false;
  }
}

export async function getPushToken(): Promise<string | null> {
  if (!isNativeApp()) return null;
  try {
    const { PushNotifications } = await import(
      "@capacitor/push-notifications"
    );
    // The "registration" event from requestPushPermission()'s register()
    // has usually already fired by now — attach the listener first, then
    // call register() again: the plugin re-emits the (cached or fresh) token.
    return new Promise((resolve) => {
      let resolved = false;
      const done = (token: string | null) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timeout);
        void listener.then((l) => l.remove()).catch(() => {});
        resolve(token);
      };

      const listener = PushNotifications.addListener(
        "registration",
        (token: { value: string }) => done(token.value),
      );

      const timeout = setTimeout(() => done(null), 5000);
      // Re-register only once the listener is actually attached.
      void listener.then(() => PushNotifications.register()).catch(() => {});
    });
  } catch {
    return null;
  }
}

export async function onPushNotificationReceived(
  callback: (notification: { title?: string; body?: string; data?: Record<string, unknown> }) => void,
): Promise<(() => void) | null> {
  if (!isNativeApp()) return null;
  try {
    const { PushNotifications } = await import(
      "@capacitor/push-notifications"
    );
    const listener = await PushNotifications.addListener(
      "pushNotificationReceived",
      (notification) => {
        callback({
          title: notification.title,
          body: notification.body,
          data: notification.data,
        });
      },
    );
    return () => { void listener.remove(); };
  } catch {
    return null;
  }
}

/** Fires when the user taps a delivered push — carries the data payload. */
export async function onPushNotificationAction(
  callback: (data: Record<string, unknown>) => void,
): Promise<(() => void) | null> {
  if (!isNativeApp()) return null;
  try {
    const { PushNotifications } = await import(
      "@capacitor/push-notifications"
    );
    const listener = await PushNotifications.addListener(
      "pushNotificationActionPerformed",
      (event) => {
        const data = (event.notification?.data ?? {}) as Record<string, unknown>;
        callback(data);
      },
    );
    return () => { void listener.remove(); };
  } catch {
    return null;
  }
}

// ── App State (foreground/background) ──

export async function onAppStateChange(
  callback: (isActive: boolean) => void,
): Promise<() => void> {
  if (!isNativeApp()) return () => {};
  try {
    const { App } = await import("@capacitor/app");
    const listener = await App.addListener("appStateChange", (event: { isActive: boolean }) =>
      callback(event.isActive),
    );
    return () => { void listener.remove(); };
  } catch {
    return () => {};
  }
}

// ── Deep Links ──

export async function onDeepLink(
  callback: (url: string) => void,
): Promise<() => void> {
  if (!isNativeApp()) return () => {};
  try {
    const { App } = await import("@capacitor/app");
    const listener = await App.addListener("appUrlOpen", (event: { url: string }) =>
      callback(event.url),
    );
    return () => { void listener.remove(); };
  } catch {
    return () => {};
  }
}

// ── Status Bar ──

export async function setStatusBarStyle(
  style: "DARK" | "LIGHT" = "DARK",
): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    const styleMap = { DARK: Style.Dark, LIGHT: Style.Light };
    await StatusBar.setStyle({ style: styleMap[style] });
  } catch {
    /* no-op */
  }
}

// ── Splash Screen ──

export async function hideSplashScreen(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { SplashScreen } = await import("@capacitor/splash-screen");
    await SplashScreen.hide();
  } catch {
    /* no-op */
  }
}
