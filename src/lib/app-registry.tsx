"use client";

/**
 * App registry — every installable "app" in the Waqt drawer/store.
 * One home: the drawer grid, the store page, and the install toggle
 * all read from CATEGORIES. Add a new app = one entry here + its key
 * in lib/nav-tabs.ts.
 */

export interface AppDef {
  key: string;       // registry key — present in hiddenTabs = hidden/uninstalled
  href: string;
  label: string;
  arabic?: string;
  description: string;
  art: () => React.ReactElement;
  ranked?: boolean;
}

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function WorkoutArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <rect x="7" y="18" width="5" height="12" rx="1.5" />
      <rect x="36" y="18" width="5" height="12" rx="1.5" />
      <rect x="13" y="15" width="6" height="18" rx="1.5" opacity="0.55" />
      <rect x="29" y="15" width="6" height="18" rx="1.5" opacity="0.55" />
      <path d="M19 24h10" />
    </svg>
  );
}

export function QiblaArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <circle cx="24" cy="24" r="17" />
      <circle cx="24" cy="24" r="13" opacity="0.35" />
      <path d="M24 9v3M24 36v3M9 24h3M36 24h3" opacity="0.6" />
      <path d="M30 18l-4.5 7.5L18 30l4.5-7.5z" fill="currentColor" stroke="none" opacity="0.9" />
      <circle cx="24" cy="24" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function BirthdayArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <circle cx="24" cy="8" r="1.6" />
      <path d="M24 11v5" />
      <path d="M12 40V27c0-2 1-3 3-3h18c2 0 3 1 3 3v13" />
      <path d="M12 31c2 2 4 2 6 0s4-2 6 0 4 2 6 0 4-2 6 0" />
      <path d="M8 40h32" />
    </svg>
  );
}

export function SubsArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M15 8h18v30l-3-2.4-3 2.4-3-2.4-3 2.4-3-2.4-3 2.4z" />
      <path d="M20 16h8" />
      <path d="M20 21h8" />
      <path d="M24 33a6 6 0 1 1 1.2-3.7" />
      <path d="M25.3 24.8v4.5h-4.5" />
    </svg>
  );
}

export function GuideArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M24 14c-4-2.5-9-3-14-2v26c5-1 10-.5 14 2 4-2.5 9-3 14-2V12c-5-1-10-.5-14 2z" />
      <path d="M24 14v26" />
      <circle cx="24" cy="26" r="5.5" />
      <path d="M26.2 23.8l-4 1.6 1.6 4 4-1.6z" />
    </svg>
  );
}

export function MasjidArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M14 34v-6a10 10 0 0 1 20 0v6" />
      <path d="M24 16v-4" />
      <circle cx="24" cy="10.5" r="1.6" />
      <path d="M10 34h28M12 38h24" />
      <path d="M8 34V22M40 34V22" />
      <circle cx="8" cy="20" r="1.6" />
      <circle cx="40" cy="20" r="1.6" />
    </svg>
  );
}

export function DhikrArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      {[...Array(9)].map((_, i) => {
        const a = Math.PI * (0.15 + (i / 8) * 0.7);
        return <circle key={i} cx={24 + 15 * Math.cos(a)} cy={22 + 15 * Math.sin(a)} r="2.6" />;
      })}
      <path d="M35 34c1.5 4 1 7-1 9" />
      <path d="M35 43h.01" />
      <circle cx="31.5" cy="40" r="2" />
      <path d="M31.5 42v3" />
    </svg>
  );
}

export function NamesArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M24 6l4.2 9.8L38 11.5l-4.3 9.8L43.5 24l-9.8 4.2 4.3 9.8-9.8-4.3L24 43.5l-4.2-9.8-9.8 4.3 4.3-9.8L4.5 24l9.8-4.2L10 10l9.8 4.2z" />
      <circle cx="24" cy="24" r="4" />
    </svg>
  );
}

export function StudyArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <circle cx="24" cy="26" r="15" />
      <path d="M24 5v4M20 5h8" />
      <path d="M24 26V17" />
      <path d="M24 26l6 4" opacity="0.55" />
    </svg>
  );
}

export function LearnArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M24 12c-4-2.5-9-3-14-2v28c5-1 10-.5 14 2 4-2.5 9-3 14-2V10c-5-1-10-.5-14 2z" />
      <path d="M14 17c2.5-.4 5-.2 7 .5M14 23c2.5-.4 5-.2 7 .5M34 17c-2.5-.4-5-.2-7 .5M34 23c-2.5-.4-5-.2-7 .5" opacity="0.5" />
    </svg>
  );
}

