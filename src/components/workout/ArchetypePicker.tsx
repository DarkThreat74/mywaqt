"use client";

/**
 * ArchetypePicker — the drill-down exercise configurator.
 *
 *   GROUP → MUSCLE/HEAD → ARCHETYPE → VARIANT CARD → IMPLEMENT → add
 *
 * Implements the hybrid collapse the user specced: position variants keep
 * their own cards; implements are options on the card. Exact bank matches
 * resolve to real slugs; unmatched combos synthesize a `synth:` slug that
 * inherits the variant's canonical card (media/cues) with the implement
 * factor attached.
 */

import { useMemo, useState } from "react";
import { ChevronRight, ChevronLeft, Plus, Search } from "lucide-react";
import type { Exercise } from "@/lib/workout/exercises-meta";
import { GROUPS } from "@/lib/workout/exercises";
import { MUSCLE_GROUP } from "@/lib/workout/exercises-meta";

// group key → muscle keys that belong to it (reverse of MUSCLE_GROUP)
const MUSCLE_GROUP_KEYS: Record<string, string[]> = Object.entries(MUSCLE_GROUP).reduce(
  (acc, [muscle, group]) => {
    (acc[group] = acc[group] ?? []).push(muscle);
    return acc;
  }, {} as Record<string, string[]>);
import {
  fileSlug, resolveCombo, archetypesForMuscle,
  IMPLEMENT_LABEL, IMPLEMENT_ORDER,
  type Archetype, type ArchetypeVariant, type ImplementKey,
} from "@/lib/workout/archetypes";
import { ExerciseMedia } from "@/lib/workout/diagrams";
import { SKILL_TREES, DIFFICULTY_COLORS, stepMediaSlug } from "@/lib/workout/calisthenics";

export interface PickedExercise {
  slug: string;            // real slug or synth:a:v:i
  name: string;
  synthesized: boolean;
  implementFactor?: number;
  baseSlug?: string;       // media/cue donor for synths
}

type Step =
  | { level: "groups" }
  | { level: "heads"; group: string }
  | { level: "archetypes"; group: string; muscles: string[]; head?: string }
  | { level: "variants"; group: string; muscles: string[]; archetype: Archetype; head?: string }
  | { level: "implements"; group: string; muscles: string[]; archetype: Archetype; variant: ArchetypeVariant; head?: string }
  | { level: "trees" }
  | { level: "tree"; treeKey: string };

const ink = "var(--color-ink)";
const mut = "var(--color-ink-muted)";
const acc = "var(--color-accent)";
const p2 = "var(--color-paper-2)";
const p3 = "var(--color-paper-3)";

function Crumb({ items, onJump }: { items: string[]; onJump: (depth: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1 text-[11px]" style={{ color: mut }}>
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="h-3 w-3 opacity-50" />}
          <button type="button" onClick={() => onJump(i)}
            className={i === items.length - 1 ? "font-semibold" : "underline decoration-dotted underline-offset-2"}
            style={{ color: i === items.length - 1 ? ink : mut }}>
            {it}
          </button>
        </span>
      ))}

    </div>
  );
}

/** 0–3 emphasis rendered as filled/empty dots. */
function EmphasisDots({ n }: { n: number }) {
  return (
    <span className="inline-flex gap-0.5 align-middle">
      {[1, 2, 3].map((i) => (
        <span key={i} className="inline-block h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: i <= n ? acc : p3 }} />
      ))}
    </span>
  );
}

