// How active a species is at each time of the evening, from
// activity-profiles' afterSunset curve (Sydney records against everyone's
// records, by hours after that day's sunset). Pure functions, no DOM.

/** The curve's first bin starts this many hours from sunset, and it has this many one-hour bins. */
export const AFTER_SUNSET_FROM = -2;
export const AFTER_SUNSET_HOURS = 12;

/**
 * Relative activity (0 to 1) at `hours` after sunset, straight lines between
 * bin centres. Null when the species has no curve yet.
 */
export function nightClock(profile, hours) {
  const c = profile?.afterSunset;
  if (!c?.length) return null;
  const x = Math.min(c.length - 1, Math.max(0, hours - AFTER_SUNSET_FROM - 0.5));
  const i = Math.min(c.length - 2, Math.floor(x));
  return c[i] + (c[i + 1] - c[i]) * (x - i);
}

/**
 * Activity at a time against the usual score's window. The find rates behind
 * the scores are averages over an evening's search, so the window averages 1
 * and a better hour goes above it. 1 when the species has no curve.
 * @param {{start: number, end: number}} win  minutes after local midnight
 */
export function clockFactor(profile, min, sunsetMin, win) {
  const at = nightClock(profile, (min - sunsetMin) / 60);
  if (at === null) return 1;
  let sum = 0;
  let n = 0;
  for (let m = win.start + 15; m < win.end; m += 30) { sum += nightClock(profile, (m - sunsetMin) / 60); n += 1; }
  return n && sum > 0 ? at / (sum / n) : 1;
}
