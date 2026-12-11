import { NextRequest, NextResponse } from "next/server";
import { eq, and, desc, isNotNull, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { getSessionFromRequest } from "@/lib/auth/session";
import { logError } from "@/lib/logError";
import { estimateLoggedE1rm, estimateLoggedE1rmRange, recommendLoadKg } from "@/lib/workout/recommend";
import { VARIATION_MEDIA } from "@/lib/workout/variation-media";
import { buildAlgorithmSignals, forecastGrowth } from "@/lib/workout/forecast";
import { isUnilateralExercise, exerciseFamilyKey, EXERCISES as EXERCISE_BANK } from "@/lib/workout/exercises";
import { bwCoeffAnywhere, effectiveBwLoadKg, stepFromSynth, findInTrees, evaluateProgression, SKILL_TREES, type StepPerformance } from "@/lib/workout/calisthenics";

export const dynamic = "force-dynamic";

// e1RM via Epley: w * (1 + r/30); bodyweight/no-weight rows excluded.

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const rows = await db
      .select({
        slug: schema.workoutSets.slug,
        weight: schema.workoutSets.weight,
        reps: schema.workoutSets.reps,
        rir: schema.workoutSets.rir,
        setType: schema.workoutSets.setType,
        variation: schema.workoutSets.variation,
        side: schema.workoutSets.side,
        restAfterSec: schema.workoutSets.restAfterSec,
        pain: schema.workoutSets.pain,
        done: schema.workoutSets.done,
        at: schema.workoutSessions.startedAt,
        loggedAt: schema.workoutSets.loggedAt,
        sessionId: schema.workoutSessions.id,
        dayId: schema.workoutSessions.dayId,
        exerciseOrder: schema.workoutSessions.exerciseOrder,
        readiness: schema.workoutSessions.readiness,
      })
      .from(schema.workoutSets)
      .innerJoin(schema.workoutSessions, eq(schema.workoutSets.sessionId, schema.workoutSessions.id))
      .where(and(eq(schema.workoutSessions.userId, session.userId), isNotNull(schema.workoutSessions.endedAt)))
      .orderBy(desc(schema.workoutSessions.startedAt));
    const nowMs = Date.now();
    // Bodyweight trend — body_metrics is written on every weight update but
    // was never read; the signals reported it as "missing" forever.
    const metricRows = await db
      .select({ weightKg: schema.bodyMetrics.weightKg, measuredAt: schema.bodyMetrics.measuredAt })
      .from(schema.bodyMetrics)
      .where(eq(schema.bodyMetrics.userId, session.userId))
      .orderBy(desc(schema.bodyMetrics.measuredAt))
      .limit(10)
      .catch(() => [] as { weightKg: string; measuredAt: Date }[]);
    const latestBw = metricRows.length ? parseFloat(String(metricRows[0].weightKg)) : null;
    const bwChange = (() => {
      if (!latestBw || metricRows.length < 2) return null;
      // Change vs the oldest record in the fetched window (~≤30d depending
      // on logging frequency).
      const old = parseFloat(String(metricRows[metricRows.length - 1].weightKg));
      return old > 0 ? Math.round((latestBw - old) * 10) / 10 : null;
    })();
    // One conversion path for every loop below: bodyweight rows carry only
    // ADDED weight in the weight column — convert through the force-plate
    // coefficients so volume, tonnage and e1RM all see the real load.
    // NaN = no usable load (never fabricate when bodyweight is unknown).
    const effWeightOf = (slug: string, weightRaw: string | null): number => {
      const w = parseFloat(weightRaw || "");
      if (!bwCoeffAnywhere(slug)) return Number.isFinite(w) ? w : NaN;
      const converted = effectiveBwLoadKg(slug, Number.isFinite(w) ? w : 0, latestBw);
      return converted ?? NaN;
    };
    // Group per slug → history points (best e1RM per session) + last-session detail
    type Exposure = { at: string; e1: number; weight: number; reps: number; rir: number | null };
    type SlugStats = {
      points: { at: string; e1: number; pos?: number }[];
      last: { w: number; r: number; rir: number | null; at: string; pos?: number; sessionId: string; readiness: typeof rows[number]["readiness"] } | null;
      sessionIds: Set<string>;
      tonnage: number;
      best: number;
      rirSum: number;
      rirCount: number;
      repSum: number;
      repCount: number;
      exposures: Map<string, Exposure>;
    };
    const bySlug = new Map<string, SlugStats>();
    const limbBySlug = new Map<string, Map<"left" | "right" | "both", { best: number; first: number; last: number; points: number[] }>>();
    // Variation-keyed rollups — every grip/attachment/stance tracked
    // independently within its parent exercise.
    const varBySlug = new Map<string, Map<string, { best: number; last: number; sets: number; first: number }>>();
    // Exercise position per session — same-day order from workout_day_exercises
    // sortOrder. A set logged as exercise #3 can't fairly compare to exercise #1.
    const dayIds = [...new Set(rows.map((r) => r.dayId).filter(Boolean))] as string[];
    const posMap = new Map<string, number>(); // "dayId:slug" -> sortOrder
    if (dayIds.length) {
      const dex = await db.select().from(schema.workoutDayExercises)
        .where(inArray(schema.workoutDayExercises.dayId, dayIds));
      for (const dx of dex) posMap.set(`${dx.dayId}:${dx.slug}`, dx.sortOrder);
    }
    const sessionDay = new Map(rows.map((r) => [r.sessionId, r.dayId]));
    const sessionOrder = new Map(rows.map((r) => [r.sessionId, r.exerciseOrder as Record<string, number> | null]));
    let totalTonnage = 0;
    for (const row of rows) {
      if (!row.done) continue;
      const w = effWeightOf(row.slug, row.weight);
      const r = row.reps || 0;
      if (!w || !Number.isFinite(w) || !(r > 0)) continue;
      const e: SlugStats = bySlug.get(row.slug) || {
        points: [], last: null, sessionIds: new Set<string>(), tonnage: 0, best: 0,
        rirSum: 0, rirCount: 0, repSum: 0, repCount: 0, exposures: new Map(),
      };
      // Sets with any real rep count feed history/forecasts — estimateLoggedE1rm
      // caps its extrapolation at 12 reps so a 15-rep set can't inflate a max.
      const validE1 = r <= 20;
      // RIR-adjusted e1RM (Zourdos/Helms): effective reps = performed + in
      // reserve — a set stopped at RIR 2 undercounts true strength.
      // RIR is useful context, but adding every reserved rep made ordinary
      // sets look like maxes (especially wide-grip/incline work). Count at
      // most one reserved rep and keep high-rep estimates out of 1RM math.
      const val = validE1 ? estimateLoggedE1rm(w, r, row.rir) : w;
      const hand = row.side === "left" || row.variation === "hand:left" ? "left"
        : row.side === "right" || row.variation === "hand:right" ? "right"
          : row.side === "both" || row.variation === "hand:both" ? "both" : null;
      // Legacy sets logged before side tracking on unilateral exercises were
      // done one arm at a time — credit each limb so per-arm history exists.
      // "both" = both arms only for a genuinely unilateral exercise. A
      // bilateral row/press must never become fake left/right data.
      const unilateral = isUnilateralExercise(row.slug);
      const hands: Array<"left" | "right"> = hand === "left" || hand === "right"
        ? [hand]
        : unilateral && (hand === "both" || !hand) ? ["left", "right"] : [];
      if (hands.length && validE1) {
        const limbs = limbBySlug.get(row.slug) || new Map();
        for (const h of hands) {
          const limb = limbs.get(h) || { best: 0, first: val, last: val, points: [] as { d: string; v: number }[] };
          limb.best = Math.max(limb.best, val);
          limb.last = val;
          // Recovery and growth belong to the workout date, not the later
          // moment the user happened to sync or edit the set.
          limb.points.push({ d: row.at.toISOString().slice(0, 10), v: val });
          limbs.set(h, limb);
        }
        limbBySlug.set(row.slug, limbs);
      }
      // hand:left/right/both is limb tracking, not a grip/stance variation —
      // it must not appear as a variation in the rollup.
      const varKey = row.variation && !row.variation.startsWith("hand:") ? row.variation : "standard";
      {
        // Variation → exercise equivalence (VARIATION_MEDIA): a set logged as
        // "ez-bar-curl · cable" IS a cable-curl — the mapped slug inherits it
        // in its variation rollup so its history isn't blind. Guidance only:
        // main slug history/points stay on the exercise actually logged.
        const credit = (slug: string, key: string) => {
          const vm = varBySlug.get(slug) || new Map();
          const vv = vm.get(key) || { best: 0, last: val, sets: 0, first: val };
          if (validE1) {
            vv.best = Math.max(vv.best, val);
            vv.last = val;
          }
          vv.sets += 1;
          vm.set(key, vv);
          varBySlug.set(slug, vm);
        };
        credit(row.slug, varKey);
        const eqSlug = VARIATION_MEDIA[`${row.slug}:${varKey}`];
        if (eqSlug && eqSlug !== row.slug) credit(eqSlug, "standard");
      }
      const snapshotPos = sessionOrder.get(row.sessionId)?.[row.slug];
      const pos = snapshotPos ?? posMap.get(`${sessionDay.get(row.sessionId)}:${row.slug}`);
      // One point per training day/session. Sets within one workout are not
      // separate progress observations.
      const sessionAt = row.at.toISOString();
      if (validE1 && !e.points.find((p) => p.at === sessionAt)) {
        e.points.push({ at: sessionAt, e1: val, pos });
      } else if (validE1) {
        const p = e.points.find((p) => p.at === sessionAt)!;
        if (val > p.e1) p.e1 = val;
      }
      // "last" = latest session's best set — prefer working/failure over
      // warmups so the "try X" hint suggests a real working weight.
      if (row.setType !== "warmup") {
        if (!e.last) e.last = { w, r, rir: row.rir, at: row.at.toISOString(), pos, sessionId: row.sessionId, readiness: row.readiness };
        else if (row.sessionId === e.last.sessionId && val > estimateLoggedE1rm(e.last.w, e.last.r, e.last.rir)) {
          e.last = { w, r, rir: row.rir, at: row.at.toISOString(), pos, sessionId: row.sessionId, readiness: row.readiness };
        }
      }
      e.sessionIds.add(row.sessionId);
      if (validE1) {
        const exposure = e.exposures.get(row.sessionId);
        if (!exposure || val > exposure.e1) {
          e.exposures.set(row.sessionId, { at: row.at.toISOString(), e1: val, weight: w, reps: r, rir: row.rir });
        }
      }
      if (row.rir != null) { e.rirSum += row.rir; e.rirCount += 1; }
      e.repSum += r;
      e.repCount += 1;
      e.tonnage += w * r;
      if (validE1 && val > e.best) e.best = val;
      totalTonnage += w * r;
      bySlug.set(row.slug, e);
    }
    const readinessFactor = (raw: typeof rows[number]["readiness"]) => {
      const r0 = raw as { sleepHours?: number; energy?: number; soreness?: number; stress?: number } | null;
      if (!r0 || !Object.values(r0).some((v) => typeof v === "number")) return 1;
      const score = ((r0.energy ?? 7) + (10 - (r0.soreness ?? 3)) + (10 - (r0.stress ?? 4)) + Math.min(((r0.sleepHours ?? 7) / 8) * 10, 10)) / 4;
      return Math.round(Math.min(1.05, Math.max(0.85, 0.9 + score * 0.015)) * 100) / 100;
    };
    // A session only counts as a workout after at least one completed set.
    const sessCount = new Set(rows.filter((r) => r.done).map((r) => r.sessionId)).size;
    const comparisonMultiplier = (slug: string) =>
      EXERCISE_BANK.find((exercise) => exercise.slug === slug)?.equip === "dumbbell" ? 2 : 1;
    const out = [...bySlug.entries()].map(([slug, v]) => ({
      slug,
      points: v.points.reverse(), // oldest → newest
      last: v.last,
      sets: v.sessionIds.size,
      bestE1: Math.round(v.best * 10) / 10,
      // Dumbbell entries are logged per hand. Comparison systems expect the
      // combined load, while the raw best remains per-hand for the user.
      comparisonE1: Math.round(v.best * comparisonMultiplier(slug) * 10) / 10,
      firstE1: v.points.length ? Math.round(v.points[0].e1 * 10) / 10 : null,
      lastE1: v.points.length ? Math.round(v.points[v.points.length - 1].e1 * 10) / 10 : null,
      // Exercise-order context — last logged position in the workout and the
      // typical position, so "35lb preacher then 20lb bayesian" reads as
      // fatigue-from-order, not regression.
      lastPos: v.last?.pos ?? null,
      // Per-user fatigue signature: same exercise, fresh (position 0-1) vs
      // pre-fatigued (position 2+). The ratio IS the user's personal
      // order-effect — replaces the literature prior once measured.
      fatigueRatio: (() => {
        const early = v.points.filter((p) => (p.pos ?? 0) <= 1).map((p) => p.e1);
        const late = v.points.filter((p) => (p.pos ?? 0) >= 2).map((p) => p.e1);
        if (early.length < 2 || late.length < 2) return null;
        const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
        const r = avg(late) / avg(early);
        if (!Number.isFinite(r) || r <= 0.5 || r > 1.2) return null;
        return Math.round(r * 100) / 100;
      })(),
      // Conservative next-load recommendation. RIR 3+ means hold; RIR 2
      // earns a small jump; RIR 0-1 earns a larger jump only when the set
      // was not already a late-session fatigue-affected effort.
      recommendedKg: v.last ? (() => {
        const exposures = [...v.exposures.values()].sort((a, b) => a.at.localeCompare(b.at));
        const recent = exposures.slice(-3);
        const flat = recent.length >= 3 && Math.max(...recent.map((x) => x.e1)) <= Math.min(...recent.map((x) => x.e1)) * 1.02;
        const isDb = comparisonMultiplier(slug) === 2;
        // FAILED-JUMP LEARNING: weight went up last session and reps collapsed
        // below the working floor — the increment was too big to absorb for
        // THIS exercise. Roll back to halfway between the weights; the data
        // has spoken about the increment even though it can't speak in units
        // smaller than the equipment allows.
        if (exposures.length >= 2) {
          const prev = exposures[exposures.length - 2];
          const cur = exposures[exposures.length - 1];
          if (cur.weight > prev.weight && cur.reps <= 5 && prev.reps >= cur.reps + 3) {
            const halfway = Math.round(((prev.weight + cur.weight) / 2) * 4) / 4; // 0.25kg resolution
            if (halfway < cur.weight) return halfway;
            return Math.round(prev.weight * 10) / 10;
          }
        }
        const base = recommendLoadKg(v.last!.w, v.last!.rir, v.last!.pos ?? 0, {
          reps: v.last!.r,
          repRangeTop: 12,
          incrementKg: isDb ? 2.5 : 2.5, // DB steps are per-hand, same floor
        });
        const readiness = readinessFactor(v.last!.readiness);
        // Hold verdicts mean the same weight literally — scaling them by
        // readiness would contradict the reason shown to the user. Only
        // genuine load progressions get readiness-adjusted.
        if (flat || base.reason === "add-reps") return Math.round(v.last!.w * 10) / 10;
        return Math.round(base.kg * readiness * 10) / 10;
      })() : null,
      recommendationReason: v.last ? (() => {
        const exposures = [...v.exposures.values()].sort((a, b) => a.at.localeCompare(b.at));
        const recent = exposures.slice(-3);
        const flat = recent.length >= 3 && Math.max(...recent.map((x) => x.e1)) <= Math.min(...recent.map((x) => x.e1)) * 1.02;
        // Failed-jump narrative — say exactly what the data showed.
        if (exposures.length >= 2) {
          const prev = exposures[exposures.length - 2];
          const cur = exposures[exposures.length - 1];
          if (cur.weight > prev.weight && cur.reps <= 5 && prev.reps >= cur.reps + 3) {
            return `the jump to ${Math.round(cur.weight * 10) / 10}kg cost you ${prev.reps - cur.reps} reps — too big for this lift; split it`;
          }
          // Noise discounting: a single declining session says nothing;
          // two declining sessions is a trend worth acting on.
          if (exposures.length >= 3) {
            const e = exposures.slice(-3).map((x) => x.e1);
            const twoDown = e[2] < e[1] * 0.985 && e[1] < e[0] * 0.985;
            if (twoDown) return "performance declining 2 sessions straight — hold the weight and check sleep, food, and stress before pushing";
          }
        }
        const base = recommendLoadKg(v.last!.w, v.last!.rir, v.last!.pos ?? 0, { reps: v.last!.r, repRangeTop: 12, incrementKg: 2.5 });
        const readiness = readinessFactor(v.last!.readiness);
        return `${flat ? "hold and change rep range or variation" : base.reason === "add-reps" ? "same weight, +1 rep — rep-range top not reached" : base.reason}${readiness !== 1 ? ` · readiness ×${readiness}` : ""}`;
      })() : null,
      averageRir: v.rirCount ? Math.round((v.rirSum / v.rirCount) * 10) / 10 : null,
      averageReps: v.repCount ? Math.round((v.repSum / v.repCount) * 10) / 10 : null,
      predictionConfidence: Math.round(Math.min(0.95,
        Math.max(0.25, Math.min(v.sessionIds.size, 8) / 8 * 0.6
          + (v.rirCount / Math.max(v.repCount, 1)) * 0.2
          + (v.repCount ? (v.repSum / v.repCount <= 8 ? 0.2 : v.repSum / v.repCount <= 12 ? 0.12 : 0.05) : 0))) * 100) / 100,
      uncertaintyRangeKg: (() => {
        // ±1-RIR band on the last working set — RIR self-report is ±1 rep at
        // best (Halperin 2022), so that's the honest floor of uncertainty.
        // Confidence widens it further for sparse/no-RIR history.
        const confidence = Math.min(0.95, Math.max(0.25, Math.min(v.sessionIds.size, 8) / 8 * 0.6
          + (v.rirCount / Math.max(v.repCount, 1)) * 0.2
          + (v.repCount ? (v.repSum / v.repCount <= 8 ? 0.2 : v.repSum / v.repCount <= 12 ? 0.12 : 0.05) : 0)));
        const error = Math.max(0.05, 0.18 - confidence * 0.1);
        // The range must describe the current estimate shown in the card,
        // not the all-time best hidden elsewhere in the history.
        const current = v.points[v.points.length - 1]?.e1 || v.best;
        const lo = v.last ? estimateLoggedE1rmRange(v.last.w, v.last.r, v.last.rir)[0] : current;
        const hi = v.last ? estimateLoggedE1rmRange(v.last.w, v.last.r, v.last.rir)[1] : current;
        return [
          Math.round(Math.min(lo, current * (1 - error)) * 10) / 10,
          Math.round(Math.max(hi, current * (1 + error)) * 10) / 10,
        ];
      })(),
      recommendationEvidence: (() => {
        const recent = [...v.exposures.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-3);
        if (recent.length < 2) return "Needs more exposures";
        const rising = recent[recent.length - 1].e1 > recent[0].e1 * 1.02;
        const flat = Math.max(...recent.map((x) => x.e1)) <= Math.min(...recent.map((x) => x.e1)) * 1.02;
        return flat ? "3 similar exposures" : rising ? "recent performance rising" : "recent performance mixed";
      })(),
      plateau: (() => {
        // Three flat exposures only read as a plateau when they span a real
        // adaptation window — three flat sessions in one week is just a week.
        const recent = v.points.slice(-3);
        if (recent.length < 3) return false;
        const spanDays = (Date.parse(recent[2].at) - Date.parse(recent[0].at)) / 86400000;
        if (spanDays < 28) return false;
        const vals = recent.map((p) => p.e1);
        const low = Math.min(...vals), high = Math.max(...vals);
        return low > 0 && (high - low) / low <= 0.02;
      })(),
      limbs: Object.fromEntries([...((limbBySlug.get(slug) || new Map()).entries())].map(([hand, l]) => [hand, {
        bestE1: Math.round(l.best * 10) / 10,
        // Rows arrive newest-first; reverse the observed points for growth.
        firstE1: Math.round((l.points[l.points.length - 1]?.v ?? l.first) * 10) / 10,
        lastE1: Math.round((l.points[0]?.v ?? l.last) * 10) / 10,
        // Same session-day rule as the top-level gain: sets within one
        // session are not progress.
        gainPct: (() => {
          const byDay = new Map<string, number>();
          for (const pt of l.points) byDay.set(pt.d, Math.max(byDay.get(pt.d) || 0, pt.v));
          const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
          return days.length >= 2 && days[0][1] > 0
            ? Math.round(((days[days.length - 1][1] - days[0][1]) / days[0][1]) * 1000) / 10
            : null;
        })(),
      }])),
      // Detraining model — strength holds ~4wk, then fades ~5%/wk of past-peak,
      // floored at 70% (muscle memory: myonuclei persist, regaining is fast).
      daysSince: v.last ? Math.round((nowMs - new Date(v.last.at).getTime()) / 86400000) : null,
      retained: v.last
        ? Math.max(0.7, 1 - 0.05 * Math.max(0, (nowMs - new Date(v.last.at).getTime()) / 604800000 - 4))
        : 1,
      // Growth compares the best set of the FIRST session day vs the LAST —
      // two sets within one session are reps, not progress.
      gainPct: (() => {
        const byDay = new Map<string, number>();
        for (const pt of v.points) {
          const d = pt.at.slice(0, 10);
          byDay.set(d, Math.max(byDay.get(d) || 0, pt.e1));
        }
        const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
        return days.length >= 2 && days[0][1] > 0
          ? Math.round(((days[days.length - 1][1] - days[0][1]) / days[0][1]) * 1000) / 10
          : null;
      })(),
      growthForecast: forecastGrowth(v.points),
      // Every tracked variation of this exercise — independent e1RM curves.
      variations: [...(varBySlug.get(slug) || new Map()).entries()].map(([key, vv]) => ({
        key,
        sets: vv.sets,
        bestE1: Math.round(vv.best * 10) / 10,
        lastE1: Math.round(vv.last * 10) / 10,
      })),
    }));

    // Exercises that exist ONLY through variation inheritance ("ez-bar-curl ·
    // cable" → cable-curl) have no direct history — emit them flagged so their
    // inherited curve reaches the client without inflating PR counts.
    const knownSlugs = new Set(out.map((e) => e.slug));
    for (const [slug, vm] of varBySlug) {
      if (knownSlugs.has(slug)) continue;
      const std = vm.get("standard");
      if (!std || std.sets === 0) continue;
      out.push({
        slug, points: [], last: null, sets: 0,
        bestE1: 0, comparisonE1: 0, firstE1: null, lastE1: null,
        lastPos: null,
        recommendedKg: null, recommendationReason: null,
        averageRir: null, averageReps: null, predictionConfidence: 0,
        uncertaintyRangeKg: null,
        recommendationEvidence: "inherited from a logged variation",
        plateau: false, limbs: {}, daysSince: null, retained: 1, gainPct: null,
        growthForecast: forecastGrowth([]),
        variations: [...vm.entries()].map(([key, vv]) => ({
          key, sets: vv.sets,
          bestE1: Math.round(vv.best * 10) / 10,
          lastE1: Math.round(vv.last * 10) / 10,
        })),
        inherited: true,
        inheritedBestE1: Math.round(std.best * 10) / 10,
      } as unknown as (typeof out)[number]);
    }

    // ── Movement-family rollup ──
    // Variations of the same movement (every pulldown grip, every curl tool)
    // pool history under one family so the algorithm understands "lat
    // pulldowns" even when the user rotates variations, and a brand-new
    // variation inherits a sane starting load instead of starting blind.
    const famMap = new Map<string, { bestE1: number; bestSlug: string; variationCount: number }>();
    for (const e of out) {
      const key = exerciseFamilyKey(e.slug);
      const fam = famMap.get(key) || { bestE1: 0, bestSlug: "", variationCount: 0 };
      fam.variationCount += 1;
      if (e.bestE1 > fam.bestE1) { fam.bestE1 = e.bestE1; fam.bestSlug = e.slug; }
      famMap.set(key, fam);
    }
    for (const e of out) {
      const fam = famMap.get(exerciseFamilyKey(e.slug));
      if (!fam) continue;
      (e as Record<string, unknown>).familyKey = exerciseFamilyKey(e.slug);
      (e as Record<string, unknown>).familyVariations = fam.variationCount;
      // Carryover is guidance only. It is never used as the variation's
      // estimated max: grip, triceps strength, stability, and range of motion
      // can make a related exercise dramatically weaker.
      if (fam.variationCount > 1 && fam.bestSlug !== e.slug && e.sets < 3 && fam.bestE1 > 0) {
        (e as Record<string, unknown>).carryoverKg = Math.round(fam.bestE1 * 0.75 * 10) / 10;
        (e as Record<string, unknown>).carryoverFrom = fam.bestSlug;
      }
    }

    // ── Muscle-growth model ──
    // Effective set = done, not a warmup, loaded — weighted by proximity to
    // failure (RIR). Weekly effective sets per muscle vs RP volume landmarks
    // + e1RM slope over the window = the growth signal.
    const { EXERCISES } = await import("@/lib/workout/exercises");
    const muscleOf = new Map(EXERCISES.map((e) => [e.slug, e.muscle]));
    const compoundOf = new Map(EXERCISES.map((e) => [e.slug, Boolean(e.compound)]));
    const { VOLUME_LANDMARKS: LANDMARKS } = await import("@/lib/workout/projection");
    // Per-muscle recovery windows (hours): large lower-body and back muscles
    // need ~72h, most upper ~48h, forearms/abs ~36h (SRA curve literature).
    const RECOVERY_H: Record<string, number> = {
      lats: 72, mid_back: 72, back: 72, erectors: 72, quads: 72, hamstrings: 72,
      glutes: 72, glute_med: 60, adductors: 60,
      forearms: 36, grip: 36, fingers: 36, neck: 36,
      upper_abs: 36, lower_abs: 36, abs: 36, obliques: 36, tibialis: 36, wrist: 36,
    };
    // Continuous failure-proximity dose-response — Robinson et al 2024
    // (Sports Med, 55 studies): hypertrophy scales smoothly with closeness
    // to failure (~9% less growth per rep left in reserve, shallow), NOT in
    // the harsh steps the old weights used. RIR 2-4 training — the common
    // sustainable style — was being undercounted by up to half.
    const rirWeight = (rir: number | null, t: string) => {
      if (t === "failure") return 1;
      if (t === "warmup") return 0;
      if (rir === null) return 0.75;
      return Math.max(0.6, 1 - rir * 0.09);
    };
    // Subjective volume-response channel — the 2-tap feedback, consumed
    // quantitatively. Consistent "too much" suppresses volume-increase
    // advice (adding sets to an already-overreaching athlete is the classic
    // coach error); consistent "too easy" raises the suggested increment.
    // Thresholds mirror the coach endpoint: min 3 answers, 2 agreeing.
    const feelPerSess = new Map<string, string>();
    for (const row of rows) {
      const f = (row.readiness as { feel?: string } | null)?.feel;
      if (f && !feelPerSess.has(row.sessionId)) feelPerSess.set(row.sessionId, f);
    }
    const feels = [...feelPerSess.values()].slice(0, 5);
    const feelMuch = feels.length >= 3 && feels.filter((f) => f === "much").length >= 2;
    const feelEasy = feels.length >= 3 && feels.filter((f) => f === "easy").length >= 2;
    const weekMs = 7 * 86400000;
    // Synergist credit (~0.3): pulldowns/rows also grow biceps/traps, presses
    // grow triceps/front delts — RP fractional-volume model. Hoisted so
    // lastTrained below credits the same synergists for recovery.
    const SYN: Record<string, string[]> = { lats: ["biceps", "forearms", "upper_traps"], mid_back: ["biceps", "rear_delts", "forearms", "upper_traps"], rear_delts: ["upper_traps"], chest: ["triceps", "front_delts"], upper_chest: ["front_delts", "triceps"], lower_chest: ["triceps"], quads: ["glutes", "adductors"], hamstrings: ["glutes"], front_delts: ["triceps", "side_delts"], side_delts: ["upper_traps"], glutes: ["hamstrings"], biceps: ["forearms"], back: ["biceps"] };
    const effWeek = new Map<string, number>();
    const eff4Week = new Map<string, number>();
    // Per-session per-muscle fractional volume — sessionId → muscle → sets.
    // The 2025 per-session meta (Remmert/Pelland/Robinson/Zourdos, 67 studies)
    // puts the point of undetectable outcome superiority at ~11 fractional
    // sets per muscle per session, with steeply diminishing returns well
    // before that — junk volume is a per-SESSION phenomenon, not weekly.
    const sessMuscle = new Map<string, Map<string, number>>();
    const creditSess = (sid: string, m: string, sets: number) => {
      const inner = sessMuscle.get(sid) || new Map<string, number>();
      inner.set(m, (inner.get(m) || 0) + sets);
      sessMuscle.set(sid, inner);
    };
    const directWeek = new Map<string, number>();
    const indirectWeek = new Map<string, number>();
    // Skill-tree muscle resolution: synth slugs and tree-member slugs credit
    // the tree's muscles (first = primary, rest = synergists) — a front-lever
    // session costs the lats/abs real recovery, which was the whole point.
    const treeOf = (slug: string) => {
      const syn = stepFromSynth(slug);
      if (syn) return syn;
      const found = findInTrees(slug);
      if (!found) return null;
      return { tree: found.tree, step: found.tree.steps[found.index], index: found.index };
    };
    for (const row of rows) {
      if (!row.done || row.weight === undefined) continue;
      const w = effWeightOf(row.slug, row.weight);
      // Bodyweight exercises count toward volume even when bodyweight is
      // unknown — the load exists in reality, we just can't quantify it,
      // and set-counting needs no kilograms. Non-bodyweight rows without
      // any usable load are still excluded (a weightless bench set is a
      // data error, not a stimulus).
      const loadless = !w || !Number.isFinite(w);
      if (loadless && !bwCoeffAnywhere(row.slug)) continue;
      if (!row.reps) continue;
      const tref = treeOf(row.slug);
      const muscle = muscleOf.get(row.slug) || tref?.tree.muscles[0] || "other";
      const age = nowMs - row.at.getTime();
      // volumeMult: harder progression steps count more — a full-lever hold
      // is not the same dose as a tuck hold.
      const weight = rirWeight(row.rir, row.setType || "working") * (tref?.step.volumeMult ?? 1);
      // Future-dated/offline-clock sessions must not count as current volume
      // or keep a muscle in recovery forever.
      // Synergist credit: 0.5 for compounds, 0.25 for isolation — Pelland
      // 2026 meta-regression puts indirect-set hypertrophy near half of a
      // direct set; the old 0.30/0.15 undersold it.
      const synergy = compoundOf.get(row.slug) ? 0.5 : 0.25;
      const synergists = [...new Set([...(SYN[muscle] || []), ...(tref?.tree.muscles.slice(1) ?? [])])];
      if (age >= 0 && age <= 4 * weekMs) {
        eff4Week.set(muscle, (eff4Week.get(muscle) || 0) + weight);
        creditSess(row.sessionId, muscle, weight);
        for (const m2 of synergists) {
          eff4Week.set(m2, (eff4Week.get(m2) || 0) + weight * synergy);
          creditSess(row.sessionId, m2, weight * synergy);
        }
      }
      if (age >= 0 && age <= weekMs) {
        effWeek.set(muscle, (effWeek.get(muscle) || 0) + weight);
        directWeek.set(muscle, (directWeek.get(muscle) || 0) + weight);
        for (const m2 of synergists) {
          const indirect = weight * synergy;
          effWeek.set(m2, (effWeek.get(m2) || 0) + indirect);
          indirectWeek.set(m2, (indirectWeek.get(m2) || 0) + indirect);
        }
      }
    }
    // e1RM slope per muscle (best point per week, linear over ≤8wks)
    const musclePoints = new Map<string, { t: number; e: number }[]>();
    for (const { slug, points } of out) {
      const muscle = muscleOf.get(slug) || treeOf(slug)?.tree.muscles[0] || "other";
      const arr = musclePoints.get(muscle) || [];
      arr.push(...points.map((p) => ({ t: new Date(p.at).getTime(), e: p.e1 })));
      musclePoints.set(muscle, arr);
    }
    const lastTrained = new Map<string, { t: number; failure: boolean }>();
    for (const row of rows) {
      if (!row.done || row.at.getTime() > nowMs) continue;
      const ltTree = treeOf(row.slug);
      const muscle = muscleOf.get(row.slug) || ltTree?.tree.muscles[0] || "other";
      const t = row.at.getTime();
      const failed = row.setType === "failure" || row.rir === 0;
      const credit = (m: string) => {
        const cur = lastTrained.get(m);
        // Same-session sets (≤2h apart) merge — a failed set stays "failed"
        // even if an easier set was logged after it.
        if (!cur || t > cur.t + 2 * 3600000) lastTrained.set(m, { t, failure: failed });
        else if (t >= cur.t - 2 * 3600000) { if (t > cur.t) cur.t = t; cur.failure = cur.failure || failed; }
      };
      credit(muscle);
      // Indirect work still fatigues the synergist — rows count for traps.
      for (const m2 of [...new Set([...(SYN[muscle] || []), ...(ltTree?.tree.muscles.slice(1) ?? [])])]) credit(m2);
    }
    const muscles = [...new Set([...effWeek.keys(), ...musclePoints.keys()])].map((muscle) => {
      // One best observation per muscle-week prevents a high-volume workout
      // from overpowering the trend simply because it had more sets.
      const weekly = new Map<number, { t: number; e: number }>();
      for (const point of musclePoints.get(muscle) || []) {
        const week = Math.floor(point.t / weekMs);
        const current = weekly.get(week);
        if (!current || point.e > current.e) weekly.set(week, point);
      }
      const pts = [...weekly.values()].sort((a, b) => a.t - b.t);
      let slope = 0;
      if (pts.length >= 2) {
        const span = Math.max((pts[pts.length - 1].t - pts[0].t) / weekMs, 1);
        const half = Math.max(Math.floor(pts.length / 2), 1);
        const first = pts.slice(0, half).reduce((s, p) => s + p.e, 0) / half;
        const lastAvg = pts.slice(-half).reduce((s, p) => s + p.e, 0) / half;
        slope = first > 0 ? ((lastAvg - first) / first) * 100 / span : 0;
      }
      const eff = effWeek.get(muscle) || 0;
      // Junk-volume detection: largest single-session dose for this muscle
      // in the last 4 weeks, and how many sessions exceeded the ceiling.
      let maxSessionSets = 0;
      let sessionsOverCeiling = 0;
      for (const inner of sessMuscle.values()) {
        const v = inner.get(muscle) || 0;
        if (v > maxSessionSets) maxSessionSets = v;
        if (v > 11) sessionsOverCeiling++;
      }
      const junkVolume = maxSessionSets > 11;
      const [lo, hi] = LANDMARKS[muscle] || [4, 10];
      // Tendon ramp guard: collagen adapts 2-3 weeks slower than muscle, so a
      // sharp volume spike is a tendon-injury setup even when muscles feel
      // fine — the classic pattern is elbow pain at week 4-6 of a ramp.
      // feelSignal is hoisted below
      const eff4 = (eff4Week.get(muscle) || 0) / 4;
      const rampCaution = eff4 >= 2 && eff > eff4 * 1.3 && eff > lo * 0.5;
      const status =
        eff < lo * 0.5 ? "under" :
        eff < lo ? "low" :
        eff > hi ? "over" :
        slope > 0.3 ? "growing" :
        slope > -0.3 ? "maintaining" : "stalling";
      // RP mesocycle advice: MV (~6) maintains, MEV is the growth floor, MAV→
      // MRV is the ramp zone, beyond MRV recovery fails → deload.
      const advice =
        rampCaution ? "tendon caution — volume jumped >30% (research cap ~20%); collagen adapts 2-3wk behind muscle" :
        junkVolume ? "split it — past ~11 sets in one session returns are marginal; move sets to another day" :
        eff < lo * 0.5 ? "below maintenance" :
        eff < lo && feelMuch ? "hold — recent sessions felt heavy" :
        eff < lo && feelEasy ? `+${Math.ceil(lo - eff) + 2} sets (headroom — sessions feel easy)` :
        eff < lo ? `+${Math.ceil(lo - eff)} sets` :
        eff > hi ? "deload" :
        status === "stalling" ? "vary it" : null;
      // Recovery is a readiness signal, not a volume/deload verdict — the
      // window is per-muscle (72h large lower/back, 48h upper, 36h small)
      // and stretches ×1.5 when the last session ran sets to failure
      // (failure + eccentric work measurably extends the SRA curve).
      const lt = lastTrained.get(muscle);
      const hoursSince = lt ? Math.max(0, (nowMs - lt.t) / 3600000) : Infinity;
      const window = (RECOVERY_H[muscle] ?? 48) * (lt?.failure ? 1.5 : 1);
      const freshness = Math.min(Math.round((hoursSince / window) * 100), 100);
      return {
        muscle,
        effSetsWeek: Math.round(eff * 10) / 10,
        // Stable weekly average over 28 days — the profile card falls back to
        // this so a skipped week doesn't blank the muscle chart.
        avgSetsWeek: Math.round(((eff4Week.get(muscle) || 0) / 4) * 10) / 10,
        directSetsWeek: Math.round((directWeek.get(muscle) || 0) * 10) / 10,
        indirectSetsWeek: Math.round((indirectWeek.get(muscle) || 0) * 10) / 10,
        landmark: [lo, hi],
        maxSessionSets: Math.round(maxSessionSets * 10) / 10,
        sessionsOverCeiling,
        slopePct: Math.round(slope * 10) / 10,
        status,
        freshness,
        advice,
      };
    });
    // Weekly volume trend — last 7d vs prior 7d (Hevy-style stat).
    let tonWeek = 0, tonPrevWeek = 0, tonWeek3 = 0, tonWeek4 = 0;
    let failureSets = 0, weightedSets = 0, restTotal = 0, restCount = 0, painSets = 0, rirTotal = 0, rirCount = 0;
    for (const row of rows) {
      if (!row.done || row.at.getTime() > nowMs) continue;
      const w = effWeightOf(row.slug, row.weight);
      if (!w || !Number.isFinite(w) || !row.reps) continue;
      const age = nowMs - row.at.getTime();
      const vol = w * row.reps;
      weightedSets++;
      if (row.setType === "failure") failureSets++;
      if (row.rir != null) { rirTotal += row.rir; rirCount += 1; }
      if (row.restAfterSec != null) { restTotal += row.restAfterSec; restCount++; }
      if (row.pain != null && row.pain >= 5) painSets++;
      if (age >= 0 && age <= weekMs) tonWeek += vol;
      else if (age > weekMs && age <= 2 * weekMs) tonPrevWeek += vol;
      else if (age > 2 * weekMs && age <= 3 * weekMs) tonWeek3 += vol;
      else if (age > 3 * weekMs && age <= 4 * weekMs) tonWeek4 += vol;
    }
    const latestReadiness = rows.find((row) => row.readiness)?.readiness as { sleepHours?: number; soreness?: number; energy?: number; stress?: number } | null;
    // ── Skill-tree advancement verdicts ──
    // For each tree the user has touched: current step = highest step with
    // logged sets; verdict from that step's own consecutive performances.
    // Hold steps read seconds from the reps field (no duration column — the
    // tree note tells the user to log hold seconds there).
    const slugToStepKey = (slug: string) => {
      const syn = stepFromSynth(slug);
      if (syn) return { treeKey: syn.tree.key, stepKey: syn.step.key };
      const found = findInTrees(slug);
      if (found) return { treeKey: found.tree.key, stepKey: found.tree.steps[found.index].key };
      return null;
    };
    // tree:step composite key → performances grouped by SESSION (best reps
    // that session). Step keys collide across trees ('full' exists in 5) —
    // keying by step alone merged performances across trees and phantom-
    // advanced trees the user never touched. Grouping by session (not
    // calendar day) because the progression rule is "2 consecutive SESSIONS"
    // — two sessions on one calendar day are two sessions, and UTC-date
    // slicing misfiles late-evening training.
    const stepPerf = new Map<string, Map<string, StepPerformance & { treeKey: string }>>();
    for (const row of rows) {
      if (!row.done || !(row.reps && row.reps > 0)) continue;
      const ref = slugToStepKey(row.slug);
      if (!ref) continue;
      const composite = `${ref.treeKey}:${ref.stepKey}`;
      const perfMap = stepPerf.get(composite) || new Map();
      const cur = perfMap.get(row.sessionId);
      if (!cur || row.reps > (cur.reps ?? 0)) {
        perfMap.set(row.sessionId, { at: row.at.toISOString(), reps: row.reps, rir: row.rir, treeKey: ref.treeKey });
      }
      stepPerf.set(composite, perfMap);
    }
    const skillProgress = SKILL_TREES.map((tree) => {
      // highest step index with any performance
      let hiIdx = -1;
      for (let i = tree.steps.length - 1; i >= 0; i--) {
        if (stepPerf.has(`${tree.key}:${tree.steps[i].key}`)) { hiIdx = i; break; }
      }
      if (hiIdx < 0) return null;
      const step = tree.steps[hiIdx];
      const perfMap = stepPerf.get(`${tree.key}:${step.key}`)!;
      const perf: StepPerformance[] = [...perfMap.values()].map((p) => ({
        at: p.at,
        reps: p.reps,
        rir: p.rir,
        // hold-target steps: the reps field carries seconds
        holdSec: step.target.holdSec != null ? p.reps : undefined,
      }));
      const verdict = evaluateProgression(tree, hiIdx, perf);
      return {
        treeKey: tree.key,
        treeName: tree.name,
        stepIndex: hiIdx,
        stepKey: step.key,
        stepSlug: step.slug ?? `skill:${tree.key}:${step.key}`,
        stepName: step.name,
        tier: step.tier,
        totalSteps: tree.steps.length,
        verdict: verdict.verdict,
        reason: verdict.reason,
        nextStepName: verdict.nextStep?.name ?? null,
        nextStepSlug: verdict.nextStep ? (verdict.nextStep.slug ?? `skill:${tree.key}:${verdict.nextStep.key}`) : null,
      };
    }).filter(Boolean);

    return NextResponse.json({
      progress: out, totalSessions: sessCount, muscles, totalTonnage: Math.round(totalTonnage),
      skillProgress,
      workoutAlgorithmVersion: 6,
      tonWeek: Math.round(tonWeek), tonPrevWeek: Math.round(tonPrevWeek),
      // Uncoupled ACWR — acute (last 7d) vs chronic (mean of the 3 prior
      // weeks). >1.3 is the documented spike threshold; next week is the
      // risk window (lagged risk, Hulin 2016).
      volumeSpike: (() => {
        const chronic = (tonPrevWeek + tonWeek3 + tonWeek4) / 3;
        return chronic > 0 && tonWeek > chronic * 1.3;
      })(),
      algorithmSignals: buildAlgorithmSignals({
        sessions: sessCount,
        sets: weightedSets,
        tonnage: totalTonnage,
        weeklyTonnage: tonWeek,
        previousWeeklyTonnage: tonPrevWeek,
        averageRir: rirCount ? rirTotal / rirCount : null,
        failureRate: weightedSets ? failureSets / weightedSets : null,
        averageRestSec: restCount ? restTotal / restCount : null,
        latestBodyweightKg: latestBw,
        bodyweightChangeKg: bwChange,
        sleepHours: latestReadiness?.sleepHours ?? null,
        soreness: latestReadiness?.soreness ?? null,
        energy: latestReadiness?.energy ?? null,
        painRate: weightedSets ? painSets / weightedSets : null,
      }),
    });
  } catch (e) { logError(e, { route: "workout/progress GET" }); return NextResponse.json({ error: "Server error." }, { status: 500 }); }
}
