/** Client-side image compression.
 *  WebP is ~30% smaller than JPEG at equal visual quality, so we can keep a
 *  much larger resolution for roughly the same payload. If a browser can't
 *  encode WebP, canvas.toDataURL silently returns PNG — detected and retried
 *  as JPEG. EXIF orientation is honored where the platform supports it. */
// HEIC/HEIF can't be decoded by <img>, createImageBitmap, or canvas in most
// WebViews — transcode to JPEG first. heic2any is ~1.5MB of wasm, so it's a
// lazy dynamic import that only loads when a HEIC file actually arrives.
export async function toDecodable(file: Blob): Promise<Blob> {
  const name = (file instanceof File ? file.name : "").toLowerCase();
  const isHeic = /hei[cf]/.test(file.type) || /\.hei[cf]$/.test(name);
  if (!isHeic) return file;
  const { default: heic2any } = await import("heic2any");
  const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
  return Array.isArray(out) ? out[0] : out;
}

export async function compressImage(
  file: Blob,
  maxDim = 1024,
  quality = 0.82,
): Promise<{ data: string; mime: string; dataUrl: string }> {
  file = await toDecodable(file);
  // Some WebViews decode via <img> but throw in createImageBitmap — fall back
  // so those photos still compress instead of dying silently.
  let src: CanvasImageSource;
  let w: number, h: number, close: () => void;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    src = bmp; w = bmp.width; h = bmp.height; close = () => bmp.close();
  } catch {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const el = new Image();
      const url = URL.createObjectURL(file);
      el.onload = () => { URL.revokeObjectURL(url); res(el); };
      el.onerror = () => { URL.revokeObjectURL(url); rej(new Error("undecodable image")); };
      el.src = url;
    });
    src = img; w = img.naturalWidth; h = img.naturalHeight; close = () => {};
  }
  const scale = Math.min(1, maxDim / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext("2d")!.drawImage(src, 0, 0, canvas.width, canvas.height);
  close();
  let dataUrl = canvas.toDataURL("image/webp", quality);
  let mime = "image/webp";
  if (!dataUrl.startsWith("data:image/webp")) {
    dataUrl = canvas.toDataURL("image/jpeg", quality);
    mime = "image/jpeg";
  }
  return { data: dataUrl.split(",")[1], mime, dataUrl };
}
