"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { levelFor, thresholdsFor, LIFT_SLUGS, dotsScore } from "@/lib/workout/standards";

type WUnit = "kg" | "lb";
type HUnit = "cm" | "ft";

// Wilks — the powerlifting relative-strength standard. x = bodyweight kg,
// clamped; points = total × 500/poly(x).
const WILKS = {
  m: [-216.0475144, 16.2606339, -0.002388645, -0.00113732, 7.01863e-6, -1.291e-8],
  f: [594.31747775582, -27.23842536447, 0.82112226871, -0.00930733913, 4.731582e-5, -9.054e-8],
} as const;
const wilks = (bw: number, sex: "m" | "f") => {
  const x = Math.min(Math.max(bw, 40), 201.9);
  const [a, b, c, d, e, f] = WILKS[sex];
  return 500 / (a + b * x + c * x ** 2 + d * x ** 3 + e * x ** 4 + f * x ** 5);
};

function UnitBtn<T extends string>({ value, opts, set }: { value: T; opts: readonly T[]; set: (v: T) => void }) {
  return (
    <span className="inline-flex rounded-lg border" style={{ borderColor: "var(--color-paper-3)" }}>
      {opts.map((o) => (
        <button key={o} type="button" onClick={() => set(o)}
          className="px-2.5 py-1.5 text-[11px] font-medium"
          style={{ backgroundColor: value === o ? "var(--color-ink)" : "transparent", color: value === o ? "var(--color-paper)" : "var(--color-ink-muted)", borderRadius: 7 }}>
          {o}
        </button>
      ))}
    </span>
  );
}

