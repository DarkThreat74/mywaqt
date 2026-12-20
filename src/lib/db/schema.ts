/**
 * Drizzle schema — single source of truth for the database.
 * Translated from the Waqt spec section 3 (Database Schema).
 *
 * See CODEBASE_PATTERNS.md §8 (Schema Discipline):
 * - Single-file schema, idempotent migrations
 * - TS types match DB schema exactly
 * - After schema changes, run `pnpm drizzle-kit generate` and tell the user
 *   to run the migration against their Neon database.
 */

import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  time,
  date,
  integer,
  numeric,
  doublePrecision,
  varchar,
  uniqueIndex,
  index,
  primaryKey,
  pgEnum,
  jsonb,
  customType,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Postgres bytea — driver round-trips as "\\x<hex>" text on the Neon HTTP path.
const bytea = customType<{ data: Buffer; driverData: string }>({
  dataType() { return 'bytea'; },
  toDriver: (v) => `\\x${v.toString('hex')}`,
  fromDriver: (v) => {
    if (Buffer.isBuffer(v)) return v;
    if (typeof v === 'string') {
      if (v.startsWith('\\x')) return Buffer.from(v.slice(2), 'hex');
      // Tolerate base64 payloads written before the bytea migration.
      return Buffer.from(v, 'base64');
    }
    return Buffer.alloc(0);
  },
});

export interface UiPrefs {
  theme?: 'light' | 'dark' | 'system';
  funfactDisabled?: boolean;
  skin?: 'classic' | 'sketchbook';
  plat?: 'auto' | 'ios' | 'android';
  drawn?: boolean;
  font?: 'serif' | 'hand';
  size?: 'compact' | 'regular';
  colour?: 'ink' | 'soft';
  calm?: boolean;
  // Fitness profile — strength-ratio + BMI inputs live on the user record so
  // they follow the account, not the browser.
  bodyWeightKg?: number;
  heightCm?: number;
  weightUpdatedAt?: string; // weekly weight check-in timestamp
  unitWeight?: 'kg' | 'lb';
  unitHeight?: 'cm' | 'ft';
  sex?: 'm' | 'f';          // needed for Wilks/DOTS coefficients
  bodyfatPct?: number;      // optional — enables FFMI
  birthYear?: number;      // age-aware recovery/standards without storing DOB
  // Where the user left off reading — syncs across devices.
  quranPosition?: { surah: number; ayah: number; w?: number; updatedAt?: string };
}

// ─── Enums ───

export const subscriptionTier = pgEnum('subscription_tier', ['free', 'plus']);

export const prayerName = pgEnum('prayer_name', [
  'fajr',
  'dhuhr',
  'asr',
  'maghrib',
  'isha',
]);

export const prayerStatus = pgEnum('prayer_status', [
  'pending',
  'prayed',
  'missed',
  'assumed_prayed',
  // Deliberate pause — menstruation, illness, travel. Keeps the streak alive
  // (benefit of the doubt) without counting as a completed prayer.
  'excused',
]);

export const eventType = pgEnum('event_type', ['block', 'task', 'reminder', 'hangout']);

export const userRole = pgEnum('user_role', ['user', 'admin']);

// ─── Users ───

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').unique().notNull(),
  passwordHash: text('password_hash').notNull(),
  // Display name — collected during onboarding, used in public calendar URL and header
  displayName: text('display_name'),
  // First name — used in prayer friends dashboard
  firstName: text('first_name'),
  // Last name + middle initial — friends-view disambiguation (Muhammad A. /
  // Muhammad A.K. when first names collide); never shown to strangers.
  lastName: text('last_name'),
  middleInitial: text('middle_initial'),
  // Wizard position — lets onboarding resume after logout/device change.
  onboardingStep: text('onboarding_step'),
  phone: text('phone'),
  phoneVerified: boolean('phone_verified').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  subscriptionTier: subscriptionTier('subscription_tier').default('free').notNull(),
  onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
  role: userRole('role').default('user').notNull(),
  // Public calendar share token — null = sharing disabled, non-null = public read-only calendar at /user/[name]/[token]
  publicShareToken: text('public_share_token').unique(),
  // Public portal visibility settings — enforced server-side on every public request
  shareFutureDays: integer('share_future_days').default(30).notNull(),
  sharePastDays: integer('share_past_days').default(0).notNull(),
  shareShowEvents: boolean('share_show_events').default(true).notNull(),
  shareShowEventDetails: boolean('share_show_event_details').default(true).notNull(),
  shareShowPrayerTimes: boolean('share_show_prayer_times').default(true).notNull(),
  // Sessions (JWTs) issued before this instant are rejected — set on password
  // reset/change so a stolen session dies immediately instead of living out
  // its 7-day expiry.
  sessionsValidAfter: timestamp('sessions_valid_after', { withTimezone: true }),
  // 6-character prayer share code — share with friends to let them see your prayer streaks
  prayerCode: text('prayer_code').unique(),
  // Unique @handle — IG-style identity for people search and games. Nullable:
  // legacy users claim one via the catch-up sheet; uniqueness enforced by a
  // case-insensitive unique index in the migration.
  handle: text('handle'),
  // Profile photo — a tiny client-downscaled image stored as a data: URL
  // (128px webp ≈ 6KB). Shown to friends; no separate object storage needed.
  avatarUrl: text('avatar_url'),
  // Nav/tool tabs the user chose to hide (keys: 'messages', tool hrefs like '/qibla').
  hiddenTabs: text('hidden_tabs').array(),
  // Roaming UI preferences — the reason localStorage prefs "reset" across
  // devices/logins is that they never had a server home. theme: explicit
  // light/dark or 'system'; funfactDisabled kills the knowledge cards.
  uiPrefs: jsonb('ui_prefs').$type<UiPrefs>(),
  // Scheduled account deletion — non-null means the account will be fully
  // deleted 5h after this instant unless the user cancels first.
  deletionScheduledAt: timestamp('deletion_scheduled_at', { withTimezone: true }),
}, (table) => [
  index('users_role_idx').on(table.role),
  index('users_created_at_idx').on(table.createdAt),
]);

// ─── Prayer Friends (share streak access via code, with accept/reject flow) ───

export const prayerFriendStatus = pgEnum('prayer_friend_status', ['pending', 'accepted', 'rejected', 'expired']);

export const prayerFriends = pgTable(
  'prayer_friends',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // The user who sent the friend request
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // The user who received the request
    friendId: uuid('friend_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    status: prayerFriendStatus('status').default('pending').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    // When the request was accepted or rejected
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    // Recipient chose "later" — toast resurfaces once this passes
    dismissedUntil: timestamp('dismissed_until', { withTimezone: true }),
    // Owner-set label — "how I know them" (save Mahmud as "Muhammad").
    // Shown instead of their real name in the friends list only.
    nickname: text('nickname'),
    // Owner hides this friend from the weekly leaderboard — stays a friend,
    // still messageable, just un-ranked.
    hiddenFromLeague: boolean('hidden_from_league').default(false).notNull(),
  },
  (table) => [
    uniqueIndex('prayer_friends_user_friend_idx').on(table.userId, table.friendId),
    index('prayer_friends_friend_status_idx').on(table.friendId, table.status),
  ],
);

// ─── Prayer Reminders (friend → friend nudge, deduped per prayer per day) ───

export const prayerReminders = pgTable(
  'prayer_reminders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // The friend who tapped "remind"
    senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // The friend being reminded
    recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // Date in the RECIPIENT's timezone (YYYY-MM-DD) — matches prayer_log.date semantics
    date: date('date').notNull(),
    prayerName: prayerName('prayer_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    // How many times this salah was nudged today — capped at 3, 2min apart.
    sendCount: integer('send_count').default(1).notNull(),
    // Set when the recipient marks the prayer — powers the "make dua" prompt.
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    // The dua the reminded friend sent back, if any.
    duaText: text('dua_text'),
    duaAt: timestamp('dua_at', { withTimezone: true }),
  },
  (table) => [
    // One row per sender per prayer per day — sendCount tracks repeats
    uniqueIndex('prayer_reminders_sender_recipient_date_prayer_idx').on(
      table.senderId,
      table.recipientId,
      table.date,
      table.prayerName,
    ),
    index('prayer_reminders_recipient_idx').on(table.recipientId, table.date),
  ],
);

// ─── Friend Messages (1:1 chat between accepted prayer friends) ───
// No separate conversations table — a thread is just the filtered pair.
// Authorization is enforced in the API (accepted prayer_friends row required).

