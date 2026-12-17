import Dexie, { type Table } from "dexie";

export interface CachedEvent {
  id: string;
  userId: string;
  title: string;
  details?: string | null;
  startAt: string;
  endAt: string | null;
  type: string;
  color: string | null;
  recurrenceRule?: string | null;
  seriesId?: string | null;
  createdVia?: string | null;
  hangoutWith?: string | null;
  hangoutFriendId?: string | null;
  notify?: boolean;
  sharePublic?: boolean;
  notifiedAt?: string | null;
  _dateKey: string; // YYYY-MM-DD for quick lookup by day
  _cachedAt: number; // timestamp when cached
}

export interface CachedPrayerLog {
  id: string;
  userId: string;
  date: string;
  prayerName: string;
  status: string;
  wentToMasjid: boolean | null;
  lastCheckinAt: string | null;
  _cachedAt: number;
}

export interface CachedPrayerTimes {
  date: string; // YYYY-MM-DD
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
  madhab?: string | null;
  locationSet?: boolean;
  _cachedAt: number;
}

export interface CachedAnalytics {
  id: string; // always "current" — single record
  data: unknown;
  _cachedAt: number;
}

export interface CachedFriends {
  id: string; // always "current" — single record
  data: unknown;
  _cachedAt: number;
}

export interface CachedQadaa {
  id: string; // always "current" — single record
  data: unknown;
  _cachedAt: number;
}

export interface CachedSunnahLog {
  id: string; // composite: date_sunnahKey
  date: string;
  sunnahKey: string;
  prayed: boolean;
  _cachedAt: number;
}

export interface CachedGoal {
  id: string;
  userId: string;
  parentId: string | null;
  title: string;
  description: string | null;
  status: string;
  goalType?: string;
  targetDate?: string | null;
  progressCurrent?: number;
  progressTarget?: number | null;
  tags?: string[] | null;
  sessionsTarget?: number | null;
  checklist?: { id: string; text: string; done: boolean }[] | null;
  hiddenFromToday?: boolean;
  homeworkId?: string | null;
  sortOrder: number;
  color: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  _cachedAt: number;
}

export interface CachedHomework {
  id: string;
  title: string;
  description: string | null;
  classId: string | null;
  dueDate: string; // YYYY-MM-DD — indexed for fast date-range lookups
  dueTime: string | null;
  priority: string;
  status: string;
  kind: string;
  plannedDate?: string | null;
  plannedStartTime?: string | null;
  plannedEndTime?: string | null;
  estimatedMinutes?: number | null;
  plannedEventId?: string | null;
  seriesId?: string | null;
  subtasks?: Array<{ id: string; title: string; done: boolean }>;
  notified3dAt?: string | null;
  notified1dAt?: string | null;
  notifiedMorningAt?: string | null;
  completedAt: string | null;
  _pending?: boolean;
  _cachedAt: number;
}

export interface CachedClass {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  sortOrder: number;
  _cachedAt: number;
}

export interface CachedHabit {
  id: string;
  name: string;
  description: string | null;
  frequency: string;
  timeOfDay?: string | null;
  reminderTime?: string | null;
  color: string;
  targetCount: number;
  archived: boolean;
  sortOrder: number;
  _cachedAt: number;
}

export interface CachedHabitLog {
  id: string;
  habitId: string;
  date: string; // YYYY-MM-DD
  count: number;
  _cachedAt: number;
}

export interface CachedNote {
  id: string;
  title: string | null;
  content: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  _cachedAt: number;
}

// Manifest entry for an explicitly downloaded talk.
// The cacheKey is the normalized audioCacheKey() so we can match Cache API entries.
export interface CachedTalkDownload {
  cacheKey: string;       // normalized audioCacheKey — primary key
  talkId: string;         // talk UUID from DB
  title: string;          // for display in storage management UI
  size: number;           // bytes stored in Cache API (approx)
  cachedAt: number;       // timestamp — for LRU eviction
  lastPlayedAt: number;   // timestamp — for LRU eviction
}

export interface LocalWorkoutSession {
  id: string;
  userId?: string | null;
  dayId: string | null;
  dayName: string;
  startedAt: string;
  endedAt?: string | null;
  endedReason?: string | null;
  exerciseOrder?: Record<string, number>;
  readiness?: { sleepHours?: number; energy?: number; soreness?: number; stress?: number };
  syncState: "pending" | "synced" | "error";
  syncError?: string | null;
  updatedAt: string;
}

export interface LocalWorkoutSet {
  id: string; // sessionId:slug:setIndex
  sessionId: string;
  slug: string;
  setIndex: number;
  weight: string;
  reps: number | null;
  rir?: number | null;
  setType?: "warmup" | "working" | "failure";
  variation?: string | null;
  side?: "left" | "right" | "both" | null;
  loggedAt?: string;
  restAfterSec?: number | null;
  pain?: number | null;
  techniqueFlag?: string | null;
  isPartial?: boolean;
  done: boolean;
  /** Set when `weight` is guaranteed to be canonical kg. Legacy drafts stored
   * raw display-unit input; the sync sweeper converts those before pushing. */
  wKg?: boolean;
  updatedAt: string;
}

