// Which animals to look for at a stop on a walk or a drive. A stop names one
// only when that animal's own sourced record says it uses that kind of place
// (Lucas, 29 Dec 2026: rock walls listed blind snakes and Death Adders, because
// only the habitat was matched). The places are in data/stop-places.json, each
// with the words it came from. No record means it is not shown.

const LIKELY_ORDER = { likely: 0, possible: 1, occasional: 2 };

/** The places an animal has to use to be named at each kind of stop. */
export const STOP_PLACES = {
  rock: ['rock'],
  crossing: ['creek'],
  creekside: ['creek'],
  waterfall: ['waterfall', 'creek'],
  'road-crossing': ['creek', 'road'],
  pond: ['still-water'],
  swamp: ['still-water', 'soak'],
  habitat: ['open-ground', 'road', 'leaf-litter', 'fallen-timber', 'trees', 'shrubs', 'spinifex']
};
/** What to check along a stretch of bush, in the order shown. Bare ground takes animals seen crossing roads and tracks. */
export const CHECKS = [
  { label: 'Leaf litter at the edge', places: ['leaf-litter'] },
  { label: 'Beside fallen logs', places: ['fallen-timber'] },
  { label: 'Trunks and branches', places: ['trees'] },
  { label: 'Low shrubs and twigs', places: ['shrubs'] },
  { label: 'Spinifex clumps', places: ['spinifex'] },
  { label: 'Bare ground and the track itself', places: ['open-ground', 'road'] }
];
/** On a drive the only place to look is the road. */
const ON_ROAD = [{ label: 'On the road', places: ['road'] }];
const PER_CHECK = 3;

/** Stops that stand for a stretch of bush, not one feature: the animal must also be listed for that bush. */
const BY_HABITAT = new Set(['habitat']);

/** Salt or tidal water. Frogs call from fresh water, so none are named there. */
export const isTidal = (stop) => /^(tidal water|the track runs beside tidal water|the creek is tidal)/i.test(stop.text || '');

/** Whether an animal's record says it uses one of these places in this month (1 to 12, or null for any). */
export const usesPlace = (record, places, month = null) => Boolean(record?.uses.some((u) => places.includes(u.place) && (!month || !u.months || u.months.includes(month))));

/**
 * Night animals at a stop, likely ones first: their ids.
 * @param {string[]} wanted  the places they have to use
 */
function animalsAt(spot, stop, wanted, { places, month }) {
  const tidal = isTidal(stop);
  const seen = new Map();
  for (const z of spot.zones) {
    if (BY_HABITAT.has(stop.kind) && z.habitat !== stop.habitat) continue;
    for (const t of z.targets) {
      if (t.group === 'dusk' || (tidal && t.group === 'frogs') || !usesPlace(places.get(t.speciesId), wanted, month)) continue;
      const rank = LIKELY_ORDER[t.likelihood];
      if (!(seen.get(t.speciesId) <= rank)) seen.set(t.speciesId, rank);
    }
  }
  return [...seen.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

/**
 * What to look for at a stop: one line of animals, or a line for each place to
 * check along a stretch of bush. There an animal goes under the place its record
 * puts first, once.
 * @param {object} spot
 * @param {object} stop
 * @param {{ speciesById: Map<string, object>, places: Map<string, object>, month?: number|null, max?: number, mode?: string }} o
 *   places: data/stop-places.json by species id. mode: the option's, walk or cruise
 * @returns {{ label: string, animals: { id: string, name: string }[] }[]}
 */
export function stopLooks(spot, stop, { speciesById, places, month = null, max = 4, mode = 'walk' }) {
  const wanted = STOP_PLACES[stop.kind];
  if (!wanted) return [];
  const named = (ids) => ids.map((id) => ({ id, name: speciesById.get(id)?.commonName ?? id }));
  if (!BY_HABITAT.has(stop.kind)) {
    const ids = animalsAt(spot, stop, wanted, { places, month }).slice(0, max);
    return ids.length ? [{ label: 'Look for', animals: named(ids) }] : [];
  }
  const checks = mode === 'cruise' ? ON_ROAD : CHECKS;
  const all = checks.flatMap((c) => c.places);
  const under = new Map(checks.map((c) => [c, []]));
  for (const id of animalsAt(spot, stop, all, { places, month })) {
    const first = places.get(id).uses.find((u) => all.includes(u.place) && (!month || !u.months || u.months.includes(month)));
    under.get(checks.find((c) => c.places.includes(first.place))).push(id);
  }
  return checks.filter((c) => under.get(c).length).map((c) => ({ label: c.label, animals: named(under.get(c).slice(0, PER_CHECK)) }));
}

/** Night animals on the spot's list, in any habitat, that use one of these places. Likely ones first. */
export const animalsUsing = (spot, wanted, { speciesById, places, month = null }) => animalsAt(spot, {}, wanted, { places, month })
  .map((id) => ({ id, name: speciesById.get(id)?.commonName ?? id }));

/** Every animal named at a stop, in the order shown. */
export const stopTargets = (spot, stop, o) => stopLooks(spot, stop, o).flatMap((l) => l.animals);