export const friendMessages = pgTable(
  'friend_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    replyToId: uuid('reply_to_id'),
    // Postcard payload — e.g. { kind: 'friend-share', url, name, skin? }.
    // Rendered by the postcard desk; plain chat view shows the link text.
    attachment: jsonb('attachment'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    readAt: timestamp('read_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('friend_messages_pair_idx').on(table.recipientId, table.senderId, table.createdAt),
    index('friend_messages_sender_pair_idx').on(table.senderId, table.recipientId, table.createdAt),
    index('friend_messages_recipient_unread_idx').on(table.recipientId, table.readAt),
  ],
);

// ─── Prayer Cheers (one-tap "mashaAllah" to a friend, deduped per day) ───

export const prayerCheers = pgTable(
  'prayer_cheers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // Date in the RECIPIENT's timezone (YYYY-MM-DD)
    date: date('date').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prayer_cheers_sender_recipient_date_idx').on(
      table.senderId,
      table.recipientId,
      table.date,
    ),
    index('prayer_cheers_recipient_idx').on(table.recipientId, table.date),
  ],
);

// ─── Prayer Day Completions (first time a user completes all 5 for a date) ───
// Powers: shared streaks, "friend completed all 5" notifications (dedupe),
// challenge progress. Inserted once per user/date via ON CONFLICT DO NOTHING.

export const prayerDayCompletions = pgTable(
  'prayer_day_completions',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prayer_day_completions_user_date_idx').on(table.userId, table.date),
    index('prayer_day_completions_date_idx').on(table.date),
  ],
);

// ─── Prayer Friend Streaks (shared streak: both completed the same date) ───

export const prayerFriendStreaks = pgTable(
  'prayer_friend_streaks',
  {
    // Canonical pair ordering: userLowId < userHighId
    userLowId: uuid('user_low_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    userHighId: uuid('user_high_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    streak: integer('streak').default(0).notNull(),
    bestStreak: integer('best_streak').default(0).notNull(),
    // Last matched date (YYYY-MM-DD in each user's own timezone)
    lastDate: date('last_date'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userLowId, table.userHighId] })],
);

// ─── Prayer Invites (shareable deep links) ───

export const prayerInvites = pgTable(
  'prayer_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    inviterId: uuid('inviter_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // SHA-256 hex of the URL token — raw token is never stored
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prayer_invites_token_hash_idx').on(table.tokenHash),
    index('prayer_invites_inviter_idx').on(table.inviterId),
  ],
);

// ─── Quran 1v1 Matches (seeded rounds, server-timestamped answers) ──────
// A match is a fixed sequence of verse indexes derived from `seed` — both
// players get identical questions without any realtime transport.

export const quranMatches = pgTable(
  'quran_matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creatorId: uuid('creator_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    opponentId: uuid('opponent_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    game: text('game').notNull().default('trace'), // 'trace' (AyaTrace) | 'mutashabih'
    difficulty: text('difficulty').notNull(), // 'easy'|'medium'|'advanced'|'elite'
    rounds: integer('rounds').notNull(), // total rounds (best-of)
    seed: integer('seed').notNull(),
    status: text('status').default('pending').notNull(), // pending|active|done|declined|expired
    winnerId: uuid('winner_id'),
    // 'completed' | 'aborted' | 'forfeited' — who ended it and how
    endReason: text('end_reason'),
    forfeitedBy: uuid('forfeited_by'),
    // Ranked points settle once on completion — flips true when applied so a
    // lazy-re-resolve can never double-pay.
    rated: boolean('rated').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [
    index('quran_matches_opponent_idx').on(table.opponentId, table.status),
    index('quran_matches_creator_idx').on(table.creatorId, table.status),
  ],
);

// Ranked Quran Challenge rating — Elite mode only. One row per user;
// points persist across sessions ("leave, come back, keep climbing").
export const quranRatings = pgTable(
  'quran_ratings',
  {
    userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
    rating: integer('rating').notNull().default(0),
    played: integer('played').notNull().default(0),
    correct: integer('correct').notNull().default(0),
    streak: integer('streak').notNull().default(0),
    bestStreak: integer('best_streak').notNull().default(0),
    // Consecutive wrong answers — at 4+, losses soften to the mercy floor.
    lossStreak: integer('loss_streak').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
);

// Mutashabih shares the quran_ratings ladder with AyaTrace — one collective
// rank across both games (mode-weighted deltas, see its rating route).

// Every rating change on the shared ladder — solo answers and match settles —
// so match history can show rating-at-the-time and deltas like a chess.com log.
export const quranRatingEvents = pgTable(
  'quran_rating_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // Null for solo answers; set for 1v1 settles (win/loss/draw/forfeit/abort).
    matchId: uuid('match_id').references(() => quranMatches.id, { onDelete: 'cascade' }),
    game: text('game').notNull().default('trace'), // 'trace' | 'mutashabih'
    source: text('source').notNull(), // 'solo' | 'match' | 'forfeit' | 'abort'
    // Solo only: corpus verse index (trace) or family index (mutashabih) +
    // the mutashabih mode that produced the delta.
    verseIdx: integer('verse_idx'),
    mode: text('mode'),
    correct: boolean('correct'),
    ms: integer('ms'),
    delta: integer('delta').notNull(),
    ratingAfter: integer('rating_after').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('quran_rating_events_user_idx').on(table.userId, table.createdAt)],
);

export const quranMatchRounds = pgTable(
  'quran_match_rounds',
  {
    matchId: uuid('match_id').notNull().references(() => quranMatches.id, { onDelete: 'cascade' }),
    round: integer('round').notNull(), // 1-based
    verseIdx: integer('verse_idx').notNull(), // index into /data/quran.json corpus
    creatorReadyAt: timestamp('creator_ready_at', { withTimezone: true }),
    opponentReadyAt: timestamp('opponent_ready_at', { withTimezone: true }),
    // Both seen the ayah once this is set — clients count elapsed from here
    startedAt: timestamp('started_at', { withTimezone: true }),
    creatorCorrect: boolean('creator_correct'),
    creatorMs: integer('creator_ms'),
    opponentCorrect: boolean('opponent_correct'),
    opponentMs: integer('opponent_ms'),
    winnerId: uuid('winner_id'), // null = draw (both wrong)
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.matchId, table.round] })],
);

// ─── Prayer Settings (per-user location + calculation) ───

export const prayerSettings = pgTable('prayer_settings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  latitude: numeric('latitude', { precision: 9, scale: 6 }).notNull(),
  longitude: numeric('longitude', { precision: 9, scale: 6 }).notNull(),
  timezone: text('timezone').notNull(),
  // AlAdhan method ID, 2 = ISNA
  calculationMethod: integer('calculation_method').default(2).notNull(),
  // 'standard' or 'hanafi' — affects Asr calculation
  madhab: text('madhab').default('hanafi'),
  // ── Friends visibility controls (privacy-preserving defaults) ──
  // Streak is visible by default; today's detailed per-prayer status and
  // sunnah logs are hidden by default. Users opt in to share more.
  friendsSeeStreak: boolean('friends_see_streak').default(true).notNull(),
  friendsSeeTodayStatus: boolean('friends_see_today_status').default(true).notNull(),
  friendsSeeSunnah: boolean('friends_see_sunnah').default(false).notNull(),
  friendsSeeMasjidPct: boolean('friends_see_masjid_pct').default(true).notNull(),
  friendsSearchable: boolean('friends_searchable').default(true).notNull(),
  // Friends are opt-in: until activated, nobody can add you and you can't
  // add anyone. Users with an existing friendship are implicitly activated.
  friendsActive: boolean('friends_active').default(false).notNull(),
  // Opt-in: push me when an accepted friend completes all 5 prayers today
  friendsNotifyComplete: boolean('friends_notify_complete').default(false).notNull(),
  // 'male' | 'female' — captured in onboarding; gates hayd tracking
  gender: text('gender'),
  haydTracking: boolean('hayd_tracking').default(false).notNull(),
  // Selected masjid for iqamah times (external directory id or 'manual')
  masjidExternalId: text('masjid_external_id'),
  masjidName: text('masjid_name'),
  // Iqamah config: directory offsets/fixed arrays (fajr..isha order) or manual per-prayer times
  masjidIqamah: jsonb('masjid_iqamah').$type<{
    manual?: Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', string>>;
    fixed?: (string | null)[];
    offsets?: (number | null)[];
    jummah?: string[] | null;
  }>(),
  useIqamahReminders: boolean('use_iqamah_reminders').default(false).notNull(),
  // Global minute offset applied to all displayed prayer times
  timeOffsetMinutes: integer('time_offset_minutes').default(0).notNull(),
  showNaflTimes: boolean('show_nafl_times').default(false).notNull(),
  // Memorized the entire Quran — gates the hifidh badge + huffadh competitions
  isHifidh: boolean('is_hifidh').default(false).notNull(),
  // Which juz they know — multi-pick during onboarding; all 30 = hifidh.
  memorizedJuz: integer('memorized_juz').array(),
  // Study-block planning window (minutes from local midnight) — free gaps are
  // only offered inside this range. Defaults: 7:00–22:00.
  studyStartMin: integer('study_start_min').default(420).notNull(),
  studyEndMin: integer('study_end_min').default(1320).notNull(),
  // Show the "+ plan · Nh free" ghost chips inside the day timeline's gaps
  studyShowGapChips: boolean('study_show_gap_chips').default(false).notNull(),
  // Collapsed day-view start hour (0–22) — the grid hides everything before it
  dayViewStartHour: integer('day_view_start_hour').default(5).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ─── Hayd Periods (menstruation pause — prayer obligation lifted) ───
export const haydPeriods = pgTable('hayd_periods', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'), // null = ongoing
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('hayd_periods_user_idx').on(table.userId, table.startDate),
]);

