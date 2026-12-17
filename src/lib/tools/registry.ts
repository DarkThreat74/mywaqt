/**
 * Public tools catalog — /tools. Each entry is a standalone page that can
 * be installed as its own PWA (per-tool manifest + icon).
 */

export interface ToolDef {
  slug: string;
  no: string;            // catalog number, e.g. "T001"
  name: string;
  arabic: string;
  tagline: string;
  description: string;
  category: "quran" | "prayer" | "life";
  status: "online" | "beta" | "soon";
  /** Doodle strokes for the catalog card + app icon (24×24 viewBox). */
  doodle: string[];
  /** One-time setup note shown on the card + install screen. */
  setup?: string;
}

export const TOOLS: ToolDef[] = [
  {
    slug: "ayatrace",
    no: "T001",
    name: "AyaTrace",
    arabic: "تحدي القرآن",
    tagline: "Shown an ayah — name its surah.",
    description:
      "Train your eye for the Quran's own texture. Easy mode gives you the full ayah and hints; Medium shows a fragment that exists nowhere else in the Book; Advanced opens all 114 surahs.",
    category: "quran",
    status: "online",
    doodle: [
      "M4 5c3-1.5 5-1.5 8 0v14c-3-1.5-5-1.5-8 0V5Z",
      "M12 5c3-1.5 5-1.5 8 0v14c-3-1.5-5-1.5-8 0V5Z",
      "M7 9h2M7 12h2M15 9h2M15 12h2",
    ],
  },
  {
    slug: "mutashabih",
    no: "T002",
    name: "Mutashabih",
    arabic: "متشابه",
    tagline: "The look-alike verses, untangled.",
    description:
      "Fragments that repeat across the Quran — the ones only a hafiz can hold apart. Count where a shared phrase appears, mark every home it lives in, or pick which ending belongs to which surah.",
    category: "quran",
    status: "online",
    doodle: [
      "M8 5h11a3 3 0 0 1 0 6H8a3 3 0 0 1 0-6Z",
      "M5 13h11a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6Z",
      "M8 8h.01M16 16h.01",
    ],
  },
  {
    slug: "quran-tester",
    no: "T003",
    name: "Quran Tester",
    arabic: "اختبار التلاوة",
    tagline: "Recite. It follows you on the page.",
    description:
      "An on-device recitation companion: it listens, tracks which word you're on in the mushaf, and flags the spots you stumble. Recite from memory and it keeps up — lose your place and it finds you again.",
    category: "quran",
    status: "beta",
    doodle: [
      "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z",
      "M6 11a6 6 0 0 0 12 0",
      "M12 17v4M9 21h6",
    ],
    setup: "One-time setup: downloads the on-device recognition engine (~85 MB) once — then it works offline. Your voice never leaves the phone.",
  },
  {
    slug: "sirat",
    no: "T004",
    name: "Sirat",
    arabic: "صراط",
    tagline: "Halal places, mapped.",
    description:
      "Certified halal restaurants, stores, masjids and things to do around Chicagoland — HMS and HFSAA listings on an offline map.",
    category: "life",
    status: "online",
    doodle: [
      "M12 21s-6-5.1-6-10a6 6 0 1 1 12 0c0 4.9-6 10-6 10Z",
      "M12 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
    ],
  },
  /* ── On the bench — being sharpened, not launchable yet ── */
  {
    slug: "tasbih",
    no: "T005",
    name: "Tasbih",
    arabic: "تسبيح",
    tagline: "The pocket counter.",
    description: "A hand tally that remembers: dhikr sequences with targets, a bead-line that moves as you tap, and counts that survive closing the app.",
    category: "prayer",
    status: "soon",
    doodle: [
      "M12 4v2",
      "M12 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
      "M8 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
      "M16 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
    ],
  },
  {
    slug: "qibla",
    no: "T006",
    name: "Qibla",
    arabic: "قبلة",
    tagline: "The direction, anywhere.",
    description: "A compass that points home — calibrated against the sun when the sensors lie, accurate to the Kaaba from anywhere on earth.",
    category: "prayer",
    status: "soon",
    doodle: [
      "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
      "M15 9l-2 4-4 2 2-4 4-2Z",
      "M12 3v2M12 19v2M3 12h2M19 12h2",
    ],
  },
  {
    slug: "names",
    no: "T007",
    name: "The 99 Names",
    arabic: "الأسماء الحسنى",
    tagline: "One Name a day.",
    description: "Al-Asma ul-Husna as a daily companion — Arabic calligraphy, transliteration, and meaning, paced so a name a day becomes ninety-nine.",
    category: "quran",
    status: "soon",
    doodle: [
      "M6 4v16M18 4v16",
      "M6 8c4-2 8-2 12 0M6 12c4-2 8-2 12 0M6 16c4-2 8-2 12 0",
    ],
  },
  {
    slug: "hijri",
    no: "T008",
    name: "Hijri Today",
    arabic: "هجري",
    tagline: "Two calendars, one glance.",
    description: "The Islamic date beside the civil one — month lengths, the crescent's phase, and the days that matter marked before they arrive.",
    category: "life",
    status: "soon",
    doodle: [
      "M17 4a8 8 0 1 0 3 15.5A9 9 0 0 1 17 4Z",
      "M15 7l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8L15 7Z",
    ],
  },
];

export function getTool(slug: string): ToolDef | undefined {
  return TOOLS.find((t) => t.slug === slug);
}
