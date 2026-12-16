/**
 * Prayer check-in logic — smart masjid question windows.
 *
 * The "Did you pray in the masjid?" question only shows during specific windows
 * per prayer. Outside those windows, the question is hidden.
 *
 * Rules (from user spec):
 * - Dhuhr:  show masjid question from 12:00 PM to 3:00 PM
 * - Maghrib: show masjid question for 40 minutes after maghrib time
 * - Asr:    show masjid question as long as it's NOT in the last 30 minutes of Asr
 * - Isha:   show masjid question for the first 2 hours after Isha starts
 * - Fajr:   show masjid question as long as it's NOT in the last 30 minutes of Fajr
 *
 * After the prayer window has ended, the masjid question is ALWAYS asked
 * when the user confirms they forgot to log (late log flow).
 */

export type PrayerKey = "fajr" | "dhuhr" | "asr" | "maghrib" | "isha";

export interface PrayerTimings {
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
}

/**
 * Parse "HH:MM" or "HH:MM:SS" into minutes since midnight.
 */
export function parseMinutes(time: string): number {
  if (typeof time !== "string") return NaN;
  // Handles "HH:MM", "HH:MM:SS", "HH:MM (TZ)" and 12-hour "H:MM AM/PM" —
  // a bare split-on-space parses "7:45 PM" as 7:45 AM and silently shifts
  // every downstream window/makruh calculation by twelve hours.
  const m = time.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?/);
  if (!m) return NaN;
  let h = Number(m[1]);
  const mins = Number(m[2]);
  const ap = m[3]?.toUpperCase();
  if (ap === "PM" && h < 12) h += 12;
  if (ap === "AM" && h === 12) h = 0;
  if (h > 23 || mins > 59) return NaN;
  return h * 60 + mins;
}

/**
 * All six timing fields present and shaped like a time string, or null.
 * Gate every prayerTimes write (state + Dexie) through this — a partial
 * row poisons every downstream .split()/window calc for that day.
 */
export function sanitizeTimings(t: Partial<PrayerTimings> | null | undefined): PrayerTimings | null {
  if (!t) return null;
  const keys = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"] as const;
  for (const k of keys) {
    const v = t[k];
    if (typeof v !== "string" || !v.includes(":")) return null;
  }
  return { fajr: t.fajr!, sunrise: t.sunrise!, dhuhr: t.dhuhr!, asr: t.asr!, maghrib: t.maghrib!, isha: t.isha! };
}

/**
 * Parse a time string into "HH:MM" format (stripping seconds and timezone).
 */
export function parseTime(time: string): string {
  const cleaned = time.split(" ")[0].trim();
  const parts = cleaned.split(":");
  return `${parts[0]}:${parts[1]}`;
}

/**
 * Get the current time in minutes since midnight for a given timezone.
 */
export function getCurrentMinutesInTimezone(timezone: string): number {
  const now = new Date();
  const localStr = now.toLocaleString("en-US", { timeZone: timezone, hour12: false });
  const parts = localStr.match(/(\d+):(\d+):(\d+)/);
  if (!parts) return now.getHours() * 60 + now.getMinutes();
  // hour12:false emits "24:MM" for midnight hour in Node/Chromium — normalize
  const h = parseInt(parts[1], 10) % 24;
  return h * 60 + parseInt(parts[2], 10);
}

/**
 * Get the current time in minutes since midnight for a given timezone,
 * including fractional minutes (seconds) for countdown precision.
 */
export function getCurrentMinutesInTimezonePrecise(timezone: string): number {
  const now = new Date();
  try {
    const localStr = now.toLocaleString("en-US", { timeZone: timezone, hour12: false });
    const parts = localStr.match(/(\d+):(\d+):(\d+)/);
    if (!parts) throw new Error("no match");
    const h = parseInt(parts[1], 10) % 24;
    return h * 60 + parseInt(parts[2], 10) + parseInt(parts[3], 10) / 60;
  } catch {
    return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  }
}

/**
 * Today's date as "YYYY-MM-DD" in a given IANA timezone.
 * Uses en-CA (ISO format) — never reparse a locale string through `new Date()`,
 * which converts through device/UTC time and shifts the date near midnight.
 */