export default function WorkoutProfilePage() {
  const [weight, setWeight] = useState(""); // kg canonical
  const [cmVal, setCmVal] = useState(""); // cm mode
  const [ftVal, setFtVal] = useState(""); // ft+in mode
  const [inVal, setInVal] = useState("");
  const [wUnit, setWUnit] = useState<WUnit>("kg");
  const [hUnit, setHUnit] = useState<HUnit>("cm");
  const [sex, setSex] = useState<"m" | "f">("m");
  const [bodyfat, setBodyfat] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [backHint, setBackHint] = useState(false);
  const [stats, setStats] = useState<{ tonnage: number; tonWeek: number; prs: number; sessions: number; lifts: { name: string; ratio: number; level: string; nextLevel: string | null; nextKg: number | null; pctToNext: number | null; e1: number; gainPct: number | null; estimated?: boolean; estFrom?: string }[]; score: number | null; scoreLabel: string | null; comparisonBand: string | null; matchedLifts: number; estimatedLifts: number; total: number; totalEst: boolean; wilks: number | null; dots: number | null; pushPull: number | null; upperLower: number | null; bwChange: number | null; volumeSpike: boolean; muscleSets: { muscle: string; sets: number; avg: boolean }[] } | null>(null);
  const [growth, setGrowth] = useState<{ name: string; first: number; last: number; gainPct: number | null; points: { e1: number }[] }[]>([]);
  const [forecasts, setForecasts] = useState<{ name: string; status: string; change: number | null; range: [number, number] | null; confidence: number; limiting: string[] }[]>([]);
  const router = useRouter();

  const load = () => {
    setLoaded(false);
    setLoadError(null);
    void fetch("/api/settings/prefs").then((r) => (r.ok ? r.json() : null)).then(async (d) => {
      const p = d?.prefs;
      const wu: WUnit = p?.unitWeight === "lb" ? "lb" : "kg";
      const hu: HUnit = p?.unitHeight === "ft" ? "ft" : "cm";
      setWUnit(wu); setHUnit(hu);
      if (p?.sex === "m" || p?.sex === "f") setSex(p.sex);
      if (p?.bodyfatPct) setBodyfat(String(p.bodyfatPct));
      const bwKg = p?.bodyWeightKg || 0;
      if (bwKg > 0) setWeight(wu === "lb" ? String(Math.round(bwKg * 2.205)) : String(bwKg));
      if (p?.heightCm) {
        setCmVal(String(p.heightCm));
        setFtVal(String(Math.floor(p.heightCm / 30.48)));
        setInVal(String(Math.round((p.heightCm / 2.54) % 12)));
      }
      setEditing(!bwKg || !p?.heightCm);

      // Strength stats — same data as the Progress card, surfaced here.
      const pr = await fetch("/api/workout/progress").catch(() => null);
      if (pr?.ok) {
        const d = await pr.json();
        const { exerciseName } = await import("@/lib/workout/exercises")
          .catch(() => ({ exerciseName: (s: string) => s.replace(/-/g, " ") }));
        // Strength-Level (48M+ lifts) standards, interpolated to the user's
        // bodyweight/sex — a 65kg lifter and a 110kg lifter are graded on
        // different curves, not one bodyweight ratio.
        const sexKey = (p?.sex === "f" ? "f" : "m") as "m" | "f";
        const LIFT_ROWS_DEF: [keyof typeof LIFT_SLUGS, string][] = [
          ["squat", "squat"], ["deadlift", "deadlift"], ["bench", "press"],
          ["ohp", "ohp"], ["row", "row"],
        ];
        // Raw logged e1RM per slug + last-trained dates feed the inverse
        // estimate below (dumbbell/machine work → barbell equivalent).
        const bestBySlug = new Map<string, number>();
        const lastAt = new Map<string, number>();
        for (const row of d.progress || []) {
          const r = row as { slug: string; bestE1?: number; comparisonE1?: number; points?: { d: string; v: number }[] };
          const e = r.bestE1 || 0;
          if (e > 0) bestBySlug.set(r.slug, Math.max(bestBySlug.get(r.slug) || 0, e));
          const t = r.points?.length ? new Date(r.points[r.points.length - 1].d).getTime() : 0;
          if (t > (lastAt.get(r.slug) || 0)) lastAt.set(r.slug, t);
        }
        const { estimateStandardE1 } = await import("@/lib/workout/ratios");
        const lifts = bwKg > 0 ? LIFT_ROWS_DEF.map(([key, name]) => {
          const slugs = LIFT_SLUGS[key];
          const best = Math.max(0, ...slugs.map((s) => {
            const row = d.progress?.find((x: { slug: string; comparisonE1?: number }) => x.slug === s);
            return row?.comparisonE1 ?? 0;
          }));
          const gain = Math.max(-99, ...slugs.map((s) => d.progress?.find((x: { slug: string; gainPct?: number | null }) => x.slug === s)?.gainPct ?? -99));
          const est = best > 0 ? null : estimateStandardE1(slugs, bestBySlug, lastAt);
          const e1 = best > 0 ? best : (est?.e1 || 0);
          const lv = e1 > 0 ? levelFor(key as "bench" | "squat" | "deadlift" | "ohp" | "row", e1, bwKg, sexKey) : null;
          return e1 > 0 ? { name, ratio: e1 / bwKg, level: lv!.level, nextLevel: lv!.next, nextKg: lv!.nextKg, pctToNext: lv!.pctToNext, e1, gainPct: gain > -99 ? gain : null, estimated: best === 0, estFrom: est?.from ? exerciseName(est.from) : undefined } : null;
        }).filter((l): l is NonNullable<typeof l> => !!l) : [];
        // Missing lifts use the matched beginner baseline for this body
        // profile, never zero. This prevents an incomplete profile from being
        // scored as weaker simply because the user has not logged every lift.
        const comparable = LIFT_ROWS_DEF.map(([key, name]) => {
          const logged = lifts.find((lift) => lift.name === name);
          return logged?.e1 ?? thresholdsFor(key, bwKg, sexKey)[0];
        });
        const score = bwKg > 0 ? Math.round(comparable.reduce((sum, e1) => sum + e1 / bwKg, 0) / (LIFT_ROWS_DEF.length * 2.2) * 100) : null;
        const tierIndex: Record<string, number> = { beginner: 0, novice: 1, intermediate: 2, advanced: 3, elite: 4 };
        const averageTier = bwKg > 0 ? LIFT_ROWS_DEF.reduce((sum, [, name]) => {
          const lift = lifts.find((candidate) => candidate.name === name);
          // Missing data is the matched beginner baseline: neutral, not zero.
          return sum + (lift ? (tierIndex[lift.level] ?? 0) : 0);
        }, 0) / LIFT_ROWS_DEF.length : null;
        const belowBeginner = lifts.filter((lift) => {
          const key = LIFT_ROWS_DEF.find(([, label]) => label === lift.name)?.[0];
          return key ? lift.e1 < thresholdsFor(key, bwKg, sexKey)[0] : false;
        }).length;
        const comparisonBand = averageTier === null ? null
          : averageTier < 0.5 && belowBeginner > lifts.length / 2 ? "below average"
          : averageTier < 1 ? "around average"
          : averageTier < 2 ? "above average"
          : averageTier < 3 ? "strong"
          : "very strong";
        // Powerlifting total = squat + bench + deadlift e1RMs (the big three).
        // Priority per lift: real logged > ratio-estimated from variants >
        // population average for this bodyweight/sex (novice curve — the
        // "average person who lifts" baseline). Nothing is ever silently 0,
        // which is what hid Wilks/DOTS and broke totals before.
        const BIG3: [keyof typeof LIFT_SLUGS, string][] = [["squat", "squat"], ["bench", "press"], ["deadlift", "deadlift"]];
        const popAvg = (key: keyof typeof LIFT_SLUGS) => thresholdsFor(key, bwKg, sexKey)[1] || 0;
        const fillKind = new Map<string, "real" | "est" | "pop">();
        const liftVal = (n: string) => {
          const key = BIG3.find(([, label]) => label === n)?.[0];
          const real = lifts.find((l) => l.name === n && !l.estimated)?.e1 || 0;
          if (real > 0) { fillKind.set(n, "real"); return real; }
          const est = lifts.find((l) => l.name === n)?.e1 || 0;
          if (est > 0) { fillKind.set(n, "est"); return est; }
          if (key && bwKg > 0) { fillKind.set(n, "pop"); return popAvg(key); }
          return 0;
        };
        const getAny = (n: string) => lifts.find((l) => l.name === n)?.e1 || 0;
        const totalShown = bwKg > 0
          ? liftVal("squat") + liftVal("press") + liftVal("deadlift")
          : 0;
        const popFills = ["squat", "press", "deadlift"].filter((n) => fillKind.get(n) === "pop").length;
        const estFills = ["squat", "press", "deadlift"].filter((n) => fillKind.get(n) === "est").length;
        const totalIsEst = bwKg > 0 && popFills + estFills > 0;
        setStats({
          tonnage: d.totalTonnage || 0, tonWeek: d.tonWeek || 0,
          prs: (d.progress || []).filter((x: { bestE1?: number }) => (x.bestE1 || 0) > 0).length,
          sessions: d.totalSessions || 0,
          lifts, score: lifts.length > 0 ? score : null, matchedLifts: lifts.filter((l) => !l.estimated).length, estimatedLifts: lifts.filter((l) => l.estimated).length,
          total: totalShown, totalEst: totalIsEst,
          wilks: bwKg > 0 && totalShown > 0 ? Math.round(totalShown * wilks(bwKg, p?.sex === "f" ? "f" : "m")) : null,
          dots: bwKg > 0 && totalShown > 0 ? dotsScore(totalShown, bwKg, p?.sex === "f" ? "f" : "m") : null,
          muscleSets: ((d.muscles || []) as { muscle: string; effSetsWeek: number; avgSetsWeek?: number }[])
            .map((m) => ({ muscle: m.muscle, sets: m.effSetsWeek > 0 ? m.effSetsWeek : m.avgSetsWeek ?? 0, avg: m.effSetsWeek <= 0 }))
            .filter((m) => m.sets > 0)
            .sort((a, b) => b.sets - a.sets)
            .slice(0, 8),
          pushPull: getAny("press") > 0 && getAny("row") > 0 ? getAny("press") / getAny("row") : null,
          upperLower: getAny("press") > 0 && getAny("squat") > 0 ? getAny("press") / getAny("squat") : null,
          scoreLabel: score === null ? null : score >= 90 ? "elite" : score >= 60 ? "advanced" : score >= 40 ? "intermediate" : score >= 20 ? "novice" : "beginner",
          comparisonBand,
          bwChange: d.algorithmSignals?.bodyweightChangeKg?.value ?? null,
          volumeSpike: Boolean(d.volumeSpike),
        });
        // Growth-over-time — every logged exercise with its first vs latest e1RM.
        setGrowth((d.progress || [])
          .filter((x: { firstE1?: number | null }) => (x.firstE1 || 0) > 0)
          .map((x: { slug: string; firstE1: number; lastE1: number; gainPct: number | null; points?: { e1: number }[] }) => ({
            name: exerciseName(x.slug),
            first: x.firstE1, last: x.lastE1 || 0,
            gainPct: x.gainPct ?? null,
            points: x.points || [],
          }))
          .sort((a: { last: number }, b: { last: number }) => b.last - a.last)
          .slice(0, 10));
        setForecasts((d.progress || [])
          .filter((x: { growthForecast?: { status: string } }) => x.growthForecast)
          .map((x: { slug: string; growthForecast: { status: string; monthlyE1rmChangePct: number | null; expectedMonthlyRangePct: [number, number] | null; confidence: number; limitingSignals: string[] } }) => ({
            name: exerciseName(x.slug),
            status: x.growthForecast.status,
            change: x.growthForecast.monthlyE1rmChangePct,
            range: x.growthForecast.expectedMonthlyRangePct,
            confidence: x.growthForecast.confidence,
            limiting: x.growthForecast.limitingSignals,
          }))
          .sort((a: { confidence: number }, b: { confidence: number }) => b.confidence - a.confidence)
          .slice(0, 8));
      } else {
        setLoadError("Progress could not be loaded. Your saved body details are still available.");
      }
      setLoaded(true);
    }).catch(() => { setLoadError("Profile data could not be loaded — check your connection."); setLoaded(true); });
  };
  useEffect(() => { Promise.resolve().then(load); }, []);

  const saveAll = async () => {
    const disp = parseFloat(weight);
    const bw = wUnit === "lb" ? Math.round(disp / 2.205 * 10) / 10 : disp;
    const cm = hUnit === "cm" ? parseFloat(cmVal) : Math.round(((parseFloat(ftVal) || 0) * 12 + (parseFloat(inVal) || 0)) * 2.54);
    if (!(bw > 0 && cm > 0)) return;
    setSaving(true);
    setSaveError(null);
    const ok = await save({ bodyWeightKg: bw, heightCm: cm, unitWeight: wUnit, unitHeight: hUnit, sex, bodyfatPct: parseFloat(bodyfat) || null, weightUpdatedAt: new Date().toISOString() });
    setSaving(false);
    if (ok) router.push("/workout");
    else setSaveError("Could not save — check your connection and try again.");
  };

  const save = async (body: Record<string, unknown>): Promise<boolean> => {
    const res = await fetch("/api/settings/prefs", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    return !!res?.ok;
  };

  const dispW = parseFloat(weight);
  const bw = wUnit === "lb" ? dispW / 2.205 : dispW;
  const ht = hUnit === "cm" ? parseFloat(cmVal) : Math.round(((parseFloat(ftVal) || 0) * 12 + (parseFloat(inVal) || 0)) * 2.54);
  const bmi = bw > 0 && ht > 0 ? (bw / ((ht / 100) ** 2)).toFixed(1) : null;

  return (
    <div className="page-fade mx-auto w-full px-4 py-6">
      <div className="flex items-center gap-3">
        <Link href="/workout" className="text-sm" style={{ color: "var(--color-ink-muted)" }}>←</Link>
        <h1 className="text-base font-semibold" style={{ color: "var(--color-ink)" }}>Profile</h1>
      </div>

      {!loaded && <p className="mt-8 text-center text-xs" style={{ color: "var(--color-ink-muted)" }}>Loading…</p>}
      {loaded && (() => {
        const LIFT_ROWS = ["squat", "deadlift", "press", "ohp", "row"].map((n) =>
          stats?.lifts.find((l) => l.name === n) ?? { name: n, ratio: 0, level: "—", nextLevel: null, nextKg: null, pctToNext: null, e1: 0, gainPct: null, estimated: false, estFrom: undefined });
        const disp = (kg: number) => wUnit === "lb" ? Math.round(kg * 2.205) : Math.round(kg);
        return (
        <div className="mt-4 space-y-3">
          {loadError && (
            <p className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs" style={{ borderColor: "var(--color-warmth)", color: "var(--color-warmth)" }}>
              {loadError}
              <button type="button" onClick={load} className="shrink-0 underline">Try again</button>
            </p>
          )}
          <Link href="/workout/photos" className="flex items-center justify-between rounded-xl border px-4 py-3 text-sm"
            style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>
            Progress photos
            <span style={{ color: "var(--color-ink-muted)" }}>Guided check-in →</span>
          </Link>
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="flex items-center justify-between">
              <div className="flex gap-6">
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Weight</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{weight} {wUnit}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Height</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>
                    {hUnit === "cm" ? `${cmVal} cm` : `${ftVal}′${inVal}″`}
                  </p>
                </div>
                {bmi && (
                  <div>
                    <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>BMI</p>
                    <p className="mt-0.5 text-lg font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{bmi}</p>
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setEditing(true)}
                className="rounded-full border px-3 py-1.5 text-[11px]"
                style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }}>Edit</button>
            </div>
          </div>
          {stats?.sessions === 0 && (
            <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-accent)", backgroundColor: "color-mix(in oklab, var(--color-accent) 6%, var(--color-paper))" }}>
              <p className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>Your profile is ready.</p>
              <p className="mt-1 text-xs" style={{ color: "var(--color-ink-muted)" }}>Log a completed workout to see lift comparisons, progress, and workload guidance.</p>
              <Link href="/workout/active" className="mt-3 inline-block rounded-lg px-3 py-2 text-xs font-semibold" style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>Start a workout</Link>
            </div>
          )}
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Strength level</p>
                <p className="mt-0.5 text-2xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{stats?.score ?? "—"}</p>
                <p className="text-[10px] font-medium capitalize" style={{ color: "var(--color-accent)" }}>{stats?.comparisonBand ?? stats?.scoreLabel ?? ""}</p>
                <p className="text-[9px]" style={{ color: "var(--color-ink-muted)" }}>{stats ? `${stats.matchedLifts}/5 lifts logged${stats.estimatedLifts > 0 ? ` · ${stats.estimatedLifts} est.` : ""}` : ""}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Main-lift total</p>
                <p className="mt-0.5 text-2xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{stats && stats.total > 0 ? disp(stats.total) : "—"}{stats?.totalEst && <span className="text-[10px] font-normal" style={{ color: "var(--color-ink-muted)" }}> est.</span>}</p>
                <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>squat + press + deadlift · {wUnit} total</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Bodyweight scores</p>
                <p className="mt-0.5 text-2xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{stats?.wilks ?? "—"} <span className="text-sm" style={{ color: "var(--color-ink-muted)" }}>Wilks{stats?.totalEst ? " (est.)" : ""}</span></p>
                <p className="mt-0.5 text-2xl font-semibold tabular-nums" style={{ color: "var(--color-ink)" }}>{stats?.dots ?? "—"} <span className="text-sm" style={{ color: "var(--color-ink-muted)" }}>DOTS{stats?.totalEst ? " (est.)" : ""}</span></p>
                <p className="text-[10px]" style={{ color: "var(--color-ink-muted)" }}>comparison points · placement: {stats?.comparisonBand ?? "not enough data"}</p>
              </div>
            </div>
            <p className="mt-3 text-[9px] leading-relaxed" style={{ color: "var(--color-ink-muted)" }}>
              Strength level compares your main-lift estimated maxes against your bodyweight. The bodyweight score is a comparison number, not a lift weight or a grade.
            </p>
            {(stats?.bwChange !== null && stats?.bwChange !== undefined) || stats?.volumeSpike ? (
              <p className="mt-1.5 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>
                {stats?.bwChange !== null && stats?.bwChange !== undefined && (
                  <span>bodyweight {stats.bwChange > 0 ? "+" : ""}{Math.round(stats.bwChange * (wUnit === "lb" ? 2.205 : 1) * 10) / 10}{wUnit} recent trend · </span>
                )}
                {stats?.volumeSpike && <span style={{ color: "var(--color-warmth)" }}>weekly load jumped &gt;30% vs your recent average — next week is the risk window</span>}
              </p>
            ) : null}
          </div>
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>How your main lifts compare</p>
                <p className="mt-0.5 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>Compared with people of a similar bodyweight and sex. Rows marked &ldquo;est.&rdquo; are inferred from your dumbbell, machine, or angle-variant history via studied strength ratios — log the barbell version to make them real.</p>
            <div className="mt-3 space-y-3">
              {LIFT_ROWS.map((l) => {
                const TIER = ["beginner", "novice", "intermediate", "advanced", "elite"];
                const rank = Math.max(0, TIER.indexOf(l.level));
                const tierColor = ["var(--color-paper-3)", "var(--color-warmth)", "var(--color-accent)", "var(--color-success)", "var(--color-warmth)"][rank];
                const fill = l.e1 > 0 ? ((rank + (l.pctToNext ?? 0) / 100) / 5) * 100 : 0;
                return (
                  <div key={l.name}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12px] font-medium" style={{ color: "var(--color-ink)" }}>{l.name}</span>
                      {l.e1 > 0 ? (
                        <span className="rounded-full px-2 py-0.5 text-[9px] font-semibold capitalize"
                          style={{ backgroundColor: `color-mix(in oklab, ${tierColor} 14%, transparent)`, color: tierColor }}>
                          {l.estimated ? `est. ${l.level}` : l.level}
                        </span>
                      ) : (
                        <span className="text-[9px]" style={{ color: "var(--color-ink-muted)" }}>not logged</span>
                      )}
                    </div>
                    <div className="mt-1.5 flex gap-0.5">
                      {TIER.map((t, i) => {
                        const segFill = Math.max(0, Math.min(100, (fill - i * 20) * 5));
                        return (
                          <div key={t} className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                            <div className="h-full rounded-full" style={{ width: `${segFill}%`, backgroundColor: tierColor }} />
                          </div>
                        );
                      })}
                    </div>
                    {l.e1 > 0 && (
                      <div className="mt-1 flex items-baseline justify-between text-[9px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                        <span>{disp(l.e1)}{wUnit} estimated max{l.gainPct != null ? ` · ${l.gainPct > 0 ? "+" : ""}${l.gainPct}%` : ""}</span>
                        <span>{l.estimated && l.estFrom ? `est. from ${l.estFrom}` : l.nextKg ? `next: ${l.nextLevel} at ${disp(l.nextKg)}${wUnit}` : "highest comparison tier"}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {(stats || bmi) && (
            <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Body & training</p>
              <div className="mt-2 grid grid-cols-1 gap-y-1.5 text-[11px] sm:grid-cols-2" style={{ color: "var(--color-ink)" }}>
                <span>BMI <b>{bmi ?? "—"}</b></span>
                <span>Workouts logged <b>{stats?.sessions || "—"}</b></span>
                <span className="min-w-0">Strength relative to bodyweight <b>{bw > 0 && stats && stats.total > 0 ? `${(stats.total / bw).toFixed(2)}×` : "—"}</b>
                  {bw > 0 && stats && stats.total > 0 && (() => {
                    const ratio = stats.total / bw;
                    const label = ratio < 1 ? "below beginner range" : ratio < 2 ? "beginner range" : ratio < 3 ? "developing" : ratio < 4 ? "strong" : "advanced";
                    return <span className="ml-1" style={{ color: ratio < 1 ? "var(--color-warmth)" : "var(--color-accent)" }}>({label})</span>;
                  })()}
                </span>
                <span>Body-fat estimate <b>{bodyfat ? `${bodyfat}%` : "—"}</b></span>
                {bodyfat && ht > 0 && bw > 0 && (() => {
                  const bf = parseFloat(bodyfat);
                  if (!(bf > 0 && bf < 60)) return null;
                  const lean = bw * (1 - bf / 100);
                  const hm = ht / 100;
                  const ffmi = lean / (hm * hm);
                  const norm = ffmi + 6.1 * (1.8 - hm);
                  return (
                    <span>FFMI <b>{ffmi.toFixed(1)}</b>
                      <span className="ml-1" style={{ color: "var(--color-ink-muted)" }}>(adj {norm.toFixed(1)} · natural ceiling ~25)</span>
                    </span>
                  );
                })()}
                {stats?.pushPull != null && (
                  <span>Bench : row <b>{stats.pushPull.toFixed(2)}</b>
                    <span className="ml-1" style={{ color: "var(--color-ink-muted)" }}>(balance ~0.75–1.0)</span>
                  </span>
                )}
                {stats?.upperLower != null && (
                  <span>Bench : squat <b>{stats.upperLower.toFixed(2)}</b>
                    <span className="ml-1" style={{ color: "var(--color-ink-muted)" }}>(bench is usually ~60–75% of squat)</span>
                  </span>
                )}
              </div>
              <p className="mt-2 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>
                This ratio is your combined squat + press + deadlift estimate divided by bodyweight. Missing lifts use the matched beginner baseline until you log them, so an incomplete profile is not scored as zero. The placement is a bodyweight-and-sex-matched strength comparison, not a claim about every untrained person.
              </p>
            </div>
          )}
          {stats && stats.muscleSets.length > 0 && (
            <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>
                Sets per muscle — {stats.muscleSets.some((m) => !m.avg) ? "last 7 days" : "weekly avg, last 28 days"}
              </p>
              <div className="mt-2 space-y-1.5">
                {stats.muscleSets.map((m) => {
                  const max = stats.muscleSets[0].sets;
                  return (
                    <div key={m.muscle} className="flex items-center gap-2">
                      <span className="w-28 truncate text-[10px] capitalize" style={{ color: "var(--color-ink)" }}>{m.muscle.replace(/_/g, " ")}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: "var(--color-paper-2)" }}>
                        <span className="block h-full rounded-full" style={{ width: `${Math.round((m.sets / max) * 100)}%`, backgroundColor: "var(--color-accent)" }} />
                      </span>
                      <span className="w-10 text-right text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>{Math.round(m.sets)}</span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>Effective weekly volume per muscle — indirect work counts fractionally.</p>
            </div>
          )}
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Progress since your first workout</p>
            {growth.length === 0 && <p className="mt-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Log sets to start your trend lines.</p>}
            {(() => { const g = growth.filter((x) => x.gainPct != null).sort((a, b) => (b.gainPct ?? 0) - (a.gainPct ?? 0))[0]; return g && g.gainPct! > 0 ? (
              <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink)" }}>Biggest gainer: {g.name} +{g.gainPct}%</p>
            ) : null; })()}
            <div className="mt-2 space-y-1.5">
              {growth.map((g) => {
                const vals = g.points.map((p) => p.e1);
                const min = Math.min(...vals, g.first), max = Math.max(...vals, g.first);
                const span = max - min || 1;
                return (
                  <div key={g.name} className="flex items-center gap-2">
                    <span className="w-28 truncate text-[10px] capitalize" style={{ color: "var(--color-ink)" }}>{g.name}</span>
                    <svg viewBox="0 0 60 16" className="h-4 w-16 shrink-0" preserveAspectRatio="none">
                      <polyline fill="none" stroke="var(--color-accent)" strokeWidth="1.5"
                        points={[g.first, ...vals].map((v, i, a) => `${(i / Math.max(a.length - 1, 1)) * 58},${15 - ((v - min) / span) * 13}`).join(" ")} />
                    </svg>
                    <span className="w-24 text-right text-[9px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
                      {disp(g.first)}→{disp(g.last)}{wUnit} estimated max
                    </span>
                    <span className="w-12 text-right text-[9px] font-semibold tabular-nums"
                      style={{ color: g.gainPct === null ? "var(--color-ink-muted)" : g.gainPct < 0 ? "var(--color-warmth)" : "var(--color-ink)" }}>
                      {g.gainPct !== null ? `${g.gainPct > 0 ? "+" : ""}${g.gainPct}%` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="flex items-baseline justify-between gap-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Possible future trend</p>
              <span className="text-[9px]" style={{ color: "var(--color-ink-faint)" }}>based on your logged performance, not muscle size</span>
            </div>
            {forecasts.length === 0 && <p className="mt-2 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Need at least four comparable workouts across three weeks before forecasting.</p>}
            <div className="mt-2 space-y-2">
              {forecasts.map((f) => (
                <div key={f.name} className="flex items-center gap-2">
                  <span className="w-28 truncate text-[10px] capitalize" style={{ color: "var(--color-ink)" }}>{f.name}</span>
                  <span className="flex-1 text-[9px]" style={{ color: f.status === "forecast" ? "var(--color-ink)" : "var(--color-ink-muted)" }}>
                    {f.change !== null && f.range ? `${f.change >= 0 ? "+" : ""}${f.change}% per month · likely ${f.range[0]}–${f.range[1]}%` : f.status === "insufficient-data" ? "Need more workouts" : "Still learning your trend"}
                    {f.limiting[0] ? ` · ${f.limiting[0]}` : ""}
                  </span>
                  <span className="text-[9px]" style={{ color: "var(--color-ink-muted)" }}>{f.confidence >= 0.75 ? "high confidence" : f.confidence >= 0.5 ? "medium confidence" : "early estimate"}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-[10px] tabular-nums" style={{ color: "var(--color-ink-muted)" }}>
            <span>lifetime volume <b style={{ color: "var(--color-ink)" }}>{stats?.tonnage ? `${(stats.tonnage / 1000).toFixed(1)}t` : "—"}</b></span>
            <span>last 7 days <b style={{ color: "var(--color-ink)" }}>{stats?.tonWeek ? `${(stats.tonWeek / 1000).toFixed(1)}t` : "—"}</b></span>
            <span>Exercises tracked <b style={{ color: "var(--color-ink)" }}>{stats?.prs || "—"}</b></span>
          </div>
          <p className="px-1 text-[9px]" style={{ color: "var(--color-ink-muted)" }}>Volume is workload, not strength: weight × reps. It helps show training consistency and fatigue, while estimated max describes a single-lift effort.</p>
        </div>
      );})()}
      {loaded && editing && (
        <div className="mt-4 space-y-3">
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Body weight</p>
              <UnitBtn value={wUnit} opts={["kg","lb"] as const} set={(v) => {
                // Convert the typed value so the number stays correct across units.
                const d = parseFloat(weight);
                if (d > 0 && v !== wUnit) setWeight(v === "lb" ? String(Math.round(d * 2.205)) : String(Math.round(d / 2.205 * 10) / 10));
                setWUnit(v as WUnit); void save({ unitWeight: v });
              }} />
            </div>
            <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Updates weekly — it drifts.</p>
            <div className="mt-2 flex items-center gap-2">
              <input
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                inputMode="decimal" placeholder={wUnit === "lb" ? "154" : "70"}
                className="w-24 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
              <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>{wUnit}</span>
            </div>
          </div>
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Height</p>
              <UnitBtn value={hUnit} opts={["cm","ft"] as const} set={(v) => {
                // Pre-fill the new unit's fields from the current height.
                const cm = hUnit === "cm" ? parseFloat(cmVal) : Math.round(((parseFloat(ftVal) || 0) * 12 + (parseFloat(inVal) || 0)) * 2.54);
                if (cm > 0 && v !== hUnit) {
                  if (v === "ft") { setFtVal(String(Math.floor(cm / 30.48))); setInVal(String(Math.round((cm / 2.54) % 12))); }
                  else setCmVal(String(cm));
                }
                setHUnit(v as HUnit); void save({ unitHeight: v });
              }} />
            </div>
            <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Asked once — it doesn&apos;t change.</p>
            {hUnit === "cm" ? (
              <div className="mt-2 flex items-center gap-2">
                <input value={cmVal} onChange={(e) => setCmVal(e.target.value)}
                  inputMode="decimal" placeholder="178"
                  className="w-24 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
                <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>cm</span>
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-2">
                <input value={ftVal} onChange={(e) => setFtVal(e.target.value)}
                  inputMode="numeric" placeholder="5"
                  className="w-16 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
                <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>ft</span>
                <input value={inVal} onChange={(e) => setInVal(e.target.value)}
                  inputMode="numeric" placeholder="10"
                  className="w-16 rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
                <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>in</span>
              </div>
            )}
          </div>
          <div className="rounded-xl border p-4" style={{ borderColor: "var(--color-paper-3)" }}>
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Sex</p>
              <UnitBtn value={sex} opts={["m", "f"] as const} set={setSex} />
            </div>
            <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Used for the Wilks and DOTS scores — their coefficients differ by sex.</p>
            <div className="mt-3 flex items-center justify-between">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--color-ink-muted)" }}>Body fat %</p>
              <span className="flex items-center gap-1.5">
                <input value={bodyfat} onChange={(e) => setBodyfat(e.target.value)}
                  inputMode="decimal" placeholder="optional"
                  className="w-20 rounded-lg border px-3 py-1.5 text-sm" style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink)" }} />
                <span className="text-xs" style={{ color: "var(--color-ink-muted)" }}>%</span>
              </span>
            </div>
            <p className="mt-1 text-[10px]" style={{ color: "var(--color-ink-muted)" }}>Optional — enables FFMI (lean mass per height²).</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => {
              const bw = parseFloat(weight);
              if (bw > 0) { setEditing(false); setBackHint(false); }
              else setBackHint(true);
            }}
              className="rounded-xl border px-4 py-3 text-sm"
              style={{ borderColor: "var(--color-paper-3)", color: "var(--color-ink-muted)" }}>
              Back
            </button>
            <button type="button" onClick={() => void saveAll()}
              disabled={saving || !(dispW > 0 && ht > 0)}
              className="flex-1 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-40"
              style={{ backgroundColor: "var(--color-ink)", color: "var(--color-paper)" }}>
              {saving ? "Saving…" : "Save & continue →"}
            </button>
          </div>
          {backHint && (
            <p className="text-[11px]" style={{ color: "var(--color-warmth)" }}>
              Enter your weight first — it&apos;s needed for the strength comparisons.
            </p>
          )}
          {saveError && (
            <p role="alert" className="text-[11px]" style={{ color: "var(--color-error)" }}>{saveError}</p>
          )}
        </div>
      )}
    </div>
  );
}
