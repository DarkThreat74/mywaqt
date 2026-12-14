"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { ExternalLink, Folder, ChevronLeft, ChevronRight, Play, Clock, Headphones, Download, Search, X, Mic2, Check, Loader2, History, Circle, AlertCircle } from "lucide-react";
import { audioCacheKey, backfillAudioCacheSizes, getCachedAudioKeys, removeAudioOffline, saveAudioOffline, useAudioPlayer } from "@/components/audio-player-context";
import { getOfflineDB } from "@/lib/offline/db";
import type { PlayerTrack } from "@/components/advanced-audio-player";
import { getFolderColor } from "@/lib/folder-colors";

const RECENT_KEY = "waqt:talks:recent";
const MAX_RECENT = 6;

interface Folder {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  folderColor: string | null;
  sortOrder: number;
}

interface TalkProgress {
  position: number;
  completed: boolean;
}

interface Talk {
  id: string;
  title: string;
  speaker: string | null;
  description: string | null;
  topics: string | null;
  folderId: string | null;
  fileSize: number | null;
  duration: number | null;
  externalUrl: string | null;
  streamUrl: string | null;
  addedAt: string;
  progress: TalkProgress | null;
}

interface RecentEntry {
  id: string;
  title: string;
  speaker: string | null;
  folderId: string | null;
  folderName: string | null;
  addedAt: string;
}

type FilterPill = "all" | "folders" | "downloaded";

function formatDuration(seconds: number | null): string {
  if (!seconds) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function talkToTrack(talk: Talk, folders: Folder[]): PlayerTrack {
  const folder = folders.find((f) => f.id === talk.folderId);
  return {
    id: talk.id,
    title: talk.title,
    speaker: talk.speaker,
    description: talk.description,
    streamUrl: talk.streamUrl,
    externalUrl: talk.externalUrl,
    fileSize: talk.fileSize,
    duration: talk.duration,
    folderId: talk.folderId,
    folderName: folder?.name || null,
    folderImageUrl: folder?.imageUrl || null,
    // Server-synced resume position — was fetched but never used; localStorage
    // progress still wins when present (it's fresher mid-session).
    resumePosition: talk.progress?.position ?? null,
  };
}

function loadRecent(): RecentEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is RecentEntry =>
      typeof entry?.id === "string" &&
      typeof entry?.title === "string" &&
      (entry.speaker === null || typeof entry.speaker === "string") &&
      (entry.folderId === null || typeof entry.folderId === "string") &&
      (entry.folderName === null || typeof entry.folderName === "string") &&
      typeof entry.addedAt === "string"
    ).slice(0, MAX_RECENT);
  } catch { return []; }
}

function saveRecent(entry: RecentEntry) {
  try {
    const existing = loadRecent().filter((e) => e.id !== entry.id);
    existing.unshift(entry);
    localStorage.setItem(RECENT_KEY, JSON.stringify(existing.slice(0, MAX_RECENT)));
  } catch { /* non-critical */ }
}

function removeRecent(id: string) {
  try {
    const existing = loadRecent().filter((e) => e.id !== id);
    localStorage.setItem(RECENT_KEY, JSON.stringify(existing));
  } catch { /* non-critical */ }
}

