// Life list entries from Lucas's own public iNaturalist observations
// (reptiles and amphibians only). Only taxon and date are kept: never the
// observation's place, so nothing precise is stored or shown.

export const INAT_USER = 'lucascameron'; // Lucas's iNaturalist username (given 19 Dec 2026)
const KEY = 'hf.inatLife.v1';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

/**
 * Turn iNaturalist observations into life list rows, earliest first per taxon.
 * A subspecies counts towards its species when the species is in our list.
 * @param {object[]} observations  iNat API results
 * @param {Map<number, string>} speciesByTaxon  iNat taxon id -> our species id
 * @returns {{id: string|null, taxonId: number, name: string, commonName: string, first: string, count: number}[]}
 */
export function inatLifeRows(observations, speciesByTaxon) {
  const rows = new Map();
  for (const o of observations || []) {
    const t = o?.taxon;
    if (!t || !o.observed_on || !['species', 'subspecies', 'variety', 'hybrid'].includes(t.rank)) continue;
    let ourId = speciesByTaxon.get(t.id) || null;
    let taxonId = t.id;
    if (!ourId) {
      for (const a of t.ancestor_ids || []) if (speciesByTaxon.has(a)) { ourId = speciesByTaxon.get(a); taxonId = a; }
    }
    if (!ourId && t.rank !== 'species' && t.min_species_taxon_id) taxonId = t.min_species_taxon_id;
    const key = ourId || `inat-${taxonId}`;
    const cur = rows.get(key);
    if (!cur) rows.set(key, { id: ourId, taxonId, name: t.name, commonName: t.preferred_common_name || t.name, first: o.observed_on, count: 1 });
    else { cur.count += 1; if (o.observed_on < cur.first) cur.first = o.observed_on; }
  }
  return [...rows.values()];
}

/** Cached rows from the last fetch (may be stale or empty). */
export function cachedInatLife(store = globalThis.localStorage) {
  try {
    const c = JSON.parse(store?.getItem(KEY) || 'null');
    return c && Array.isArray(c.observations) ? c : null;
  } catch { return null; }
}

/**
 * Fetch the user's herp observations (up to 1000) unless the cache is fresh.
 * Resolves to the cache object { fetchedAt, observations } or null offline.
 */
export async function refreshInatLife({ fetcher = fetch, store = globalThis.localStorage, force = false } = {}) {
  const cached = cachedInatLife(store);
  if (!force && cached && Date.now() - cached.fetchedAt < MAX_AGE_MS) return cached;
  const keep = [];
  try {
    for (let page = 1; page <= 5; page++) {
      const res = await fetcher(`https://api.inaturalist.org/v1/observations?user_login=${INAT_USER}&iconic_taxa=Reptilia,Amphibia&per_page=200&page=${page}&order_by=observed_on&order=asc&verifiable=any`);
      if (!res.ok) return cached;
      const body = await res.json();
      const results = body?.results || [];
      for (const o of results) {
        const t = o.taxon;
        if (t) keep.push({ observed_on: o.observed_on, taxon: { id: t.id, rank: t.rank, name: t.name, preferred_common_name: t.preferred_common_name, ancestor_ids: t.ancestor_ids, min_species_taxon_id: t.min_species_taxon_id } });
      }
      if (results.length < 200) break;
    }
  } catch {
    return cached;
  }
  if (!keep.length && !cached) return null;
  const out = { fetchedAt: Date.now(), observations: keep };
  try { store?.setItem(KEY, JSON.stringify(out)); } catch { /* storage full: use in memory */ }
  return out;
}