export function todayInTimezone(timezone?: string | null): string {
  try {
    return new Date().toLocaleDateString("en-CA", timezone ? { timeZone: timezone } : undefined);
  } catch {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
}

/**
 * Start of the current calendar week (Sunday) as "YYYY-MM-DD" in a given
 * IANA timezone. Kept next to todayInTimezone so "this week" means the same
 * thing everywhere — the league compares everyone on their own calendar week.
 */
export function weekStartInTimezone(timezone?: string | null): string {
  const todayStr = todayInTimezone(timezone);
  const [y, m, d] = todayStr.split("-").map(Number);
  const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sunday
  const start = new Date(Date.UTC(y, m - 1, d - dayOfWeek));
  return start.toISOString().split("T")[0];
}

/**
 * Get the end time (in minutes since midnight) for a prayer's window.
 *
 * Windows:
 * - Fajr → Sunrise
 * - Dhuhr → Asr
 * - Asr  → Maghrib
 * - Maghrib → Isha
 * - Isha → Fajr (next day) — can extend past midnight
 *
 * For Isha, the end time may be > 1440 (next day's Fajr in minutes from today's midnight).
 */
export function getPrayerWindowEnd(prayer: PrayerKey, timings: PrayerTimings): number {
  switch (prayer) {
    case "fajr":
      return parseMinutes(timings.sunrise);
    case "dhuhr":
      return parseMinutes(timings.asr);
    case "asr":
      return parseMinutes(timings.maghrib);
    case "maghrib":
      return parseMinutes(timings.isha);
    case "isha":
      // Isha ends at next day's Fajr — add 1440 (24h) to represent next day
      return parseMinutes(timings.fajr) + 1440;
    default:
      return 0;
  }
}

/**
 * Get the start time (in minutes since midnight) for a prayer's window.
 */
export function getPrayerWindowStart(prayer: PrayerKey, timings: PrayerTimings): number {
  return parseMinutes(timings[prayer]);
}

/**
 * Is this date string (YYYY-MM-DD) a Friday? Day-of-week is a property of the
 * calendar date itself, so parsing at UTC noon is safe regardless of timezone.
 */
export function isFridayDate(dateStr: string): boolean {
  return new Date(`${dateStr}T12:00:00Z`).getUTCDay() === 5;
}

/**
 * Display name for a prayer on a given date — Dhuhr is shown as Jumu'ah on
 * Fridays. Praying Jumu'ah is recorded as dhuhr + wentToMasjid, so no schema
 * change is needed and it feeds the masjid-attendance stats correctly.
 */
export function prayerDisplayName(prayer: string, dateStr?: string): string {
  if (prayer === "dhuhr" && dateStr && isFridayDate(dateStr)) return "Jumu'ah";
  const labels: Record<string, string> = {
    fajr: "Fajr", dhuhr: "Dhuhr", asr: "Asr", maghrib: "Maghrib", isha: "Isha",
  };
  return labels[prayer] ?? prayer;
}

/**
 * Check if a prayer's window is currently open (can still be logged).
 * Returns true if the current time is within the prayer window.
 *
 * For Isha, the window extends to next day's Fajr, so we handle two cases:
 * - Before midnight: currentMinutes >= ishaStart
 * - After midnight: currentMinutes <= fajrStart (treated as still within Isha)
 */
export function isPrayerWindowOpen(
  prayer: PrayerKey,
  currentMinutes: number,
  timings: PrayerTimings,
): boolean {
  return getPrayerWindowState(prayer, currentMinutes, timings) === "open";
}

/**
 * Get the state of a prayer's window relative to the current time.
 * Returns "before" (not started yet), "open" (within window), or "ended" (window closed).
 */
export function getPrayerWindowState(
  prayer: PrayerKey,
  currentMinutes: number,
  timings: PrayerTimings,
): "before" | "open" | "ended" {
  const start = getPrayerWindowStart(prayer, timings);
  const end = getPrayerWindowEnd(prayer, timings);

  if (prayer === "isha") {
    // Isha window: from isha start today to fajr start tomorrow (crosses midnight)
    const ishaStart = parseMinutes(timings.isha);
    const fajrStart = parseMinutes(timings.fajr);
    if (!Number.isFinite(ishaStart) || !Number.isFinite(fajrStart)) return "before";
    if (currentMinutes >= ishaStart) {
      // After Isha start tonight — within window
      return "open";
    }
    // Before Isha start — could be afternoon (before) or after midnight (still in yesterday's Isha)
    if (currentMinutes < fajrStart) {
      // Before Fajr and before Isha start — must be after midnight, still in yesterday's Isha window
      return "open";
    }
    // After Fajr but before Isha start — afternoon/evening, Isha hasn't started yet
    return "before";
  }

  // NaN bounds (malformed timing strings) fail both comparisons below, which
  // would report the window as permanently "open" — hard-locking the app
  // behind the Salah Shield gate. Bad data must fail closed, not open.
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "before";

  if (currentMinutes < start) return "before";
  if (currentMinutes > end) return "ended";
  return "open";
}

export const PRAYER_ORDER_KEYS: PrayerKey[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];

/**
 * The salah whose window is open RIGHT NOW — the single source of truth used
 * by the viewer's own card, friend dots, reminders, and the study overlay.
 *
 * Uses real window ends (Fajr→sunrise, Isha→tomorrow's Fajr across midnight),
 * so sunrise→dhuhr returns null and post-midnight correctly returns isha.
 * `timings` are "HH:MM" in the user's local timezone; `currentMinutes` is
 * minutes-since-midnight in that same timezone.
 */
export function openPrayer(currentMinutes: number, timings: PrayerTimings): PrayerKey | null {
  // Check Isha first — its window spans midnight, so post-midnight minutes
  // (smaller than every start time) resolve to yesterday's Isha rather than
  // falling through to "nothing open".
  if (getPrayerWindowState("isha", currentMinutes, timings) === "open") return "isha";
  for (const p of ["fajr", "dhuhr", "asr", "maghrib"] as const) {
    if (getPrayerWindowState(p, currentMinutes, timings) === "open") return p;
  }
  return null;
}

/**
 * Determine whether the "Did you pray in the masjid?" question should be shown
 * for the given prayer, based on the current time and prayer timings.
 *
 * All times are "HH:MM" in the user's local timezone.
 */
export function shouldShowMasjidQuestion(
  prayer: PrayerKey,
  currentMinutes: number,
  timings: PrayerTimings,
): boolean {
  switch (prayer) {
    case "fajr": {
      // Show as long as NOT in the last 30 minutes of Fajr (Fajr ends at sunrise)
      const fajrEnd = parseMinutes(timings.sunrise);
      const last30 = fajrEnd - 30;
      return currentMinutes < last30;
    }
    case "dhuhr": {
      // Show from 12:00 PM (720 min) to 3:00 PM (1080 min)
      return currentMinutes >= 720 && currentMinutes <= 1080;
    }
    case "asr": {
      // Show as long as NOT in the last 30 minutes of Asr (Asr ends at maghrib)
      const asrEnd = parseMinutes(timings.maghrib);
      const last30 = asrEnd - 30;
      return currentMinutes < last30;
    }
    case "maghrib": {
      // Show for 40 minutes after maghrib time
      const maghribStart = parseMinutes(timings.maghrib);
      const windowEnd = maghribStart + 40;
      return currentMinutes >= maghribStart && currentMinutes <= windowEnd;
    }
    case "isha": {
      // Show masjid question only in the first 2 hours after Isha starts.
      // After that (even within the Isha window until Fajr), don't ask.
      const ishaStart = parseMinutes(timings.isha);
      const twoHours = 120;
      const masjidWindowEnd = ishaStart + twoHours;
      if (currentMinutes >= ishaStart && currentMinutes <= masjidWindowEnd) {
        // Within the first 2 hours of tonight's Isha — show masjid question
        return true;
      }
      // After midnight but before Fajr — still in Isha's prayer window,
      // but past the 2-hour masjid question window — don't ask
      return false;
    }
    default:
      return false;
  }
}

/**
 * Get the display Asr time. With proper madhab selection (school=0/1),
 * the AlAdhan API already returns the correct Asr time, so no adjustment is needed.
 * Returns "HH:MM" format.
 */
export function getDisplayAsrTime(apiAsrTime: string): string {
  return parseTime(apiAsrTime);
}

/* ── Makruh windows ────────────────────────────────────────────────────────
 * Times when praying (and by extension scheduling focused work that would
 * run into prayer) is disliked:
 *   sunrise: sunrise → sunrise+20min — the forbidden stretch is AFTER the
 *            listed sunrise time (sun climbing a spear-length clear of the
 *            horizon). Fajr itself is valid until sunrise.
 *   zawaal:  solar noon ±5min — solar noon is approximated as the midpoint
 *            between sunrise and maghrib (true istiwa)
 *   sunset:  maghrib−20min → maghrib (sun yellowing until it sets — Asr of
 *            the day is still permitted but sinful to delay into it)
 * No makruh exists inside Dhuhr's window (zawaal precedes it), inside
 * Maghrib's window (maghrib→isha is fine — awwabin), or inside Isha's.
 * All values are minutes-since-midnight in the prayer timezone.
 */
export interface MakruhWindow {
  key: "sunrise" | "zawaal" | "sunset";
  label: string;
  start: number;
  end: number;
}

export function makruhWindows(timings: PrayerTimings): MakruhWindow[] {
  const sunrise = parseMinutes(timings.sunrise);
  const maghrib = parseMinutes(timings.maghrib);
  const zawaal = Math.round((sunrise + maghrib) / 2);
  return [
    { key: "sunrise", label: "Sunrise", start: sunrise, end: sunrise + 20 },
    { key: "zawaal", label: "Zawaal", start: zawaal - 5, end: zawaal + 5 },
    { key: "sunset", label: "Sunset", start: maghrib - 20, end: maghrib },
  ];
}

/** The makruh window currently in effect, if any. */
export function activeMakruh(currentMinutes: number, timings: PrayerTimings): MakruhWindow | null {
  return makruhWindows(timings).find((w) => currentMinutes >= w.start && currentMinutes < w.end) ?? null;
}

/** The next makruh window starting after `currentMinutes`, if any today. */
export function nextMakruh(currentMinutes: number, timings: PrayerTimings): MakruhWindow | null {
  return makruhWindows(timings).find((w) => w.start > currentMinutes) ?? null;
}

/**
 * The effective countdown end for an open prayer window: the earlier of the
 * window's true end and the start of the next makruh window inside it.
 * Fajr counts down to sunrise; Asr to maghrib−20 (the sunset makruh).
 * Returns the raw minute value; `isMakruhBound` flags why it was shortened.
 */
export function effectiveWindowEnd(
  prayer: PrayerKey,
  currentMinutes: number,
  timings: PrayerTimings,
): { end: number; isMakruhBound: boolean } {
  const end = getPrayerWindowEnd(prayer, timings);
  const makruh = makruhWindows(timings).find(
    (w) => w.start > currentMinutes && w.start < end,
  );
  return makruh ? { end: makruh.start, isMakruhBound: true } : { end, isMakruhBound: false };
}

/** Does the [start, end) minute range overlap any makruh window? */
export function overlapsMakruh(startMin: number, endMin: number, timings: PrayerTimings): boolean {
  return makruhWindows(timings).some((w) => startMin < w.end && endMin > w.start);
}

/**
 * Check if a prayer time falls in the "Makruh" (disliked) window.
 * Makruh times for prayer:
 * - Sunrise to ~15 min after (about when the sun is rising)
 * - Noon (when sun is at zenith, ~5 min before dhuhr to dhuhr)
 * - Sunset (maghrib time to ~5 min after, when sun is setting)
 *
 * For our purposes, we'll consider a prayer as prayed in Makruh time if:
 * - The prayer was marked during the last 10 minutes before the next prayer
 *   (i.e., prayed right at the closing of the window)
 *
 * Actually, the standard Makruh times are:
 * 1. When the sun is rising (sunrise to ~15 min after)
 * 2. When the sun is at its zenith (noon, ~5 min before dhuhr)
 * 3. When the sun is setting (maghrib time, ~5 min after)
 *
 * But since we're tracking when the user MARKED the prayer (not when they actually prayed),
 * we'll use a simpler heuristic: if the prayer was marked within the last 20 minutes
 * of the prayer window, it's considered "close to Makruh" / prayed late.
 */
export function isPrayedInMakruhTime(
  prayer: PrayerKey,
  markedMinutes: number,
  timings: PrayerTimings,
): boolean {
  switch (prayer) {
    case "fajr": {
      // Makruh: prayed at or after sunrise (too late)
      const sunrise = parseMinutes(timings.sunrise);
      return markedMinutes >= sunrise;
    }
    case "dhuhr": {
      // Makruh: prayed in the last 10 min before Asr
      const asr = parseMinutes(timings.asr);
      return markedMinutes >= asr - 10;
    }
    case "asr": {
      // Makruh: prayed in the last portion before maghrib (sunset)
      const maghrib = parseMinutes(timings.maghrib);
      return markedMinutes >= maghrib - 10;
    }
    case "maghrib": {
      // Makruh: prayed more than a few minutes after maghrib (during sunset)
      const maghrib = parseMinutes(timings.maghrib);
      return markedMinutes >= maghrib + 5 && markedMinutes <= maghrib + 15;
    }
    case "isha": {
      // Not typically Makruh — Isha can be prayed until fajr
      return false;
    }
    default:
      return false;
  }
}

/**
 * Calculate the current streak (consecutive days where all 5 prayers were prayed).
 *
 * Per the "benefit of the doubt" principle: a partial day (e.g., 2/5 logged) does NOT
 * break the streak — the unmarked prayers are assumed prayed. The streak only breaks
 * when a past day has ZERO prayers logged (the user was completely inactive).
 *
 * @param prayerLogsByDate - Map of "YYYY-MM-DD" -> array of prayer logs for that day
 * @param todayStr - Today's date string "YYYY-MM-DD"
 * @returns The streak count (0 if today not complete, counts back from yesterday)
 */
export function calculateStreak(
  prayerLogsByDate: Map<string, Array<{ status: string }>>,
  todayStr: string,
): number {
  let streak = 0;

  // Start from today and go backwards
  const today = new Date(todayStr + "T00:00:00");

  for (let i = 0; i < 365; i++) {
    const checkDate = new Date(today);
    checkDate.setDate(checkDate.getDate() - i);
    const dateStr = `${checkDate.getFullYear()}-${String(checkDate.getMonth() + 1).padStart(2, "0")}-${String(checkDate.getDate()).padStart(2, "0")}`;

    const logs = prayerLogsByDate.get(dateStr) || [];
    // Count prayers that are prayed or excused — an excused
    // day (menstruation/illness/travel) never breaks a streak.
    const prayedCount = logs.filter(
      (l) => l.status === "prayed" || l.status === "excused",
    ).length;
    // An explicit 'missed' is a mark, not an unmark — benefit of the doubt
    // covers UNMARKED prayers only. A day with a real miss can never be
    // "all 5 prayed", so 1 prayed + 4 missed must not count as complete.
    const hasMissed = logs.some((l) => l.status === "missed");

    if (prayedCount === 5 || (prayedCount > 0 && !hasMissed)) {
      // Complete day, or partial day with no explicit misses — benefit of
      // the doubt: unmarked/pending prayers are assumed prayed.
      streak++;
    } else if (i === 0) {
      // Today is still forming — a miss today can't yet end a run that
      // is counted back from yesterday.
      continue;
    } else {
      // Past day either has an explicit miss or no logs at all — the
      // consecutive run of complete days is over.
      break;
    }
  }

  return streak;
}

/**
 * Calculate the best (longest) streak of consecutive complete days.
 * Uses the same "benefit of the doubt" principle as calculateStreak:
 * a partial day counts as complete (unmarked prayers assumed prayed).
 * Scans the full log history backwards from today.
 */
export function calculateBestStreak(
  prayerLogsByDate: Map<string, Array<{ status: string }>>,
  todayStr: string,
): number {
  let best = 0;
  let current = 0;

  // Walk backwards from today, checking each date for a complete day
  const today = new Date(todayStr + "T00:00:00");
  for (let i = 0; i < 3650; i++) {
    const checkDate = new Date(today);
    checkDate.setDate(checkDate.getDate() - i);
    const dateStr = `${checkDate.getFullYear()}-${String(checkDate.getMonth() + 1).padStart(2, "0")}-${String(checkDate.getDate()).padStart(2, "0")}`;

    const logs = prayerLogsByDate.get(dateStr) || [];
    const prayedCount = logs.filter(
      (l) => l.status === "prayed" || l.status === "excused",
    ).length;
    const hasMissed = logs.some((l) => l.status === "missed");

    if (prayedCount >= 1 && !hasMissed) {
      // Activity with no explicit miss counts as a complete day —
      // unmarked prayers assumed prayed (benefit of the doubt).
      current++;
      if (current > best) best = current;
    } else if (i === 0) {
      // Today is still forming — skip, don't break the historical run.
      continue;
    } else {
      current = 0;
    }
  }

  return best;
}