export function QuranArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <rect x="10" y="8" width="28" height="32" rx="2.5" />
      <path d="M16 8v32" opacity="0.4" />
      <circle cx="27" cy="24" r="6.5" />
      <path d="M27 19.5l1 2.6 2.8.2-2.2 1.8.7 2.8-2.3-1.5-2.3 1.5.7-2.8-2.2-1.8 2.8-.2z" fill="currentColor" stroke="none" opacity="0.85" />
    </svg>
  );
}

export function MutashabihArt() {
  // Two near-identical cards overlapping — verses that look alike.
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <rect x="9" y="14" width="22" height="28" rx="3" opacity="0.45" />
      <rect x="17" y="8" width="22" height="28" rx="3" />
      <path d="M22 15h12M22 20h12M22 25h8" opacity="0.5" />
      <path d="M34 30l2.5 2.5L39 30" fill="none" />
    </svg>
  );
}

export function TalksArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <circle cx="24" cy="24" r="16" />
      <path d="M21 18.5v11l9-5.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function MessageArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M10 12h28a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H20l-7 7v-7h-3a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4z" />
      <circle cx="17" cy="23" r="1.8" />
      <circle cx="24" cy="23" r="1.8" />
      <circle cx="31" cy="23" r="1.8" />
    </svg>
  );
}

export function NotificationsArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M15 32V21a9 9 0 0 1 18 0v11l4 5H11l4-5Z" />
      <path d="M21 40a3 3 0 0 0 6 0" />
      <path d="M24 7v4" opacity=".5" />
    </svg>
  );
}

export function FriendsArt() {
  // Orbiting nodes around a center — the friend map.
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <circle cx="24" cy="24" r="4" fill="currentColor" stroke="none" opacity="0.85" />
      <circle cx="24" cy="24" r="10" opacity="0.35" />
      <circle cx="24" cy="24" r="16.5" opacity="0.2" />
      <circle cx="24" cy="14" r="2.4" />
      <circle cx="34" cy="27" r="2.4" />
      <circle cx="16" cy="31" r="2.4" />
      <circle cx="24" cy="40.5" r="2.4" />
      <circle cx="9.5" cy="18" r="2.4" />
      <path d="M24 16.4V20M31.7 25.6l-3-1.8M18.3 29.4l2.6-2M24 38.1v-3.5M11.5 19.7l2.4 1.6" opacity="0.4" />
    </svg>
  );
}

export function ShieldArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M24 5l15 5v11c0 10-6.5 18-15 22-8.5-4-15-12-15-22V10z" />
      <path d="M29 18a7.5 7.5 0 1 0 4 13.4A9 9 0 1 1 29 18z" fill="currentColor" stroke="none" opacity="0.85" />
    </svg>
  );
}

export function NasheedArt() {
  // A lyric sheet with a single held note — vocal, not instrumental.
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <rect x="11" y="7" width="26" height="34" rx="3" />
      <path d="M17 14h14M17 19h9" opacity="0.45" />
      <circle cx="22" cy="31" r="2.6" />
      <path d="M24.6 31v-7.5c2.4.4 4.4-.4 5.4-2.2" />
      <path d="M17 36h14" opacity="0.45" />
    </svg>
  );
}

export function StoreArt() {
  // Bag with a star
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M12 15h24l-1.5 24a3 3 0 0 1-3 2.8h-15a3 3 0 0 1-3-2.8z" />
      <path d="M18 15a6 6 0 0 1 12 0" />
      <path d="M24 22l1.6 3.3 3.6.3-2.7 2.4.8 3.5-3.3-1.9-3.3 1.9.8-3.5-2.7-2.4 3.6-.3z" fill="currentColor" stroke="none" opacity="0.85" />
    </svg>
  );
}

export function SiratArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M8 34c7-10 13-15 20-18 4-2 8-3 12-3" />
      <path d="M8 38h32" opacity="0.35" />
      <circle cx="12" cy="31" r="3" fill="currentColor" stroke="none" opacity="0.8" />
      <path d="M33 10l7 3-4 6" />
    </svg>
  );
}

export function FidgetArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <circle cx="16" cy="18" r="7" />
      <circle cx="33" cy="18" r="7" opacity="0.55" />
      <circle cx="24.5" cy="31" r="7" opacity="0.35" />
      <circle cx="24.5" cy="31" r="2" fill="currentColor" stroke="none" opacity="0.8" />
    </svg>
  );
}

export function QuranTesterArt() {
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M24 6a7 7 0 0 1 7 7v10a7 7 0 0 1-14 0V13a7 7 0 0 1 7-7z" />
      <path d="M13 21a11 11 0 0 0 22 0" />
      <path d="M24 32v7" />
      <path d="M17 42h14" />
      <circle cx="38" cy="13" r="3.4" opacity="0.6" />
      <path d="M36.6 12.4l2.8 2.8" opacity="0.6" />
    </svg>
  );
}

