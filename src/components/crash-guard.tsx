"use client";

import { useEffect } from "react";
import { logError } from "@/lib/logError";

/**
 * Global crash net — error boundaries only catch render/lifecycle throws.
 * Rejected promises, event handlers and async callbacks escape them; this
 * logs those so they surface in the console instead of dying silently.
 */
export default function CrashGuard() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      logError(e.error ?? e.message, { via: "window.onerror", source: e.filename, line: e.lineno });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      logError(e.reason, { via: "unhandledrejection" });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
