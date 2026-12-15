import { NextRequest, NextResponse } from "next/server";
import { eq, and, or, inArray, lt, gte, lte, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { verifyCronAuth } from "@/lib/cronAuth";
import { isWindowClosed, getPrayerWindow } from "@/lib/prayer/stateMachine";
import { sendPrayerPush } from "@/lib/notifications/push";
import { recordDayCompletion } from "@/lib/prayer/social";
import { nextRenewal } from "@/lib/subscriptions/math";
import { daysUntilBirthday, turningAge } from "@/lib/birthdays/math";
import { logError } from "@/lib/logError";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Vercel Cron invokes GET — alias it to the same handler.
export { POST as GET };

// Runs HOURLY (vercel.json). Each user is assigned deterministic daily slots
// so every user is still processed ~once/day, but each invocation only handles
// its slice — at 100k users that's ~10k users/run instead of 100k in 300s.
//
// Slot assignment (all deterministic hashes of userId — no stored state):
//  - resolve slot: hash % 24 === UTC hour → prayer-log resolution + the
//    ungated reminders (subscription renewals, birthdays). Timing within the
//    day doesn't matter for these.
//  - notify slot: one of the UTC hours that lands in the user's LOCAL 6:00–20:59
//    window → homework digest (6–21), morning prayer-times push (4–11), and
//    every other hour-gated feature still fires. Without this, a fixed-hour
//    shard would permanently miss users whose local hour fell outside the
//    windows.
//  - Jumu'ah: weekly slot — local Thursday, hour 18–20, sub-slot by hash.
//
// Client-side NotificationScheduler still covers real-time pushes while the
// app is open; this cron is the always-on backstop.
//
// Idempotent — safe to run multiple times.
//
// ─── Optimization for 100k+ users ───
// Processes users in BATCHES of 500 to avoid:
// - Postgres prepared-statement parameter limits (inArray with 100k IDs)
// - Memory exhaustion from loading all data at once
// - Single-function timeout from processing too many users sequentially
const BATCH_SIZE = 500;
// Stop starting new batches past this — a sharded run that can't finish just
// means some slots were too heavy; the next hourly run covers its own slice.
const TIME_BUDGET_MS = 250_000;
const STALE_DEVICE_DAYS = 90;
const LOGIN_ATTEMPT_RETENTION_HOURS = 24;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Deterministic 32-bit hash (FNV-1a) — stable across runs/instances. */
function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const offsetCache = new Map<string, number>();
/** User's timezone offset in minutes (local − UTC), cached per timezone. */
function tzOffsetMinutes(tz: string): number {
  const cached = offsetCache.get(tz);
  if (cached !== undefined) return cached;
  let off = 0;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
    off = Math.round((asUtc - Date.now()) / 60000);
  } catch {
    off = 0;
  }
  offsetCache.set(tz, off);
  return off;
}

/** UTC hours whose local hour (in `tz`) falls inside [fromHour, toHour]. */
function eligibleUtcHours(offMin: number, fromHour: number, toHour: number): number[] {
  const out: number[] = [];
  for (let h = 0; h < 24; h++) {
    const localMin = (((h * 60 + offMin) % 1440) + 1440) % 1440;
    const hr = Math.floor(localMin / 60);
    if (hr >= fromHour && hr <= toHour) out.push(h);
  }
  return out;
}

function fmtLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Returns a Date whose SERVER-LOCAL fields equal the user's current wall
 * clock in `timezone`. This is what isWindowClosed() expects — it builds
 * comparison times with setHours() in the same server-local frame, so both
 * sides must be interpreted in that frame.
 *
 * Never use `new Date(new Date().toLocaleString("en-US", { timeZone }))`
 * followed by .toISOString() — that roundtrip shifts the date by the
 * server's own UTC offset near midnight.
 */
