// Explore: regions worth a trip (Lucas, 27 Dec 2026). Pure functions, tested in Node.
// A region is a place to stay in with many checked walks nearby, never one walk.
import { kmBetween } from './data.js';

/** How good a month is against the region's own best month. go: the app's colour scale. */
export const SEASONS = [
  { id: 'best', from: 0.8, now: 'Best time now', key: 'Best', go: 4 },
  { id: 'good', from: 0.5, now: 'Good now', key: 'Good', go: 3 },
  { id: 'slow', from: 0.25, now: 'Slow now', key: 'Slow', go: 2 },
  { id: 'quiet', from: 0, now: 'Quiet now', key: 'Quiet', go: 0 }
];
export const seasonOf = (value) => SEASONS.find((s) => value >= s.from);
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "November to March": the longest run of best months, round the end of the year if need be. */
export function bestMonths(season) {
  const best = season.map((v) => seasonOf(v).id === 'best');
  if (best.every(Boolean)) return 'All year';
  let run = { start: 0, length: 0 };
  for (let start = 0; start < 12; start++) {
    let length = 0;
    while (best[(start + length) % 12]) length++;
    if (length > run.length) run = { start, length };
  }
  const first = MONTHS[run.start];
  return run.length > 1 ? `${first} to ${MONTHS[(run.start + run.length - 1) % 12]}` : first;
}

/**
 * Which region each spot belongs to: the one whose centre is nearest for its
 * size. Spots outside every circle belong to none.
 * @returns {Map<string, object[]>} region id to its spots
 */
export function spotsByRegion(regions, spots) {
  const out = new Map(regions.map((r) => [r.id, []]));
  for (const spot of spots) {
    let best = null;
    for (const r of regions) {
      if (Math.abs(spot.location.lat - r.centre.lat) * 111 > r.radiusKm) continue; // as in regionFor
      const at = kmBetween(r.centre, spot.location) / r.radiusKm;
      if (at <= 1 && (!best || at < best.at)) best = { id: r.id, at };
    }
    if (best) out.get(best.id).push(spot);
  }
  return out;
}

/** Name of the place button a region sits under: its state at home, its country overseas. */
export const placeOf = (region) => (region.country === 'Australia' ? region.state : region.country);

/** Place buttons for the regions there are: Australian states first, then countries. */
export function placesIn(regions) {
  const seen = new Map(regions.map((r) => [placeOf(r), r.country === 'Australia' ? 0 : 1]));
  return [...seen].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([name]) => name);
}

export const SORTS = [['season', 'Best time now'], ['near', 'Nearest first'], ['species', 'Most species']];
/** @param {{region: object, km: number}[]} rows  @param {number} month  0 to 11
 *  @param {(region: object) => number} [speciesIn]  the species count shown for a region */
export function sortRegions(rows, sort, month, speciesIn = (region) => region.counts.total) {
  const season = (r) => SEASONS.indexOf(seasonOf(r.region.season[month]));
  const by = {
    season: (a, b) => season(a) - season(b) || a.km - b.km,
    near: (a, b) => a.km - b.km,
    species: (a, b) => speciesIn(b.region) - speciesIn(a.region) || a.km - b.km
  };
  return [...rows].sort(by[sort] || by.season);
}

/**
 * How far a trip is, in a straight line from the start point. The limits are
 * judgement calls: 250 km is about half a day's drive by road, and past 600 km
 * most people would fly. Overseas is always a flight.
 */
export const NEAR_KM = 250;
export const FAR_KM = 600;
export const REACHES = [
  ['any', 'Any distance'],
  ['near', `Easy drive, under ${NEAR_KM} km`],
  ['drive', `Long drive, ${NEAR_KM} to ${FAR_KM} km`],
  ['fly', `Fly there, over ${FAR_KM} km`]
];
export const reachOf = (region, km) => (region.country !== 'Australia' || km > FAR_KM ? 'fly' : km >= NEAR_KM ? 'drive' : 'near');

/** Closure notices touching these spots, each once, and how many spots are shut. */
export function noticesFor(spots, closures) {
  const notices = new Map();
  for (const s of spots) {
    const c = closures.get(s.id);
    for (const a of c?.alerts || []) notices.set(`${a.park}|${a.title}`, a);
  }
  return { shut: spots.filter((s) => closures.get(s.id)?.status === 'closed').length, notices: [...notices.values()] };
}

/** How near a dot a finger has to land, in pixels, and how much nearer one must be to be the one meant. */
export const FINGER_PX = 24;
export const APART_PX = 12;
/**
 * The spots a tap on a region's map could mean, nearest first: none, one, or
 * several whose dots sit too close together to tell apart.
 * @param {{x: number, y: number}} at
 * @param {{x: number, y: number, spot: object}[]} dots
 */
export function dotsAt(at, dots) {
  const near = dots.map((d) => ({ spot: d.spot, px: Math.hypot(d.x - at.x, d.y - at.y) })).filter((d) => d.px <= FINGER_PX).sort((a, b) => a.px - b.px);
  return near.filter((d) => d.px - near[0].px < APART_PX).map((d) => d.spot);
}
