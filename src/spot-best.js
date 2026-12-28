// When a spot is at its best, for its best potential score screen
// (src/best-screen.js): data/spot-best/<region>.json, made with the score scale
// by scripts/fit-score-scale.mjs from 10 years of real weather. Read only when
// the screen opens. No DOM here.
import { FILTER_KINDS, kindWho } from './animals.js';

const files = new Map(); // region -> promise of its spots by id
/** One spot's record, or null when its region is not worked out yet. Throws with no signal; the next tap tries again. */
export function loadSpotBest(region, spotId, fetcher = (u) => fetch(u)) {
  if (!files.has(region)) {
    files.set(region, fetcher(`data/spot-best/${region}.json`).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }).then((d) => new Map(d.spots.map((s) => [s.id, s]))).catch((err) => { files.delete(region); throw err; }));
  }
  return files.get(region).then((spots) => spots.get(spotId) ?? null);
}

/**
 * What the screen shows for each outing. The scores are the ones in the boxes on
 * the spot's page, so the two always agree.
 * @param {object} o
 * @param {object} o.record  The spot's record from loadSpotBest.
 * @param {object[][]} o.rows  scoreBoxes() for the spot.
 * @param {(part: string) => object[]} o.speciesOf  spotView().allSpecies for an outing.
 * @param {(id: string) => string} o.taxonOf
 */
export function bestsFor({ record, rows, speciesOf, taxonOf }) {
  const boxes = rows.flat().filter(Boolean);
  const box = (part, kind) => boxes.find((b) => b.part === part && b.kind === kind);
  const one = (part) => {
    if (!box(part, 'all') || !record[part]) return null;
    const kinds = {};
    for (const kind of FILTER_KINDS) {
      const [b, times] = [box(part, kind.id), record.groups[kindWho(kind, part).table]];
      if (b && times) kinds[kind.id] = { ...times, chance: b.bestValue };
    }
    // A species the spot hardly holds (under 0.5% at its best) is not in the record.
    const species = speciesOf(part).filter((s) => record.species[s.id] !== undefined && (s.group === 'dusk') === (part === 'day'))
      .map((s) => ({ id: s.id, name: s.name, taxon: taxonOf(s.id), threatened: s.threatened, level: s.level, chance: Math.max(record.species[s.id], s.chance) }));
    return { ...record[part], ten: box(part, 'all').bestValue, kinds, species };
  };
  return { day: one('day'), night: one('night') };
}
