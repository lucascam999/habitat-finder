// The six species photos on a spot page (Lucas, 29 Dec 2026): three notable
// ones to look for, then the three most likely. Always three notable, never one
// on this phone's life list while there are new ones left, and no species twice.
// Pure functions, no DOM. docs/research/scoring-model.md, "Species photos on a spot page".
import { novelty, worthOf } from './site.js';

/** Judgement calls. None of them changes a score or a chance. */
export const NOTABLE = Object.freeze({
  count: 3,
  frogNovelty: 0.5, // frogs met less often than this are ones you would tell a mate about
  everydayShare: 0.1, // a species making up this much of all records is no surprise
  target: 1.5, // a starred target counts this much more
  otherKind: 1 / 3 // a second kind of animal gets a place from this share of the best one's interest
});

/**
 * Lizards people go out of their way to see: monitors, dragons, geckos that are
 * not house geckos, blue-tongues and other very large skinks. A judgement call,
 * by family, so it works anywhere.
 */
const COOL_FAMILIES = new Set(['Varanidae', 'Agamidae', 'Carphodactylidae', 'Diplodactylidae']);
const BIG_SKINK = /^(Tiliqua|Cyclodomorphus|Bellatorias|Egernia)\b/;

/** Is this a species worth pointing out: exciting, and not one seen on every walk? */
export function isNotable(sp, profile) {
  if (!sp || sp.escapee || (profile?.share ?? 0) >= NOTABLE.everydayShare) return false;
  if (sp.taxon === 'snake') return sp.family !== 'Typhlopidae';
  if (sp.taxon === 'frog') return sp.family !== 'Bufonidae' && novelty(profile) >= NOTABLE.frogNovelty;
  return COOL_FAMILIES.has(sp.family) || BIG_SKINK.test(sp.scientificName ?? '');
}

/**
 * The notable species of an outing, most interesting first: its chance there,
 * times how rarely it is recorded, times (square root) how hard it is to find
 * even where it lives. So a rare animal with a fair chance for its kind beats a
 * common one that is simply easy to see.
 * @param {{id: string, chance: number}[]} items  The outing's species, with the chance that is on screen.
 * @param {object} o
 * @param {Map<string, object>} o.speciesById
 * @param {Map<string, object>} o.profiles  Activity profiles for the spot's region.
 * @param {Set<string>} [o.life]     Species on this phone's life list.
 * @param {Set<string>} [o.targets]  Starred targets.
 * @returns {object[]} Up to three of the items: fewer only when the outing has fewer.
 */
export function pickNotable(items, { speciesById, profiles, life = new Set(), targets = new Set() }) {
  const of = items.filter((s) => s.chance > 0).map((s) => {
    const sp = speciesById.get(s.id);
    const profile = profiles.get(s.id);
    const starred = targets.has(s.id);
    // New and exciting, then new, then exciting but found before, then the rest. Pests and escapees go last.
    const pest = !sp || sp.escapee || sp.family === 'Bufonidae';
    const rank = pest ? 4 : (life.has(s.id) ? 2 : 0) + (isNotable(sp, profile) || starred ? 0 : 1);
    return { s, taxon: sp?.taxon, rank, interest: s.chance * novelty(profile) * Math.sqrt(worthOf(sp, profile)) * (starred ? NOTABLE.target : 1) };
  }).sort((a, b) => a.rank - b.rank || b.interest - a.interest);
  if (!of.length) return [];
  // One of each kind of animal where it is interesting enough, then the best of what is left.
  const best = of.filter((x) => x.rank === of[0].rank);
  const kinds = best.filter((x, i) => best.findIndex((y) => y.taxon === x.taxon) === i && x.interest >= best[0].interest * NOTABLE.otherKind);
  const picked = new Set([...kinds, ...of].slice(0, NOTABLE.count));
  for (const x of of) if (picked.size < NOTABLE.count) picked.add(x);
  return of.filter((x) => picked.has(x)).map((x) => x.s);
}
