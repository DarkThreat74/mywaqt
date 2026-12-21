"use client";

import { useEffect, useState } from "react";
import { Bell, Check, Flame, Handshake } from "lucide-react";
import { getSunnahsForMadhab, type SunnahDefinition } from "@/lib/prayer/sunnahs";
import {
  getCurrentMinutesInTimezonePrecise,
  openPrayer,
  prayerDisplayName,
  type PrayerKey,
} from "@/lib/prayer/checkin";
import { prayerStatusLabel, prayerStatusVisual, statusMeetsObligation } from "@/lib/prayer/statusDisplay";

export interface Friend {
  id: string;
  firstName: string | null;
  /** Server-resolved label: nickname → first → collision-suffixed name. */
  shownName?: string;
  nickname?: string | null;
  hiddenFromLeague?: boolean;
  displayName: string | null;
  avatarUrl?: string | null;
  streak: number | null;
  weekCompleteDays: number | null;
  totalPrayed: number | null;
  masjidPct: number | null;
  thisWeekPrayed: number | null;
  lastPrayedDate: string | null;
  todayLogs: Array<{ prayerName: string; status: string }>;
  todaySunnahs: string[];
  todayVisible: boolean;
  remindedAt: Record<string, string>;
  cheeredToday?: boolean;
  sharedStreak?: { streak: number; bestStreak: number; lastDate: string | null } | null;
  timezone: string;
  weekSunnah?: number;
  times?: PrayerTimes | null;
}

export interface TodayLog {
  prayerName: string;
  status: string;
}


export interface PrayerTimes {
  fajr: string;
  sunrise: string;
  dhuhr: string;
  asr: string;
  maghrib: string;
  isha: string;
}

export const PRAYER_COLORS: Record<string, string> = {
  fajr: "var(--color-prayer-fajr)",
  dhuhr: "var(--color-prayer-dhuhr)",
  asr: "var(--color-prayer-asr)",
  maghrib: "var(--color-prayer-maghrib)",
  isha: "var(--color-prayer-isha)",
};

export const PRAYER_ORDER = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;
// Mirrors the server: a nudge can repeat once the 2-minute cooldown passes.
export const REMIND_COOLDOWN_MS = 2 * 60 * 1000;

export function dotLabel(prayer: string, timezone: string | null): string {
  let today: string;
  try {
    today = timezone
      ? new Date().toLocaleDateString("en-CA", { timeZone: timezone })
      : new Date().toLocaleDateString("en-CA");
  } catch {
    today = new Date().toLocaleDateString("en-CA");
  }
  return prayerDisplayName(prayer, today);
}