export function ReciteCoachArt() {
  // The signature gold contour: a melodic phrase climbing an octave, guide
  // bands faint behind it, leading dot at its peak — the app's own canvas.
  return (
    <svg viewBox="0 0 48 48" {...STROKE} aria-hidden="true">
      <path d="M8 16h30M8 40h30" opacity="0.3" />
      <path d="M10 36c6 0 7-8 12-8 4.5 0 5-10 9.5-10 3 0 3.5 6 6.5 6" />
      <circle cx="38" cy="24" r="2.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export const ALL_APPS: AppDef[] = [
  { key: "/qibla", href: "/qibla", label: "Qibla", arabic: "قبلة", description: "Direction to the Kaaba, live compass", art: QiblaArt },
  { key: "/dhikr", href: "/dhikr", label: "Dhikr", arabic: "ذكر", description: "Tasbih counter with sequences", art: DhikrArt },
  { key: "/masjids", href: "/masjids", label: "Masjids", arabic: "مساجد", description: "Nearby masjids & iqamah times", art: MasjidArt },
  { key: "/myapps/sirat/index.html", href: "/myapps/sirat/index.html", label: "Sirat", arabic: "سير", description: "Offline-first halal places, masjids and things to do", art: SiratArt },
  { key: "/myapps/fidget/index.html", href: "/myapps/fidget/index.html", label: "Fidget", description: "57 pocket toys — pinball, zen sand, launch bays", art: FidgetArt },

  { key: "/quran", href: "/quran", label: "AyaTrace", arabic: "قرآن", description: "Name the surah from a verse", art: QuranArt, ranked: true },
  { key: "/quran-tester", href: "/quran-tester", label: "Quran Tester", arabic: "تلاوة", description: "Recite from memory — it follows and catches mistakes", art: QuranTesterArt },
  { key: "/recite", href: "/recite", label: "Recite Coach", arabic: "مقامات", description: "Recite beautifully — pitch, pace and tajwid graded on-device", art: ReciteCoachArt },
  { key: "/mutashabihat", href: "/mutashabihat", label: "Mutashabih", arabic: "متشابه", description: "Train on verses that look alike", art: MutashabihArt, ranked: true },
  { key: "/names", href: "/names", label: "99 Names", arabic: "أسماء الله", description: "Names of Allah, one a day", art: NamesArt },
  { key: "/study", href: "/study", label: "Study", arabic: "دراسة", description: "Focus timer & ambient sounds", art: StudyArt },
  { key: "/learn", href: "/learn", label: "Learn", arabic: "علم", description: "Prayer knowledge, step by step", art: LearnArt },
  { key: "/talks", href: "/talks", label: "Talks", arabic: "دروس", description: "Lectures & khutbahs", art: TalksArt },
  { key: "/nasheeds", href: "/nasheeds", label: "Nasheeds", arabic: "أناشيد", description: "Nasheed lyrics to read and follow along", art: NasheedArt },
  { key: "/subscriptions", href: "/subscriptions", label: "Money", arabic: "مصاريف", description: "Subscriptions & spending log", art: SubsArt },
  { key: "/birthdays", href: "/birthdays", label: "Birthdays", arabic: "أعياد", description: "Never miss one again", art: BirthdayArt },
  { key: "messages", href: "/messages", label: "Messages", arabic: "رسائل", description: "Prayer-friend chats", art: MessageArt },
  { key: "/notifications", href: "/notifications", label: "Notifications", description: "Requests, messages and app alerts", art: NotificationsArt },
  { key: "/friends", href: "/friends", label: "Friends", arabic: "أصدقاء", description: "Your people, mapped — who, where, how close", art: FriendsArt },
  { key: "/workout", href: "/workout", label: "Workout", description: "Splits, tier-ranked exercises & live session tracking", art: WorkoutArt },
  { key: "/guide", href: "/guide", label: "Guide", arabic: "دليل", description: "How Waqt works", art: GuideArt },
];

export const APP_BY_KEY = new Map(ALL_APPS.map((a) => [a.key, a]));

export const CATEGORIES: { title: string; keys: string[] }[] = [
  { title: "Prayer", keys: ["/qibla", "/dhikr", "/masjids", "/myapps/sirat/index.html"] },
  { title: "Quran", keys: ["/quran", "/quran-tester", "/recite", "/mutashabihat", "/names"] },
  { title: "Study", keys: ["/study", "/learn", "/talks", "/nasheeds"] },
  { title: "Life", keys: ["/workout", "/subscriptions", "/birthdays", "/myapps/fidget/index.html"] },
  { title: "Social", keys: ["messages", "/friends", "/notifications"] },
  { title: "Help", keys: ["/guide"] },
];
