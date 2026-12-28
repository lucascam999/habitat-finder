// Everyone's FrogID records near each spot (data/frogid-records.json, made by
// scripts/frogid/build.mjs from the Australian Museum's public release), laid
// over the spot's iNaturalist record. A FrogID night counts as one record and
// its visits beside the walk count like iNaturalist's. Records lifted from
// both on one day are only counted once (scripts/local-records.mjs).
export const FROGID_SOURCE = { url: 'https://doi.org/10.15468/wazqft', title: 'FrogID dataset, Australian Museum' };

/** One spot's local-records record with its FrogID nights in it. */
export function withFrogid(record, frogid) {
  if (!record || !frogid?.species.length) return record;
  const species = new Map(record.species.map((s) => [s.id, s]));
  for (const f of frogid.species) {
    const s = species.get(f.id) ?? { id: f.id, allTime: 0, last90: 0 };
    const visits = (s.visits ?? 0) + (f.visits ?? 0);
    species.set(f.id, { ...s, allTime: s.allTime + f.nights, frogid: f.nights, ...(visits ? { visits } : {}) });
  }
  return { ...record, species: [...species.values()], frogidNights: frogid.nights };
}

/** Every spot's record, with FrogID's in it, by spot id. */
export function localRecords(data) {
  const frogid = new Map((data['frogid-records'] || []).map((f) => [f.id, f]));
  return new Map((data['local-records'] || []).map((r) => [r.id, withFrogid(r, frogid.get(r.id))]));
}
