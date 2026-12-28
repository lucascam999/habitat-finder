// Everyone's FrogID records near each spot (data/frogid-records.json, made by
// scripts/frogid/build.mjs from the Australian Museum's public release), and the
// frogs in the state wildlife atlases (data/atlas-records.json, made by
// scripts/frogid/atlases.mjs), laid over the spot's iNaturalist record. A night
// counts as one record and its visits beside the walk count like iNaturalist's.
// A find that is in two of them on one day is only one visit (scripts/local-records.mjs).
export const FROGID_SOURCE = { url: 'https://doi.org/10.15468/wazqft', title: 'FrogID dataset, Australian Museum' };
/** Lists every atlas used, its licence and its own page (CC BY asks for the credit). */
export const ATLAS_PAGE = 'https://github.com/lucascam999/habitat-finder/blob/main/docs/research/frog-atlases.md';

function withFrogs(record, more, key) {
  if (!record || !more?.species.length) return record;
  const species = new Map(record.species.map((s) => [s.id, s]));
  for (const f of more.species) {
    const s = species.get(f.id) ?? { id: f.id, allTime: 0, last90: 0 };
    const visits = (s.visits ?? 0) + (f.visits ?? 0);
    species.set(f.id, { ...s, allTime: s.allTime + f.nights, [key]: f.nights, ...(visits ? { visits } : {}) });
  }
  return { ...record, species: [...species.values()], [`${key}Nights`]: more.nights };
}

/** One spot's local-records record with its FrogID nights in it. */
export const withFrogid = (record, frogid) => withFrogs(record, frogid, 'frogid');
/** And with the wildlife atlases' frogs. */
export const withAtlas = (record, atlas) => withFrogs(record, atlas, 'atlas');

/** Every spot's record, with FrogID's and the atlases' in it, by spot id. */
export function localRecords(data) {
  const by = (set) => new Map((data[set] || []).map((f) => [f.id, f]));
  const [frogid, atlas] = [by('frogid-records'), by('atlas-records')];
  return new Map((data['local-records'] || []).map((r) => [r.id, withAtlas(withFrogid(r, frogid.get(r.id)), atlas.get(r.id))]));
}