// ─── Masjid Iqamah (crowdsourced iqamah times) ───
export const masjidIqamah = pgTable('masjid_iqamah', {
  id: uuid('id').primaryKey().defaultRandom(),
  masjidId: text('masjid_id').notNull().unique(), // external id: "osm:node/123", "mq:uuid"
  masjidName: text('masjid_name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  fajr: text('fajr'),
  dhuhr: text('dhuhr'),
  asr: text('asr'),
  maghrib: text('maghrib'),
  isha: text('isha'),
  jummah: jsonb('jummah').$type<string[]>(),
  // set null on account deletion — community data survives the contributor
  submittedBy: uuid('submitted_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('masjid_iqamah_geo_idx').on(table.lat, table.lng),
]);

// ─── Masjid Sources (praytime registry: masjid → public iqamah endpoint) ───
export const masjidSources = pgTable('masjid_sources', {
  id: uuid('id').primaryKey().defaultRandom(),
  externalId: text('external_id').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  timezone: text('timezone'),
  website: text('website'),
  fetchUrl: text('fetch_url'),
  platform: text('platform'),
  // Server-side cache of resolved iqamah — avoids refetching the masjid's
  // homepage/widget endpoint on every nearby request.
  iqamahCache: jsonb('iqamah_cache').$type<{ fixed: (string | null)[]; offsets?: (number | null)[]; jummah: string[]; provider?: string } | null>(),
  iqamahCheckedAt: timestamp('iqamah_checked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('masjid_sources_geo_idx').on(table.lat, table.lng),
]);

// ─── Prayer Blocks (prevent unwanted friend requests) ───
export const prayerBlocks = pgTable('prayer_blocks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  blockedUserId: uuid('blocked_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('prayer_blocks_user_blocked_idx').on(table.userId, table.blockedUserId),
  index('prayer_blocks_user_idx').on(table.userId),
]);

// ─── Prayer Times Cache (monthly, per user) ───

export const prayerTimesCache = pgTable(
  'prayer_times_cache',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    fajr: time('fajr').notNull(),
    sunrise: time('sunrise').notNull(),
    dhuhr: time('dhuhr').notNull(),
    asr: time('asr').notNull(),
    maghrib: time('maghrib').notNull(),
    isha: time('isha').notNull(),
    // Extra AlAdhan times for nafl markers (nullable for rows synced before 0033)
    imsak: time('imsak'),
    firstThird: time('first_third'),
    lastThird: time('last_third'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('prayer_times_cache_user_date_idx').on(table.userId, table.date),
    // BRIN index for cron range scans (fetch all rows for a date across all users)
    index('prayer_times_cache_date_brin_idx').using('brin', table.date),
  ],
);

// ─── Notification Preferences ───

export const notificationPrefs = pgTable('notification_prefs', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  // 'push' | 'push_sms' | 'sms'
  prayerEarlyMid: text('prayer_early_mid').default('push').notNull(),
  prayerFinal: text('prayer_final').default('push').notNull(),
  // Locked to 'push' only — no SMS option for other reminders
  otherReminders: text('other_reminders').default('push').notNull(),
  // Per-prayer overrides: { fajr: {mode:'push'|'silent'|'off', beforeMin:number}, ... }
  perPrayer: jsonb('per_prayer').$type<Partial<Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', { mode: 'push' | 'silent' | 'off'; beforeMin: number }>>>(),
  // When a friend you nudged marks the salah and sends you a dua back
  duaThanksInApp: boolean('dua_thanks_in_app').default(true).notNull(),
  duaThanksPush: boolean('dua_thanks_push').default(true).notNull(),
});

// ─── Push Subscriptions (web + native) ───

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Web Push fields (used when platform = 'web')
  endpoint: text('endpoint').notNull().default(''),
  p256dh: text('p256dh').notNull().default(''),
  auth: text('auth').notNull().default(''),
  // Native push fields (used when platform = 'ios' or 'android')
  platform: text('platform').notNull().default('web'), // 'web' | 'ios' | 'android'
  token: text('token'), // APNs token (iOS) or FCM token (Android)
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  // Hot path: cron fetches all subs for a user to send push notifications
  userIdIdx: index('push_subscriptions_user_id_idx').on(table.userId),
}));

// ─── Prayer Log (one row per user per prayer per day) ───

export const prayerLog = pgTable(
  'prayer_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    prayerName: prayerName('prayer_name').notNull(),
    wentToMasjid: boolean('went_to_masjid'),
    status: prayerStatus('status').default('pending').notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }),
    lastCheckinAt: timestamp('last_checkin_at', { withTimezone: true }),
    // 0=none, 1=early, 2=mid, 3=closing
    checkinStage: integer('checkin_stage').default(0).notNull(),
  },
  (table) => [
    uniqueIndex('prayer_log_user_date_prayer_idx').on(
      table.userId,
      table.date,
      table.prayerName,
    ),
    // Partial index for analytics queries (filter on prayed/assumed_prayed)
    index('prayer_log_user_date_prayed_idx').on(table.userId, table.date),
    // BRIN index for cron range scans (append-only, ordered by date)
    index('prayer_log_date_brin_idx').using('brin', table.date),
  ],
);

// ─── Prayer Log Archive (packed monthly cold storage for prayer_log) ───
// One row per (user, month); payload is a base64 fixed-layout binary blob —
// see src/lib/prayer/archive.ts for the format. prayer_log keeps a rolling
// ~200-day hot window; everything older lives here, losslessly.

export const prayerLogArchive = pgTable(
  'prayer_log_archive',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    month: text('month').notNull(), // 'YYYY-MM'
    payload: bytea('payload').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.month] }),
  ],
);

// ─── Sunnah Log (tracks sunnah/nafl prayers associated with fard prayers) ───

export const sunnahLog = pgTable(
  'sunnah_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    // e.g. "fajr_before", "dhuhr_before", "dhuhr_after", "witr"
    sunnahKey: text('sunnah_key').notNull(),
    // The fard prayer this sunnah is associated with (for ordering checks)
    associatedFard: prayerName('associated_fard').notNull(),
    prayed: boolean('prayed').default(false).notNull(),
    loggedAt: timestamp('logged_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('sunnah_log_user_date_key_idx').on(
      table.userId,
      table.date,
      table.sunnahKey,
    ),
    // Partial index for dashboard queries (filter on prayed=true)
    index('sunnah_log_user_date_prayed_idx').on(table.userId, table.date),
  ],
);

// ─── Qadaa Ledger ───

