// The trail the phone is at now, filled in when starting a walk (Lucas, 27 Dec
// 2026). Goes by the walk's own line and its parking, so it works part way
// along a trail too. Everything is worked out on the phone.
import { metresBetween } from './log-core.js';

/** Further than this is not "here", so nothing is filled in. A judgement call. */
export const NEAR_M = 2000;
const LOOK_AT = 8; // lines fetched to settle which is closest
const SAME_M = 30; // closer together than GPS can tell apart

/** Metres from [lat, lng] to a line. */
export function metresToLine(point, path) {
  const kx = 111195 * Math.cos((point[0] * Math.PI) / 180);
  const flat = path.map((p) => [(p[1] - point[1]) * kx, (p[0] - point[0]) * 111195]);
  let best = flat.length ? Math.hypot(...flat[0]) : Infinity;
  for (let i = 1; i < flat.length; i++) {
    const [[ax, ay], [bx, by]] = [flat[i - 1], flat[i]];
    const [dx, dy] = [bx - ax, by - ay];
    const len = dx * dx + dy * dy;
    const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

const toBox = (point, [[s, w], [n, e]]) => metresBetween(point, [Math.min(n, Math.max(s, point[0])), Math.min(e, Math.max(w, point[1]))]);
const isCruise = (spot) => Boolean(spot.methods?.includes('road-cruise'));

/**
 * @param {{lat: number, lng: number, accuracy?: number}} fix
 * @param {object[]} spots
 * @param {object} [lines]  route-lines.js. Without it, or with no signal, parking alone decides.
 * @param {number} [waitMs]  Longest wait for lines to arrive.
 * @returns {Promise<{ id: string, m: number }|null>}
 */
export async function nearestTrail(fix, spots, lines = null, waitMs = 5000) {
  if (fix.accuracy > NEAR_M / 2) return null; // too rough to say
  const here = [fix.lat, fix.lng];
  const close = [];
  for (const spot of spots) {
    const at = spot.parking || spot.location;
    const parkM = metresBetween(here, [at.lat, at.lng]);
    // The box round a line is never further than the line, so nothing near is missed.
    const least = Math.min(parkM, ...(lines?.bounds(spot.id) || []).map((b) => toBox(here, b)));
    if (least <= NEAR_M) close.push({ spot, parkM, least });
  }
  if (!close.length) return null;
  close.sort((a, b) => a.least - b.least || a.parkM - b.parkM);
  const some = close.slice(0, LOOK_AT);
  if (lines) await Promise.race([lines.loadAll(some.map((c) => c.spot.id)).catch(() => {}), new Promise((r) => { setTimeout(r, waitMs); })]);
  for (const c of some) {
    const paths = (lines?.whole(c.spot.id)?.options || []).map((o) => o.path).filter(Boolean);
    c.m = Math.min(c.parkM, ...paths.map((p) => metresToLine(here, p)));
  }
  const best = Math.min(...some.map((c) => c.m));
  if (best > NEAR_M) return null;
  // Several can share a car park: a walk before a road cruise, then the closest parking.
  const tied = some.filter((c) => c.m <= best + Math.max(SAME_M, Math.min(100, fix.accuracy || 0)));
  tied.sort((a, b) => isCruise(a.spot) - isCruise(b.spot) || a.parkM - b.parkM || a.spot.name.localeCompare(b.spot.name));
  return { id: tied[0].spot.id, m: tied[0].m };
}