function userNowAsLocalDate(timezone: string): { now: Date; today: string; yesterdayStr: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const now = new Date(
    get("year"), get("month") - 1, get("day"),
    get("hour") % 24, get("minute"), get("second"),
  );
  const today = `${get("year")}-${String(get("month")).padStart(2, "0")}-${String(get("day")).padStart(2, "0")}`;
  const yest = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterdayStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(yest.getDate()).padStart(2, "0")}`;
  return { now, today, yesterdayStr };
}

export async function POST(request: NextRequest) {
  if (!verifyCronAuth(request.headers.get("authorization"), request.headers.get("x-vercel-cron") === "1")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  let notificationsSent = 0;
  let assumedResolved = 0;

  // Fetch all user IDs + timezones (lightweight — the per-user work needs
  // nothing else; batch queries below pull the heavy rows by userId).
  const allSettings = await db.select({
    userId: schema.prayerSettings.userId,
    timezone: schema.prayerSettings.timezone,
  }).from(schema.prayerSettings);

  if (allSettings.length === 0) {
    return NextResponse.json({ ok: true, notificationsSent: 0, assumedResolved: 0 });
  }

  // Assign each user to this run's slice. See the header comment for the
  // slot scheme — resolve runs once/day at hash%24, notify once/day at a
  // local-morning UTC hour, Jumu'ah weekly on local Thursday evening.
  const utcHour = new Date(startedAt).getUTCHours();
  const due = new Map<string, SchedulerSetting>();
  for (const s of allSettings) {
    const tz = s.timezone || "UTC";
    const off = tzOffsetMinutes(tz);
    const h = hash32(s.userId);

    const resolve = (h % 24) === utcHour;
    let notify = false;

    // Notify slot: pick one UTC hour that lands in local 06:00–20:59 — wide
    // enough for the digest (6–21) and morning push (4–11) gates to fire.
    const elig = eligibleUtcHours(off, 6, 20);
    if (elig.length > 0 && elig[(hash32(`${s.userId}:n`) % elig.length)] === utcHour) {
      notify = true;
    }

    // Jumu'ah weekly slot: local Thursday, local hour 18–20, sub-slot by hash.
    if (!notify) {
      const local = new Date(startedAt + off * 60000);
      const lh = local.getUTCHours();
      if (local.getUTCDay() === 4 && lh >= 18 && lh < 21 && lh === 18 + (hash32(`${s.userId}:j`) % 3)) {
        notify = true;
      }
    }

    if (resolve || notify) {
      due.set(s.userId, { userId: s.userId, timezone: tz, resolve });
    }
  }

  const dueUsers = Array.from(due.values());
  if (dueUsers.length === 0) {
    // Nothing scheduled this hour — still run the cheap housekeeping sweeps.
  }

  // Process in batches; stop starting new ones past the time budget.
  let batchesDone = 0;
  let truncated = false;
  for (let batchStart = 0; batchStart < dueUsers.length; batchStart += BATCH_SIZE) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) {
      truncated = true;
      break;
    }
    const batch = dueUsers.slice(batchStart, batchStart + BATCH_SIZE);
    const batchUserIds = batch.map((s) => s.userId);

    try {
      const result = await processUserBatch(batch, batchUserIds);
      notificationsSent += result.notificationsSent;
      assumedResolved += result.assumedResolved;
      batchesDone++;
    } catch (batchErr) {
      logError(batchErr, { route: "cron/checkin-scheduler", phase: "batch", offset: batchStart });
    }
  }
  if (truncated) {
    logError(new Error("checkin-scheduler time budget exceeded"), {
      route: "cron/checkin-scheduler", phase: "time-budget",
      dueUsers: dueUsers.length, batchesDone,
    });
  }

  // ── Cleanup: prune stale login attempts and trusted devices ──
  // Best-effort — failures don't affect the main response.
  let loginAttemptsDeleted = 0;
  let staleDevicesDeleted = 0;
  try {
    const loginCutoff = new Date(Date.now() - LOGIN_ATTEMPT_RETENTION_HOURS * 60 * 60 * 1000);
    const deletedAttempts = await db
      .delete(schema.loginAttempts)
      .where(lt(schema.loginAttempts.failedAt, loginCutoff));
    loginAttemptsDeleted = deletedAttempts?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "cleanup-login-attempts" });
  }
  try {
    const deviceCutoff = new Date(Date.now() - STALE_DEVICE_DAYS * 24 * 60 * 60 * 1000);
    const deletedDevices = await db
      .delete(schema.trustedDevices)
      .where(lt(schema.trustedDevices.lastUsedAt, deviceCutoff));
    staleDevicesDeleted = deletedDevices?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "cleanup-stale-devices" });
  }

  // ── Sweep: accounts whose deletion grace window (5h) has expired ──
  // Lazily enforced in the session check too; this catches users who never
  // make another request. Cascades wipe all their data.
  let accountsDeleted = 0;
  try {
    const deletionCutoff = new Date(Date.now() - 5 * 60 * 60 * 1000);
    const deleted = await db
      .delete(schema.users)
      .where(
        and(
          lte(schema.users.deletionScheduledAt, deletionCutoff),
          isNotNull(schema.users.deletionScheduledAt),
        ),
      );
    accountsDeleted = deleted?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-scheduled-deletions" });
  }

  // ── Sweep: expired pending signups (verify-email-first flow) ──
  let pendingSignupsDeleted = 0;
  try {
    const purged = await db
      .delete(schema.pendingSignups)
      .where(lte(schema.pendingSignups.expiresAt, new Date()));
    pendingSignupsDeleted = purged?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-pending-signups" });
  }

  // ── Retention sweeps — keep the DB from growing unboundedly ──
  let notificationsDeleted = 0;
  let resetTokensDeleted = 0;
  let staleSharesDeleted = 0;
  let oldRemindersDeleted = 0;
  let oldRatingEventsDeleted = 0;
  try {
    // Acknowledged notifications are read-once UI — 30 days is plenty.
    // Unacked ones still get swept at 180 so the table can't grow forever.
    const ackedCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const hardCutoff = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
    const r1 = await db.delete(schema.appNotifications).where(lte(schema.appNotifications.acknowledgedAt, ackedCutoff));
    const r2 = await db.delete(schema.appNotifications).where(lt(schema.appNotifications.createdAt, hardCutoff));
    notificationsDeleted = (r1?.rowCount ?? 0) + (r2?.rowCount ?? 0);
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-app-notifications" });
  }
  try {
    const tokenCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const usedCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const deleted = await db.delete(schema.passwordResetTokens).where(
      or(lte(schema.passwordResetTokens.expiresAt, tokenCutoff), lte(schema.passwordResetTokens.usedAt, usedCutoff)),
    );
    resetTokensDeleted = deleted?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-reset-tokens" });
  }
  try {
    // Dead share links have no value to anyone — the token hash can't be
    // reused and the page already 404s for expired/revoked rows.
    const shareCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const deleted = await db.delete(schema.friendProfileShares).where(
      or(lte(schema.friendProfileShares.expiresAt, shareCutoff), lte(schema.friendProfileShares.revokedAt, shareCutoff)),
    );
    staleSharesDeleted = deleted?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-stale-shares" });
  }
  try {
    // Reminder rows only matter for that day's nudge + dua reply. Six months
    // of history is generous; streaks are computed from prayer_log instead.
    const reminderCutoff = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const deleted = await db.delete(schema.prayerReminders).where(lt(schema.prayerReminders.date, reminderCutoff));
    oldRemindersDeleted = deleted?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-old-reminders" });
  }
  try {
    const ratingCutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    const deleted = await db.delete(schema.quranRatingEvents).where(lt(schema.quranRatingEvents.createdAt, ratingCutoff));
    oldRatingEventsDeleted = deleted?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "sweep-old-rating-events" });
  }
  let trimmedFriendPhotos = 0;
  try {
    // Photo history is a gallery, not an archive — newest 24 per friend is
    // generous; each row carries a ~900KB image.
    const r = await db.execute(sql`
      DELETE FROM friend_photos WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (
            PARTITION BY user_id, friend_id ORDER BY created_at DESC
          ) AS rn FROM friend_photos
        ) t WHERE rn > 24
      )`);
    trimmedFriendPhotos = r?.rowCount ?? 0;
  } catch (err) {
    logError(err, { route: "cron/checkin-scheduler", phase: "trim-friend-photos" });
  }

  return NextResponse.json({ ok: true, notificationsSent, assumedResolved, dueUsers: dueUsers.length, batchesDone, truncated, loginAttemptsDeleted, staleDevicesDeleted, accountsDeleted, pendingSignupsDeleted, notificationsDeleted, resetTokensDeleted, staleSharesDeleted, oldRemindersDeleted, oldRatingEventsDeleted, trimmedFriendPhotos });
}

type SchedulerSetting = { userId: string; timezone: string; resolve: boolean };

async function processUserBatch(
  settings: SchedulerSetting[],
  userIds: string[],
): Promise<{ notificationsSent: number; assumedResolved: number }> {
  let notificationsSent = 0;
  let assumedResolved = 0;

  // Compute all possible dates we need (today + yesterday for each timezone)
  const allDates = new Set<string>();
  const yesterdayDates = new Set<string>();
  for (const s of settings) {
    const { today, yesterdayStr } = userNowAsLocalDate(s.timezone);
    allDates.add(today);
    allDates.add(yesterdayStr);
    yesterdayDates.add(yesterdayStr);
  }
  const dateList = Array.from(allDates);

  // Resolution data is only needed for users on their resolve slot —
  // notify-only users skip section 1 entirely.
  const needsResolve = settings.some((s) => s.resolve);

  // Batch 1: prayer times cache rows for relevant dates. MUST filter by
  // userIds — the index is (user_id, date), so a date-only query reads every
  // user's rows for those dates (at 100k users that's the whole table per
  // batch). With the user filter it's an index range scan per user.
  const resolveUserIds = needsResolve ? userIds : [];
  const allCachedTimes = needsResolve
    ? await db
        .select()
        .from(schema.prayerTimesCache)
        .where(
          and(
            inArray(schema.prayerTimesCache.userId, resolveUserIds),
            inArray(schema.prayerTimesCache.date, dateList),
          ),
        )
    : [];

  const cachedTimesMap = new Map<string, Map<string, typeof allCachedTimes[0]>>();
  for (const row of allCachedTimes) {
    if (!row.userId) continue;
    if (!cachedTimesMap.has(row.userId)) cachedTimesMap.set(row.userId, new Map());
    cachedTimesMap.get(row.userId)!.set(row.date, row);
  }

  // Batch 2: pending prayer logs for yesterday's dates
  const allPendingLogs = needsResolve
    ? await db
        .select()
        .from(schema.prayerLog)
        .where(
          and(
            inArray(schema.prayerLog.userId, resolveUserIds),
            // Also resolve stragglers older than every user's "yesterday" —
            // a missed run or pre-Fajr skip must never leave pending forever.
            or(
              inArray(schema.prayerLog.date, Array.from(yesterdayDates)),
              lt(schema.prayerLog.date, Array.from(yesterdayDates).sort()[0] ?? ""),
            ),
            eq(schema.prayerLog.status, "pending"),
          ),
        )
    : [];

  const pendingLogsMap = new Map<string, Map<string, Map<string, typeof allPendingLogs[0]>>>();
  for (const log of allPendingLogs) {
    if (!pendingLogsMap.has(log.userId)) pendingLogsMap.set(log.userId, new Map());
    if (!pendingLogsMap.get(log.userId)!.has(log.date)) pendingLogsMap.get(log.userId)!.set(log.date, new Map());
    pendingLogsMap.get(log.userId)!.get(log.date)!.set(log.prayerName, log);
  }

  // Batch 3: notification prefs
  const allPrefs = await db
    .select()
    .from(schema.notificationPrefs)
    .where(inArray(schema.notificationPrefs.userId, userIds));

  const prefsMap = new Map<string, typeof allPrefs[0]>();
  for (const prefs of allPrefs) prefsMap.set(prefs.userId, prefs);

  // Batch 4: push subscriptions
  const allSubs = await db
    .select()
    .from(schema.pushSubscriptions)
    .where(inArray(schema.pushSubscriptions.userId, userIds));

  const subsMap = new Map<string, typeof allSubs[number][]>();
  for (const sub of allSubs) {
    if (!subsMap.has(sub.userId)) subsMap.set(sub.userId, []);
    subsMap.get(sub.userId)!.push(sub);
  }

  // Batch 5: pending homework due within the reminder horizon. The batch
  // spans many timezones, so widen the range to cover every user's today+3.
  const todays = settings.map((s) => userNowAsLocalDate(s.timezone).today).sort();
  const minDue = todays[0];
  const maxPlus3 = fmtLocal(new Date(new Date(`${todays[todays.length - 1]}T12:00:00`).getTime() + 3 * 24 * 60 * 60 * 1000));
  const batchHomework = await db
    .select({
      id: schema.homeworks.id,
      userId: schema.homeworks.userId,
      title: schema.homeworks.title,
      dueDate: schema.homeworks.dueDate,
      notified3dAt: schema.homeworks.notified3dAt,
      notified1dAt: schema.homeworks.notified1dAt,
      notifiedMorningAt: schema.homeworks.notifiedMorningAt,
    })
    .from(schema.homeworks)
    .where(
      and(
        inArray(schema.homeworks.userId, userIds),
        eq(schema.homeworks.status, "pending"),
        gte(schema.homeworks.dueDate, minDue),
        lte(schema.homeworks.dueDate, maxPlus3),
      ),
    );
  const homeworkMap = new Map<string, typeof batchHomework>();
  for (const h of batchHomework) {
    if (!homeworkMap.has(h.userId)) homeworkMap.set(h.userId, []);
    homeworkMap.get(h.userId)!.push(h);
  }

  // Batch 6: active subscriptions — renewal-day pushes are matched against
  // each user's local "today" inside the loop below.
  const batchSubs = await db
    .select()
    .from(schema.subscriptions)
    .where(
      and(
        inArray(schema.subscriptions.userId, userIds),
        isNull(schema.subscriptions.cancelledAt),
      ),
    );
  const subscriptionMap = new Map<string, typeof batchSubs>();
  for (const sub of batchSubs) {
    if (!subscriptionMap.has(sub.userId)) subscriptionMap.set(sub.userId, []);
    subscriptionMap.get(sub.userId)!.push(sub);
  }

  // Batch 6b: hayd periods overlapping any user's "yesterday" — those days
  // resolve as excused, not assumed_prayed (the obligation was lifted).
  const yestList = Array.from(yesterdayDates).sort();
  const batchHayd = needsResolve
    ? await db
        .select({
          userId: schema.haydPeriods.userId,
          startDate: schema.haydPeriods.startDate,
          endDate: schema.haydPeriods.endDate,
        })
        .from(schema.haydPeriods)
        .where(
          and(
            inArray(schema.haydPeriods.userId, resolveUserIds),
            lte(schema.haydPeriods.startDate, yestList[yestList.length - 1]),
          ),
        )
    : [];
  const haydMap = new Map<string, typeof batchHayd>();
  for (const p of batchHayd) {
    if (!haydMap.has(p.userId)) haydMap.set(p.userId, []);
    haydMap.get(p.userId)!.push(p);
  }

  // Batch 7: birthdays — reminder offsets matched against each user's local today.
  const batchBirthdays = await db
    .select()
    .from(schema.birthdays)
    .where(inArray(schema.birthdays.userId, userIds));
  const birthdayMap = new Map<string, typeof batchBirthdays>();
  for (const b of batchBirthdays) {
    if (!birthdayMap.has(b.userId)) birthdayMap.set(b.userId, []);
    birthdayMap.get(b.userId)!.push(b);
  }

  // Day completions collected in the loop then fanned out in parallel —
  // each recordDayCompletion is 4–6 sequential queries; awaiting inside the
  // per-user loop serialized ~2–3k round trips on a resolve-heavy batch.
  const dayCompletions: [string, string][] = [];

  // Process each user using the batched data
  for (const s of settings) {
    try {
      const { now: userNow, today, yesterdayStr } = userNowAsLocalDate(s.timezone);

      // 1. Resolve yesterday's unmarked prayers — excused on hayd days (the
      //    obligation was lifted), assumed_prayed otherwise. Only on the
      //    user's resolve slot — notify-only visits skip the writes entirely.
      if (s.resolve) {
      const haydCovered = (haydMap.get(s.userId) ?? []).some(
        (p) => p.startDate <= yesterdayStr && (!p.endDate || p.endDate >= yesterdayStr),
      );
      const resolveStatus = (haydCovered ? "excused" : "assumed_prayed") as "assumed_prayed" | "excused";
      const yesterdayCached = cachedTimesMap.get(s.userId)?.get(yesterdayStr);
      {
        const yesterdayTimings = yesterdayCached && {
          fajr: yesterdayCached.fajr,
          sunrise: yesterdayCached.sunrise,
          dhuhr: yesterdayCached.dhuhr,
          asr: yesterdayCached.asr,
          maghrib: yesterdayCached.maghrib,
          isha: yesterdayCached.isha,
        };

        const prayers: Array<"fajr" | "dhuhr" | "asr" | "maghrib" | "isha"> = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
        const logIdsToUpdate: string[] = [];
        const rowsToInsert: Array<{
          userId: string;
          date: string;
          prayerName: "fajr" | "dhuhr" | "asr" | "maghrib" | "isha";
          status: "assumed_prayed" | "excused";
          wentToMasjid: boolean;
          markedAt: Date;
          lastCheckinAt: Date;
        }> = [];

        for (const prayerName of prayers) {
          // With cached times, only resolve prayers whose window has closed.
          // Without them (cache gap) the date is fully over for the user —
          // resolve anyway so pending rows never linger forever. Over-
          // resolving is safe: the check-in route lets the user overwrite
          // assumed_prayed/excused with prayed or missed.
          if (yesterdayTimings) {
            const window = getPrayerWindow(prayerName, yesterdayTimings);
            // Pass yesterdayStr so isWindowClosed checks against yesterday's window,
            // not today's. This fixes the bug where midnight cron thought windows hadn't closed.
            if (!isWindowClosed(window, userNow, yesterdayStr)) continue;
          }

          const existingLog = pendingLogsMap.get(s.userId)?.get(yesterdayStr)?.get(prayerName);
          if (existingLog) {
            logIdsToUpdate.push(existingLog.id);
          } else {
            // No row at all — the user never touched this prayer. Insert an
            // assumed_prayed row so analytics/streaks see a complete day.
            // onConflictDoNothing makes it safe if a row exists in another
            // status (manually marked between our read and write).
            rowsToInsert.push({
              userId: s.userId,
              date: yesterdayStr,
              prayerName,
              status: resolveStatus,
              wentToMasjid: false,
              markedAt: new Date(),
              lastCheckinAt: new Date(),
            });
          }
        }

        if (logIdsToUpdate.length > 0) {
          // Add status='pending' guard to avoid overwriting prayers the user
          // manually marked as prayed/missed between our read and write.
          await db
            .update(schema.prayerLog)
            .set({ status: resolveStatus })
            .where(
              and(
                inArray(schema.prayerLog.id, logIdsToUpdate),
                eq(schema.prayerLog.status, "pending"),
              ),
            );
          assumedResolved += logIdsToUpdate.length;
        }

        if (rowsToInsert.length > 0) {
          await db
            .insert(schema.prayerLog)
            .values(rowsToInsert)
            .onConflictDoNothing({
              target: [schema.prayerLog.userId, schema.prayerLog.date, schema.prayerLog.prayerName],
            });
          assumedResolved += rowsToInsert.length;
        }

        // Auto-resolution can complete a day without any check-in — record it
        // so shared streaks, races, and challenges stay consistent with the
        // personal streak (which already counts assumed_prayed).
        if (logIdsToUpdate.length > 0 || rowsToInsert.length > 0) {
          dayCompletions.push([s.userId, yesterdayStr]);
        }
      }
      }

      // 2. Homework deadline digest — one push per user per day. Only sent
      // during the user's local waking hours (6:00–21:00) since this cron
      // runs once at midnight UTC; the client-side scheduler covers the rest.
      const userHw = homeworkMap.get(s.userId);
      const otherPref = prefsMap.get(s.userId)?.otherReminders || "push";
      if (otherPref !== "none" && userHw && userHw.length > 0) {
        const hour = userNow.getHours();
        if (hour >= 6 && hour < 21) {
          const tomorrowStr = fmtLocal(new Date(userNow.getTime() + DAY_MS));
          const plus3Str = fmtLocal(new Date(userNow.getTime() + 3 * DAY_MS));
          const due: Array<{ hw: typeof userHw[number]; stage: "3d" | "1d" | "morning"; label: string }> = [];
          for (const hw of userHw) {
            const stage =
              hw.dueDate === today ? "morning" as const
              : hw.dueDate === tomorrowStr ? "1d" as const
              : hw.dueDate === plus3Str ? "3d" as const
              : null;
            if (!stage) continue;
            const already = stage === "3d" ? hw.notified3dAt : stage === "1d" ? hw.notified1dAt : hw.notifiedMorningAt;
            if (already) continue;
            const label = stage === "morning" ? "due today" : stage === "1d" ? "due tomorrow" : "due in 3 days";
            due.push({ hw, stage, label });
          }
          // No push subs → skip entirely (don't mark notified): the client
          // scheduler can still fire the stage locally while the app is open.
          const subs = subsMap.get(s.userId) ?? [];
          if (due.length > 0 && subs.length > 0) {
            const body = due.slice(0, 3).map((d) => `${d.hw.title} — ${d.label}`).join(" · ")
              + (due.length > 3 ? ` · +${due.length - 3} more` : "");
            const payload = JSON.stringify({
              title: due.length === 1 ? `Homework ${due[0].label}` : `${due.length} deadlines coming up`,
              body,
              tag: `hw-digest-${today}`,
              data: { url: "/goals" },
            });
            let hwDelivered = false;
            await Promise.allSettled(
              subs.map(async (sub) => {
                try {
                  const result = await sendPrayerPush(sub, payload, { topic: `hw-digest-${today}` });
                  if (result.delivered) { notificationsSent++; hwDelivered = true; }
                  else if (result.expired) {
                    await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id)).catch(() => {});
                  }
                } catch (err) {
                  logError(err, { route: "cron/checkin-scheduler", phase: "hw-push", subId: sub.id });
                }
              }),
            );
            // Only stamp stages when a push actually reached a device —
            // a total transient failure must retry next run, not dedupe away.
            if (!hwDelivered) continue;
            // Mark stages sent — dedupes across reruns and lets the client
            // scheduler skip stages the server already pushed.
            const now = new Date();
            const byCol = { "3d": [] as string[], "1d": [] as string[], morning: [] as string[] };
            for (const d of due) byCol[d.stage].push(d.hw.id);
            await Promise.all([
              byCol["3d"].length && db.update(schema.homeworks).set({ notified3dAt: now })
                .where(and(inArray(schema.homeworks.id, byCol["3d"]), eq(schema.homeworks.userId, s.userId))),
              byCol["1d"].length && db.update(schema.homeworks).set({ notified1dAt: now })
                .where(and(inArray(schema.homeworks.id, byCol["1d"]), eq(schema.homeworks.userId, s.userId))),
              byCol.morning.length && db.update(schema.homeworks).set({ notifiedMorningAt: now })
                .where(and(inArray(schema.homeworks.id, byCol.morning), eq(schema.homeworks.userId, s.userId))),
            ]);
          }
        }
      }

      // 3. Jumu'ah eve reminder — Thursday 18:00–21:00 local, once per week.
      //    Tag dedupes across cron reruns. Generic wording, no generated content.
      {
        const hour = userNow.getHours();
        const isThursday = userNow.getDay() === 4;
        const subs = subsMap.get(s.userId) ?? [];
        if (isThursday && hour >= 18 && hour < 21 && otherPref !== "none" && subs.length > 0) {
          const payload = JSON.stringify({
            title: "Jumu'ah tomorrow",
            body: "Friday is almost here — a good night for Surah Al-Kahf and salawat.",
            tag: `jumuah-${today}`,
            data: { url: "/calendar/day" },
          });
          await Promise.allSettled(
            subs.map(async (sub) => {
              try {
                const result = await sendPrayerPush(sub, payload, { topic: `jumuah-${today}` });
                if (result.delivered) notificationsSent++;
                else if (result.expired) {
                  await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id)).catch(() => {});
                }
              } catch (err) {
                logError(err, { route: "cron/checkin-scheduler", phase: "jumuah-push", subId: sub.id });
              }
            }),
          );
        }
      }

      // 4. Subscription renewals — payment-day push + inbox row. Deduped via
      //    lastRenewalNotifiedOn so cron reruns can't double-fire.
      {
        const userSubs = subscriptionMap.get(s.userId) ?? [];
        const dueToday = userSubs.filter(
          (sub) =>
            sub.lastRenewalNotifiedOn !== today &&
            fmtLocal(nextRenewal(sub.startDate, sub.cycle, new Date(`${today}T00:00:00`))) === today,
        );
        if (dueToday.length > 0) {
          const fmtAmt = (sub: typeof dueToday[number]) =>
            `${sub.currency} ${(sub.amountCents / 100).toFixed(2)}`;
          const subs = subsMap.get(s.userId) ?? [];
          if (subs.length > 0 && otherPref !== "none") {
            const payload = JSON.stringify({
              title: dueToday.length === 1
                ? `${dueToday[0].company} renews today`
                : `${dueToday.length} subscriptions renew today`,
              body: dueToday
                .slice(0, 3)
                .map((sub) => `${sub.company}${sub.plan ? ` ${sub.plan}` : ""} — ${fmtAmt(sub)}`)
                .join(" · "),
              tag: `sub-renewal-${today}`,
              data: { url: "/subscriptions" },
            });
            await Promise.allSettled(
              subs.map(async (sub) => {
                try {
                  const result = await sendPrayerPush(sub, payload, { topic: `sub-renewal-${today}` });
                  if (result.delivered) notificationsSent++;
                  else if (result.expired) {
                    await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id)).catch(() => {});
                  }
                } catch (err) {
                  logError(err, { route: "cron/checkin-scheduler", phase: "sub-renewal-push", subId: sub.id });
                }
              }),
            );
          }
          // In-app inbox rows + dedupe stamp — even without push subs, the
          // renewal is recorded and won't re-notify on a rerun.
          await Promise.allSettled(
            dueToday.map((sub) =>
              db.insert(schema.appNotifications).values({
                userId: s.userId,
                type: "subscription_renewal",
                title: `${sub.company} renews today`,
                body: `${sub.plan ? `${sub.plan} — ` : ""}${fmtAmt(sub)}${sub.cycle === "yearly" ? "/year" : "/month"}`,
              }),
            ),
          );
          await db
            .update(schema.subscriptions)
            .set({ lastRenewalNotifiedOn: today })
            .where(inArray(schema.subscriptions.id, dueToday.map((sub) => sub.id)));
        }
      }

      // 4b. Birthday reminders — one push + inbox row per configured offset,
      //      deduped via lastNotifiedOn so cron reruns can't double-fire.
      {
        const userBirthdays = birthdayMap.get(s.userId) ?? [];
        const from = new Date(`${today}T00:00:00`);
        const dueBirthdays = userBirthdays.filter(
          (b) =>
            b.lastNotifiedOn !== today &&
            b.remindDays.includes(daysUntilBirthday(b, from)),
        );
        if (dueBirthdays.length > 0) {
          const subs = subsMap.get(s.userId) ?? [];
          if (subs.length > 0 && otherPref !== "none") {
            const label = (b: typeof dueBirthdays[number]) => {
              const d = daysUntilBirthday(b, from);
              const age = turningAge(b, from);
              const name = age !== null ? `${b.name} (turns ${age})` : b.name;
              return d === 0 ? `${name} — today!` : `${name} — in ${d}d`;
            };
            const payload = JSON.stringify({
              title: dueBirthdays.length === 1
                ? `Birthday reminder — ${dueBirthdays[0].name}`
                : `${dueBirthdays.length} birthdays coming up`,
              body: dueBirthdays.slice(0, 3).map(label).join(" · "),
              tag: `bday-${today}`,
              data: { url: "/birthdays" },
            });
            await Promise.allSettled(
              subs.map(async (sub) => {
                try {
                  const result = await sendPrayerPush(sub, payload, { topic: `bday-${today}` });
                  if (result.delivered) notificationsSent++;
                  else if (result.expired) {
                    await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id)).catch(() => {});
                  }
                } catch (err) {
                  logError(err, { route: "cron/checkin-scheduler", phase: "bday-push", subId: sub.id });
                }
              }),
            );
          }
          await Promise.allSettled(
            dueBirthdays.map((b) => {
              const d = daysUntilBirthday(b, from);
              return db.insert(schema.appNotifications).values({
                userId: s.userId,
                type: "birthday",
                title: d === 0 ? `${b.name}'s birthday is today` : `${b.name}'s birthday in ${d} day${d === 1 ? "" : "s"}`,
                body: `Remind days set: ${b.remindDays.join(", ")}`,
              });
            }),
          );
          await db
            .update(schema.birthdays)
            .set({ lastNotifiedOn: today })
            .where(inArray(schema.birthdays.id, dueBirthdays.map((b) => b.id)));
        }
      }

      // 5. Send daily prayer schedule push — gated to the user's local
      // morning (4:00–11:00). This cron runs once daily at a fixed UTC time,
      // so without the gate users behind UTC got "Today's prayer times"
      // mid-day or at night.
      const hour = userNow.getHours();
      if (hour < 4 || hour >= 11) continue;

      const cached = cachedTimesMap.get(s.userId)?.get(today);
      if (!cached) continue;

      const prefs = prefsMap.get(s.userId);
      const earlyMidPref = prefs?.prayerEarlyMid || "push";
      if (earlyMidPref === "none") continue;

      const subs = subsMap.get(s.userId);
      if (!subs || subs.length === 0) continue;

      const formatTime = (t: string) => {
        const [h, m] = t.split(":").map(Number);
        const period = h >= 12 ? "PM" : "AM";
        const displayH = h === 0 ? 12 : h > 12 ? h - 12 : h;
        return `${displayH}:${String(m).padStart(2, "0")} ${period}`;
      };

      const body = [
        `Fajr: ${formatTime(cached.fajr)}`,
        `Dhuhr: ${formatTime(cached.dhuhr)}`,
        `Asr: ${formatTime(cached.asr)}`,
        `Maghrib: ${formatTime(cached.maghrib)}`,
        `Isha: ${formatTime(cached.isha)}`,
      ].join(" · ");

      const payload = JSON.stringify({
        title: "Today's prayer times",
        body,
        tag: `prayer-times-${today}`,
        data: { url: "/calendar/day" },
        vibrate: [200, 100, 200],
        renotify: true,
      });

      // Send pushes with concurrency (10 parallel) instead of sequential.
      // At 100k users this reduces push time from ~2.8h to ~17min.
      const PUSH_CONCURRENCY = 10;
      const subChunks: typeof subs[] = [];
      for (let si = 0; si < subs.length; si += PUSH_CONCURRENCY) {
        subChunks.push(subs.slice(si, si + PUSH_CONCURRENCY));
      }
      for (const subChunk of subChunks) {
        await Promise.allSettled(
          subChunk.map(async (sub) => {
            try {
              const result = await sendPrayerPush(
                sub,
                payload,
                { topic: `prayer-times-${today}` },
              );
              if (result.delivered) {
                notificationsSent++;
              } else if (result.expired) {
                try {
                  await db
                    .delete(schema.pushSubscriptions)
                    .where(eq(schema.pushSubscriptions.id, sub.id));
                } catch (deleteErr) {
                  logError(deleteErr, { route: "cron/checkin-scheduler", phase: "delete-expired-sub", subId: sub.id });
                }
              }
            } catch (err) {
              const e = err as { statusCode?: number };
              logError(err, { route: "cron/checkin-scheduler", phase: "push", subId: sub.id, statusCode: e.statusCode });
            }
          }),
        );
      }
    } catch (userErr) {
      logError(userErr, { route: "cron/checkin-scheduler", phase: "user", userId: s.userId });
    }
  }

  // Fan out collected day completions — 20-way parallel chunks.
  for (let i = 0; i < dayCompletions.length; i += 20) {
    await Promise.allSettled(
      dayCompletions.slice(i, i + 20).map(([uid, date]) => recordDayCompletion(uid, date)),
    );
  }

  return { notificationsSent, assumedResolved };
}