export const qadaaLedger = pgTable('qadaa_ledger', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  // Per-salah qadaa counts — each tracks how many of that specific prayer are owed
  fajrOwed: integer('fajr_owed').default(0).notNull(),
  dhuhrOwed: integer('dhuhr_owed').default(0).notNull(),
  asrOwed: integer('asr_owed').default(0).notNull(),
  maghribOwed: integer('maghrib_owed').default(0).notNull(),
  ishaOwed: integer('isha_owed').default(0).notNull(),
  // Whether the initial setup has been completed
  setupCompleted: boolean('setup_completed').default(false).notNull(),
  // Waterline for the "missed prayers since last update" prompt — missed
  // prayer_log rows with a date after this count toward the nudge.
  unloggedSeenThrough: timestamp('unlogged_seen_through', { withTimezone: true }),
  // Lifetime view: the day the user became baligh + the age they gave, and a
  // snapshot of the setup-time owed counts ({fajr,dhuhr,asr,maghrib,isha}).
  // Null for legacy setups — the lifetime tab prompts for them once.
  balighDate: date('baligh_date'),
  balighAge: integer('baligh_age'),
  initialOwed: jsonb('initial_owed').$type<Record<string, number>>(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const qadaaLogEntries = pgTable('qadaa_log_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  // Which prayer was logged as qadaa
  prayerName: text('prayer_name').notNull(),
  // Capped at 1-20 per submission
  amountLogged: integer('amount_logged').notNull(),
  loggedAt: timestamp('logged_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  // Query: fetch qadaa log entries by user
  userIdIdx: index('qadaa_log_entries_user_id_idx').on(table.userId),
}));

// ─── Calendar Events ───

export const events = pgTable('events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  // Optional details/note shown under the title in the calendar (smaller, grayer text).
  details: text('details'),
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  type: eventType('type').default('block').notNull(),
  // Custom color (hex string like "#c2410c"). Null = use type-based default color.
  color: text('color'),
  // Whether to send a push notification 15 min before this event.
  // Defaults to true. User can disable per-event in the create/edit form.
  notify: boolean('notify').default(true).notNull(),
  // Whether this event appears on the user's public share view.
  // Defaults to true — the user can hide sensitive events per-item.
  sharePublic: boolean('share_public').default(true).notNull(),
  // iCal RRULE string, null = one-off
  recurrenceRule: text('recurrence_rule'),
  // Unique identifier for a recurring series. All events in the same series
  // share this UUID. Null for one-off events. Used for bulk update/delete.
  // This is NOT the same as recurrenceRule — two independent series can
  // have the same rule string but different seriesId values.
  seriesId: uuid('series_id'),
  createdVia: text('created_via').default('manual').notNull(),
  // Friend's display name snapshot for type='hangout' events.
  hangoutWith: text('hangout_with'),
  hangoutFriendId: uuid('hangout_friend_id').references(() => friends.id, { onDelete: 'set null' }),
  hangoutFriendIds: uuid('hangout_friend_ids').array(),
  tagPlaceId: text('tag_place_id'),
  tagPlaceName: text('tag_place_name'),
  tagPlaceAddress: text('tag_place_address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  // When a push notification was sent for this event (null = not notified yet)
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
}, (table) => ({
  // Hot path: calendar day/month view (user_id = $1 AND start_at BETWEEN $2 AND $3)
  userStartIdx: index('events_user_start_idx').on(table.userId, table.startAt),
  // Notification cron: find events needing notification (partial index)
  pendingNotifyIdx: index('events_pending_notify_idx').on(table.startAt),
  // BRIN index for time-series range scans (100-1000x smaller than B-tree)
  startAtBrinIdx: index('events_start_at_brin_idx').using('brin', table.startAt),
  // Notification cleanup: find events by user + notification status
  userNotifiedIdx: index('events_user_notified_idx').on(table.userId, table.notifiedAt),
  // Bulk update/delete by series — find all events in a recurring series
  seriesIdIdx: index('events_series_id_idx').on(table.userId, table.seriesId),
}));

export const scrapbookItems = pgTable('scrapbook_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  kind: text('kind').notNull(),
  itemJson: jsonb('item_json').$type<Record<string, unknown>>().notNull(),
  photoData: text('photo_data'),
  photoMime: text('photo_mime'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userDayIdx: index('scrapbook_items_user_day_idx').on(table.userId, table.day),
}));

// ─── Dhikr Sequences (curated content, NOT AI-generated) ───

export const dhikrSequences = pgTable('dhikr_sequences', {
  id: uuid('id').primaryKey().defaultRandom(),
  phraseArabic: text('phrase_arabic').notNull(),
  phraseTransliteration: text('phrase_transliteration').notNull(),
  targetCount: integer('target_count').notNull(),
  sequenceOrder: integer('sequence_order').notNull(),
  sourceCitation: text('source_citation').notNull(),
});

// ─── Talks Library (self-hosted MP3s on Cloudflare R2 + external links) ───

export const talkFolders = pgTable('talk_folders', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  description: text('description'),
  // Default speaker for talks in this folder (inherited when talk speaker is empty)
  speaker: text('speaker'),
  // R2 storage key for folder image (e.g. "folder-images/uuid.jpg")
  imageKey: text('image_key'),
  // Optional date range for series/events
  startDate: date('start_date'),
  endDate: date('end_date'),
  // Accent color for the folder (auto-assigned from palette, admin can override).
  // Values: "teal" | "amber" | "rose" | "indigo" | "emerald" | "violet" | "orange" | "sky"
  // null = auto-assign based on folder order
  folderColor: text('folder_color'),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const talks = pgTable('talks', {
  id: uuid('id').primaryKey().defaultRandom(),
  folderId: uuid('folder_id').references(() => talkFolders.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  speaker: text('speaker'),
  description: text('description'),
  // Comma-separated topics for search (e.g. "patience, salah, ramadan")
  topics: text('topics'),
  // R2 storage key for the ORIGINAL uploaded MP3
  storageKey: text('storage_key'),
  // R2 storage key for the PROCESSED Opus (after 10-stage filter chain + Opus encode)
  processedStorageKey: text('processed_storage_key'),
  // File size in bytes (for display + offline storage management)
  fileSize: integer('file_size'),
  // Duration in seconds
  duration: integer('duration'),
  // External URL fallback (for legacy talks or external links)
  externalUrl: text('external_url'),
  // Processing pipeline status: pending → processing → ready → published / failed
  processingStatus: text('processing_status').default('pending').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  processingError: text('processing_error'),
  addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  folderIdx: index('talks_folder_idx').on(t.folderId),
  processingStatusIdx: index('talks_processing_status_idx').on(t.processingStatus),
  publishedIdx: index('talks_published_idx').on(t.publishedAt),
}));

// ─── Talk Progress (per-user listening state) ───
// Tracks playback position and completion status for each user × talk.
// Used for "listened" checkmarks, folder progress bars, and resume playback.
export const talkProgress = pgTable('talk_progress', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  talkId: uuid('talk_id').notNull().references(() => talks.id, { onDelete: 'cascade' }),
  // Last playback position in seconds (0 if not started)
  position: integer('position').default(0).notNull(),
  // Whether the user has marked this talk as listened (auto at 100% or manual checkmark)
  completed: boolean('completed').default(false).notNull(),
  // When the talk was completed
  completedAt: timestamp('completed_at', { withTimezone: true }),
  // Last time the user interacted with this talk (play, pause, seek)
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // One progress record per user × talk
  userTalkIdx: uniqueIndex('talk_progress_user_talk_idx').on(t.userId, t.talkId),
  userCompletedIdx: index('talk_progress_user_completed_idx').on(t.userId, t.completed),
}));

// ─── Recite Clips (curated reference recitations for the recite coach) ───
// Same pipeline as talks: admin uploads raw audio to R2, it gets compressed
// to Opus, then published — only then does it appear in the app's library.
export const reciteClips = pgTable('recite_clips', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  reciter: text('reciter'),
  // Optional passage anchor: which āyah(s) this clip covers (free text, e.g. "2:255" or "1:1-7")
  passage: text('passage'),
  // Optional style tag for filtering (e.g. "murattal" | "mujawwad")
  style: text('style'),
  storageKey: text('storage_key'),
  processedStorageKey: text('processed_storage_key'),
  fileSize: integer('file_size'),
  duration: integer('duration'),
  // Word-by-word analysis from scripts/clip-analyze: located passage, per-word
  // verdicts, madd/ghunnah spans, stops — the clip's measured tajwīd pattern.
  analysis: jsonb('analysis'),
  // Processing pipeline status: pending → processing → ready → published / failed
  processingStatus: text('processing_status').default('pending').notNull(),
  processingStage: text('processing_stage'),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  processingError: text('processing_error'),
  addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  processingStatusIdx: index('recite_clips_processing_status_idx').on(t.processingStatus),
  publishedIdx: index('recite_clips_published_idx').on(t.publishedAt),
}));

// ─── Trusted Devices (FingerprintJS) ───

export const trustedDevices = pgTable('trusted_devices', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  // SHA-256 hash of the FingerprintJS visitorId — never store raw fingerprint
  fingerprintHash: text('fingerprint_hash').notNull(),
  // Optional label for the user to identify the device (e.g. "iPhone 15")
  label: text('label'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // One device per user — prevents duplicate entries
  userDeviceIdx: uniqueIndex('trusted_devices_user_hash_idx').on(t.userId, t.fingerprintHash),
}));

