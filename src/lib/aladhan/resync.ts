import { sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { fetchMonthPrayerTimes, parseTime } from "@/lib/aladhan/client";
import { logError } from "@/lib/logError";

/**
 * Re-fetch the current month's prayer times for a user after any setting
 * that changes the computation (location, method, madhab/school). Called
 * inside `after()` so it never blocks the response — a failed resync is
 * logged, never fatal; the monthly cron will catch up.
 */
export async function resyncPrayerTimes(opts: {
  userId: string;
  latitude: number;
  longitude: number;
  timezone: string;
  method: number;
  school: 0 | 1; // 0 = standard (Shafi'i…), 1 = Hanafi — the Asr factor
}) {
  try {
    const tz = opts.timezone || "UTC";
    const nowInTz = new Date().toLocaleDateString("en-CA", { timeZone: tz });
    const [yearStr, monthStr] = nowInTz.split("-");

    const days = await fetchMonthPrayerTimes(
      opts.latitude,
      opts.longitude,
      parseInt(monthStr),
      parseInt(yearStr),
      opts.method,
      opts.school,
      tz,
    );

    const values = days.map((day) => {
      const [dayNum, monthNum, yearNum] = day.date.gregorian.date.split("-").map(Number);
      const isoDate = `${yearNum}-${String(monthNum).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
      const timings = day.timings;
      return {
        userId: opts.userId,
        date: isoDate,
        fajr: parseTime(timings.Fajr),
        sunrise: parseTime(timings.Sunrise),
        dhuhr: parseTime(timings.Dhuhr),
        asr: parseTime(timings.Asr),
        maghrib: parseTime(timings.Maghrib),
        isha: parseTime(timings.Isha),
        imsak: timings.Imsak ? parseTime(timings.Imsak) : null,
        firstThird: timings.Firstthird ? parseTime(timings.Firstthird) : null,
        lastThird: timings.Lastthird ? parseTime(timings.Lastthird) : null,
      };
    });

    await db
      .insert(schema.prayerTimesCache)
      .values(values)
      .onConflictDoUpdate({
        target: [schema.prayerTimesCache.userId, schema.prayerTimesCache.date],
        set: {
          fajr: sql.raw("excluded.fajr"),
          sunrise: sql.raw("excluded.sunrise"),
          dhuhr: sql.raw("excluded.dhuhr"),
          asr: sql.raw("excluded.asr"),
          maghrib: sql.raw("excluded.maghrib"),
          isha: sql.raw("excluded.isha"),
          imsak: sql.raw("excluded.imsak"),
          firstThird: sql.raw("excluded.first_third"),
          lastThird: sql.raw("excluded.last_third"),
          fetchedAt: new Date(),
        },
      });
  } catch (err) {
    logError(err, { route: "aladhan/resync" });
  }
}
