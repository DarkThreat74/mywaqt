# DESIGN.md — UI Redesign Foundation
> The authoritative working document for the complete UI overhaul.
> Read this before touching any UI. Update it as the migration proceeds.

## 1. What exists today (measured, not guessed)

- **226 tsx files, 78,890 lines of UI.** Top 10 files = 32% of all UI.
- **18 monoliths over 1,000 lines**; 54 mid-size (300-1000); 154 small.
- **~5,055 inline `style={{}}` usages** — the dominant styling mechanism.
  This is the single biggest migration cost: visual structure is hardcoded
  per-spot instead of living in shared primitives.
- **54 shared components** in src/components/ but no primitive kit (no
  ui/ directory — every screen hand-rolls its own buttons, cards, inputs).
- **135 client components** — heavy client-side interactivity everywhere.

## 2. The token system (the migration's best friend)

All design tokens live in `src/app/globals.css` (535 lines) as CSS custom
properties, consumed by 128 files via `var(--color-*)`:

- Ink scale: `--color-ink/-soft/-muted/-faint` (never pure black)
- Paper scale: `--color-paper/-2/-3` (never pure white)
- Accent: deep teal `--color-accent/-soft/-faint`; warmth terracotta
- Semantic: error/success/focus
- Categorical: 8 exercise-tier hues, 5 prayer identity hues
- Fonts: Spectral (body), Amiri (Arabic), Geist Mono
- **Dark theme exists** via `[data-theme="dark"]` token overrides
- **Legacy WebView fallback**: full hex mirror behind @supports not (oklch)
  — any new token MUST be added in all three places (light, dark, fallback x2)

**Implication: a pure re-theme (fonts, hues, textures) is a globals.css-level
change. A structural redesign (the postcard style: tape, stamps, rotation,
torn edges) requires new primitive components.**

## 3. The monolith breakdown map (top 60 files)

| lines | inline | client | file |
|---|---|---|---|
| 4161 | 269 | yes | `src/app/(app)/calendar/day/DayViewClient.tsx` |
| 3806 | 258 | yes | `src/app/(app)/prayer/PrayerDashboardClient.tsx` |
| 3355 | 186 | yes | `src/features/quran-tester/QuranTesterClient.tsx` |
| 2731 | 194 | yes | `src/app/(app)/settings/SettingsClient.tsx` |
| 2563 | 168 | yes | `src/app/(app)/homework/HomeworkClient.tsx` |
| 2124 | 170 | yes | `src/components/study-session.tsx` |
| 1861 | 153 | yes | `src/app/(app)/friends/FriendsClient.tsx` |
| 1846 | 145 | yes | `src/app/admin/AdminTalks.tsx` |
| 1704 | 120 | yes | `src/app/(app)/onboarding/wizard.tsx` |
| 1688 | 140 | yes | `src/app/(app)/workout/active/ActiveWorkoutClient.tsx` |
| 1465 | 87 | yes | `src/components/advanced-audio-player.tsx` |
| 1331 | 195 | yes | `src/app/(app)/workout/WorkoutClient.tsx` |
| 1319 | 119 | yes | `src/app/(app)/subscriptions/SubscriptionsClient.tsx` |
| 1302 | 86 | yes | `src/components/masjid-finder.tsx` |
| 1206 | 43 | yes | `src/app/(app)/guide/GuideClient.tsx` |
| 1126 | 78 | yes | `src/app/(app)/goals/tabs/GoalsTab.tsx` |
| 1093 | 83 | yes | `src/app/(app)/birthdays/BirthdaysClient.tsx` |
| 1088 | 71 | yes | `src/app/(app)/talks/TalksClient.tsx` |
| 975 | 70 | yes | `src/features/recite-coach/ReciteCoachClient.tsx` |
| 974 | 61 | yes | `src/app/(app)/goals/tabs/TodayTab.tsx` |
| 924 | 51 | yes | `src/app/user/public/[token]/PublicCalendarClient.tsx` |
| 917 | 33 |  | `src/components/workout/XRayVisualizer.tsx` |
| 901 | 103 | yes | `src/app/(app)/workout/peak/page.tsx` |
| 889 | 65 | yes | `src/components/plan-blocks-sheet.tsx` |
| 850 | 103 | yes | `src/app/(app)/settings/misc/MiscClient.tsx` |
| 826 | 38 | yes | `src/components/tools-menu.tsx` |
| 815 | 49 | yes | `src/app/(app)/learn/LearnClient.tsx` |
| 793 | 0 | yes | `src/components/notification-scheduler.tsx` |
| 776 | 44 | yes | `src/components/prayer-checkin-popup.tsx` |
| 725 | 30 | yes | `src/app/(app)/calendar/month/MonthViewClient.tsx` |
| 689 | 42 | yes | `src/app/(app)/qibla/QiblaCompassClient.tsx` |
| 671 | 65 | yes | `src/app/(app)/quran/QuranChallengeClient.tsx` |
| 669 | 68 | yes | `src/app/(app)/profile/ProfileClient.tsx` |
| 658 | 9 | yes | `src/app/(app)/study/refocus-techniques.tsx` |
| 644 | 49 | yes | `src/app/(app)/subscriptions/SpendingLog.tsx` |
| 635 | 30 | yes | `src/app/(app)/nasheeds/[slug]/NasheedClient.tsx` |
| 625 | 54 |  | `src/app/page.tsx` |
| 616 | 43 | yes | `src/app/(app)/goals/tabs/HabitsTab.tsx` |
| 589 | 60 | yes | `src/components/workout/ArchetypePicker.tsx` |
| 581 | 106 | yes | `src/app/(app)/workout/profile/page.tsx` |
| 562 | 52 | yes | `src/app/admin/AdminRecite.tsx` |
| 553 | 50 | yes | `src/app/(app)/mutashabihat/MutashabihClient.tsx` |
| 552 | 18 | yes | `src/components/workout/GuidedCamera.tsx` |
| 540 | 37 | yes | `src/app/(app)/dhikr/DhikrCounterClient.tsx` |
| 534 | 30 | yes | `src/app/admin/AdminSettings.tsx` |
| 532 | 34 | yes | `src/app/(app)/calendar/list/ListViewClient.tsx` |
| 527 | 22 | yes | `src/app/(app)/study/StudyGuide.tsx` |
| 520 | 38 | yes | `src/components/study-stats-sheet.tsx` |
| 519 | 40 | yes | `src/app/(auth)/signup/page.tsx` |
| 512 | 51 | yes | `src/components/notification-center.tsx` |
| 512 | 24 | yes | `src/components/fun-fact-popup.tsx` |
| 490 | 52 | yes | `src/app/(app)/quran/MatchView.tsx` |
| 481 | 12 | yes | `src/app/(app)/goals/GoalsPageClient.tsx` |
| 477 | 32 | yes | `src/app/(app)/goals/tabs/ChoresTab.tsx` |
| 476 | 0 | yes | `src/components/audio-player-context.tsx` |
| 462 | 43 | yes | `src/app/(app)/mutashabihat/MutashabihMatchView.tsx` |
| 440 | 59 | yes | `src/features/recite-coach/ui/ReportCard.tsx` |
| 438 | 28 | yes | `src/app/(auth)/login/page.tsx` |
| 429 | 31 | yes | `src/app/admin/AdminShell.tsx` |
| 424 | 48 | yes | `src/app/goals/shared/[token]/SharedGoalsClient.tsx` |