// ─── Login Attempts (per-account brute-force protection) ───
// DB-backed so it survives serverless cold starts and is shared across instances.
// Tracks failed login attempts per email. After 10 failures in 15 min, the
// account is locked. Successful login clears the counter.

export const loginAttempts = pgTable('login_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  failedAt: timestamp('failed_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // Index for fast lookup of recent attempts by email
  emailFailedAtIdx: index('login_attempts_email_failed_at_idx').on(t.email, t.failedAt),
}));

// ─── Password Reset Tokens ───
// Single-use, expiring, SHA-256 hashed tokens for the email-link reset flow.
// The raw token only ever exists in the emailed URL — never stored or logged.

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  userIdx: index('password_reset_tokens_user_idx').on(t.userId),
}));

// Signup is verify-email-first — the account is only created after the
// emailed link is clicked. This row holds the credentials meanwhile.
// One row per email (unique) — a re-signup overwrites the pending row.
export const pendingSignups = pgTable('pending_signups', {
  email: text('email').primaryKey(),
  passwordHash: text('password_hash').notNull(),
  // SHA-256 of the emailed verify token — raw token never stored
  tokenHash: text('token_hash').notNull().unique(),
  fingerprintHash: text('fingerprint_hash'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ─── Goals (hierarchical goal tracking with tree/list views) ───

export const goals = pgTable('goals', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Self-referencing FK — the cascade delete is handled in the migration SQL
  // because Drizzle's type inference can't handle () => goals.id in the same initializer
  parentId: uuid('parent_id'),
  title: text('title').notNull(),
  description: text('description'),
  status: text('status').default('active').notNull(), // active | done | archived | backlog
  // Type: long-term (yearly/life goals) vs short-term (weekly/monthly milestones)
  goalType: text('goal_type').default('month').notNull(), // week | month | year | all_time | bucket | rules
  // Optional target date — when the goal should be achieved by
  targetDate: date('target_date'),
  // Optional progress tracking — when progressTarget is set, the goal is a
  // "target tracker" (e.g. read 300 pages by June) and the UI shows a pace
  // line: expected progress vs actual progress over elapsed time.
  progressCurrent: integer('progress_current').default(0).notNull(),
  progressTarget: integer('progress_target'),
  // Freeform tags; the "test" tag pairs with sessionsTarget — the goal counts
  // study sessions planned from the Plan sheet ("1/200 sessions").
  tags: text('tags').array(),
  sessionsTarget: integer('sessions_target'),
  // Checklist bullets for "find-mine"/"apply"-tagged goals — criteria the
  // goal must meet (e.g. "in-state", "has research hours"), each checkable.
  checklist: jsonb('checklist').$type<{ id: string; text: string; done: boolean }[] | null>(),
  // Optional dream details — where/link/price/address/per-person. All
  // optional; empty keys are dropped client-side and nothing renders.
  details: jsonb('details').$type<{
    where?: string;
    link?: string;
    price?: string;
    address?: string;
    perPerson?: string;
  } | null>(),
  // Edit-mode eye — hides the goal from the Today tab, not the goals list.
  hiddenFromToday: boolean('hidden_from_today').default(false).notNull(),
  // Shadow homework row for "test"-tagged goals — planning and session
  // counting reuse the homework machinery untouched.
  homeworkId: uuid('homework_id'),
  sortOrder: integer('sort_order').default(0).notNull(),
  color: text('color'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, (table) => ({
  // Index for querying goals by user
  userIdIdx: index('goals_user_id_idx').on(table.userId),
  // Index for querying children of a goal
  parentIdIdx: index('goals_parent_id_idx').on(table.parentId),
  // Composite index for list query: WHERE user_id = $1 ORDER BY sort_order, created_at
  // Eliminates the sort step
  userSortCreatedIdx: index('goals_user_sort_created_idx').on(table.userId, table.sortOrder, table.createdAt),
  // Filter by type (long-term vs short-term tabs)
  userIdxType: index('goals_user_type_idx').on(table.userId, table.goalType),
  // Filter by target date (Today tab: goals due this week)
  userIdxTargetDate: index('goals_user_target_date_idx').on(table.userId, table.targetDate),
}));

export const goalShareTokens = pgTable('goal_share_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').unique().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  // Query: list/revoke share tokens by user
  userIdIdx: index('goal_share_tokens_user_id_idx').on(table.userId),
}));

// ─── Homework Tracker ─────────────────────────────────────────────────
// Students can track homework assignments with due dates, categorize by class,
// and see them as colored dots on the calendar.

export const homeworkStatus = pgEnum('homework_status', ['pending', 'completed']);
export const homeworkPriority = pgEnum('homework_priority', ['low', 'medium', 'high']);
export const homeworkKind = pgEnum('homework_kind', ['homework', 'test', 'quiz', 'exam', 'essay', 'lab', 'project', 'presentation', 'worksheet', 'reading', 'study', 'other']);

// Classes (subjects) — color-coded for calendar dots and list chips
export const classes = pgTable('classes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  color: text('color').notNull(),
  archived: boolean('archived').default(false).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('classes_user_id_idx').on(table.userId),
}));

// Homework assignments
export const homeworks = pgTable('homeworks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description'),
  classId: uuid('class_id').references(() => classes.id, { onDelete: 'set null' }),
  dueDate: date('due_date').notNull(),
  dueTime: time('due_time'),
  priority: homeworkPriority('priority').default('medium').notNull(),
  status: homeworkStatus('status').default('pending').notNull(),
  kind: homeworkKind('kind').default('homework').notNull(),
  // "Do date" — when the user plans to work on it (distinct from due date).
  // plannedEventId links to a synced events row so it renders on the calendar.
  plannedDate: date('planned_date'),
  plannedStartTime: time('planned_start_time'),
  plannedEndTime: time('planned_end_time'),
  estimatedMinutes: integer('estimated_minutes'),
  // Letter outcome for assessments (test/quiz/exam) — 'A' | 'B' | 'C' | 'fail'.
  // Feeds the study planner's estimate adjustment.
  grade: text('grade'),
  plannedEventId: uuid('planned_event_id').references(() => events.id, { onDelete: 'set null' }),
  // Groups the occurrences of a recurring assignment created by the
  // recurring wizard — every generated row in a series shares this id.
  seriesId: uuid('series_id'),
  // Deadline reminder stages — set once each stage push is sent (cron)
  notified3dAt: timestamp('notified_3d_at', { withTimezone: true }),
  notified1dAt: timestamp('notified_1d_at', { withTimezone: true }),
  notifiedMorningAt: timestamp('notified_morning_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  // Hot path: list homework by user ordered by due date
  userDueIdx: index('homeworks_user_due_idx').on(table.userId, table.dueDate),
  // Planned study sessions for a user's day
  userPlannedIdx: index('homeworks_user_planned_date_idx').on(table.userId, table.plannedDate),
  // Filter by class
  userClassIdx: index('homeworks_user_class_idx').on(table.userId, table.classId),
  // Filter by status
  userStatusIdx: index('homeworks_user_status_idx').on(table.userId, table.status),
  // Auto-prune: filter by userId + status + completedAt
  userStatusCompletedIdx: index('homeworks_user_status_completed_idx').on(table.userId, table.status, table.completedAt),
}));

// Homework subtasks — checklist steps inside an assignment
export const homeworkSubtasks = pgTable('homework_subtasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  homeworkId: uuid('homework_id').notNull().references(() => homeworks.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  done: boolean('done').default(false).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  homeworkIdIdx: index('homework_subtasks_homework_idx').on(table.homeworkId),
  userIdIdx: index('homework_subtasks_user_idx').on(table.userId),
}));

// ─── Habits (daily/weekly habit tracking with streaks) ───────────────

export const habitFrequency = pgEnum('habit_frequency', ['daily', 'weekly']);

export const habits = pgTable('habits', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  frequency: habitFrequency('frequency').default('daily').notNull(),
  // Optional time-of-day grouping: morning | afternoon | evening | night
  timeOfDay: text('time_of_day'),
  // Optional specific time (e.g., "07:00") for reminders/display
  reminderTime: text('reminder_time'),
  color: text('color').default('#c2410c').notNull(),
  targetCount: integer('target_count').default(1).notNull(),
  archived: boolean('archived').default(false).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('habits_user_id_idx').on(table.userId),
}));