export function ArchetypePicker({
  catalog,
  onPick,
  onSearchMode,
}: {
  catalog: Exercise[];
  onPick: (p: PickedExercise) => void;
  onSearchMode?: () => void;
}) {
  const [step, setStep] = useState<Step>({ level: "groups" });
  const [positionFilter, setPositionFilter] = useState<string | null>(null);
  const [showSynth, setShowSynth] = useState(false);

  const catalogMap = useMemo(() => new Map(catalog.map((e) => [e.slug, e])), [catalog]);

  // File the whole catalog once per catalog load
  const filings = useMemo(() => {
    const map = new Map<string, ReturnType<typeof fileSlug>>();
    for (const ex of catalog) map.set(ex.slug, fileSlug(ex.slug, ex));
    return map;
  }, [catalog]);

  // Per-muscle counts (for group/head rows)
  const muscleCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const ex of catalog) c.set(ex.muscle, (c.get(ex.muscle) ?? 0) + 1);
    return c;
  }, [catalog]);

  const reset = () => { setStep({ level: "groups" }); setPositionFilter(null); };

  const crumbs: string[] = [];
  if (step.level === "trees") crumbs.push("Skill trees");
  if (step.level === "tree") {
    crumbs.push("Skill trees");
    const t = SKILL_TREES.find((x) => x.key === step.treeKey);
    if (t) crumbs.push(t.name);
  }
  if (step.level !== "groups" && step.level !== "trees" && step.level !== "tree") crumbs.push(groupLabel((step as { group: string }).group));
  if ("muscles" in step) crumbs.push(muscleLabel(step.muscles[0]));
  if (step.level === "variants" || step.level === "implements") crumbs.push(step.archetype.label);
  if (step.level === "implements") crumbs.push(step.variant.label);

  function groupLabel(g: string) {
    return GROUPS.find((x) => x.key === g)?.label ?? g.replace(/_/g, " ");
  }
  function muscleLabel(m: string) {
    return m.replace(/_/g, " ");
  }

  function jump(depth: number) {
    if (depth === 0 && step.level === "tree") {
      setStep({ level: "trees" });
    } else if (depth === 0 && step.level === "trees") {
      setStep({ level: "groups" });
    } else if (depth === 0 && step.level !== "groups") {
      const g = (step as { group: string }).group;
      setStep({ level: "heads", group: g });
    } else if (depth === 1 && "muscles" in step) {
      setStep({ level: "archetypes", group: step.group, muscles: step.muscles, head: step.head });
    } else if (depth === 2 && (step.level === "implements")) {
      setStep({ level: "variants", group: step.group, muscles: step.muscles, archetype: step.archetype, head: step.head });
    }
    setPositionFilter(null);
  }

  const pickCombo = (archetype: Archetype, variant: ArchetypeVariant, implement: ImplementKey) => {
    const combo = resolveCombo(archetype, variant, implement, catalogMap);
    const synthSlug = combo.slug ?? `synth:${archetype.key}:${variant.key}:${implement}`;
    onPick({
      slug: synthSlug,
      name: combo.name,
      synthesized: combo.synthesized,
      implementFactor: combo.implementFactor,
      baseSlug: variant.members[0],
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* breadcrumb + search shortcut */}
      <div className="flex items-center justify-between gap-2">
        {step.level === "groups" ? (
          <p className="text-[11px]" style={{ color: mut }}>Pick a muscle group — or search the whole library</p>
        ) : (
          <Crumb items={crumbs} onJump={jump} />
        )}
        {onSearchMode && (
          <button type="button" onClick={onSearchMode} aria-label="Search all exercises"
            className="shrink-0 rounded-full border p-1.5" style={{ borderColor: p3, color: mut }}>
            <Search className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* ── LEVEL: groups ── */}
      {step.level === "groups" && (
        <div className="grid grid-cols-2 gap-2">
          {GROUPS.map((g) => {
            const count = g.heads.reduce((s, h) => {
              // count exercises whose muscle maps to this group
              return s + (muscleCounts.get(h.key) ?? 0);
            }, 0) + (muscleCounts.get(g.key) ?? 0);
            return (
              <button key={g.key} type="button"
                onClick={() => setStep({ level: "heads", group: g.key })}
                className="flex items-center justify-between rounded-xl border px-3 py-3 text-left"
                style={{ borderColor: p3, backgroundColor: p2 }}>
                <span>
                  <span className="block text-sm font-semibold" style={{ color: ink }}>{g.label}</span>
                  <span className="block text-[10px]" style={{ color: mut }}>{count.toLocaleString()} exercises · {g.heads.length} target{g.heads.length === 1 ? "" : "s"}</span>
                </span>
                <ChevronRight className="h-4 w-4" style={{ color: mut }} />
              </button>
            );
          })}
        </div>
      )}

      {/* ── LEVEL: groups — calisthenics skill trees entry ── */}
      {step.level === "groups" && (
        <button type="button" onClick={() => setStep({ level: "trees" })}
          className="flex items-center justify-between rounded-xl border px-3 py-3 text-left"
          style={{ borderColor: p3, backgroundColor: p2 }}>
          <span>
            <span className="block text-sm font-semibold" style={{ color: ink }}>Calisthenics skill trees</span>
            <span className="block text-[10px]" style={{ color: mut }}>
              {SKILL_TREES.length} progressions — levers, planche, muscle-up, flags, vertical power, grip · difficulty tiers · advancement tracking
            </span>
          </span>
          <ChevronRight className="h-4 w-4" style={{ color: mut }} />
        </button>
      )}

      {/* ── LEVEL: heads/muscles within a group ── */}
      {step.level === "heads" && (() => {
        const g = GROUPS.find((x) => x.key === step.group)!;
        // muscles represented in this group: heads whose key is a muscle, plus group's own muscle key
        // Head rows resolve to muscle keys: when the head is itself a muscle
        // (quads, lats…) it opens that muscle alone; when it's a sub-region
        // (upper chest, long head…) it opens the whole group with the head as
        // the emphasis filter — incline work would be invisible otherwise.
        const groupMuscles = MUSCLE_GROUP_KEYS[step.group] ?? [step.group];
        const rows = g.heads.map((h) => {
          const muscles = muscleCounts.has(h.key) ? [h.key] : groupMuscles;
          const count = muscles.reduce((sum, m) => sum + (muscleCounts.get(m) ?? 0), 0);
          return { ...h, muscles, count };
        }).filter((r) => r.count > 0);
        const unique = rows.filter((r, i) => rows.findIndex((x) => x.key === r.key) === i);
        return (
          <div className="flex flex-col gap-1.5">
            <button type="button" onClick={reset} className="flex items-center gap-1 text-[11px]" style={{ color: mut }}>
              <ChevronLeft className="h-3 w-3" /> All groups
            </button>
            {unique.map((r) => (
              <button key={r.key} type="button"
                onClick={() => setStep({ level: "archetypes", group: step.group, muscles: r.muscles, head: r.key })}
                className="flex items-center justify-between rounded-xl border px-3 py-2.5 text-left"
                style={{ borderColor: p3 }}>
                <span>
                  <span className="block text-sm font-medium" style={{ color: ink }}>{r.label}</span>
                  <span className="block text-[10px]" style={{ color: mut }}>{r.count} exercises</span>
                </span>
                <ChevronRight className="h-4 w-4" style={{ color: mut }} />
              </button>
            ))}
          </div>
        );
      })()}

      {/* ── LEVEL: archetypes for the muscle, ranked by emphasis on the chosen head ── */}
      {step.level === "archetypes" && (() => {
        const merged = step.muscles.map((m) => archetypesForMuscle(m, catalog));
        const hand = merged.flatMap((r) => r.hand);
        const autoClusters = merged.flatMap((r) => r.autoClusters);
        const head = step.head;
        const ranked = [...hand].sort((a, b) => {
          if (!head) return 0;
          const score = (x: Archetype) => Math.max(0, ...x.variants.map((v) => v.emphasis?.[head] ?? 0));
          return score(b) - score(a);
        });
        return (
          <div className="flex flex-col gap-1.5">
            {ranked.map((a) => {
              const best = head ? Math.max(...a.variants.map((v) => v.emphasis?.[head] ?? 0)) : 0;
              return (
                <button key={a.key} type="button"
                  onClick={() => setStep({ level: "variants", group: step.group, muscles: step.muscles, archetype: a, head })}
                  className="flex items-center justify-between rounded-xl border px-3 py-2.5 text-left"
                  style={{ borderColor: p3 }}>
                  <span>
                    <span className="flex items-center gap-2 text-sm font-medium" style={{ color: ink }}>
                      {a.label}
                      {head != null && best > 0 && <EmphasisDots n={best} />}
                    </span>
                    <span className="block text-[10px]" style={{ color: mut }}>
                      {a.variants.length} variant{a.variants.length === 1 ? "" : "s"}
                      {head != null && best > 0 ? ` · targets ${muscleLabel(head)}` : ""}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4" style={{ color: mut }} />
                </button>
              );
            })}
            {autoClusters.map((c) => (
              <AutoClusterRow key={c.key} clusterKey={c.key} count={c.count} catalog={catalog} filings={filings}
                onPick={onPick} />
            ))}
          </div>
        );
      })()}

      {/* ── LEVEL: variant cards with position filters ── */}
      {step.level === "variants" && (() => {
        const a = step.archetype;
        const positions = a.positions ?? [];
        const variants = a.variants.filter((v) => !positionFilter || v.position === positionFilter);
        // loose members — filed into this archetype but no confident variant
        const loose = catalog.filter((ex) => {
          const f = filings.get(ex.slug);
          return f?.archetypeKey === a.key && f.variantKey === null;
        });
        return (
          <div className="flex flex-col gap-2">
            {positions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <FilterChip active={positionFilter === null} label="All" onClick={() => setPositionFilter(null)} />
                {positions.map((p) => (
                  <FilterChip key={p.key} active={positionFilter === p.key} label={p.label} title={p.note}
                    onClick={() => setPositionFilter(positionFilter === p.key ? null : p.key)} />
                ))}
              </div>
            )}
            {variants.map((v) => (
              <VariantCard key={v.key} archetype={a} variant={v} catalogMap={catalogMap} head={step.head}
                onOpen={() => { setShowSynth(false); setStep({ level: "implements", group: step.group, muscles: step.muscles, archetype: a, variant: v, head: step.head }); }} />
            ))}
            {loose.length > 0 && (
              <details className="rounded-xl border px-3 py-2" style={{ borderColor: p3 }}>
                <summary className="cursor-pointer text-xs font-medium" style={{ color: mut }}>
                  More {a.label.toLowerCase()} movements ({loose.length})
                </summary>
                <div className="mt-2 flex flex-col gap-1">
                  {loose.slice(0, 60).map((ex) => (
                    <LooseRow key={ex.slug} ex={ex} onPick={onPick} />
                  ))}
                </div>
              </details>
            )}
          </div>
        );
      })()}

      {/* ── LEVEL: implement choice → assembled card ── */}
      {step.level === "implements" && (() => {
        const { archetype: a, variant: v } = step;
        const impls = (v.implements ?? a.implements)
          .filter((i) => i.key !== "bodyweight" || v.members.some((m) => /pushup|pull-up|chin-up|dip|nordic|pistol|dragon|hang/.test(m)))
          .sort((x, y) => IMPLEMENT_ORDER.indexOf(x.key) - IMPLEMENT_ORDER.indexOf(y.key));
        // Real bank cards lead as compact chips; synthesized combos hide behind
        // the small "more" toggle — the common case is one tap, no scrolling.
        const rows = impls.map((impl) => ({ impl, combo: resolveCombo(a, v, impl.key, catalogMap) }));
        const real = rows.filter((r) => !r.combo.synthesized);
        const synth = rows.filter((r) => r.combo.synthesized);
        const chip = (r: { impl: (typeof rows)[number]["impl"]; combo: (typeof rows)[number]["combo"] }, synthesized: boolean) => (
          <button key={r.impl.key} type="button" onClick={() => pickCombo(a, v, r.impl.key)}
            className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
            title={`${r.impl.factor > 0 ? `×${r.impl.factor} load` : "bodyweight"}${r.impl.uni ? " · per hand" : ""}${r.impl.note ? ` — ${r.impl.note}` : ""}${synthesized ? " · estimated combo" : ""}`}
            style={{
              borderColor: synthesized ? p3 : acc,
              color: synthesized ? mut : ink,
              backgroundColor: synthesized ? "transparent" : "var(--color-accent-faint)",
              borderStyle: synthesized ? "dashed" : "solid",
            }}>
            {IMPLEMENT_LABEL[r.impl.key]}
            {synthesized && <span className="text-[8px]" style={{ color: mut }}>est.</span>}
            <Plus className="h-3 w-3" style={{ color: acc }} />
          </button>
        );
        return (
          <div className="flex flex-col gap-2">
            {/* preview of the canonical card first — the implement chips sit
                right under it, one glance = what + which equipment */}
            <VariantCard archetype={a} variant={v} catalogMap={catalogMap} head={step.head} preview />
            <div className="flex flex-wrap items-center gap-1.5">
              {real.map((r) => chip(r, false))}
              {synth.length > 0 && (
                <button type="button" onClick={() => setShowSynth(!showSynth)}
                  className="rounded-full px-1.5 py-1 text-[10px]"
                  style={{ color: mut }}>
                  {showSynth ? "less ▴" : `+${synth.length} more ▾`}
                </button>
              )}
            </div>
            {showSynth && synth.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {synth.map((r) => chip(r, true))}
              </div>
            )}
            <p className="text-[10px]" style={{ color: mut }}>
              Solid chips exist in the library with real ratios · dashed are estimated combos.
            </p>
          </div>
        );
      })()}

      {/* ── LEVEL: skill tree list ── */}
      {step.level === "trees" && (
        <div className="flex flex-col gap-1.5">
          <button type="button" onClick={reset} className="flex items-center gap-1 text-[11px]" style={{ color: mut }}>
            <ChevronLeft className="h-3 w-3" /> All groups
          </button>
          {SKILL_TREES.map((t) => {
            const top = t.steps[t.steps.length - 1];
            return (
              <button key={t.key} type="button" onClick={() => setStep({ level: "tree", treeKey: t.key })}
                className="flex items-center justify-between rounded-xl border px-3 py-2.5 text-left"
                style={{ borderColor: p3 }}>
                <span>
                  <span className="block text-sm font-medium" style={{ color: ink }}>{t.name}</span>
                  <span className="block text-[10px]" style={{ color: mut }}>
                    {t.steps.length} steps · {t.muscles.map((m) => m.replace(/_/g, " ")).join(" · ")}
                  </span>
                </span>
                <span className="rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase"
                  style={{ color: DIFFICULTY_COLORS[top.tier], border: `1px solid ${DIFFICULTY_COLORS[top.tier]}` }}>
                  {top.tier}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* ── LEVEL: one tree's progression ladder ── */}
      {step.level === "tree" && (() => {
        const tree = SKILL_TREES.find((x) => x.key === step.treeKey);
        if (!tree) return null;
        return (
          <div className="flex flex-col gap-1.5">
            <button type="button" onClick={() => setStep({ level: "trees" })} className="flex items-center gap-1 text-[11px]" style={{ color: mut }}>
              <ChevronLeft className="h-3 w-3" /> All skill trees
            </button>
            {tree.note && (
              <p className="text-[10px] italic" style={{ color: mut }}>{tree.note}</p>
            )}
            {tree.steps.map((st, i) => {
              const target = st.target.holdSec != null ? `${st.target.holdSec}s hold` : `${st.target.reps} reps`;
              const coeffNote = st.coeff != null ? ` · ~${Math.round(st.coeff * 100)}% BW` : "";
              return (
                <div key={st.key} className="flex items-stretch gap-2">
                  {/* ladder rail */}
                  <div className="flex w-4 flex-col items-center">
                    <span className="mt-3 flex h-4 w-4 items-center justify-center rounded-full border text-[8px] font-bold"
                      style={{ borderColor: DIFFICULTY_COLORS[st.tier], color: DIFFICULTY_COLORS[st.tier] }}>
                      {i + 1}
                    </span>
                    {i < tree.steps.length - 1 && <span className="w-px flex-1" style={{ backgroundColor: p3 }} />}
                  </div>
                  <button type="button"
                    onClick={() => onPick({
                      slug: st.slug ?? `skill:${tree.key}:${st.key}`,
                      name: st.name,
                      synthesized: !st.slug,
                      baseSlug: st.slug,
                    })}
                    className="flex flex-1 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left"
                    style={{ borderColor: p3, backgroundColor: p2 }}>
                    {(() => {
                      const ms = stepMediaSlug(tree.key, st);
                      return ms ? (
                        <ExerciseMedia slug={ms}
                          className="h-11 w-11 shrink-0 items-center justify-center rounded-lg"
                          style={{ backgroundColor: "var(--color-paper)" }} />
                      ) : null;
                    })()}
                    <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium" style={{ color: ink }}>{st.name}</span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-[10px] font-semibold" style={{ color: acc }}>{target}{coeffNote}</span>
                        <span className="rounded-full px-1.5 py-0.5 text-[8px] font-bold uppercase"
                          style={{ color: DIFFICULTY_COLORS[st.tier], border: `1px solid ${DIFFICULTY_COLORS[st.tier]}` }}>
                          {st.tier}
                        </span>
                        <Plus className="h-3.5 w-3.5" style={{ color: mut }} />
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[10px]" style={{ color: mut }}>{st.cue}</span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        );
      })()}

    </div>
  );
}

function FilterChip({ active, label, title, onClick }: { active: boolean; label: string; title?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={title}
      className="rounded-full border px-2.5 py-1 text-[11px] font-medium"
      style={{
        borderColor: active ? acc : p3,
        color: active ? acc : mut,
        backgroundColor: active ? "var(--color-accent-faint)" : "transparent",
      }}>
      {label}
    </button>
  );
}

function VariantCard({
  archetype, variant, catalogMap, head, onOpen, preview,
}: {
  archetype: Archetype; variant: ArchetypeVariant;
  catalogMap: Map<string, Exercise>; head?: string;
  onOpen?: () => void; preview?: boolean;
}) {
  const baseEx = variant.members[0] ? catalogMap.get(variant.members[0]) : undefined;
  const emphasis = head ? variant.emphasis?.[head] : undefined;
  const impls = variant.implements ?? archetype.implements;
  return (
    <button type="button" onClick={onOpen} disabled={!onOpen}
      className="flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left disabled:cursor-default"
      style={{ borderColor: preview ? p3 : p3, backgroundColor: preview ? p2 : "transparent" }}>
      {baseEx && (
        <ExerciseMedia slug={baseEx.slug} pattern={baseEx.pattern} showToggle={false}
          className="h-12 w-12 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: p2 }} />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-sm font-medium" style={{ color: ink }}>
          {variant.label}
          {emphasis != null && emphasis > 0 && <EmphasisDots n={emphasis} />}
        </span>
        <span className="block truncate text-[10px]" style={{ color: mut }}>
          {variant.note ?? baseEx?.cue ?? ""}
        </span>
        <span className="block text-[9px]" style={{ color: mut }}>
          {impls.map((i) => IMPLEMENT_LABEL[i.key]).slice(0, 5).join(" · ")}
          {impls.length > 5 ? ` +${impls.length - 5}` : ""}
        </span>
      </span>
      {onOpen && <ChevronRight className="h-4 w-4 shrink-0" style={{ color: mut }} />}
    </button>
  );
}

/** Auto-cluster fallback — muscle/pattern groups without a hand-written archetype. */
function AutoClusterRow({
  clusterKey, count, catalog, filings, onPick,
}: {
  clusterKey: string; count: number; catalog: Exercise[];
  filings: Map<string, ReturnType<typeof fileSlug>>;
  onPick: (p: PickedExercise) => void;
}) {
  const [open, setOpen] = useState(false);
  const label = clusterKey.split(":")[2].replace(/_/g, " ");
  const members = useMemo(() => open
    ? catalog.filter((ex) => filings.get(ex.slug)?.archetypeKey === clusterKey).slice(0, 60)
    : [], [open, catalog, filings, clusterKey]);
  return (
    <div className="rounded-xl border" style={{ borderColor: p3 }}>
      <button type="button" onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between px-3 py-2.5 text-left">
        <span>
          <span className="block text-sm font-medium capitalize" style={{ color: ink }}>{label}</span>
          <span className="block text-[10px]" style={{ color: mut }}>{count} exercises · grouped</span>
        </span>
        <ChevronRight className="h-4 w-4 transition-transform" style={{ color: mut, transform: open ? "rotate(90deg)" : undefined }} />
      </button>
      {open && (
        <div className="flex flex-col gap-1 border-t px-2 py-2" style={{ borderColor: p3 }}>
          {members.map((ex) => <LooseRow key={ex.slug} ex={ex} onPick={onPick} />)}
        </div>
      )}
    </div>
  );
}

function LooseRow({ ex, onPick }: { ex: Exercise; onPick: (p: PickedExercise) => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
      <ExerciseMedia slug={ex.slug} pattern={ex.pattern} showToggle={false}
        className="h-8 w-8 shrink-0 items-center justify-center rounded-md"
        style={{ backgroundColor: p2 }} />
      <span className="min-w-0 flex-1 truncate text-xs" style={{ color: ink }}>{ex.name}</span>
      <button type="button" aria-label={`Add ${ex.name}`}
        onClick={() => onPick({ slug: ex.slug, name: ex.name, synthesized: false })}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border"
        style={{ borderColor: acc, color: acc }}>
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
