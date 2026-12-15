/**
 * Offline solar position — NOAA approximation (~0.1° accuracy, plenty for a
 * visual reference). No network, no ephemeris table, works for any date.
 *
 * Returns azimuth clockwise from TRUE north and elevation above the horizon,
 * or null when inputs aren't finite.
 */
export function solarPosition(latDeg: number, lngDeg: number, when: Date): { azimuth: number; elevation: number } | null {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lngDeg) || Math.abs(latDeg) > 90) return null;

  const start = Date.UTC(when.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((when.getTime() - start) / 86400000);
  const utcMinutes = when.getUTCHours() * 60 + when.getUTCMinutes() + when.getUTCSeconds() / 60;

  const b = ((2 * Math.PI) / 365) * (dayOfYear - 81);
  const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const decl = (-23.45 * Math.PI / 180) * Math.sin(((2 * Math.PI) / 365) * (284 + dayOfYear));

  // True solar time folds longitude in directly — no timezone table needed.
  const solarMin = utcMinutes + 4 * lngDeg + eot;
  const hra = ((solarMin - 720) * Math.PI) / 720; // hour angle, radians (720min = noon)

  const phi = (latDeg * Math.PI) / 180;
  const elevation = Math.asin(
    Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hra),
  );
  // Azimuth measured clockwise from north.
  let azimuth =
    Math.PI +
    Math.atan2(
      Math.sin(hra),
      Math.cos(hra) * Math.sin(phi) - Math.tan(decl) * Math.cos(phi),
    );
  azimuth = ((azimuth * 180) / Math.PI) % 360;
  if (azimuth < 0) azimuth += 360;

  return { azimuth, elevation: (elevation * 180) / Math.PI };
}
