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
  habitat: ['open-ground', 'road', 'leaf-litter', 'fallen-timber', 'trees', 'shrubs', 'spinifex']
};
/** Stops that stand for a stretch of bush, not one feature: the animal must also be listed for that bush. */
const BY_HABITAT = new Set(['habitat']);

/** Salt or tidal water. Frogs call from fresh water, so none are named there. */
export const isTidal = (stop) => /^(tidal water|the track runs beside tidal water|the creek is tidal)/i.test(stop.text || '');

/** Whether an animal's record says it uses one of these places in this month (1 to 12, or null for any). */
export const usesPlace = (record, places, month = null) => Boolean(record?.uses.some((u) => places.includes(u.place) && (!month || !u.months || u.months.includes(month))));

/**
 * Night animals worth looking for at a stop, likely ones first.
 * @param {object} spot
 * @param {object} stop
 * @param {{ speciesById: Map<string, object>, places: Map<string, object>, month?: number|null, max?: number }} o
 *   places: data/stop-places.json by species id
 */
export function stopTargets(spot, stop, { speciesById, places, month = null, max = 4 }) {
  const wanted = STOP_PLACES[stop.kind];
  if (!wanted) return [];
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
  return [...seen.entries()].sort((a, b) => a[1] - b[1]).slice(0, max)
    .map(([id]) => ({ id, name: speciesById.get(id)?.commonName ?? id }));
}
