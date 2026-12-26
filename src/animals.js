// The kinds of animal people filter by (Lucas, 26 Dec 2026): Frogs, Lizards
// and Snakes, the same words on every filter, pill and opened spot. A kind is
// every animal of that sort, by day or after dark; Day / Night / All decides
// which of the two count. The scoring model keeps its own groups (frogs,
// snakes and geckos by night, "dusk" for every day reptile): this only says
// which of them a kind reads. Pure functions, no DOM.
import { DAY_GROUP, PART_GROUPS, partChance } from './scoring/day.js';

/** Turtles have no filter of their own: they count under All, and get a pill where there is a chance. */
export const KINDS = Object.freeze([
  { id: 'frogs', label: 'Frogs', taxon: 'frog', night: 'frogs' },
  { id: 'lizards', label: 'Lizards', taxon: 'lizard', night: 'geckos' },
  { id: 'snakes', label: 'Snakes', taxon: 'snake', night: 'snakes' },
  { id: 'turtles', label: 'Turtles', taxon: 'turtle', night: null }
]);
export const FILTER_KINDS = Object.freeze(KINDS.filter((k) => k.night));
/** Filter choices as [id, label], All first. */
export const KIND_CHOICES = Object.freeze([['all', 'All'], ...FILTER_KINDS.map((k) => [k.id, k.label])]);
export const kindOf = (id) => KINDS.find((k) => k.id === id) ?? null;

const OLD = { geckos: 'lizards', dusk: 'lizards' };
/** A choice kept on the phone from before 26 Dec 2026, under its new name. */
export const newKind = (id) => OLD[id] ?? id;

/** What a kind's colour is judged on by day or by night: the model's group, and the chances to compare with (scoring/go.js). */
export const kindWho = (kind, part) => (part === 'day' ? { group: DAY_GROUP, table: `day-${kind.taxon}` } : { group: kind.night, table: kind.night });

/**
 * A kind's chance at a scored spot, on the better of the outings given. Null
 * when the spot has none of them then.
 * @param {(id: string) => string} taxonOf
 * @returns {{ part: 'day'|'night', chance: number, best: number, who: object } | null}
 */
export function kindChance(score, kind, parts, taxonOf) {
  const test = (id) => taxonOf(id) === kind.taxon;
  return parts.filter((part) => PART_GROUPS[part].some((g) => score.groups[g]?.species.some((s) => test(s.speciesId))))
    .map((part) => ({ part, chance: partChance(score, part, test), best: partChance(score, part, test, 'bestDay'), who: kindWho(kind, part) }))
    .reduce((a, b) => (a && a.chance > b.chance ? a : b), null);
}