export default function TalksClient() {
  const { play, offlineStatus, setOffline } = useAudioPlayer();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [talks, setTalks] = useState<Talk[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<Folder | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterPill>("all");
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set());
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set()); // per-item failed state — one talk's failure isn't a library error
  const [dlProgress, setDlProgress] = useState<Record<string, { done: number; total: number }>>({});
  const [evictNotice, setEvictNotice] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [showSpinner, setShowSpinner] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      try {
        const res = await fetch("/api/talks");
        if (!res.ok) {
          // HTTP failures reached the server — they are not offline states,
          // even when the service worker is involved in the request path.
          if (!cancelled) {
            setError(res.status >= 500
              ? "The talks server is having trouble right now. Please try again shortly."
              : `The talks library couldn't load (error ${res.status}).`);
          }
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        const loadedTalks: Talk[] = Array.isArray(data.talks) ? data.talks : [];
        setFolders(Array.isArray(data.folders) ? data.folders : []);
        setTalks(loadedTalks);
        try { localStorage.setItem("talks:list", JSON.stringify({ talks: loadedTalks, folders: data.folders ?? [] })); } catch {}
        try {
          const cachedKeys = await getCachedAudioKeys();
          if (!cancelled) {
            setDownloadedIds(new Set(loadedTalks
              .filter((talk) => talk.streamUrl && cachedKeys.has(audioCacheKey(talk.streamUrl)))
              .map((talk) => talk.id)));
          }
          // Backfill any manifest entries with size: 0 (from the opaque-response bug)
          await backfillAudioCacheSizes(loadedTalks);
        } catch { /* Cache Storage is unavailable */ }
      } catch {
        // Offline — first the full-library mirror, then the download
        // manifest so saved talks still show and play from the Cache API.
        try {
          const raw = localStorage.getItem("talks:list");
          const cached = raw ? JSON.parse(raw) : null;
          if (cached && Array.isArray(cached.talks) && cached.talks.length && !cancelled) {
            setTalks(cached.talks);
            setFolders(Array.isArray(cached.folders) ? cached.folders : []);
            const cachedKeys = await getCachedAudioKeys().catch(() => new Set<string>());
            if (!cancelled) {
              setDownloadedIds(new Set((cached.talks as Talk[])
                .filter((talk) => talk.streamUrl && cachedKeys.has(audioCacheKey(talk.streamUrl)))
                .map((talk) => talk.id)));
            }
            return;
          }
        } catch { /* no mirror — try the download manifest */ }
        try {
          const downloads = await getOfflineDB().talkDownloads.toArray();
          if (!cancelled && downloads.length) {
            setTalks(downloads.map((d) => ({
              id: d.talkId,
              title: d.title,
              speaker: null,
              description: null,
              topics: null,
              folderId: null,
              fileSize: d.size || null,
              duration: null,
              externalUrl: null,
              streamUrl: d.cacheKey, // normalized URL — the SW serves it from AUDIO_CACHE
              addedAt: "",
              progress: null,
            })));
            setDownloadedIds(new Set(downloads.map((d) => d.talkId)));
            setActiveFilter("downloaded");
            return;
          }
        } catch { /* IndexedDB unavailable — show the error below */ }
        if (!cancelled) setError("We couldn't load the talks library. Check your connection and try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    Promise.resolve().then(() => {
      if (!cancelled) setRecent(loadRecent());
    });
    return () => { cancelled = true; };
  }, []);

  // Spinner delay — a 200ms fetch shouldn't flash a spinner at all.
  useEffect(() => {
    const t = setTimeout(() => setShowSpinner(true), 300);
    return () => clearTimeout(t);
  }, []);

  // Online/offline — offline is a STATE, not an error.
  useEffect(() => {
    Promise.resolve().then(() => setOnline(navigator.onLine));
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  // Real download progress + LRU eviction notices from the cache layer.
  useEffect(() => {
    const onProgress = (e: Event) => {
      const d = (e as CustomEvent<{ talkId: string; done: number; total: number }>).detail;
      if (!d?.talkId) return;
      setDlProgress((prev) => ({ ...prev, [d.talkId]: { done: d.done, total: d.total } }));
    };
    const onEvicted = (e: Event) => {
      const { evicted } = (e as CustomEvent<{ evicted: { talkId: string; title: string }[] }>).detail ?? {};
      if (!evicted?.length) return;
      // Re-check badges against reality — an evicted talk is not "Offline".
      setDownloadedIds((prev) => {
        const n = new Set(prev);
        for (const x of evicted) n.delete(x.talkId);
        return n;
      });
      for (const x of evicted) setOffline(x.talkId, false);
      setEvictNotice(
        evicted.length === 1
          ? `"${evicted[0].title}" was removed from offline storage to free space.`
          : `${evicted.length} downloaded talks were removed to free space.`,
      );
    };
    window.addEventListener("waqt:audio-download-progress", onProgress);
    window.addEventListener("waqt:audio-evicted", onEvicted);
    return () => {
      window.removeEventListener("waqt:audio-download-progress", onProgress);
      window.removeEventListener("waqt:audio-evicted", onEvicted);
    };
  }, [setOffline]);

  const talksInFolder = useCallback((folderId: string | null) =>
    talks.filter((t) => t.folderId === folderId), [talks]);

  const uncategorized = talksInFolder(null);

  // Debounce search input → searchQuery (200ms)
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(searchInput.trim()), 200);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Client-side search across title, speaker, description, and folder name
  const searchResults = useMemo(() => {
    const q = searchQuery.toLowerCase();
    if (!q) return null;
    return talks.filter((t) => {
      const folder = folders.find((f) => f.id === t.folderId);
      return (
        t.title.toLowerCase().includes(q) ||
        (t.speaker && t.speaker.toLowerCase().includes(q)) ||
        (t.description && t.description.toLowerCase().includes(q)) ||
        (t.topics && t.topics.toLowerCase().includes(q)) ||
        (folder && folder.name.toLowerCase().includes(q)) ||
        (folder && folder.description && folder.description.toLowerCase().includes(q))
      );
    });
  }, [talks, folders, searchQuery]);

  // Group search results by folder for display
  const searchResultsByFolder = useMemo(() => {
    if (!searchResults) return null;
    const grouped = new Map<string | null, Talk[]>();
    for (const t of searchResults) {
      const key = t.folderId;
      const arr = grouped.get(key) ?? [];
      arr.push(t);
      grouped.set(key, arr);
    }
    return grouped;
  }, [searchResults]);

  // Download a talk for offline use
  const handleDownload = useCallback(async (talk: Talk) => {
    if (!talk.streamUrl || downloadedIds.has(talk.id) || downloadingIds.has(talk.id)) return;
    setDownloadingIds((prev) => new Set(prev).add(talk.id));
    try {
      await saveAudioOffline(talk.streamUrl, {
        talkId: talk.id,
        title: talk.title,
        fileSize: talk.fileSize || undefined,
      });
      setDownloadedIds((prev) => new Set(prev).add(talk.id));
      setOffline(talk.id, true);
      setDownloadError(null);
      setFailedIds((prev) => { const n = new Set(prev); n.delete(talk.id); return n; });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "This talk couldn't be downloaded. Check your connection and available storage.";
      setDownloadError(msg);
      setFailedIds((prev) => new Set(prev).add(talk.id));
    }
    finally {
      setDownloadingIds((prev) => { const n = new Set(prev); n.delete(talk.id); return n; });
      setDlProgress((prev) => { const n = { ...prev }; delete n[talk.id]; return n; });
    }
  }, [downloadedIds, downloadingIds, setOffline]);

  // Remove a talk from offline cache
  const handleRemoveDownload = useCallback(async (talk: Talk) => {
    if (!talk.streamUrl || !downloadedIds.has(talk.id)) return;
    try {
      await removeAudioOffline(talk.streamUrl);
      setDownloadedIds((prev) => { const n = new Set(prev); n.delete(talk.id); return n; });
      setOffline(talk.id, false);
      setDownloadError(null);
    } catch {
      setDownloadError("The offline copy couldn't be removed. Try again.");
    }
  }, [downloadedIds, setOffline]);

  // Toggle completed state (manual checkmark)
  const handleToggleComplete = useCallback(async (talk: Talk) => {
    const newCompleted = !talk.progress?.completed;
    const originalProgress = talk.progress;
    // Optimistic update
    setTalks((prev) => prev.map((t) =>
      t.id === talk.id
        ? { ...t, progress: { position: t.progress?.position ?? 0, completed: newCompleted } }
        : t
    ));
    try {
      const res = await fetch("/api/talks/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ talkId: talk.id, completed: newCompleted }),
      });
      if (!res.ok) throw new Error("Failed to update progress");
    } catch {
      // Revert on failure (network error or non-OK response)
      setTalks((prev) => prev.map((t) =>
        t.id === talk.id
          ? { ...t, progress: originalProgress }
          : t
      ));
    }
  }, []);

  // Play a talk — builds the queue from siblings, saves to recent
  const playTalk = useCallback((talk: Talk) => {
    const siblings = talk.folderId ? talksInFolder(talk.folderId) : uncategorized;
    play(talkToTrack(talk, folders), siblings.map((t) => talkToTrack(t, folders)));
    // Save to recently played
    const folder = folders.find((f) => f.id === talk.folderId);
    saveRecent({
      id: talk.id,
      title: talk.title,
      speaker: talk.speaker,
      folderId: talk.folderId,
      folderName: folder?.name || null,
      addedAt: talk.addedAt,
    });
    setRecent(loadRecent());
  }, [talksInFolder, uncategorized, play, folders]);

  // Remove a talk from recent history
  const handleRemoveRecent = useCallback((id: string) => {
    removeRecent(id);
    setRecent(loadRecent());
  }, []);

  // ── Loading state (spinner held back 300ms — no flash on fast loads) ──
  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        {showSpinner && (
          <div className="text-center">
            <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-transparent" style={{ borderTopColor: "var(--color-accent)", borderRightColor: "var(--color-accent)" }} />
            <p className="text-sm" style={{ color: "var(--color-ink-muted)" }}>Loading talks…</p>
          </div>
        )}
      </div>
    );
  }

  if (error) {
    // Offline is a state, not an error — no red styling, no alarm copy.
    if (!online) {
      return (
        <div className="mx-auto max-w-2xl">
          <EmptyState icon={Headphones} title="You're offline" subtitle="The talks library needs a connection the first time it loads. Downloaded talks still play from your offline copy.">
            <button
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg border px-3.5 py-2 text-xs font-medium"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
            >
              Try again
            </button>
          </EmptyState>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-2xl">
        <EmptyState icon={Headphones} title="Talks couldn't load" subtitle={error}>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg px-3.5 py-2 text-xs font-medium"
            style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
          >
            Try again
          </button>
        </EmptyState>
      </div>
    );
  }

  // ── Folder view (inside a folder) ──
  if (selectedFolder) {
    const folderTalks = talksInFolder(selectedFolder.id);
    const folderQuery = searchQuery.toLowerCase();
    const filteredFolderTalks = folderQuery
      ? folderTalks.filter((t) =>
          t.title.toLowerCase().includes(folderQuery) ||
          (t.speaker && t.speaker.toLowerCase().includes(folderQuery)) ||
          (t.description && t.description.toLowerCase().includes(folderQuery)) ||
          (t.topics && t.topics.toLowerCase().includes(folderQuery))
        )
      : folderTalks;
    // Folder progress
    const completedCount = folderTalks.filter((t) => t.progress?.completed).length;
    const totalCount = folderTalks.length;
    const folderColorTokens = getFolderColor(selectedFolder.folderColor, selectedFolder.sortOrder);
    return (
      <div className="mx-auto w-full max-w-2xl overflow-x-hidden px-4 py-8 sm:px-6 sm:py-12">
        <button
          onClick={() => { setSelectedFolder(null); setSearchInput(""); }}
          className="mb-4 flex items-center gap-1.5 text-sm transition-opacity hover:opacity-70"
          style={{ color: "var(--color-ink-muted)" }}
        >
          <ChevronLeft className="h-4 w-4" /> All folders
        </button>

        {/* Folder header with progress bar */}
        <div className="mb-6">
          <div className="flex items-center gap-3">
            {selectedFolder.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={selectedFolder.imageUrl}
                alt=""
                className="h-14 w-14 rounded-2xl object-cover"
                loading="lazy"
              />
            ) : (
              <div
                className="flex h-14 w-14 items-center justify-center rounded-2xl"
                style={{ backgroundColor: folderColorTokens.soft }}
              >
                <Folder className="h-7 w-7" style={{ color: folderColorTokens.accent }} />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="sk-title sk-art-book text-xl font-semibold tracking-tight sm:text-2xl" style={{ color: "var(--color-ink)" }}>{selectedFolder.name}</h1>
              <p className="mt-0.5 text-sm" style={{ color: folderColorTokens.text }}>
                {completedCount}/{totalCount} {totalCount === 1 ? "talk" : "talks"} listened
              </p>
            </div>
          </div>
          {/* Folder progress bar */}
          {totalCount > 0 && (
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }}>
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${(completedCount / totalCount) * 100}%`,
                  backgroundColor: folderColorTokens.accent,
                }}
              />
            </div>
          )}
          {selectedFolder.description && (
            <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>{selectedFolder.description}</p>
          )}
        </div>

        {/* In-folder search */}
        {folderTalks.length > 3 && (
          <div className="relative mb-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--color-ink-muted)" }} />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search in this folder…"
              className="w-full rounded-xl border py-2.5 pl-10 pr-9 text-base outline-none transition-colors focus:border-[var(--color-accent)]"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" }}
              aria-label="Search in folder"
            />
            {searchInput && (
              <button onClick={() => setSearchInput("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 transition-colors hover:bg-[var(--color-paper-2)]" aria-label="Clear search">
                <X className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
              </button>
            )}
          </div>
        )}

        {filteredFolderTalks.length === 0 ? (
          <EmptyState
            icon={folderQuery ? Search : Mic2}
            title={folderQuery ? "No matches found" : "This folder is empty"}
            subtitle={folderQuery ? "Try a different search term or clear the search to see all talks." : "Talks added to this folder will appear here. Check back soon."}
          />
        ) : (
          <div className="space-y-2.5">
            {filteredFolderTalks.map((talk) => (
              <TalkCard
                key={talk.id}
                talk={talk}
                onPlay={() => playTalk(talk)}
                isOffline={!!offlineStatus[talk.id] || downloadedIds.has(talk.id)}
                isDownloading={downloadingIds.has(talk.id)}
                onDownload={() => handleDownload(talk)}
                onRemoveDownload={() => handleRemoveDownload(talk)}
                onToggleComplete={() => handleToggleComplete(talk)}
                progress={dlProgress[talk.id] ?? null}
                downloadFailed={failedIds.has(talk.id)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // ── Main view (folder list + all talks) ──
  const downloadedTalks = talks.filter((t) => downloadedIds.has(t.id) || offlineStatus[t.id]);
  const availableRecent = recent.filter((entry) => talks.some((talk) => talk.id === entry.id));
  const showRecent = availableRecent.length > 0 && !searchQuery && activeFilter === "all";
  const showFolders = folders.length > 0 && (activeFilter === "all" || activeFilter === "folders") && !searchQuery;
  const showAllTalks = activeFilter === "all" || activeFilter === "downloaded";
  const talksToShow = activeFilter === "downloaded" ? downloadedTalks : talks;

  return (
    <div className="mx-auto w-full max-w-2xl overflow-x-hidden px-4 py-8 sm:px-6 sm:py-12">
      {/* Header */}
      <div className="mb-6">
        <h1
          className="sk-title sk-art-book mb-2 text-2xl font-semibold tracking-tight sm:text-3xl"
          style={{ color: "var(--color-ink)" }}
        >
          Talks library
        </h1>
        <p
          className="text-sm leading-relaxed"
          style={{ color: "var(--color-ink-muted)" }}
        >
          Curated lectures and khutbahs from trusted speakers
        </p>
      </div>

      {/* Search bar */}
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--color-ink-muted)" }} />
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search by title, speaker, or topic…"
          className="w-full rounded-xl py-3.5 pl-11 pr-4 text-base outline-none transition-colors focus:border-[var(--color-accent)]"
          style={{ border: "1px solid var(--color-paper-3)", backgroundColor: "var(--color-paper)", color: "var(--color-ink)", minHeight: 48 }}
          aria-label="Search talks"
        />
        {searchInput && (
          <button onClick={() => setSearchInput("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 transition-colors hover:bg-[var(--color-paper-2)]" aria-label="Clear search">
            <X className="h-4 w-4" style={{ color: "var(--color-ink-muted)" }} />
          </button>
        )}
      </div>

      {/* Filter pills */}
      {!searchQuery && (
        <div
          className="mb-6 flex gap-1 rounded-xl p-1"
          style={{ backgroundColor: "var(--color-paper-2)" }}
        >
          <FilterPill active={activeFilter === "all"} onClick={() => setActiveFilter("all")} label="All" />
          <FilterPill active={activeFilter === "folders"} onClick={() => setActiveFilter("folders")} label="Folders" />
          <FilterPill active={activeFilter === "downloaded"} onClick={() => setActiveFilter("downloaded")} label={`Downloaded${downloadedTalks.length > 0 ? ` (${downloadedTalks.length})` : ""}`} />
        </div>
      )}

      {evictNotice && (
        <div
          role="status"
          className="sk-card mb-5 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}
        >
          <span>{evictNotice}</span>
          <button onClick={() => setEvictNotice(null)} className="flex h-8 w-8 shrink-0 items-center justify-center" aria-label="Dismiss notice">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {downloadError && (
        <div
          role="alert"
          className="sk-card mb-5 flex items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs"
          style={{ borderColor: "color-mix(in oklab, var(--color-error) 25%, transparent)", color: "var(--color-error)" }}
        >
          <span>{downloadError}</span>
          <button onClick={() => setDownloadError(null)} className="flex h-8 w-8 shrink-0 items-center justify-center" aria-label="Dismiss download error">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Search results view */}
      {searchResults ? (
        searchResults.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No talks found"
            subtitle={`Nothing matches "${searchQuery}". Try searching by title, speaker name, or topic.`}
          >
            <button onClick={() => setSearchInput("")} className="mt-4 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--color-paper-2)]" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-soft)" }}>
              Clear search
            </button>
          </EmptyState>
        ) : (
          <div className="space-y-5">
            <p className="px-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              {searchResults.length} {searchResults.length === 1 ? "result" : "results"} for &ldquo;{searchQuery}&rdquo;
            </p>
            {Array.from(searchResultsByFolder!.entries()).map(([folderId, folderTalks]) => {
              const folder = folders.find((f) => f.id === folderId);
              return (
                <div key={folderId ?? "uncategorized"}>
                  {folder && (
                    <div className="mb-2 flex items-center gap-1.5 px-1">
                      <Folder className="h-3.5 w-3.5" style={{ color: "var(--color-accent)" }} />
                      <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>{folder.name}</span>
                    </div>
                  )}
                  {!folder && folderId !== null && (
                    <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Unknown folder</p>
                  )}
                  <div className="space-y-2.5">
                    {folderTalks.map((talk) => (
                      <TalkCard
                        key={talk.id}
                        talk={talk}
                        onPlay={() => playTalk(talk)}
                        isOffline={!!offlineStatus[talk.id] || downloadedIds.has(talk.id)}
                        isDownloading={downloadingIds.has(talk.id)}
                        onDownload={() => handleDownload(talk)}
                        onRemoveDownload={() => handleRemoveDownload(talk)}
                        onToggleComplete={() => handleToggleComplete(talk)}
                        progress={dlProgress[talk.id] ?? null}
                        downloadFailed={failedIds.has(talk.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : folders.length === 0 && talks.length === 0 ? (
        /* Empty library — no folders and no talks at all */
        <EmptyState
          icon={Headphones}
          title="No talks available yet"
          subtitle="Lectures and khutbahs from trusted speakers will appear here. This library is curated by hand, not generated."
        />
      ) : activeFilter === "downloaded" && downloadedTalks.length === 0 ? (
        /* Downloaded filter active but nothing downloaded */
        <EmptyState
          icon={Download}
          title="Nothing downloaded yet"
          subtitle="Download talks to listen offline. Tap the download icon next to any talk to save it."
        >
          <button
            onClick={() => setActiveFilter("all")}
            className="mt-4 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors"
            style={{ backgroundColor: "var(--color-accent)", color: "var(--color-paper)" }}
          >
            Browse all talks
          </button>
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {/* Continue Listening (recently played) */}
          {showRecent && (
            <RecentSection
              recent={availableRecent}
              onPlay={(talkId) => {
                const talk = talks.find((t) => t.id === talkId);
                if (talk) playTalk(talk);
              }}
              onRemove={handleRemoveRecent}
            />
          )}

          {/* Folders — 2-column grid on wider screens, single column on mobile */}
          {showFolders && (
            <section>
              <h2 className="mb-3 px-1 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Folders</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {folders.map((folder) => {
                  const folderTalks = talksInFolder(folder.id);
                  const count = folderTalks.length;
                  const completedCount = folderTalks.filter((t) => t.progress?.completed).length;
                  const colorTokens = getFolderColor(folder.folderColor, folder.sortOrder);
                  return (
                    <button
                      key={folder.id}
                      onClick={() => setSelectedFolder(folder)}
                      className="group relative flex flex-col gap-3 rounded-2xl border p-4 text-left transition-[border-color,box-shadow] hover:shadow-sm"
                      style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
                    >
                      <div className="flex items-center gap-3">
                        {folder.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={folder.imageUrl}
                            alt=""
                            className="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-[var(--color-paper-3)]"
                            loading="lazy"
                          />
                        ) : (
                          <div
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-[1.03]"
                            style={{ backgroundColor: colorTokens.soft }}
                          >
                            <Folder className="h-5 w-5" style={{ color: colorTokens.accent }} />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{folder.name}</p>
                          <p className="mt-0.5 text-[11px]" style={{ color: colorTokens.text }}>
                            {count > 0 ? `${completedCount}/${count} listened` : "Empty"}
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" style={{ color: "var(--color-ink-muted)" }} />
                      </div>
                      {/* Folder progress bar */}
                      {count > 0 && (
                        <div className="h-1 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-3)" }}>
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${(completedCount / count) * 100}%`,
                              backgroundColor: colorTokens.accent,
                            }}
                          />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* All talks / downloaded talks */}
          {showAllTalks && (
            <section>
              {(showFolders || activeFilter === "downloaded") && (
                <h2 className="mb-3 px-1 text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>
                  {activeFilter === "downloaded" ? "Downloaded" : "All talks"}
                </h2>
              )}
              {talksToShow.length === 0 ? (
                <p className="px-1 text-sm" style={{ color: "var(--color-ink-muted)" }}>No talks available.</p>
              ) : (
                <div className="space-y-2.5">
                  {talksToShow.map((talk) => (
                    <TalkCard
                      key={talk.id}
                      talk={talk}
                      onPlay={() => playTalk(talk)}
                      isOffline={!!offlineStatus[talk.id] || downloadedIds.has(talk.id)}
                      isDownloading={downloadingIds.has(talk.id)}
                      onDownload={() => handleDownload(talk)}
                      onRemoveDownload={() => handleRemoveDownload(talk)}
                      onToggleComplete={() => handleToggleComplete(talk)}
                      progress={dlProgress[talk.id] ?? null}
                      downloadFailed={failedIds.has(talk.id)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Filter Pill ───

function FilterPill({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className="flex flex-1 items-center justify-center rounded-lg px-4 py-2.5 text-sm font-medium transition-colors"
      style={{
        backgroundColor: active ? "var(--color-paper)" : "transparent",
        color: active ? "var(--color-ink)" : "var(--color-ink-muted)",
        boxShadow: active ? "0 1px 3px rgba(0,0,0,0.06)" : "none",
      }}
    >
      {label}
    </button>
  );
}

// ─── Continue Listening (Recently Played) ───

function RecentSection({
  recent,
  onPlay,
  onRemove,
}: {
  recent: RecentEntry[];
  onPlay: (talkId: string) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <section>
      <div className="mb-3 flex items-center gap-1.5 px-1">
        <History className="h-3.5 w-3.5" style={{ color: "var(--color-accent)" }} />
        <h2 className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--color-ink-muted)" }}>Continue listening</h2>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: "none" }}>
        {recent.map((entry) => (
          <div key={entry.id} className="group relative w-36 shrink-0">
            <button
              onClick={() => onPlay(entry.id)}
              className="sk-card flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors hover:border-[var(--color-paper-3)]"
              style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, transparent)" }}>
                <Play className="h-4 w-4" style={{ color: "var(--color-accent)" }} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold" style={{ color: "var(--color-ink)" }}>{entry.title}</p>
                <p className="mt-0.5 truncate text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
                  {entry.speaker || entry.folderName || "Tap to resume"}
                </p>
              </div>
            </button>
            <button
              onClick={() => onRemove(entry.id)}
              className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full transition-opacity"
              style={{ backgroundColor: "var(--color-paper-2)", color: "var(--color-ink-muted)" }}
              aria-label="Remove from recent"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

// ─── Empty State ───

function EmptyState({
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center rounded-2xl border px-6 py-14 text-center"
      style={{
        borderColor: "var(--color-paper-3)",
        backgroundColor: "color-mix(in oklab, var(--color-paper) 60%, var(--color-paper-2))",
      }}
    >
      <div
        className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl"
        style={{
          backgroundColor: "color-mix(in oklab, var(--color-accent) 8%, transparent)",
          border: "1px solid color-mix(in oklab, var(--color-accent) 15%, transparent)",
        }}
      >
        <Icon className="h-7 w-7" style={{ color: "var(--color-accent)" }} />
      </div>
      <p className="text-sm font-semibold" style={{ color: "var(--color-ink)" }}>{title}</p>
      {subtitle && (
        <p className="mt-1.5 max-w-xs text-xs leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
          {subtitle}
        </p>
      )}
      {children}
    </div>
  );
}

// ─── Talk Card (Redesigned) ───
// Layout: [checkmark] [play] [title + meta] [download top-right]
// Completed talks get a subtle green tint and the checkmark fills green.

function TalkCard({
  talk,
  onPlay,
  isOffline,
  isDownloading,
  onDownload,
  onRemoveDownload,
  onToggleComplete,
  progress,
  downloadFailed,
}: {
  talk: Talk;
  onPlay: () => void;
  isOffline: boolean;
  isDownloading: boolean;
  onDownload: () => void;
  onRemoveDownload: () => void;
  onToggleComplete: () => void;
  progress?: { done: number; total: number } | null;
  downloadFailed?: boolean;
}) {
  const isExternal = !talk.streamUrl && talk.externalUrl;
  const isCompleted = !!talk.progress?.completed;
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;

  return (
    <div
      className="sk-card relative flex items-center gap-2.5 rounded-xl border p-3.5 transition-colors sm:gap-3 sm:p-4"
      style={{
        borderColor: isCompleted
          ? "color-mix(in oklab, var(--color-success) 20%, var(--color-paper-3))"
          : "var(--color-paper-3)",
        backgroundColor: isCompleted
          ? "color-mix(in oklab, var(--color-success) 3%, var(--color-paper))"
          : "var(--color-paper)",
        minHeight: 84, // was 60px — too cramped for a two-line meta + 44px play target
        opacity: isCompleted ? 0.7 : 1,
      }}
    >
      {/* Checkmark box — left side */}
      <button
        onClick={onToggleComplete}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-2 transition-all active:scale-90"
        style={{
          borderColor: isCompleted ? "var(--color-success)" : "var(--color-paper-3)",
          backgroundColor: isCompleted ? "var(--color-success)" : "transparent",
        }}
        aria-label={isCompleted ? "Mark as not listened" : "Mark as listened"}
      >
        {isCompleted ? (
          <Check className="h-4 w-4" style={{ color: "var(--color-paper)" }} strokeWidth={3} />
        ) : (
          <Circle className="h-3 w-3" style={{ color: "transparent" }} />
        )}
      </button>

      {/* Play button */}
      {isExternal ? (
        <a
          href={talk.externalUrl!}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, transparent)" }}
          aria-label={`Open ${talk.title} externally`}
        >
          <ExternalLink className="h-4 w-4" style={{ color: "var(--color-accent)" }} />
        </a>
      ) : (
        <button
          onClick={onPlay}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
          style={{ backgroundColor: "color-mix(in oklab, var(--color-accent) 10%, transparent)" }}
          aria-label={`Play ${talk.title}`}
        >
          <Play className="h-4 w-4" style={{ color: "var(--color-accent)" }} />
        </button>
      )}

      {/* Content */}
      <div className="min-w-0 flex-1">
        <h3
          className="truncate text-sm font-semibold leading-tight sm:text-[15px]"
          style={{
            color: "var(--color-ink)",
            textDecoration: isCompleted ? "line-through" : "none",
            textDecorationColor: "var(--color-ink-muted)",
          }}
        >
          {talk.title}
        </h3>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {talk.speaker && (
            <span className="truncate text-xs" style={{ color: "var(--color-ink-muted)" }}>{talk.speaker}</span>
          )}
          {talk.duration && (
            <span className="flex items-center gap-0.5 text-xs" style={{ color: "var(--color-ink-muted)" }}>
              <Clock className="h-3 w-3" /> {formatDuration(talk.duration)}
            </span>
          )}
          {isOffline && (
            <span className="flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "color-mix(in oklab, var(--color-success) 10%, transparent)", color: "var(--color-success)" }}>
              <Download className="h-2.5 w-2.5" /> Offline
            </span>
          )}
        </div>
      </div>

      {/* Download button — small, top-right corner. Failed downloads get a
          per-item state (red retry), in-flight ones show real progress. */}
      {talk.streamUrl && !isExternal && (
        <button
          onClick={isOffline ? onRemoveDownload : onDownload}
          disabled={isDownloading}
          className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:opacity-50"
          style={{
            color: downloadFailed
              ? "var(--color-error)"
              : isOffline ? "var(--color-success)" : "var(--color-ink-muted)",
            backgroundColor: isOffline
              ? "color-mix(in oklab, var(--color-success) 10%, transparent)"
              : downloadFailed
              ? "color-mix(in oklab, var(--color-error) 10%, transparent)"
              : "transparent",
          }}
          aria-label={
            downloadFailed
              ? `Download failed for ${talk.title} — tap to retry`
              : isOffline ? "Remove offline copy" : "Download for offline use"
          }
        >
          {isDownloading ? (
            pct !== null ? (
              <span className="text-[9px] font-bold tabular-nums" style={{ color: "var(--color-accent)" }}>{pct}%</span>
            ) : (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            )
          ) : downloadFailed ? (
            <AlertCircle className="h-3.5 w-3.5" />
          ) : isOffline ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
        </button>
      )}
      {/* Real progress bar under the card while downloading */}
      {isDownloading && pct !== null && (
        <div
          className="absolute inset-x-3 bottom-1 h-0.5 overflow-hidden rounded-full"
          style={{ backgroundColor: "var(--color-paper-3)" }}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="h-full rounded-full transition-[width]" style={{ width: `${pct}%`, backgroundColor: "var(--color-accent)" }} />
        </div>
      )}
    </div>
  );
}
