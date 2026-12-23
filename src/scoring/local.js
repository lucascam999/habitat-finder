// Local iNaturalist evidence for a spot: which target species have
// research-grade records nearby, all time and in the last 90 days, and how
// many herp records there are in total (the search effort behind a blank).
// URL builders plus a pure parser, so Node tests need no network.

const API = 'https://api.inaturalist.org/v1';
const HERPS = '20978,26036'; // Amphibia, Reptilia

/** URLs to fetch for a spot. `since` is the YYYY-MM-DD date 90 days back. */
export function localUrls(spot, since, radiusKm = spot.sightings?.radiusKm ?? 2) {
  const base = `lat=${spot.location.lat}&lng=${spot.location.lng}&radius=${radiusKm}&taxon_id=${HERPS}&quality_grade=research&verifiable=true`;
  return {
    allTime: `${API}/observations/species_counts?${base}&per_page=500`,
    recent: `${API}/observations/species_counts?${base}&d1=${since}&per_page=500`,
    total: `${API}/observations?${base}&per_page=0`
  };
}

/** Date 90 days before a local YYYY-MM-DD date. */
export function since90(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 90);
  return d.toISOString().slice(0, 10);
}

/**
 * iNaturalist taxon id to our species id. Counts come grouped by species, so a
 * species we list as a subspecies (Diamond Python) also answers to its parent.
 * Within 30 km of Wahroonga 904 of 938 Morelia spilota records are named as
 * the Diamond Python subspecies and the rest only to species (24 Dec 2026).
 */
export const taxonMap = (species) => new Map(species.filter((s) => s.inatTaxonId).flatMap((s) => [[s.inatTaxonId, s.id], ...(s.inatRollupId ? [[s.inatRollupId, s.id]] : [])]));

function countsBySpecies(resp, species) {
  const out = {};
  const byTaxon = taxonMap(species);
  for (const r of resp?.results ?? []) {
    const ours = new Set([r.taxon.id, ...(r.taxon.ancestor_ids ?? [])].map((id) => byTaxon.get(id)).filter(Boolean));
    for (const id of ours) out[id] = (out[id] ?? 0) + r.count;
  }
  return out;
}

/**
 * Parse the three responses into { local, herpTotal } for scoreSpot().
 * A missing response (fetch failed) gives empty evidence, never an error.
 */
export function parseLocal({ allTime, recent, total }, species) {
  const a = countsBySpecies(allTime, species);
  const r = countsBySpecies(recent, species);
  const local = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(r)])) {
    local[id] = { allTime: a[id] ?? 0, last90: r[id] ?? 0 };
  }
  return { local, herpTotal: total?.total_results ?? 0 };
}