## 4. Breakdown order — biggest-first, each independently shippable

1. `DayViewClient.tsx` (4,160) — extract: event-card, hour-grid, overlap-layout engine (pure ts), prayer-band
2. `PrayerDashboardClient.tsx` (3,805) — extract: countdown, checkin-card, timeline
3. `SettingsClient.tsx` (2,730) — extract: settings-row, section-header, toggle
4. `HomeworkClient.tsx` (2,562), `study-session.tsx` (2,123), `FriendsClient.tsx` (1,860)
5. Long tail — migrate opportunistically when touched

Extraction rule: logic hooks (`useX`) separate from presentation; pure
functions (layout math, overlap engine) leave the component entirely.

## 5. The primitive kit to build FIRST (before any screen migration)

Every screen hand-rolls these today. Postcard-style versions become the
vocabulary of the whole redesign:

`PCard` (paper card w/ optional tape corner, rotation), `PButton`,
`PInput`, `PModal` (letter-style), `PBadge/Stamp`, `PToggle`,
`PSectionHeader` (handwritten), `PDivider` (torn edge), `PEmptyState`

Rules for the kit: tokens only, no inline hex; rotation random-but-stable
(per-id hash, not per-render); Arabic text never uses handwriting fonts —
Amiri or a dignified naskh stays for sacred content.

## 6. Platform coverage — why one redesign hits everything

- PWA: same CSS on desktop/mobile/tablet
- Capacitor Android/iOS: same webview, same CSS (Java shell untouched)
- Half-screen/foldable: existing 320/375/414/768 verification widths stay
  the contract; paper textures must use `background-size: cover` or repeat,
  rotation transforms must not trigger horizontal overflow (root has
  `overflow-x: clip` already — preserve it)
- Safe areas: capacitor insets already handled in shell — primitive kit
  must not add fixed bottom elements without inset padding

## 7. Migration protocol per screen

1. Extract monolith into logic + presentation (no visual change — ship it)
2. Swap hand-rolled elements for kit primitives one at a time (ship each)
3. Apply postcard structural decorations last (tape, stamps, rotation)
4. Verify 320/375/414/768 + dark theme + legacy-WebView fallback

Never: big-bang rewrites, visual changes mixed into logic extraction commits.

## 8. Open questions for the user (do not guess)

- Handwriting font choice for Latin? (Arabic stays Amiri — confirm)
- Postcard style everywhere including sacred/quran reading surfaces, or
  those keep a quieter dignified variant?
- Dark theme: does the postcard metaphor extend (dark kraft paper?) or
  simplify?
- Texture assets: generated/paper scans — where from?
