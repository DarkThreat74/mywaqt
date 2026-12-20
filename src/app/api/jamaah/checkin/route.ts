import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getClientIp, checkRateLimit } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

/**
 * POST { prayerName, lat, lng } — "I prayed this salah at a masjid."
 *
 * Verified = within MASJID_RADIUS_M of a masjid in the registry AND the user
 * is still inside the prayer's window (before makruh — fajr until sunrise,
 * others until the next prayer begins, isha until the day ends).
 * Within radius but outside the window logs unverified — shown honestly.
 */

const MASJID_RADIUS_M = 400;
const PRAYERS = new Set(["fajr", "dhuhr", "asr", "maghrib", "isha"]);
// Window-end column per prayer in prayer_times_cache.
const WINDOW_END: Record<string, "sunrise" | "asr" | "maghrib" | "isha" | null> = {
  fajr: "sunrise", dhuhr: "asr", asr: "maghrib", maghrib: "isha", isha: null,
};

function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("jamaah-checkin", getClientIp(request.headers), 30, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const { prayerName, lat, lng } = body as { prayerName?: string; lat?: number; lng?: number };
  if (!prayerName || !PRAYERS.has(prayerName) || typeof lat !== "number" || typeof lng !== "number"
    || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  // ── Geo: nearest masjid in either registry inside a ~0.01° box first ──
  const box = 0.02; // ~2.2km lat; cheap prefilter before exact distance
  const [fromIqamah, fromSources] = await Promise.all([
    db
      .select({ masjidId: schema.masjidIqamah.masjidId, name: schema.masjidIqamah.masjidName, lat: schema.masjidIqamah.lat, lng: schema.masjidIqamah.lng })
      .from(schema.masjidIqamah)
      .where(sql`${schema.masjidIqamah.lat} between ${lat - box} and ${lat + box} and ${schema.masjidIqamah.lng} between ${lng - box} and ${lng + box}`),
    db
      .select({ masjidId: schema.masjidSources.externalId, name: schema.masjidSources.name, lat: schema.masjidSources.lat, lng: schema.masjidSources.lng })
      .from(schema.masjidSources)
      .where(sql`${schema.masjidSources.lat} between ${lat - box} and ${lat + box} and ${schema.masjidSources.lng} between ${lng - box} and ${lng + box}`),
  ]);
  let nearest: { masjidId: string; name: string; distM: number } | null = null;
  for (const m of [...fromIqamah, ...fromSources]) {
    const d = haversineM({ lat, lng }, m);
    if (d <= MASJID_RADIUS_M && (!nearest || d < nearest.distM)) {
      nearest = { masjidId: m.masjidId, name: m.name, distM: Math.round(d) };
    }
  }
  if (!nearest) {
    return NextResponse.json({ error: "No known masjid within 400 m of you.", nearest: null }, { status: 422 });
  }

  // ── Makruh window: user's cached times for their local today ──
  const [settings] = await db
    .select({ timezone: schema.prayerSettings.timezone })
    .from(schema.prayerSettings)
    .where(eq(schema.prayerSettings.userId, session.userId))
    .limit(1);
  const tz = settings?.timezone || "UTC";
  const localToday = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const localNow = new Date().toLocaleTimeString("en-GB", { timeZone: tz, hour12: false, hour: "2-digit", minute: "2-digit" });

  const [times] = await db
    .select()
    .from(schema.prayerTimesCache)
    .where(and(eq(schema.prayerTimesCache.userId, session.userId), eq(schema.prayerTimesCache.date, localToday)))
    .limit(1);

  let inWindow = true;
  const endCol = WINDOW_END[prayerName];
  if (times && endCol) {
    inWindow = localNow < String(times[endCol]);
  } else if (times && prayerName === "isha") {
    inWindow = localNow >= String(times.isha) || localNow < "05:00"; // overnight grace
  }
  // No cached times → can't disprove the window; log unverified, honestly.
  const verified = inWindow && !!times;

  await db
    .insert(schema.masjidCheckins)
    .values({
      userId: session.userId,
      date: localToday,
      prayerName: prayerName as "fajr" | "dhuhr" | "asr" | "maghrib" | "isha",
      masjidId: nearest.masjidId,
      masjidName: nearest.name,
      verified,
      distM: nearest.distM,
    })
    .onConflictDoUpdate({
      target: [schema.masjidCheckins.userId, schema.masjidCheckins.date, schema.masjidCheckins.prayerName],
      set: { masjidId: nearest.masjidId, masjidName: nearest.name, verified, distM: nearest.distM, loggedAt: new Date() },
    });

  // Reflect on the prayer log too — "prayed at masjid" is the honest answer
  // to the masjid flag on today's row if one exists.
  await db
    .update(schema.prayerLog)
    .set({ wentToMasjid: true })
    .where(and(
      eq(schema.prayerLog.userId, session.userId),
      eq(schema.prayerLog.date, localToday),
      eq(schema.prayerLog.prayerName, prayerName as "fajr" | "dhuhr" | "asr" | "maghrib" | "isha"),
    ));

  return NextResponse.json({
    ok: true, verified,
    masjid: { id: nearest.masjidId, name: nearest.name, distM: nearest.distM },
    ...(verified ? {} : { note: "Logged unverified — outside the prayer window or times not synced." }),
  });
}
