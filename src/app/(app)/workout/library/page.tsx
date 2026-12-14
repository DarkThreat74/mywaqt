"use client";

import { useState } from "react";
import Link from "next/link";
import { EXERCISES, MUSCLE_GROUP, GROUPS, exerciseFamilyKey, type Exercise } from "@/lib/workout/exercises";
import { ExerciseMedia } from "@/lib/workout/diagrams";
import { SCIENCE } from "@/lib/workout/science";
import { tierColor } from "@/lib/workout/tiers";
import { ArchetypePicker, type PickedExercise } from "@/components/workout/ArchetypePicker";

const TIERS = ["all", "S", "A", "B", "C", "D", "F"] as const;

export default function LibraryPage() {
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [headFilter, setHeadFilter] = useState("all");
  const [view, setView] = useState<Exercise | null>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const list = EXERCISES.filter((x) => {
    if (groupFilter !== "all") {
      if (MUSCLE_GROUP[x.muscle] !== groupFilter) return false;
      if (headFilter !== "all" && (x.head ?? x.muscle) !== headFilter) return false;
    }
    if (tierFilter !== "all" && x.tier !== tierFilter) return false;
    if (search && !x.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  // Group movement variations under a parent card — "Lat Pulldown" once, with
  // its 8 grips nested behind a count chip instead of 8 separate rows.
  const fams = new Map<string, Exercise[]>();
  for (const x of list) {
    const k = exerciseFamilyKey(x.slug);
    const arr = fams.get(k) || [];
    arr.push(x);
    fams.set(k, arr);
  }
  const allGroups = [...fams.values()].map((m) => m.slice().sort((a, b) => a.name.length - b.name.length));
  const filtering = !!search || tierFilter !== "all" || groupFilter !== "all" || headFilter !== "all";
  const groups = filtering || showAll ? allGroups : allGroups.slice(0, 60);

  return (
    <div className="page-fade mx-auto w-full px-4 py-6">
      <div className="flex items-center gap-3">
        <Link href="/workout" className="text-sm" style={{ color: "var(--color-ink-muted)" }}>←</Link>
        <h1 className="sk-title sk-art-book text-base font-semibold" style={{ color: "var(--color-ink)" }}>Exercise library</h1>
        <span className="ml-auto text-[10px]" style={{ color: "var(--color-ink-muted)" }}>{list.length}</span>
      </div>

      <input id="library-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…"
        className="mt-3 w-full rounded-lg border px-3 py-2 text-xs outline-none"
        style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />

      {search && (
      <div className="mt-2 flex gap-1">
        {TIERS.map((t) => (
          <button key={t} type="button" onClick={() => setTierFilter(t)}
            aria-pressed={tierFilter === t}
            className="sk-chip rounded-full border px-2.5 py-1 text-[10px] font-medium"
            style={{ borderColor: tierFilter === t ? "var(--color-ink)" : "var(--color-paper-3)", color: tierFilter === t ? "var(--color-ink)" : "var(--color-ink-muted)" }}>
            {t === "all" ? "All" : t}
          </button>
        ))}
      </div>
      )}

      {search && (
      <div className="relative mt-2">
        <button type="button" onClick={() => setOpen(!open)}
          className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
          <span>{groupFilter === "all" ? "All muscles" : GROUPS.find((g) => g.key === groupFilter)?.label}</span>
          <span style={{ color: "var(--color-ink-muted)" }}>▾</span>
        </button>
        {open && (
          <div className="absolute inset-x-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-lg border shadow-lg"
            style={{ borderColor: "var(--color-paper-3)", backgroundColor: "var(--color-paper)" }}>
            {[{ key: "all", label: "All muscles" }, ...GROUPS].map((g) => (
              <button key={g.key} type="button" onClick={() => { setGroupFilter(g.key); setHeadFilter("all"); setOpen(false); }}
                className="block w-full px-3 py-2 text-left text-xs hover:bg-[var(--color-paper-2)]" style={{ color: "var(--color-ink)" }}>
                {g.label}
              </button>
            ))}
          </div>
        )}
      </div>
      )}
      {search && groupFilter !== "all" && (
        <div className="mt-2 flex flex-wrap gap-1">
          {[{ key: "all", label: "All" }, ...(GROUPS.find((g) => g.key === groupFilter)?.heads || [])].map((h) => (
            <button key={h.key} type="button" onClick={() => setHeadFilter(h.key)}
              aria-pressed={headFilter === h.key}
              className="sk-chip rounded-full border px-2.5 py-1 text-[10px]"
              style={{ borderColor: headFilter === h.key ? "var(--color-ink)" : "var(--color-paper-3)", color: headFilter === h.key ? "var(--color-ink)" : "var(--color-ink-muted)" }}>
              {h.label}
            </button>
          ))}
        </div>
      )}

      {/* Browse = the drill-down configurator (idle) or flat results (typing).
          Picking a card opens its detail sheet either way. */}
      {!search && (
        <div className="mt-3">
          <ArchetypePicker
            catalog={EXERCISES}
            onPick={(picked: PickedExercise) => {
              const target = EXERCISES.find((e) => e.slug === picked.slug)
                ?? (picked.baseSlug ? EXERCISES.find((e) => e.slug === picked.baseSlug) : undefined);
              if (target) setView(target);
            }}
            onSearchMode={() => {
              const el = document.getElementById("library-search");
              el?.focus();
            }}
          />
        </div>
      )}
      {search && (
      <div className="mt-3 space-y-1.5">
        {groups.map(([x, ...variants]) => (
          <div key={x.slug}>
            <div className="sk-card flex items-center gap-2.5 rounded-lg border p-2 hover:bg-[var(--color-paper-2)]"
              style={{ borderColor: "var(--color-paper-3)" }}>
              <button type="button" onClick={() => setView(x)}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                <ExerciseMedia slug={x.slug} pattern={x.pattern}
                  className="h-10 w-10 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: "var(--color-paper-2)" }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium" style={{ color: "var(--color-ink)" }}>{x.name}</span>
                  <span className="block truncate text-[10px] capitalize" style={{ color: "var(--color-ink-muted)" }}>{x.muscle.replace(/_/g, " ")} · {x.equip}</span>
                </span>
                {x.tier && <span className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold" style={{ backgroundColor: tierColor(x.tier), color: "#fff" }}>{x.tier}</span>}
              </button>
              {variants.length > 0 && (
                <button type="button"
                  onClick={() => setExpanded((s) => { const n = new Set(s); if (n.has(x.slug)) n.delete(x.slug); else n.add(x.slug); return n; })}
                  aria-label={`${expanded.has(x.slug) ? "Hide" : "Show"} ${variants.length} variations of ${x.name}`}
                  className="shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold"
                  style={{ borderColor: "var(--color-accent)", color: "var(--color-accent)" }}>
                  {expanded.has(x.slug) ? "−" : `+${variants.length}`}
                </button>
              )}
            </div>
            {expanded.has(x.slug) && variants.map((v) => (
              <button key={v.slug} type="button" onClick={() => setView(v)}
                className="mt-1 flex w-full items-center gap-2.5 rounded-lg border border-dashed p-2 pl-6 text-left hover:bg-[var(--color-paper-2)]"
                style={{ borderColor: "var(--color-paper-3)" }}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px]" style={{ color: "var(--color-ink)" }}>{v.name}</p>
                </div>
                {v.tier && <span className="rounded px-1.5 py-0.5 text-[9px] font-bold" style={{ backgroundColor: tierColor(v.tier), color: "#fff" }}>{v.tier}</span>}
              </button>
            ))}
          </div>
        ))}
        {list.length === 0 && (
          <p className="py-8 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>
            No exercises match {search ? `“${search}”` : "these filters"} —{" "}
            <button type="button" className="underline" onClick={() => { setSearch(""); setTierFilter("all"); setGroupFilter("all"); setHeadFilter("all"); }}>
              clear filters
            </button>
          </p>
        )}
      </div>
      )}
      {!filtering && search && !showAll && allGroups.length > 60 && (
        <button type="button" onClick={() => setShowAll(true)}
          className="mt-3 w-full rounded-lg border py-2.5 text-xs font-medium"
          style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
          Show all {list.length} exercises
        </button>
      )}
      <p className="mt-6 text-center text-[10px]" style={{ color: "var(--color-ink-muted)" }}>
        Exercise illustrations by{" "}
        <a href="https://github.com/bryllim/workout-guide" target="_blank" rel="noreferrer" className="underline">Workout Guide</a>{" "}
        and Everkinetic, CC BY-SA 4.0.
      </p>

      {view && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" style={{ backgroundColor: "rgba(0,0,0,0.5)" }} onClick={() => setView(null)}>
          <div className="sk-card max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl sm:rounded-2xl border p-5"
            style={{ backgroundColor: "var(--color-paper)", borderColor: "var(--color-paper-3)" }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-semibold" style={{ color: "var(--color-ink)" }}>{view.name}</h2>
              <button type="button" onClick={() => setView(null)} className="text-lg" style={{ color: "var(--color-ink-muted)" }}>✕</button>
            </div>
            <ExerciseMedia slug={view.slug} pattern={view.pattern} className="mt-4 aspect-square w-full rounded-xl" style={{ backgroundColor: "var(--color-paper-2)" }} />
            {view.howto && <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--color-ink)" }}>{view.howto}</p>}
            {view.tierWhy && <p className="mt-3 text-xs" style={{ color: "var(--color-ink)" }}><span className="font-semibold">Why {view.tier}:</span> {view.tierWhy}</p>}
            {SCIENCE[view.slug] && <p className="mt-3 text-xs" style={{ color: "var(--color-ink-muted)" }}>{SCIENCE[view.slug].science}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
