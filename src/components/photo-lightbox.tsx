"use client";

import { useEffect, useRef, useState } from "react";
import { X, Download, Share2, Copy } from "lucide-react";

/**
 * Photo lightbox — tap a profile/friend/expense photo, it opens full-screen.
 * Tap the image again to toggle zoom. Actions underneath: Save to device
 * (native share sheet where supported) or Download.
 */
export default function PhotoLightbox({
  src,
  alt,
  onClose,
  saveLabel,
  dateLabel,
}: {
  src: string;
  alt: string;
  onClose: () => void;
  saveLabel?: string;
  dateLabel?: string;
}) {
  const [zoomed, setZoomed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onClose(); return; }
      // Minimal focus trap — Tab cycles through the dialog's controls.
      if (e.key !== "Tab" || !rootRef.current) return;
      const els = rootRef.current.querySelectorAll<HTMLElement>("button, [href], [tabindex]:not([tabindex='-1'])");
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [onClose]);

  async function toFile(): Promise<File | null> {
    try {
      const blob = await (await fetch(src)).blob();
      const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      return new File([blob], `photo.${ext}`, { type: blob.type || "image/jpeg" });
    } catch {
      return null;
    }
  }

  async function download() {
    const file = await toFile();
    if (!file) { setHint("Couldn't save — try again."); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(a.href);
    setHint("Saved to downloads.");
  }

  async function saveToDevice() {
    setBusy(true);
    setHint(null);
    try {
      const file = await toFile();
      if (file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch(() => {});
      } else {
        await download();
      }
    } finally {
      setBusy(false);
    }
  }

  // "Save to device" only where the native share sheet can actually stash an
  // image (mobile). Desktop Chrome exposes navigator.share too but it can't
  // save files — showing it there just dead-ends.
  const isMobile =
    typeof navigator !== "undefined" &&
    (/Android|iPhone|iPad/i.test(navigator.userAgent) ||
      (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches));

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[130] flex flex-col items-center justify-center"
      style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 92%, transparent)", animation: "drawer-app-in 0.18s ease-out" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
    >
      <button
        ref={closeRef}
        onClick={onClose}
        className="absolute right-4 top-4 flex items-center justify-center rounded-full"
        style={{ color: "var(--color-paper)", minHeight: 44, minWidth: 44, paddingTop: "env(safe-area-inset-top)" }}
        aria-label="Close photo"
      >
        <X className="h-6 w-6" />
      </button>

      <div
        className="max-h-[72dvh] max-w-[92vw] overflow-auto rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          onClick={() => setZoomed((z) => !z)}
          style={{
            display: "block",
            width: zoomed ? "180vw" : "min(92vw, 70dvh)",
            maxWidth: "none",
            transformOrigin: "center",
            cursor: zoomed ? "zoom-out" : "zoom-in",
          }}
        />
      </div>

      {dateLabel && (
        <p className="mt-3 text-xs" style={{ color: "color-mix(in oklab, var(--color-paper) 75%, transparent)" }} onClick={(e) => e.stopPropagation()}>{dateLabel}</p>
      )}
      <div className="mt-4 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <button
          onClick={async () => {
            try {
              const blob = await (await fetch(src)).blob();
              const png = blob.type === "image/png" ? blob : await new Promise<Blob | null>((resolve) => {
                const img = new Image();
                img.onload = () => {
                  const c = document.createElement("canvas");
                  c.width = img.naturalWidth; c.height = img.naturalHeight;
                  c.getContext("2d")?.drawImage(img, 0, 0);
                  c.toBlob((b) => resolve(b), "image/png");
                };
                img.onerror = () => resolve(null);
                img.src = URL.createObjectURL(blob);
              });
              if (!png) throw new Error("transcode");
              await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
              setHint("Copied.");
            } catch { setHint("Couldn't copy — try save instead."); }
          }}
          className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-paper) 20%, transparent)", color: "var(--color-paper)" }}
        >
          <Copy className="h-4 w-4" /> Copy
        </button>
        <button
          onClick={saveToDevice}
          disabled={busy}
          className="flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold disabled:opacity-50"
          style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
        >
          {isMobile ? <Share2 className="h-4 w-4" /> : <Download className="h-4 w-4" />}
          {busy ? "Saving…" : saveLabel ?? (isMobile ? "Save to device" : "Download")}
        </button>
      </div>
      {hint && <p role="status" className="mt-2 text-xs" style={{ color: "var(--color-paper)" }}>{hint}</p>}
    </div>
  );
}
