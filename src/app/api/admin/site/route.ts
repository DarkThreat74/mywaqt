import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, AdminAuthError } from "@/lib/auth/admin";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { getSiteSkin, setSiteSkin } from "@/lib/app-settings";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";

// GET /api/admin/site — site-wide appearance settings
export async function GET(request: NextRequest) {
  try {
    await requireAdmin(request);
    return NextResponse.json({ siteSkin: await getSiteSkin() });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: err.status });
    }
    logError(err, { route: "admin/site/GET" });
    return NextResponse.json({ error: "Could not load settings." }, { status: 500 });
  }
}

// POST /api/admin/site { siteSkin: "classic" | "sketchbook" }
export async function POST(request: NextRequest) {
  try {
    await requireAdmin(request);
    if (!checkRateLimit("admin-site", getClientIp(request.headers), 20, 60 * 1000)) {
      return NextResponse.json({ error: "Too many requests." }, { status: 429 });
    }

    let body: { siteSkin?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    if (body.siteSkin !== "classic" && body.siteSkin !== "sketchbook") {
      return NextResponse.json({ error: "Invalid skin." }, { status: 400 });
    }

    await setSiteSkin(body.siteSkin);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AdminAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: err.status });
    }
    logError(err, { route: "admin/site/POST" });
    return NextResponse.json({ error: "Could not save." }, { status: 500 });
  }
}
