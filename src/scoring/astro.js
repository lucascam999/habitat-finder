// Sun and moon positions for the scoring model. Pure functions, no DOM.
//
// Low-precision formulas from Meeus, Astronomical Algorithms (2nd ed.),
// chapters 25, 47 and 48, as used in many open-source almanacs. Accurate to
// well under a degree, which is plenty to tell whether the moon is up and how
// full it is.

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J2000 = 2451545.0;

const toDays = (date) => date.valueOf() / DAY_MS + 2440587.5 - J2000;
const obliquity = 23.4397 * RAD;

function rightAscension(l, b) {
  return Math.atan2(Math.sin(l) * Math.cos(obliquity) - Math.tan(b) * Math.sin(obliquity), Math.cos(l));
}
function declination(l, b) {
  return Math.asin(Math.sin(b) * Math.cos(obliquity) + Math.cos(b) * Math.sin(obliquity) * Math.sin(l));
}
function siderealTime(d, lw) {
  return RAD * (280.16 + 360.9856235 * d) - lw;
}
function altitude(H, phi, dec) {
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
}

function sunCoords(d) {
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  return { dec: declination(L, 0), ra: rightAscension(L, 0) };
}

function moonCoords(d) {
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.22935 * d);
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  return { ra: rightAscension(l, b), dec: declination(l, b) };
}

/** Sun altitude in degrees at a time and place. */
export function sunAltitude(date, lat, lng) {
  const d = toDays(date);
  const c = sunCoords(d);
  const H = siderealTime(d, -lng * RAD) - c.ra;
  return altitude(H, lat * RAD, c.dec) / RAD;
}

/**
 * Sunset (UTC ms) on a local date: when the sun's centre passes 0.833 degrees
 * below the horizon (refraction and the disc's radius), found by halving
 * between local solar noon and midnight.
 */
export function sunsetUtc(date, lat, lng) {
  let lo = Date.parse(`${date}T12:00:00Z`) - (lng / 15) * 3600000;
  let hi = lo + 12 * 3600000;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (sunAltitude(new Date(mid), lat, lng) > -0.833) lo = mid; else hi = mid;
  }
  return Math.round(lo);
}

/** Minutes of daylight on a local date, sunrise to sunset (the day is even about solar noon). */
export function dayLengthMin(date, lat, lng) {
  const noon = Date.parse(`${date}T12:00:00Z`) - (lng / 15) * 3600000;
  return Math.max(0, (2 * (sunsetUtc(date, lat, lng) - noon)) / 60000);
}

/** Moon altitude in degrees at a time and place. */
export function moonAltitude(date, lat, lng) {
  const d = toDays(date);
  const c = moonCoords(d);
  const H = siderealTime(d, -lng * RAD) - c.ra;
  return altitude(H, lat * RAD, c.dec) / RAD;
}

/** Fraction of the moon's disc lit, 0 (new) to 1 (full). */
export function moonIllumination(date) {
  const d = toDays(date);
  const s = sunCoords(d);
  const m = moonCoords(d);
  const sdist = 149598000;
  const mdist = 385001;
  const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
  const inc = Math.atan2(sdist * Math.sin(phi), mdist - sdist * Math.cos(phi));
  return (1 + Math.cos(inc)) / 2;
}

/**
 * Moonlight index 0 to 1 for one moment: how full the moon is, whether it is
 * above the horizon, and how much cloud hides it.
 */
export function moonlight(date, lat, lng, cloudPct) {
  const alt = moonAltitude(date, lat, lng);
  if (alt <= 0) return 0;
  const up = Math.min(1, alt / 10); // fades in over the first 10 degrees
  const clear = 1 - Math.min(100, Math.max(0, cloudPct ?? 0)) / 100;
  return moonIllumination(date) * up * clear;
}