export interface LocalProgressPhoto {
  id: string;
  takenAt: string;
  angle: "front" | "side" | "back" | "flexFront" | "flexBack" | "other";
  weightKg?: number | null;
  note?: string | null;
  photoData: string; // data URL — downscaled ~1280px webp
  photoMime: string;
  pose?: number[][] | null; // 33 MediaPipe landmarks, normalized
  worldPose?: number[][] | null; // 33 world landmarks [x,y,z] meters
  analysis?: { shirtless?: boolean | null; skinRatio?: number | null; matchScore?: number | null } | null;
  syncState: "pending" | "synced" | "error";
  syncError?: string | null;
  updatedAt: string;
}

class WaqtOfflineDB extends Dexie {
  events!: Table<CachedEvent, string>;
  prayerLogs!: Table<CachedPrayerLog, string>;
  prayerTimes!: Table<CachedPrayerTimes, string>;
  analytics!: Table<CachedAnalytics, string>;
  friends!: Table<CachedFriends, string>;
  qadaa!: Table<CachedQadaa, string>;
  sunnahLogs!: Table<CachedSunnahLog, string>;
  goals!: Table<CachedGoal, string>;
  homework!: Table<CachedHomework, string>;
  classes!: Table<CachedClass, string>;
  habits!: Table<CachedHabit, string>;
  habitLogs!: Table<CachedHabitLog, string>;
  notes!: Table<CachedNote, string>;
  talkDownloads!: Table<CachedTalkDownload, string>;
  workoutSessions!: Table<LocalWorkoutSession, string>;
  workoutSets!: Table<LocalWorkoutSet, string>;
  progressPhotos!: Table<LocalProgressPhoto, string>;

  constructor() {
    super("waqt-offline-data");
    this.version(1).stores({
      // Index _dateKey for fast day lookups, id is primary key
      events: "id, _dateKey, userId",
      // Index date for fast day lookups
      prayerLogs: "id, date, userId, prayerName",
      // Index date for fast day lookups
      prayerTimes: "date",
      // Single-record stores — always "current"
      analytics: "id",
      friends: "id",
      qadaa: "id",
      // Index date for fast day lookups
      sunnahLogs: "id, date",
      // Index parentId for tree building
      goals: "id, parentId, userId",
    });
    // v2: add homework + classes stores for offline homework tracking
    this.version(2).stores({
      events: "id, _dateKey, userId",
      prayerLogs: "id, date, userId, prayerName",
      prayerTimes: "date",
      analytics: "id",
      friends: "id",
      qadaa: "id",
      sunnahLogs: "id, date",
      goals: "id, parentId, userId",
      // Index dueDate for fast date-range lookups, status for filtering pending/completed
      homework: "id, dueDate, status, classId",
      classes: "id, sortOrder",
    });
    // v3: add habits, habitLogs, notes stores for the unified Goals page
    this.version(3).stores({
      events: "id, _dateKey, userId",
      prayerLogs: "id, date, userId, prayerName",
      prayerTimes: "date",
      analytics: "id",
      friends: "id",
      qadaa: "id",
      sunnahLogs: "id, date",
      goals: "id, parentId, userId",
      homework: "id, dueDate, status, classId",
      classes: "id, sortOrder",
      // Index date for habit log lookups, habitId for filtering
      habits: "id, sortOrder, archived",
      habitLogs: "id, habitId, date, [habitId+date]",
      notes: "id, updatedAt, pinned",
    });
    // v4: add talkDownloads store for offline audio manifest (LRU eviction + size tracking)
    this.version(4).stores({
      events: "id, _dateKey, userId",
      prayerLogs: "id, date, userId, prayerName",
      prayerTimes: "date",
      analytics: "id",
      friends: "id",
      qadaa: "id",
      sunnahLogs: "id, date",
      goals: "id, parentId, userId",
      homework: "id, dueDate, status, classId",
      classes: "id, sortOrder",
      habits: "id, sortOrder, archived",
      habitLogs: "id, habitId, date, [habitId+date]",
      notes: "id, updatedAt, pinned",
      // cacheKey is primary key, talkId for lookup, cachedAt/lastPlayedAt for LRU eviction
      talkDownloads: "cacheKey, talkId, cachedAt, lastPlayedAt",
    });
    // v5: device-first active workout state. The server becomes a sync target,
    // not a prerequisite for starting/logging a workout.
    this.version(5).stores({
      events: "id, _dateKey, userId",
      prayerLogs: "id, date, userId, prayerName",
      prayerTimes: "date",
      analytics: "id",
      friends: "id",
      qadaa: "id",
      sunnahLogs: "id, date",
      goals: "id, parentId, userId",
      homework: "id, dueDate, status, classId",
      classes: "id, sortOrder",
      habits: "id, sortOrder, archived",
      habitLogs: "id, habitId, date, [habitId+date]",
      notes: "id, updatedAt, pinned",
      talkDownloads: "cacheKey, talkId, cachedAt, lastPlayedAt",
      workoutSessions: "id, dayId, startedAt, syncState, updatedAt",
      workoutSets: "id, sessionId, slug, [sessionId+slug], updatedAt",
    });
    // v6: guided progress photos — device-first capture, server is a sync target.
    this.version(6).stores({
      events: "id, _dateKey, userId",
      prayerLogs: "id, date, userId, prayerName",
      prayerTimes: "date",
      analytics: "id",
      friends: "id",
      qadaa: "id",
      sunnahLogs: "id, date",
      goals: "id, parentId, userId",
      homework: "id, dueDate, status, classId",
      classes: "id, sortOrder",
      habits: "id, sortOrder, archived",
      habitLogs: "id, habitId, date, [habitId+date]",
      notes: "id, updatedAt, pinned",
      talkDownloads: "cacheKey, talkId, cachedAt, lastPlayedAt",
      workoutSessions: "id, dayId, startedAt, syncState, updatedAt",
      workoutSets: "id, sessionId, slug, [sessionId+slug], updatedAt",
      progressPhotos: "id, takenAt, angle, syncState, updatedAt",
    });
    // Another tab upgraded the schema — release our connection so its
    // open() doesn't hang in `blocked` forever (which would stall the whole
    // data path, including the API fetch that follows the IDB read).
    this.on("versionchange", () => {
      this.close({ disableAutoOpen: true });
    });
    this.on("blocked", () => {
      // This tab is the blocker: an old connection we hold is stalling a
      // newer tab's upgrade. Same release.
      this.close({ disableAutoOpen: true });
    });
  }
}