// Habit completion logs — one row per habit per date
export const habitLogs = pgTable('habit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  habitId: uuid('habit_id').notNull().references(() => habits.id, { onDelete: 'cascade' }),
  date: date('date').notNull(), // YYYY-MM-DD
  count: integer('count').default(1).notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  // Unique constraint: one log per habit per date
  userHabitDateIdx: uniqueIndex('habit_logs_user_habit_date_idx').on(table.userId, table.habitId, table.date),
  // Query all logs for a user on a date (Today tab)
  userDateIdx: index('habit_logs_user_date_idx').on(table.userId, table.date),
}));

// ─── Chores (recurring household tasks with a weekly-ish deadline) ────
// Tody-style dueness: (now − lastDoneAt) / frequencyDays. Not a habit counter
// — a chore is due when enough time has passed since the last completion.
export const chores = pgTable('chores', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  // How long it takes — used when planning it onto the calendar.
  estimatedMinutes: integer('estimated_minutes').default(30).notNull(),
  // How often it realistically needs doing (default: weekly). When `weekdays`
  // is set, the chore is tied to specific days of the week (0=Sun … 6=Sat)
  // and frequencyDays is ignored — trash every Thursday, not "every 7 days".
  frequencyDays: integer('frequency_days').default(7).notNull(),
  weekdays: integer('weekdays').array(),
  lastDoneAt: timestamp('last_done_at', { withTimezone: true }),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('chores_user_id_idx').on(table.userId),
}));

// ─── Notes (quick brain dump / journal) ──────────────────────────────

export const notes = pgTable('notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title'),
  content: text('content').notNull().default(''),
  pinned: boolean('pinned').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('notes_user_id_idx').on(table.userId),
  userUpdatedIdx: index('notes_user_updated_idx').on(table.userId, table.updatedAt),
}));

// ─── Sadaqah Tracker removed (migration 0053 dropped the table) ───

// ─── Type Exports (for use in app code) ───

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type PrayerSettings = typeof prayerSettings.$inferSelect;
export type PrayerTimesCache = typeof prayerTimesCache.$inferSelect;
export type NotificationPrefs = typeof notificationPrefs.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type PrayerLog = typeof prayerLog.$inferSelect;
export type NewPrayerLog = typeof prayerLog.$inferInsert;
export type QadaaLedger = typeof qadaaLedger.$inferSelect;
export type QadaaLogEntry = typeof qadaaLogEntries.$inferSelect;
export type Event = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;
export type DhikrSequence = typeof dhikrSequences.$inferSelect;
export type Talk = typeof talks.$inferSelect;
export type TalkFolder = typeof talkFolders.$inferSelect;
export type ReciteClip = typeof reciteClips.$inferSelect;
export type TalkProgress = typeof talkProgress.$inferSelect;
export type PrayerFriend = typeof prayerFriends.$inferSelect;
export type PrayerBlock = typeof prayerBlocks.$inferSelect;
export type TrustedDevice = typeof trustedDevices.$inferSelect;
export type LoginAttempt = typeof loginAttempts.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type NewGoal = typeof goals.$inferInsert;
export type GoalShareToken = typeof goalShareTokens.$inferSelect;
export type Class = typeof classes.$inferSelect;
export type NewClass = typeof classes.$inferInsert;
export type Homework = typeof homeworks.$inferSelect;
export type NewHomework = typeof homeworks.$inferInsert;
export type Habit = typeof habits.$inferSelect;
export type NewHabit = typeof habits.$inferInsert;
export type HabitLog = typeof habitLogs.$inferSelect;
export type NewHabitLog = typeof habitLogs.$inferInsert;
export type Chore = typeof chores.$inferSelect;
export type NewChore = typeof chores.$inferInsert;
export type Note = typeof notes.$inferSelect;
export type NewNote = typeof notes.$inferInsert;
export type HaydPeriod = typeof haydPeriods.$inferSelect;
export type MasjidIqamah = typeof masjidIqamah.$inferSelect;
export type MasjidSource = typeof masjidSources.$inferSelect;

// ─── In-App Notifications ───
// Durable, per-user rows for things a push can't carry: admin broadcasts,
// "you are no longer friends", accepted requests. Friend requests and match
// invites are derived from their own tables at read time — not duplicated here.
// `acknowledgedAt` is the "must be dealt with" flag: a row with null
// acknowledgedAt keeps surfacing in the toast tray until the user acts.

export const appNotifications = pgTable(
  'app_notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 32 }).notNull(), // 'broadcast' | 'friend_removed' | 'friend_accepted'
    title: varchar('title', { length: 160 }).notNull(),
    body: text('body'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  },
  (table) => [
    index('app_notifications_user_pending_idx').on(table.userId, table.acknowledgedAt),
  ],
);

export type AppNotification = typeof appNotifications.$inferSelect;

// ─── Feedback Reports ───

export const feedbackReports = pgTable('feedback_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Pathname only, e.g. /calendar/day
  page: text('page').notNull(),
  // Pathname + query, e.g. /calendar/day?date=2025-10-01
  pageDetail: text('page_detail'),
  message: text('message').notNull(),
  theme: text('theme'),
  viewport: text('viewport'),
  userAgent: text('user_agent'),
  // DOM snapshot at submit: open dialogs/sheets, expanded sections, active
  // tab, page heading, scroll depth — so "the button in X" is identifiable.
  uiContext: jsonb('ui_context'),
  resolved: boolean('resolved').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  createdIdx: index('feedback_reports_created_idx').on(table.createdAt),
  userIdIdx: index('feedback_reports_user_idx').on(table.userId),
}));

export type FeedbackReport = typeof feedbackReports.$inferSelect;

// App-wide feature flags toggled from the admin portal (feedback widget, etc.)
// Key/value singletons — absent key means the feature's default applies.
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ─── Subscriptions (recurring-cost tracker) ──────────────────────────

export const billingCycle = pgEnum('billing_cycle', ['monthly', 'yearly']);

export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Provider + plan, e.g. "Amazon" / "Prime"
  company: text('company').notNull(),
  plan: text('plan'),
  amountCents: integer('amount_cents').notNull(),
  // ISO currency code, e.g. USD — display only
  currency: text('currency').default('USD').notNull(),
  cycle: billingCycle('cycle').notNull(),
  // First billing date — renewals derived by rolling forward by cycle
  startDate: date('start_date').notNull(), // YYYY-MM-DD
  // Days before renewal to surface "due soon" (0 = off)
  remindDaysBefore: integer('remind_days_before').default(3).notNull(),
  // Palette color for dots/badges
  color: text('color').default('#c2410c').notNull(),
  // Set when the user cancels — history (total spent) is preserved, no future renewals
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  // Last date a renewal-day push was sent — dedupes cron reruns
  lastRenewalNotifiedOn: date('last_renewal_notified_on'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('subscriptions_user_id_idx').on(table.userId),
}));

export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;

// ─── Expenses (manual spending entries, tagged — gas, groceries, …) ──

export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Small tag, e.g. 'gas' — free-form but short; the UI offers a set
  tag: text('tag').notNull(),
  amountCents: integer('amount_cents').notNull(),
  currency: text('currency').default('USD').notNull(),
  occurredOn: date('occurred_on').notNull(), // YYYY-MM-DD — the day it was paid
  // Optional measured quantity — gallons for gas; drives $/unit math
  quantity: doublePrecision('quantity'),
  unit: text('unit'),
  // Where it was bought — station, store, etc.
  place: text('place'),
  // Free-text detail — barber name for haircuts, memo for other tags.
  detail: text('detail'),
  // Photo thumbnail — client compresses to a small JPEG, stored as base64
  // text (TOASTed). Never selected in list queries — served via
  // /api/expenses/[id]/photo.
  photoData: text('photo_data'),
  photoMime: text('photo_mime'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('expenses_user_id_idx').on(table.userId),
  userTagIdx: index('expenses_user_tag_idx').on(table.userId, table.tag),
  userDateIdx: index('expenses_user_date_idx').on(table.userId, table.occurredOn),
}));

export type Expense = typeof expenses.$inferSelect;
export type NewExpense = typeof expenses.$inferInsert;

// ─── Friends (personal orbit map — private, never shared) ────────────

