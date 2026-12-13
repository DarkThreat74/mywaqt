import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";
import { isColourMode, isPlatformChoice, isSkin, isTextFont, isUiSize } from "@/lib/appearance";

export const dynamic = "force-dynamic";

const THEMES = new Set(["light", "dark", "system"]);

// GET /api/settings/prefs — roaming UI preferences (theme, knowledge cards)
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const [row] = await db
    .select({ uiPrefs: schema.users.uiPrefs })
    .from(schema.users)
    .where(eq(schema.users.id, session.userId))
    .limit(1);

  return NextResponse.json({ prefs: row?.uiPrefs ?? {} });
}

// PUT+PATCH /api/settings/prefs — merge patch into ui_prefs. Unknown keys dropped.
async function updatePrefs(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const ip = getClientIp(request.headers);
  if (!checkRateLimit("settings-prefs", ip, 60, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const b = body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (typeof b.theme === "string" && THEMES.has(b.theme)) patch.theme = b.theme;
  if (typeof b.funfactDisabled === "boolean") patch.funfactDisabled = b.funfactDisabled;
  if (isSkin(b.skin)) patch.skin = b.skin;
  if (isPlatformChoice(b.plat)) patch.plat = b.plat;
  if (typeof b.drawn === "boolean") patch.drawn = b.drawn;
  if (isTextFont(b.font)) patch.font = b.font;
  if (isUiSize(b.size)) patch.size = b.size;
  if (isColourMode(b.colour)) patch.colour = b.colour;
  if (typeof b.calm === "boolean") patch.calm = b.calm;
  if (Array.isArray(b.appLayout) && b.appLayout.length <= 100) {
    patch.appLayout = b.appLayout;
  }
  // Fitness profile — canonical metric values; display units stored too.
  const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && v >= lo && v <= hi ? v : undefined);
  const bw = num(b.bodyWeightKg, 20, 500); if (bw !== undefined) patch.bodyWeightKg = bw;
  const ht = num(b.heightCm, 80, 280); if (ht !== undefined) patch.heightCm = ht;
  const bf = num(b.bodyfatPct, 2, 70); if (bf !== undefined) patch.bodyfatPct = bf;
  if (b.bodyfatPct === null) patch.bodyfatPct = null;
  if (typeof b.weightUpdatedAt === "string" && !Number.isNaN(Date.parse(b.weightUpdatedAt))) patch.weightUpdatedAt = b.weightUpdatedAt;
  if (b.unitWeight === "kg" || b.unitWeight === "lb") patch.unitWeight = b.unitWeight;
  if (b.unitHeight === "cm" || b.unitHeight === "ft") patch.unitHeight = b.unitHeight;
  if (b.sex === "m" || b.sex === "f") patch.sex = b.sex;
  // Peak-physique target: chosen archetype + per-muscle emphasis overrides.
  const pt = b.physiqueTarget;
  if (pt && typeof pt === "object") {
    const t = pt as { archetype?: unknown; goals?: unknown; emphasis?: unknown; updatedAt?: unknown };
    const validGoals = Array.isArray(t.goals)
      ? t.goals.filter((g): g is string => typeof g === "string" && g.length <= 30).slice(0, 3)
      : null;
    if (validGoals?.length) {
      const emphasis: Record<string, number> = {};
      if (t.emphasis && typeof t.emphasis === "object") {
        for (const [k, v] of Object.entries(t.emphasis as Record<string, unknown>)) {
          if (typeof v === "number" && v >= 0.5 && v <= 2 && k.length <= 30) emphasis[k] = Math.round(v * 100) / 100;
        }
      }
      // Questionnaire fields: experience level sets progression rates, weekly
      // frequency anchors feasibility, focus parts concentrate emphasis.
      const tt = t as { experience?: unknown; sessionsPerWeek?: unknown; focus?: unknown; nutrition?: unknown; protein?: unknown; returning?: unknown };
      const experience = typeof tt.experience === "string" && tt.experience.length <= 20 ? tt.experience : undefined;
      const sessionsPerWeek = typeof tt.sessionsPerWeek === "number" && tt.sessionsPerWeek >= 1 && tt.sessionsPerWeek <= 7
        ? Math.round(tt.sessionsPerWeek) : undefined;
      const focus = Array.isArray(tt.focus)
        ? tt.focus.filter((f): f is string => typeof f === "string" && f.length <= 20).slice(0, 3) : undefined;
      const nutrition = typeof tt.nutrition === "string" && tt.nutrition.length <= 20 ? tt.nutrition : undefined;
      const protein = typeof tt.protein === "string" && tt.protein.length <= 20 ? tt.protein : undefined;
      const returning = tt.returning === true ? true : undefined;
      const tt2 = tt as { wristCm?: unknown; ankleCm?: unknown };
      const wristCm = typeof tt2.wristCm === "number" && tt2.wristCm >= 10 && tt2.wristCm <= 30 ? Math.round(tt2.wristCm * 10) / 10 : undefined;
      const ankleCm = typeof tt2.ankleCm === "number" && tt2.ankleCm >= 15 && tt2.ankleCm <= 40 ? Math.round(tt2.ankleCm * 10) / 10 : undefined;
      patch.physiqueTarget = { goals: validGoals, emphasis, experience, sessionsPerWeek, focus, nutrition, protein, returning, wristCm, ankleCm, updatedAt: new Date().toISOString() };
    } else if (typeof t.archetype === "string" && t.archetype.length <= 40) {
      const emphasis: Record<string, number> = {};
      if (t.emphasis && typeof t.emphasis === "object") {
        for (const [k, v] of Object.entries(t.emphasis as Record<string, unknown>)) {
          if (typeof v === "number" && v >= 0.5 && v <= 2 && k.length <= 30) emphasis[k] = Math.round(v * 100) / 100;
        }
      }
      patch.physiqueTarget = { archetype: t.archetype, emphasis, updatedAt: new Date().toISOString() };
    }
  }
  const qp = b.quranPosition;
  if (qp && typeof qp === "object") {
    const q = qp as { surah?: unknown; ayah?: unknown; w?: unknown };
    const w = typeof q.w === "number" && q.w >= 1 && q.w <= 400 ? Math.floor(q.w) : undefined;
    if (typeof q.surah === "number" && typeof q.ayah === "number" && q.surah >= 1 && q.surah <= 114 && q.ayah >= 1 && q.ayah <= 286) {
      patch.quranPosition = { surah: q.surah, ayah: q.ayah, ...(w !== undefined ? { w } : {}), updatedAt: new Date().toISOString() };
    }
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  const [row] = await db
    .select({ uiPrefs: schema.users.uiPrefs })
    .from(schema.users)
    .where(eq(schema.users.id, session.userId))
    .limit(1);

  const prefs = { ...(row?.uiPrefs ?? {}), ...patch };
  await db.update(schema.users).set({ uiPrefs: prefs }).where(eq(schema.users.id, session.userId));
  // Keep a dated measurement history for time-correct strength/BMI analysis;
  // the roaming preference remains the current display value.
  if (bw !== undefined) {
    await db.insert(schema.bodyMetrics).values({
      userId: session.userId,
      weightKg: String(bw),
      bodyfatPct: bf !== undefined ? String(bf) : null,
    });
  }

  return NextResponse.json({ ok: true, prefs });
}

export const PUT = updatePrefs;
export const PATCH = updatePrefs;
