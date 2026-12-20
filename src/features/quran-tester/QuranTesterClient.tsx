"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { BookOpen, BookOpenCheck, Bookmark, Check, ChevronLeft, ChevronRight, Download, Eye, EyeOff, FolderOpen, HardDriveDownload, Home, ListChecks, Loader2, Mic, MicOff, Pause, Play, RefreshCw, Settings, Square, Trash2, User2, X } from "lucide-react";
import { ENGINE_ASSETS, TIER_INFO, downloadEngine, engineInstalled, installedTier, preferredTier, wipeQuranTesterData, type EngineTier } from "./engine";
import { loadAyahPages, loadBasmalaFont, loadMutashabihat, loadPage, loadPageFont, loadSurahMeta, warmMushaf, type AyahPages, type MushafPage, type SurahMetaEntry } from "./mushaf";
import { removeMistakeAt, saveMistake, syncMistakes, type Mistake } from "./mistakes";
import {
  buildIndex, coveredInSpan, distOf, flushCoverage, JUZ_START, keyOf, loadCoverage, loadPlan, markCovered,
  savePlan, stampDay, isDayDone, maybeKhatma, todayKey, todaySpan,
  loadLastPos, saveLastPos,
  type AyahIndex, type LastPos, type Loc, type Plan,
} from "./plan";
import { pauseQt, qtBorrowed, qtOrb, qtPost, qtState, qtTake, resumeQt, startQt, stopQt, subscribeQt, teardownQt, warmQt } from "./session";
import { tailOf, type MutashabihFamily } from "@/lib/mutashabih";
import { loadAyahText } from "@/lib/quran-ayahs";

/**
 * Quran Tester — recite anywhere in the Quran; the app follows you on a real
 * 15-line mushaf and flags mistakes for confirmation. Fully on-device: the
 * recognition engine downloads once (~85MB) and audio never leaves the phone.
 *
 * Self-contained under src/features/quran-tester/ — extractable later.
 */

type ListenState = "idle" | "warming" | "listening" | "paused";
const PAGE_COUNT = 604;

// Timestamps live at module scope so render-tree purity checks stay happy —
// event handlers call this, not Date.now() inline.
function nowMs() { return Date.now(); }

const issueLabel = (kind: string) =>
  ({
    possible_omission: "possible missed word",
    possible_substitution: "possible wrong word",
    possible_vowel: "possible vowel slip",
    possible_repetition: "possible repetition",
    possible_skipped_ayah: "skipped ayah",
    similar_verse: "look-alike verse",
    unclear_ayah: "unclear ayah",
    manual: "marked mistake",
    diversion: "jumped here",
  } as Record<string, string>)[kind] ?? "possible mistake";

/* ── Page bookmarks — "I left off here" markers. LocalStorage is the
   offline cache; every write ALSO goes to /api/quran-tester/bookmarks so
   the list follows the account across devices. Logged-out calls 401 and
   the local copy just stands. ── */
interface PageBookmark { id: string; page: number; label: string; t: number }
const BM_KEY = "qt:bookmarks";
const BM_TOMB_KEY = "qt:bookmark-tombs";
function loadBookmarks(): PageBookmark[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BM_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((b): b is PageBookmark => typeof b?.page === "number" && typeof b?.id === "string")
      : [];
  } catch { return []; }
}
function saveBookmarks(list: PageBookmark[]) {
  try { localStorage.setItem(BM_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}
function bmTombs(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(BM_TOMB_KEY) ?? "[]")); }
  catch { return new Set(); }
}
function saveBmTombs(s: Set<string>) {
  try { localStorage.setItem(BM_TOMB_KEY, JSON.stringify([...s])); } catch { /* ignore */ }
}

/* ── "Left off" trail — same contract as bookmarks: localStorage is the
   offline cache, /api/quran-tester/leftoff is the roaming copy. The trail
   is ONE document (≤3 stops) so sync is whole-document last-writer-wins —
   no tombstones needed. ── */
interface LeftOffEntry { s: number; a: number; w: number; at: number }
const LO_KEY = "qt:leftoff";
function loadLeftOff(): LeftOffEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LO_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((e): e is LeftOffEntry => Number.isInteger(e?.s) && Number.isInteger(e?.a) && Number.isInteger(e?.w) && typeof e?.at === "number")
      : [];
  } catch { return []; }
}
function saveLeftOff(list: LeftOffEntry[]) {
  try { localStorage.setItem(LO_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
  void fetch("/api/quran-tester/leftoff", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entries: list }),
  }).catch(() => {});
}
/** Newest document wins: a stop recorded on another device (or before the
 *  local write could flush) lands here; a newer local trail pushes up. */
async function syncLeftOff(): Promise<LeftOffEntry[] | null> {
  const local = loadLeftOff();
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const res = await fetch("/api/quran-tester/leftoff", { cache: "no-store" });
    if (!res.ok) return null;
    const body = await res.json() as { entries?: LeftOffEntry[]; updatedAt?: string | null };
    const remote = Array.isArray(body?.entries) ? body.entries : [];
    const remoteT = Date.parse(body?.updatedAt ?? "") || 0;
    const localT = local[0]?.at ?? 0; // entries are newest-first
    if (remoteT > localT && (remote.length || !local.length)) {
      // Adopt only a non-empty remote — an empty doc "winning" on clock
      // skew would wipe a populated local trail.
      saveLeftOffLocal(remote);
      return remote;
    }
    if (local.length && localT > remoteT) {
      void fetch("/api/quran-tester/leftoff", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: local }),
      }).catch(() => {});
    }
    return null; // local already current
  } catch { return null; }
}
function saveLeftOffLocal(list: LeftOffEntry[]) {
  try { localStorage.setItem(LO_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}
function pushBookmark(b: PageBookmark) {
  void fetch("/api/quran-tester/bookmarks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId: b.id, page: b.page, label: b.label }),
  }).catch(() => {});
}
function deleteRemoteBookmark(id: string) {
  void fetch("/api/quran-tester/bookmarks", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId: id }),
  }).catch(() => {});
}
/** Server-authoritative merge: remote wins on matching ids, local-only
 *  rows push up, tombstoned ids can't resurrect. */
async function syncBookmarks(): Promise<PageBookmark[]> {
  const local = loadBookmarks();
  if (typeof navigator !== "undefined" && !navigator.onLine) return local;
  try {
    const res = await fetch("/api/quran-tester/bookmarks", { cache: "no-store" });
    if (!res.ok) return local;
    const remote = (await res.json()).bookmarks as { clientId: string; page: number; label: string; updatedAt: string }[];
    const remoteIds = new Set(remote.map((r) => r.clientId));
    const tombs = bmTombs();
    for (const t of [...tombs]) {
      if (!remoteIds.has(t)) tombs.delete(t); // delete landed — prune
      else deleteRemoteBookmark(t);
    }
    saveBmTombs(tombs);
    for (const b of local) if (!remoteIds.has(b.id)) pushBookmark(b);
    const byId = new Map(local.map((b) => [b.id, b]));
    for (const r of remote) {
      if (tombs.has(r.clientId)) continue;
      const localBm = byId.get(r.clientId);
      const remoteT = Date.parse(r.updatedAt) || 0;
      // Last-writer-wins on matching ids: an offline re-point (page moved
      // while the POST was queued/failed) is NEWER than the server copy —
      // keep it and push it up, or the offline update is silently lost.
      if (localBm && localBm.t > remoteT) {
        if (localBm.page !== r.page || localBm.label !== r.label) pushBookmark(localBm);
        continue;
      }
      byId.set(r.clientId, { id: r.clientId, page: r.page, label: r.label, t: remoteT || nowMs() });
    }
    const merged = [...byId.values()].sort((a, b) => b.t - a.t);
    saveBookmarks(merged);
    return merged;
  } catch {
    return local;
  }
}
/** Smooth scrolling respects the user's reduced-motion setting. */
function prefersReducedMotion() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

