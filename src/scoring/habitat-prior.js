// What similar habitat nearby supports (Lucas, 23 Dec: decent bush scored near
// zero because few people had logged anything there). Record counts measure
// where people look as much as what lives there (project rule: record density
// is observer bias, not abundance). So a spot's species list and presence lean
// on how often each species turns up near well-surveyed spots with the same
// habitat, across the whole region. A spot's own sightings barely move it
// (Lucas, 25 Dec; see presence() in model.js).
//
// Well-surveyed: at least WELL_SURVEYED herp records in the spot's radius. The
// rate is shrunk towards 0 with a Beta(0.5, 1.5) prior so a species seen at one
// of two spots does not read as 50%. These are estimates and are labelled so.
import { kmBetween } from '../data.js';


/** Herp records in a spot's radius for its blanks to count as surveyed (judgement call). */
export const WELL_SURVEYED = 100;
/** Share of a spot's main route in a mapped habitat for that habitat to count at the spot. */
export const ROUTE_SHARE = 10;
/**
 * A record at another spot this close says the species lives in this bush. It
 * no longer sets how likely it is (25 Dec: sightings follow people, so habitat
 * decides). Threatened species are left out: their public iNaturalist
 * positions are shifted, so a nearby record means little.
 */
export const NEAR_KM = 5;
/** Habitat rate a species needs before it is added to a spot that lacks it. */
export const ADD_FROM = 0.3;
/** Beta prior on the rate: a pseudo-presences, b pseudo-absences. */
const PRIOR = { a: 0.5, b: 1.5 };

/**
 * Rate per habitat and species from well-surveyed spots.
 * @param {object[]} spots           data/spots.json spots.
 * @param {Map<string, {local: object, herpTotal: number}>} records  Spot id to records.
 * @param {object[]} species         data/species.json species.
 * @param {{skip?: Set<string>, exclude?: Set<string>, zones?: Map<string, string[]>, routes?: object[], hidden?: Set<string>}} [opts]
 *   routes: data/routes.json routes (mapped habitat along each main route). hidden: threatened species (obscured records).
 *    skip: spot ids to leave out (validation).
 *   exclude: species that are not field targets. zones: species id to the habitat zones its profile
 *   says it uses (species-profiles where.zones): the science gate, so a species is only expected in its own habitat.
 * @returns {{rate: (habitat: string, speciesId: string) => number|null, pool: (habitat: string) => {speciesId: string, group: string, rate: number}[], n: Record<string, number>}}
 */
export function buildHabitatPrior(spots, records, species, { skip = new Set(), exclude = new Set(), zones = null, routes = null, hidden = new Set() } = {}) {
  // A spot's habitats: its researched zones plus what the vegetation map shows
  // along its main route (the map misses soaks and rock; the zones can miss
  // whole ridges, as at Long Trail).
  const mapped = new Map();
  for (const r of routes ?? []) {
    const o = r.options?.find((x) => x.pick === 'main') ?? r.options?.[0];
    mapped.set(r.id, Object.entries(o?.habitatMix ?? {}).filter(([h, pct]) => h !== 'none' && pct >= ROUTE_SHARE).map(([h]) => h));
  }
  // Tidal zones are left out: salt water is not the habitat their type names
  // (Sydney Metro vegetation map leaves Saline Wetlands out of the zones).
  const habitatsOf = (spot) => [...new Set([...spot.zones.filter((z) => !z.tidal).map((z) => z.habitat), ...(mapped.get(spot.id) ?? [])])];
  const usable = new Map(species.filter((s) => !s.escapee && !exclude.has(s.id)).map((s) => [s.id, s]));
  const fits = (id, h) => !zones || (zones.get(id) ?? []).includes(h);
  const n = {};
  const k = {};
  for (const spot of spots) {
    if (skip.has(spot.id)) continue;
    const rec = records.get(spot.id);
    if (!rec || rec.herpTotal < WELL_SURVEYED) continue;
    const habitats = new Set(habitatsOf(spot));
    for (const h of habitats) {
      n[h] = (n[h] ?? 0) + 1;
      k[h] ??= {};
      for (const [id, r] of Object.entries(rec.local)) if (usable.has(id) && fits(id, h) && (r.allTime ?? 0) > 0) k[h][id] = (k[h][id] ?? 0) + 1;
    }
  }
  const rate = (h, id) => (n[h] && fits(id, h) ? ((k[h]?.[id] ?? 0) + PRIOR.a) / (n[h] + PRIOR.a + PRIOR.b) : null);
  const pools = {};
  for (const h of Object.keys(n)) {
    pools[h] = Object.keys(k[h]).map((id) => ({ speciesId: id, group: usable.get(id).group, rate: rate(h, id) }))
      .filter((x) => x.rate >= ADD_FROM)
      .sort((a, b) => b.rate - a.rate);
  }
  // Which spots each species is recorded at (not for threatened species).
  const where = new Map();
  for (const spot of spots) {
    if (skip.has(spot.id)) continue;
    for (const [id, r] of Object.entries(records.get(spot.id)?.local ?? {})) if (!hidden.has(id) && (r.allTime ?? 0) > 0) (where.get(id) ?? where.set(id, []).get(id)).push(spot);
  }
  const near = (spot, id) => Boolean(spot.location) && (where.get(id) ?? [])
    .some((other) => other.id !== spot.id && other.location && kmBetween(other.location, spot.location) <= NEAR_KM);
  return { rate, pool: (h) => pools[h] ?? [], n, habitatsOf, near };
}

/** Spots within this distance of each other, chained, share a region (judgement call). */
export const REGION_LINK_KM = 25;

/**
 * Group spots into regions by chaining neighbours, so what Sydney records say
 * about a habitat is never carried up to the Blue Mountains or back: the same
 * habitat type holds different species there.
 * @returns {Map<string, number>} spot id to region number
 */
export function regionsOf(spots, linkKm = REGION_LINK_KM) {
  const region = new Map();
  let next = 0;
  for (const start of spots) {
    if (region.has(start.id)) continue;
    const queue = [start];
    region.set(start.id, next);
    while (queue.length) {
      const at = queue.pop();
      for (const s of spots) {
        if (region.has(s.id) || !s.location || !at.location || kmBetween(at.location, s.location) > linkKm) continue;
        region.set(s.id, next);
        queue.push(s);
      }
    }
    next += 1;
  }
  return region;
}

/** One habitat prior per region. @returns {(spot: object) => ReturnType<typeof buildHabitatPrior>} */
export function regionalPriors(spots, records, species, opts = {}) {
  const region = regionsOf(spots);
  const priors = new Map();
  for (const n of new Set(region.values())) priors.set(n, buildHabitatPrior(spots.filter((s) => region.get(s.id) === n), records, species, opts));
  const empty = buildHabitatPrior([], records, species, opts);
  return (spot) => priors.get(region.get(spot.id)) ?? empty;
}

/** Species that are not field targets (strays, pets, marine), from species-profiles. */
export const notFieldTargets = (profiles = []) => new Set(profiles.filter((p) => (p.how?.methods || []).includes('not-a-field-target')).map((p) => p.id));

/** Species id to the habitat zones its profile says it uses. */
export const profileZones = (profiles = []) => new Map(profiles.map((p) => [p.id, p.where?.zones ?? []]));