// Singleton — reuse across all hooks
let dbInstance: WaqtOfflineDB | null = null;

export function getOfflineDB(): WaqtOfflineDB {
  if (typeof window === "undefined") {
    throw new Error("OfflineDB can only be used in the browser");
  }
  if (!dbInstance) {
    dbInstance = new WaqtOfflineDB();
  }
  return dbInstance;
}

// ─── Helper: clear all cached data (e.g. on logout) ───
export async function clearOfflineCache(): Promise<void> {
  try {
    const db = getOfflineDB();
    await Promise.all([
      db.events.clear(),
      db.prayerLogs.clear(),
      db.prayerTimes.clear(),
      db.analytics.clear(),
      db.friends.clear(),
      db.qadaa.clear(),
      db.sunnahLogs.clear(),
      db.goals.clear(),
      db.homework.clear(),
      db.classes.clear(),
      db.habits.clear(),
      db.habitLogs.clear(),
      db.notes.clear(),
      db.talkDownloads.clear(),
      db.workoutSessions.clear(),
      db.workoutSets.clear(),
      // Body photos are the most sensitive rows here — a pending/error row
      // surviving logout would be uploaded under the NEXT account by
      // syncPendingWorkouts (which has no userId check).
      db.progressPhotos.clear(),
    ]);
  } catch {
    // non-critical
  }
}

// ─── Prune old completed homework to prevent unbounded growth ───
// Completed homework older than 30 days is deleted from the cache.
export async function pruneOldHomeworkCache(): Promise<void> {
  try {
    const db = getOfflineDB();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);
    const cutoffStr = cutoff.toISOString();
    // Delete completed homework older than 30 days
    await db.homework
      .where("status")
      .equals("completed")
      .and((hw) => hw.completedAt != null && hw.completedAt < cutoffStr)
      .delete();
  } catch {
    // non-critical
  }
}

// ─── Prune old events, prayer logs, and prayer times to prevent unbounded growth ───
// Events older than 90 days are deleted.
// Prayer logs older than 90 days are deleted.
// Prayer times older than 60 days (keep current + last month) are deleted.
// Run this on app mount to keep the cache bounded.
export async function pruneOldCache(): Promise<void> {
  try {
    const db = getOfflineDB();
    const now = Date.now();
    const eventCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
    const logCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0]; // YYYY-MM-DD
    const timesCutoff = new Date(now - 60 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0]; // YYYY-MM-DD

    await Promise.all([
      // Events: delete by _dateKey older than 90 days
      db.events
        .where("_dateKey")
        .below(eventCutoff.split("T")[0])
        .delete(),
      // Prayer logs: delete by date older than 90 days
      db.prayerLogs
        .where("date")
        .below(logCutoff)
        .delete(),
      // Prayer times: delete by date older than 60 days
      db.prayerTimes
        .where("date")
        .below(timesCutoff)
        .delete(),
      // Sunnah logs: delete by date older than 90 days
      db.sunnahLogs
        .where("date")
        .below(logCutoff)
        .delete(),
      // Habit logs: delete by date older than 90 days
      db.habitLogs
        .where("date")
        .below(logCutoff)
        .delete(),
    ]);
  } catch {
    // non-critical
  }
}
