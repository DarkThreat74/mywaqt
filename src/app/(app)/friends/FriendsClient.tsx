"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus, X, Camera, Trash2, ContactRound, Pencil, EyeOff, Share2 } from "lucide-react";
import { friendScore, friendTier } from "@/lib/friends-score";
import { pickContactsNative } from "@/lib/salah-shield-native";
import { pickImageNative } from "@/lib/media-picker-native";
import { compressImage } from "@/lib/image";
import PhotoLightbox from "@/components/photo-lightbox";
import PhotoCropper from "@/components/photo-cropper";
import PaperEnvelope from "@/components/paper-envelope";

/**
 * Friends — your people, mapped. An orbit view puts you at the center;
 * friends sit on rings by closeness, and friends who share a context
 * cluster into constellations with faint links.
 *
 * Closeness is a transparent score, not an AI: five dimensions
 * (frequency, history, intimacy, openness, bond) → 0–100 → Dunbar-ish
 * rings. See src/lib/friends-score.ts.
 */

interface Friend {
  id: string;
  name: string;
  metTag: string | null;
  metDetail: string | null;
  talkFreq: string | null;
  knownYears: string | null;
  trust: string | null;
  openness: string | null;
  miss: string | null;
  tell: string | null;
  phase: string | null;
  vibe: string | null;
  sacrifice: string | null;
  loyalty: string | null;
  gap: string | null;
  plans: string | null;
  hangout: string | null;
  shortlist: string | null;
  volition: string | null;
  attune: string | null;
  groupLabel: string | null;
  groupLabels?: string[] | null;
  score: number | null;
  phone: string | null;
  updatedAt?: string | null;
  notes: string | null;
  hasPhoto: boolean;
  // Just-uploaded pixels shown instantly while the server's copy loads.
  localPhoto?: string | null;
}

interface FriendPhoto {
  id: string;
  createdAt: string;
  mime: string;
  isCurrent?: boolean;
}

interface HangoutSummary {
  id: string;
  title: string;
  details: string | null;
  startAt: string;
  endAt: string;
  placeName: string | null;
  placeAddress: string | null;
}

const MET_TAGS = [
  { id: "childhood", label: "Childhood" },
  { id: "family", label: "Family" },
  { id: "school", label: "School" },
  { id: "masjid", label: "Masjid" },
  { id: "work", label: "Work" },
  { id: "neighbor", label: "Neighbor" },
  { id: "mutual", label: "Through a friend" },
  { id: "sports", label: "Sports / gym" },
  { id: "travel", label: "Travel" },
  { id: "online", label: "Online" },
  { id: "other", label: "Other" },
];

// Follow-up questions per context — the answer is stored in metDetail.
const MET_FOLLOWUP: Record<string, { q: string; options: string[] }> = {
  childhood: { q: "How old were you?", options: ["Under 6", "6–10", "11–14", "15–17"] },
  family: { q: "What are they to you?", options: ["Sibling", "Cousin", "Aunt / uncle", "Family friend"] },
  school: { q: "When in school?", options: ["Elementary", "Middle school", "High school", "College"] },
  work: { q: "How did you work together?", options: ["Coworker", "Manager", "Client", "Same field"] },
  masjid: { q: "Where at the masjid?", options: ["Prayer line", "Youth group", "Class / circle", "Volunteering"] },
  neighbor: { q: "Where?", options: ["Same street", "Building", "Neighborhood"] },
  mutual: { q: "Through who?", options: ["Best friend", "Family", "Friend group"] },
  sports: { q: "What do you play?", options: ["Football", "Basketball", "Gym", "Other sport"] },
  travel: { q: "Where did you meet?", options: ["On a trip", "Abroad", "Airport / transit"] },
  online: { q: "Where online?", options: ["Game", "Social media", "Community", "Mutual friend"] },
};

const FREQS = [
  { id: "daily", label: "Basically daily" },
  { id: "weekly", label: "A few times a week" },
  { id: "monthly", label: "A few times a month" },
  { id: "rarely", label: "Every few months or less" },
];
const YEARS = [
  { id: "lt1", label: "Under a year" },
  { id: "y1_3", label: "1–3 years" },
  { id: "y3_7", label: "3–7 years" },
  { id: "y7p", label: "7+ years" },
];
const HANGOUT = [
  { id: "meetup", label: "We plan actual meetups" },
  { id: "realtalk", label: "Real talks — life, problems, what's going on" },
  { id: "chill", label: "Chill and talk — no agenda" },
  { id: "outside", label: "Hang out — food, walks, errands" },
  { id: "group", label: "Hang out as a group — never just us" },
  { id: "texting", label: "Mostly through texts" },
];
const PLANS = [
  { id: "both", label: "We both hit each other up" },
  { id: "me", label: "Usually me" },
  { id: "them", label: "Usually them" },
  { id: "itag", label: "I tag along to their plans" },
  { id: "theytag", label: "They tag along to mine" },
  { id: "bump", label: "No plans — we just bump into each other" },
];
const TRUST = [
  { id: "definitely", label: "They're my first call" },
  { id: "topfew", label: "In my top few" },
  { id: "depends", label: "Depends on the situation" },
  { id: "unsure", label: "I wouldn't" },
];
const SACRIFICE = [
  { id: "noask", label: "They don't even have to ask" },
  { id: "asked", label: "I'd show up if they asked" },
  { id: "cost", label: "I would — if I had no other priorities" },
  { id: "excuse", label: "I'd probably find a reason not to" },
];
const OPENNESS = [
  { id: "everything", label: "Everything — even what nobody else knows" },
  { id: "most", label: "Most of it" },
  { id: "light", label: "We keep it light" },
  { id: "notmuch", label: "Honestly not much" },
];
const LOYALTY = [
  { id: "absolutely", label: "Absolutely" },
  { id: "probably", label: "Probably" },
  { id: "unsure", label: "I honestly don't know" },
  { id: "no", label: "No" },
];
const GAP = [
  { id: "notime", label: "Like no time passed" },
  { id: "backup", label: "We'd pick back up fine" },
  { id: "awkward", label: "A little awkward at first" },
  { id: "strangers", label: "Basically strangers" },
];
const SHORTLIST = [
  { id: "definitely", label: "Definitely" },
  { id: "probably", label: "Probably" },
  { id: "between", label: "In between" },
  { id: "almost", label: "Almost — not quite" },
  { id: "no", label: "No" },
];
const VOLITION = [
  { id: "choose", label: "Yes — we'd plan meetups" },
  { id: "occasional", label: "I'd plan occasional meetups" },
  { id: "touch", label: "We'd stay in touch, rarely link" },
  { id: "context", label: "We wouldn't really hang out" },
];
const ATTUNE = [
  { id: "notice", label: "They'd notice before I said anything" },
  { id: "eventually", label: "They'd pick up on it eventually" },
  { id: "told", label: "Only if I told them" },
  { id: "wouldnt", label: "They wouldn't" },
];
const PHASE = [
  { id: "steady", label: "Very close" },
  { id: "wascloser", label: "We used to be closer" },
  { id: "distant", label: "Friendly but distant" },
  { id: "acquaintance", label: "More of an acquaintance" },
];
const TELL = [
  { id: "first", label: "They'd hear it from me" },
  { id: "eventually", label: "They'd find out eventually" },
  { id: "rarely", label: "I wouldn't go out of my way" },
];

const VIBE = [
  { id: "person", label: "One of my people" },
  { id: "goodtime", label: "A good time — always down" },
  { id: "easygoing", label: "Easy company — always around" },
  { id: "new", label: "Still figuring it out" },
];

const TIERS = [
  { label: "Inner circle", r: 0.22 },
  { label: "Close friends", r: 0.45 },
  { label: "Friends", r: 0.68 },
  { label: "Acquaintances", r: 0.88 },
];
const metLabel = (t: string | null) => MET_TAGS.find((m) => m.id === t)?.label ?? null;
const freqLabel = (f: string | null) => FREQS.find((x) => x.id === f)?.label ?? null;

const scoreOf = (f: Friend) => f.score ?? friendScore(f);
const tierOf = (f: Friend): 0 | 1 | 2 | 3 => friendTier(scoreOf(f));

// Friend photo: 1280px WebP q0.82 (~150-350KB) — sharp in the full-screen
// viewer, still well under the 1.2MB server cap.
async function compressPhoto(file: Blob): Promise<{ data: string; mime: string }> {
  const { data, mime } = await compressImage(file, 1280, 0.82);
  return { data, mime };
}



// Contacts Picker API (Android Chrome / WebView). Feature-detected.
interface DeviceContact {
  name?: string[];
  icon?: Blob[];
  tel?: string[];
}
const contactsApi = () =>
  (navigator as Navigator & { contacts?: { select: (p: string[], o: { multiple: boolean }) => Promise<DeviceContact[]> } }).contacts;

// Inside the Capacitor shell navigator.contacts doesn't exist — the native
// plugin's ACTION_PICK picker fills that gap first, browser API second.
async function pickDeviceContacts(multiple: boolean): Promise<DeviceContact[] | null> {
  const native = await pickContactsNative(multiple).catch(() => null);
  if (native) return native;
  const api = contactsApi();
  if (!api) return null;
  try {
    return await api.select(["name", "icon", "tel"], { multiple });
  } catch {
    return [];
  }
}

function Avatar({ f, size }: { f: Friend; size: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold"
      style={{
        width: size, height: size,
        backgroundColor: "var(--color-accent-faint)",
        color: "var(--color-accent)",
        fontSize: size * 0.42,
      }}
    >
      {f.hasPhoto || f.localPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={f.localPhoto ?? `/api/friends/${f.id}/photo?v=${Date.parse(f.updatedAt ?? "") || 0}`} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        f.name.charAt(0).toUpperCase()
      )}
    </span>
  );
}

