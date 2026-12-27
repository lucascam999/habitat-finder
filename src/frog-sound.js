// What the frog sound model's scores mean. No DOM, so Node tests can run it.
// The limits come from 319 NSW recordings the model had never heard and 99 of
// owls, possums and insects: docs/research/frog-sound.md.

export const HIT = 0.25; // one 3 second window this sure is a hint
const STRONG = 0.5;
const ONE_IS_ENOUGH = 0.7; // shown from a single window
const ONE_IS_LIKELY = 0.8;
const TWICE_MS = 30000; // two hints this close together count as one frog calling
const NOW_MS = 10000;

/** Model row -> app species, by scientific name, then iNaturalist id. Rows the app has no page for are null. */
export function matchLabels(labels, species) {
  const byName = new Map(species.map((s) => [s.scientificName, s]));
  const byTaxon = new Map(species.filter((s) => s.inatTaxonId).map((s) => [s.inatTaxonId, s]));
  return labels.map((l) => byName.get(l.name) || byTaxon.get(l.inat) || null);
}

/**
 * Turns a stream of scores into frogs heard.
 * @param {(object|null)[]} rows  matchLabels() result
 * @param {Set<string>|null} near  species recorded around here. Any other frog needs stronger evidence.
 */
export function createHeard(rows, near = null) {
  const frogs = new Map(); // species id -> { id, first, last, level, hits: [[at, score]] }
  return {
    add(scores, at) {
      rows.forEach((sp, i) => {
        if (!sp || !(scores[i] >= HIT)) return;
        const f = frogs.get(sp.id) || { id: sp.id, first: null, last: at, level: null, hits: [] };
        f.hits = [...f.hits.filter(([t]) => at - t <= TWICE_MS), [at, scores[i]]];
        const strong = f.hits.filter(([, s]) => s >= STRONG).length;
        const likely = scores[i] >= ONE_IS_LIKELY || strong >= 2;
        const possible = scores[i] >= ONE_IS_ENOUGH || f.hits.length >= 2;
        if (likely) f.level = 'likely';
        else if (possible && !f.level && (!near || near.has(sp.id))) f.level = 'possible';
        if (f.level) { f.first ??= at; f.last = at; }
        frogs.set(sp.id, f);
      });
    },
    /** Frogs to show, the newest name on top, so rows never swap under a finger. */
    list(now) {
      return [...frogs.values()].filter((f) => f.level).sort((a, b) => b.first - a.first)
        .map((f) => ({ id: f.id, level: f.level, calling: now - f.last <= NOW_MS, when: whenText(now - f.last) }));
    }
  };
}

export function whenText(ms) {
  if (ms <= NOW_MS) return 'calling now';
  const min = Math.floor(ms / 60000);
  return min < 1 ? 'just before' : `${min} min ago`;
}
