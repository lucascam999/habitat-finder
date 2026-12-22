// Road cruise loop (Lucas, 20 Dec 2026; option A, "loop on the map", mockups in
// project files mockups/field-features/cruise-options.png). Links tonight's
// best night cruise roads into one drive from the start point and back.
// Pure functions, tested in Node.
//
// NSW rules (project brief): fitted driving lamps are legal while driving; a
// hand-held spotlight only when stopped and parked legally. So the loop has
// two kinds of point: slow points (creek crossings, from the route data) where
// you ease right down but never stop on the road, and search stops (the
// spot's documented car park) where you park and look on foot with a headlamp.

import { kmBetween } from './data.js';

// Judgement calls, not from a source: cruising pace on narrow park roads, the
// time it takes to drive between roads on suburban roads (straight line x 1.35
// at 50 km/h, the same estimate the brief notes for drive times), and time spent
// at each search stop.
export const CRUISE_KMH = 25;
export const LINK_KMH = 50;
export const ROAD_FACTOR = 1.35;
export const STOP_MIN = 10;
export const MAX_ROADS = 3;
export const MAX_HOURS = 3;
// A car park counts as a stop on the road only if it is this close to it.
const STOP_NEAR_KM = 1;

const ll = (p) => ({ lat: p[0], lng: p[1] });

/** The cruise option of a route (the one Lucas would drive at night). */
export function cruiseOption(route) {
  return (route?.options || []).find((o) => o.mode === 'cruise' && o.path?.length > 1) || null;
}

/**
 * Night cruise roads that can be driven tonight.
 * @param {object[]} spots  spots in range
 * @param {(spot) => object|null} routeOf
 * @param {(spot) => object|null} accessOf
 * @param {(spot) => number} valueOf  tonight's value 0 to 1 (0 drops it)
 * @param {(t) => boolean} isNightTarget
 */
export function cruiseRoads(spots, routeOf, accessOf, valueOf, isNightTarget) {
  return spots
    .filter((s) => s.methods.includes('road-cruise'))
    .filter((s) => accessOf(s)?.roadCruiseLegal)
    // A road behind a vehicle gate locks before the 8 to 11pm window (West
    // Head Rd, 8:30pm in daylight saving): leave it to the dusk group.
    .filter((s) => accessOf(s)?.closure !== 'vehicle-gate')
    // Open-hours-only spots and gated roads are never suggested for the night.
    .filter((s) => !s.openHoursOnly && s.roadGate?.status !== 'gated')
    .filter((s) => s.zones.some((z) => z.targets.some(isNightTarget)))
    .map((s) => ({ spot: s, option: cruiseOption(routeOf(s)), value: valueOf(s) }))
    .filter((r) => r.option && r.value > 0)
    .sort((a, b) => b.value - a.value);
}

const minutes = (km, kmh) => (km / kmh) * 60;

/**
 * Build the loop: best roads first (up to MAX_ROADS and MAX_HOURS), then
 * driven in the order that keeps the links between them shortest.
 * @param {{ lat, lng }} origin
 * @param {object[]} roads  from cruiseRoads
 * @returns {null | { legs: object[], stops: object[], km: number, minutes: number, cruiseKm: number, waypoints: {lat,lng}[] }}
 */
export function planLoop(origin, roads) {
  if (!roads.length) return null;
  // Take the best roads while the whole drive stays within MAX_HOURS.
  let chosen = [];
  for (const r of roads.slice(0, MAX_ROADS)) {
    const trial = order(origin, [...chosen, r]);
    if (chosen.length && totals(origin, trial).minutes > MAX_HOURS * 60) continue;
    chosen = [...chosen, r];
  }
  const run = order(origin, chosen);
  return { ...totals(origin, run), run };
}

// A road as driven: same-way roads go out and back, so they start and end at
// the same place; one-way roads can be driven either way round.
function ends(r, flip) {
  const path = flip ? [...r.option.path].reverse() : r.option.path;
  const sameWay = r.option.return === 'same-way';
  return { path, start: ll(path[0]), end: sameWay ? ll(path[0]) : ll(path[path.length - 1]), km: r.option.lengthKm * (sameWay ? 2 : 1) };
}

