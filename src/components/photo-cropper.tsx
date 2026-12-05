"use client";

import { useEffect, useRef, useState } from "react";
import { Check, X, Minus, Plus } from "lucide-react";
import { toDecodable } from "@/lib/image";

/**
 * Circle cropper — Android-Messages style. The photo sits draggable under a
 * dimmed overlay; only the circle stays lit. Drag to pan, pinch or use the
 * slider to zoom, then Done exports the visible circle as a square WebP.
 */
export default function PhotoCropper({
  file,
  size = 384,
  quality = 0.85,
  onDone,
  onCancel,
}: {
  file: Blob;
  size?: number;
  quality?: number;
  onDone: (r: { data: string; mime: string; dataUrl: string }) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  // HEIC/HEIF decodes nowhere in a WebView — transcode to JPEG up front so
  // those photos crop like any other. The decoder lazy-loads only for HEIC.
  const [srcFile, setSrcFile] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true, obj: string | null = null;
    toDecodable(file)
      .then((b) => {
        if (!live) return;
        obj = URL.createObjectURL(b);
        setSrcFile(b);
        setUrl(obj);
      })
      .catch(() => { if (live) setError("This photo format can't be opened — try a JPG or PNG."); });
    return () => { live = false; if (obj) URL.revokeObjectURL(obj); };
  }, [file]);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [scale, setScale] = useState(1); // display px per natural px
  const [minScale, setMinScale] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 }); // display-px offset from center
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef(onCancel);
  useEffect(() => { cancelRef.current = onCancel; }, [onCancel]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelRef.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const boxRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; scale: number } | null>(null);
  const BOX = 280;

  const imgRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) return;
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setDims({ w: img.naturalWidth, h: img.naturalHeight });
      setMinScale(BOX / Math.min(img.naturalWidth, img.naturalHeight));
      setScale(BOX / Math.min(img.naturalWidth, img.naturalHeight));
    };
    // Undecodable formats used to sit silent — no dims, Done disabled, no
    // explanation.
    img.onerror = () => setError("This photo format can't be opened — try a JPG or PNG.");
    img.src = url;
  }, [url]);

  const clamp = (o: { x: number; y: number }, s: number) => {
    if (!dims) return o;
    const mx = Math.max(0, (dims.w * s - BOX) / 2);
    const my = Math.max(0, (dims.h * s - BOX) / 2);
    return { x: Math.min(mx, Math.max(-mx, o.x)), y: Math.min(my, Math.max(-my, o.y)) };
  };

  const zoomTo = (s: number) => {
    const ns = Math.min(minScale * 5, Math.max(minScale, s));
    setScale(ns);
    setOff((o) => clamp(o, ns));
  };

  function onPointerDown(e: React.PointerEvent) {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), scale };
    }
  }
  function onPointerMove(e: React.PointerEvent) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !dims) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      zoomTo(pinch.current.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d));
      return;
    }
    setOff((o) => clamp({ x: o.x + e.clientX - prev.x, y: o.y + e.clientY - prev.y }, scale));
  }
  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  async function done() {
    if (!dims) return;
    setBusy(true);
    try {
      // createImageBitmap throws on some files the <img> preview decoded
      // fine — reuse that element instead of failing the export.
      let src: CanvasImageSource;
      let sw: number, sh: number, close = () => {};
      try {
        const bmp = await createImageBitmap(srcFile ?? file, { imageOrientation: "from-image" });
        src = bmp; sw = bmp.width; sh = bmp.height; close = () => bmp.close();
      } catch {
        if (!imgRef.current) throw new Error("decode failed");
        src = imgRef.current; sw = imgRef.current.naturalWidth; sh = imgRef.current.naturalHeight;
      }
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d")!;
      // The visible BOX×BOX square in display coords maps to a BOX/scale
      // square in the source image, centered on the panned point.
      const side = BOX / scale;
      const sx = sw / 2 - off.x / scale - side / 2;
      const sy = sh / 2 - off.y / scale - side / 2;
      ctx.drawImage(src, sx, sy, side, side, 0, 0, size, size);
      close();
      let dataUrl = canvas.toDataURL("image/webp", quality);
      let mime = "image/webp";
      if (!dataUrl.startsWith("data:image/webp")) {
        dataUrl = canvas.toDataURL("image/jpeg", quality);
        mime = "image/jpeg";
      }
      onDone({ data: dataUrl.split(",")[1], mime, dataUrl });
    } catch (err) {
      console.error("[PhotoCropper] export failed", err);
      setError("Could not process this image — try a different photo.");
      setBusy(false);
      return;
    }
    setBusy(false);
  }

  const w = dims ? dims.w * scale : 0;
  const h = dims ? dims.h * scale : 0;

  return (
    <div
      className="fixed inset-0 z-[140] flex flex-col items-center justify-center px-4"
      style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 88%, transparent)", animation: "drawer-app-in 0.18s ease-out" }}
      role="dialog"
      aria-modal="true"
      aria-label="Crop photo"
    >
      <p className="mb-4 text-sm font-semibold" style={{ color: "var(--color-paper)" }}>Move and zoom</p>

      {/* Crop window — the circle stays lit, everything outside dims */}
      <div className="relative">
        <div
          ref={boxRef}
          tabIndex={0}
          role="application"
          aria-label="Crop area — arrow keys move the photo"
          className="relative touch-none select-none overflow-hidden rounded-full"
          style={{ width: BOX, height: BOX, cursor: "grab" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={(e) => zoomTo(scale * (e.deltaY < 0 ? 1.08 : 0.92))}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 20 : 4;
            const d: Record<string, { x: number; y: number }> = {
              ArrowLeft: { x: step, y: 0 }, ArrowRight: { x: -step, y: 0 },
              ArrowUp: { x: 0, y: step }, ArrowDown: { x: 0, y: -step },
            };
            const m = d[e.key];
            if (m) { e.preventDefault(); setOff((o) => clamp({ x: o.x + m.x, y: o.y + m.y }, scale)); }
          }}
        >
          {url && dims && (
            // eslint-disable-next-line @next/next/no-img-element -- raw user file preview
            <img
              src={url}
              alt=""
              draggable={false}
              style={{
                position: "absolute",
                left: BOX / 2 + off.x - w / 2,
                top: BOX / 2 + off.y - h / 2,
                width: w,
                height: h,
                maxWidth: "none",
              }}
            />
          )}
        </div>
        {/* Dim mask — the ring of shadow outside the circle */}
        <div
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            boxShadow: "0 0 0 9999px color-mix(in oklab, var(--color-ink) 72%, transparent)",
            border: "1px solid color-mix(in oklab, var(--color-paper) 55%, transparent)",
          }}
        />
      </div>

      {/* Zoom slider */}
      <div className="mt-6 flex w-full max-w-xs items-center gap-3">
        <Minus className="h-4 w-4 shrink-0" style={{ color: "var(--color-paper)" }} />
        <input
          type="range"
          min={minScale}
          max={minScale * 5}
          step={minScale / 50}
          value={scale}
          onChange={(e) => zoomTo(parseFloat(e.target.value))}
          className="w-full accent-[var(--color-paper)]"
          aria-label="Zoom"
        />
        <Plus className="h-4 w-4 shrink-0" style={{ color: "var(--color-paper)" }} />
      </div>

      {error && <p role="alert" className="mt-3 text-xs" style={{ color: "var(--color-paper)" }}>{error}</p>}

      <div className="mt-6 flex gap-2">
        <button
          onClick={onCancel}
          className="flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold"
          style={{
            backgroundColor: "color-mix(in oklab, var(--color-paper) 42%, transparent)",
            color: "var(--color-paper)",
            border: "1px solid color-mix(in oklab, var(--color-paper) 60%, transparent)",
          }}
        >
          <X className="h-4 w-4" /> Cancel
        </button>
        <button
          onClick={done}
          disabled={busy || !dims}
          className="flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold disabled:opacity-50"
          style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
        >
          <Check className="h-4 w-4" /> {busy ? "Saving…" : "Done"}
        </button>
      </div>
    </div>
  );
}
