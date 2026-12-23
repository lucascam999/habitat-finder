// What similar habitat nearby supports (Lucas, 23 Dec: decent bush scored near
// zero because few people had logged anything there). Record counts measure
// where people look as much as what lives there (project rule: record density
// is observer bias, not abundance). So a spot's species list and presence lean
// on how often each species turns up near well-surveyed spots with the same
// habitat, and a spot's own blank only counts against a species in proportion
// to the search effort behind it (the no-record update in model.js presence()).
//
// Well-surveyed: at least WELL_SURVEYED herp records in the spot's radius. The
// rate is shrunk towards 0 with a Beta(0.5, 1.5) prior so a species seen at one
// of two spots does not read as 50%. These are estimates and are labelled so.

/** Herp records in a spot's radius for its blanks to count as surveyed (judgement call). */
export const WELL_SURVEYED = 100;
/** Habitat rate a species needs before it is added to a spot that lacks it. */
export const ADD_FROM = 0.3;
/** Beta prior on the rate: a pseudo-presences, b pseudo-absences. */
const PRIOR = { a: 0.5, b: 1.5 };

/**
 * Rate per habitat and species from well-surveyed spots.
 * @param {object[]} spots           data/spots.json spots.
 * @param {Map<string, {local: object, herpTotal: number}>} records  Spot id to records.
 * @param {object[]} species         data/species.json species.
 * @param {{skip?: Set<string>, exclude?: Set<string>, zones?: Map<string, string[]>}} [opts]  skip: spot ids to leave out (validation).
 *   exclude: species that are not field targets. zones: species id to the habitat zones its profile
 *   says it uses (species-profiles where.zones): the science gate, so a species is only expected in its own habitat.
 * @returns {{rate: (habitat: string, speciesId: string) => number|null, pool: (habitat: string) => {speciesId: string, group: string, rate: number}[], n: Record<string, number>}}
 */
export function buildHabitatPrior(spots, records, species, { skip = new Set(), exclude = new Set(), zones = null } = {}) {
  const usable = new Map(species.filter((s) => !s.escapee && !exclude.has(s.id)).map((s) => [s.id, s]));
  const fits = (id, h) => !zones || (zones.get(id) ?? []).includes(h);
  const n = {};
  const k = {};
  for (const spot of spots) {
    if (skip.has(spot.id)) continue;
    const rec = records.get(spot.id);
    if (!rec || rec.herpTotal < WELL_SURVEYED) continue;
    const habitats = new Set(spot.zones.map((z) => z.habitat));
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
  return { rate, pool: (h) => pools[h] ?? [], n };
}

/** Species that are not field targets (strays, pets, marine), from species-profiles. */
export const notFieldTargets = (profiles = []) => new Set(profiles.filter((p) => (p.how?.methods || []).includes('not-a-field-target')).map((p) => p.id));

/** Species id to the habitat zones its profile says it uses. */
export const profileZones = (profiles = []) => new Map(profiles.map((p) => [p.id, p.where?.zones ?? []]));
