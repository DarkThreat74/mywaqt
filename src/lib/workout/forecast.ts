export type SignalStatus = "measured" | "derived" | "missing";

export interface AlgorithmSignal {
  value: number | null;
  status: SignalStatus;
  confidence: number;
  source: string;
}

export interface GrowthForecast {
  status: "insufficient-data" | "calibrating" | "forecast";
  weeksObserved: number;
  sessionsObserved: number;
  currentE1rm: number | null;
  monthlyE1rmChangePct: number | null;
  expectedMonthlyRangePct: [number, number] | null;
  confidence: number;
  limitingSignals: string[];
}

interface Point {
  at: string;
  e1: number;
}

const signal = (value: number | null, status: SignalStatus, confidence: number, source: string): AlgorithmSignal => ({
  value, status, confidence, source,
});

// Forecast only from a trend with enough time and observations. It intentionally
// returns a range: individual strength changes are noisy and are not muscle-mass
// measurements.
export function forecastGrowth(points: Point[]): GrowthForecast {
  const ordered = points
    .filter((p) => Number.isFinite(p.e1) && p.e1 > 0 && Number.isFinite(Date.parse(p.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (ordered.length < 4) {
    return { status: "insufficient-data", weeksObserved: 0, sessionsObserved: ordered.length, currentE1rm: ordered.at(-1)?.e1 ?? null, monthlyE1rmChangePct: null, expectedMonthlyRangePct: null, confidence: 0, limitingSignals: ["Need four comparable workouts"] };
  }
  const firstAt = Date.parse(ordered[0].at);
  const lastAt = Date.parse(ordered.at(-1)!.at);
  const weeks = Math.max(0, (lastAt - firstAt) / 604800000);
  if (weeks < 3) {
    return { status: "calibrating", weeksObserved: weeks, sessionsObserved: ordered.length, currentE1rm: ordered.at(-1)!.e1, monthlyE1rmChangePct: null, expectedMonthlyRangePct: null, confidence: 0.2, limitingSignals: ["Need three weeks of comparable workouts"] };
  }
  // Log-curve fit: strength gains are approximately linear early and decay
  // toward a plateau, so e1 ≈ a + b·ln(weeks+1) models the shape linear
  // regression can't (a linear fit over-forecasts veterans and under-credits
  // novice surges). OLS on the transformed axis — robust enough at n≥4.
  const t0 = firstAt;
  const xs = ordered.map((p) => Math.log((Date.parse(p.at) - t0) / 604800000 + 1));
  const ys = ordered.map((p) => p.e1);
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const my = ys.reduce((s, y) => s + y, 0) / ys.length;
  const varX = xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1;
  let b = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / varX;
  const a = my - b * mx;
  // Training-age damping: observed span as a proxy — longer consistent
  // history means slower expected slope (strength-lab adaption model).
  const damp = weeks <= 26 ? 1.0 : weeks <= 78 ? 0.85 : weeks <= 156 ? 0.7 : 0.55;
  b *= damp;
  // Anchor "current" to the 90-day best, not just the last point — a deload
  // or rough week shouldn't drag the level down with it.
  const max90 = Math.max(...ordered.filter((p) => lastAt - Date.parse(p.at) <= 90 * 86400000).map((p) => p.e1));
  const current = Math.max(ordered.at(-1)!.e1, max90 * 0.97);
  // Monthly change = the curve's forward step from the last observation.
  const wNow = (lastAt - t0) / 604800000;
  const step = b * (Math.log(wNow + 1 + 4.33) - Math.log(wNow + 1));
  const monthlyPct = (step / Math.max(current, 1)) * 100;
  const residuals = ordered.map((p, i) => ys[i] - (a + b * xs[i]));
  const sigma = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / Math.max(ordered.length - 2, 1));
  const noisePct = sigma / Math.max(current, 1) * 100;
  const confidence = Math.min(0.95, Math.max(0.2, (Math.min(ordered.length, 10) / 10) * Math.min(1, weeks / 8) * (1 / (1 + noisePct / 8))));
  // Prediction band ±(0.6σ + 2%) — a monitoring estimate, not a promise.
  const margin = Math.max(1.5, noisePct * 0.6 + 2);
  const limitingSignals: string[] = [];
  if (noisePct > 8) limitingSignals.push("Workouts vary a lot");
  if (ordered.length < 6) limitingSignals.push("More workouts will improve this");
  if (Math.abs(monthlyPct) > 12) limitingSignals.push("Large trend may include technique or rep-range changes");
  return {
    status: "forecast",
    weeksObserved: Math.round(weeks * 10) / 10,
    sessionsObserved: ordered.length,
    currentE1rm: Math.round(current * 10) / 10,
    monthlyE1rmChangePct: Math.round(monthlyPct * 10) / 10,
    expectedMonthlyRangePct: [Math.round((monthlyPct - margin) * 10) / 10, Math.round((monthlyPct + margin) * 10) / 10],
    confidence: Math.round(confidence * 100) / 100,
    limitingSignals,
  };
}

export function buildAlgorithmSignals(input: {
  sessions: number;
  sets: number;
  tonnage: number;
  weeklyTonnage: number;
  previousWeeklyTonnage: number;
  averageRir: number | null;
  failureRate: number | null;
  averageRestSec: number | null;
  latestBodyweightKg: number | null;
  bodyweightChangeKg: number | null;
  sleepHours: number | null;
  soreness: number | null;
  energy: number | null;
  painRate: number | null;
}): Record<string, AlgorithmSignal> {
  const volumeDelta = input.previousWeeklyTonnage > 0
    ? (input.weeklyTonnage - input.previousWeeklyTonnage) / input.previousWeeklyTonnage
    : null;
  return {
    sessions: signal(input.sessions, "measured", 0.99, "workout_sessions"),
    completedSets: signal(input.sets, "measured", 0.99, "workout_sets.done"),
    lifetimeTonnageKg: signal(input.tonnage, "measured", 0.99, "weighted sets"),
    weeklyTonnageKg: signal(input.weeklyTonnage, "measured", 0.99, "last seven days"),
    previousWeeklyTonnageKg: signal(input.previousWeeklyTonnage, "measured", 0.99, "preceding seven days"),
    weeklyTonnageDelta: signal(volumeDelta, "derived", volumeDelta === null ? 0 : 0.85, "weekly tonnage comparison"),
    averageRir: signal(input.averageRir, input.averageRir === null ? "missing" : "measured", input.averageRir === null ? 0 : 0.7, "logged RIR"),
    failureRate: signal(input.failureRate, input.failureRate === null ? "missing" : "measured", input.failureRate === null ? 0 : 0.85, "failure set ratio"),
    averageRestSec: signal(input.averageRestSec, input.averageRestSec === null ? "missing" : "measured", input.averageRestSec === null ? 0 : 0.8, "set timestamps"),
    latestBodyweightKg: signal(input.latestBodyweightKg, input.latestBodyweightKg === null ? "missing" : "measured", input.latestBodyweightKg === null ? 0 : 0.99, "body_metrics"),
    bodyweightChangeKg: signal(input.bodyweightChangeKg, input.bodyweightChangeKg === null ? "missing" : "derived", input.bodyweightChangeKg === null ? 0 : 0.8, "body_metrics trend"),
    sleepHours: signal(input.sleepHours, input.sleepHours === null ? "missing" : "measured", input.sleepHours === null ? 0 : 0.65, "session readiness"),
    soreness: signal(input.soreness, input.soreness === null ? "missing" : "measured", input.soreness === null ? 0 : 0.65, "session readiness"),
    energy: signal(input.energy, input.energy === null ? "missing" : "measured", input.energy === null ? 0 : 0.65, "session readiness"),
    painRate: signal(input.painRate, input.painRate === null ? "missing" : "derived", input.painRate === null ? 0 : 0.75, "set pain flags"),
  };
}