export const friends = pgTable('friends', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  // Where you met — 'school' | 'childhood' | 'work' | 'online' | 'family' | 'other'
  metTag: text('met_tag'),
  // Free-text detail — "grade 9", "masjid youth group", etc.
  metDetail: text('met_detail'),
  // How often you talk — 'daily' | 'weekly' | 'monthly' | 'rarely'
  talkFreq: text('talk_freq'),
  // Closeness questionnaire — see src/lib/friends-score.ts.
  // 'lt1' | 'y1_3' | 'y3_7' | 'y7p'
  knownYears: text('known_years'),
  // "Would they show up at 3am?" — 'definitely' | 'probably' | 'unsure'
  trust: text('trust'),
  // "Can you be fully yourself around them?" — 'always' | 'mostly' | 'rarely'
  openness: text('openness'),
  // "If they moved away…" — 'gutted' | 'alot' | 'alittle'
  miss: text('miss'),
  // "Good news — who do you tell?" — 'first' | 'eventually' | 'rarely'
  tell: text('tell'),
  // "Where does this friendship stand?" — 'steady' | 'wascloser' | 'distant'
  phase: text('phase'),
  // What kind of friend — 'person' | 'goodtime' | 'easygoing' | 'new'
  vibe: text('vibe'),
  // "Moving day, real help — what happens?" — 'noask' | 'asked' | 'cost' | 'excuse'
  sacrifice: text('sacrifice'),
  // "Would they back you in a room you're not in?" — 'absolutely' | 'probably' | 'unsure' | 'no'
  loyalty: text('loyalty'),
  // "2 months of silence, then you see them" — 'notime' | 'backup' | 'awkward' | 'strangers'
  gap: text('gap'),
  // "Who makes the plans?" — 'both' | 'easy' | 'them' | 'me'
  plans: text('plans'),
  // "What is hanging out usually?" — 'doing' | 'mix' | 'talking' | 'texting'
  hangout: text('hangout'),
  // "The people who actually matter — do they make it?" — 'definitely' | 'probably' | 'unsure' | 'no'
  shortlist: text('shortlist'),
  // "Would you see them outside the context that made you meet?" — voluntary
  // vs circumstantial contact (propinquity). 'choose' | 'mix' | 'context'
  volition: text('volition'),
  // "Rough week and you didn't say anything — would they notice?" —
  // 'notice' | 'eventually' | 'told' | 'wouldnt'
  attune: text('attune'),
  // User-named group — "school crew", "the guys". One group per friend;
  // matches friend_crews.name.
  groupLabel: varchar('group_label', { length: 60 }),
  groupLabels: text('group_labels').array(),
  // Computed server-side from the questionnaire (0–100).
  score: integer('score'),
  // Phone — optional, imported from device contacts or typed.
  phone: varchar('phone', { length: 40 }),
  // Habits, quotes, anything worth remembering about them.
  notes: text('notes'),
  // Avatar — client-compressed JPEG as base64 text (TOASTed). Never
  // selected in list queries — served via /api/friends/[id]/photo.
  photoData: text('photo_data'),
  photoMime: text('photo_mime'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('friends_user_id_idx').on(table.userId),
}));

export type Friend = typeof friends.$inferSelect;
export type NewFriend = typeof friends.$inferInsert;

export const friendProfileShares = pgTable('friend_profile_shares', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  friendId: uuid('friend_id').notNull().references(() => friends.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  skin: text('skin'),
  includeNotes: boolean('include_notes').notNull().default(true),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  ownerFriendIdx: index('friend_profile_shares_owner_friend_idx').on(table.userId, table.friendId),
}));

// Immutable photo history for friend profiles. The current avatar remains on
// friends for fast list rendering; this table powers the timestamped gallery.
export const friendPhotos = pgTable('friend_photos', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  friendId: uuid('friend_id').notNull().references(() => friends.id, { onDelete: 'cascade' }),
  photoData: text('photo_data').notNull(),
  photoMime: text('photo_mime').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userFriendIdx: index('friend_photos_user_friend_idx').on(table.userId, table.friendId),
}));

// ─── Friend Crews (named friend groups; hidden crews don't show in All) ───

export const friendCrews = pgTable('friend_crews', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 60 }).notNull(),
  // Members are hidden from the unfiltered "All" view — visible only when
  // the crew is explicitly selected.
  hiddenFromAll: boolean('hidden_from_all').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('friend_crews_user_id_idx').on(table.userId),
}));

// ─── Birthdays (people's birthdays + reminder windows) ───────────────

export const birthdayCategories = pgTable('birthday_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),                    // "Siblings", "Friends", ...
  color: text('color').notNull(),                  // hex from the fixed palette
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('birthday_categories_user_id_idx').on(table.userId),
  userNameUq: uniqueIndex('birthday_categories_user_name_uq').on(table.userId, table.name),
}));

export type BirthdayCategory = typeof birthdayCategories.$inferSelect;
export type NewBirthdayCategory = typeof birthdayCategories.$inferInsert;

export const birthdays = pgTable('birthdays', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  categoryId: uuid('category_id').references(() => birthdayCategories.id, { onDelete: 'set null' }),
  friendId: uuid('friend_id').references(() => friends.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  birthMonth: integer('birth_month').notNull(), // 1-12
  birthDay: integer('birth_day').notNull(),     // 1-31
  birthYear: integer('birth_year'),             // optional — age shown when present
  // Days before the birthday to remind — 0 = on the day
  remindDays: integer('remind_days').array().notNull().default([0, 1]),
  // Last local date a reminder fired — dedupes cron reruns
  lastNotifiedOn: date('last_notified_on'),
  // "This is me" — at most one row per user (partial unique index below).
  // Drives the baligh-date lookup for the qadaa lifetime view.
  isSelf: boolean('is_self').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('birthdays_user_id_idx').on(table.userId),
  oneSelfPerUser: uniqueIndex('birthdays_one_self_per_user').on(table.userId).where(sql`${table.isSelf}`),
}));

export type Birthday = typeof birthdays.$inferSelect;
export type NewBirthday = typeof birthdays.$inferInsert;

// ─── Study Blocks (planned work sessions in free-time gaps) ──────────

export const studyBlocks = pgTable('study_blocks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  blockDate: date('block_date').notNull(),        // user-local date
  startMin: integer('start_min').notNull(),       // minutes from local midnight
  endMin: integer('end_min').notNull(),
  status: text('status').notNull().default('planned'), // planned | worked | released
  releaseReason: text('release_reason'),
  workedAt: timestamp('worked_at', { withTimezone: true }),
  // Whether this block appears on the public share view (as a generic
  // "Study block" — assignment titles are never exposed).
  sharePublic: boolean('share_public').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userDateIdx: index('study_blocks_user_date_idx').on(table.userId, table.blockDate),
}));

export const blockAssignments = pgTable('block_assignments', {
  blockId: uuid('block_id').notNull().references(() => studyBlocks.id, { onDelete: 'cascade' }),
  homeworkId: uuid('homework_id').notNull().references(() => homeworks.id, { onDelete: 'cascade' }),
  done: boolean('done').notNull().default(false),
}, (table) => ({
  pk: primaryKey({ columns: [table.blockId, table.homeworkId] }),
  hwIdx: index('block_assignments_hw_idx').on(table.homeworkId),
}));

export type StudyBlock = typeof studyBlocks.$inferSelect;
export type BlockAssignment = typeof blockAssignments.$inferSelect;

// ─── Study Session History (cross-device mirror of the local Vox log) ──
// The device keeps a localStorage copy for instant/offline stats; this table
// is the durable record so stats and per-assignment minutes survive device
// changes. Rows are upserted by client-generated id — replays are idempotent.
export const studySessionHistory = pgTable('study_session_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: date('date').notNull(),                  // user-local YYYY-MM-DD
  label: text('label').notNull(),
  minutes: integer('minutes').notNull(),
  finished: boolean('finished').notNull().default(false),
  reason: text('reason'),
  method: text('method'),
  breaks: integer('breaks'),
  // Of `breaks`, how many were prayer breaks — feeds the "salah mid-study" stat.
  salahBreaks: integer('salah_breaks'),
  focusMin: integer('focus_min'),
  switches: integer('switches'),
  subjects: jsonb('subjects').$type<{ label: string; min: number; hw?: string }[]>(),
  blockId: uuid('block_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdx: index('study_session_history_user_idx').on(table.userId, table.date),
}));

export type StudySessionHistory = typeof studySessionHistory.$inferSelect;

// ─── Quran Tester — confirmed recitation mistakes, synced per-user ───
// Local IndexedDB is the offline cache; this is the durable copy so a
// reinstall/new device restores a user's review list.
export const quranTesterMistakes = pgTable('quran_tester_mistakes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  surah: integer('surah').notNull(),
  ayah: integer('ayah').notNull(),
  word: integer('word').notNull(),
  kind: text('kind').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  uniq: uniqueIndex('quran_tester_mistakes_user_loc_idx').on(table.userId, table.surah, table.ayah, table.word),
}));

