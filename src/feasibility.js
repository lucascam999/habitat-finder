// The limits a walk or cruise must meet to go live. Pure functions, used by
// tests/unit/feasibility.test.js on data/feasibility.json. The limits are
// judgement calls: tight enough that a street or highway walk cannot pass.
// The scores use searchedShare() from the same file.
// A limit is never a reason to leave a walk out (Lucas, 29 Dec 2026): fix the route
// or pin where that is the better walk, else say it on the page (`cautions`).
import { ANSWERS } from './cautions.js';

export const LIMITS = {
  busyRoadM: 60, // room to cross a main road, never to walk along one
  streetM: 250, // from the car to the track, at 50 km/h or less
  streetShare: 0.35, // street plus footpath, as a share of the walk
  unmappedM: 150, // no track in OpenStreetMap: only the NSW data shows it
  parkingToRoadM: 40, // the pin must be where a car can be
  parkingToStartM: 75, // no gap between the car and the drawn walk
  endToBusyRoadM: 30, // never turn around on the edge of a main road
  onNamedTrackPct: 25, // the main walk must follow the track it is named after
  housesPct: 33, // share of the walk with houses close by, or squeezed between them
  bushStartM: 300, // from the start to the first unbroken stretch of real bush
  unprovenM: 50, // inside property lots no open map shows as public: someone looks them up and says what they found
  stockReserveM: 30, // on a stock reserve, open to the public only from sunrise to sunset: the page says so
  driveUnprovenM: 80, // the same on the drive in, where a mapped road can wander off its reserve
  lengthRatio: 1.3 // stated distance against the mapped line
};

/**
 * Every limit this spot breaks: [{ issue, option, text }]. No written reason can
 * settle a no-entry catchment. A public track that leads to or past an Aboriginal
 * site is fine. A line inside a declared Aboriginal Place needs a review that links
 * the land manager's own page inviting visitors onto that track.
 */
export function problems(spot, route, check, limits = LIMITS) {
  const out = [];
  const add = (issue, option, text) => out.push({ issue, option, text });
  if (check.parkingToRoadM > limits.parkingToRoadM) add('parking', undefined, `parking pin is ${check.parkingToRoadM} m from any road or public car park`);
  if (check.afterGateBusyM > limits.busyRoadM) add('access-road', undefined, `the walk in from outside the gate has ${check.afterGateBusyM} m along a road with traffic`);
  const lots = (l) => (l?.length ? `: lots ${l.join(', ')}` : '');
  // Spots checked before lots.py existed have no measure yet, and are not held back for it.
  if (check.parkingUnproven) add('land', undefined, 'no open map shows the parking as public land: say who owns it');
  if (check.driveUnprovenM > limits.driveUnprovenM) add('land', undefined, `${check.driveUnprovenM} m of the drive in is inside lots no open map shows as public${lots(check.driveLots)}`);
  for (const o of check.options) {
    if (o.unprovenM > limits.unprovenM) add('land', o.id, `${o.unprovenM} m is inside lots no open map shows as public${lots(o.unprovenLots)}`);
    if (o.mode === 'walk' && o.stockReserveM > limits.stockReserveM) add('stock-reserve', o.id, `${o.stockReserveM} m is on a travelling stock reserve, open to the public only from sunrise to sunset`);
    if (o.noEntryM !== 0) add('no-entry', o.id, o.noEntryM === undefined ? 'never tested against no-entry water catchments' : `${o.noEntryM} m is inside a no-entry water catchment`);
    if (o.aboriginalPlace === undefined) add('aboriginal-untested', o.id, 'never tested against declared Aboriginal Places');
    else if (o.aboriginalPlace === 'inside') add('aboriginal-inside', o.id, 'goes into a declared Aboriginal Place: show the land manager invites visitors onto this track');
    if (o.mode === 'cruise') {
      if (o.gatesOnRoad && !spot.openHoursOnly) add('gate', o.id, `${o.gatesOnRoad} mapped gate(s) on the cruise road`);
      if (!o.publicCarParks) add('no-stopping', o.id, 'no public car park mapped beside the cruise road');
      continue;
    }
    if (o.parkingToStartM > limits.parkingToStartM) add('start-gap', o.id, `the walk starts ${o.parkingToStartM} m from the car, with no line between`);
    if (o.busyM > limits.busyRoadM) add('busy-road', o.id, `${o.busyM} m along a main road: ${Object.keys(o.roads).join(', ')}`);
    if (o.accessBusyM > limits.busyRoadM) add('access-road', o.id, `${o.accessBusyM} m from the car to the start is along a road with traffic`);
    if (o.streetM > limits.streetM || (o.streetM + o.footpathM) / o.oneWayM > limits.streetShare) add('streets', o.id, `${o.streetM} m on streets and ${o.footpathM} m on street footpaths, of ${o.oneWayM} m`);
    if (o.unmappedM > limits.unmappedM) add('unmapped', o.id, `${o.unmappedM} m has no track on OpenStreetMap`);
    if (o.endToBusyRoadM < limits.endToBusyRoadM) add('ends-on-road', o.id, `turns around ${o.endToBusyRoadM} m from a main road`);
    if (!(o.housesPct <= limits.housesPct)) add('houses', o.id, o.housesPct === undefined ? 'never measured against houses' : `${o.housesPct}% of the walk is beside houses`);
    if (o.bushStartM > limits.bushStartM) add('late-bush', o.id, `the real bush starts ${o.bushStartM} m from the start of the walk`);
    const pick = route.options.find((x) => x.id === o.id)?.pick;
    if (pick === 'main' && o.onNamedTrackPct < limits.onNamedTrackPct) add('wrong-track', o.id, `only ${o.onNamedTrackPct}% follows "${spot.route.name}"`);
  }
  const main = route?.options.find((o) => o.pick === 'main');
  const said = spot.difficulty.distanceKm;
  if (main && said) {
    const r = Math.max(main.lengthKm / said, said / main.lengthKm);
    if (r > limits.lengthRatio) add('length', main.id, `spot says ${said} km, the mapped route is ${main.lengthKm} km`);
  }
  return out;
}

/** Problems with no written review and no caution on the page. A review without an option covers every option. */
export function unsettled(found, reviewed = [], cautions = []) {
  const said = new Set(cautions.flatMap((c) => ANSWERS[c.kind] || []));
  return found.filter((p) => !said.has(p.issue) && !reviewed.some((r) => r.issue === p.issue && (!r.option || r.option === p.option)));
}

/**
 * How much of a spot's main walk is worth searching for each species: all of it
 * for those a source finds in gardens too, only the part away from houses for
 * the rest. A cruise, or a walk never measured, counts in full.
 * @returns {(spotId: string) => (speciesId: string) => number} 0 to 1
 */
export function searchedShare(checks = [], routes = [], profiles = []) {
  const gardens = new Set(profiles.filter((p) => p.gardens).map((p) => p.id));
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const bush = new Map(checks.map((c) => [c.id, 1 - (c.options.find((o) => o.id === main.get(c.id))?.housesPct ?? 0) / 100]));
  return (spotId) => (speciesId) => (gardens.has(speciesId) ? 1 : bush.get(spotId) ?? 1);
}