let qtDingCtx: AudioContext | null = null;
function ding(freq = 760, vol = 0.08, dur = 0.35) {
  try {
    qtDingCtx ??= new AudioContext();
    const t = qtDingCtx.currentTime;
    const o = qtDingCtx.createOscillator();
    const g = qtDingCtx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(qtDingCtx.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  } catch {}
}
/** Three bells together — the "you moved" signature. */
function ding3() {
  ding(980, 0.14, 0.22);
  setTimeout(() => ding(980, 0.14, 0.22), 160);
  setTimeout(() => ding(980, 0.14, 0.22), 320);
}

/** Standard Madani mushaf juz → start page (604-page edition). */
const JUZ_PAGES = [1,22,42,62,82,102,121,142,162,182,201,222,242,262,282,302,322,342,362,382,402,422,442,462,482,502,522,542,562,582];

type SurahMeta = SurahMetaEntry;

type PageCursor = { s: number; a: number; w: number | null } | null;
type PageDivZone = { w1: number; w2: number; altS: number; altA: number };

// Same normalization as scripts/build-muta-index.mjs — lets the family's
// quran.json-tokenized word span land on the page's QPC mushaf words by
// text, not by index (the two tokenizations don't provably align).
const MUTA_MARK_RE = /[ً-ٰٟـۖ-ۭ࣠-ࣿ]/g;
function normMutaWord(w: string): string {
  let s = w
    .replace(MUTA_MARK_RE, "")
    .replace(/[ٱأإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
  if (s.length > 3 && /^[وفبل]/.test(s)) s = s.slice(1);
  return s;
}

/** Mushaf word keys ("s:a:w") covered by this ayah's look-alike fragments —
 *  computed per page by aligning each family's normalized span onto the
 *  page's normalized word stream. Maps each word key to its family index in
 *  the ayah's family list so a tap opens exactly the grouping tapped. */
function mutaWordMap(data: MushafPage, muta: Map<string, MutashabihFamily[]>): Map<string, number> {
  const out = new Map<string, number>();
  const byAyah = new Map<string, { wiN: number; t: string }[]>();
  for (const line of data.lines) {
    for (const w of line.words ?? []) {
      const [s, a, wiN] = w.location.split(":").map(Number);
      const k = `${s}:${a}`;
      const list = byAyah.get(k) ?? [];
      if (!list.length) byAyah.set(k, list);
      list.push({ wiN, t: normMutaWord(w.word) });
    }
  }
  for (const [key, words] of byAyah) {
    const fams = muta.get(key);
    if (!fams?.length) continue;
    const offs: number[] = [];
    let joined = "";
    for (const w of words) { offs.push(joined.length); joined += w.t; }
    for (let fi = 0; fi < fams.length; fi++) {
      const inst = fams[fi].instances.find((i) => i.s === Number(key.split(":")[0]) && i.a === Number(key.split(":")[1]));
      if (!inst) continue;
      const frag = inst.ar.split(/\s+/).filter(Boolean).slice(inst.i0, inst.i1).map(normMutaWord).join("");
      if (!frag) continue;
      const at = joined.indexOf(frag);
      if (at < 0) continue; // tokenizations disagree — mark nothing rather than paint wrong words
      // Phantom-section guard: the match must land on word boundaries. A
      // short normalized fragment can otherwise collide mid-word (inside a
      // longer word's letters) and paint a section that has no real twin.
      const end = at + frag.length;
      if (!offs.includes(at) || !offs.includes(end) && end !== joined.length) continue;
      for (let i = 0; i < words.length; i++) {
        const w0 = offs[i], w1 = w0 + words[i].t.length;
        if (w1 > at && w0 < end) out.set(`${key}:${words[i].wiN}`, fi);
      }
    }
  }
  return out;
}

const MushafPageView = memo(function MushafPageView({
  p, data, fontReady, bsmlReady, failed, interactive, cursor, suspects, confirmed,
  diversions, jump, pin, divZones, lockFx, memorize, covSnap, revealed,
  muta, showMuta, mutaTarget, leftOff,
  onWordTap, onMarkManual, onRetry,
}: {
  p: number;
  data?: MushafPage;
  fontReady: boolean;
  bsmlReady: boolean;
  failed: boolean;
  interactive: boolean;
  cursor: PageCursor;
  suspects: Map<string, string>;
  confirmed: Map<string, Mistake>;
  diversions: Set<string>;
  jump: { to: Loc; expected: Loc; at: number; silent?: boolean } | null;
  pin: { s: number; a: number; w: number } | null;
  divZones: Map<string, PageDivZone>;
  lockFx: { s: number; a: number; n: number } | null;
  memorize: boolean;
  covSnap: Set<string>;
  revealed: Set<string>;
  muta: Map<string, MutashabihFamily[]>;
  showMuta: boolean;
  /** Ayah jumped to from a look-alike peek — paints light orchid, its
   *  shared-fragment words darker. */
  mutaTarget: { s: number; a: number } | null;
  /** "I left off here" trail — last word heard at the last few stops,
   *  underlined in ink so it stays readable under any highlight. */
  leftOff: { s: number; a: number; w: number }[];
  onWordTap: (s: number, a: number, w: number) => void;
  onMarkManual: (s: number, a: number, w: number) => void;
  onRetry: (p: number) => void;
}) {
  // Word-level look-alike marks — highlight exactly the words the fragment
  // shares with its twins, never the whole āyah.
  const mutaWords = useMemo(
    () => (data && showMuta ? mutaWordMap(data, muta) : new Map<string, number>()),
    [data, muta, showMuta],
  );
  // Marks carry a family tag so adjacent same-family words can bridge the
  // flex gap into ONE continuous highlight — a run of flagged words reads
  // as a single marked span, not beads. wordMark keeps the style; markKind
  // is what the line loop consults for adjacency.
  type Mark = { style: React.CSSProperties; fam: string };
  const baseKind = (s: number, a: number, w: number): Mark | null => {
    if (lockFx && lockFx.s === s && lockFx.a === a)
      return { fam: "lock", style: { animation: "qt-word-lock 1.5s cubic-bezier(.22,1,.36,1) both", animationDelay: `${Math.min(w, 14) * 55}ms` } };
    const key = `${s}:${a}:${w}`;
    const ayahFlag = `${s}:${a}:0`;
    if (confirmed.has(key) || confirmed.has(ayahFlag))
      return { fam: "err", style: { backgroundColor: "color-mix(in oklab, var(--color-error) 22%, transparent)", boxShadow: "inset 0 -2px 0 var(--color-error)" } };
    if (suspects.has(key) || suspects.has(ayahFlag))
      return { fam: "warn", style: { backgroundColor: "color-mix(in oklab, var(--color-warmth) 25%, transparent)", boxShadow: "inset 0 -2px 0 var(--color-warmth)" } };
    if (jump && jump.to.s === s && jump.to.a === a)
      return { fam: "warn", style: { backgroundColor: "color-mix(in oklab, var(--color-warmth) 25%, transparent)", boxShadow: "inset 0 -2px 0 var(--color-warmth)" } };
    if (diversions.has(`${s}:${a}`))
      return { fam: "warn", style: { backgroundColor: "color-mix(in oklab, var(--color-warmth) 20%, transparent)" } };
    if (jump && jump.expected.s === s && jump.expected.a === a)
      return { fam: "pin", style: { boxShadow: "inset 0 -3px 0 var(--color-accent)" } };
    if (pin && pin.s === s && pin.a === a && w === pin.w)
      return { fam: "pin", style: { boxShadow: "inset 0 -3px 0 var(--color-accent)" } };
    const dz = divZones.get(`${s}:${a}`);
    if (dz && w >= dz.w1 && w <= dz.w2)
      return { fam: "dz", style: { boxShadow: "inset 0 -2px 0 color-mix(in oklab, var(--color-accent) 65%, transparent)" } };
    // Jumped-here target ayah — light orchid on every word, deeper on the
    // fragment it shares with where you came from. One family so the band
    // is continuous; only the shade changes.
    if (mutaTarget && mutaTarget.s === s && mutaTarget.a === a)
      return mutaWords.has(key)
        ? { fam: "tgt", style: { backgroundColor: "color-mix(in oklab, var(--color-orchid) 24%, transparent)" } }
        : { fam: "tgt", style: { backgroundColor: "color-mix(in oklab, var(--color-orchid) 10%, transparent)" } };
    // Look-alike fragment words — a light orchid wash over ONLY the shared
    // span; the run bridges continuously below.
    if (mutaWords.has(key))
      return { fam: "muta", style: { backgroundColor: "color-mix(in oklab, var(--color-sky) 12%, transparent)" } };
    return null;
  };
  // A left-off stop underlines the word in ink ON TOP of whatever mark it
  // already carries — a flagged word still shows its flag, plus the line.
  const markKind = (s: number, a: number, w: number): Mark | null => {
    const base = baseKind(s, a, w);
    const off = leftOff.some((e) => e.s === s && e.a === a && e.w === w);
    if (!off) return base;
    return {
      fam: base?.fam ?? "off",
      style: { ...(base?.style ?? {}), boxShadow: "inset 0 -2.5px 0 var(--color-ink)" },
    };
  };

  if (!data) {
    if (!interactive) return <div className="h-full" />;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2">
        {failed ? (
          <>
            <p className="text-xs" style={{ color: "var(--color-error)" }}>Page failed to load.</p>
            <button onClick={() => onRetry(p)} className="rounded-full border px-4 py-1.5 text-xs font-semibold" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>Retry</button>
          </>
        ) : <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading page…</p>}
      </div>
    );
  }
  const sparse = data.lines.length < 15;
  return (
    <div className="flex h-full flex-col px-3 py-3 sm:px-5 lg:px-9 lg:py-5" dir="rtl">
      {data.lines.map((line, li) => {
        const nextType = data.lines[li + 1]?.type;
        const endOfSurah = nextType === "surah-header" || nextType === "basmala";
        if (line.type === "surah-header") return (
          <div key={li} className="flex flex-1 items-center justify-center rounded-full border" style={{ borderColor: "var(--color-accent-faint)", backgroundColor: "var(--color-paper-2)" }}>
            <p className="font-bold" style={{ color: "var(--color-accent)", fontFamily: "var(--font-arabic, serif)", fontSize: "clamp(0.85rem, min(4.6cqw, 3.6cqh), 1.9rem)" }}>{line.text}</p>
          </div>
        );
        if (line.type === "basmala") {
          const bsml = (line as { qpcV2?: string }).qpcV2;
          return <p key={li} className="flex flex-1 items-center justify-center text-center leading-none" style={{ color: "var(--color-ink)", fontFamily: bsmlReady && bsml ? "QPC2BSML" : "var(--font-arabic, serif)", fontSize: "clamp(1rem, min(6cqw, 4.6cqh), 2.2rem)" }}>{bsmlReady && bsml ? bsml : "بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ"}</p>;
        }
        const centered = sparse || endOfSurah;
        // Group adjacent same-family marks into painted runs — the container
        // carries the fill so there's one unbroken band and zero overlap.
        const info = (line.words ?? []).map((w) => {
          const [s, a, wiN] = w.location.split(":").map(Number);
          return { w, s, a, wiN, mark: markKind(s, a, wiN) };
        });
        const renderWord = (it: (typeof info)[number], wi: number, inRun: boolean) => {
          const { w, s, a, wiN, mark } = it;
          const key = `${s}:${a}:${wiN}`;
          const isSuspect = suspects.has(key) || suspects.has(`${s}:${a}:0`);
          const isConfirmed = confirmed.has(key) || confirmed.has(`${s}:${a}:0`);
          const heard = cursor?.s === s && cursor.a === a && cursor.w !== null && wiN <= cursor.w;
          const coveredAyah = covSnap.has(`${s}:${a}`);
          const hidden = memorize && !coveredAyah && !heard && !revealed.has(key);
          // Tappable words (flags) are real buttons — keyboard + AT need
          // an actual interactive element, not a span with a click.
          const tappable = interactive && (isSuspect || isConfirmed || diversions.has(`${s}:${a}`) || mutaWords.has(key));
          // Inside a painted run the container already fills the box —
          // repainting the word would double the alpha and stripe the band.
          // The jump-target's shared fragment stays painted on purpose: a
          // deeper shade layered over the light band = the darker middle.
          const darkerInRun = inRun && mark?.fam === "tgt" && mutaWords.has(key);
          const wordStyle: React.CSSProperties = {
            ...(fontReady && w.qpcV2 ? { fontFamily: `QPC2-p${p}` } : { fontFamily: "var(--font-arabic, serif)" }),
            fontSize: "clamp(0.8rem, min(4.9cqw, 4.2cqh), 2.4rem)",
            lineHeight: 1.6, // Arabic diacritics clip below ~1.5
            color: hidden ? "transparent" : "var(--color-ink)",
            ...(hidden
              ? { backgroundColor: "color-mix(in oklab, var(--color-ink) 10%, transparent)" }
              : inRun && !darkerInRun
                ? (mark?.style && "boxShadow" in mark.style ? { boxShadow: mark.style.boxShadow } : undefined)
                : mark?.style),
          };
          const glyph = fontReady && w.qpcV2 ? w.qpcV2 : w.word;
          if (tappable) {
            return (
              <button
                key={wi}
                type="button"
                data-loc={w.location}
                onDoubleClick={(e) => { e.preventDefault(); onMarkManual(s, a, wiN); }}
                onClick={() => onWordTap(s, a, wiN)}
                className="shrink-0 cursor-pointer rounded px-px transition-colors duration-150"
                style={wordStyle}
              >
                {glyph}
              </button>
            );
          }
          return (
            <span
              key={wi}
              data-loc={w.location}
              onDoubleClick={interactive ? (e) => { e.preventDefault(); onMarkManual(s, a, wiN); } : undefined}
              className="shrink-0 rounded px-px transition-colors duration-150"
              style={wordStyle}
            >
              {glyph}
            </span>
          );
        };
        return (
          <div key={li} className={`flex flex-1 flex-nowrap items-center ${centered ? "justify-center" : "justify-between"} gap-x-1 lg:gap-x-3`}>
            {(() => {
              const out: React.ReactNode[] = [];
              let i = 0;
              while (i < info.length) {
                const m = info[i].mark;
                let j = i + 1;
                while (j < info.length && m && info[j].mark?.fam === m.fam) j++;
                // Paint the run as one container — no double-painted edges.
                // Skip fams with no fill of their own (lock's animation is
                // per-word; a wrapper would kill the stagger).
                const wrappable = j - i > 1 && m && m.fam !== "lock"
                  && ("backgroundColor" in m.style || "boxShadow" in m.style);
                if (wrappable) {
                  // Jump-target runs always bridge with the light shade —
                  // the run can start mid-fragment and look dark through.
                  const ws = m.fam === "tgt"
                    ? { ...m.style, backgroundColor: "color-mix(in oklab, var(--color-orchid) 10%, transparent)" }
                    : m.style;
                  out.push(
                    <span key={i} className="inline-flex items-center gap-x-1 rounded lg:gap-x-3" style={ws}>
                      {info.slice(i, j).map((it, k) => renderWord(it, i + k, true))}
                    </span>,
                  );
                } else {
                  out.push(...info.slice(i, j).map((it, k) => renderWord(it, i + k, false)));
                }
                i = j;
              }
              return out;
            })()}
          </div>
        );
      })}
    </div>
  );
}, (prev, next) => {
  // Word movement is painted directly on existing spans; only an ayah change
  // needs to re-render the mushaf layout.
  const sameCursor = prev.cursor === next.cursor ||
    (prev.cursor?.s === next.cursor?.s && prev.cursor?.a === next.cursor?.a);
  return prev.p === next.p &&
    prev.data === next.data &&
    prev.fontReady === next.fontReady &&
    prev.bsmlReady === next.bsmlReady &&
    prev.failed === next.failed &&
    prev.interactive === next.interactive &&
    sameCursor &&
    prev.suspects === next.suspects &&
    prev.confirmed === next.confirmed &&
    prev.diversions === next.diversions &&
    prev.jump === next.jump &&
    prev.pin === next.pin &&
    prev.divZones === next.divZones &&
    prev.lockFx === next.lockFx &&
    prev.memorize === next.memorize &&
    prev.covSnap === next.covSnap &&
    prev.revealed === next.revealed &&
    prev.muta === next.muta &&
    prev.showMuta === next.showMuta &&
    prev.mutaTarget === next.mutaTarget &&
    prev.leftOff === next.leftOff &&
    prev.onWordTap === next.onWordTap &&
    prev.onMarkManual === next.onMarkManual &&
    prev.onRetry === next.onRetry;
});

export default function QuranTesterClient() {
  const [ayahPages, setAyahPages] = useState<AyahPages | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState<Map<number, MushafPage>>(new Map());
  const [failedPages, setFailedPages] = useState<Set<number>>(new Set());
  const [fonts, setFonts] = useState<Set<number>>(new Set());
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [online, setOnline] = useState(true);
  const [dl, setDl] = useState<{ done: number; total: number } | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);
  const [dlTier, setDlTier] = useState<EngineTier>(() => preferredTier());
  const [installedModel, setInstalledModel] = useState<EngineTier | null>(null);
  const [viewMode, setViewMode] = useState<"mushaf" | "listener">("mushaf");
  const [setupOpen, setSetupOpen] = useState(false);

  const [listen, setListen] = useState<ListenState>(() => qtState());
  const [status, setStatus] = useState<string | null>(null);
  const [loc, setLoc] = useState<{ surah: number; ayah: number } | null>(null);
  const [wordIdx, setWordIdx] = useState<number | null>(null);
  const wordIdxRef = useRef<number | null>(null);
  const paintFrameRef = useRef<number | null>(null);
  const queuedPaintRef = useRef<{ s: number; a: number; w: number } | null>(null);
  const liveWordNodeRef = useRef<HTMLElement | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [micDenied, setMicDenied] = useState(false);
  const [storageInfo, setStorageInfo] = useState(false);
  const [storageBytes, setStorageBytes] = useState<number | null>(null);
  const [bsmlReady, setBsmlReady] = useState(false);
  const [micHelp, setMicHelp] = useState(false);
  const [level, setLevel] = useState(0);

  // Mistake layer: engine-raised suspects render yellow; only a confirmed
  // suspect turns red and persists. Nothing else about recitation is stored.
  const [suspects, setSuspects] = useState<Map<string, string>>(new Map());
  const [confirmed, setConfirmed] = useState<Map<string, Mistake>>(new Map());
  // Diversion marks — every ayah a jump landed on stays yellow for the
  // whole tab session (sessionStorage survives in-app navigation, dies
  // with the tab). Confirming the spot as a mistake upgrades it to red.
  const [pin, setPin] = useState<{ s: number; a: number; w: number } | null>(null); // last-good WORD, blue underline
  const [diversions, setDiversions] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(sessionStorage.getItem("qt:diversions") ?? "[]")); }
    catch { return new Set(); }
  });
  const [pending, setPending] = useState<{ s: number; a: number; w: number; kind: string; heard?: string; expected?: string; altS?: number; altA?: number; altText?: string } | null>(null);
  // Divergent zones — word ranges where the current ayah parts ways with a
  // known look-alike. Rendered as a quiet underline so the "people slip
  // HERE" spot is visible before you reach it. "s:a" → bounds.
  const [divZones, setDivZones] = useState<Map<string, { w1: number; w2: number; altS: number; altA: number }>>(new Map());
  const divZonesRef = useRef(divZones);
  const levelRef = useRef(0); // live mic level for the stall watchdog
  const lastLevelUiRef = useRef(0);
  const stallFixRef = useRef<number | null>(null); // first re-anchor attempt ts
  const mutaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastIssueKeyRef = useRef<string | null>(null); // suspect raised by the live correction
  // While an issue sits in the engine's `retrying` phase the main tracker
  // is frozen — if you keep reciting forward instead of re-reading, ALL
  // detection dies silently. The defer timer releases it back to tracking
  // after a grace window; the flag + banner stay either way.
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryKeyRef = useRef<string | null>(null); // suspect key the retry timer is armed for
  const takeRef = useRef(0); // current take epoch — worker events from older takes are dropped
  const [lastPos, setLastPos] = useState<LastPos | null>(() => loadLastPos());
  const lastWordRef = useRef<{ s: number; a: number; w: number } | null>(null); // last heard word, for resume persistence
  const lastPosWriteRef = useRef(0); // throttle word_progress → localStorage writes
  // Per-session tallies for the end-of-session stats sheet.
  const sessionStartRef = useRef(0);
  const pausedAtRef = useRef(0);
  const pausedMsRef = useRef(0);
  const sessionFlagsRef = useRef<Set<string>>(new Set());
  const sessionConfirmRef = useRef<Set<string>>(new Set()); // mistakes confirmed/marked this session
  const lastWordAtRef = useRef(0); // last word_progress — stall detection
  const lastProgKeyRef = useRef(""); // last cursor position — verdict batches re-emit word_progress without advancing
  const holdingRef = useRef(false);
  const pendingRef = useRef<typeof pending>(null);
  const sessionTouchedRef = useRef<Set<string>>(new Set()); // ayahs ≥30% heard this session
  const [statsSheet, setStatsSheet] = useState<{ ayahs: number; seconds: number; flags: number } | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [pleased, setPleased] = useState(false); // listener's soft smile after a corrected re-read
  const [nod, setNod] = useState(false); // listener nods when you resume after a pause

  // Memorize mode: words hide until recited past or peeked. Peeks are logged
  // so weak spots are reviewable — same idea as Tarteel's Verse Peeking.
  const [memorize, setMemorize] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewSel, setReviewSel] = useState<{ s: number; a: number } | null>(null); // tapped review row → detail card
  const [reviewSurah, setReviewSurah] = useState<number | null>(null); // expanded surah in the review drill-down
  // Look-alike overlay: families per ayah (popover content) + the on/off
  // pref. Kept in state, not refs — the mushaf renders off these.
  const [showMuta, setShowMuta] = useState(true);
  const [mutaFams, setMutaFams] = useState<Map<string, MutashabihFamily[]>>(new Map());
  const [mutaPop, setMutaPop] = useState<{ s: number; a: number; fi: number } | null>(null);
  // Second-level sheet: peeking at one twin's neighborhood before jumping.
  const [mutaPeek, setMutaPeek] = useState<{ s: number; a: number } | null>(null);
  // Ayah the user jumped to from a peek — stays painted until replaced.
  const [mutaTarget, setMutaTarget] = useState<{ s: number; a: number } | null>(null);
  // Context ayah text for the peek sheet (ref-v3 / quran.json, offline).
  const [ayahText, setAyahText] = useState<Map<string, string>>(new Map());
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<{ id: string; page: number; label: string; t: number }[]>([]);
  const [bmLabel, setBmLabel] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<"surah" | "juz">("surah");
  const [surahMeta, setSurahMeta] = useState<SurahMeta[] | null>(null);
  const [surahMetaErr, setSurahMetaErr] = useState(false);

  // ── Recite Plan ──
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [jump, setJump] = useState<{ to: Loc; expected: Loc; at: number; silent?: boolean } | null>(null);
  // Anchor policy: "follow" drifts with you; "hold" pins where you left off
  // until you return or accept the new spot. Persisted — works with no goal.
  const [anchorMode, setAnchorMode] = useState<"follow" | "hold">("hold");
  const anchorModeRef = useRef(anchorMode);
  const viewModeRef = useRef(viewMode);
  const [dayDone, setDayDone] = useState(false);
  const ixRef = useRef<AyahIndex | null>(null);
  const covRef = useRef<Set<string>>(new Set());
  const spanRef = useRef<Loc[]>([]);
  // Render-safe mirrors — the render path may never touch a ref.
  const [covSnap, setCovSnap] = useState<Set<string>>(new Set());
  const [spanSnap, setSpanSnap] = useState<Loc[]>([]);
  const [spanText, setSpanText] = useState("");
  const anchorRef = useRef<Loc | null>(null);
  // Look-alike pairs ("s:a" → Set<"s:a">) — when the tracker lands on a
  // known mutashabih of the anchor, the move gets flagged as suspect, not
  // silently accepted: confusable verses are the #1 false-jump source.
  const mutaRef = useRef<Map<string, Set<string>> | null>(null);
  // Identical-text ayahs (refrain families) — relocations between them are
  // undecidable, so they never earn a similar_verse accusation.
  const identRef = useRef<Set<string>>(new Set());
  const heardRef = useRef<{ loc: Loc | null; max: number; total: number }>({ loc: null, max: 0, total: 0 });
  const sessionCovRef = useRef<Set<string>>(new Set());
  const pleasedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nodTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpRef = useRef<{ to: Loc; expected: Loc; at: number; silent?: boolean } | null>(null);
  const preambleGraceRef = useRef(0); // 'lost' timestamp — basmala/isti'adhah window
  const candTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null); // unstable-lock dwell
  const candRef = useRef<{ s: number; a: number } | null>(null); // candidate under dwell
  const recycledRef = useRef(false); // worker recycled mid-session — next lock is a fresh baseline
  const locLiveRef = useRef<{ s: number; a: number } | null>(null);
  const locShownRef = useRef<{ s: number; a: number } | null>(null); // displayed loc — dedupes per-word setLoc renders
  const [lockFx, setLockFx] = useState<{ s: number; a: number; n: number } | null>(null); // first-lock wave
  // "Left off" trail — last word heard at each of the last three reading
  // stops, newest first. Survives reloads like the suspects do.
  const [leftOff, setLeftOff] = useState<LeftOffEntry[]>(loadLeftOff);
  const lockFxTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const planRef = useRef(plan);
  const prefsHydrated = useRef(false);
  const suspectsRef = useRef(suspects);
  // "s:a:w" → the named look-alike twin a mark belongs to — tap-reopen and
  // the verify sheet show WHICH ayah the slip resembles.
  const suspectAltRef = useRef(new Map<string, { altS: number; altA: number; altText?: string }>());
  const pinRef = useRef(pin);

  // Swipe — dragX tracks the finger; turn animates a committed page turn
  // (-1 = turn to next page/left, +1 = back/right). CSS transition does the
  // motion; transitionend commits the page change.
  const [dragX, setDragX] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const [turn, setTurn] = useState<0 | 1 | -1>(0);
  const turnTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const dragRef = useRef<{ x0: number; y0: number; active: boolean; axis: "h" | "v" | null }>({ x0: 0, y0: 0, active: false, axis: null });
  const dragXRef = useRef(0);

  const pageRef = useRef(page);
  const handlerRef = useRef<(ev: Record<string, unknown>) => void>(() => {});
  const ayahPagesRef = useRef(ayahPages);
  // Bookmark re-point prompt: landing on a bookmarked page starts a watch;
  // stopping somewhere else asks "update this bookmark?" once.
  const bmWatchRef = useRef<{ id: string; label: string; page: number } | null>(null);
  const [bmPrompt, setBmPrompt] = useState<{ id: string; label: string; toPage: number } | null>(null);

  useEffect(() => {
    pageRef.current = page;
    ayahPagesRef.current = ayahPages;
    // Landing on a bookmarked page starts the watch — a session or browse
    // that began here may end somewhere else and want the mark moved.
    // Not while a session runs: reciting THROUGH a marked page isn't
    // "starting" there — the watch armed at session start stands.
    if (listen === "idle") {
      const bm = bookmarks.find((b) => b.page === page);
      if (bm) bmWatchRef.current = bm;
    }
    planRef.current = plan;
    suspectsRef.current = suspects;
    pinRef.current = pin;
    anchorModeRef.current = anchorMode;
    viewModeRef.current = viewMode;
    // Unconfirmed flags survive a killed tab — losing a whole session's
    // suspect list to a crash forced re-marking everything.
    try { localStorage.setItem("qt:suspects", JSON.stringify([...suspects])); } catch {}
  });

  // Persisted prefs — was inside the unconditional sync effect, so two sync
  // localStorage writes ran on EVERY render (every engine event).
  useEffect(() => {
    if (!prefsHydrated.current) return;
    try {
      localStorage.setItem("qt:anchor-mode", anchorMode);
      localStorage.setItem("qt:view-mode", viewMode);
      localStorage.setItem("qt:show-muta", showMuta ? "1" : "0");
    } catch {}
  }, [anchorMode, viewMode, showMuta]);

  // Peek sheet needs the surrounding ayahs' text — ref-v3 from the engine
  // bucket is already local when the engine is installed; quran.json is the
  // online fallback with its own cache bucket.
  useEffect(() => {
    if ((!mutaPeek && !mutaPop) || ayahText.size) return;
    void loadAyahText().then((m) => { if (m.size) setAyahText(m); }).catch(() => {});
  }, [mutaPeek, mutaPop, ayahText.size]);

  // Escape dismisses the topmost open overlay — hand-rolled sheets with no
  // keyboard path trap keyboard users. Checked in stacking order; only one
  // overlay is ever meant to be open at a time.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (micHelp) setMicHelp(false);
      else if (pickerOpen) setPickerOpen(false);
      else if (verifyOpen) setVerifyOpen(false);
      else if (mutaPeek) setMutaPeek(null);
      else if (mutaPop) setMutaPop(null);
      else if (reviewSel) setReviewSel(null);
      else if (reviewOpen) setReviewOpen(false);
      else if (bmPrompt) setBmPrompt(null);
      else if (bookmarksOpen) setBookmarksOpen(false);
      else if (statsSheet) setStatsSheet(null);
      else if (planOpen) setPlanOpen(false);
      else if (setupOpen && !dl) setSetupOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [micHelp, pickerOpen, verifyOpen, reviewOpen, reviewSel, reviewSurah, mutaPop, mutaPeek, bmPrompt, bookmarksOpen, statsSheet, planOpen, setupOpen, dl]);

  function addBookmark() {
    const label = bmLabel.trim();
    if (!label) return;
    const bm = { id: crypto.randomUUID(), page, label, t: nowMs() };
    const tombs = bmTombs();
    if (tombs.delete(bm.id)) saveBmTombs(tombs);
    const next = [bm, ...bookmarks];
    saveBookmarks(next);
    setBookmarks(next);
    pushBookmark(bm);
    setBmLabel("");
  }

  /** A watched bookmark + a stop somewhere else → ask once whether to
   *  move it. Landing back on a bookmarked page re-arms the watch. */
  function maybePromptBm(stopPage: number | null) {
    const w = bmWatchRef.current;
    bmWatchRef.current = null;
    if (w && stopPage && stopPage !== w.page) setBmPrompt({ id: w.id, label: w.label, toPage: stopPage });
  }

  /** Re-point a bookmark at the page currently on screen — the
   *  "this is where I left off now" update the button exists for. */
  function updateBookmark(id: string, toPage = page) {
    const next = bookmarks.map((b) => (b.id === id ? { ...b, page: toPage, t: nowMs() } : b));
    saveBookmarks(next);
    setBookmarks(next);
    const bm = next.find((b) => b.id === id);
    if (bm) pushBookmark(bm); // upsert — same clientId, new page
  }

  function deleteBookmark(id: string) {
    const next = bookmarks.filter((b) => b.id !== id);
    saveBookmarks(next);
    setBookmarks(next);
    const tombs = bmTombs();
    tombs.add(id);
    saveBmTombs(tombs); // keeps a stale-device sync from resurrecting it
    deleteRemoteBookmark(id);
  }

  /** Expected = the surah the engine actually locked onto. setExpected
   *  constrains searches to its passage, so it must NEVER be sent before
   *  locate — reciting away from the visible page made the engine transcribe
   *  forever without ever locking. Posted after lock (and on cross-surah
   *  jumps) so ayah-order + skipped-ayah detection still work; relocate
   *  searches stay Quran-wide regardless. */
  const expectedSurahRef = useRef(0);
  const expectedPassageRef = useRef<string>("");
  function expectSurah(s: number) {
    if (s === expectedSurahRef.current) return;
    expectedSurahRef.current = s;
    // `setExpected` cages EVERY search — locate, post-lost re-search, AND
    // relocate — so a null window is the right default for follow mode:
    // the engine must be able to chase you anywhere in the Quran.
    //
    // HOLD mode is the opposite contract: the user asked to be held to the
    // plan's passage. Posting the real window switches the engine into
    // memorization checking — omissions/substitutions inside the span
    // finally flag (the old always-null post meant hold mode NEVER had
    // mistake detection on; it was free-recitation with a UI pin).
    let passage: { surah: number; fromAyah: number; toAyah: number } | null = null;
    if (anchorModeRef.current === "hold") {
      const ayahs = spanRef.current.filter((l) => l.s === s).map((l) => l.a);
      if (ayahs.length) {
        passage = { surah: s, fromAyah: Math.min(...ayahs), toAyah: Math.max(...ayahs) };
      }
    }
    const key = passage ? `${passage.surah}:${passage.fromAyah}-${passage.toAyah}` : "free";
    // Same passage as last post = no session rebuild; the worker only
    // re-creates the session when the window actually changes.
    if (key !== expectedPassageRef.current) {
      expectedPassageRef.current = key;
      qtPost({ type: "expect", passage });
    }
  }

  const spanDayRef = useRef("");
  /** Recompute today's span from plan + coverage (roll-forward cursor).
   *  A session crossing local midnight gets the NEW day's span. */
  const refreshSpan = useCallback(function refreshSpan() {
    spanDayRef.current = todayKey();
    const p = planRef.current, ix = ixRef.current, ap = ayahPagesRef.current;
    spanRef.current = p && ix && ap ? todaySpan(ix, ap, p, covRef.current) : [];
    setSpanSnap(spanRef.current);
    // The hold-mode expect window is derived from the span — refresh it so
    // a new day's span (or a fresh plan) re-posts the real bounds.
    expectedSurahRef.current = 0;
    if (locLiveRef.current) expectSurah(locLiveRef.current.s);
    // The chip's "Juz 3–4"/"2:255–2:260" label, computed here because it
    // needs the refs — render never touches them.
    const span = spanRef.current;
    if (!span.length) { setSpanText(""); return; }
    const last = span[span.length - 1];
    if (p?.unit === "juz" && ix) {
      const jAt = (l: Loc) => {
        const o = ix.ord.get(keyOf(l)) ?? 0;
        let j = 0;
        for (let i = 0; i < JUZ_START.length; i++)
          if ((ix.ord.get(keyOf(JUZ_START[i])) ?? Infinity) <= o) j = i;
        return j + 1;
      };
      const j1 = jAt(span[0]), j2 = jAt(last);
      setSpanText(j1 === j2 ? `Juz ${j1}` : `Juz ${j1}–${j2}`);
    } else {
      setSpanText(`${span[0].s}:${span[0].a}–${last.s}:${last.a}`);
    }
  }, []);

  useEffect(() => {
    // The worker/session survives route changes. Reattach to its current take
    // before accepting events, otherwise a remount silently drops the stream.
    takeRef.current = qtTake();
    covRef.current = loadCoverage();
    setCovSnap(covRef.current);
    // Unconfirmed flags from the last run — confirm/dismiss still applies;
    // they're restored as suspects, never auto-promoted.
    try {
      const saved = JSON.parse(localStorage.getItem("qt:suspects") ?? "[]") as [string, string][];
      if (Array.isArray(saved) && saved.length) setSuspects(new Map(saved));
    } catch {}
    loadAyahPages().then((ap) => {
      setAyahPages(ap); ixRef.current = buildIndex(ap); refreshSpan();
      applyResumePos(ap);
    }).catch(() => {});
    // Roaming resume point — adopt the server copy when it's newer so the
    // listener opens where you left off on ANY device, not just this one.
    // Runs alongside (never blocks) the local index load.
    fetch("/api/settings/prefs", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((d) => {
      const q = d?.prefs?.quranPosition as { surah?: unknown; ayah?: unknown; w?: unknown; updatedAt?: unknown } | undefined;
      const local = loadLastPos();
      const serverT = typeof q?.updatedAt === "string" ? Date.parse(q.updatedAt) : 0;
      if (q && typeof q.surah === "number" && typeof q.ayah === "number" && serverT > (local?.t ?? 0)) {
        const lp: LastPos = { s: q.surah, a: q.ayah, w: typeof q.w === "number" ? q.w : 1, t: serverT };
        saveLastPos(lp);
        setLastPos(lp);
        applyResumePos(ayahPagesRef.current);
      }
    }).catch(() => {});
    // Persist the resume point server-side when the tab dies mid-session —
    // localStorage alone can't follow you to another device.
    const onPageHide = () => {
      if (lastWordRef.current) { saveLastPos(lastWordRef.current); pushQuranPosition(); }
    };
    window.addEventListener("pagehide", onPageHide);
    loadBasmalaFont().then(() => setBsmlReady(true)).catch(() => {});
    fetchSurahMeta();
    // Look-alike index (shared with the Mutashabihat game) — one small JSON,
    // best-effort: tracking works without it, just less skeptically.
    loadMutashabihat().then((raw) => (Array.isArray(raw) ? raw : [])).then((fams: MutashabihFamily[]) => {
      const m = new Map<string, Set<string>>();
      const famMap = new Map<string, MutashabihFamily[]>();
      for (const f of Array.isArray(fams) ? fams : []) {
        const keys = (f.instances ?? []).map((i) => `${i.s}:${i.a}`);
        for (const k of keys) {
          const s = m.get(k) ?? new Set<string>();
          for (const o of keys) if (o !== k) s.add(o);
          m.set(k, s);
          const fl = famMap.get(k) ?? [];
          fl.push(f);
          famMap.set(k, fl);
        }
      }
      mutaRef.current = m;
      setMutaFams(famMap);
    }).catch(() => {});
    engineInstalled()
      .then((ok) => {
        setInstalled(ok);
        if (ok) installedTier().then(setInstalledModel).catch(() => {});
        // Load the 68MB model during page idle — pressing record is then
        // near-instant instead of a multi-second warmup. Also keep the
        // background mushaf warm flowing (resumable watermark) so every
        // page + font becomes offline-ready over time.
        if (ok) { warmQt(); warmMushaf(); }
      })
      .catch(() => setInstalled(false));
    syncMistakes() // local first, then merges the server copy
      .then((ms) => setConfirmed(new Map(ms.map((m) => [`${m.surah}:${m.ayah}:${m.word}`, m]))))
      .catch(() => {});
    // Subscribe to the global session — navigating away keeps it alive;
    // this page just re-attaches to whatever state it's in.
    const unsub = subscribeQt((ev) => handlerRef.current(ev));
    // LocalStorage-backed preferences are restored only after hydration —
    // initializing from them makes the first client render differ from SSR.
    Promise.resolve().then(() => {
      try {
        setOnline(navigator.onLine);
        setPlan(loadPlan());
        if (localStorage.getItem("qt:view-mode") === "listener") setViewMode("listener");
        if (localStorage.getItem("qt:anchor-mode") === "follow") setAnchorMode("follow");
        if (localStorage.getItem("qt:show-muta") === "0") setShowMuta(false);
        setBookmarks(loadBookmarks());
        syncBookmarks().then(setBookmarks).catch(() => {});
      } catch { /* storage unavailable */ }
      prefsHydrated.current = true;
    });
    // Connectivity — everything here is offline-first, but queued mistake
    // syncs and the mushaf background warm resume the moment we're back.
    const onUp = () => { setOnline(true); warmMushaf(); void syncMistakes().then((ms) => setConfirmed(new Map(ms.map((m) => [`${m.surah}:${m.ayah}:${m.word}`, m])))).catch(() => {}); void syncBookmarks().then(setBookmarks).catch(() => {}); };
    const onDown = () => setOnline(false);
    window.addEventListener("online", onUp);
    window.addEventListener("offline", onDown);
    return () => {
      unsub();
      window.removeEventListener("online", onUp);
      window.removeEventListener("offline", onDown);
      window.removeEventListener("pagehide", onPageHide);
      for (const t of [retryTimerRef.current, candTimerRef.current, lockFxTimer.current, turnTimer.current, pleasedTimerRef.current, nodTimerRef.current, mutaTimerRef.current])
        if (t) clearTimeout(t as ReturnType<typeof setTimeout>);
      retryTimerRef.current = candTimerRef.current = lockFxTimer.current = turnTimer.current = pleasedTimerRef.current = nodTimerRef.current = mutaTimerRef.current = null;
      flushCoverage(covRef.current);
    };
  }, [refreshSpan]);

  // Fetch page + font, keep a ±1 window warm — and EVICT outside it (in the
  // load callbacks, where setState is allowed), or scrolling through the
  // mushaf grows pages/fonts unboundedly for the whole mount.
  useEffect(() => {
    const want = [page - 1, page, page + 1].filter((p) => p >= 1 && p <= PAGE_COUNT);
    for (const p of want) {
      if (!pages.has(p)) {
        loadPage(p)
          .then((d) => {
            setPages((prev) => {
              const n = new Map(prev).set(p, d);
              for (const k of n.keys()) if (Math.abs(k - pageRef.current) > 1) n.delete(k);
              return n;
            });
            setFailedPages((prev) => { const n = new Set(prev); n.delete(p); return n; });
          })
          .catch(() => setFailedPages((prev) => new Set(prev).add(p)));
      }
      if (!fonts.has(p)) {
        loadPageFont(p)
          .then(() => setFonts((prev) => {
            const n = new Set(prev).add(p);
            for (const k of n) if (Math.abs(k - pageRef.current) > 1) n.delete(k);
            return n;
          }))
          .catch(() => {});
      }
    }
  }, [page, pages, fonts]);


  // Re-resolve today's span whenever plan/coverage context shifts.
  useEffect(() => { refreshSpan(); }, [plan, ayahPages, refreshSpan]);

  // The jump toast stays until you act on it — Continue here, Go to pin,
  // or X. Auto-dismissal was the "popup appears then disappears" report:
  // the flag vanished while the hold stayed armed, so tracking looked
  // dead with no visible reason. It only leaves with a real resolution.

  // Keep the current ayah on screen while listening — reciting down a page
  // on mobile shouldn't leave the highlight scrolled out of view.
  useEffect(() => {
    if (!loc || listen === "idle") return;
    // An unresolved jump means the tracker may be at the wrong spot — don't
    // scroll the page toward it; the pin already marks where we hold.
    if (jumpRef.current) return;
    // Scope to the CURRENT page — the strip also renders the adjacent page
    // off-screen with identical data-loc spans.
    const sel = `[data-qt-cur] [data-loc="${loc.surah}:${loc.ayah}:1"]`;
    document.querySelector(sel)?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    const t = setTimeout(() => document.querySelector(sel)?.scrollIntoView({ block: "center" }), 350); // retry after a page swap renders
    return () => clearTimeout(t);
  }, [loc, listen]);

  // Screen must not sleep mid-recitation — a dozing screen kills the mic
  // on some devices and always loses your place. WakeLock releases itself
  // on tab-hide, so re-acquire when the page comes back.
  useEffect(() => {
    if (listen !== "listening") return;
    let lock: { release(): Promise<void>; onrelease: (() => void) | null } | null = null;
    let dead = false;
    const acquire = () => {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void>; onrelease: (() => void) | null }> } }).wakeLock;
      if (!wl) return;
      wl.request("screen").then((s) => {
        if (dead) { void s.release(); return; }
        s.onrelease = () => { lock = null; };
        lock = s;
      }).catch(() => {});
    };
    acquire();
    const onVis = () => { if (document.visibilityState === "visible" && !lock) acquire(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      dead = true;
      document.removeEventListener("visibilitychange", onVis);
      if (lock) { lock.onrelease = null; void lock.release().catch(() => {}); }
    };
  }, [listen]);


  const spanOrd = (l: Loc) => ixRef.current?.ord.get(keyOf(l)) ?? -1;
  function inSpan(l: Loc, pad = 2): boolean {
    const span = spanRef.current;
    if (!span.length) return false;
    const o = spanOrd(l);
    return o >= spanOrd(span[0]) - pad && o <= spanOrd(span[span.length - 1]) + pad;
  }

  /** Jump classifier — the reason routine relocations used to "ting" at
   *  random. Only a landing OUTSIDE the expected track alerts. Returns
   *  "hold-jump" when the move was classified as a jump while pinned — the
   *  caller must NOT move the display to the wrong spot. */
  function classifyJump(loc: Loc): "hold-jump" | undefined {
    const ix = ixRef.current;
    if (!ix) return;
    // 'Audhu/Basmala between ayahs aren't text — the tracker goes `lost`
    // and can emit a phantom relocation while it recovers. Freeze the
    // classifier briefly after each `lost` so a preamble never counts as
    // a jump, a gap, or a mistake — and never move the anchor: a relocate
    // landing here must NOT silently re-anchor (that path ate every ding).
    const anchor = anchorRef.current;
    // 'Audhu/Basmala between ayahs aren't text — the tracker goes `lost`
    // and can emit a phantom relocation while it recovers. Freeze only
    // NEARBY candidates during the grace window — a landing far from the
    // anchor is a real move, preamble or not, and must still classify.
    if (Date.now() - preambleGraceRef.current < 2500 && anchor) {
      const d = distOf(ix, anchor, loc);
      if (d != null && Math.abs(d) <= 3) return;
    }
    if (!anchor) { anchorRef.current = loc; ding(760); return; } // first locate — the chime
    // Still off-track? Re-anchor only happens on resolution — in "hold"
    // mode the expected point stays pinned where you left off.
    const j = jumpRef.current;
    if (j) {
      const back = distOf(ix, j.expected, loc);
      if (back != null && Math.abs(back) <= 3) { dismissJump(); anchorRef.current = loc; return; }
      // Follow does NOT auto-accept — the toast stays until you resolve it
      // (Continue here / Go to pin / X) or recite back near the expected
      // spot above. Auto-dismiss at 2.5s is what kept eating the popup.
      if (anchorModeRef.current === "hold") {
        // One deviation = ONE flag. While a hold jump is open the tracker
        // will keep re-relocating as you recite elsewhere — each event gets
        // swallowed and the tracker snapped back to the pin. No re-dings,
        // no popup spam. Resolution: recite back near the pin (above), tap
        // "Continue here", or dismiss.
        const drift = distOf(ix, j.to, loc);
        if (drift != null && Math.abs(drift) <= 3) j.to = loc;
        const pin = resumeWord(j.expected);
        qtPost({ type: "reanchor", s: pin.s, a: pin.a, w: pin.w });
        return "hold-jump";
      }
      const drift = distOf(ix, j.to, loc);
      if (drift == null || Math.abs(drift) <= 3) {
        j.to = loc;
        if (!j.silent) setJump({ ...j }); // hold: toast tracks where you are
        return;
      }
      // Moved AGAIN to somewhere new — a fresh jump, always re-alerts even
      // if the last one was X'd or auto-dismissed.
      jumpRef.current = { to: loc, expected: anchorRef.current ?? j.expected, at: Date.now() };
      setJump(jumpRef.current);
      markDiversion(loc);
      ding3();
      qtPost({ type: "correction-act", action: "continue" }); // release a stale issue — else detection freezes
      return;
    }
    const d = distOf(ix, anchor, loc);
    if (d == null) return;
    // Went BACK — re-reading from anywhere earlier is fine, always silent.
    if (d < 0) { anchorRef.current = loc; return; }
    if (d <= 3) { anchorRef.current = loc; return; } // routine advance
    // Forward inside the 3-page window (prev→current→next): not a jump —
    // you SKIPPED ayahs. Mark the gap yellow, pin your last-good spot.
    const pa = pageOf(anchor), pl = pageOf(loc);
    if (pa >= 0 && pl >= 0 && pl - pa <= 2) {
      markSkippedBetween(anchor, loc);
      setPin(pinWord(anchor)); // the last word you read good — blue underline
      anchorRef.current = loc;
      setStatus(`Skipped ahead — the missed ayahs are marked yellow`);
      return;
    }
    // Outside the buffer — a real jump. Except: if the landing is a known
    // mutashabih (look-alike) of the anchor, the engine was likely lured
    // there by shared wording — flag it yellow so you can confirm it was a
    // slip, on top of the usual jump question.
    const muta = mutaRef.current;
    if (muta?.get(keyOf(anchor))?.has(keyOf(loc)) && !identRef.current.has(keyOf(loc))) {
      const k = `${keyOf(loc)}:0`;
      if (!suspectsRef.current.has(k)) {
        const next = new Map(suspectsRef.current);
        next.set(k, "similar_verse");
        suspectsRef.current = next;
        setSuspects(next);
        sessionFlagsRef.current.add(k);
      }
    }
    // A landing in a DIFFERENT surah that isn't a look-alike lure is a
    // deliberate restart — nobody slips into another surah by accident.
    // Follow cleanly: no ding, no diversion, no hold snap-back. (The muta
    // suspect flag above still stands — a real mutashabih slip stays
    // reviewable even though the UI moves with the reciter.)
    if (loc.s !== anchor.s) {
      anchorRef.current = loc;
      setStatus(`Moved with you — ${surahName(loc.s)} ${loc.s}:${loc.a}`);
      return;
    }
    // "follow" lets the anchor drift; "hold" pins it at `anchor` AND pulls
    // the tracker back — in hold there is no relocation, only a flagged
    // move. The cursor stays on the pin until "Continue here".
    if (anchorModeRef.current === "follow") anchorRef.current = loc;
    else qtPost({ type: "reanchor", s: anchor.s, a: anchor.a, w: resumeWord(anchor).w });
    jumpRef.current = { to: loc, expected: anchor, at: Date.now() };
    setJump(jumpRef.current);
    setPin(pinWord(anchor)); // last word read correctly, underlined blue
    markDiversion(loc);
    ding3(); // ding-ding-ding — you moved
    void ayahSnippet(anchor.s, anchor.a).then((t) => qtOrb("alert", t));
    qtPost({ type: "correction-act", action: "continue" }); // release a stale issue — else detection freezes
    return anchorModeRef.current === "hold" ? "hold-jump" : undefined;
  }
  /** Engine-space resume point for reanchor/track — 0-based word index,
   *  the word just before the last one heard good. */
  function resumeWord(l: Loc): { s: number; a: number; w: number } {
    const h = heardRef.current;
    const same = h.loc && h.loc.s === l.s && h.loc.a === l.a;
    return { s: l.s, a: l.a, w: same ? Math.max(0, h.max - 2) : 0 };
  }
  /** Display-space pin — 1-based wiN of the last word heard good. */
  function pinWord(l: Loc): { s: number; a: number; w: number } {
    const h = heardRef.current;
    const same = h.loc && h.loc.s === l.s && h.loc.a === l.a;
    return { s: l.s, a: l.a, w: same && h.max >= 1 ? h.max : 1 };
  }
  function pageOf(l: Loc): number {
    return ayahPagesRef.current?.[l.s]?.[l.a] ?? -1;
  }
  /** Every ayah strictly between `from` and `to` gets a yellow skipped
   *  suspect — tappable/confirmable like engine-raised flags. */
  function markSkippedBetween(from: Loc, to: Loc) {
    const ix = ixRef.current;
    if (!ix) return;
    const o0 = ix.ord.get(keyOf(from)) ?? -1;
    const o1 = ix.ord.get(keyOf(to)) ?? -1;
    if (o0 < 0 || o1 <= o0 + 1) return;
    const next = new Map(suspectsRef.current);
    let added = 0;
    for (const [k, ord] of ix.ord) {
      if (ord > o0 && ord < o1) {
        // Already recited this session — a re-read then a skip-forward isn't
        // a skipped ayah.
        if (covRef.current.has(k) || sessionCovRef.current.has(k)) continue;
        const key = `${k}:0`;
        if (!next.has(key)) { next.set(key, "possible_skipped_ayah"); sessionFlagsRef.current.add(key); added++; }
      }
    }
    if (!added) return;
    suspectsRef.current = next;
    setSuspects(next);
  }
  function markDiversion(l: Loc) {
    setDiversions((prev) => {
      const k = keyOf(l);
      if (prev.has(k)) return prev;
      const n = new Set(prev).add(k);
      try { sessionStorage.setItem("qt:diversions", JSON.stringify([...n])); } catch {}
      return n;
    });
  }
  function dismissJump() {
    jumpRef.current = null;
    setJump(null);
    setPin(null);
    qtOrb("ok", locLiveRef.current ? `${surahName(locLiveRef.current.s)} ${locLiveRef.current.s}:${locLiveRef.current.a}` : undefined);
  }
  /** Close the toast but KEEP the pin — the bookmark and auto-resolve still
   *  work; a fresh jump re-alerts. */
  function silenceJump() {
    if (jumpRef.current) jumpRef.current.silent = true;
    setJump(null);
  }

  /** Heard enough: ≥60% of the ayah's words (word_index is the furthest
   *  1-based position reached; total_words comes with every event). */
  function heardEnough(l: Loc | null, max: number, total: number): boolean {
    if (!l || total <= 0) return false;
    return max >= Math.max(1, Math.ceil(0.6 * total));
  }

  function noteHeard(s: number, a: number, word: number, total: number) {
    const h = heardRef.current;
    if (h.loc && (h.loc.s !== s || h.loc.a !== a)) {
      if (heardEnough(h.loc, h.max, h.total)) coverLoc(h.loc);
      h.loc = { s, a };
      h.max = 0;
      h.total = 0;
    } else if (!h.loc) h.loc = { s, a };
    h.max = Math.max(h.max, word);
    if (Number.isFinite(total) && total > 0) h.total = Math.max(h.total, total);
    // Touched = ≥30% of the ayah heard — counts toward "how much you read"
    // even when it didn't reach the 60% covered bar.
    if (h.loc && h.total > 0 && h.max >= Math.ceil(0.3 * h.total)) sessionTouchedRef.current.add(keyOf(h.loc));
  }
  function coverLoc(l: Loc) {
    sessionCovRef.current.add(keyOf(l));
    markCovered(covRef.current, l);
    setCovSnap(new Set(covRef.current));
    if (planRef.current?.missedPolicy === "recompute") refreshSpan();
    checkDay();
  }
  function checkDay() {
    if (spanDayRef.current && spanDayRef.current !== todayKey()) {
      refreshSpan();
      if (!isDayDone(todayKey())) setDayDone(false);
    }
    const p = planRef.current, span = spanRef.current;
    if (!p || !span.length || isDayDone(todayKey())) return; // fresh read — no stale closure
    const unresolved = [...suspectsRef.current.keys()].some((k) => {
      const [s, a] = k.split(":").map(Number);
      return inSpan({ s, a }, 0);
    });
    if (unresolved) return;
    if (coveredInSpan(span, covRef.current) >= span.length) {
      stampDay(todayKey(), span, true);
      setDayDone(true);
      // Advance the sequential cursor past the finished span.
      const ix = ixRef.current;
      if (ix) {
        const last = ix.ord.get(keyOf(span[span.length - 1])) ?? 0;
        const next = ix.list[last + 1];
        if (next) { const np = { ...p, cursor: next }; savePlan(np); setPlan(np); }
      }
      // Full khatma → grace credit (once per completed Quran).
      if (ix) maybeKhatma(covRef.current.size, ix.list.length);
      ding(660); setTimeout(() => ding(880), 180);
      setStatus("Today's portion complete ✓");
      refreshSpan();
    }
  }

  function ayahPage(s: number, a: number): number | null {
    return ayahPagesRef.current?.[String(s)]?.[String(a)] ?? null;
  }

  function goToAyah(s: number, a: number) {
    const p = ayahPage(s, a);
    if (p) setPage(p);
    // Surface the target as the shown location too — a bookmark/review/jump
    // tap means "take me there", and in the listener strip the ayah only
    // centers when it's the current loc (the engine overwrites this the
    // moment it hears the next word, so it's safe while listening).
    setLoc({ surah: s, ayah: a });
    locShownRef.current = { s, a };
    const h = lastHeardRef.current;
    if (h && (h.s !== s || h.a !== a)) markLeftOff(h);
  }

  const resumeAppliedRef = useRef(false);
  const restoredPageRef = useRef<number | null>(null); // browse-restore, not user nav
  /** Open on the last-heard ayah's page once, pinning its last word.
   *  Runs when the ayah index lands, and again if the roaming server copy
   *  arrives later and turns out newer. Skips once the user has navigated. */
  // Persist the browsed page — pure reading (no engine) must also never lose
  // its place. Written on every page change, restored only when there's no
  // recite-resume point to honor.
  useEffect(() => {
    try { localStorage.setItem("qt:last-page", String(page)); } catch {}
  }, [page]);

  // Keyboard page turns — the mushaf was gesture-only. ArrowLeft advances
  // (mushaf pages turn right→left), ArrowRight goes back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "ArrowLeft") commitTurn(-1);
      else if (e.key === "ArrowRight") commitTurn(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function applyResumePos(ap: AyahPages | null) {
    if (resumeAppliedRef.current || !ap) return;
    const lp = loadLastPos();
    if (!lp) {
      // No recite position — fall back to the last browsed mushaf page. The
      // restore is provisional: a newer server resume point may still land.
      const bp = Number(localStorage.getItem("qt:last-page"));
      if (bp >= 1 && bp <= PAGE_COUNT && pageRef.current === 1) {
        restoredPageRef.current = bp;
        setPage(bp);
      }
      return;
    }
    const p = ap[lp.s]?.[lp.a];
    // pageRef !== 1 is fine when it's still sitting on the restored browse
    // page — that wasn't a user navigation, so a resume point may replace it.
    const onRestored = restoredPageRef.current !== null && pageRef.current === restoredPageRef.current;
    if (typeof p !== "number" || p < 1 || (pageRef.current !== 1 && !onRestored)) {
      resumeAppliedRef.current = true;
      return;
    }
    resumeAppliedRef.current = true;
    setPage(p);
    setPin({ s: lp.s, a: lp.a, w: Math.max(1, lp.w || 1) });
  }

  /** Write the resume point to roaming prefs — fire-and-forget; the
   *  localStorage copy stays the offline fallback. */
  function pushQuranPosition() {
    const lp = lastWordRef.current ?? loadLastPos();
    if (!lp) return;
    void fetch("/api/settings/prefs", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quranPosition: { surah: lp.s, ayah: lp.a, w: lp.w } }),
    }).catch(() => {});
  }

  /** Arabic text of an ayah for the notification orb — the first words plus
   *  "…" for long ayahs, with the s:a ref appended. loadPage is cache-first,
   *  so this stays offline once the page's been seen (and the warm covers all). */
  async function ayahSnippet(s: number, a: number): Promise<string> {
    const fallback = `${surahName(s)} ${s}:${a}`;
    const p = ayahPagesRef.current?.[s]?.[a];
    if (!p) return fallback;
    try {
      const data = await loadPage(p);
      const words = (data?.lines ?? [])
        .flatMap((l) => l.words ?? [])
        .filter((w) => w.location.startsWith(`${s}:${a}:`))
        .map((w) => w.word);
      if (!words.length) return fallback;
      return `${words.slice(0, 8).join(" ")}${words.length > 8 ? "…" : ""}  ﴾${s}:${a}﴿`;
    } catch {
      return fallback;
    }
  }

  /** Full word objects for one ayah — the review sheet renders the real
   *  mushaf text and highlights the flagged positions inside it. */
  const ayahWords = useCallback(async function ayahWords(s: number, a: number): Promise<{ location: string; word: string }[]> {
    const p = ayahPagesRef.current?.[s]?.[a];
    if (!p) return [];
    try {
      const data = await loadPage(p);
      return (data?.lines ?? [])
        .flatMap((l) => l.words ?? [])
        .filter((w) => w.location.startsWith(`${s}:${a}:`));
    } catch {
      return [];
    }
  }, []);

  /** Surah metadata — retried explicitly; a silent catch used to leave the
   *  picker on "Loading…" forever when the fetch failed. */
  function fetchSurahMeta() {
    setSurahMetaErr(false);
    loadSurahMeta().then(setSurahMeta).catch(() => setSurahMetaErr(true));
  }

  function surahName(s: number) {
    const m = surahMeta?.find((x) => x.s === s);
    return m ? `${m.name} · ${m.en ?? s}` : `سورة ${s}`;
  }

  /** Arabic text of one word — the correction popup's "Expected" line.
   *  Same cache-first loadPage path as ayahSnippet, so it works offline. */
  async function expectedWord(s: number, a: number, w: number): Promise<string | undefined> {
    const p = ayahPagesRef.current?.[s]?.[a];
    if (!p) return undefined;
    try {
      const data = await loadPage(p);
      return (data?.lines ?? [])
        .flatMap((l) => l.words ?? [])
        .find((x) => x.location === `${s}:${a}:${w}`)?.word;
    } catch {
      return undefined;
    }
  }


  async function install() {
    setDlError(null);
    const tierBytes = TIER_INFO[dlTier].mb * 1e6;
    setDl({ done: 0, total: tierBytes });
    try {
      await downloadEngine((done, total) => setDl({ done, total }), dlTier);
      setInstalled(true);
      setInstalledModel(dlTier);
      setSetupOpen(false);
      warmQt();
      warmMushaf();
    } catch {
      setDlError("Download failed — check your connection and try again.");
    } finally {
      setDl(null);
    }
  }

  async function remove() {
    try {
      await teardownQt(); // stop mic + kill worker — releases the loaded model
      await wipeQuranTesterData(); // engine bucket + mushaf + fonts + QT idb/localStorage
      const gone = !(await engineInstalled());
      setInstalled(!gone);
      if (gone) setInstalledModel(null);
      if (!gone) setMicError("Engine could not be fully removed — clear site data in browser settings.");
    } catch {
      setMicError("Remove failed — clear site data in browser settings.");
    }
  }

  async function startRecite() {
    setMicError(null);
    setMicDenied(false);
    setLoc(null);
    locShownRef.current = null;
    setWordIdx(null);
    locLiveRef.current = null;
    if (candTimerRef.current) { clearTimeout(candTimerRef.current); candTimerRef.current = null; }
    heardRef.current = { loc: null, max: 0, total: 0 };
    sessionCovRef.current = new Set();
    sessionFlagsRef.current = new Set();
    sessionConfirmRef.current = new Set();
    sessionTouchedRef.current = new Set();
    sessionStartRef.current = Date.now();
    setStatsSheet(null);
    // Flags belong to a session — last take's unresolved suspects must not
    // leak into this one's verify sheet while the counter restarts at 0.
    suspectsRef.current = new Map();
    setSuspects(new Map());
    setPending(null);
    lastIssueKeyRef.current = null;
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    jumpRef.current = null;
    setJump(null);
    setPin(null);
    setDiversions(new Set());
    try { sessionStorage.removeItem("qt:diversions"); } catch {}
    anchorRef.current = null;
    setDayDone(isDayDone(todayKey()));
    refreshSpan();
    try {
      await startQt();
      // New take epoch — events drained from the previous take's queue
      // carry the old take id and must not re-mutate this session.
      takeRef.current = qtTake();
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "Failed to start the engine.");
    }
  }

  /** "Continue from here" — resume at the last heard word: jump the mushaf,
   *  start listening, then re-anchor the tracker at that spot. */
  async function resumeFromHere() {
    const lp = lastPos;
    if (!lp) return;
    goToAyah(lp.s, lp.a);
    await startRecite();
    // startRecite reset the anchor — set it after, then point the tracker.
    anchorRef.current = { s: lp.s, a: lp.a };
    // w is the 0-based engine word index; lastPos.w is 1-based display.
    qtPost({ type: "reanchor", s: lp.s, a: lp.a, w: Math.max(0, lp.w - 1) });
    setStatus(`Resumed at ${surahName(lp.s)} ${lp.s}:${lp.a} — recite on`);
  }

  /** End-of-session stats — ayahs read, time spent, flags caught. Pops the
   *  stats sheet only when something was actually heard this session. */
  function maybeShowStats() {
    // Ayahs read = covered (≥60%) ∪ touched (≥30%) — a session where the
    // tracker struggled still reports what it heard instead of nothing.
    const ayahs = new Set([...sessionCovRef.current, ...sessionTouchedRef.current]).size;
    // Flags caught = every word ever flagged this session (incl. ones that
    // auto-cleared on re-read) plus anything confirmed manually.
    const flags = new Set([...sessionFlagsRef.current, ...sessionConfirmRef.current]).size;
    // Exclude paused time — a break shouldn't count as reciting seconds.
    const pausedMs = pausedMsRef.current + (pausedAtRef.current ? Date.now() - pausedAtRef.current : 0);
    const seconds = Math.max(1, Math.round((Date.now() - sessionStartRef.current - pausedMs) / 1000));
    // Only skip when the session genuinely never ran (instant stop).
    if (!sessionStartRef.current || (!ayahs && !flags && seconds < 5)) return;
    setStatsSheet({
      ayahs,
      seconds,
      // "Flags caught" = open suspects + mistakes confirmed this session —
      // dismissed/corrected flags don't count toward what was actually wrong.
      flags,
    });
  }

  async function stopRecite() {
    // Flush the last heard ayah before tearing down.
    const h = heardRef.current;
    if (h.loc && heardEnough(h.loc, h.max, h.total)) coverLoc(h.loc);
    heardRef.current = { loc: null, max: 0, total: 0 };
    flushCoverage(covRef.current);
    const lw = lastWordRef.current;
    maybePromptBm(lw ? ayahPage(lw.s, lw.a) : pageRef.current);
    dismissJump();
    if (candTimerRef.current) { clearTimeout(candTimerRef.current); candTimerRef.current = null; }
    candRef.current = null;
    const n = sessionCovRef.current.size;
    if (n > 0) setStatus(`Session saved — ${n} ayah${n === 1 ? "" : "s"} covered${isDayDone(todayKey()) ? " · today ✓" : ""}`);
    await stopQt();
    wordIdxRef.current = null;
    setWordIdx(null);
    maybeShowStats();
  }

  function onEngineEvent(ev: Record<string, unknown>) {
    // Engine is borrowed by recite-coach's deep grade — its replay events
    // (word_progress, correction, verdicts) must never mutate live listener
    // state, post correction-acts, or bank coverage from graded audio.
    if (qtBorrowed() && !String(ev.type).startsWith("ui-")) return;
    // Events drained from a previous take's queue carry the old take id —
    // a stale `correction`/`word_progress` must not re-mutate the new take.
    if (typeof ev.take === "number" && ev.take !== takeRef.current) return;
    if (ev.type === "ui-listen") {
      setListen(ev.state as ListenState);
      if (ev.state === "idle") {
        setLevel(0);
        // Session ended outside stopRecite (error, cross-tab) — still bank
        // the last heard ayah and kill any jump chime.
        const h = heardRef.current;
        if (h.loc && heardEnough(h.loc, h.max, h.total)) coverLoc(h.loc);
        heardRef.current = { loc: null, max: 0, total: 0 };
        // Persist the resume point — "Continue from here" reads this, and
        // the roaming prefs copy follows it to other devices.
        if (lastWordRef.current) {
          saveLastPos(lastWordRef.current);
          setLastPos({ ...lastWordRef.current });
          pushQuranPosition();
          const lw = lastWordRef.current;
          maybePromptBm(ayahPage(lw.s, lw.a));
        } else {
          maybePromptBm(pageRef.current);
        }
        setLoc(null);
        setWordIdx(null);
        locShownRef.current = locLiveRef.current = null;
        dismissJump();
        setPending(null);
        lastIssueKeyRef.current = null;
        if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
        retryKeyRef.current = null;
        if (candTimerRef.current) { clearTimeout(candTimerRef.current); candTimerRef.current = null; }
        candRef.current = null;
        flushCoverage(covRef.current);
        // Session ended outside stopRecite — surface the same stats sheet.
        maybeShowStats();
      }
    } else if (ev.type === "ui-status") {
      setStatus(String(ev.message));
      // Mid-session worker recycle: the engine's tracker is empty while our
      // anchors still hold the old position — the next lock is a fresh
      // baseline, not a jump.
      if (String(ev.message).includes("restarting")) recycledRef.current = true;
    } else if (ev.type === "ready") {
      // warmQt() also emits ready while idle — only flip to listening when
      // a mic session actually started (module state says warming/listening).
      if (qtState() === "idle") return;
      setListen("listening");
      setStatus("Finding your place — keep reciting");
      expectedSurahRef.current = 0;
      expectedPassageRef.current = "";
      qtPost({ type: "expect", passage: null }); // free locate — recite from anywhere
    } else if (ev.type === "ui-mic-denied") {
      setMicDenied(true);
      setMicError(String(ev.message));
    } else if (ev.type === "ui-level") {
      const v = ev.value as number;
      levelRef.current = v;
      const now = nowMs();
      if (now - lastLevelUiRef.current >= 250) {
        lastLevelUiRef.current = now;
        setLevel(v);
      }
    } else if (ev.type === "ui-error") {
      setMicError(String(ev.message));
    } else if (ev.type === "audio-gap") {
      // Worker dropped a burst of audio to stay real-time — tracking already
      // resumed from the live edge; just say so instead of silently drifting.
      setStatus(`Audio gap — skipped ${Math.round((ev.seconds as number) * 1000)} ms to keep up`);
    } else if (ev.type === "lost") {
      divZonesRef.current.clear();
      setDivZones(new Map());
      preambleGraceRef.current = Date.now();
      if (candTimerRef.current) { clearTimeout(candTimerRef.current); candTimerRef.current = null; }
      candRef.current = null;
      setStatus("Lost you — keep reciting, it will re-lock");
    } else if (ev.type === "locateFailed") {
      if (candTimerRef.current) { clearTimeout(candTimerRef.current); candTimerRef.current = null; }
      candRef.current = null;
      setStatus("Can't place you — recite a few clear words, or tap the ayah you're on");
    } else if (ev.type === "verse_match" || ev.type === "relocated" || ev.type === "verse_candidate") {
      // `relocated` carries {from,to:{surah,ayah,word}} — no candidates.
      const c = (ev.candidates as { surah: number; ayah: number }[] | undefined)?.[0]
        ?? (ev.to as { surah: number; ayah: number } | undefined) ?? ev;
      const s = c.surah as number, a = c.ayah as number;
      if (typeof s !== "number" || typeof a !== "number") return;
      // First lock after a mid-session worker recycle — the tracker's fresh
      // position is a baseline, not a jump away from stale anchors.
      if (recycledRef.current) {
        recycledRef.current = false;
        anchorRef.current = null;
        heardRef.current = { loc: null, max: 0, total: 0 };
        locLiveRef.current = null;
        if (jumpRef.current) dismissJump();
      }
      // Hold mode with an open jump: the tracker keeps wandering while you
      // recite elsewhere — don't let the page chase it. The pin stays put
      // until the jump resolves.
      if (anchorModeRef.current === "hold" && jumpRef.current) {
        locLiveRef.current = { s, a };
        if (ev.type !== "verse_candidate") classifyJump({ s, a });
        return;
      }
      const hadLoc = !!locLiveRef.current;
      locLiveRef.current = { s, a };
      const showLoc = () => {
        // First lock (or a re-lock after `lost`) gets the wave — the ayah
        // flashes word-by-word and the location chip drops in.
        if (!hadLoc) {
          setLockFx({ s, a, n: Date.now() });
          if (lockFxTimer.current) clearTimeout(lockFxTimer.current);
          lockFxTimer.current = setTimeout(() => setLockFx(null), 1900);
        }
        if (locShownRef.current?.s !== s || locShownRef.current?.a !== a)
          setLoc({ surah: s, ayah: a });
        locShownRef.current = { s, a };
        setStatus(`Found you — ${String(ev.surah_name ?? "")} ${s}:${a}`);
        goToAyah(s, a);
      };
      if (ev.type === "verse_candidate") {
        // Unstable discovery lock — a single weak search hit can teleport
        // the tracker to a false hit (the phantom Surah-Qaf jumps). The
        // display does NOT follow until the lock is still standing ~0.75s
        // later; a confirmed match, a newer candidate, or `lost` cancels it.
        // candRef also gates word_progress — without it the cursor stream
        // bypasses this dwell and follows the unstable lock instantly.
        candRef.current = { s, a };
        if (candTimerRef.current) clearTimeout(candTimerRef.current);
        candTimerRef.current = setTimeout(() => {
          candTimerRef.current = null;
          candRef.current = null;
          const live = locLiveRef.current;
          if (live && live.s === s && Math.abs(live.a - a) <= 2 && qtState() === "listening") {
            // Same rule as the non-candidate path: classify first — a hold
            // jump must never move the display.
            const jv = classifyJump({ s, a });
            if (jv !== "hold-jump") {
              showLoc();
              expectSurah(s);
            }
          }
        }, 750);
      } else {
        if (candTimerRef.current) { clearTimeout(candTimerRef.current); candTimerRef.current = null; }
        candRef.current = null;
        // Classify BEFORE moving the display — a pinned (hold-mode) jump
        // must not move the page at all; the pin + toast carry it instead.
        const jv = classifyJump({ s, a });
        if (jv !== "hold-jump") {
          showLoc();
          expectSurah(s); // anchor ayah-order checks to wherever you actually are
        }
      }
    } else if (ev.type === "muta_approach") {
      // Entering a word region that differs from a known look-alike ayah —
      // heads-up only, no accusation (Qiraa's asymmetric rule). Mark the
      // exact divergent words in the mushaf so the slip point is visible
      // before you reach it.
      const s = Number(ev.surah), a = Number(ev.ayah);
      const altS = Number(ev.altSurah), altA = Number(ev.altAyah);
      const w1 = Number(ev.from ?? ev.word), w2 = Number(ev.to ?? ev.word);
      divZonesRef.current.set(`${s}:${a}`, { w1, w2, altS, altA });
      setDivZones(new Map(divZonesRef.current));
      setStatus(`Look-alike ahead — differs from ${surahName(altS)} ${altS}:${altA}`);
    } else if (ev.type === "muta_diverge") {
      // A wrong/unsure verdict landed inside a divergent region — the slip
      // may be the look-alike's wording, so name the alternative now instead
      // of waiting for the pause-timed structural pass.
      const s = Number(ev.surah), a = Number(ev.ayah), w = Number(ev.word);
      const altS = Number(ev.altSurah), altA = Number(ev.altAyah);
      const k = `${s}:${a}:${w}`;
      const firstFlag = !suspectsRef.current.has(k);
      // The divergence fired after the fact — still mark the region so the
      // slip point stays visible while you review it.
      if (ev.from != null && ev.to != null) {
        divZonesRef.current.set(`${s}:${a}`, { w1: Number(ev.from), w2: Number(ev.to), altS, altA });
        setDivZones(new Map(divZonesRef.current));
      }
      if (!suspectsRef.current.has(k)) {
        const next = new Map(suspectsRef.current);
        next.set(k, "similar_verse");
        suspectsRef.current = next;
        setSuspects(next);
        sessionFlagsRef.current.add(k);
      }
      // Keep the named twin on the mark — tap-reopen and the verify sheet
      // need to know WHICH look-alike this was.
      suspectAltRef.current.set(k, { altS, altA });
      // A confident named twin opens the same Mistake/Not-a-mistake popup —
      // this is the moment the index earns its keep: it doesn't just say
      // "wrong word", it says WHICH look-alike you drifted into and shows
      // that ayah's actual text. Auto-clears in 10s like the other banner;
      // the yellow mark stays for tap-review either way.
      if (!ev.soft && firstFlag && !pendingRef.current) {
        setPending({ s, a, w, kind: "similar_verse", altS, altA });
        void ayahSnippet(altS, altA).then((t) =>
          setPending((p) => (p && p.s === s && p.a === a && p.w === w ? { ...p, altText: t } : p)));
        if (mutaTimerRef.current) clearTimeout(mutaTimerRef.current);
        mutaTimerRef.current = setTimeout(
          () => setPending((p) => (p?.kind === "similar_verse" ? null : p)), 10000);
      }
      // soft = near-undecidable family (vowel-only/single-clitic diff): an
      // unsure verdict there can't be told from mushy audio, so flag the
      // word quietly instead of crying wolf.
      if (!ev.soft && firstFlag) ding3();
      setStatus(ev.certain
        ? `Sounds like ${surahName(altS)} ${altS}:${altA}'s wording here — verify`
        : ev.soft
          ? `This spot mirrors ${surahName(altS)} ${altS}:${altA} — recheck after the take`
          : `Look-alike slip? — ${surahName(altS)} ${altS}:${altA} reads differently here`);
    } else if (ev.type === "muta_ident") {
      identRef.current = new Set((ev.ayahs as string[]) ?? []);
    } else if (ev.type === "muta_ready") {
      // Proof of life: the look-alike watcher is actually armed — a silent
      // dead watcher used to be indistinguishable from a working one.
      const n = Number(ev.pairs ?? 0);
      setStatus(n > 0
        ? `Look-alike index live — ${n.toLocaleString()} ayahs mapped`
        : "Look-alike index missing — slips won't be named");
    } else if (ev.type === "debug" || ev.type === "raw_transcript") {
      // While validating: surface what the engine decoded so a silent
      // session is visible instead of just spinning.
      // Events already surfaced by their real branches must not stomp the
      // status line with raw event names ("lost", "relocated"…).
      const DBG_HANDLED = new Set(["lost", "relocated", "located", "idle", "completed", "locateFailed"]);
      const t = String(ev.text ?? (ev.event ? "" : (ev.message ?? "")) ?? "");
      // Raw engine transcript in the status line is a dev aid only — users
      // see the real branches above, never decode internals.
      if (process.env.NODE_ENV === "development" && t && !DBG_HANDLED.has(String(ev.event))) setStatus(t.slice(0, 80));
    } else if (ev.type === "word_progress") {
      // Paused → resumed earns a nod: the face acknowledges you picking the
      // recitation back up, like a teacher's "good, keep going".
      if (holdingRef.current) {
        setNod(true);
        if (nodTimerRef.current) clearTimeout(nodTimerRef.current);
        nodTimerRef.current = setTimeout(() => setNod(false), 1500);
      }
      holdingRef.current = false;
      const s = ev.surah as number, a = ev.ayah as number;
      // Only actual cursor movement counts as progress — verdict batches
      // re-emit word_progress at the SAME word, and treating those as
      // progress kept a wedged tracker looking alive to the watchdog.
      const pk = `${s}:${a}:${ev.word_index as number}`;
      if (pk !== lastProgKeyRef.current) {
        lastProgKeyRef.current = pk;
        lastWordAtRef.current = Date.now();
      }
      const prev = locLiveRef.current;
      // Silent DP-slide guard: the ONLY legit same-surah crossing is onto the
      // next ayah's first word AFTER actually finishing the previous ayah —
      // a mutashabih slide lands at w0-1 with the previous ayah half-heard.
      const hHeard = heardRef.current;
      const finishedPrev = hHeard.loc && hHeard.loc.s === s && hHeard.loc.a === prev?.a &&
        (hHeard.total > 0 ? hHeard.max >= hHeard.total - 1 : hHeard.max >= 3);
      if (prev && s === prev.s && a !== prev.a &&
          !(a === prev.a + 1 && (ev.word_index as number) <= 1 && finishedPrev)) {
        locLiveRef.current = { s, a };
        const jv = classifyJump({ s, a });
        noteHeard(s, a, (ev.word_index as number) + 1, ev.total_words as number);
        // Pinned jump — hold position; anything else falls through so a
        // legit contiguous advance still updates the page.
        if (jv === "hold-jump") return;
      }
      // An armed unstable candidate owns the display for ~1.2s — track and
      // count what we hear, but don't move the page/highlight yet.
      if (candRef.current) {
        if (candRef.current.s !== s || candRef.current.a !== a) candRef.current = null;
        else { locLiveRef.current = { s, a }; noteHeard(s, a, (ev.word_index as number) + 1, ev.total_words as number); return; }
      }
      locLiveRef.current = { s, a };
      // Hold mode with an open jump: the engine keeps decoding wherever you
      // wandered to, but the tracker must NOT chase it — the pin marks the
      // held spot until you resolve. Hearing words back near the pin IS the
      // resolution: dismiss and hand control back to the normal path.
      const j = jumpRef.current;
      if (anchorModeRef.current === "hold" && j) {
        const back = ixRef.current ? distOf(ixRef.current, j.expected, { s, a }) : null;
        if (back != null && Math.abs(back) <= 3) {
          dismissJump();
          anchorRef.current = { s, a };
        } else {
          noteHeard(s, a, (ev.word_index as number) + 1, ev.total_words as number);
          return;
        }
      }
      // Dedupe: word_progress fires per word — only re-render when the ayah
      // actually changes (was: fresh object → full mushaf re-render per word).
      const ayahChanged = locShownRef.current?.s !== s || locShownRef.current?.a !== a;
      if (ayahChanged) {
        locShownRef.current = { s, a };
        setLoc({ surah: s, ayah: a });
      }
      expectSurah(s); // smooth crossings into the next surah never fire relocate
      // Engine word_index is 0-BASED; the mushaf location ("s:a:w") is
      // 1-BASED. Normalize at the boundary — before this, the highlight lagged
      // one word and flags landed on the word before the real mistake.
      const wDisp = (ev.word_index as number) + 1;
      wordIdxRef.current = wDisp;
      paintLiveWord(s, a, wDisp);
      // In mushaf view the fast DOM paint above moves the highlight and
      // React only re-renders on ayah change. The listener strip renders the
      // current word from state, though — there is no DOM shortcut, so in
      // listener mode wordIdx must advance per word or the face view's
      // highlight stays frozen at the ayah's first word.
      if (ayahChanged || viewModeRef.current === "listener") setWordIdx(wDisp);
      noteHeard(s, a, wDisp, ev.total_words as number);
      // Divergent zone cleared once the cursor is past it — the heads-up
      // was about THAT decision point, not the whole ayah.
      const dz = divZonesRef.current.get(`${s}:${a}`);
      if (dz && wDisp > dz.w2) {
        divZonesRef.current.delete(`${s}:${a}`);
        setDivZones(new Map(divZonesRef.current));
      }
      // "Continue from here" — remember the live cursor (throttled writes;
      // a crash between stops still offers a resume point).
      lastWordRef.current = { s, a, w: wDisp };
      if (Date.now() - lastPosWriteRef.current > 2000) {
        lastPosWriteRef.current = Date.now();
        saveLastPos(lastWordRef.current);
      }
      // Resumed from the blue-underlined word — the resume marker's job is
      // done, clear it.
      if (pinRef.current && pinRef.current.s === s && pinRef.current.a === a) setPin(null);
      const p = ayahPage(s, a);
      if (p && p !== pageRef.current) setPage(p);
    } else if (ev.type === "correction") {
      const e = ev as { state?: { phase?: string; outcome?: string | null; issue?: { surah: number; ayah: number; word: number; kind: string } }; issue?: { surah: number; ayah: number; word: number; kind: string } };
      // A clean re-read resolved the flagged word — clear its yellow. Match
      // the outcome's own issue: lastIssueKeyRef can point at a DIFFERENT
      // flag raised after the one that was actually corrected.
      if (e.state?.outcome === "corrected") {
        if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
        const iss = e.state?.issue;
        const k = iss && typeof iss.surah === "number"
          ? `${iss.surah}:${iss.ayah}:${iss.kind === "possible_skipped_ayah" || iss.kind === "unclear_ayah" ? 0 : iss.word + 1}`
          : lastIssueKeyRef.current;
        if (k) {
          suspectsRef.current.delete(k);
          setSuspects((prev) => { const n = new Map(prev); n.delete(k); return n; });
          lastIssueKeyRef.current = null;
          qtOrb("ok", locLiveRef.current ? `${surahName(locLiveRef.current.s)} ${locLiveRef.current.s}:${locLiveRef.current.a}` : undefined);
          checkDay();
        }
        setPending(null);
        setStatus("Corrected — nice");
        setPleased(true);
        if (pleasedTimerRef.current) clearTimeout(pleasedTimerRef.current);
        pleasedTimerRef.current = setTimeout(() => setPleased(false), 3200);
        return;
      }
      const i = e.state?.issue ?? e.issue;
      if (i && typeof i.surah === "number") {
        const ayahLevel = i.kind === "possible_skipped_ayah" || i.kind === "unclear_ayah";
        // +1: engine word is 0-based, display/DB space is 1-based.
        const skey = `${i.surah}:${i.ayah}:${ayahLevel ? 0 : i.word + 1}`;
        // Settle noise: finishing a surah can raise skipped/unclear on an
        // ayah you JUST read. If it's covered, release the controller and
        // move on — retrying here is what paused every surah ending.
        if (covRef.current.has(`${i.surah}:${i.ayah}`)) {
          qtPost({ type: "correction-act", action: "continue" });
          return;
        }
        // The engine re-emits the same issue — only tone on a NEW suspect.
        if (!suspectsRef.current.has(skey)) {
          suspectsRef.current.set(skey, i.kind); // inline — checkDay can't wait for render
          ding(330, 0.06, 0.25); // low soft tone — a new suspect, not a chime
          void ayahSnippet(i.surah, i.ayah).then((t) => qtOrb("alert", t));
          setSuspects((prev) => new Map(prev).set(skey, i.kind));
        }
        sessionFlagsRef.current.add(skey);
        // Re-emits of an already-flagged issue must not re-arm the banner's
        // 10s auto-defer or overwrite a newer pending — only the first emit
        // of this suspect owns the correction UX.
        if (ev.type === "correction" && lastIssueKeyRef.current !== skey) {
          lastIssueKeyRef.current = skey;
          if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
          if (ayahLevel) {
            // Ayah-level flags can't be re-read word-for-word — release the
            // controller but still open the banner for confirm/dismiss.
            qtPost({ type: "correction-act", action: "continue" });
          } else {
            // Keep listening the whole time — `retry` parks ALL detection
            // until acted, so a popup would freeze tracking for up to 14s.
            // `continue` releases the controller immediately; the banner
            // stays up 10s for Mistake/Not-a-mistake, then auto-defers so
            // the flag doesn't re-raise on the same stretch.
            qtPost({ type: "correction-act", action: "continue" });
            const key = skey;
            retryKeyRef.current = key;
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              retryKeyRef.current = null;
              if (suspectsRef.current.has(key))
                qtPost({ type: "correction-act", action: "review_later" });
              setPending((p) => (p && `${p.s}:${p.a}:${p.w}` === key ? null : p));
            }, 10000);
          }
          // If the flagged word sits inside a divergent region, the worker
          // attached the look-alike twin — relabel the issue so the popup
          // says WHICH mutashabih the slip resembles, not just "wrong word".
          const muta = (ev as { muta?: { altS: number; altA: number; altFrom?: number } }).muta;
          if (mutaTimerRef.current) {
            clearTimeout(mutaTimerRef.current);
            mutaTimerRef.current = null;
          }
          setPending({
            s: i.surah, a: i.ayah, w: ayahLevel ? 0 : (i.word ?? -1) + 1,
            kind: muta ? "similar_verse" : i.kind,
            heard: (ev as { heard?: string }).heard ?? "",
            altS: muta?.altS, altA: muta?.altA,
          });
          if (muta) {
            suspectsRef.current.set(skey, "similar_verse");
            setSuspects((prev) => new Map(prev).set(skey, "similar_verse"));
            suspectAltRef.current.set(skey, { altS: muta.altS, altA: muta.altA });
            void ayahSnippet(muta.altS, muta.altA).then((t) => {
              suspectAltRef.current.set(skey, { altS: muta.altS, altA: muta.altA, altText: t });
              setPending((p) => (p && p.s === i.surah && p.a === i.ayah && p.altS === muta.altS && p.altA === muta.altA ? { ...p, altText: t } : p));
            });
          }
          // Resolve the expected Arabic word for the popup — fills in
          // async; a newer pending must not be overwritten by this lookup.
          if (!ayahLevel) {
            const wN = (i.word ?? -1) + 1;
            void expectedWord(i.surah, i.ayah, wN).then((t) => {
              if (!t) return;
              setPending((p) => (p && p.s === i.surah && p.a === i.ayah && p.w === wN ? { ...p, expected: t } : p));
            });
          }
        }
      }
    }
  }

  // Point the subscription's stable callback at the latest handler — kept
  // textually after onEngineEvent so the binding is already declared.
  useEffect(() => { handlerRef.current = onEngineEvent; });

  useEffect(() => { pendingRef.current = pending; }, [pending]);

  // A pending banner whose suspect was resolved elsewhere (verify sheet,
  // auto-clear) is orphaned — Confirm would act on nothing. Diversion
  // banners come from the diversions map, not suspects.
  const pendingVisible = pending && (pending.kind === "diversion" || (pending.w === 0
    ? [...suspects.keys()].some((k) => k.startsWith(`${pending.s}:${pending.a}:`))
    : suspects.has(`${pending.s}:${pending.a}:${pending.w}`)));

  // Stall detector — word_progress stops while you're mid-word or paused.
  // Say so instead of looking frozen; a real engine wedge is caught by the
  // worker heartbeat watchdog in session.ts.
  useEffect(() => {
    if (listen !== "listening") return;
    lastWordAtRef.current = Date.now();
    const iv = setInterval(() => {
      // An open banner must NOT disable the watchdog — a popup used to park
      // stall detection until it was answered, freezing recovery forever.
      const quiet = Date.now() - lastWordAtRef.current;
      if (!holdingRef.current && quiet > 4500) {
        holdingRef.current = true;
        setStatus("Still listening — take your time");
      }
      // Stall watchdog — voice is present but the tracker hasn't advanced
      // in a while (fast recitation, an abrupt stop, a wedged decode). The
      // engine used to sit there until a manual reset; now it re-anchors
      // once, and if the tracker is truly wedged it resets it — the worker
      // re-locates from the live stream either way. No user action needed.
      if (quiet > 15000 && levelRef.current > 0.03) {
        if (stallFixRef.current === null) {
          stallFixRef.current = Date.now();
          const p = lastWordRef.current ?? locLiveRef.current;
          if (p) {
            setStatus("Re-locking — keep reciting");
            qtPost({ type: "reanchor", s: p.s, a: p.a, w: Math.max(0, (("w" in p ? p.w : 1) as number) - 1) });
          }
        } else if (Date.now() - stallFixRef.current > 20000) {
          // Keep stallFix set — the reset needs its own ~20s to re-locate
          // before escalating again, otherwise the next tick re-anchors
          // over the fresh search and defeats it.
          stallFixRef.current = Date.now();
          qtPost({ type: "reset" }); // tracker-only reset — live audio re-locates
          divZonesRef.current.clear();
          setDivZones(new Map());
          setStatus("Re-listening — keep going");
        }
      } else if (quiet < 5000 && stallFixRef.current !== null) {
        stallFixRef.current = null; // progress resumed — re-arm
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [listen]);

  /** Adjacent words in one ayah are ONE mistake — group "s:a:w" entries
   *  into contiguous runs so two neighbouring marks show as a single row,
   *  not two separate mistakes. Kinds stay separate (a peek never merges
   *  into a flagged mistake). */
  function groupRuns<T extends { s: number; a: number; w: number; kind: string }>(items: T[]) {
    const byKey = new Map<string, T[]>();
    for (const it of items) {
      const k = `${it.s}:${it.a}:${it.kind}`;
      const arr = byKey.get(k) ?? [];
      arr.push(it);
      byKey.set(k, arr);
    }
    const runs: { s: number; a: number; kind: string; items: T[] }[] = [];
    for (const list of byKey.values()) {
      list.sort((x, y) => x.w - y.w);
      let run: T[] = [];
      for (const it of list) {
        if (run.length && it.w !== run[run.length - 1].w + 1 && !(it.w === 0 || run[0].w === 0)) {
          runs.push({ s: run[0].s, a: run[0].a, kind: run[0].kind, items: run });
          run = [];
        }
        run.push(it);
      }
      if (run.length) runs.push({ s: run[0].s, a: run[0].a, kind: run[0].kind, items: run });
    }
    return runs.sort((x, y) => x.s - y.s || x.a - y.a || x.items[0].w - y.items[0].w);
  }

  /** "word 4" / "words 3–5" / "whole ayah" for a run. */
  function runLabel(items: { w: number }[]) {
    const ws = items.map((i) => i.w);
    if (ws.includes(0)) return "whole ayah";
    return ws.length > 1 ? `words ${ws[0]}–${ws[ws.length - 1]}` : `word ${ws[0]}`;
  }

  // Furthest word heard this mount — the "leave off" point when we go.
  const lastHeardRef = useRef<{ s: number; a: number; w: number } | null>(null);
  useEffect(() => {
    if (loc && wordIdx != null) lastHeardRef.current = { s: loc.surah, a: loc.ayah, w: wordIdx };
  }, [loc, wordIdx]);

  /** Push a stop onto the trail — same ayah replaces its old mark (the line
   *  always shows where you LAST left that ayah), cap at three places. */
  const markLeftOff = useCallback((pt: { s: number; a: number; w: number }) => {
    setLeftOff((prev) => {
      const next = [{ ...pt, at: Date.now() }, ...prev.filter((e) => !(e.s === pt.s && e.a === pt.a))].slice(0, 3);
      saveLeftOff(next);
      return next;
    });
  }, []);

  // Leaving the page or the app = "I left off here". Refs so the cleanup
  // closures always see the freshest heard word and callback.
  const markLeftOffRef = useRef(markLeftOff);
  useEffect(() => { markLeftOffRef.current = markLeftOff; }, [markLeftOff]);
  useEffect(() => {
    void syncLeftOff().then((remote) => { if (remote) setLeftOff(remote); });
  }, []);
  useEffect(() => {
    const record = () => {
      const h = lastHeardRef.current;
      if (h) markLeftOffRef.current(h);
      // Background listening keeps the mic alive — hiding mid-session
      // isn't "finished", so the bookmark question waits for a real stop.
      if (qtState() !== "listening") maybePromptBm(h ? ayahPage(h.s, h.a) : pageRef.current);
    };
    const onHide = () => { if (document.visibilityState === "hidden") record(); };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", record);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", record);
      record(); // unmount = leaving
    };
  }, []);

  function onWordTapNow(s: number, a: number, w: number) {
    const key = `${s}:${a}:${w}`;
    const kind = suspects.get(key);
    if (kind) {
      // Re-opening a look-alike mark must keep the named twin — otherwise
      // the tap shows a bare "look-alike verse" with no idea which one.
      const alt = suspectAltRef.current.get(key);
      setPending({ s, a, w, kind, altS: alt?.altS, altA: alt?.altA, altText: alt?.altText });
      return;
    }
    // Ayah-level flags (skipped/unclear/similar-verse at w:0) highlight every
    // word as actionable — the tap must open them, not silently no-op.
    const ayahKind = suspects.get(`${s}:${a}:0`);
    if (ayahKind) { setPending({ s, a, w: 0, kind: ayahKind }); return; }
    // A diversion-marked ayah (jumped here this session) can be confirmed
    // into a real red mistake on tap — keep the tapped word, not w:0, or the
    // whole ayah goes red instead of the word you meant.
    if (diversions.has(`${s}:${a}`)) { setPending({ s, a, w, kind: "diversion" }); return; }
    // Look-alike āyah — single tap lists every twin and where it diverges.
    if (showMuta && mutaFams.has(`${s}:${a}`)) {
      const d = pages.get(page);
      const fi = (d ? mutaWordMap(d, mutaFams) : new Map<string, number>()).get(`${s}:${a}:${w}`) ?? 0;
      setMutaPop({ s, a, fi });
    }
  }

  /** Confirm/dismiss for BOTH the live banner and the verify sheet — same
   *  action on an explicit spot instead of whatever `pending` points at. */
  function confirmSpot(spot: { s: number; a: number; w: number; kind: string }) {
    const m: Omit<Mistake, "id"> = { surah: spot.s, ayah: spot.a, word: spot.w, kind: spot.kind, confirmedAt: nowMs() };
    // Persist off the interaction path; IDB latency must not hold the engine.
    void saveMistake(m).catch(() => {});
    const key = `${m.surah}:${m.ayah}:${m.word}`;
    sessionConfirmRef.current.add(key);
    setConfirmed((prev) => new Map(prev).set(key, { ...m }));
    suspectsRef.current.delete(key);
    setSuspects((prev) => { const n = new Map(prev); n.delete(key); return n; });
    const currentPending = pendingRef.current;
    const ownsIssue = lastIssueKeyRef.current === key || retryKeyRef.current === key;
    if (ownsIssue && currentPending && currentPending.s === spot.s && currentPending.a === spot.a && (currentPending.w === spot.w || currentPending.w === 0 || spot.w === 0)) {
      qtPost({ type: "correction-act", action: "continue" });
      setPending(null);
    } else if (retryKeyRef.current === key) {
      // If the retry timer is armed for this suspect, release the engine once.
      retryKeyRef.current = null;
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
      qtPost({ type: "correction-act", action: "continue" });
    }
    checkDay();
  }

  async function dismissSpot(spot: { s: number; a: number; w: number }) {
    const key = `${spot.s}:${spot.a}:${spot.w}`;
    suspectsRef.current.delete(key);
    setSuspects((prev) => { const n = new Map(prev); n.delete(key); return n; });
    const currentPending = pendingRef.current;
    const ownsIssue = lastIssueKeyRef.current === key || retryKeyRef.current === key;
    if (ownsIssue && currentPending && currentPending.s === spot.s && currentPending.a === spot.a && (currentPending.w === spot.w || currentPending.w === 0 || spot.w === 0)) {
      qtPost({ type: "correction-act", action: "dismiss" });
      setPending(null);
    } else if (retryKeyRef.current === key) {
      retryKeyRef.current = null;
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
      qtPost({ type: "correction-act", action: "dismiss" });
    }
    checkDay();
  }

  const confirmMistake = () => pending && void confirmSpot(pending);
  const dismissMistake = () => pending && void dismissSpot(pending);

  /** Double-tap a word = mark it a confirmed mistake (red). Double-tap a
   *  confirmed word again = unmark. Consecutive marked words read as one
   *  joined highlight — a word-gap in between is a separate mistake. */
  // A single tap opens a word's overlay on a short delay — inside the
  // double-tap window the SECOND tap gets eaten by whatever the first tap
  // opened (popover, pending banner), so flag-able words could never be
  // double-tapped into a manual mistake. markManual beats it and cancels.
  const tapOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (tapOpenTimerRef.current) clearTimeout(tapOpenTimerRef.current); }, []);
  function onWordTap(s: number, a: number, w: number) {
    if (tapOpenTimerRef.current) clearTimeout(tapOpenTimerRef.current);
    tapOpenTimerRef.current = setTimeout(() => {
      tapOpenTimerRef.current = null;
      onWordTapNow(s, a, w);
    }, 280);
  }

  function markManual(s: number, a: number, w: number) {
    if (tapOpenTimerRef.current) { clearTimeout(tapOpenTimerRef.current); tapOpenTimerRef.current = null; }
    const key = `${s}:${a}:${w}`;
    const existing = confirmed.get(key);
    if (existing) { void deleteMistake(existing); return; }
    const kind = suspects.get(key);
    if (kind) { void confirmSpot({ s, a, w, kind }); return; }
    const m: Omit<Mistake, "id"> = { surah: s, ayah: a, word: w, kind: "manual", confirmedAt: nowMs() };
    void saveMistake(m).catch(() => {});
    sessionConfirmRef.current.add(key);
    setConfirmed((prev) => new Map(prev).set(key, { ...m }));
    sessionFlagsRef.current.add(key);
    checkDay();
  }

  // ── Page swipe (mushaf turns right→left: swipe left = next page) ──
  function onPointerDown(e: React.PointerEvent) {
    dragRef.current = { x0: e.clientX, y0: e.clientY, active: true, axis: null };
    setSnapping(false);
    // NO pointer capture here — capturing on down retargets the click to the
    // card, so onClick on a word button (mistake/look-alike mark) never fires
    // under a mouse. Capture lazily below, once the gesture commits to a
    // horizontal drag.
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x0;
    const dy = e.clientY - dragRef.current.y0;
    // Axis-lock: once the gesture reads vertical it's a scroll attempt, not a
    // page turn — release instead of dragging the page sideways a few px.
    if (dragRef.current.axis === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      dragRef.current.axis = Math.abs(dy) > Math.abs(dx) * 1.2 ? "v" : "h";
      if (dragRef.current.axis === "h") {
        // Capture so a finger drifting off the card mid-swipe still finishes
        // the gesture — without it the pointerup lands elsewhere and the
        // drag hangs. Safe now: a real drag, not a click.
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already released */ }
      }
    }
    if (dragRef.current.axis === "v") return;
    dragXRef.current = dx;
    setDragX(dx);
  }
  function onPointerUp() {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    const dx = dragXRef.current; // state can lag the final pointermove batch
    setDragX(0);
    // RTL book physics: in a mushaf the unread pages stack on the LEFT —
    // you turn forward by pulling right→left is WRONG; the leaf flips
    // left→right, so a RIGHT swipe advances the page.
    if (dx > 60 && page < PAGE_COUNT) commitTurn(-1);
    else if (dx < -60 && page > 1) commitTurn(1);
    else setSnapping(true); // snap back to centre
  }

  function commitTurn(dir: 1 | -1) {
    setTurn(dir);
    // transitionend isn't guaranteed (hidden tab, interrupted render) —
    // commit on a timeout too so a turn can never stick mid-flight.
    if (turnTimer.current) clearTimeout(turnTimer.current);
    turnTimer.current = setTimeout(() => {
      setPage((p) => Math.min(PAGE_COUNT, Math.max(1, p - dir)));
      setTurn(0);
      setSnapping(false);
    }, 380);
  }

  function onStripTransitionEnd(e: React.TransitionEvent) {
    // transitionend bubbles — word-color transitions inside the strip would
    // commit the page turn early. Only the strip's own transform counts.
    if (e.target !== e.currentTarget || e.propertyName !== "transform") return;
    if (turn !== 0) {
      if (turnTimer.current) clearTimeout(turnTimer.current);
      setPage((p) => Math.min(PAGE_COUNT, Math.max(1, p - turn)));
      setTurn(0);
    }
    setSnapping(false);
  }

  const listening = listen !== "idle";

  const hintCountRef = useRef<{ ayah: string; n: number }>({ ayah: "", n: 0 });
  const wordTapRef = useRef(onWordTap);
  const markManualRef = useRef(markManual);
  useEffect(() => {
    wordTapRef.current = onWordTap;
    markManualRef.current = markManual;
  });
  const onWordTapMemo = useCallback((s: number, a: number, w: number) => wordTapRef.current(s, a, w), []);
  const onMarkManualMemo = useCallback((s: number, a: number, w: number) => markManualRef.current(s, a, w), []);
  const onRetryPage = useCallback((p: number) => {
    setFailedPages((prev) => { const n = new Set(prev); n.delete(p); return n; });
    setPages((prev) => { const n = new Map(prev); n.delete(p); return n; });
  }, []);
  const locPage = loc && ayahPages ? ayahPages[loc.surah]?.[loc.ayah] : null;
  const cursorForPage = (p: number): PageCursor => (
    loc && (locPage == null ? p === page : locPage === p)
      ? { s: loc.surah, a: loc.ayah, w: wordIdx }
      : null
  );

  function paintLiveWord(s: number, a: number, w: number) {
    queuedPaintRef.current = { s, a, w };
    if (paintFrameRef.current !== null) return;
    paintFrameRef.current = requestAnimationFrame(() => {
      paintFrameRef.current = null;
      const next = queuedPaintRef.current;
      if (!next) return;
      const previous = liveWordNodeRef.current;
      const previousLoc = previous?.dataset.loc?.split(":").map(Number);
      const sameAyah = previousLoc?.[0] === next.s && previousLoc?.[1] === next.a;
      if (previous) {
        previous.classList.remove("qt-live-word");
        if (sameAyah) previous.classList.add("qt-heard-word");
      }
      if (!sameAyah) {
        document.querySelectorAll<HTMLElement>("[data-qt-cur] .qt-heard-word")
          .forEach((node) => node.classList.remove("qt-heard-word"));
      }
      const nodes = document.querySelectorAll<HTMLElement>("[data-qt-cur] [data-loc]");
      liveWordNodeRef.current = null;
      nodes.forEach((node) => {
        const [ns, na, nw] = (node.dataset.loc || "").split(":").map(Number);
        if (ns === next.s && na === next.a && nw === next.w) {
          node.classList.add("qt-live-word");
          liveWordNodeRef.current = node;
        }
      });
    });
  }

  // Word events arrive much faster than the mushaf needs to re-render. Paint
  // the active/previous words on existing spans so recognition stays smooth
  // on phones; React still owns ayah/page changes and all durable state.
  useEffect(() => {
    if (loc && wordIdx != null) paintLiveWord(loc.surah, loc.ayah, wordIdx);
  }, [loc, wordIdx]);

  function peek() {
    // Escalating hint, per ayah: 1st press shows the next word, 2nd the next
    // two, 3rd the next three, 4th the rest of the ayah. Revealed words are
    // logged as peeks — weak spots worth reviewing later.
    if (!loc) return;
    // The ayah's page, not the visible page — a hold-pinned display or a
    // page still catching up must not make peek silently no-op (or reveal
    // nothing while spending the hint level).
    const locPage = ayahPagesRef.current?.[loc.surah]?.[loc.ayah] ?? pageRef.current;
    const data = pages.get(locPage);
    if (!data) return;
    const ayahKey = `${loc.surah}:${loc.ayah}`;
    if (hintCountRef.current.ayah !== ayahKey) hintCountRef.current = { ayah: ayahKey, n: 0 };
    const n = hintCountRef.current.n + 1;
    const want = n >= 4 ? Infinity : n;
    const batch: number[] = [];
    for (const line of data.lines) {
      for (const w of line.words ?? []) {
        const [s, a, wiN] = w.location.split(":").map(Number);
        if (s !== loc.surah || a !== loc.ayah) continue;
        const key = `${s}:${a}:${wiN}`;
        const heardWord = wordIdxRef.current ?? wordIdx;
        const heard = heardWord !== null && wiN <= heardWord;
        if (!heard && !revealed.has(key) && batch.length < want) batch.push(wiN);
      }
    }
    if (!batch.length) return;
    hintCountRef.current.n = n; // only spend a level when words actually reveal
    setRevealed((prev) => {
      const next = new Set(prev);
      for (const wiN of batch) next.add(`${loc.surah}:${loc.ayah}:${wiN}`);
      return next;
    });
    for (const wiN of batch)
      void saveMistake({ surah: loc.surah, ayah: loc.ayah, word: wiN, kind: "peek", confirmedAt: nowMs() }).catch(() => {});
    // Reflect in Review immediately — `confirmed` only refreshes on a sync,
    // so peeks used to be invisible until a reload or connectivity flap.
    setConfirmed((prev) => {
      const next = new Map(prev);
      for (const wiN of batch)
        next.set(`${loc.surah}:${loc.ayah}:${wiN}`, { surah: loc.surah, ayah: loc.ayah, word: wiN, kind: "peek", confirmedAt: nowMs() });
      return next;
    });
  }

  async function deleteMistake(m: Mistake) {
    // Always delete by position — rows confirmed this session carry no id,
    // so an id-only delete would clear the map and resurrect on reload.
    await removeMistakeAt(m.surah, m.ayah, m.word).catch(() => {});
    const key = `${m.surah}:${m.ayah}:${m.word}`;
    setConfirmed((prev) => { const n = new Map(prev); n.delete(key); return n; });
  }

  return (
    // Full-bleed under the bottom nav — the mushaf fills the whole screen
    // top to bottom (mobile nav is translucent over it).
    <div
      className="qt-app flex flex-col lg:h-dvh"
      style={{
        backgroundColor: "var(--color-paper)",
        height: "calc(100dvh - 49px - env(safe-area-inset-top))",
      }}
    >
      {/* Toolbar — icon-only, one row, no title */}
      <div className="qt-toolbar mx-auto flex w-full max-w-3xl items-center gap-1.5 overflow-x-auto px-3 pt-2 sm:gap-2 sm:px-6 lg:max-w-5xl" style={{ scrollbarWidth: "none" }}>
        <Link
          href="/calendar/day"
          className="flex items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
          style={{ color: "var(--color-ink-muted)", minHeight: 34, minWidth: 34 }}
          aria-label="Home"
        >
          <Home className="h-4.5 w-4.5" />
        </Link>
        {/* View mode — the mushaf book that follows you, or the listener
            figure that watches. Top-level so it never hides in settings. */}
        <div
          className="sk-segment flex items-center rounded-full border p-0.5"
          style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
          role="tablist" aria-label="View mode"
        >
          {([["mushaf", BookOpen, "Mushaf"], ["listener", User2, "Listener"]] as const).map(([m, Ic, label]) => (
            <button
              key={m}
              role="tab" aria-selected={viewMode === m} aria-label={`${label} view`}
              onClick={() => setViewMode(m)}
              className="flex items-center justify-center rounded-full transition-colors"
              style={{
                minHeight: 26, minWidth: 30,
                backgroundColor: viewMode === m ? "var(--color-paper)" : "transparent",
                color: viewMode === m ? "var(--color-ink)" : "var(--color-ink-muted)",
                boxShadow: viewMode === m ? "0 1px 3px color-mix(in oklab, var(--color-ink) 18%, transparent)" : "none",
              }}
            >
              <Ic className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
        {installed === false && (
          <button
            onClick={() => setSetupOpen(true)}
            className="relative flex items-center justify-center rounded-full font-bold transition-transform active:scale-95"
            style={{
              minHeight: 32, minWidth: 32,
              backgroundColor: "color-mix(in oklab, var(--color-warmth) 18%, transparent)",
              color: "var(--color-warmth)",
              border: "1.5px solid color-mix(in oklab, var(--color-warmth) 45%, transparent)",
              fontSize: 14,
            }}
            aria-label="Engine not downloaded — open setup"
          >
            !
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "var(--color-warmth)" }} />
          </button>
        )}
        {/* Jump bar removed — the surah/juz picker (rightmost chip) covers
            navigation without the text box compressing the mushaf. */}
        <div className="flex-1" />
        <button
          onClick={() => setReviewOpen(true)}
          className="relative flex items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
          style={{ color: "var(--color-ink-muted)", minHeight: 34, minWidth: 34 }}
          aria-label="Review mistakes"
        >
          <ListChecks className="h-4.5 w-4.5" />
          {confirmed.size > 0 && (
            <span
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold"
              style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}
            >
              {confirmed.size}
            </span>
          )}
        </button>
        <button
          onClick={() => setBookmarksOpen(true)}
          className="relative flex items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
          style={{ color: "var(--color-ink-muted)", minHeight: 34, minWidth: 34 }}
          aria-label="My bookmarks"
        >
          <Bookmark className="h-4.5 w-4.5" />
          {bookmarks.length > 0 && (
            <span
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-bold"
              style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
            >
              {bookmarks.length}
            </span>
          )}
        </button>
        {!online && (
          <span
            className="flex items-center gap-1.5 px-1 text-[9px] font-semibold"
            style={{ color: "var(--color-warmth)" }}
            title="Offline — recitation works fully; mistakes sync when you're back"
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--color-warmth)" }} aria-hidden />
            Offline
          </span>
        )}
        <button
          onClick={() => setPlanOpen(true)}
          className="flex items-center justify-center rounded-full transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
          style={{ color: "var(--color-ink-muted)", minHeight: 34, minWidth: 34 }}
          aria-label="Settings"
        >
          <Settings className="h-4.5 w-4.5" />
        </button>
        <button
          onClick={() => {
            setPickerOpen(true);
            if (!surahMeta) fetchSurahMeta();
          }}
          className="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
          aria-label="Open surah and juz picker"
        >
          {page} / {PAGE_COUNT}
        </button>
      </div>

      {/* Goal progress chip — only while a plan is active */}
      {plan && spanSnap.length > 0 && (
        <div className="mx-auto mt-1.5 flex w-full max-w-3xl items-center gap-2 px-3 sm:px-6 lg:max-w-5xl">
          <button
            onClick={() => setPlanOpen(true)}
            className="ml-auto flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
            aria-label="Goal settings"
          >
            <span className="shrink-0">{dayDone ? "✓ Today" : "Today"}</span>
            {!dayDone && (
              <span className="flex min-w-0 items-center gap-1.5" style={{ color: "var(--color-ink-muted)" }}>
                <span className="truncate text-[9px] tabular-nums">
                  {spanText} {Math.round((coveredInSpan(spanSnap, covSnap) / spanSnap.length) * 100)}%
                </span>
                <span className="h-1 w-10 shrink-0 overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }}>
                  <span
                    className="block h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${Math.round((coveredInSpan(spanSnap, covSnap) / spanSnap.length) * 100)}%`,
                      backgroundColor: "var(--color-accent)",
                    }}
                  />
                </span>
              </span>
            )}
          </button>
        </div>
      )}

      {/* Jump toast — full-width off-track alert; stays until you act.
          In hold mode X hides it but the pin survives (the bookmark). */}
      {jump && (
        <div className="fixed inset-x-3 top-16 z-40">
          <div
            className="qt-banner w-full rounded-2xl border p-3 shadow-lg"
            style={{ borderColor: "color-mix(in oklab, var(--color-warmth) 50%, transparent)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.18s ease-out" }}
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold" style={{ color: "var(--color-warmth)" }}>
                  You moved to {surahName(jump.to.s)} {jump.to.s}:{jump.to.a}
                </p>
                <p className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                  {anchorMode === "hold" ? "Pinned at " : "Expected "}
                  {surahName(jump.expected.s)} {jump.expected.s}:{jump.expected.a}
                  {anchorMode === "hold" ? " — underlined on the page" : ""}
                </p>
              </div>
              <button onClick={silenceJump} className="shrink-0 p-1" aria-label="Dismiss jump alert">
                <X className="h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
              </button>
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <button
                onClick={() => { anchorRef.current = jump.to; qtPost({ type: "reanchor", s: jump.to.s, a: jump.to.a, w: 0 }); dismissJump(); }}
                className="flex-1 rounded-full px-2 py-1.5 text-xs font-bold"
                style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
                title="Accept the new location as your expected track"
              >
                Continue here
              </button>
              <button
                onClick={() => { goToAyah(jump.expected.s, jump.expected.a); silenceJump(); }}
                className="rounded-full border px-2.5 py-1 text-[10px] font-semibold"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                title="Take me back to the pinned ayah"
              >
                Go to pin
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col overflow-hidden px-3 sm:px-6 lg:max-w-5xl">
        {/* Engine not installed — the page still browses; recite needs setup */}
        {installed === false && (
          <button
            onClick={() => setSetupOpen(true)}
            className="qt-pill qt-pill-warn mt-2 flex w-full items-center gap-2.5 rounded-2xl border px-3.5 py-2 text-left transition-colors"
            style={{ borderColor: "color-mix(in oklab, var(--color-warmth) 35%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-warmth) 8%, transparent)" }}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                Recitation engine not downloaded
              </span>
              <span className="block text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                Tap to set up — Lite ~{TIER_INFO.lite.mb}MB or Full ~{TIER_INFO.full.mb}MB, once, fully offline after.
              </span>
            </span>
          </button>
        )}

        {/* Live status */}
        {listening && (
          <div
            className="qt-pill qt-status mt-2 flex items-center gap-2.5 rounded-full border px-3.5 py-1.5"
            style={{ borderColor: "var(--color-accent-faint)", backgroundColor: "var(--color-paper-2)" }}
          >
            <span className="flex h-3.5 items-end gap-[2px]">
              {[0.35, 0.6, 1, 0.8, 0.5, 0.9, 0.4].map((f, i) => (
                <span
                  key={i}
                  className="w-[3px] rounded-full transition-[height] duration-100"
                  style={{
                    height: `${Math.max(15, level * f * 100)}%`,
                    backgroundColor: level > 0.03 ? "var(--color-accent)" : "var(--color-ink-muted)",
                  }}
                />
              ))}
            </span>
            <p className="truncate text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
              {status ?? "Listening…"}
            </p>
            {loc && (
              <p
                key={lockFx?.n ?? "loc"}
                className="ml-auto shrink-0 text-[11px] font-semibold tabular-nums"
                style={{
                  color: "var(--color-ink-muted)",
                  fontFamily: "var(--font-arabic, serif)",
                  ...(lockFx ? { animation: "qt-lock-in 0.55s cubic-bezier(.22,1,.36,1) both" } : {}),
                }}
              >
                {(() => {
                  const meta = surahMeta?.find((m) => m.s === loc.surah);
                  return `${meta?.name ?? `سورة ${loc.surah}`}${meta?.en ? ` · ${meta.en}` : ""}`;
                })()}
                <span className="font-sans"> · p. {page}</span>
              </p>
            )}
          </div>
        )}
        {/* Resume chip — recite-resume when the engine's installed; without
            it the same chip still returns the reader to their spot. Resume
            must never be gated on the tester engine. */}
        {!listening && lastPos && (
          <div
            className="qt-pill qt-resume mt-2 flex items-center gap-2.5 rounded-full border px-3.5 py-1.5"
            style={{ borderColor: "var(--color-accent-faint)", backgroundColor: "var(--color-paper-2)" }}
          >
            <button
              onClick={() => {
                if (installed) { void resumeFromHere(); return; }
                // No engine — resume = jump the mushaf + pin the word.
                goToAyah(lastPos.s, lastPos.a);
                setPin({ s: lastPos.s, a: lastPos.a, w: Math.max(1, lastPos.w || 1) });
              }}
              className="flex min-w-0 flex-1 items-center gap-2 text-left transition-opacity [@media(hover:hover)]:hover:opacity-80"
            >
              <Play className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--color-accent)" }} />
              <p className="truncate text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                {installed ? "Continue from" : "Open at"} {surahName(lastPos.s)} {lastPos.s}:{lastPos.a}
              </p>
            </button>
            <button
              onClick={() => { saveLastPos(null); setLastPos(null); }}
              className="shrink-0 rounded-full p-1 transition-opacity [@media(hover:hover)]:hover:opacity-70"
              aria-label="Forget last position"
            >
              <X className="h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
            </button>
          </div>
        )}
        {/* Mic/engine errors — the mic-denied case opens the help sheet;
            every other failure still needs a rendered home. */}
        {micError && !micHelp && (
          <div className="qt-pill qt-pill-err mt-2 flex items-center gap-2.5 rounded-full border px-3.5 py-1.5" role="alert"
            style={{ borderColor: "color-mix(in oklab, var(--color-error) 45%, transparent)", backgroundColor: "color-mix(in oklab, var(--color-error) 6%, transparent)" }}>
            <p className="min-w-0 flex-1 truncate text-xs font-semibold" style={{ color: "var(--color-error)" }}>{micError}</p>
            {micDenied && (
              <button onClick={() => setMicHelp(true)} className="shrink-0 text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>
                Fix
              </button>
            )}
            <button onClick={() => setMicError(null)} className="shrink-0" aria-label="Dismiss">
              <X className="h-3.5 w-3.5" style={{ color: "var(--color-ink-muted)" }} />
            </button>
          </div>
        )}

        {/* Mushaf page — swipe. On desktop it becomes a centered portrait
            card at the real mushaf page ratio, with an inner double frame.
            In listener mode the whole card swaps for the watching figure. */}
        {viewMode === "listener" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <ListenerView
              loc={loc}
              wordIdx={wordIdx}
              level={level}
              alert={!!pending || (!!jump && !jump.silent)}
              pleased={pleased}
              nod={nod}
              pages={pages}
              ayahPages={ayahPages}
              suspects={suspects}
              pin={pin}
              surahName={surahName}
              listening={listen === "listening"}
            />
            <div className="qt-pagenav flex shrink-0 items-center justify-between border-t px-4 py-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
              <button type="button" onClick={() => commitTurn(-1)} disabled={page >= PAGE_COUNT || turn !== 0} className="flex min-h-10 items-center gap-1 rounded-full border px-3 text-xs font-semibold disabled:opacity-40" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
                <ChevronLeft className="h-4 w-4" /> Next
              </button>
              <span className="text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>Page {page} / {PAGE_COUNT}</span>
              <button type="button" onClick={() => commitTurn(1)} disabled={page <= 1 || turn !== 0} className="flex min-h-10 items-center gap-1 rounded-full border px-3 text-xs font-semibold disabled:opacity-40" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
                Previous <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : (
        <div
          className="qt-mushaf relative mt-2 flex min-h-0 flex-1 flex-col touch-manipulation overflow-hidden rounded-lg border"
          style={{
            // Words size off this container in BOTH axes (cqw + cqh) — see
            // the font-size rule in MushafPageView.
            containerType: "size",
            borderColor: "var(--color-paper-3)",
            backgroundColor: "var(--color-paper-2)",
            boxShadow: "inset 0 0 0 6px var(--color-paper-2), inset 0 0 0 7px var(--color-paper-3), inset 0 0 0 12px var(--color-paper-2)",
            // Long-press is allowed: verse text is selectable/copyable now.
          } as React.CSSProperties}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => {
            // Leaving the card mid-drag isn't a release — snap back, never
            // commit a turn the user didn't finish.
            if (dragRef.current.active) { dragRef.current.active = false; setDragX(0); dragXRef.current = 0; setSnapping(true); }
          }}
        >
          <div
            className="relative min-h-0 w-full flex-1"
            onTransitionEnd={onStripTransitionEnd}
            style={{
              transform: turn !== 0 ? `translateX(${-turn * 100}%)` : `translateX(${dragX}px)`,
              transition: turn !== 0 || snapping ? "transform 0.32s cubic-bezier(0.3, 0.9, 0.35, 1)" : "none",
              willChange: "transform",
            }}
          >
            {/* NEXT page waits off the LEFT edge — mushaf turns left→right,
                so a rightward drag pulls the next page in */}
            {page < PAGE_COUNT && (
              <div className="absolute inset-0 overflow-hidden" style={{ transform: "translateX(-100%)" }}>
                <MushafPageView p={page + 1} data={pages.get(page + 1)} fontReady={fonts.has(page + 1)} bsmlReady={bsmlReady} failed={failedPages.has(page + 1)} interactive={false} cursor={cursorForPage(page + 1)} suspects={suspects} confirmed={confirmed} diversions={diversions} jump={jump} pin={pin} divZones={divZones} lockFx={lockFx} memorize={memorize} covSnap={covSnap} revealed={revealed} muta={mutaFams} showMuta={showMuta} mutaTarget={mutaTarget} leftOff={leftOff} onWordTap={onWordTapMemo} onMarkManual={onMarkManualMemo} onRetry={onRetryPage} />
              </div>
            )}
            <div className="absolute inset-0 overflow-hidden" data-qt-cur><MushafPageView p={page} data={pages.get(page)} fontReady={fonts.has(page)} bsmlReady={bsmlReady} failed={failedPages.has(page)} interactive cursor={cursorForPage(page)} suspects={suspects} confirmed={confirmed} diversions={diversions} jump={jump} pin={pin} divZones={divZones} lockFx={lockFx} memorize={memorize} covSnap={covSnap} revealed={revealed} muta={mutaFams} showMuta={showMuta} mutaTarget={mutaTarget} leftOff={leftOff} onWordTap={onWordTapMemo} onMarkManual={onMarkManualMemo} onRetry={onRetryPage} /></div>
            {/* PREV page waits off the RIGHT edge — a left swipe pulls the
                page you already read back in */}
            {page > 1 && (
              <div className="absolute inset-0 overflow-hidden" style={{ transform: "translateX(100%)" }}>
                <MushafPageView p={page - 1} data={pages.get(page - 1)} fontReady={fonts.has(page - 1)} bsmlReady={bsmlReady} failed={failedPages.has(page - 1)} interactive={false} cursor={cursorForPage(page - 1)} suspects={suspects} confirmed={confirmed} diversions={diversions} jump={jump} pin={pin} divZones={divZones} lockFx={lockFx} memorize={memorize} covSnap={covSnap} revealed={revealed} muta={mutaFams} showMuta={showMuta} mutaTarget={mutaTarget} leftOff={leftOff} onWordTap={onWordTapMemo} onMarkManual={onMarkManualMemo} onRetry={onRetryPage} />
              </div>
            )}
          </div>
          {/* Visible page turns — RTL order: Next sits left (forward in a
              mushaf), Previous right. Buttons + arrow keys make paging
              reachable without a gesture. */}
          <div className="qt-pagenav flex shrink-0 items-center justify-between border-t px-4 py-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
            <button type="button" onClick={() => commitTurn(-1)} disabled={page >= PAGE_COUNT || turn !== 0} className="flex min-h-10 items-center gap-1 rounded-full border px-3 text-xs font-semibold disabled:opacity-40" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
              <ChevronLeft className="h-4 w-4" /> Next
            </button>
            <span className="text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>Page {page} / {PAGE_COUNT}</span>
            <button type="button" onClick={() => commitTurn(1)} disabled={page <= 1 || turn !== 0} className="flex min-h-10 items-center gap-1 rounded-full border px-3 text-xs font-semibold disabled:opacity-40" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
              Previous <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
        )}
      </div>

      {/* Mistake confirm bar */}
      {planOpen && (
        <PlanSheet
          plan={plan}
          engine={installed ? (
            <div className="mt-3 rounded-2xl border px-3 py-2.5" style={{ borderColor: "var(--color-paper-3)" }}>
              <div className="flex items-center gap-2">
                <HardDriveDownload className="h-4 w-4 shrink-0" style={{ color: "var(--color-ink-muted)" }} />
                <p className="flex-1 text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                  Recitation engine · {installedModel ? `${TIER_INFO[installedModel].label} · ~${TIER_INFO[installedModel].mb}MB` : `~${Math.round(ENGINE_ASSETS.reduce((s, a) => s + a.bytes, 0) / 1e6)}MB`}
                </p>
                <button
                  onClick={() => {
                    setStorageInfo((v) => !v);
                    navigator.storage?.estimate?.().then((e) => setStorageBytes(e.usage ?? null)).catch(() => {});
                  }}
                  className="rounded-full p-1.5 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                  style={{ color: "var(--color-ink-muted)" }}
                  aria-label="Where is the engine stored?"
                >
                  <FolderOpen className="h-4 w-4" />
                </button>
                <button
                  onClick={() => { setPlanOpen(false); void remove(); }}
                  className="rounded-full p-1.5 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                  style={{ color: "var(--color-error)" }}
                  aria-label="Remove recitation engine"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              {storageInfo && (
                <p className="mt-2 text-[11px] leading-snug" style={{ color: "var(--color-ink-muted)" }}>
                  Lives in this browser&apos;s site data — Cache Storage bucket
                  <span className="font-mono"> quran-tester-engine-v2</span>
                  {storageBytes !== null && <> — this app is currently using ~{Math.round(storageBytes / 1e6)}MB of device storage</>}.
                  It&apos;s not a filesystem folder — mobile browsers isolate site
                  storage, which is also why your storage settings don&apos;t
                  itemize it. The trash button wipes it fully (mic off,
                  worker killed, bucket + local copies deleted).
                </p>
              )}
            </div>
          ) : undefined}
          loc={loc}
          anchorMode={anchorMode}
          onAnchorMode={(m) => {
            setAnchorMode(m);
            anchorModeRef.current = m;
            // Mode swap changes the expect contract — re-post next lock.
            expectedSurahRef.current = 0;
            if (locLiveRef.current) expectSurah(locLiveRef.current.s);
            // Hold needs a visible pin the moment it's chosen — "doesn't
            // label it" was this: the bookmark only appeared after a jump.
            // Switching to hold pins where you ARE right now.
            if (m === "hold" && loc) {
              anchorRef.current = { s: loc.surah, a: loc.ayah };
              setPin(pinWord(anchorRef.current));
              setStatus(`Holding at ${surahName(loc.surah)} ${loc.surah}:${loc.ayah} — the underlined word is your pin`);
            } else if (m === "follow") {
              setPin(null);
            }
          }}
          onClose={() => setPlanOpen(false)}
          onSave={(p) => { savePlan(p); setPlan(p); setPlanOpen(false); setDayDone(isDayDone(todayKey())); }}
          showMuta={showMuta}
          onShowMuta={setShowMuta}
        />
      )}

      {pendingVisible && pending && (
        <div
          className="qt-confirm-bar fixed inset-x-0 z-40 flex justify-center px-4"
        >
          <div
            className="qt-confirm w-full max-w-sm rounded-2xl border p-4 shadow-lg"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.18s ease-out" }}
          >
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              {issueLabel(pending.kind)} — {surahName(pending.s)} {pending.s}:{pending.a}{pending.w ? `, word ${pending.w}` : ""}
            </p>
            {pending.kind === "similar_verse" && pending.altS != null && (
              <p className="mt-1.5 text-[13px]" style={{ color: "var(--color-accent)" }}>
                Sounds like {surahName(pending.altS)} {pending.altS}:{pending.altA}
                {pending.altText ? (
                  <span dir="rtl" className="mt-0.5 block font-medium" style={{ color: "var(--color-ink)" }}>
                    {pending.altText}
                  </span>
                ) : null}
              </p>
            )}
            {(pending.expected || pending.heard) && (
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px]">
                {pending.expected && (
                  <span style={{ color: "var(--color-ink)" }}>
                    Expected <span dir="rtl" className="font-medium">{pending.expected}</span>
                  </span>
                )}
                {pending.heard && (
                  <span style={{ color: "var(--color-ink-muted)" }}>
                    Heard <span className="tabular-nums">{pending.heard}</span>
                  </span>
                )}
              </div>
            )}
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              {pending.kind.startsWith("possible_") && pending.kind !== "possible_skipped_ayah"
                ? "Still listening. Closes in 10s — only confirmed mistakes are saved."
                : "Confirm to save this, or dismiss it."}
            </p>
            {/* Auto-defer countdown — the "Closes in 10s" promise made
                visible, so the card's lifetime is legible at a glance. */}
            {pending.kind.startsWith("possible_") && pending.kind !== "possible_skipped_ayah" && (
              <div className="mt-2 h-0.5 overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }}>
                <div
                  key={`${pending.s}:${pending.a}:${pending.w}`}
                  className="h-full rounded-full"
                  style={{ backgroundColor: "var(--color-warmth)", animation: "qt-confirm-shrink 10s linear forwards" }}
                />
              </div>
            )}
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => void confirmMistake()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}
              >
                <Check className="h-4 w-4" /> Mistake
              </button>
              <button
                onClick={() => void dismissMistake()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-full border px-4 py-2 text-sm font-semibold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
              >
                <X className="h-4 w-4" /> Not a mistake
              </button>
            </div>
          </div>
        </div>
      )}

      {/* End-of-session stats — what you read, how long, flags caught.
          "Review flags" opens the verify sheet underneath it. */}
      {statsSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setStatsSheet(null)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Session stats"
            className="qt-sheet w-full max-w-sm rounded-t-3xl border p-6 sm:rounded-3xl"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full sm:hidden" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>
              Session
            </p>
            <div className="mt-3 flex items-baseline gap-8">
              <div>
                <p className="text-3xl font-semibold tracking-tight tabular-nums" style={{ color: "var(--color-ink)" }}>
                  {statsSheet.ayahs}
                </p>
                <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  āyah{statsSheet.ayahs === 1 ? "" : "s"} heard
                </p>
              </div>
              <div>
                <p className="text-3xl font-semibold tracking-tight tabular-nums" style={{ color: "var(--color-ink)" }}>
                  {statsSheet.seconds >= 60 ? `${Math.floor(statsSheet.seconds / 60)}m ${statsSheet.seconds % 60}s` : `${statsSheet.seconds}s`}
                </p>
                <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  reciting
                </p>
              </div>
              <div>
                <p className="text-3xl font-semibold tracking-tight tabular-nums" style={{ color: statsSheet.flags ? "var(--color-warmth)" : "var(--color-ink)" }}>
                  {statsSheet.flags}
                </p>
                <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  flag{statsSheet.flags === 1 ? "" : "s"} caught
                </p>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              {statsSheet.flags > 0 ? (
                <button
                  onClick={() => { setStatsSheet(null); setVerifyOpen(true); }}
                  className="flex-1 rounded-full px-4 py-2.5 text-sm font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                >
                  Review flags
                </button>
              ) : null}
              <button
                onClick={() => setStatsSheet(null)}
                className={`rounded-full px-4 py-2.5 text-sm font-semibold transition-opacity [@media(hover:hover)]:hover:opacity-80 ${statsSheet.flags ? "border" : "flex-1"}`}
                style={statsSheet.flags ? { borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" } : { backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Verify sheet — every open flag this session, grouped into single
          mistakes where marked words sit adjacent. Confirm = red, dismiss
          = gone; either way the flag resolves. */}
      {verifyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setVerifyOpen(false)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Verify flags"
            className="qt-sheet max-h-[70dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <h2 className="text-base font-bold" style={{ color: "var(--color-ink)" }}>Verify flags</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              Adjacent flagged words show as one mistake. Confirm what was really wrong — the rest dismisses.
            </p>
            {suspects.size === 0 ? (
              <p className="mt-6 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
                All clear — nothing left to verify.
              </p>
            ) : (
              <div className="mt-3">
                {groupRuns([...suspects.entries()].map(([key, kind]) => {
                  const [s, a, w] = key.split(":").map(Number);
                  return { s, a, w, kind };
                })).map((run) => {
                  const { s, a } = run;
                  return (
                    <div
                      key={`${s}:${a}:${run.items[0].w}-${run.items[run.items.length - 1].w}:${run.kind}`}
                      className="flex items-center gap-3 border-b py-2.5 last:border-b-0"
                      style={{ borderColor: "var(--color-paper-3)" }}
                    >
                      <button
                        onClick={() => { goToAyah(s, a); setVerifyOpen(false); }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                          {surahName(s)} {s}:{a} · {runLabel(run.items)}
                        </p>
                        <p className="text-[11px]" style={{ color: "var(--color-warmth)" }}>{issueLabel(run.kind)}</p>
                      </button>
                      <button
                        onClick={() => { for (const it of run.items) void confirmSpot({ s: it.s, a: it.a, w: it.w, kind: it.kind }); }}
                        className="flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                        style={{ backgroundColor: "var(--color-error)", color: "var(--color-paper)" }}
                        aria-label={`Confirm mistake at ${s}:${a} ${runLabel(run.items)}`}
                      >
                        <Check className="h-3 w-3" /> Confirm
                      </button>
                      <button
                        onClick={() => { for (const it of run.items) void dismissSpot({ s: it.s, a: it.a, w: it.w }); }}
                        className="rounded-full p-1.5 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                        style={{ color: "var(--color-ink-muted)" }}
                        aria-label={`Dismiss flag at ${s}:${a} ${runLabel(run.items)}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            {/* No "confirm all" — rubber-stamping engine guesses defeats the
                point of verification. Each flag gets its own decision. */}
          </div>
        </div>
      )}

      {/* Engine setup modal */}
      {setupOpen && installed === false && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-5"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 50%, transparent)" }}
          onClick={() => !dl && setSetupOpen(false)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Download the recitation engine"
            className="qt-sheet w-full max-w-sm rounded-3xl border p-6"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: "var(--color-accent)" }}>
                One-time setup
              </p>
              {!dl && (
                <button
                  onClick={() => setSetupOpen(false)}
                  className="rounded-full p-1 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                  style={{ color: "var(--color-ink-muted)" }}
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="mt-1 text-lg font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
              Download the recitation engine
            </p>
            <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Downloaded once. Your voice is processed entirely on this
              device — audio never leaves your phone, works fully offline.
            </p>
            {dl ? null : (
              <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Engine size">
                {(Object.keys(TIER_INFO) as EngineTier[]).map((t) => {
                  const info = TIER_INFO[t];
                  const on = dlTier === t;
                  return (
                    <button
                      key={t}
                      role="radio"
                      aria-checked={on}
                      onClick={() => setDlTier(t)}
                      className="rounded-2xl border px-3 py-2.5 text-left transition-colors"
                      style={{
                        borderColor: on ? "var(--color-accent)" : "var(--color-paper-3)",
                        borderWidth: on ? 2 : 1,
                        backgroundColor: on ? "color-mix(in oklab, var(--color-accent) 7%, var(--color-paper))" : "var(--color-paper)",
                      }}
                    >
                      <span className="block text-sm font-bold" style={{ color: "var(--color-ink)" }}>
                        {info.label} <span className="font-semibold tabular-nums" style={{ color: "var(--color-ink-muted)" }}>~{info.mb}MB</span>
                      </span>
                      <span className="mt-0.5 block text-[10px] leading-snug" style={{ color: "var(--color-ink-muted)" }}>{info.blurb}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {dl ? (
              <div className="mt-5">
                <div className="h-2 overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }}>
                  <div
                    className="h-full rounded-full transition-[width] duration-200"
                    style={{ width: `${pct(dl)}%`, backgroundColor: "var(--color-accent)" }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] font-medium tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                  {(dl.done / 1e6).toFixed(1)} / {(dl.total / 1e6).toFixed(0)} MB — {pct(dl)}%
                </p>
              </div>
            ) : (
              <button
                onClick={() => void install()}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                <Download className="h-4 w-4" /> Download {TIER_INFO[dlTier].label} · ~{TIER_INFO[dlTier].mb}MB
              </button>
            )}
            {dlError && (
              <p className="mt-3 text-xs font-medium" style={{ color: "var(--color-error)" }}>{dlError}</p>
            )}
            <p className="mt-4 text-[10px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Automatic recitation feedback can be wrong — it never replaces a
              qualified teacher. Confirmed mistakes only are saved, and only on
              this device.
            </p>
          </div>
        </div>
      )}

      {/* Surah / Juz picker */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setPickerOpen(false)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Surah and juz picker"
            className="qt-sheet flex max-h-[70dvh] w-full max-w-lg flex-col rounded-t-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            {/* Surah / Juz toggle */}
            <div
              className="sk-segment mx-auto flex rounded-full border p-1"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}
            >
              {(["surah", "juz"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setPickerMode(m)}
                  className="rounded-full px-6 py-1.5 text-xs font-bold capitalize transition-colors"
                  style={
                    pickerMode === m
                      ? { backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }
                      : { color: "var(--color-ink-muted)" }
                  }
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
              {pickerMode === "surah" ? (
                surahMeta ? (
                  surahMeta.map((s) => (
                    <button
                      key={s.s}
                      onClick={() => { setPage(s.page); setPickerOpen(false); }}
                      className="flex w-full items-center gap-3 border-b px-2 py-2.5 text-left transition-colors last:border-b-0 [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                      style={{ borderColor: "var(--color-paper-3)" }}
                    >
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold tabular-nums"
                        style={{ backgroundColor: "var(--color-paper-2)", color: "var(--color-ink-muted)" }}
                      >
                        {s.s}
                      </span>
                      <span className="flex-1 text-base font-semibold" style={{ color: "var(--color-ink)", fontFamily: "var(--font-arabic, serif)" }}>
                        {s.name}
                      </span>
                      {s.en && <span className="shrink-0 text-[11px]" style={{ color: "var(--color-ink-soft)" }}>{s.en}</span>}
                      <span className="text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>p. {s.page}</span>
                    </button>
                  ))
                ) : surahMetaErr ? (
                  <div className="py-8 text-center">
                    <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>Couldn&rsquo;t load the surah list.</p>
                    <button onClick={fetchSurahMeta} className="mt-2 text-xs font-semibold" style={{ color: "var(--color-accent)" }}>Try again</button>
                  </div>
                ) : (
                  <p className="py-8 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading…</p>
                )
              ) : (
                <div className="grid grid-cols-5 gap-2 pb-2 pt-1">
                  {JUZ_PAGES.map((p, i) => (
                    <button
                      key={p}
                      onClick={() => { setPage(p); setPickerOpen(false); }}
                      className="rounded-2xl border py-3 text-center transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                      style={{ borderColor: "var(--color-paper-3)" }}
                    >
                      <span className="block text-sm font-bold tabular-nums" style={{ color: "var(--color-ink)" }}>{i + 1}</span>
                      <span className="block text-[9px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>p. {p}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mic help modal */}
      {micHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-5"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 50%, transparent)" }}
          onClick={() => setMicHelp(false)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Microphone access"
            className="qt-sheet w-full max-w-sm rounded-3xl border p-6"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-full"
                style={{ backgroundColor: "color-mix(in oklab, var(--color-error) 12%, transparent)", color: "var(--color-error)" }}
              >
                <MicOff className="h-5 w-5" />
              </div>
              <button
                onClick={() => setMicHelp(false)}
                className="rounded-full p-1 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                style={{ color: "var(--color-ink-muted)" }}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-lg font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
              {micError ?? "Microphone access is blocked"}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Quran Tester only listens while you recite — audio never leaves
              this device. To allow it:
            </p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              <li>Tap the lock/site icon in your browser&rsquo;s address bar.</li>
              <li>Set <strong>Microphone</strong> to <strong>Allow</strong>.</li>
              <li>Come back and try again.</li>
            </ol>
            <button
              onClick={() => { setMicHelp(false); void startRecite(); }}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              <Mic className="h-4 w-4" /> Try again
            </button>
          </div>
        </div>
      )}

      {/* Mistake review sheet */}
      {reviewOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setReviewOpen(false)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Review mistakes"
            className="qt-sheet max-h-[70dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <h2 className="text-base font-bold" style={{ color: "var(--color-ink)" }}>Review</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              Confirmed mistakes and peeked words — your weak spots.
            </p>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              Tap a surah to expand its āyāt · tap an āyah for its flags ·
              double-tap an āyah row to clear it · double-tap a word on the page to mark/unmark it.
            </p>
            {confirmed.size === 0 ? (
              <p className="mt-6 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
                Nothing yet. Recite — mistakes you confirm land here.
              </p>
            ) : (
              <div className="mt-3">
                {(() => {
                  // Surah → āyah → words: a flat list of "Al-Baqarah 2:24"
                  // rows gets long fast; one expandable row per surah keeps
                  // the sheet short and answers "where do I keep slipping".
                  const byAyah = new Map<string, { s: number; a: number; items: { w: number; kind: string; m: Mistake }[] }>();
                  for (const m of confirmed.values()) {
                    const gk = `${m.surah}:${m.ayah}`;
                    const g = byAyah.get(gk) ?? { s: m.surah, a: m.ayah, items: [] };
                    g.items.push({ w: m.word, kind: m.kind, m });
                    byAyah.set(gk, g);
                  }
                  const bySurah = new Map<number, typeof byAyah extends Map<string, infer G> ? G[] : never>();
                  for (const g of byAyah.values()) {
                    const list = bySurah.get(g.s) ?? [];
                    list.push(g);
                    bySurah.set(g.s, list);
                  }
                  const surahs = [...bySurah.entries()]
                    .map(([s, gs]) => ({ s, gs: gs.sort((x, y) => x.a - y.a), n: gs.reduce((acc, g) => acc + g.items.length, 0) }))
                    .sort((x, y) => y.n - x.n || x.s - y.s);
                  return surahs.map(({ s, gs, n }) => (
                    <div key={s}>
                      <button
                        onClick={() => setReviewSurah((cur) => (cur === s ? null : s))}
                        className="flex w-full items-baseline justify-between gap-2 border-b py-3 text-left"
                        style={{ borderColor: "var(--color-paper-3)" }}
                        aria-expanded={reviewSurah === s}
                      >
                        <span className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
                          {s}. {surahName(s)}
                        </span>
                        <span className="text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                          {n} mark{n === 1 ? "" : "s"} · {gs.length} āyah{gs.length === 1 ? "" : "s"} {reviewSurah === s ? "▲" : "▼"}
                        </span>
                      </button>
                      {reviewSurah === s && (
                        <div className="border-b pl-3" style={{ borderColor: "var(--color-paper-3)" }}>
                          {gs.map((g) => (
                            <ReviewAyahRow
                              key={`${g.s}:${g.a}`}
                              s={g.s} a={g.a} items={g.items}
                              surahName={surahName}
                              loadWords={ayahWords}
                              onOpen={() => setReviewSel({ s: g.s, a: g.a })}
                              onClear={() => { for (const it of g.items) void deleteMistake(it.m); }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ));
                })()}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mistake card — the tapped row expands here: the āyah with each flag
          painted on the word it belongs to, plus the look-alike twin when
          the engine named one. "Open on page" lands you on the mushaf;
          "Clear" removes that āyah's marks. */}
      {reviewSel && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setReviewSel(null)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Mistake details"
            className="qt-sheet w-full max-w-lg rounded-t-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.18s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-bold" style={{ color: "var(--color-ink)" }}>
                {surahName(reviewSel.s)} {reviewSel.s}:{reviewSel.a}
              </p>
              <button onClick={() => setReviewSel(null)} className="p-1" aria-label="Close">
                <X className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
              </button>
            </div>
            <MistakeAyahDetail
              s={reviewSel.s} a={reviewSel.a}
              flags={[...confirmed.values()].filter((m) => m.surah === reviewSel.s && m.ayah === reviewSel.a).map((m) => ({ w: m.word, kind: m.kind }))}
              loadWords={ayahWords}
              altInfo={[...confirmed.values()].filter((m) => m.surah === reviewSel.s && m.ayah === reviewSel.a)
                .map((m) => suspectAltRef.current.get(`${m.surah}:${m.ayah}:${m.word}`))
                .find((x) => x != null) ?? divZones.get(`${reviewSel.s}:${reviewSel.a}`)}
              surahName={surahName}
            />
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => { goToAyah(reviewSel.s, reviewSel.a); setReviewSel(null); setReviewOpen(false); }}
                className="flex-1 rounded-xl py-2.5 text-sm font-semibold text-white"
                style={{ backgroundColor: "var(--color-accent)" }}
              >
                Open on page
              </button>
              <button
                onClick={() => {
                  for (const m of [...confirmed.values()].filter((x) => x.surah === reviewSel.s && x.ayah === reviewSel.a)) void deleteMistake(m);
                  setReviewSel(null);
                }}
                className="rounded-xl border px-4 py-2.5 text-sm font-semibold"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-error)" }}
              >
                Clear
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Look-alike sheet — every twin of the tapped āyah: the shared
          fragment, then one row per twin with its divergent tail so you see
          whether it keeps the same ending or breaks away. */}
      {mutaPop && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setMutaPop(null)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Look-alike verses"
            className="qt-sheet max-h-[70dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <h2 className="text-base font-bold" style={{ color: "var(--color-ink)" }}>
              Look-alikes of {surahName(mutaPop.s)} {mutaPop.s}:{mutaPop.a}
            </h2>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              This wording shows up elsewhere — tap a twin to open it on the page.
            </p>
            <div className="mt-3 space-y-4">
              {(mutaFams.get(`${mutaPop.s}:${mutaPop.a}`) ?? []).slice(mutaPop.fi, mutaPop.fi + 1).map((fam, fi) => (
                <div key={fi}>
                  <p dir="rtl" className="text-[1.05rem] leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-accent)" }}>
                    {fam.frag}
                    {(() => {
                      const here = fam.instances.find((i) => i.s === mutaPop.s && i.a === mutaPop.a);
                      const tail = here ? tailOf(here) : "—end of the ayah—";
                      // The shared run ends the ayah — show where the next
                      // ayah picks up so the continuation is still visible.
                      if (tail === "—end of the ayah—") {
                        const nxt = ayahText.get(`${mutaPop.s}:${mutaPop.a + 1}`)?.split(/\s+/).slice(0, 5).join(" ");
                        return nxt ? <span style={{ color: "var(--color-ink-muted)" }}> … {nxt}</span> : null;
                      }
                      return <span style={{ color: "var(--color-ink-muted)" }}> {tail}</span>;
                    })()}
                  </p>
                  <div className="mt-1.5 border-t" style={{ borderColor: "var(--color-paper-3)" }}>
                    {fam.instances
                      .filter((inst) => !(inst.s === mutaPop.s && inst.a === mutaPop.a))
                      .map((inst) => {
                        const tail = tailOf(inst);
                        const sameEnding = tail === "—end of the ayah—";
                        // Just the start of how it continues — press for the
                        // full context in the peek sheet. Runs past the
                        // ayah's end borrow the next ayah's opening words.
                        const start = (sameEnding
                          ? ayahText.get(`${inst.s}:${inst.a + 1}`)?.split(/\s+/).slice(0, 5).join(" ")
                          : tail.split(/\s+/).slice(0, 6).join(" ")) ?? "";
                        return (
                          <button
                            key={`${inst.s}:${inst.a}`}
                            onClick={() => setMutaPeek({ s: inst.s, a: inst.a })}
                            className="block w-full border-b py-2.5 text-left last:border-b-0"
                            style={{ borderColor: "var(--color-paper-3)" }}
                          >
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                                {surahName(inst.s)} {inst.s}:{inst.a}
                              </span>
                              <span className="text-[10px]" style={{ color: sameEnding ? "var(--color-accent)" : "var(--color-ink-muted)" }}>
                                {sameEnding ? "same ending" : "different ending"}
                              </span>
                            </span>
                            {start && (
                              <span dir="rtl" className="mt-0.5 block text-sm" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink-muted)" }}>
                                …{start}…
                              </span>
                            )}
                          </button>
                        );
                      })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Twin peek — where that look-alike lives, with context, before
          you jump. One ayah before, two after; page + surah on top, then a
          Go-here button that paints the target ayah on the mushaf. */}
      {mutaPeek && (() => {
        const inst = (mutaFams.get(`${mutaPop?.s}:${mutaPop?.a}`) ?? [])[mutaPop?.fi ?? 0]
          ?.instances.find((i) => i.s === mutaPeek.s && i.a === mutaPeek.a);
        const words = (inst?.ar ?? ayahText.get(`${mutaPeek.s}:${mutaPeek.a}`) ?? "").split(/\s+/).filter(Boolean);
        const peekPage = ayahPages?.[mutaPeek.s]?.[mutaPeek.a] ?? null;
        const ctx = [mutaPeek.a - 1, mutaPeek.a + 1, mutaPeek.a + 2].map((a) => ({ a, t: ayahText.get(`${mutaPeek.s}:${a}`) }));
        return (
          <div
            className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center"
            style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 55%, transparent)" }}
            onClick={() => setMutaPeek(null)}
          >
            <div
              role="dialog" aria-modal="true" aria-label="Look-alike location"
              className="qt-sheet max-h-[75dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border p-5 sm:rounded-3xl"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full sm:hidden" style={{ backgroundColor: "var(--color-paper-3)" }} />
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold" style={{ color: "var(--color-ink)" }}>
                    {surahName(mutaPeek.s)} {mutaPeek.s}:{mutaPeek.a}
                  </h2>
                  <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    {peekPage ? `Page ${peekPage} · ` : ""}This is the mutashabih
                  </p>
                </div>
                <button onClick={() => setMutaPeek(null)} className="shrink-0 rounded-full p-1.5" aria-label="Close" style={{ color: "var(--color-ink-muted)" }}>
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Context: one ayah before, the twin (fragment painted dark),
                  two after — like opening the real page halfway. */}
              <div dir="rtl" className="mt-4 space-y-3 rounded-2xl border p-4" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                {ctx[0]?.t && (
                  <p className="text-sm leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink-muted)" }}>
                    <span className="text-[10px] font-bold" dir="ltr" style={{ fontFamily: "inherit", color: "var(--color-ink-muted)" }}>{mutaPeek.a - 1} </span>
                    {ctx[0].t}
                  </p>
                )}
                <p className="rounded-lg px-2 py-1.5 text-base leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink)", backgroundColor: "var(--color-sky-faint)" }}>
                  <span className="text-[10px] font-bold" dir="ltr" style={{ fontFamily: "inherit", color: "var(--color-sky)" }}>{mutaPeek.a} </span>
                  {words.map((w, wi) => (
                    <span key={wi} style={inst && wi >= inst.i0 && wi < inst.i1
                      ? { backgroundColor: "color-mix(in oklab, var(--color-sky) 40%, transparent)", borderRadius: 4, paddingInline: 2 }
                      : undefined}>
                      {w}{" "}
                    </span>
                  ))}
                </p>
                {[ctx[1], ctx[2]].filter(Boolean).map((c) => (
                  <p key={c!.a} className="text-sm leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink-muted)" }}>
                    <span className="text-[10px] font-bold" dir="ltr" style={{ fontFamily: "inherit", color: "var(--color-ink-muted)" }}>{c!.a} </span>
                    {c!.t}
                  </p>
                ))}
                {!ctx.some(Boolean) && !words.length && (
                  <p className="text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading context…</p>
                )}
              </div>

              <button
                onClick={() => {
                  goToAyah(mutaPeek.s, mutaPeek.a);
                  setMutaTarget({ s: mutaPeek.s, a: mutaPeek.a });
                  setMutaPeek(null);
                  setMutaPop(null);
                }}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                Go here
              </button>
            </div>
          </div>
        );
      })()}

      {/* Bookmark re-point — started reading on a marked page, stopped
          somewhere else. Ask once: move the mark or keep it. */}
      {bmPrompt && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-6"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setBmPrompt(null)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="Update bookmark"
            className="qt-sheet relative w-full max-w-sm rounded-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setBmPrompt(null)}
              className="absolute right-3 top-3 rounded-full p-1.5"
              aria-label="Keep bookmark where it is"
              style={{ color: "var(--color-ink-muted)" }}
            >
              <X className="h-4 w-4" />
            </button>
            <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: "var(--color-accent)" }}>Bookmark</p>
            <h2 className="mt-1 text-base font-bold" style={{ color: "var(--color-ink)" }}>
              Update &ldquo;{bmPrompt.label}&rdquo; to page {bmPrompt.toPage}?
            </h2>
            <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              You stopped reading on page {bmPrompt.toPage}.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => { updateBookmark(bmPrompt.id, bmPrompt.toPage); setBmPrompt(null); }}
                className="flex-1 rounded-full px-5 py-2.5 text-sm font-bold transition-opacity [@media(hover:hover)]:hover:opacity-80"
                style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
              >
                Update
              </button>
              <button
                onClick={() => setBmPrompt(null)}
                className="rounded-full border px-5 py-2.5 text-sm font-semibold"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}
              >
                Keep it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bookmarks sheet — labeled "I left off here" markers. Tap a row to
          jump to it; the refresh button re-points it at the open page. */}
      {bookmarksOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setBookmarksOpen(false)}
        >
          <div
            role="dialog" aria-modal="true" aria-label="My bookmarks"
            className="qt-sheet max-h-[70dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border p-5"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.2s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <h2 className="text-base font-bold" style={{ color: "var(--color-ink)" }}>Bookmarks</h2>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
              Labeled spots in the mushaf — &ldquo;where I left off in class&rdquo; and the like.
            </p>
            {bookmarks.length === 0 ? (
              <p className="mt-6 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
                Nothing marked yet. Turn to a page, name it below, and it stays here.
              </p>
            ) : (
              <div className="mt-3">
                {bookmarks.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center gap-2 border-b py-2.5 last:border-b-0"
                    style={{ borderColor: "var(--color-paper-3)" }}
                  >
                    <button
                      onClick={() => { setPage(b.page); setBookmarksOpen(false); }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{b.label}</p>
                      <p className="text-[11px]" style={{ color: "var(--color-ink-muted)" }}>Page {b.page}</p>
                    </button>
                    <button
                      onClick={() => updateBookmark(b.id)}
                      disabled={b.page === page}
                      title="Move this bookmark to the open page"
                      className="flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[10px] font-semibold transition-colors disabled:opacity-40 [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                      style={{ borderColor: "var(--color-paper-3)", color: b.page === page ? "var(--color-ink-muted)" : "var(--color-accent)" }}
                      aria-label={`Update ${b.label} to page ${page}`}
                    >
                      <RefreshCw className="h-3 w-3" /> Update
                    </button>
                    <button
                      onClick={() => deleteBookmark(b.id)}
                      className="rounded-full p-2 transition-colors [@media(hover:hover)]:hover:bg-[var(--color-paper-2)]"
                      style={{ color: "var(--color-ink-muted)" }}
                      aria-label={`Delete ${b.label}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {/* Bookmark this page — label it what it marks, not just where */}
            <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--color-paper-3)" }}>
              <label htmlFor="bm-label" className="block text-xs font-medium" style={{ color: "var(--color-ink-muted)" }}>
                Bookmark this page <span className="tabular-nums">(p. {page})</span> as…
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="bm-label"
                  value={bmLabel}
                  onChange={(e) => setBmLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") addBookmark(); }}
                  placeholder="e.g. left off in class"
                  maxLength={60}
                  className="min-w-0 flex-1 rounded-xl border px-3 py-2.5 text-sm outline-none"
                  style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
                />
                <button
                  onClick={addBookmark}
                  disabled={!bmLabel.trim()}
                  className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-opacity enabled:hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: "var(--color-accent)" }}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recite controls — mic bottom-left, small; pause + hide-words in a
          right-side cluster so nothing sits near the mic while reciting. */}
      {installed && (
        <div className="qt-recite-bar">
          <div className="qt-side">
            {listening && (
              <button
                onClick={() => setMemorize((m) => !m)}
                className="flex h-9 w-9 items-center justify-center rounded-full border shadow-sm transition-transform active:scale-90"
                style={
                  memorize
                    ? { borderColor: "var(--color-accent)", backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }
                    : { borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink-muted)" }
                }
                aria-label={memorize ? "Show words" : "Hide words until recited"}
              >
                {memorize ? <EyeOff className="h-4 w-4" /> : <BookOpenCheck className="h-4 w-4" />}
              </button>
            )}
            {listening && memorize && (
              <button
                onClick={peek}
                disabled={!loc}
                className="flex h-9 w-9 items-center justify-center rounded-full border shadow-sm transition-transform active:scale-90 disabled:opacity-40"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink-soft)" }}
                aria-label="Hint — reveal the next word(s)"
              >
                <Eye className="h-4 w-4" />
              </button>
            )}
            {(listen === "listening" || listen === "paused") && (
              <button
                onClick={() => {
                  if (listen === "paused") {
                    if (pausedAtRef.current) {
                      pausedMsRef.current += Date.now() - pausedAtRef.current;
                      pausedAtRef.current = 0;
                    }
                    void resumeQt();
                  } else {
                    pausedAtRef.current = Date.now();
                    void pauseQt();
                  }
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full border shadow-sm transition-transform active:scale-90"
                style={{
                  borderColor: listen === "paused" ? "var(--color-warmth)" : "var(--color-paper-3)",
                  backgroundColor: "var(--color-paper)",
                  color: listen === "paused" ? "var(--color-warmth)" : "var(--color-ink-soft)",
                }}
                aria-label={listen === "paused" ? "Resume reciting" : "Pause reciting"}
              >
                {listen === "paused" ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              </button>
            )}
          </div>
          {/* Idle affordance — a lone FAB doesn't say what it does; a small
              caption next to it does, and hides once listening starts. */}
          {listen === "idle" && !micDenied && (
            <span className="qt-fab-hint pointer-events-none absolute bottom-[calc(4rem+env(safe-area-inset-bottom)+22px)] left-[80px] whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-semibold"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink-muted)" }}>
              tap to recite
            </span>
          )}
          <button
            onClick={() => (listening ? void stopRecite() : micDenied ? setMicHelp(true) : void startRecite())}
            className="qt-mic-fab relative flex items-center justify-center rounded-full transition-transform active:scale-90"
            style={{
              backgroundColor: listen === "listening" ? "var(--color-accent)" : listen === "paused" ? "var(--color-warmth)" : micDenied ? "var(--color-error)" : "var(--color-ink)",
              color: "var(--color-paper)",
              boxShadow: "0 6px 20px color-mix(in oklab, var(--color-ink) 28%, transparent)",
              border: "2.5px solid var(--color-paper)",
            }}
            aria-label={listening ? "Stop reciting" : "Start reciting"}
          >
            {listen === "warming" && (
              <span className="absolute -inset-1 motion-safe:animate-ping rounded-full opacity-40" style={{ backgroundColor: "var(--color-ink)", animationDuration: "1.1s" }} />
            )}
            {listen === "listening" && (
              <span className="absolute -inset-1 motion-safe:animate-ping rounded-full opacity-30" style={{ backgroundColor: "var(--color-accent)", animationDuration: "1.8s" }} />
            )}
            {listen === "listening" ? (
              <Square className="h-5 w-5" fill="currentColor" />
            ) : listen === "warming" ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : micDenied ? (
              <MicOff className="h-5 w-5" />
            ) : (
              <Mic className="h-5 w-5" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}

function pct(dl: { done: number; total: number }) {
  return Math.round((dl.done / dl.total) * 100);
}

/* ── Goal settings sheet ── */
function PlanSheet({
  plan, loc, anchorMode, onAnchorMode, onClose, onSave, engine, showMuta, onShowMuta,
}: {
  plan: Plan | null;
  loc: { surah: number; ayah: number } | null;
  anchorMode: "follow" | "hold";
  onAnchorMode: (m: "follow" | "hold") => void;
  onClose: () => void;
  onSave: (p: Plan | null) => void;
  engine?: ReactNode;
  showMuta: boolean;
  onShowMuta: (v: boolean) => void;
}) {
  const [kind, setKind] = useState<Plan["kind"]>(plan?.kind ?? "daily");
  const [amount, setAmount] = useState(plan?.amount ?? 2);
  const [unit, setUnit] = useState<Plan["unit"]>(plan?.unit ?? "juz");
  const [deadline, setDeadline] = useState(plan?.deadline ?? "");
  const [missedPolicy, setMissedPolicy] = useState<Plan["missedPolicy"]>(plan?.missedPolicy ?? "roll");
  const [reminders, setReminders] = useState<Plan["reminders"]>(plan?.reminders ?? "off");
  const [startSA, setStartSA] = useState(`${plan?.start.s ?? 1}:${plan?.start.a ?? 1}`);
  const [goalOn, setGoalOn] = useState(plan != null);
  const [layoutMsg, setLayoutMsg] = useState<string | null>(null);
  // Android-only: the floating "listening" chip needs the display-over-apps
  // grant; the row hides itself on web where the API doesn't exist.
  const [overlayPerm, setOverlayPerm] = useState<{ available: boolean; granted: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void import("@/lib/recite-overlay-native")
      .then((m) => m.reciteOverlayPermission())
      .then((r) => { if (live) setOverlayPerm(r); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const row = "flex items-center justify-between gap-3 py-2";
  const label = "text-xs font-semibold";
  const input = "rounded-lg border px-2.5 py-1.5 text-sm outline-none";

  function save() {
    if (!goalOn) return onSave(null); // goal toggled off — just settings
    const m = startSA.match(/^(\d{1,3}):(\d{1,3})$/);
    if (!m) return;
    const start = { s: Math.min(114, +m[1]), a: Math.max(1, +m[2]) };
    // A moved start resets the cursor — otherwise the plan silently resumes
    // from the old position.
    const cursor = plan && plan.start.s === start.s && plan.start.a === start.a ? plan.cursor : start;
    onSave({
      enabled: true,
      kind,
      amount: Math.max(1, Math.min(30, amount)),
      unit,
      deadline: kind === "khatma" && deadline ? deadline : undefined,
      start,
      cursor,
      missedPolicy,
      reminders,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label="Settings"
        className="qt-sheet w-full max-w-sm rounded-t-3xl border p-5 sm:rounded-3xl"
        style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.18s ease-out" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <p className="text-sm font-bold" style={{ color: "var(--color-ink)" }}>Settings</p>
          <button onClick={onClose} className="p-1" aria-label="Close settings">
            <X className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
          </button>
        </div>

        {/* Mushaf layout — 15-line Madani is the only edition built so far;
            13/16 show a disclaimer instead of pretending to switch. */}
        <div className={row}>
          <span className={label} style={{ color: "var(--color-ink)" }}>Mushaf</span>
          <div className="flex rounded-full border p-0.5" style={{ borderColor: "var(--color-paper-3)" }}>
            {(["15-line", "13-line", "16-line"] as const).map((l) => (
              <button
                key={l}
                onClick={() => l === "15-line" ? setLayoutMsg(null) : setLayoutMsg(`The ${l} mushaf isn't built yet — only the 15-line Madani is available right now.`)}
                className="rounded-full px-3 py-1 text-[10px] font-semibold"
                style={l === "15-line" ? { backgroundColor: "var(--color-accent)", color: "var(--color-paper)" } : { color: "var(--color-ink-muted)" }}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        {layoutMsg && (
          <p className="-mt-1 pb-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{layoutMsg}</p>
        )}

        <div className={row}>
          <span className={label} style={{ color: "var(--color-ink)" }}>Tracking</span>
          <div className="flex rounded-full border p-0.5" style={{ borderColor: "var(--color-paper-3)" }} role="radiogroup" aria-label="Tracking mode">
            {(["hold", "follow"] as const).map((m) => (
              <button
                key={m}
                onClick={() => onAnchorMode(m)}
                role="radio" aria-checked={anchorMode === m}
                className="rounded-full px-3 py-1 text-[10px] font-semibold transition-colors"
                style={anchorMode === m ? { backgroundColor: "var(--color-accent)", color: "var(--color-paper)" } : { color: "var(--color-ink-muted)" }}
              >
                {m === "hold" ? "Hold to passage" : "Follow me"}
              </button>
            ))}
          </div>
        </div>
        <p className="-mt-1 pb-1 text-[10px] leading-snug" style={{ color: "var(--color-ink-muted)" }}>
          {anchorMode === "hold"
            ? "If you switch passages, the app keeps your place pinned and alerts you until you recite back or tap “Continue here” — strict testing, no silent wandering."
            : "The app follows wherever you recite. Switching passages chimes once, then that spot becomes your new track."}
        </p>

        <div className={row}>
          <span className={label} style={{ color: "var(--color-ink)" }}>Look-alike verses</span>
          <button
            onClick={() => onShowMuta(!showMuta)}
            className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
            style={{ backgroundColor: showMuta ? "var(--color-accent)" : "var(--color-paper-3)" }}
            aria-label="Toggle look-alike verse markings"
            aria-pressed={showMuta}
          >
            <span
              className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
              style={{ left: showMuta ? "18px" : "2px" }}
            />
          </button>
        </div>
        <p className="-mt-1 pb-1 text-[10px] leading-snug" style={{ color: "var(--color-ink-muted)" }}>
          {showMuta
            ? "Āyāt whose wording appears elsewhere get a thin underline — tap one to see every twin and whether it keeps the same ending."
            : "Look-alike markings are hidden."}
        </p>

        {overlayPerm?.available && (
          <div className={row}>
            <span className={label} style={{ color: "var(--color-ink)" }}>Floating chip</span>
            <button
              onClick={() => {
                if (!overlayPerm.granted) {
                  void import("@/lib/recite-overlay-native").then((m) =>
                    m.requestReciteOverlayPermission().then(() =>
                      m.reciteOverlayPermission().then((r) => setOverlayPerm(r)).catch(() => {}),
                    ).catch(() => {}),
                  );
                }
              }}
              className="rounded-full border px-3 py-1 text-[10px] font-semibold"
              style={{
                borderColor: overlayPerm.granted ? "var(--color-paper-3)" : "var(--color-accent)",
                color: overlayPerm.granted ? "var(--color-ink-muted)" : "var(--color-accent)",
              }}
            >
              {overlayPerm.granted ? "On" : "Allow"}
            </button>
          </div>
        )}
        {overlayPerm?.available && (
          <p className="-mt-1 pb-1 text-[10px] leading-snug" style={{ color: "var(--color-ink-muted)" }}>
            Shows the live “Listening — 2:255” chip over other apps while you recite in the background.
          </p>
        )}

        <div className={row}>
          <span className={label} style={{ color: "var(--color-ink)" }}>Set a goal</span>
          <button
            onClick={() => setGoalOn((g) => !g)}
            className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
            style={{ backgroundColor: goalOn ? "var(--color-accent)" : "var(--color-paper-3)" }}
            aria-label="Toggle recitation goal"
            aria-pressed={goalOn}
          >
            <span
              className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
              style={{ left: goalOn ? "18px" : "2px" }}
            />
          </button>
        </div>

        {goalOn && (<>
          <div className={row}>
            <span className={label} style={{ color: "var(--color-ink)" }}>Plan type</span>
            <div className="flex rounded-full border p-0.5" style={{ borderColor: "var(--color-paper-3)" }}>
              {(["daily", "khatma"] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setKind(k)}
                  className="rounded-full px-3 py-1 text-[10px] font-semibold capitalize"
                  style={kind === k ? { backgroundColor: "var(--color-accent)", color: "var(--color-paper)" } : { color: "var(--color-ink-muted)" }}
                >
                  {k === "daily" ? "Daily amount" : "Khatma"}
                </button>
              ))}
            </div>
          </div>

          {kind === "daily" ? (
            <div className={row}>
              <span className={label} style={{ color: "var(--color-ink)" }}>Amount per day</span>
              <span className="flex items-center gap-2">
                <input
                  type="number" min={1} max={30} value={amount}
                  onChange={(e) => setAmount(+e.target.value)}
                  className={input + " w-16 text-center"}
                  style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
                />
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as Plan["unit"])}
                  className={input}
                  style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
                >
                  <option value="juz">juz</option>
                  <option value="page">pages</option>
                  <option value="ayah">ayahs</option>
                </select>
              </span>
            </div>
          ) : (
            <div className={row}>
              <span className={label} style={{ color: "var(--color-ink)" }}>Finish by</span>
              <input
                type="date" value={deadline} min={new Date().toLocaleDateString("en-CA")}
                onChange={(e) => setDeadline(e.target.value)}
                className={input}
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
              />
            </div>
          )}

          <div className={row}>
            <span className={label} style={{ color: "var(--color-ink)" }}>Start at</span>
            <span className="flex items-center gap-2">
              <input
                value={startSA}
                onChange={(e) => setStartSA(e.target.value)}
                placeholder="2:142"
                className={input + " w-20 text-center"}
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
              />
              {loc && (
                <button
                  onClick={() => setStartSA(`${loc.surah}:${loc.ayah}`)}
                  className="rounded-full border px-2 py-1 text-[10px] font-semibold"
                  style={{ borderColor: "var(--color-paper-3)", color: "var(--color-accent)" }}
                >
                  Use current
                </button>
              )}
            </span>
          </div>

          <div className={row}>
            <span className={label} style={{ color: "var(--color-ink)" }}>Missed days</span>
            <select
              value={missedPolicy}
              onChange={(e) => setMissedPolicy(e.target.value as Plan["missedPolicy"])}
              className={input}
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
            >
              <option value="roll">Roll forward</option>
              <option value="recompute">Recompute deadline</option>
              <option value="debt">Debt list</option>
            </select>
          </div>

          <div className={row}>
            <span className={label} style={{ color: "var(--color-ink)" }}>Reminders</span>
            <select
              value={reminders}
              onChange={(e) => setReminders(e.target.value as Plan["reminders"])}
              className={input}
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}
            >
              <option value="off">Off</option>
              <option value="daily">Daily push</option>
              <option value="streak">Streak guard</option>
            </select>
          </div>

          <p className="text-[10px] pt-1" style={{ color: "var(--color-ink-muted)" }}>
            The listener tracks the assigned portion; extra recitation still counts toward your khatma.
          </p>
        </>)}

        {engine}

        <div className="mt-3 flex gap-2">
          <button
            onClick={save}
            disabled={goalOn && kind === "khatma" && !deadline}
            className="ml-auto rounded-full px-5 py-2 text-xs font-bold disabled:opacity-40"
            style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Listener mode ────────────────────────────────────────────────────────
// The alternative surface: someone visibly listening. A figure that idles
// with a slow sway while it hears you, flushes red the moment a flag pops,
// and beneath it the ayah before/now/after — the current one stays centered
// and auto-scrolls as you move through the text.
function ListenerView({
  loc, wordIdx, level, alert, pleased, nod, pages, ayahPages, suspects, pin, surahName, listening,
}: {
  loc: { surah: number; ayah: number } | null;
  wordIdx: number | null;
  level: number;
  alert: boolean;
  pleased: boolean;
  nod: boolean;
  pages: Map<number, MushafPage>;
  ayahPages: AyahPages | null;
  suspects: Map<string, string>;
  pin: { s: number; a: number; w: number } | null;
  surahName: (s: number) => string;
  listening: boolean;
}) {
  const curRef = useRef<HTMLDivElement | null>(null);

  // Keep the current ayah centered — same follow behavior as the mushaf.
  useEffect(() => {
    curRef.current?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [loc?.surah, loc?.ayah]);

  // Words for one ayah, pulled out of the already-loaded mushaf pages.
  // Returns null while the page hasn't been fetched yet.
  function wordsOf(s: number, a: number) {
    const p = ayahPages?.[s]?.[a];
    if (!p) return null;
    const pg = pages.get(p);
    if (!pg) return null;
    return pg.lines
      .flatMap((l) => l.words ?? [])
      .filter((w) => w.location.startsWith(`${s}:${a}:`));
  }

  const neighbors: { s: number; a: number; role: "prev" | "now" | "next" }[] = [];
  if (loc) {
    const ap = ayahPages?.[loc.surah];
    const nums = ap ? Object.keys(ap).map(Number).sort((x, y) => x - y) : [];
    const i = nums.indexOf(loc.ayah);
    if (i > 0) neighbors.push({ s: loc.surah, a: nums[i - 1], role: "prev" });
    neighbors.push({ s: loc.surah, a: loc.ayah, role: "now" });
    if (i >= 0 && i < nums.length - 1) neighbors.push({ s: loc.surah, a: nums[i + 1], role: "next" });
  }

  const aura = alert ? "var(--color-error)" : "var(--color-accent)";

  return (
    <div
      className="qt-listener relative mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border"
      style={{
        borderColor: "var(--color-paper-3)",
        backgroundColor: "var(--color-paper-2)",
        boxShadow: "inset 0 0 0 6px var(--color-paper-2), inset 0 0 0 7px var(--color-paper-3), inset 0 0 0 12px var(--color-paper-2)",
      }}
    >
      {/* The listener — a face that breathes while it hears you and burns
          red on a flag. Two-layer aura: a tight inner glow that follows the
          voice level, plus a slow ripple ring that makes the attention
          visible even when the voice pauses. */}
      <div className="relative mx-auto mt-6 flex h-24 w-24 shrink-0 items-center justify-center">
        {listening && (
          <span
            aria-hidden
            className="absolute rounded-full"
            style={{
              inset: -6,
              border: `1px solid color-mix(in oklab, ${aura} 30%, transparent)`,
              animation: alert ? "qt-listener-pulse 0.7s ease-in-out infinite alternate" : "qt-listener-ripple 3.6s ease-out infinite",
            }}
          />
        )}
        <span
          aria-hidden
          className="absolute inset-0 rounded-full"
          style={{
            backgroundColor: `color-mix(in oklab, ${aura} ${alert ? 30 : 10 + Math.round(level * 14)}%, transparent)`,
            transform: `scale(${listening ? 1.03 + level * 0.11 : 1})`,
            transition: "transform 0.25s ease-out, background-color 0.3s",
            animation: alert ? "qt-listener-pulse 0.7s ease-in-out infinite alternate" : undefined,
          }}
        />
        <span
          className="qt-face relative flex h-[72px] w-[72px] items-center justify-center rounded-full border"
          style={{
            borderColor: `color-mix(in oklab, ${aura} 45%, transparent)`,
            backgroundColor: "var(--color-paper)",
            boxShadow: alert ? "none" : `0 2px 10px color-mix(in oklab, var(--color-ink) 7%, transparent)`,
            animation: listening
              ? alert
                ? "qt-listener-shake 2.8s ease-in-out infinite"
                : nod
                  ? "qt-listener-nod 1.4s ease-in-out"
                  : "qt-listener-sway 3.2s ease-in-out infinite, qt-listener-breathe 4.2s ease-in-out infinite"
              : "none",
            transition: "border-color 0.3s, box-shadow 0.3s",
          }}
        >
          {/* brows — angled inward on a flag (angry), arched soft when pleased */}
          <span className="absolute top-[22px] flex w-[32px] justify-between">
            <span
              className="block h-[2px] w-2.5 rounded-full"
              style={{
                backgroundColor: alert ? "var(--color-error)" : "var(--color-ink-muted)",
                transform: alert ? "rotate(16deg)" : pleased ? "rotate(-8deg) translateY(-1px)" : "none",
                opacity: alert || pleased ? 1 : 0.55,
                transition: "transform 0.2s, background-color 0.3s, opacity 0.3s",
              }}
            />
            <span
              className="block h-[2px] w-2.5 rounded-full"
              style={{
                backgroundColor: alert ? "var(--color-error)" : "var(--color-ink-muted)",
                transform: alert ? "rotate(-16deg)" : pleased ? "rotate(8deg) translateY(-1px)" : "none",
                opacity: alert || pleased ? 1 : 0.55,
                transition: "transform 0.2s, background-color 0.3s, opacity 0.3s",
              }}
            />
          </span>
          {/* eyes — blink on a slow cycle; narrow on a flag; sleepy when off.
              A tiny light catch keeps them alive instead of two dead dots.
              While listening with no location yet, they wander — "finding
              your place" is legible in the face itself. */}
          <span
            className="flex gap-3.5"
            style={{
              animation: listening && !loc && !alert ? "qt-listener-scan 2.8s ease-in-out infinite" : "none",
            }}
          >
            {[0, 1].map((i) => (
              <span
                key={i}
                className="relative block h-2 w-2 rounded-full"
                style={{
                  backgroundColor: alert ? "var(--color-error)" : "var(--color-ink)",
                  transform: alert ? "scaleY(0.45)" : !listening ? "scaleY(0.5)" : "none",
                  animation: listening && !alert ? "qt-listener-blink 4.6s ease-in-out infinite" : "none",
                  animationDelay: `${i * 0.04}s`,
                  transition: "transform 0.2s, background-color 0.3s",
                }}
              >
                {listening && !alert && (
                  <span
                    className="absolute rounded-full"
                    style={{
                      width: 2, height: 2, top: 1, left: 1,
                      backgroundColor: "var(--color-paper)",
                      opacity: 0.85,
                    }}
                  />
                )}
              </span>
            ))}
          </span>
          {/* mouth — opens with mic level, flat when flagged, a soft smile
              for a beat after a corrected re-read, a thin line at rest */}
          {pleased ? (
            <span
              className="absolute bottom-[18px] block h-2.5 w-3.5 rounded-b-full border-b-2"
              style={{ borderColor: "var(--color-accent)", transition: "border-color 0.3s" }}
            />
          ) : (
            <span
              className="absolute bottom-[18px] block rounded-full"
              style={{
                width: alert ? 12 : 10 + level * 5,
                height: alert ? 1.5 : Math.max(1.5, level * 9),
                backgroundColor: alert ? "var(--color-error)" : "var(--color-ink-muted)",
                transition: "height 0.15s ease-out, width 0.15s ease-out, background-color 0.3s",
              }}
            />
          )}
        </span>
      </div>

      <p className="mt-2 shrink-0 text-center text-[10px] font-semibold" style={{ color: alert ? "var(--color-error)" : pleased ? "var(--color-accent)" : "var(--color-ink-muted)" }}>
        {!listening ? "The listener is off — start the mic" : alert ? "Something flagged — check the notice" : pleased ? "Nice — corrected" : loc ? `Listening — ${surahName(loc.surah)} ${loc.surah}:${loc.ayah}` : "Listening — recite anything"}
      </p>

      {/* Ayah strip — prev dimmed, current centered + marked, next dimmed.
          Words keep their verdict colors so slips are visible live. */}
      <div dir="rtl" className="mt-3 min-h-0 flex-1 overflow-y-auto px-5 pb-6" style={{ scrollbarWidth: "none" }}>
        {!loc && (
          <p className="pt-10 text-center text-sm" style={{ color: "var(--color-ink-muted)" }}>
            Start reciting — the āyah you&rsquo;re on shows here.
          </p>
        )}
        {neighbors.map((n) => {
          const words = wordsOf(n.s, n.a);
          const isNow = n.role === "now";
          return (
            <div
              key={`${n.s}:${n.a}`}
              ref={isNow ? curRef : undefined}
              className="mx-auto max-w-md text-center"
              style={{
                padding: isNow ? "18px 12px" : "10px 12px",
                margin: isNow ? "6px 0" : "0",
                borderRadius: 14,
                backgroundColor: isNow ? "color-mix(in oklab, var(--color-accent) 7%, transparent)" : "transparent",
                opacity: isNow ? 1 : 0.38,
                fontFamily: "var(--font-arabic)",
                fontSize: isNow ? "clamp(1.15rem, 4.6vw, 1.7rem)" : "clamp(0.9rem, 3.4vw, 1.15rem)",
                lineHeight: 2.1,
                color: "var(--color-ink)",
                transition: "opacity 0.3s",
              }}
            >
              {words
                ? words.map((w) => {
                    const wi = parseInt(w.location.split(":")[2] ?? "0", 10);
                    const flagged = suspects.get(`${n.s}:${n.a}:${wi}`);
                    const isWord = isNow && wordIdx === wi;
                    const pinned = pin && pin.s === n.s && pin.a === n.a && pin.w === wi;
                    return (
                      <span
                        key={w.location}
                        style={{
                          color: flagged === "possible_omission" || flagged === "possible_substitution" ? "var(--color-error)"
                            : flagged ? "var(--color-warmth)"
                            : undefined,
                          backgroundColor: isWord ? "color-mix(in oklab, var(--color-accent) 22%, transparent)" : undefined,
                          borderRadius: isWord ? 6 : undefined,
                          textDecoration: pinned ? "underline" : undefined,
                          textDecorationColor: pinned ? "var(--color-accent)" : undefined,
                          textUnderlineOffset: pinned ? 6 : undefined,
                        }}
                      >
                        {w.word}{" "}
                      </span>
                    );
                  })
                : <span style={{ fontSize: "0.8rem", fontFamily: "var(--font-sans)", color: "var(--color-ink-muted)" }}>{n.s}:{n.a}</span>}
            </div>
          );
        })}
      </div>

      <style>{`
        @keyframes qt-listener-sway {
          0%, 100% { transform: translateX(0) rotate(0deg); }
          25% { transform: translateX(1.5px) rotate(1.4deg); }
          75% { transform: translateX(-1.5px) rotate(-1.4deg); }
        }
        @keyframes qt-listener-pulse {
          from { transform: scale(1.02); opacity: 0.7; }
          to { transform: scale(1.14); opacity: 1; }
        }
        @keyframes qt-listener-blink {
          0%, 46%, 50%, 100% { transform: scaleY(1); }
          48% { transform: scaleY(0.08); }
        }
        @keyframes qt-listener-ripple {
          0% { transform: scale(0.92); opacity: 0.9; }
          100% { transform: scale(1.28); opacity: 0; }
        }
        @keyframes qt-listener-breathe {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.025); }
        }
        @keyframes qt-listener-scan {
          0%, 100% { transform: translateX(0); }
          30% { transform: translateX(1.6px); }
          65% { transform: translateX(-1.6px); }
        }
        @keyframes qt-listener-nod {
          0%, 100% { transform: translateY(0) rotate(0deg); }
          30% { transform: translateY(2.5px) rotate(4deg); }
          60% { transform: translateY(-1px) rotate(-2deg); }
        }
        @keyframes qt-listener-shake {
          0%, 100% { transform: translateX(0) rotate(0deg); }
          20% { transform: translateX(-2.5px) rotate(-4.5deg); }
          55% { transform: translateX(2.5px) rotate(4.5deg); }
          80% { transform: translateX(-1px) rotate(-2deg); }
        }
      `}</style>
    </div>
  );
}

/** One āyah in the review sheet: the real mushaf text with its flagged
 *  words painted on. Single tap opens the detail card; double-tap clears
 *  the āyah's marks (mirrors double-tap-to-unmark on the page itself). */
function ReviewAyahRow({
  s, a, items, surahName, loadWords, onOpen, onClear,
}: {
  s: number; a: number;
  items: { w: number; kind: string; m: Mistake }[];
  surahName: (s: number) => string;
  loadWords: (s: number, a: number) => Promise<{ location: string; word: string }[]>;
  onOpen: () => void;
  onClear: () => void;
}) {
  const [words, setWords] = useState<{ location: string; word: string }[] | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    let live = true;
    void loadWords(s, a).then((w) => { if (live) setWords(w); });
    return () => { live = false; if (tapTimer.current) clearTimeout(tapTimer.current); };
  }, [s, a, loadWords]);
  const flagged = new Map(items.map((it) => [it.w, it.kind]));
  const kinds = [...new Set(items.map((it) => it.kind))];
  return (
    <button
      onClick={() => {
        if (tapTimer.current) { clearTimeout(tapTimer.current); tapTimer.current = null; onClear(); }
        else tapTimer.current = setTimeout(() => { tapTimer.current = null; onOpen(); }, 280);
      }}
      className="block w-full border-b py-3 text-left last:border-b-0"
      style={{ borderColor: "var(--color-paper-3)" }}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
          {surahName(s)} {s}:{a}
        </span>
        <span className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
          {kinds.map((k) => issueLabel(k)).join(" · ")}
        </span>
      </span>
      <span dir="rtl" className="mt-1 block text-[1.05rem] leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink)" }}>
        {words === null ? "…" : words.length === 0 ? `${s}:${a}` : words.map((w) => {
          const wi = parseInt(w.location.split(":")[2] ?? "0", 10);
          const kind = flagged.get(wi);
          return (
            <span
              key={w.location}
              style={kind ? {
                color: kind === "peek" ? "var(--color-accent)" : "var(--color-error)",
                textDecoration: "underline",
                textDecorationStyle: "wavy",
                textDecorationColor: kind === "peek" ? "var(--color-accent)" : "var(--color-error)",
                textUnderlineOffset: 5,
              } : undefined}
            >
              {w.word}{" "}
            </span>
          );
        })}
      </span>
    </button>
  );
}

/** Detail card under a tapped review row: full āyah text, each flag painted
 *  on its word + labelled, and the look-alike twin if the engine named one. */
function MistakeAyahDetail({
  s, a, flags, loadWords, altInfo, surahName,
}: {
  s: number; a: number;
  flags: { w: number; kind: string }[];
  loadWords: (s: number, a: number) => Promise<{ location: string; word: string }[]>;
  altInfo?: { altS: number; altA: number; altText?: string } | { w1: number; w2: number; altS: number; altA: number } | null;
  surahName: (s: number) => string;
}) {
  const [words, setWords] = useState<{ location: string; word: string }[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadWords(s, a).then((w) => { if (live) setWords(w); });
    return () => { live = false; };
  }, [s, a, loadWords]);
  const flagged = new Map(flags.map((f) => [f.w, f.kind]));
  const alt = altInfo && "altS" in altInfo ? altInfo : null;
  return (
    <div>
      <p dir="rtl" className="rounded-xl px-3 py-2.5 text-[1.2rem] leading-loose" style={{ fontFamily: "var(--font-arabic)", color: "var(--color-ink)", backgroundColor: "var(--color-paper-2)" }}>
        {words === null ? "…" : words.length === 0 ? `${s}:${a}` : words.map((w) => {
          const wi = parseInt(w.location.split(":")[2] ?? "0", 10);
          const kind = flagged.get(wi);
          return (
            <span
              key={w.location}
              style={kind ? {
                color: kind === "peek" ? "var(--color-accent)" : "var(--color-error)",
                backgroundColor: `color-mix(in oklab, ${kind === "peek" ? "var(--color-accent)" : "var(--color-error)"} 14%, transparent)`,
                borderRadius: 6,
                padding: "0 2px",
              } : undefined}
            >
              {w.word}{" "}
            </span>
          );
        })}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {(() => {
          // Consecutive flagged words sharing a kind are ONE mistake — read
          // "words 4–6" not three separate chips.
          const runs: { from: number; to: number; kind: string }[] = [];
          for (const f of [...flags].sort((a, b) => a.w - b.w)) {
            const last = runs[runs.length - 1];
            if (last && last.kind === f.kind && f.w === last.to + 1) last.to = f.w;
            else runs.push({ from: f.w, to: f.w, kind: f.kind });
          }
          return runs.map((r) => (
            <span
              key={`${r.from}-${r.to}-${r.kind}`}
              className="rounded-full border px-2.5 py-1 text-[10px] font-semibold"
              style={{
                borderColor: "var(--color-paper-3)",
                color: r.kind === "peek" ? "var(--color-accent)" : "var(--color-error)",
              }}
            >
              {r.from === 0 ? "whole āyah" : r.from === r.to ? `word ${r.from}` : `words ${r.from}–${r.to}`} — {r.kind === "peek" ? "peeked" : issueLabel(r.kind)}
            </span>
          ));
        })()}
      </div>
      {alt && (
        <p className="mt-2.5 text-[11px] leading-snug" style={{ color: "var(--color-accent)" }}>
          {"altText" in alt && alt.altText
            ? <>Sounds like {surahName(alt.altS)} {alt.altS}:{alt.altA} — <span dir="rtl">{alt.altText}</span></>
            : `Mirrors ${surahName(alt.altS)} ${alt.altS}:${alt.altA} — check you didn't swap the twin.`}
        </p>
      )}
    </div>
  );
}