// Greedy: from where you are, drive to the nearest end of a remaining road.
function order(origin, roads) {
  const left = [...roads];
  const run = [];
  let at = origin;
  while (left.length) {
    let best = null;
    for (const r of left) {
      for (const flip of [false, true]) {
        const e = ends(r, flip);
        const d = kmBetween(at, e.start);
        if (!best || d < best.d) best = { r, flip, e, d };
      }
    }
    run.push({ ...best.r, ...best.e, flip: best.flip });
    left.splice(left.indexOf(best.r), 1);
    at = best.e.end;
  }
  return run;
}

function totals(origin, run) {
  const legs = [];
  const stops = [];
  let at = origin;
  let km = 0;
  let mins = 0;
  let cruiseKm = 0;
  const waypoints = [];
  for (const r of run) {
    const link = kmBetween(at, r.start) * ROAD_FACTOR;
    if (link > 0.2) legs.push({ kind: 'link', km: link, minutes: minutes(link, LINK_KMH), from: at, to: r.start });
    km += link;
    mins += minutes(link, LINK_KMH);
    legs.push({ kind: 'cruise', spot: r.spot, km: r.km, minutes: minutes(r.km, CRUISE_KMH), path: r.path, sameWay: r.option.return === 'same-way' });
    km += r.km;
    cruiseKm += r.km;
    mins += minutes(r.km, CRUISE_KMH);
    // Slow points along the road, in driving order.
    const slow = (r.option.stops || []).filter((s) => s.kind === 'road-crossing');
    const along = (s) => nearestIndex(r.path, s.at);
    for (const s of [...slow].sort((a, b) => along(a) - along(b))) stops.push({ kind: 'slow', spotId: r.spot.id, title: s.title, at: ll(s.at) });
    // The spot's own car park, if it lies on this road.
    const p = r.spot.parking;
    const dup = stops.some((x) => x.kind === 'search' && kmBetween(x.at, p || x.at) < 0.2);
    if (p?.lat != null && !dup && r.path.some((q) => kmBetween(ll(q), p) <= STOP_NEAR_KM)) {
      stops.push({ kind: 'search', spotId: r.spot.id, title: p.name, note: p.note || '', at: { lat: p.lat, lng: p.lng } });
      mins += STOP_MIN;
    }
    // One point per road that makes a directions app drive along it: the far
    // end of an out-and-back road, the middle of a through road. Its other
    // end is a spare, used only if there is room.
    const far = ll(r.path[r.path.length - 1]);
    const mid = ll(r.path[Math.floor(r.path.length / 2)]);
    waypoints.push(r.option.return === 'same-way' ? { ...far, key: true } : { ...mid, key: true });
    if (r.option.return !== 'same-way') waypoints.push(far);
    at = r.end;
  }
  const home = kmBetween(at, origin) * ROAD_FACTOR;
  if (home > 0.2) legs.push({ kind: 'link', km: home, minutes: minutes(home, LINK_KMH), from: at, to: origin });
  km += home;
  mins += minutes(home, LINK_KMH);
  return { legs, stops, km, minutes: mins, cruiseKm, waypoints };
}

function nearestIndex(path, pt) {
  let best = 0;
  let bd = Infinity;
  path.forEach((q, i) => {
    const d = (q[0] - pt[0]) ** 2 + (q[1] - pt[1]) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

// Google Maps URLs take at most 3 waypoints in a phone browser (9 elsewhere):
// https://developers.google.com/maps/documentation/urls/get-started
export const MAX_WAYPOINTS = 3;

/** Google Maps driving directions through the loop (directions link only). */
export function directionsLink(origin, waypoints) {
  const f = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const keep = new Set(waypoints.filter((p) => p.key).slice(0, MAX_WAYPOINTS));
  for (const p of waypoints) if (keep.size < MAX_WAYPOINTS) keep.add(p);
  const wp = waypoints.filter((p) => keep.has(p));
  const q = new URLSearchParams({ api: '1', origin: f(origin), destination: f(origin), travelmode: 'driving', waypoints: wp.map(f).join('|') });
  return `https://www.google.com/maps/dir/?${q}`;
}

export function hm(mins) {
  const m = Math.round(mins / 5) * 5;
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}