export function ComparisonRow({
  name,
  isMe,
  streak,
  sharedStreak = 0,
  weekSunnah = 0,
  rank,
  todayLogs,
  todaySunnahs,
  prayerTimes,
  currentTime,
  madhab,
  timezone,
  todayVisible = false,
  remindedAt = {},
  reminding,
  onRemind,
  onCheckIn,
}: {
  name: string;
  isMe: boolean;
  streak: number | null;
  sharedStreak?: number;
  weekSunnah?: number;
  rank?: number;
  todayLogs: Array<{ prayerName: string; status: string }>;
  todaySunnahs: string[];
  prayerTimes: PrayerTimes | null;
  currentTime: Date | null;
  madhab: string;
  timezone: string | null;
  todayVisible?: boolean;
  remindedAt?: Record<string, string>;
  reminding?: Set<string>;
  onRemind?: (prayerName: string) => void;
  onCheckIn?: (prayer: PrayerKey) => void;
}) {
  const sunnahDefs = getSunnahsForMadhab(madhab);
  // Obligation met counts prayed + assumed + excused — a hayd day is 5/5.
  const prayedCount = PRAYER_ORDER.filter((p) => {
    const log = todayLogs.find((l) => l.prayerName === p);
    return statusMeetsObligation(log?.status);
  }).length;

  return (
    <div
      className="flex items-center gap-2 px-3 py-2 sm:gap-3 sm:px-5"
      style={isMe ? { backgroundColor: "color-mix(in oklab, var(--color-accent) 4%, transparent)" } : undefined}
    >
      {/* Rank + name + streaks */}
      {rank !== undefined && (
        <div className="w-5 shrink-0 text-center text-xs font-bold tabular-nums" style={{ color: rank === 1 ? "var(--color-accent)" : "var(--color-ink-muted)" }}>
          {rank}
        </div>
      )}
      <div className="min-w-16 shrink-0 sm:min-w-28">
        <div className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
          {isMe ? "You" : name}
        </div>
        <div className="flex items-center gap-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
          <Flame className="h-3 w-3" style={{ color: "var(--color-warmth)" }} />
          <span className="tabular-nums">{streak === null ? "—" : `${streak}d`}</span>
          {sharedStreak > 0 && (
            <span className="flex items-center gap-0.5 tabular-nums" style={{ color: "var(--color-warmth)" }} title={`${sharedStreak}-day shared streak`}>
              <Handshake className="h-3 w-3" />{sharedStreak}
            </span>
          )}
          {weekSunnah > 0 && (
            <span className="tabular-nums" style={{ color: "var(--color-accent)" }} title={`${weekSunnah} confirmed sunnah & witr this week`}>
              +{weekSunnah}
            </span>
          )}
          {!isMe && timezone && (
            <span className="ml-1 hidden tabular-nums sm:inline" title={timezone}>
              {(() => {
                try {
                  return new Date().toLocaleTimeString("en-US", {
                    timeZone: timezone,
                    hour: "numeric",
                    minute: "2-digit",
                    hour12: true,
                  });
                } catch {
                  return "";
                }
              })()}
            </span>
          )}
        </div>
      </div>

      {/* Prayer dots — or a "private" note when the friend doesn't share today */}
      <div className="flex flex-1 items-center justify-center gap-1 sm:gap-2">
        <PrayerDots
          name={name}
          isMe={isMe}
          todayLogs={todayLogs}
          todaySunnahs={todaySunnahs}
          sunnahDefs={sunnahDefs}
          prayerTimes={prayerTimes}
          currentTime={currentTime}
          todayVisible={todayVisible}
          remindedAt={remindedAt}
          reminding={reminding}
          onRemind={onRemind}
          onCheckIn={onCheckIn}
          timezone={timezone}
        />
      </div>

      {/* Progress count / own check-in */}
      <div className="flex w-12 shrink-0 flex-col items-end gap-1 text-right sm:w-16">
        {(isMe || todayVisible) && (
          <span className="text-sm font-bold tabular-nums" style={{ color: prayedCount === 5 ? "var(--color-success)" : "var(--color-ink)" }}>
            {prayedCount}/5
          </span>
        )}
        {isMe && onCheckIn && (() => {
          const nextPending = PRAYER_ORDER.find((p) => {
            const log = todayLogs.find((l) => l.prayerName === p);
            return !log || log.status === "pending" || log.status === "missed";
          });
          return nextPending ? (
            <button
              onClick={() => onCheckIn(nextPending)}
              disabled={!prayerTimes}
              title={prayerTimes ? undefined : "Prayer times not loaded"}
              className="rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40"
              style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }}
            >
              Log
            </button>
          ) : null;
        })()}
      </div>
    </div>
  );
}

// ── Sunnah / Nafl pill button ──
export const SUNNAH_CATEGORY_STYLES: Record<string, { bg: string; border: string; text: string; label: string }> = {
  muakkadah: { bg: "color-mix(in oklab, var(--color-accent) 8%, transparent)", border: "var(--color-accent)", text: "var(--color-accent)", label: "Sunnah" },
  ghayr_muakkadah: { bg: "color-mix(in oklab, var(--color-ink-soft) 8%, transparent)", border: "var(--color-ink-soft)", text: "var(--color-ink-soft)", label: "Sunnah" },
  wajib: { bg: "color-mix(in oklab, var(--color-warmth) 8%, transparent)", border: "var(--color-warmth)", text: "var(--color-warmth)", label: "Wajib" },
  raghibah: { bg: "color-mix(in oklab, var(--color-success) 8%, transparent)", border: "var(--color-success)", text: "var(--color-success)", label: "Sunnah" },
  nafl_muakkadah: { bg: "color-mix(in oklab, var(--color-accent) 8%, transparent)", border: "var(--color-accent)", text: "var(--color-accent)", label: "Nafl" },
  nafl: { bg: "color-mix(in oklab, var(--color-success) 6%, transparent)", border: "var(--color-success)", text: "var(--color-success)", label: "Nafl" },
};