export default function FriendsClient() {
  // Seed from the last good list — bad wifi must not blank the orbit while
  // the refresh is in flight (or dead).
  const [friends, setFriends] = useState<Friend[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("friends:list") ?? "[]") as Friend[];
    } catch {
      return [];
    }
  });
  const [syncedBirthdays, setSyncedBirthdays] = useState<Array<{ friendId: string | null; birthMonth: number; birthDay: number; birthYear: number | null }>>([]);
  const [loaded, setLoaded] = useState(false);
  // Distinguish states honestly: "offline" = no network, "server" = reached
  // but failed. Neither means "no friends".
  const [netErr, setNetErr] = useState<null | "offline" | "server">(null);
  const [sheet, setSheet] = useState<null | Friend | "new" | "self">(null);
  const [editing, setEditing] = useState(false); // view card → edit form
  const [me, setMe] = useState<{ name: string; avatarUrl: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const selfRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ data: string; mime: string; dirty: boolean }>({ data: "", mime: "", dirty: false });
  const [photoHistory, setPhotoHistory] = useState<FriendPhoto[]>([]);
  const [hangouts, setHangouts] = useState<HangoutSummary[]>([]);
  const [hangoutStats, setHangoutStats] = useState<{ total: number; last30: number; last90: number; lastAt: string | null }>({ total: 0, last30: 0, last90: 0, lastAt: null });
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [crop, setCrop] = useState<{ file: Blob; target: "friend" | "self" } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selfie, setSelfie] = useState<string | null>(null);
  const [contactHint, setContactHint] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [crews, setCrews] = useState<{ id: string; name: string; hiddenFromAll: boolean }[]>([]);
  const [newCrew, setNewCrew] = useState<{ open: boolean; name: string; hidden: boolean; saving: boolean }>({ open: false, name: "", hidden: false, saving: false });
  const [crewSheet, setCrewSheet] = useState<{ id: string; name: string; hiddenFromAll: boolean } | null>(null);
  const [crewDraft, setCrewDraft] = useState("");
  const [crewBusy, setCrewBusy] = useState(false);
  const [importReport, setImportReport] = useState<{ rows: { name: string; linked: boolean; failed: boolean }[]; truncated: number } | null>(null);
  const [importing, setImporting] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareConsent, setShareConsent] = useState(false);
  const [shareIncludeNotes, setShareIncludeNotes] = useState(true);
  const [shareSend, setShareSend] = useState<null | { loading: boolean; friends: { friendId: string; shownName: string }[] }>(null);
  const [sentEnvelope, setSentEnvelope] = useState<string | null>(null); // recipient name — drives the letter overlay
  const [shareState, setShareState] = useState<{ active: boolean; createdAt: string | null; url: string | null } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmPhotoDel, setConfirmPhotoDel] = useState<string | null>(null);
  const [crewConfirmDel, setCrewConfirmDel] = useState(false);
  const cleanSnap = useRef("");
  const openedDeepLink = useRef(false);

  const refresh = () => {
    const run = async () => {
      try {
        const r = await fetch("/api/friends", { cache: "no-store" });
        if (!r.ok) { setNetErr("server"); return; }
        const d = await r.json().catch(() => null);
        if (d?.friends) {
          // Keep just-uploaded local pixels — the fresh server row's photo URL
          // would refetch and flash while loading.
          setFriends((prev) =>
            d.friends.map((nf: Friend) => ({ ...nf, localPhoto: prev.find((o) => o.id === nf.id)?.localPhoto ?? null })),
          );
          setNetErr(null);
          try { localStorage.setItem("friends:list", JSON.stringify(d.friends)); } catch {}
        } else {
          setNetErr("server");
        }
      } catch {
        setNetErr(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "server");
      } finally {
        setLoaded(true);
      }
    };
    void run();
  };

  useEffect(() => {
    void refresh();
    fetch("/api/crews", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.crews) setCrews(d.crews); })
      .catch(() => {});
    fetch("/api/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        setSelfie(d?.avatarUrl ?? null);
        setMe({ name: d?.name ?? "You", avatarUrl: d?.avatarUrl ?? null });
      })
      .catch(() => {});
    fetch("/api/birthdays", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (Array.isArray(d?.birthdays)) setSyncedBirthdays(d.birthdays); })
      .catch(() => {});
  }, []);

  // ── Groups + orbit layout ────────────────────────────────────────
  // Crews are user-named groups; the constellation key falls back to
  // met context so ungrouped friends still cluster sensibly.
  const crewNames = crews.map((c) => c.name);
  const groups = [...new Set([...crewNames, ...friends.flatMap((f) => f.groupLabels?.length ? f.groupLabels : (f.groupLabel ? [f.groupLabel] : []))])].sort();
  const hiddenCrews = new Set(crews.filter((c) => c.hiddenFromAll).map((c) => c.name));
  // All view hides members of hidden crews; selecting the crew shows them.
  const shown = groupFilter
    ? friends.filter((f) => (f.groupLabels?.length ? f.groupLabels : (f.groupLabel ? [f.groupLabel] : [])).includes(groupFilter))
    : friends.filter((f) => {
      const labels = f.groupLabels?.length ? f.groupLabels : (f.groupLabel ? [f.groupLabel] : []);
      return labels.length === 0 || !labels.some((label) => hiddenCrews.has(label));
    });
  const clusterOf = (f: Friend) => f.groupLabels?.[0] ?? f.groupLabel ?? f.metTag ?? "";
  const photoSrc = (f: Friend) => f.localPhoto ?? `/api/friends/${f.id}/photo?v=${Date.parse(f.updatedAt ?? "") || 0}`;
  const openCrewSheet = (c: { id: string; name: string; hiddenFromAll: boolean }) => {
    setCrewSheet(c);
    setCrewDraft(c.name);
  };

  const byTier: Friend[][] = [[], [], [], []];
  shown.forEach((f) => byTier[tierOf(f)].push(f));
  byTier.forEach((ring) => ring.sort((a, b) => scoreOf(b) - scoreOf(a)));
  const nodes: { f: Friend; x: number; y: number; tier: number; crowded: boolean }[] = [];
  byTier.forEach((ring, tier) => {
    const sorted = [...ring].sort((a, b) => clusterOf(a).localeCompare(clusterOf(b)));
    const r = TIERS[tier].r * 50;
    // Packed ring → split into two staggered sub-rings so names stop colliding.
    // More than ~14 nodes per ring is where ~10 units of label width start to
    // overlap; two bands of alternating radius roughly double the breathing room.
    const bands = sorted.length > 14 ? 2 : 1;
    sorted.forEach((f, i) => {
      const band = i % bands;
      const bandCount = Math.ceil(sorted.length / bands);
      const bandIndex = Math.floor(i / bands);
      const rr = r + (bands === 2 ? (band === 0 ? -2.6 : 2.6) : 0);
      const a = (bandIndex / bandCount) * Math.PI * 2 + tier * 0.6 - Math.PI / 2 + band * 0.15;
      nodes.push({ f, x: 50 + rr * Math.cos(a), y: 50 + rr * Math.sin(a), tier, crowded: bands === 2 });
    });
  });
  const edges: [number, number][] = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (edges.length >= 48) break;
      if (clusterOf(nodes[i].f) && clusterOf(nodes[i].f) === clusterOf(nodes[j].f)) edges.push([i, j]);
    }
  }

  // ── Orbit pan/zoom — 60+ people can't all be legible at once; let the map
  // behave like a map. Wheel/pinch zooms to the pointer, drag pans, crowded
  // rings reveal names once you're zoomed in enough to read them. ──
  const [orbView, setOrbView] = useState({ k: 1, tx: 0, ty: 0 });
  const orbSvgRef = useRef<SVGSVGElement>(null);
  const orbMovedRef = useRef(false);
  const orbPointersRef = useRef(new Map<number, { x: number; y: number }>());
  const orbPinchRef = useRef<{ dist: number; k: number } | null>(null);
  const orbDragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);

  const orbPoint = (clientX: number, clientY: number) => {
    const r = orbSvgRef.current?.getBoundingClientRect();
    if (!r) return { x: 50, y: 50 };
    return { x: ((clientX - r.left) / r.width) * 100, y: ((clientY - r.top) / r.height) * 100 };
  };
  const orbZoomAt = (px: number, py: number, factor: number) => {
    setOrbView((v) => {
      const k = Math.min(4, Math.max(1, v.k * factor));
      const s = k / v.k;
      return { k, tx: Math.max(-150, Math.min(150, px - (px - v.tx) * s)), ty: Math.max(-150, Math.min(150, py - (py - v.ty) * s)) };
    });
  };
  useEffect(() => {
    const el = orbSvgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbMovedRef.current = true;
      const p = orbPoint(e.clientX, e.clientY);
      orbZoomAt(p.x, p.y, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const orbPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    orbPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    orbMovedRef.current = false;
    if (orbPointersRef.current.size === 1) {
      orbDragRef.current = { x: e.clientX, y: e.clientY, tx: orbView.tx, ty: orbView.ty };
    } else if (orbPointersRef.current.size === 2) {
      const [a, b] = [...orbPointersRef.current.values()];
      orbPinchRef.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: orbView.k };
      orbDragRef.current = null;
    }
  };
  const orbPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!orbPointersRef.current.has(e.pointerId)) return;
    orbPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (orbPinchRef.current && orbPointersRef.current.size === 2) {
      const [a, b] = [...orbPointersRef.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const p = orbPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
      orbMovedRef.current = true;
      orbZoomAt(p.x, p.y, dist / orbPinchRef.current.dist * (orbPinchRef.current.k / orbView.k));
      return;
    }
    const drag = orbDragRef.current;
    if (!drag) return;
    const r = orbSvgRef.current?.getBoundingClientRect();
    if (!r) return;
    const dx = ((e.clientX - drag.x) / r.width) * 100, dy = ((e.clientY - drag.y) / r.height) * 100;
    if (Math.abs(dx) + Math.abs(dy) > 1.5) orbMovedRef.current = true;
    if (orbMovedRef.current) {
      setOrbView((v) => ({ ...v, tx: Math.max(-150, Math.min(150, drag.tx + dx)), ty: Math.max(-150, Math.min(150, drag.ty + dy)) }));
    }
  };
  const orbPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    orbPointersRef.current.delete(e.pointerId);
    if (orbPointersRef.current.size < 2) orbPinchRef.current = null;
    if (orbPointersRef.current.size === 0) orbDragRef.current = null;
  };
  const orbClick = (f: Friend) => { if (!orbMovedRef.current) openSheet(f); };

  // ── Sheet state ──────────────────────────────────────────────────
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [metTag, setMetTag] = useState<string | null>(null);
  const [metDetail, setMetDetail] = useState("");
  const [phone, setPhone] = useState("");
  const [freq, setFreq] = useState<string | null>(null);
  const [years, setYears] = useState<string | null>(null);
  const [trust, setTrust] = useState<string | null>(null);
  const [openness, setOpenness] = useState<string | null>(null);
  const [miss, setMiss] = useState<string | null>(null);
  const [tell, setTell] = useState<string | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [vibe, setVibe] = useState<string | null>(null);
  const [sacrifice, setSacrifice] = useState<string | null>(null);
  const [loyalty, setLoyalty] = useState<string | null>(null);
  const [gap, setGap] = useState<string | null>(null);
  const [plans, setPlans] = useState<string | null>(null);
  const [hangout, setHangout] = useState<string | null>(null);
  const [shortlist, setShortlist] = useState<string | null>(null);
  const [volition, setVolition] = useState<string | null>(null);
  const [attune, setAttune] = useState<string | null>(null);
  const [groupLabel, setGroupLabel] = useState("");
  const [groupLabels, setGroupLabels] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [notes, setNotes] = useState("");

  function openSheet(f: Friend | "new" | "self" | null) {
    setSheet(f);
    setEditing(f === "new"); // existing friends open in view mode
    setStep(0);
    setError(null);
    setContactHint(null);
    setPhoto({ data: "", mime: "", dirty: false });
    setPhotoHistory([]);
    setConfirmRemove(false);
    setConfirmDiscard(false);
    setConfirmPhotoDel(null);
    setShareConsent(false);
    setShareState(null);
    if (f && f !== "new" && f !== "self") {
      const parts = f.name.split(" ");
      setFirstName(parts[0] ?? "");
      setLastName(parts.slice(1).join(" "));
      setMetTag(f.metTag); setMetDetail(f.metDetail ?? "");
      setFreq(f.talkFreq); setYears(f.knownYears); setTrust(f.trust); setOpenness(f.openness);
      setMiss(f.miss); setTell(f.tell); setPhase(f.phase); setVibe(f.vibe);
      setSacrifice(f.sacrifice); setLoyalty(f.loyalty); setGap(f.gap);
      setPlans(f.plans); setHangout(f.hangout); setShortlist(f.shortlist);
      setVolition(f.volition); setAttune(f.attune);
      setGroupLabel(f.groupLabel ?? "");
      setGroupLabels(f.groupLabels?.length ? f.groupLabels : (f.groupLabel ? [f.groupLabel] : []));
      setPhone(f.phone ?? "");
      setNotes(f.notes ?? "");
      fetch(`/api/friends/${f.id}/photos`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setPhotoHistory(Array.isArray(d?.photos) ? d.photos : []))
        .catch(() => setPhotoHistory([]));
      fetch(`/api/friends/${f.id}/hangouts`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { setHangouts(Array.isArray(d?.hangouts) ? d.hangouts : []); setHangoutStats(d?.stats ?? { total: 0, last30: 0, last90: 0, lastAt: null }); })
        .catch(() => { setHangouts([]); setHangoutStats({ total: 0, last30: 0, last90: 0, lastAt: null }); });
      fetch(`/api/friends/${f.id}/share`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => setShareState(d && typeof d.active === "boolean" ? { active: d.active, createdAt: d.createdAt ?? null, url: null } : { active: false, createdAt: null, url: null }))
        .catch(() => setShareState(null));
    } else {
      setFirstName(""); setLastName("");
      setMetTag(null); setMetDetail(""); setFreq(null);
      setYears(null); setTrust(null); setOpenness(null); setMiss(null); setTell(null); setPhase(null); setVibe(null); setGroupLabel("");
      setSacrifice(null); setLoyalty(null); setGap(null); setPlans(null); setHangout(null); setShortlist(null);
      setVolition(null); setAttune(null);
      setPhone(""); setNotes(""); setGroupLabels([]);
    }
  }

  // ── Dirty-sheet guard — the edit form is ~20 fields; a stray backdrop
  // tap must not silently discard it. Snapshot on open, confirm on dismiss.
  const formSnap = () => JSON.stringify({
    firstName, lastName, metTag, metDetail, phone, freq, years, trust, openness,
    miss, tell, phase, vibe, sacrifice, loyalty, gap, plans, hangout, shortlist,
    volition, attune, groupLabel, groupLabels, notes,
  });
  useEffect(() => {
    if (sheet) cleanSnap.current = formSnap();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- snapshot only when the sheet identity changes
  }, [sheet]);
  const isDirty = () => photo.dirty || formSnap() !== cleanSnap.current;
  const requestCloseSheet = () => {
    if (isDirty()) setConfirmDiscard(true);
    else openSheet(null);
  };

  useEffect(() => {
    if (openedDeepLink.current || friends.length === 0) return;
    const id = new URLSearchParams(window.location.search).get("friend");
    if (!id) return;
    const friend = friends.find((item) => item.id === id);
    if (friend) {
      openedDeepLink.current = true;
      Promise.resolve().then(() => openSheet(friend));
    }
  }, [friends]);

  // Photo pick: in the APK the WebView file-chooser mangles provider URIs
  // (Google Photos, images saved from Messages) — the native picker decodes
  // and re-encodes them instead. Web/iOS keep the file input.
  async function pickPhoto(target: "friend" | "self") {
    const blob = await pickImageNative().catch(() => null);
    // undefined = not in the Android shell → web file input. null = picker
    // cancelled or failed → do nothing, don't stack a second picker on top.
    if (blob === undefined) { (target === "self" ? selfRef : fileRef).current?.click(); return; }
    if (blob) setCrop({ file: blob, target });
  }

  async function pickFromContacts() {
    const list = await pickDeviceContacts(false);
    if (list === null) {
      setContactHint("Your device doesn't have a contacts picker.");
      return;
    }
    try {
      const [c] = list;
      if (!c) return;
      const full = (c.name?.[0] ?? "").trim();
      if (full) {
        const parts = full.split(/\s+/);
        setFirstName(parts[0] ?? "");
        setLastName(parts.slice(1).join(" "));
      }
      const tel = c.tel?.[0]?.trim();
      if (tel) setPhone(tel.slice(0, 40));
      const icon = c.icon?.[0];
      // An undecodable icon shouldn't lose the name/number already filled.
      if (icon) {
        const photo = await compressPhoto(icon).catch(() => null);
        if (photo) setPhoto({ ...photo, dirty: true });
      }
    } catch {
      // User dismissed the picker or denied access — nothing to do.
    }
  }

  // Multi-import (new-friend flow): pick several contacts; each becomes a
  // friend unless its number already belongs to one. The OS picker can't
  // enumerate or annotate the address book, so "already linked" is reported
  // after the pick, matched on normalized digits.
  async function importFromContacts() {
    const list = await pickDeviceContacts(true);
    if (list === null) {
      setContactHint("Your device doesn't have a contacts picker.");
      return;
    }
    setImporting(true);
    try {
      const picked = list;
      if (!picked?.length) return;
      const norm = (p?: string) => (p ?? "").replace(/\D/g, "").slice(-10);
      const existing = new Set(friends.map((f) => norm(f.phone ?? "")).filter(Boolean));
      const existingNames = new Set(friends.map((f) => f.name.trim().toLowerCase()));
      // Dedupe first (also inside the batch itself), then create in parallel —
      // 25 sequential POSTs each with a photo-compress was the slow path.
      const IMPORT_MAX = 25;
      const truncated = Math.max(0, picked.length - IMPORT_MAX);
      const toCreate: { name: string; tel: string | null; icon?: Blob }[] = [];
      const rows: { name: string; linked: boolean; failed: boolean }[] = [];
      for (const c of picked.slice(0, IMPORT_MAX)) {
        const name = (c.name?.[0] ?? "").trim().slice(0, 80);
        if (!name) continue;
        const tel = c.tel?.[0]?.trim().slice(0, 40) ?? null;
        if ((tel && existing.has(norm(tel))) || existingNames.has(name.toLowerCase())) {
          rows.push({ name, linked: true, failed: false });
          continue;
        }
        toCreate.push({ name, tel, icon: c.icon?.[0] });
        if (tel) existing.add(norm(tel));
        existingNames.add(name.toLowerCase());
      }
      await Promise.all(toCreate.map(async (c) => {
        const photo = c.icon ? await compressPhoto(c.icon).catch(() => null) : null;
        const r = await fetch("/api/friends", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: c.name, phone: c.tel,
            ...(photo ? { photo: photo.data, photoMime: photo.mime } : {}),
          }),
        }).catch(() => null);
        // Failed POSTs are reported, not swallowed — silent drops read as
        // "import worked" and that's a lie.
        rows.push({ name: c.name, linked: false, failed: !r?.ok });
      }));
      if (rows.length || truncated > 0) {
        setImportReport({ rows, truncated });
        void refresh();
      }
    } catch {
      // User dismissed the picker or denied access — nothing to do.
    } finally {
      setImporting(false);
    }
  }

  async function save() {
    const n = `${firstName.trim()} ${lastName.trim()}`.trim();
    if (!n) { setError("Give them a name."); return; }
    setSaving(true);
    setError(null);
    try {
      const editing = sheet !== "new" && sheet !== "self" && sheet !== null;
      const payload: Record<string, unknown> = {
        name: n, metTag, metDetail: metDetail || null, talkFreq: freq,
        // Never fabricate duration — a childhood friend isn't automatically
        // "7+ years"; unanswered stays unanswered.
        knownYears: years,
        trust, openness, miss, tell, phase, vibe,
        sacrifice, loyalty, gap, plans, hangout, shortlist, volition, attune,
        groupLabel: groupLabels[0] || groupLabel.trim() || null, groupLabels,
        // Normalize to digits + optional leading + so dedupe matching works.
        phone: phone.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "") || null,
        notes: notes || null,
      };
      if (photo.dirty) {
        payload.photo = photo.data || null;
        payload.photoMime = photo.mime || null;
      }
      const localPhoto = photo.dirty && photo.data ? `data:${photo.mime};base64,${photo.data}` : undefined;
      if (editing) {
        // Instant update — apply the row locally (new photo pixels included),
        // close the sheet, and let the PATCH sync in the background.
        const id = (sheet as Friend).id;
        const prevRow = friends.find((f) => f.id === id);
        const merged = prevRow ? { ...prevRow, ...payload, hasPhoto: localPhoto ? true : photo.dirty ? false : prevRow.hasPhoto, localPhoto: localPhoto ?? prevRow.localPhoto, updatedAt: new Date().toISOString() } : null;
        if (merged) {
          merged.score = friendScore(merged as Parameters<typeof friendScore>[0]);
          setFriends((fs) => fs.map((f) => (f.id === id ? (merged as Friend) : f)));
        }
        openSheet(null);
        try {
          const r = await fetch("/api/friends", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, ...payload }),
          });
          if (!r.ok) throw new Error("save");
          void refresh();
        } catch {
          if (prevRow) setFriends((fs) => fs.map((f) => (f.id === id ? prevRow : f)));
          setContactHint("Couldn't save that — check your connection.");
        }
        return;
      }
      const r = await fetch("/api/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok) { setError(d?.error ?? "Couldn't save."); return; }
      openSheet(null);
      void refresh();
    } finally {
      setSaving(false);
    }
  }

  async function editHistoryPhoto(photoId: string) {
    if (!sheet || sheet === "new" || sheet === "self") return;
    try {
      const response = await fetch(`/api/friends/${sheet.id}/photos/${photoId}`);
      if (!response.ok) return;
      const blob = await response.blob();
      setCrop({ file: new File([blob], "friend-photo.jpg", { type: blob.type || "image/jpeg" }), target: "friend" });
    } catch {
      setContactHint("Couldn't open that photo.");
    }
  }

  async function deleteHistoryPhoto(photoId: string) {
    if (!sheet || sheet === "new" || sheet === "self") return;
    const res = await fetch(`/api/friends/${sheet.id}/photos?photoId=${encodeURIComponent(photoId)}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      setPhotoHistory((photos) => photos.filter((photo) => photo.id !== photoId));
      setConfirmPhotoDel(null);
    } else {
      setContactHint("Couldn't delete that photo — try again.");
    }
  }

  // The link exposes name, crew, where-they-met tag, and photos — nothing
  // else. The owner sees that list (and says yes) before a link exists.
  async function createShareLink() {
    if (!sheet || sheet === "new" || sheet === "self") return;
    setShareBusy(true);
    try {
      const response = await fetch(`/api/friends/${sheet.id}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skin: currentSkin(), includeNotes: shareIncludeNotes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.url) throw new Error("share");
      setShareState({ active: true, createdAt: new Date().toISOString(), url: data.url });
      setShareConsent(false);
      const nav = navigator as unknown as { share?: (data: ShareData) => Promise<void>; clipboard?: Clipboard };
      const shareFn = nav.share;
      if (typeof shareFn === "function") {
        await shareFn({ title: `${sheet.name} · Waqt`, url: data.url }).catch(() => {});
        setContactHint("Share sheet opened — the link is also below.");
      } else {
        await copyShareLink(data.url);
      }
    } catch {
      setContactHint("Couldn't create the share link — check your connection.");
    } finally {
      setShareBusy(false);
    }
  }

  const currentSkin = () => {
    const skin = typeof document !== "undefined" ? document.documentElement.getAttribute("data-skin") : null;
    return skin === "classic" || skin === "sketchbook" ? skin : undefined;
  };

  // The link lands inside Waqt itself — a message to an accepted prayer
  // friend. The envelope overlay is the send confirmation.
  async function sendToWaqtAccount(userId: string, name: string) {
    if (!sheet || sheet === "new" || sheet === "self") return;
    setShareBusy(true);
    try {
      const response = await fetch(`/api/friends/${sheet.id}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skin: currentSkin(), includeNotes: shareIncludeNotes }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.url) throw new Error("share");
      const sent = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          friendId: userId,
          content: `I made you a friend profile — it's yours to keep: ${data.url}`,
          attachment: { kind: "friend-share", url: data.url, name: sheet.name, skin: currentSkin() },
        }),
      }).catch(() => null);
      if (!sent?.ok) throw new Error("message");
      setShareState({ active: true, createdAt: new Date().toISOString(), url: data.url });
      setShareConsent(false);
      setShareSend(null);
      setSentEnvelope(name);
    } catch {
      setContactHint("Couldn't send it to their account — try the link instead.");
    } finally {
      setShareBusy(false);
    }
  }

  async function loadPrayerFriends() {
    setShareSend({ loading: true, friends: [] });
    const res = await fetch("/api/prayer-friends", { cache: "no-store" }).catch(() => null);
    const data = res?.ok ? await res.json().catch(() => []) : [];
    const friends = Array.isArray(data)
      ? data.filter((f) => typeof f?.id === "string").map((f) => ({ friendId: f.id as string, shownName: String(f.shownName ?? f.firstName ?? f.displayName ?? "Friend") }))
      : [];
    setShareSend({ loading: false, friends });
  }

  // Claim "copied" only when the clipboard actually holds the link —
  // otherwise the URL stays on screen so it can be copied by hand.
  async function copyShareLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      const back = await navigator.clipboard.readText().catch(() => null);
      setContactHint(back === url ? "Link copied." : "Link created — copy it below.");
    } catch {
      setContactHint("Link created — copy it below.");
    }
  }

  async function revokeShareLink() {
    if (!sheet || sheet === "new" || sheet === "self") return;
    setShareBusy(true);
    const res = await fetch(`/api/friends/${sheet.id}/share`, { method: "DELETE" }).catch(() => null);
    setShareBusy(false);
    if (res?.ok) {
      setShareState((s) => ({ active: false, createdAt: s?.createdAt ?? null, url: null }));
      setContactHint("Share link turned off — old links stop working.");
    } else {
      setContactHint("Couldn't turn the link off — check your connection.");
    }
  }

  async function starHistoryPhoto(photoId: string) {
    if (!sheet || sheet === "new" || sheet === "self") return;
    const res = await fetch(`/api/friends/${sheet.id}/photos`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photoId }),
    }).catch(() => null);
    if (!res?.ok) {
      setContactHint("Couldn't set that as the profile photo.");
      return;
    }
    setPhotoHistory((photos) => photos.map((photo) => ({ ...photo, isCurrent: photo.id === photoId })));
    setFriends((all) => all.map((friend) => friend.id === sheet.id ? { ...friend, hasPhoto: true, updatedAt: new Date().toISOString(), localPhoto: `/api/friends/${sheet.id}/photos/${photoId}` } : friend));
  }

  async function remove() {
    if (sheet === "new" || sheet === "self" || !sheet) return;
    setSaving(true);
    const res = await fetch(`/api/friends?id=${sheet.id}`, { method: "DELETE" }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      // Failure stays on the sheet — never close and pretend it worked.
      setError(`Couldn't remove ${sheet.name.split(" ")[0]} — check your connection and try again.`);
      return;
    }
    openSheet(null);
    void refresh();
  }

  const inputStyle: React.CSSProperties = {
    backgroundColor: "var(--color-paper-2)",
    border: "1px solid var(--color-paper-3)",
    color: "var(--color-ink)",
  };
  const chip = (on: boolean): React.CSSProperties => ({
    backgroundColor: on ? "var(--color-ink)" : "var(--color-paper-2)",
    color: on ? "var(--color-paper)" : "var(--color-ink-soft)",
    border: `1px solid ${on ? "var(--color-ink)" : "var(--color-paper-3)"}`,
  });
  const qlabel: React.CSSProperties = {
    color: "var(--color-ink-muted)",
    display: "block",
  };

  const previewScore = friendScore({ talkFreq: freq, knownYears: years, trust, openness, miss, tell, phase, vibe, metTag, sacrifice, loyalty, gap, plans, hangout, shortlist, volition, attune });
  const previewTier = TIERS[friendTier(previewScore)];

  // ── Stepped questionnaire — one question at a time ───────────────
  const steps = [
    { id: "met", q: "How do you know them?", answered: !!metTag },
    { id: "vibe", q: "What are they to you, really?", answered: !!vibe },
    ...(metTag === "childhood" ? [] : [{ id: "years", q: "How long have you known them?", answered: !!years }]),
    { id: "freq", q: "How often do you actually see or talk?", answered: !!freq },
    { id: "hangout", q: "When you hang out, what's it usually?", answered: !!hangout },
    { id: "plans", q: "Who usually makes the plans?", answered: !!plans },
    { id: "volition", q: "If you stopped sharing the same place — class, work, the block — what would happen?", answered: !!volition },
    { id: "trust", q: "It's 3am and you actually need help — do they get the call?", answered: !!trust },
    { id: "sacrifice", q: "They need real help — moving day, a ride, a favor that costs you. What happens?", answered: !!sacrifice },
    { id: "open", q: "How much of your real life do they know — problems, family, what you're actually dealing with?", answered: !!openness },
    { id: "tell", q: "When something big happens in your life, do they hear it from you?", answered: !!tell },
    { id: "loyalty", q: "If people were talking about you behind your back — would they defend you?", answered: !!loyalty },
    { id: "attune", q: "If you were having a rough week and didn't say anything — would they notice?", answered: !!attune },
    { id: "gap", q: "If you didn't speak for two months, then saw them — what would it be?", answered: !!gap },
    { id: "shortlist", q: "The short list — the people who actually matter. Do they make it?", answered: !!shortlist },
    { id: "phase", q: "Where does this friendship stand right now?", answered: !!phase },
  ];
  const cur = Math.min(step, steps.length - 1);
  const nextStep = () => setTimeout(() => setStep(Math.min(cur + 1, steps.length - 1)), 240);
  const pick = (set: (v: string | null) => void, curVal: string | null, v: string) => () => {
    set(curVal === v ? null : v);
    if (curVal !== v) nextStep();
  };
  const chipsRow = (options: { id: string; label: string }[], curVal: string | null, set: (v: string | null) => void) => (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.id} onClick={pick(set, curVal, o.id)} className="rounded-full px-3.5 py-2 text-xs font-semibold" style={chip(curVal === o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-dvh" style={{ backgroundColor: "var(--color-paper)" }}>
      {/* Header */}
      <div
        className="sticky top-0 z-20 border-b backdrop-blur-md"
        style={{
          borderColor: "var(--color-paper-3)",
          backgroundColor: "color-mix(in oklab, var(--color-paper) 82%, transparent)",
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link
            href="/calendar/day"
            className="flex items-center justify-center rounded-full transition-colors hover:bg-[var(--color-paper-2)]"
            style={{ color: "var(--color-ink-muted)", minHeight: 40, minWidth: 40 }}
            aria-label="Back to home"
          >
            <ArrowLeft className="h-4.5 w-4.5" />
          </Link>
          <h1 className="sk-title flex-1 text-center text-xl font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>friends</h1>
          <span className="sk-topchip">{friends.length} people</span>
        </div>
      </div>

      <div className="sk-page-friends mx-auto w-full max-w-3xl px-4 pb-24 sm:px-6">
        {contactHint && !sheet && (
          <p className="mt-3 text-xs" style={{ color: "var(--color-ink-muted)" }}>{contactHint}</p>
        )}
        {/* ── Group filter ── */}
        {groups.length > 0 && (
          <div className="sk-segment mt-3 flex gap-1.5 overflow-x-auto pb-1" style={{ scrollbarWidth: "none" }}>
            {["__all__", ...groups].map((g) => {
              const on = (g === "__all__") === !groupFilter;
              const crew = g !== "__all__" ? crews.find((c) => c.name === g) : null;
              return (
                <button
                  key={g}
                  onClick={() => {
                    if (g === "__all__") { setGroupFilter(null); return; }
                    // Tap a selected crew again to open its editor.
                    if (crew && groupFilter === g) openCrewSheet(crew);
                    else setGroupFilter(g);
                  }}
                  aria-pressed={on}
                  className="flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: on ? "var(--color-ink)" : "var(--color-paper-2)",
                    color: on ? "var(--color-paper)" : "var(--color-ink-soft)",
                    border: `1px solid ${on ? "var(--color-ink)" : "var(--color-paper-3)"}`,
                  }}
                >
                  {g === "__all__" ? "All" : g}
                  {crew?.hiddenFromAll && <EyeOff className="h-3 w-3 opacity-70" />}
                  {crew && on && <Pencil className="h-3 w-3 opacity-60" />}
                </button>
              );
            })}
          </div>
        )}

        {/* ── The map ── */}
        {(friends.length > 0 || loaded) && (
          <div className="relative mx-auto mt-4 aspect-square w-full max-w-md">
            {/* The orbit is decorative-fast for sighted users; every node is
                also keyboard-focusable, and the tier lists below are the full
                accessible equivalent. */}
            <svg
              ref={orbSvgRef}
              viewBox="0 0 100 100"
              className="sk-orb h-full w-full touch-none"
              role="group" aria-label="Friend orbit map — drag to pan, pinch or scroll to zoom"
              onPointerDown={orbPointerDown}
              onPointerMove={orbPointerMove}
              onPointerUp={orbPointerUp}
              onPointerCancel={orbPointerUp}
            >
              <g transform={`translate(${orbView.tx} ${orbView.ty}) scale(${orbView.k})`}>
              {TIERS.map((t, i) => (
                <circle key={i} className="sk-ring" cx="50" cy="50" r={t.r * 50} fill="none" stroke="var(--color-paper-3)" strokeWidth="0.3" />
              ))}
              {edges.map(([a, b], k) => (
                <line
                  key={k}
                  x1={nodes[a].x} y1={nodes[a].y} x2={nodes[b].x} y2={nodes[b].y}
                  stroke="var(--color-paper-3)" strokeWidth="0.25"
                />
              ))}
              {/* You — tap opens your card */}
              <g
                className="sk-you"
                onClick={() => { if (!orbMovedRef.current) openSheet("self"); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSheet("self"); } }}
                role="button" tabIndex={0} aria-label="Your card"
                style={{ cursor: "pointer" }}
              >
                <circle cx="50" cy="50" r="6" fill="transparent" />
                <clipPath id="self-clip"><circle cx="50" cy="50" r="4" /></clipPath>
                {selfie ? (
                  <image href={selfie} x="46" y="46" width="8" height="8" clipPath="url(#self-clip)" preserveAspectRatio="xMidYMid slice" />
                ) : (
                  <circle cx="50" cy="50" r="3.4" fill="var(--color-accent)" />
                )}
                <circle cx="50" cy="50" r={selfie ? 4 : 3.4} fill="none" stroke="var(--color-accent)" strokeWidth="0.35" />
                <text x="50" y="56.5" textAnchor="middle" fontSize="3" fill="var(--color-ink-muted)" fontWeight="600">you</text>
              </g>
              {nodes.map((n, i) => (
                <g
                  key={n.f.id}
                  className="sk-nd"
                  onClick={() => orbClick(n.f)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSheet(n.f); } }}
                  role="button" tabIndex={0} aria-label={`${n.f.name} — ${TIERS[n.tier].label}`}
                  style={{ cursor: "pointer" }}
                >
                  {/* invisible 6-unit hit ring — the 3px glyph stays small, the target doesn't */}
                  <circle cx={n.x} cy={n.y} r="6" fill="transparent" />
                  <clipPath id={`fc-${i}`}><circle cx={n.x} cy={n.y} r="3" /></clipPath>
                  {n.f.hasPhoto ? (
                    <image href={photoSrc(n.f)} x={n.x - 3} y={n.y - 3} width="6" height="6" clipPath={`url(#fc-${i})`} preserveAspectRatio="xMidYMid slice" />
                  ) : (
                    <>
                      <circle
                        cx={n.x} cy={n.y} r="3"
                        fill="var(--color-paper-2)" stroke="var(--color-accent)" strokeWidth="0.4"
                      />
                      <text x={n.x} y={n.y + 1.1} textAnchor="middle" fontSize="2.6" fill="var(--color-accent)" fontWeight="700">
                        {n.f.name.charAt(0).toUpperCase()}
                      </text>
                    </>
                  )}
                  <circle cx={n.x} cy={n.y} r="3" fill="none" stroke="var(--color-accent)" strokeWidth="0.35" />
                  {(!n.crowded || orbView.k >= 1.6) && (
                    <text x={n.x} y={n.y + 5.4} textAnchor="middle" fontSize="2.2" fill="var(--color-ink-muted)">
                      {n.f.name.split(" ")[0]}
                    </text>
                  )}
                </g>
              ))}
              </g>
            </svg>
            {orbView.k > 1.01 && (
              <button
                type="button"
                onClick={() => setOrbView({ k: 1, tx: 0, ty: 0 })}
                className="absolute bottom-1 right-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold"
                style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink-muted)" }}
              >
                reset map
              </button>
            )}
            <p className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 text-center text-[9px] uppercase tracking-widest" style={{ color: "var(--color-ink-muted)" }}>
              your orbit
            </p>
          </div>
        )}
        {(friends.length > 0 || loaded) && (
          <div className="mt-4 flex justify-center gap-2">
            <button
              onClick={importFromContacts}
              disabled={importing}
              className="sk-chip flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
              style={{ color: "var(--color-ink-muted)", border: "1px solid var(--color-paper-3)" }}
            >
              <ContactRound className="h-3.5 w-3.5" /> {importing ? "importing…" : "import"}
            </button>
            <button
              onClick={() => openSheet("new")}
              className="sk-primary flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-opacity hover:opacity-80"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              <Plus className="h-3.5 w-3.5" /> add
            </button>
          </div>
        )}
        <input
          ref={selfRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) setCrop({ file: f, target: "self" });
          }}
        />

        {/* ── Tier lists ── */}
        {TIERS.map((t, i) => {
          const ring = byTier[i];
          if (ring.length === 0) return null;
          return (
            <section key={t.label} className="mt-7">
              <h2 className="mb-1 flex items-baseline gap-2 text-sm font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
                {t.label}
                <span className="text-[10px] font-medium" style={{ color: "var(--color-ink-muted)" }}>{ring.length}</span>
              </h2>
              <div>
                {ring.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => openSheet(f)}
                    className="sk-frow flex w-full items-center gap-3 border-b py-3 text-left last:border-b-0"
                    style={{ borderColor: "var(--color-paper-3)" }}
                  >
                    <Avatar f={f} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{f.name}</span>
                      <span className="block truncate text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                        {[f.groupLabel, metLabel(f.metTag), f.metDetail, freqLabel(f.talkFreq) && `talks ${freqLabel(f.talkFreq)?.toLowerCase()}`]
                          .filter(Boolean).join(" · ") || "no details yet"}
                      </span>
                    </span>
                    {f.notes && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: "var(--color-accent)" }} title="has notes" />}
                  </button>
                ))}
              </div>
            </section>
          );
        })}

        {/* First-load skeleton — mirrors the orbit + tier rows it replaces */}
        {!loaded && friends.length === 0 && (
          <div aria-hidden="true" className="animate-pulse">
            <div className="mx-auto mt-4 aspect-square w-full max-w-md rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }} />
            {[0, 1, 2].map((i) => (
              <div key={i} className="mt-7">
                <div className="mb-2 h-3 w-24 rounded" style={{ backgroundColor: "var(--color-paper-2)" }} />
                <div className="flex items-center gap-3 py-3">
                  <div className="h-10 w-10 rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }} />
                  <div className="flex-1">
                    <div className="h-3 w-32 rounded" style={{ backgroundColor: "var(--color-paper-2)" }} />
                    <div className="mt-1.5 h-2 w-20 rounded" style={{ backgroundColor: "var(--color-paper-2)" }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {loaded && netErr && friends.length === 0 && (
          <div className="flex flex-col items-center pt-6 pb-14 text-center">
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>
              {netErr === "offline" ? "You\u2019re offline" : "Couldn\u2019t reach the server"}
            </p>
            <p className="mt-1 max-w-52 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              {netErr === "offline"
                ? "Your friends will be here when you\u2019re back online."
                : "Something went wrong on our side — your friends are still there. Try again in a moment."}
            </p>
            <button
              onClick={() => { setLoaded(false); refresh(); }}
              className="sk-primary mt-4 rounded-full px-5 py-2 text-xs font-bold"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              Retry
            </button>
          </div>
        )}
        {loaded && netErr && friends.length > 0 && (
          <p className="mt-3 text-center text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
            {netErr === "offline" ? "Offline — showing your saved friends." : "Couldn\u2019t refresh — showing your saved friends."}
          </p>
        )}
        {loaded && !netErr && friends.length === 0 && (
          <div className="flex flex-col items-center pt-6 pb-14 text-center">
            <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>It&rsquo;s just you out here</p>
            <p className="mt-1 max-w-52 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Add the people who matter — the closer they are, the tighter their orbit.
            </p>
            <button
              onClick={() => openSheet("new")}
              className="sk-primary mt-4 rounded-full px-5 py-2 text-xs font-bold"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              Add your first friend
            </button>
          </div>
        )}
      </div>

      {/* ── Crew sheet ── */}
      {crewSheet && (() => {
        const members = friends.filter((f) => f.groupLabel === crewSheet.name);
        const saveCrew = async (patch: Record<string, unknown>) => {
          setCrewBusy(true);
          const r = await fetch("/api/crews", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: crewSheet.id, ...patch }),
          }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
          setCrewBusy(false);
          if (!r?.crew) return;
          setCrews((cs) => cs.map((c) => (c.id === r.crew.id ? r.crew : c)).sort((a, b) => a.name.localeCompare(b.name)));
          setCrewSheet(r.crew);
          setCrewDraft(r.crew.name);
          if (r.crew.name !== crewSheet.name) {
            // Rename propagated server-side — refresh friend labels + filter.
            setFriends((fs) => fs.map((f) => (f.groupLabel === crewSheet.name ? { ...f, groupLabel: r.crew.name } : f)));
            if (groupFilter === crewSheet.name) setGroupFilter(r.crew.name);
          }
        };
        return (
          <div
            className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center"
            style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
            onClick={() => { setCrewSheet(null); setCrewConfirmDel(false); }}
          >
            <div
              className="w-full max-w-md rounded-t-3xl px-5 pb-8 pt-4 sm:rounded-3xl"
              style={{ backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.22s ease-out" }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-4 h-1 w-9 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
              <div className="mb-4 flex items-center gap-2">
                <input
                  value={crewDraft}
                  onChange={(e) => setCrewDraft(e.target.value.slice(0, 60))}
                  onBlur={() => { const n = crewDraft.trim(); if (n && n !== crewSheet.name) void saveCrew({ name: n }); }}
                  onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                  className="min-w-0 flex-1 rounded-xl px-3 py-2 text-base font-bold tracking-tight outline-none"
                  style={inputStyle}
                />
                <button onClick={() => { setCrewSheet(null); setCrewConfirmDel(false); }} className="flex items-center justify-center rounded-full" style={{ color: "var(--color-ink-muted)", minHeight: 36, minWidth: 36 }} aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                {members.length === 1 ? "1 person" : `${members.length} people`}
              </p>
              {members.length > 0 && (
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {members.map((f) => (
                    <button
                      key={f.id}
                      // One overlay deep ever — swap sheets, don't stack them.
                      onClick={() => { setCrewSheet(null); setCrewConfirmDel(false); openSheet(f); }}
                      className="rounded-full px-3 py-1.5 text-xs font-semibold"
                      style={{ backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                    >
                      {f.name.split(" ")[0]}
                    </button>
                  ))}
                </div>
              )}

              <button
                onClick={() => void saveCrew({ hiddenFromAll: !crewSheet.hiddenFromAll })}
                disabled={crewBusy}
                className="mb-3 flex w-full items-center justify-between rounded-xl px-3.5 py-3 text-left disabled:opacity-50"
                style={{ backgroundColor: "var(--color-paper-2)" }}
                role="switch"
                aria-checked={crewSheet.hiddenFromAll}
              >
                <span>
                  <span className="block text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Hide from All</span>
                  <span className="block text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    Members only show when this crew is selected
                  </span>
                </span>
                <span
                  className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
                  style={{ backgroundColor: crewSheet.hiddenFromAll ? "var(--color-accent)" : "var(--color-paper-3)" }}
                >
                  <span
                    className="absolute top-0.5 h-5 w-5 rounded-full transition-all"
                    style={{ left: crewSheet.hiddenFromAll ? 22 : 2, backgroundColor: "var(--color-paper)" }}
                  />
                </span>
              </button>

              {crewConfirmDel ? (
                <div className="rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                  <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Delete “{crewSheet.name}”?</p>
                  <p className="mt-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>The people stay — just the crew is removed.</p>
                  <div className="mt-2.5 flex gap-2">
                    <button
                      onClick={() => setCrewConfirmDel(false)}
                      disabled={crewBusy}
                      className="flex-1 rounded-lg py-2 text-xs font-bold"
                      style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={async () => {
                        setCrewBusy(true);
                        const res = await fetch(`/api/crews?id=${crewSheet.id}`, { method: "DELETE" }).catch(() => null);
                        setCrewBusy(false);
                        if (!res?.ok) { setContactHint(`Couldn't delete “${crewSheet.name}” — try again.`); return; }
                        setCrews((cs) => cs.filter((c) => c.id !== crewSheet.id));
                        setFriends((fs) => fs.map((f) => (f.groupLabel === crewSheet.name ? { ...f, groupLabel: null } : f)));
                        if (groupFilter === crewSheet.name) setGroupFilter(null);
                        setCrewConfirmDel(false);
                        setCrewSheet(null);
                      }}
                      disabled={crewBusy}
                      className="flex-1 rounded-lg py-2 text-xs font-bold disabled:opacity-50"
                      style={{ backgroundColor: "var(--color-error, #b42318)", color: "var(--color-paper)" }}
                    >
                      {crewBusy ? "Deleting…" : "Delete crew"}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setCrewConfirmDel(true)}
                  disabled={crewBusy}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold disabled:opacity-50"
                  style={{ color: "var(--color-error, #b42318)", border: "1px solid var(--color-paper-3)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete crew
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* ── Contact import report ── */}
      {importReport && (
        <div
          className="fixed inset-0 z-[110] flex items-end justify-center sm:items-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={() => setImportReport(null)}
        >
          <div
            className="max-h-[70dvh] w-full max-w-md overflow-y-auto rounded-t-3xl px-5 pb-8 pt-4 sm:rounded-3xl"
            style={{ backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.22s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-9 rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }} />
            <h2 className="mb-1 text-base font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>Imported from contacts</h2>
            <p className="mb-4 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {importReport.rows.filter((r) => !r.linked && !r.failed).length} added
              {" · "}{importReport.rows.filter((r) => r.linked).length} already on your map
              {importReport.rows.some((r) => r.failed) && ` · ${importReport.rows.filter((r) => r.failed).length} couldn't be added`}
              {importReport.truncated > 0 && ` — only the first 25 were imported (${importReport.truncated} left out)`}
            </p>
            {importReport.rows.map((r, i) => (
              <div key={`${r.name}-${i}`} className="flex items-center gap-2.5 border-b py-2.5 last:border-b-0" style={{ borderColor: "var(--color-paper-3)" }}>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: r.failed ? "var(--color-error, #b42318)" : r.linked ? "var(--color-paper-3)" : "var(--color-accent)" }}
                />
                <span className="flex-1 truncate text-sm font-medium" style={{ color: r.linked || r.failed ? "var(--color-ink-muted)" : "var(--color-ink)" }}>
                  {r.name}
                </span>
                {r.linked && <span className="text-[10px] uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>linked</span>}
                {r.failed && <span className="text-[10px] uppercase tracking-wide" style={{ color: "var(--color-error, #b42318)" }}>failed</span>}
              </div>
            ))}
            <button
              onClick={() => setImportReport(null)}
              className="mt-4 w-full rounded-xl py-2.5 text-sm font-bold"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* ── Add/edit sheet ── (hidden while lightbox/cropper is up — one
          overlay deep ever; form state survives in React state) */}
      {sheet && !crop && !lightbox && (
        <div
          className="fixed inset-0 z-[110] flex items-end justify-center sm:items-center"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-ink) 45%, transparent)" }}
          onClick={requestCloseSheet}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:rounded-3xl"
            style={{ backgroundColor: "var(--color-paper)", animation: "drawer-app-in 0.22s ease-out" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <p className="text-base font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>
                {sheet === "new" ? "New friend" : sheet === "self" ? "You" : `${firstName} ${lastName}`.trim() || "Friend"}
              </p>
              <div className="flex items-center gap-1">
                {sheet !== "new" && sheet !== "self" && !editing && (
                  <button type="button" onClick={() => setShareConsent(true)} disabled={shareBusy} className="flex items-center justify-center rounded-full disabled:opacity-50" style={{ color: "var(--color-ink-muted)", minHeight: 36, minWidth: 36 }} aria-label="Share friend profile">
                    <Share2 className="h-4 w-4" />
                  </button>
                )}
                {sheet !== "new" && sheet !== "self" && editing && (
                  <button onClick={() => setConfirmRemove(true)} disabled={saving} className="flex items-center justify-center rounded-full" style={{ color: "var(--color-ink-muted)", minHeight: 36, minWidth: 36 }} aria-label="Remove friend">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button onClick={requestCloseSheet} className="flex items-center justify-center rounded-full" style={{ color: "var(--color-ink-muted)", minHeight: 36, minWidth: 36 }} aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Discard guard — names the stakes before ~20 fields vanish */}
            {confirmDiscard && (
              <div className="mb-4 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Discard your changes?</p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={() => setConfirmDiscard(false)}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                  >
                    Keep editing
                  </button>
                  <button
                    onClick={() => openSheet(null)}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-error, #b42318)", color: "var(--color-paper)" }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* Remove confirm — names the friend, cancel-first */}
            {confirmRemove && sheet !== "new" && sheet !== "self" && (
              <div className="mb-4 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Remove {sheet.name.split(" ")[0]}?</p>
                <p className="mt-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>Their photo history and hangout tags go with them.</p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={() => { setConfirmRemove(false); setError(null); }}
                    disabled={saving}
                    className="flex-1 rounded-lg py-2 text-xs font-bold"
                    style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={remove}
                    disabled={saving}
                    className="flex-1 rounded-lg py-2 text-xs font-bold disabled:opacity-50"
                    style={{ backgroundColor: "var(--color-error, #b42318)", color: "var(--color-paper)" }}
                  >
                    {saving ? "Removing…" : `Remove ${sheet.name.split(" ")[0]}`}
                  </button>
                </div>
                {error && <p className="mt-2 text-xs" style={{ color: "var(--color-error, #b42318)" }}>{error}</p>}
              </div>
            )}

            {/* ── Self card ── */}
            {sheet === "self" && (
              <div className="flex flex-col items-center pb-2 pt-1 text-center">
                <button
                  onClick={() => (selfie ? setLightbox({ src: selfie, alt: me?.name ?? "You" }) : void pickPhoto("self"))}
                  className="relative mb-3 flex h-20 w-20 items-center justify-center overflow-hidden rounded-full"
                  style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)", border: "1px solid var(--color-paper-3)" }}
                  aria-label={selfie ? "View your photo" : "Change your photo"}
                >
                  {selfie ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={selfie} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Camera className="h-6 w-6" />
                  )}
                </button>
                <p className="text-lg font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>{me?.name ?? "You"}</p>
                <p className="mt-1 max-w-56 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                  This is you — everyone on the map orbits around you.
                </p>
                <button
                  onClick={() => void pickPhoto("self")}
                  className="mt-3 rounded-full px-4 py-1.5 text-xs font-semibold"
                  style={{ backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink-soft)" }}
                >
                  {selfie ? "Change photo" : "Add your photo"}
                </button>
                <p className="mt-4 text-[10px] uppercase tracking-widest" style={{ color: "var(--color-ink-muted)" }}>
                  Private — only you can see this map
                </p>
              </div>
            )}

            {/* ── Friend profile card (view mode) ── */}
            {sheet !== "new" && sheet !== "self" && !editing && (() => {
              const f = friends.find((x) => x.id === (sheet as Friend).id) ?? (sheet as Friend);
              const t = TIERS[tierOf(f)];
              const rows: [string, string][] = [
                f.groupLabel ? ["Crew", f.groupLabel] : null,
                f.metTag ? ["Where you met", [metLabel(f.metTag), f.metDetail].filter(Boolean).join(" · ")] : null,
                f.phone ? ["Phone", f.phone] : null,
                (() => {
                  const birthday = syncedBirthdays.find((entry) => entry.friendId === f.id);
                  return birthday ? ["Birthday", `${birthday.birthMonth}/${birthday.birthDay}${birthday.birthYear ? `/${birthday.birthYear}` : ""}`] : null;
                })(),
              ].filter((r): r is [string, string] => !!r);
              return (
                <div>
                  <div className="mb-4 flex flex-col items-center text-center">
                    <button
                      className="mb-2 flex h-20 w-20 items-center justify-center overflow-hidden rounded-full text-2xl font-bold"
                      style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)" }}
                      onClick={() => f.hasPhoto && setLightbox({ src: photoSrc(f), alt: f.name })}
                      disabled={!f.hasPhoto}
                      aria-label={f.hasPhoto ? `View ${f.name}'s photo` : undefined}
                    >
                      {f.hasPhoto ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={`/api/friends/${f.id}/photo?v=${Date.parse(f.updatedAt ?? "") || 0}`} alt="" className="h-full w-full object-cover" />
                      ) : (
                        f.name.charAt(0).toUpperCase()
                      )}
                    </button>
                    <p className="text-lg font-bold tracking-tight" style={{ color: "var(--color-ink)" }}>{f.name}</p>
                    {f.score != null && (
                      <span
                        className="mt-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-widest"
                        style={{ backgroundColor: "var(--color-accent-faint)", color: "var(--color-accent)" }}
                      >
                        {t.label} · {f.score}/100
                      </span>
                    )}
                  </div>

                  {rows.length > 0 && (
                    <div className="mb-3 rounded-xl px-3 py-1" style={{ backgroundColor: "var(--color-paper-2)" }}>
                      {rows.map(([k, v]) => (
                        <div key={k} className="flex items-baseline justify-between gap-3 border-b py-2 last:border-b-0" style={{ borderColor: "var(--color-paper-3)" }}>
                          <span className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>{k}</span>
                          <span className="text-right text-xs font-medium" style={{ color: "var(--color-ink)" }}>{v}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {f.notes && (
                    <div className="mb-3 rounded-xl px-3 py-2.5" style={{ backgroundColor: "var(--color-paper-2)" }}>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Notes</p>
                      <p className="whitespace-pre-wrap text-sm leading-relaxed" style={{ color: "var(--color-ink-soft)" }}>{f.notes}</p>
                    </div>
                  )}

                  <div className="mb-4 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Hangouts</p>
                      <span className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{hangoutStats.total} total · {hangoutStats.last30} in 30d</span>
                    </div>
                    <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                      {hangoutStats.lastAt ? `Last seen ${new Date(hangoutStats.lastAt).toLocaleDateString()}` : "No tagged hangouts yet"}
                      {hangoutStats.last90 > 0 ? ` · ${hangoutStats.last90} in 90d` : ""}
                    </p>
                    {hangouts.length > 0 && (
                      <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                        {hangouts.slice(0, 20).map((hangout) => (
                          <div key={hangout.id} className="rounded-lg border px-2.5 py-2" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
                            <p className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>{hangout.title}</p>
                            <p className="mt-0.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                              {new Date(hangout.startAt).toLocaleDateString()}
                              {hangout.placeName ? ` · ${hangout.placeName}` : ""}
                            </p>
                            {hangout.details && <p className="mt-0.5 truncate text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{hangout.details}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mb-4">
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Photos</p>
                        <button type="button" onClick={() => { setEditing(true); window.setTimeout(() => void pickPhoto("friend"), 0); }} className="text-[10px] font-semibold" style={{ color: "var(--color-accent)" }}>+ Add photo</button>
                      </div>
                      <div className="flex snap-x gap-2 overflow-x-auto pb-1">
                        {photoHistory.length === 0 && f.hasPhoto && (
                          <button type="button" onClick={() => setLightbox({ src: photoSrc(f), alt: f.name })} className="h-28 w-28 shrink-0 snap-start overflow-hidden rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
                            {/* eslint-disable-next-line @next/next/no-img-element -- private photo endpoint */}
                            <img src={photoSrc(f)} alt="" className="h-full w-full object-cover" loading="lazy" />
                          </button>
                        )}
                        {photoHistory.map((p) => (
                          <button key={p.id} type="button" onClick={() => setLightbox({ src: `/api/friends/${f.id}/photos/${p.id}`, alt: f.name })} className="relative h-28 w-28 shrink-0 snap-start overflow-hidden rounded-xl border" style={{ borderColor: "var(--color-paper-3)" }}>
                            {/* eslint-disable-next-line @next/next/no-img-element -- private photo endpoint */}
                            <img src={`/api/friends/${f.id}/photos/${p.id}`} alt="" className="h-full w-full object-cover" loading="lazy" />
                            <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); void starHistoryPhoto(p.id); }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); void starHistoryPhoto(p.id); } }} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-sm" style={{ color: p.isCurrent ? "#facc15" : "white" }} aria-label={p.isCurrent ? "Current profile photo" : "Set as profile photo"} title={p.isCurrent ? "Current profile photo" : "Set as profile photo"}>★</span>
                            <span className="absolute inset-x-1 bottom-1 rounded bg-black/55 px-1 py-0.5 text-[9px] text-white">{new Date(p.createdAt).toLocaleDateString()}</span>
                          </button>
                        ))}
                        {photoHistory.length === 0 && !f.hasPhoto && <p className="py-2 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>No photos yet.</p>}
                      </div>
                    </div>

                  {/* ── Sharing — scope is disclosed before any link exists ── */}
                  {shareConsent ? (
                    <div className="mb-4 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                      <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>Share {f.name.split(" ")[0]}&rsquo;s profile?</p>
                      <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
                        Anyone with the link sees: <b style={{ color: "var(--color-ink-soft)" }}>name, crew, where-you-met tag, and photos</b>.
                        Never shared: phone, birthday, or details.
                      </p>
                      <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs" style={{ color: "var(--color-ink-soft)" }}>
                        <input type="checkbox" checked={shareIncludeNotes} onChange={(e) => setShareIncludeNotes(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
                        Include my notes about them
                      </label>
                      <div className="mt-2.5 flex gap-2">
                        <button
                          onClick={() => setShareConsent(false)}
                          disabled={shareBusy}
                          className="flex-1 rounded-lg py-2 text-xs font-bold"
                          style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                        >
                          Not now
                        </button>
                        <button
                          onClick={() => void createShareLink()}
                          disabled={shareBusy}
                          className="flex-1 rounded-lg py-2 text-xs font-bold disabled:opacity-50"
                          style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                        >
                          {shareBusy ? "Creating…" : "Create link"}
                        </button>
                      </div>
                      <button
                        onClick={() => (shareSend ? setShareSend(null) : void loadPrayerFriends())}
                        disabled={shareBusy}
                        className="mt-2 w-full rounded-lg border border-dashed py-2 text-xs font-semibold"
                        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
                      >
                        {shareSend ? "Hide Waqt accounts" : "Share with their Waqt account →"}
                      </button>
                      {shareSend && (
                        <div className="mt-2">
                          {shareSend.loading ? (
                            <p className="py-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>Finding their account…</p>
                          ) : shareSend.friends.length === 0 ? (
                            <p className="py-1 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>No Waqt friends yet — they&rsquo;re reachable by link only.</p>
                          ) : (
                            shareSend.friends.map((pf) => (
                              <button
                                key={pf.friendId}
                                onClick={() => void sendToWaqtAccount(pf.friendId, pf.shownName)}
                                disabled={shareBusy}
                                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-semibold disabled:opacity-50"
                                style={{ color: "var(--color-ink)" }}
                              >
                                {pf.shownName}
                                <span style={{ color: "var(--color-ink-muted)" }}>✉</span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mb-4 rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                      {shareState === null ? (
                        <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>Checking share link…</p>
                      ) : shareState.active ? (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold" style={{ color: "var(--color-ink)" }}>
                              Share link is live{shareState.createdAt ? ` since ${new Date(shareState.createdAt).toLocaleDateString()}` : ""}
                            </p>
                            <button onClick={() => void revokeShareLink()} disabled={shareBusy} className="text-[11px] font-semibold disabled:opacity-50" style={{ color: "var(--color-error, #b42318)" }}>
                              Turn off
                            </button>
                          </div>
                          {shareState.url && (
                            <>
                              <p className="mt-1.5 select-all break-all rounded-lg px-2 py-1.5 font-mono text-[11px]" style={{ backgroundColor: "var(--color-paper)", color: "var(--color-ink-soft)" }}>{shareState.url}</p>
                              <button onClick={() => void copyShareLink(shareState.url!)} className="mt-1.5 text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>Copy link</button>
                            </>
                          )}
                        </>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs" style={{ color: "var(--color-ink-muted)" }}>No live share link</p>
                          <button onClick={() => setShareConsent(true)} className="text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>Share profile</button>
                        </div>
                      )}
                    </div>
                  )}
                  {contactHint && <p className="mb-4 -mt-2 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>{contactHint}</p>}

                  {sentEnvelope && (
                    <div className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-black/40 p-5" role="dialog" aria-modal="true" aria-label="Profile sent" onClick={() => setSentEnvelope(null)}>
                      <div onClick={(e) => e.stopPropagation()}>
                        <PaperEnvelope to={`dear ${sentEnvelope},`} body={["a friend profile,", "sealed for you."]} from="waqt" autoOpen />
                        <p className="pm-hint" role="status">sent to {sentEnvelope}&rsquo;s Waqt account</p>
                        <button type="button" onClick={() => setSentEnvelope(null)} className="mx-auto mt-3 block rounded-full px-4 py-1.5 text-xs font-semibold" style={{ color: "var(--color-paper)" }}>Done</button>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      onClick={() => setEditing(true)}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl py-3 text-sm font-bold"
                      style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      onClick={() => setConfirmRemove(true)}
                      disabled={saving}
                      className="flex items-center justify-center rounded-xl px-4"
                      style={{ backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                      aria-label="Remove friend"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* ── Edit form ── */}
            {(sheet === "new" || (sheet !== "self" && editing)) && (<>
            {/* Avatar + contacts import */}
            <div className="mb-4 flex items-center gap-3">
              <button
                onClick={() => void pickPhoto("friend")}
                className="relative flex h-16 w-16 items-center justify-center overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink-muted)" }}
                aria-label="Add photo"
              >
                {photo.dirty && photo.data ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`data:${photo.mime};base64,${photo.data}`} alt="" className="h-full w-full object-cover" />
                ) : sheet !== "new" && (sheet as Friend).hasPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photoSrc(friends.find((x) => x.id === (sheet as Friend).id) ?? (sheet as Friend))} alt="" className="h-full w-full object-cover" />
                ) : (
                  <Camera className="h-5 w-5" />
                )}
              </button>
              <div>
                <p className="text-xs font-medium" style={{ color: "var(--color-ink-soft)" }}>Photo</p>
                <button onClick={() => void pickPhoto("friend")} className="text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>
                  {photo.dirty || (sheet !== "new" && (sheet as Friend).hasPhoto) ? "Change" : "Add one"}
                </button>
                <button onClick={pickFromContacts} className="ml-3 inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>
                  <ContactRound className="h-3 w-3" /> {editing ? "Connect to contacts" : "From contacts"}
                </button>
                {(photo.dirty || (sheet !== "new" && (sheet as Friend).hasPhoto)) && (
                  <button onClick={() => setPhoto({ data: "", mime: "", dirty: true })} className="ml-3 text-[11px]" style={{ color: "var(--color-ink-muted)" }}>
                    Remove
                  </button>
                )}
                {contactHint && <p className="mt-0.5 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{contactHint}</p>}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) setCrop({ file: f, target: "friend" });
                }}
              />
            </div>

            {sheet !== "new" && photoHistory.length > 0 && (
              <div className="mb-4 rounded-xl border p-3" style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper-2)" }}>
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Saved photos</p>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {photoHistory.map((savedPhoto) => (
                    <div key={savedPhoto.id} className="relative w-24 shrink-0">
                      <div className="relative h-24 w-24 overflow-hidden rounded-lg">
                        {/* eslint-disable-next-line @next/next/no-img-element -- private photo endpoint */}
                        <img src={`/api/friends/${(sheet as Friend).id}/photos/${savedPhoto.id}`} alt="" className="h-full w-full object-cover" loading="lazy" />
                        <button type="button" onClick={() => void starHistoryPhoto(savedPhoto.id)} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-sm" style={{ color: savedPhoto.isCurrent ? "#facc15" : "white" }} aria-label={savedPhoto.isCurrent ? "Current profile photo" : "Set as profile photo"} title={savedPhoto.isCurrent ? "Current profile photo" : "Set as profile photo"}>★</button>
                      </div>
                      <div className="mt-1 flex gap-1">
                        <button type="button" onClick={() => void editHistoryPhoto(savedPhoto.id)} className="flex-1 rounded-md border px-1 py-1 text-[10px] font-semibold" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>Edit</button>
                        <button
                          type="button"
                          onClick={() => confirmPhotoDel === savedPhoto.id ? void deleteHistoryPhoto(savedPhoto.id) : setConfirmPhotoDel(savedPhoto.id)}
                          onBlur={() => setConfirmPhotoDel((cur) => (cur === savedPhoto.id ? null : cur))}
                          className="rounded-md border px-2 py-1 text-[10px] font-semibold"
                          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-error)" }}
                          aria-label={confirmPhotoDel === savedPhoto.id ? "Confirm delete photo" : "Delete photo"}
                        >{confirmPhotoDel === savedPhoto.id ? "Sure?" : "×"}</button>
                      </div>
                      <p className="mt-1 truncate text-[9px]" style={{ color: "var(--color-ink-muted)" }}>{new Date(savedPhoto.createdAt).toLocaleDateString()}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide" style={qlabel}>Name</label>
            <div className="mb-4 grid grid-cols-2 gap-2">
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value.slice(0, 40))}
                placeholder="First name"
                className="w-full rounded-xl px-3 py-2.5 text-sm outline-none"
                style={inputStyle}
              />
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value.slice(0, 40))}
                placeholder="Last name"
                className="w-full rounded-xl px-3 py-2.5 text-sm outline-none"
                style={inputStyle}
              />
            </div>

            {/* ── Questions — one at a time, progress pills on top ── */}
            <div className="mb-4 rounded-2xl p-3.5" style={{ backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)" }}>
              <div className="mb-3 flex items-center gap-1" role="tablist" aria-label="Questionnaire progress">
                {steps.map((s, i) => (
                  <button
                    key={s.id}
                    role="tab"
                    aria-selected={i === cur}
                    aria-label={`Question ${i + 1}${s.answered ? " (answered)" : ""}`}
                    onClick={() => setStep(i)}
                    className="h-1.5 flex-1 rounded-full transition-colors"
                    style={{ backgroundColor: i === cur ? "var(--color-accent)" : s.answered ? "var(--color-ink)" : "var(--color-paper-3)" }}
                  />
                ))}
              </div>
              <div key={steps[cur].id} style={{ animation: "drawer-app-in 0.22s ease-out" }}>
                <p className="mb-2.5 text-sm font-semibold tracking-tight" style={{ color: "var(--color-ink)" }}>
                  {steps[cur].q}
                </p>

                {steps[cur].id === "met" && (<>
                  <div className="flex flex-wrap gap-1.5">
                    {MET_TAGS.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => {
                          const on = metTag !== m.id;
                          setMetTag(on ? m.id : null);
                          setMetDetail("");
                          if (on && !MET_FOLLOWUP[m.id]) nextStep();
                        }}
                        className="rounded-full px-3.5 py-2 text-xs font-semibold"
                        style={chip(metTag === m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  {metTag && MET_FOLLOWUP[metTag] && (
                    <div className="mt-3" style={{ animation: "drawer-app-in 0.2s ease-out" }}>
                      <p className="mb-1.5 text-[11px] font-medium" style={{ color: "var(--color-ink-soft)" }}>{MET_FOLLOWUP[metTag].q}</p>
                      {chipsRow(MET_FOLLOWUP[metTag].options.map((o) => ({ id: o, label: o })), metDetail || null, (v) => setMetDetail(v ?? ""))}
                    </div>
                  )}
                </>)}
                {steps[cur].id === "vibe" && chipsRow(VIBE, vibe, setVibe)}
                {steps[cur].id === "years" && chipsRow(YEARS, years, setYears)}
                {steps[cur].id === "freq" && chipsRow(FREQS, freq, setFreq)}
                {steps[cur].id === "hangout" && chipsRow(HANGOUT, hangout, setHangout)}
                {steps[cur].id === "plans" && chipsRow(PLANS, plans, setPlans)}
                {steps[cur].id === "volition" && chipsRow(VOLITION, volition, setVolition)}
                {steps[cur].id === "trust" && chipsRow(TRUST, trust, setTrust)}
                {steps[cur].id === "sacrifice" && chipsRow(SACRIFICE, sacrifice, setSacrifice)}
                {steps[cur].id === "open" && chipsRow(OPENNESS, openness, setOpenness)}
                {steps[cur].id === "tell" && chipsRow(TELL, tell, setTell)}
                {steps[cur].id === "loyalty" && chipsRow(LOYALTY, loyalty, setLoyalty)}
                {steps[cur].id === "attune" && chipsRow(ATTUNE, attune, setAttune)}
                {steps[cur].id === "gap" && chipsRow(GAP, gap, setGap)}
                {steps[cur].id === "shortlist" && chipsRow(SHORTLIST, shortlist, setShortlist)}
                {steps[cur].id === "phase" && chipsRow(PHASE, phase, setPhase)}

                <div className="mt-3 flex items-center justify-between">
                  {cur > 0 ? (
                    <button onClick={() => setStep(cur - 1)} className="text-[11px] font-semibold" style={{ color: "var(--color-ink-muted)" }}>
                      ← Back
                    </button>
                  ) : <span />}
                  <button onClick={() => setStep(Math.min(cur + 1, steps.length - 1))} className="text-[11px] font-semibold" style={{ color: "var(--color-accent)" }}>
                    {cur === steps.length - 1 ? "Done" : "Skip"}
                  </button>
                </div>
              </div>
            </div>

            {previewScore > 0 && (
              <p className="mb-4 text-[11px] font-medium" style={{ color: "var(--color-ink-muted)" }}>
                Lands in your <span className="font-bold" style={{ color: "var(--color-accent)" }}>{previewTier.label.toLowerCase()}</span>
                {" "}({previewScore}/100)
              </p>
            )}

            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide" style={qlabel}>Phone — optional</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value.slice(0, 40))}
              placeholder="Number — imported via “From contacts”"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              className="mb-4 w-full rounded-xl px-3 py-2.5 text-sm outline-none"
              style={inputStyle}
            />

            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide" style={qlabel}>Their crew — optional</label>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {crewNames.map((g) => (
                <button key={g} onClick={() => {
                  const next = groupLabels.includes(g) ? groupLabels.filter((label) => label !== g) : [...groupLabels, g];
                  setGroupLabels(next);
                  setGroupLabel(next[0] || "");
                }} className="rounded-full px-3 py-1.5 text-xs font-semibold" style={chip(groupLabels.includes(g))}>
                  {g}
                </button>
              ))}
              <button
                onClick={() => setNewCrew({ open: !newCrew.open, name: "", hidden: false, saving: false })}
                className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: "var(--color-paper-2)", border: "1px dashed var(--color-paper-3)", color: "var(--color-ink-muted)" }}
              >
                <Plus className="h-3 w-3" /> New crew
              </button>
            </div>
            {newCrew.open && (
              <div className="mb-4 rounded-xl p-3" style={{ backgroundColor: "var(--color-paper-2)", border: "1px solid var(--color-paper-3)", animation: "drawer-app-in 0.2s ease-out" }}>
                <input
                  value={newCrew.name}
                  onChange={(e) => setNewCrew({ ...newCrew, name: e.target.value.slice(0, 60) })}
                  placeholder="Crew name — school crew, the guys…"
                  className="mb-2.5 w-full rounded-lg px-3 py-2 text-sm outline-none"
                  style={{ backgroundColor: "var(--color-paper)", border: "1px solid var(--color-paper-3)", color: "var(--color-ink)" }}
                  autoFocus
                />
                <button
                  onClick={() => setNewCrew({ ...newCrew, hidden: !newCrew.hidden })}
                  className="mb-2.5 flex w-full items-center justify-between text-left"
                  role="switch"
                  aria-checked={newCrew.hidden}
                >
                  <span className="text-xs font-medium" style={{ color: "var(--color-ink-soft)" }}>Hide from All view</span>
                  <span
                    className="relative h-5 w-9 rounded-full transition-colors"
                    style={{ backgroundColor: newCrew.hidden ? "var(--color-accent)" : "var(--color-paper-3)" }}
                  >
                    <span
                      className="absolute top-0.5 h-4 w-4 rounded-full transition-all"
                      style={{ left: newCrew.hidden ? 18 : 2, backgroundColor: "var(--color-paper)" }}
                    />
                  </span>
                </button>
                <button
                  disabled={!newCrew.name.trim() || newCrew.saving}
                  onClick={async () => {
                    setNewCrew({ ...newCrew, saving: true });
                    const r = await fetch("/api/crews", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ name: newCrew.name.trim(), hiddenFromAll: newCrew.hidden }),
                    }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
                    setNewCrew({ open: false, name: "", hidden: false, saving: false });
                    if (r?.crew) {
                      setCrews((cs) => [...cs.filter((c) => c.id !== r.crew.id), r.crew].sort((a, b) => a.name.localeCompare(b.name)));
                      setGroupLabel(r.crew.name);
                    }
                  }}
                  className="w-full rounded-lg py-2 text-xs font-bold disabled:opacity-50"
                  style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
                >
                  {newCrew.saving ? "Creating…" : "Create crew"}
                </button>
              </div>
            )}
            {groupLabel && !crewNames.includes(groupLabel) && (
              <p className="mb-4 -mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                “{groupLabel}” isn&rsquo;t a crew yet — hit + to make it one.
              </p>
            )}

            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide" style={qlabel}>About them</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 2000))}
              placeholder={"Habits, quotes, quirks — “always orders the same thing”"}
              rows={3}
              className="mb-4 w-full resize-none rounded-xl px-3 py-2.5 text-sm leading-relaxed outline-none"
              style={inputStyle}
            />

            {error && <p className="mb-3 text-xs" style={{ color: "var(--color-danger, #c0392b)" }}>{error}</p>}

            <button
              onClick={save}
              disabled={saving}
              className="w-full rounded-xl py-3 text-sm font-bold transition-opacity disabled:opacity-50"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}
            >
              {saving ? "Saving…" : sheet === "new" ? "Add to your orbit" : "Save"}
            </button>
            </>)}
          </div>
        </div>
      )}

      {lightbox && <PhotoLightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />}

      {crop && (
        <PhotoCropper
          file={crop.file}
          size={crop.target === "friend" ? 1024 : 384}
          onCancel={() => setCrop(null)}
          onDone={async (c) => {
            const target = crop.target;
            setCrop(null);
            if (target === "friend") {
              setPhoto({ data: c.data, mime: c.mime, dirty: true });
              return;
            }
            // Self avatar — optimistic render, persist in background.
            setSelfie(c.dataUrl);
            const r = await fetch("/api/profile", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ avatar: c.dataUrl }),
            }).catch(() => null);
            const d = r?.ok ? await r.json().catch(() => null) : null;
            if (d?.avatarUrl) setSelfie(d.avatarUrl);
            if (!r?.ok) setContactHint("Couldn't save your photo — check your connection.");
          }}
        />
      )}
    </div>
  );
}
