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
];

export function getTool(slug: string): ToolDef | undefined {
  return TOOLS.find((t) => t.slug === slug);
}