export function SunnahPill({
  sunnah,
  prayed,
  onToggle,
  disabled = false,
  disabledReason = "",
  late = false,
}: {
  sunnah: SunnahDefinition;
  prayed: boolean;
  onToggle: () => void;
  disabled?: boolean;
  disabledReason?: string;
  /** Window ended — still loggable (server allows backfill), just muted. */
  late?: boolean;
}) {
  const cat = SUNNAH_CATEGORY_STYLES[sunnah.category] || SUNNAH_CATEGORY_STYLES.nafl;

  return (
    <button
      onClick={disabled ? undefined : onToggle}
      disabled={disabled}
      className="sk-sunnah flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:text-[11px]"
      style={{
        borderColor: prayed ? cat.border : "var(--color-paper-3)",
        borderStyle: late && !prayed ? "dashed" : "solid",
        color: prayed ? cat.text : "var(--color-ink-muted)",
        backgroundColor: prayed ? cat.bg : "transparent",
        minHeight: 44,
        opacity: late && !prayed ? 0.6 : 1,
      }}
      title={disabled ? disabledReason : late ? `${cat.label} — ${sunnah.label} (logging late)` : `${cat.label} — ${sunnah.label}`}
    >
      {prayed ? (
        <Check className="h-3 w-3 shrink-0" />
      ) : (
        <div className="h-3 w-3 shrink-0 rounded-full border" style={{ borderColor: "var(--color-paper-3)" }} />
      )}
      <span className="whitespace-nowrap">
        {sunnah.label}
      </span>
    </button>
  );
}

/**
 * The five prayer dots — shared between the comparison row and friend cards.
 * `compact` renders smaller dots for embedding inside a card.
 */
