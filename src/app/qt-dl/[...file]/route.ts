import { NextResponse } from "next/server";
import { Readable } from "stream";
import { streamObject } from "@/lib/r2/client";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";

/**
 * Engine asset proxy. Two upstreams:
 * - quran-tester/<file> in our own R2 bucket (legacy v1 model/corpus)
 * - https://tilawa.dev/v3/<path> for the v3 model files + reference index
 *   (whitelisted prefixes only — this must never become an open proxy).
 * Mushaf pages/fonts fall back to the upstream mirror.
 * Streaming through our origin keeps the browser on connect-src 'self'.
 */

export const runtime = "nodejs";
export const maxDuration = 300;

const R2_ENGINE = new Set(["model.onnx", "corpus.json"]);
const TILAWA_V3 = "https://tilawa.dev/v3/";

// Only these trees proxy to tilawa.dev — the model files the SDK's registry
// points at, and the phoneme reference index it scores against.
const TILAWA_PREFIX = /^(models\/[a-z0-9-]+\/\d+\/[a-z0-9._-]+|reference\/[a-z0-9._-]+)$/i;

const MUSHAF_BASE = "https://raw.githubusercontent.com/zonetecde/mushaf-layout/v2";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ file: string[] }> },
) {
  // The model is ~68MB through this function — unauthenticated is correct
  // (public assets), but unbounded is not. Generous cap: mushaf warm pulls
  // hundreds of small files in a burst.
  if (!checkRateLimit("qt-dl", getClientIp(req.headers), 700, 60_000)) {
    return new NextResponse("rate limited", { status: 429 });
  }
  const { file } = await params;
  const path = file.join("/");

  if (R2_ENGINE.has(path)) {
    try {
      const { stream, contentType, contentLength } = await streamObject(`quran-tester/${path}`);
      return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
        headers: {
          "content-type": contentType ?? "application/octet-stream",
          ...(contentLength ? { "content-length": String(contentLength) } : {}),
          "cache-control": "no-store",
        },
      });
    } catch {
      return new NextResponse("engine asset unavailable", { status: 502 });
    }
  }

  let url: string | undefined;
  const page = path.match(/^page-(\d{3})\.json$/);
  const font = path.match(/^p(\d{3})\.woff2$/);
  if (page) url = `${MUSHAF_BASE}/mushaf/QPC2/${path}`;
  else if (font) url = `${MUSHAF_BASE}/fonts/QPC2/${path}`;
  else if (TILAWA_PREFIX.test(path)) url = `${TILAWA_V3}${path}`;
  if (!url) return new NextResponse("not found", { status: 404 });

  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    return new NextResponse(`upstream ${res.status}`, { status: 502 });
  }
  return new NextResponse(res.body, {
    headers: {
      "content-type": res.headers.get("content-type") ?? "application/octet-stream",
      ...(res.headers.get("content-length")
        ? { "content-length": res.headers.get("content-length")! }
        : {}),
      // no-store: this proxies the one-time engine download. An immutable
      // year-long cache made "reinstall" pull the 68MB from the HTTP cache
      // instantly — looking like the delete never happened. Cache Storage
      // (quran-tester-engine-v2) is the intended persistence layer.
      "cache-control": "no-store",
    },
  });
}