export type QuranTesterMistake = typeof quranTesterMistakes.$inferSelect;

// ─── Quran Tester — labeled page bookmarks ("left off in class"), synced ───
// clientId is the client-generated uuid — the stable key across local and
// server copies, so update/delete address it instead of a server id.
export const quranTesterBookmarks = pgTable('quran_tester_bookmarks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clientId: text('client_id').notNull(),
  page: integer('page').notNull(),
  label: text('label').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  uniq: uniqueIndex('quran_tester_bookmarks_user_client_idx').on(table.userId, table.clientId),
}));

export type QuranTesterBookmark = typeof quranTesterBookmarks.$inferSelect;

// ─── Quran Tester — "left off" trail. One row per user holding the ≤3 most
// recent stop points as JSONB — whole-document last-writer-wins, no per-row
// tombstones like bookmarks need (the list IS the document).
export const quranTesterLeftoff = pgTable('quran_tester_leftoff', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  entries: jsonb('entries').$type<{ s: number; a: number; w: number; at: number }[]>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type QuranTesterLeftoff = typeof quranTesterLeftoff.$inferSelect;

// ── Workout planner ──
export const workoutDays = pgTable('workout_days', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  weekday: integer('weekday'), // profiles are named plans — weekday optional (was NOT NULL, nullable via migration)
  name: text('name').notNull(),          // "Push", "Pull", "Legs"…
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  uniq: uniqueIndex('workout_days_user_weekday_idx').on(table.userId, table.weekday),
}));

export const workoutDayExercises = pgTable('workout_day_exercises', {
  id: uuid('id').primaryKey().defaultRandom(),
  dayId: uuid('day_id').notNull().references(() => workoutDays.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),          // exercise bank slug
  name: text('name').notNull(),
  sets: integer('sets').default(3).notNull(),
  reps: text('reps').default('8-12').notNull(),
  supersetGroup: integer('superset_group'),
  sortOrder: integer('sort_order').default(0).notNull(),
});

export const workoutSessions = pgTable('workout_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  dayId: uuid('day_id').references(() => workoutDays.id, { onDelete: 'set null' }),
  dayName: text('day_name').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  exerciseOrder: jsonb('exercise_order').$type<Record<string, number>>(),
  readiness: jsonb('readiness').$type<{ sleepHours?: number; energy?: number; soreness?: number; stress?: number; feel?: string }>(),
  pausedSec: integer('paused_sec').default(0).notNull(),
  endedReason: text('ended_reason'), // completed | abandoned | backfilled
});

export const workoutSets = pgTable('workout_sets', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => workoutSessions.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),
  setIndex: integer('set_index').notNull(),
  weight: text('weight'),
  reps: integer('reps'),
  rir: integer('rir'),
  setType: text('set_type').default('working').notNull(), // warmup | working | failure
  variation: text('variation'), // toe/grip/attachment position — see VARIATIONS
  side: text('side'), // left | right | both; separate from positional variation
  loggedAt: timestamp('logged_at', { withTimezone: true }).defaultNow().notNull(),
  restAfterSec: integer('rest_after_sec'),
  pain: integer('pain'),
  techniqueFlag: text('technique_flag'),
  isPartial: boolean('is_partial').default(false).notNull(),
  done: boolean('done').default(false).notNull(),
}, (table) => ({
  uniq: uniqueIndex('workout_sets_session_slug_idx').on(table.sessionId, table.slug, table.setIndex),
}));

export type WorkoutDay = typeof workoutDays.$inferSelect;
export type WorkoutDayExercise = typeof workoutDayExercises.$inferSelect;
export type WorkoutSession = typeof workoutSessions.$inferSelect;
export type WorkoutSet = typeof workoutSets.$inferSelect;

// Guided progress photos — downscaled data-URL images (same pattern as
// friend_photos) plus the captured pose landmarks so the camera can replay
// the user's own previous pose as the alignment guide.
export const workoutPhotos = pgTable('workout_photos', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  takenAt: timestamp('taken_at', { withTimezone: true }).defaultNow().notNull(),
  angle: text('angle').notNull(), // front | side | back | flexFront | flexBack | other
  weightKg: numeric('weight_kg', { precision: 7, scale: 2 }),
  note: text('note'),
  photoData: text('photo_data').notNull(),
  photoMime: text('photo_mime').notNull(),
  pose: jsonb('pose').$type<number[][] | null>(), // 33 MediaPipe landmarks, normalized
  worldPose: jsonb('world_pose').$type<number[][] | null>(), // 33 world landmarks [x,y,z] meters — 3D pose matching
  analysis: jsonb('analysis').$type<{ shirtless?: boolean | null; skinRatio?: number | null; matchScore?: number | null } | null>(), // capture-time photo analysis
}, (table) => ({
  userTakenIdx: index('workout_photos_user_taken_idx').on(table.userId, table.takenAt),
}));

export type WorkoutPhoto = typeof workoutPhotos.$inferSelect;

export const bodyMetrics = pgTable('body_metrics', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  measuredAt: timestamp('measured_at', { withTimezone: true }).defaultNow().notNull(),
  weightKg: numeric('weight_kg', { precision: 7, scale: 2 }).notNull(),
  bodyfatPct: numeric('bodyfat_pct', { precision: 5, scale: 2 }),
}, (table) => ({
  userDate: index('body_metrics_user_date_idx').on(table.userId, table.measuredAt),
}));

// Scroll counter — synced up from the Android service's local stats.
// Local device date (yyyy-mm-dd) is the grain; JSON blobs carry the detail
// so the shape can grow without migrations.
export const scrollDays = pgTable('scroll_days', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: text('date').notNull(),                    // yyyy-mm-dd, device-local
  total: integer('total').notNull().default(0),
  apps: jsonb('apps').$type<Record<string, number>>(),
  sec: jsonb('sec').$type<Record<string, number>>(),
  hours: jsonb('hours').$type<Record<string, number>>(),
  sessions: jsonb('sessions').$type<{ p: string; t: number; c: number; d: number }[]>(),
  px: jsonb('px').$type<Record<string, number>>(),
  pxTotal: integer('px_total'),
  dpi: integer('dpi'),
  appSec: jsonb('app_sec').$type<Record<string, number>>(),
  appSecTotal: integer('app_sec_total'),
  // Which device produced these numbers — a second phone syncs alongside,
  // not over, the first. '' for rows written before device tagging.
  deviceId: text('device_id').notNull().default(''),
  deviceName: text('device_name'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userDate: uniqueIndex('scroll_days_user_date_device_idx').on(table.userId, table.date, table.deviceId),
}));

// ─── Jamaah — masjid-attendance groups among friends ───
// WhatsApp-style groups: one owner, admins, members, invite-code joins.
// Attendance is verified server-side: GPS within MASJID_RADIUS_M of a known
// masjid AND before the prayer's makruh boundary (Fajr → sunrise).

export const jamaahRole = pgEnum('jamaah_role', ['owner', 'admin', 'member']);
export const jamaahMemberStatus = pgEnum('jamaah_member_status', ['invited', 'joined']);

export const jamaahGroups = pgTable('jamaah_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  // Short join code — share it like a prayer code.
  inviteCode: text('invite_code').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const jamaahMembers = pgTable('jamaah_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  groupId: uuid('group_id').notNull().references(() => jamaahGroups.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: jamaahRole('role').default('member').notNull(),
  status: jamaahMemberStatus('status').default('joined').notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('jamaah_members_group_user_idx').on(table.groupId, table.userId),
  index('jamaah_members_user_idx').on(table.userId),
]);

// One verified/unverified masjid attendance per prayer per day.
export const masjidCheckins = pgTable('masjid_checkins', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: date('date').notNull(),
  prayerName: prayerName('prayer_name').notNull(),
  masjidId: text('masjid_id'),
  masjidName: text('masjid_name'),
  // Verified = inside radius before makruh; shown honestly either way.
  verified: boolean('verified').notNull(),
  distM: integer('dist_m'),
  loggedAt: timestamp('logged_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('masjid_checkins_user_date_prayer_idx').on(table.userId, table.date, table.prayerName),
  index('masjid_checkins_date_idx').on(table.date),
]);

export type JamaahGroup = typeof jamaahGroups.$inferSelect;
export type JamaahMember = typeof jamaahMembers.$inferSelect;
export type MasjidCheckin = typeof masjidCheckins.$inferSelect;