export function PrayerDots({
  name,
  isMe,
  todayLogs,
  todaySunnahs,
  sunnahDefs,
  prayerTimes,
  currentTime,
  todayVisible,
  remindedAt = {},
  reminding,
  onRemind,
  onCheckIn,
  timezone,
  compact = false,
}: {
  name: string;
  isMe: boolean;
  todayLogs: Array<{ prayerName: string; status: string }>;
  todaySunnahs: string[];
  sunnahDefs: Array<{ key: string; associatedFard: string }>;
  prayerTimes: PrayerTimes | null;
  currentTime: Date | null;
  todayVisible: boolean;
  remindedAt?: Record<string, string>;
  reminding?: Set<string>;
  onRemind?: (prayerName: string) => void;
  onCheckIn?: (prayer: PrayerKey) => void;
  timezone: string | null;
  compact?: boolean;
}) {
  // Re-render on a timer while any cooldown is live so the dots unlock
  // the moment the 2-minute window passes. Clock = currentTime prop plus
  // a state-fed tick (Date.now() is banned in render by the purity rule).
  const [tickNow, setTickNow] = useState(0);
  const now = tickNow || (currentTime ? currentTime.getTime() : 0);
  const coolingActive = Object.values(remindedAt).some(
    (t) => !!now && now - Date.parse(t) < REMIND_COOLDOWN_MS,
  );
  useEffect(() => {
    if (!coolingActive) return;
    const t = setInterval(() => setTickNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [coolingActive]);

  if (!isMe && !todayVisible) {
    return (
      <span className="text-[11px] italic" style={{ color: "var(--color-ink-muted)" }}>
        Today&apos;s status is private
      </span>
    );
  }

  // Which prayer window we're in — viewer's clock for "You", the friend's
  // local time (their timezone vs their prayer times) for friends. Same
  // openPrayer() the check-in windows use — Fajr ends at sunrise, Isha
  // crosses midnight, and nothing is "current" between sunrise and Dhuhr.
  const currentPrayerIdx = (() => {
    if (!prayerTimes) return -1;
    let currentMinutes: number;
    const fallback = currentTime ?? new Date(0);
    if (timezone) {
      // The helper normalizes the "24:xx" midnight quirk and falls back to
      // device time on an unparseable zone. The viewer's row passes their
      // configured tz too — device-local time disagrees with the card.
      currentMinutes = getCurrentMinutesInTimezonePrecise(timezone);
    } else {
      currentMinutes = fallback.getHours() * 60 + fallback.getMinutes() + fallback.getSeconds() / 60;
    }
    const open = openPrayer(currentMinutes, {
      fajr: prayerTimes.fajr, sunrise: prayerTimes.sunrise, dhuhr: prayerTimes.dhuhr,
      asr: prayerTimes.asr, maghrib: prayerTimes.maghrib, isha: prayerTimes.isha,
    });
    return open ? PRAYER_ORDER.indexOf(open) : -1;
  })();

  const dotSize = compact ? "h-6 w-6" : "h-7 w-7 sm:h-8 sm:w-8";
  const iconSize = compact ? "h-3 w-3" : "h-3.5 w-3.5 sm:h-4 sm:w-4";
  const bellSize = compact ? "h-2.5 w-2.5" : "h-3 w-3 sm:h-3.5 sm:w-3.5";

  return (
    <>
      {PRAYER_ORDER.map((prayer, idx) => {
        const log = todayLogs.find((l) => l.prayerName === prayer);
        const visual = prayerStatusVisual(log?.status);
        const prayed = visual === "confirmed";
        const assumed = visual === "assumed";
        const excused = visual === "excused";
        const isCurrent = idx === currentPrayerIdx;
        const color = PRAYER_COLORS[prayer];
        // Spoken state for AT — "Assumed"/"Excused"/"Unmarked" come from the
        // shared label; confirmed and pending get plain words.
        const statusText = prayerStatusLabel(visual) ?? (prayed ? "prayed" : "unmarked");
        // Only the salah whose window is open RIGHT NOW is nudgeable — the
        // server enforces the same rule against the friend's local clock.
        const remindable =
          isCurrent && !isMe && todayVisible && !prayed && !assumed && !excused && (!log || log.status === "pending") && !!onRemind;
        const lastRemind = remindedAt[prayer] ? Date.parse(remindedAt[prayer]) : 0;
        const cdLeftMs = lastRemind && now ? REMIND_COOLDOWN_MS - (now - lastRemind) : 0;
        const cooling = cdLeftMs > 0;
        const wasReminded = lastRemind > 0;
        const pending = reminding?.has(prayer) ?? false;

        const dotStyle = {
          borderColor: prayed || assumed ? color : excused ? "var(--color-accent)" : isCurrent ? color : "var(--color-paper-3)",
          backgroundColor: prayed ? color : excused ? "color-mix(in oklab, var(--color-accent) 12%, transparent)" : "transparent",
          ...(isCurrent && !prayed && !assumed && !excused ? { boxShadow: `0 0 0 2px color-mix(in oklab, ${color} 30%, transparent)` } : {}),
        };
        const dotInner = prayed ? (
          <Check className={iconSize} style={{ color: "var(--color-paper)" }} />
        ) : assumed ? (
          /* Hollow check — the system assumed, the user didn't confirm */
          <Check className={iconSize} style={{ color }} />
        ) : excused ? (
          <span className="text-[10px] font-bold" style={{ color: "var(--color-accent)" }} title="Excused">E</span>
        ) : wasReminded ? (
          <Bell className={`${bellSize} ${pending || cooling ? "waqt-bell-ring" : ""}`} style={{ color: cooling ? "var(--color-ink-muted)" : "var(--color-accent)" }} />
        ) : (
          <span className="text-[10px] font-bold uppercase" style={{ color: "var(--color-ink-muted)" }}>
            {prayer.charAt(0).toUpperCase()}
          </span>
        );

        const cdLabel = `${Math.floor(cdLeftMs / 60000)}:${String(Math.ceil((cdLeftMs % 60000) / 1000)).padStart(2, "0")}`;
        return (
          <div key={prayer} className="flex flex-col items-center gap-0.5">
            {remindable ? (
              <button
                onClick={() => onRemind!(prayer)}
                disabled={cooling || pending}
                className={`flex ${dotSize} items-center justify-center rounded-full border-2 transition-colors hover:bg-[var(--color-paper-2)] active:scale-90 disabled:opacity-60 ${pending ? "waqt-remind-pop" : ""}`}
                style={dotStyle}
                aria-label={cooling ? `Nudge again in ${cdLabel}` : `Nudge ${name} to pray ${dotLabel(prayer, timezone)}`}
                title={cooling ? `Nudge again in ${cdLabel}` : wasReminded ? `Nudge ${name} again` : `Nudge ${name} to pray ${dotLabel(prayer, timezone)}`}
              >
                {dotInner}
              </button>
            ) : isMe && onCheckIn ? (
              <button
                onClick={() => onCheckIn(prayer)}
                className={`flex ${dotSize} items-center justify-center rounded-full border-2 transition-colors hover:bg-[var(--color-paper-2)] active:scale-90`}
                style={dotStyle}
                aria-label={`${dotLabel(prayer, timezone)} — ${prayed || excused ? statusText : assumed ? `${statusText} — tap to correct` : `log ${dotLabel(prayer, timezone)}`}`}
                title={`Log ${dotLabel(prayer, timezone)}`}
              >
                {dotInner}
              </button>
            ) : (
              <div
                className={`flex ${dotSize} items-center justify-center rounded-full border-2 transition-colors`}
                style={dotStyle}
                role="img"
                aria-label={`${dotLabel(prayer, timezone)} — ${statusText}`}
              >
                {dotInner}
              </div>
            )}
            {!compact && (() => {
              const sunnahCount = sunnahDefs.filter(
                (s) => s.associatedFard === prayer && todaySunnahs.includes(s.key),
              ).length;
              const totalSunnahs = sunnahDefs.filter((s) => s.associatedFard === prayer).length;
              if (totalSunnahs === 0) return null;
              return (
                <span
                  className="text-[11px] font-medium tabular-nums"
                  style={{ color: sunnahCount > 0 ? "var(--color-success)" : "var(--color-ink-muted)" }}
                >
                  {sunnahCount}/{totalSunnahs}
                </span>
              );
            })()}
          </div>
        );
      })}
    </>
  );
}
