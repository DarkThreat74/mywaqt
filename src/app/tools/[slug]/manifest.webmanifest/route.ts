import { NextResponse } from "next/server";
import { getTool } from "@/lib/tools/registry";

// Per-tool PWA manifest — /tools/<slug>/manifest.webmanifest. Each tool
// installs as its own app: own name, icon, start_url and scope, so the
// home-screen icon opens straight into the tool, not the whole site.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const tool = getTool(slug);
  if (!tool) return NextResponse.json({ error: "unknown tool" }, { status: 404 });

  const base = `/tools/${tool.slug}`;
  return NextResponse.json(
    {
      id: base,
      name: `${tool.name} — Waqt Tools`,
      short_name: tool.name,
      description: tool.tagline,
      start_url: `${base}?installed=1`,
      scope: `${base}`,
      display: "standalone",
      orientation: "portrait",
      background_color: "#f6f1e6",
      theme_color: "#1a1815",
      categories: ["education", "lifestyle", "religion"],
      icons: [192, 512].flatMap((s) => [
        { src: `${base}/icon-${s}.png`, sizes: `${s}x${s}`, type: "image/png", purpose: "any" },
        { src: `${base}/icon-maskable-${s}.png`, sizes: `${s}x${s}`, type: "image/png", purpose: "maskable" },
      ]),
    },
    {
      headers: {
        "Content-Type": "application/manifest+json",
        "Cache-Control": "public, max-age=86400",
      },
    },
  );
}
