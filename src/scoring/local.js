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
 * Around northern Sydney 904 of 938 Morelia spilota records are named as
 * the Diamond Python subspecies and the rest only to species (24 Dec 2026).
 * Two of ours can share a parent (Diamond and Coastal Carpet Python), so the
 * parent goes to the one whose `inatRollupLat` covers the place. Without a
 * place it reads as Sydney.
 * West of the ranges the parent means the Inland Carpet Python (`inland`). The
 * line is a judgement call from where iNaturalist has each subspecies (27 Dec 2026).
 * In Queensland every carpet python named to subspecies from the coast to about
 * 148 E is the coastal one, Carnarvon Gorge included (274 records, 28 Dec 2026).
 */
// East Gippsland is on the coast side, though it lies west of 149.5: its pythons are Diamond Pythons.
// North of 23 S the coast bends west: everything covered there so far is on the coast side.
export const isInland = (lat, lng) => lat < -23 && lng < (lat < -37.2 ? 147 : lat < -32 ? 149.5 : lat < -29 ? 151.6 : 148);
/** A species that is wild further north (or further inland, `nativeWestOf`): past its line a record is an escaped pet, a stowaway or a moved animal. */
export const isStray = (s, lat, lng) => (s?.nativeNorthOf !== undefined && lat !== undefined && lat <= s.nativeNorthOf)
  || (s?.nativeWestOf !== undefined && lng !== undefined && lng >= s.nativeWestOf);
const [NORTHERN_SKINK, SOUTHERN_SKINK, SKINK_LINE] = [1677839, 38592, 149.2];
export const taxonMap = (species, lat = -33.7, lng = null) => {
  const here = ({ above = -90, below = 90, inland = false } = {}) => lat > above && lat <= below && inland === isInland(lat, lng ?? 153.5);
  const map = new Map(species.filter((s) => s.inatTaxonId).flatMap((s) => [[s.inatTaxonId, s.id], ...(s.inatRollupId && here(s.inatRollupLat) ? [[s.inatRollupId, s.id]] : [])]));
  // White's Skink was split in 2026 and many old records keep the southern name. The paper's own animals from
  // Genoa and Mallacoota are the northern one and Cape Conran's the southern (doi.org/10.11646/zootaxa.5792.3.2).
  if (lng !== null && lng >= SKINK_LINE && map.has(NORTHERN_SKINK) && map.has(SOUTHERN_SKINK)) map.set(SOUTHERN_SKINK, map.get(NORTHERN_SKINK));
  return map;
};

function countsBySpecies(resp, species, lat, lng) {
  const out = {};
  const byTaxon = taxonMap(species.filter((s) => !isStray(s, lat, lng)), lat, lng);
  for (const r of resp?.results ?? []) {
    const ours = new Set([r.taxon.id, ...(r.taxon.ancestor_ids ?? [])].map((id) => byTaxon.get(id)).filter(Boolean));
    for (const id of ours) out[id] = (out[id] ?? 0) + r.count;
  }
  return out;
}

/**
 * Parse the three responses into { local, herpTotal } for scoreSpot().
 * `lat` and `lng` are the spot's (see taxonMap). A missing response (fetch failed) gives empty evidence, never an error.
 */
export function parseLocal({ allTime, recent, total }, species, lat, lng) {
  const a = countsBySpecies(allTime, species, lat, lng);
  const r = countsBySpecies(recent, species, lat, lng);
  const local = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(r)])) {
    local[id] = { allTime: a[id] ?? 0, last90: r[id] ?? 0 };
  }
  return { local, herpTotal: total?.total_results ?? 0 };
}

/** Years of records that count as recent repeat visits, and how near the walk they must be (judgement calls). */
export const VISIT_YEARS = 5;
export const VISIT_M = 300;

/** URL for one page of public herp records near a spot since a date (for visits). */
export const visitsUrl = (spot, since, page = 1, radiusKm = spot.sightings?.radiusKm ?? 2) =>
  `${API}/observations?lat=${spot.location.lat}&lng=${spot.location.lng}&radius=${radiusKm}&taxon_id=${HERPS}&quality_grade=research&verifiable=true&d1=${since}&per_page=200&page=${page}&order_by=id&order=asc`;

function segmentM(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Whether a [lat, lng] point is within `m` metres of any of the spot's walks (or its point, with no route). */
export function nearWalk(lat, lng, spot, route, m = VISIT_M) {
  const k = 111320 * Math.cos((lat * Math.PI) / 180);
  const xy = (a, b) => [b * k, a * 110574];
  const p = xy(lat, lng);
  const paths = (route?.options ?? []).map((o) => o.path).filter((x) => x?.length);
  if (!paths.length) return segmentM(p, xy(spot.location.lat, spot.location.lng), xy(spot.location.lat, spot.location.lng)) <= m;
  return paths.some((path) => path.length === 1 ? segmentM(p, xy(...path[0]), xy(...path[0])) <= m : path.slice(1).some((q, i) => segmentM(p, xy(...path[i]), xy(...q)) <= m));
}

/**
 * Separate visits per species: records on different days or by different
 * people, at public positions good to 300 m, within VISIT_M of a walk. One
 * person's ten photos from one night are one visit. Obscured records
 * (threatened species, private positions) never count here: their places are
 * hidden on purpose.
 * @param {Record<string, string[]>} [counted] Species id to days already counted from FrogID: many
 *   people put one frog in both, so a find on such a day adds nothing.
 * @returns {Record<string, number>}
 */
export function countVisits(observations, species, spot, route, counted = {}) {
  const byTaxon = taxonMap(species.filter((s) => !isStray(s, spot.location?.lat, spot.location?.lng)), spot.location?.lat, spot.location?.lng);
  const seen = {};
  for (const o of observations) {
    if (o.obscured || !o.location || !o.observed_on || (o.positional_accuracy ?? 0) > VISIT_M) continue;
    const ids = [o.taxon?.id, ...(o.taxon?.ancestor_ids ?? [])].map((t) => byTaxon.get(t)).filter(Boolean);
    if (!ids.length) continue;
    if (counted[ids[0]]?.includes(o.observed_on)) continue;
    const [lat, lng] = o.location.split(',').map(Number);
    if (!nearWalk(lat, lng, spot, route)) continue;
    (seen[ids[0]] ??= new Set()).add(`${o.user?.id}|${o.observed_on}`);
  }
  return Object.fromEntries(Object.entries(seen).map(([id, s]) => [id, s.size]));
}
