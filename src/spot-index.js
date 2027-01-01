// The short list of every spot (data/spot-index.json), which the app starts with.
// It holds only what the map's dots, search, filters and lists of far-off spots
// need. Everything else about a spot comes with its area (src/areas.js), so the
// app opens as fast with thousands of spots as with hundreds. An area is a
// scoring region (data/regional-profiles.json): a region's scores need all of
// its own spots and nobody else's. Made by scripts/records/areas.mjs. Pure
// functions, tested in Node.

export const FORMAT = 1;
const METHODS = ['trail', 'creek', 'rock-wall', 'listening', 'road-cruise'];
const GROUPS = ['frogs', 'snakes', 'geckos', 'dusk'];
const LIKELIHOODS = ['likely', 'possible', 'occasional'];
const LEVELS = ['easy', 'moderate', 'hard'];
const HABITATS = ['wet-forest-gully', 'woodland-ridge', 'grassy-woodland', 'mallee-woodland', 'saltbush-mulga', 'spinifex', 'heath-rock', 'wetland-creek'];
const STATES = ['NSW', 'ACT', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT'];

/** Where a value sits in its list. A value that is not there stops the build, never goes missing. */
function place(list, value, what) {
  const i = list.indexOf(value);
  if (i < 0) throw new Error(`${what} "${value}" is not in src/spot-index.js`);
  return i;
}

/** A list that numbers what it is given, in the order it first turns up. */
export function numbered() {
  const at = new Map();
  return { of: (x) => at.get(x) ?? (at.set(x, at.size), at.size - 1), all: () => [...at.keys()] };
}

/** One spot as the index holds it. names: { species, access, subareas, areas }, each from numbered(). */
export function packSpot(spot, { names, area, boxes = [], closed = false }) {
  const zones = spot.zones.map((z) => [place(HABITATS, z.habitat, 'habitat'),
    z.targets.map((t) => names.species.of(t.speciesId) * 12 + place(GROUPS, t.group, 'group') * 3 + place(LIKELIHOODS, t.likelihood, 'likelihood'))]);
  const p = spot.parking;
  return [
    spot.id, spot.name, spot.suburb, spot.formerNames ?? 0, spot.location.lat, spot.location.lng, spot.state ? place(STATES, spot.state, 'state') : -1,
    spot.methods.map((m) => place(METHODS, m, 'method')), names.access.of(spot.accessId), names.subareas.of(spot.subareaId), names.areas.of(area),
    place(LEVELS, spot.difficulty.level, 'difficulty'), spot.difficulty.distanceKm, p.lat, p.lng, p.name, (p.insideGate ? 1 : 0) + (spot.openHoursOnly ? 2 : 0) + (closed ? 4 : 0) + (p.nightGate?.status === 'none' ? 8 : 0), zones, boxes
  ];
}

/** The short copy of each spot. `light` marks one whose area is not here yet. */
export function unpackSpots(index) {
  // One target is shared by hundreds of spots, so each is made once.
  const targets = new Map();
  const target = (n) => {
    if (!targets.has(n)) targets.set(n, Object.freeze({ speciesId: index.species[Math.floor(n / 12)], group: GROUPS[Math.floor((n % 12) / 3)], likelihood: LIKELIHOODS[n % 3] }));
    return targets.get(n);
  };
  return index.spots.map(([id, name, suburb, formerNames, lat, lng, state, methods, access, subarea, area, level, distanceKm, pLat, pLng, pName, flags, zones, boxes]) => ({
    id, name, suburb, ...(formerNames ? { formerNames } : {}), location: { lat, lng, precision: 'area' }, ...(state >= 0 ? { state: STATES[state] } : {}),
    methods: methods.map((m) => METHODS[m]), accessId: index.access[access][0], subareaId: index.subareas[subarea][0],
    difficulty: { level: LEVELS[level], distanceKm }, parking: { lat: pLat, lng: pLng, name: pName, ...(flags & 1 ? { insideGate: true } : {}), ...(flags & 8 ? { nightGate: { status: 'none' } } : {}) }, ...(flags & 2 ? { openHoursOnly: {} } : {}),
    zones: zones.map(([h, list]) => ({ habitat: HABITATS[h], targets: list.map(target) })),
    light: { area: index.areas[area], boxes, closed: Boolean(flags & 4) }
  }));
}
