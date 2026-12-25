// Target species picker helpers (style A: one Target chip, chosen by Lucas 19 Dec 2026).
import { candidates } from './spot-filter.js';

// Lucas's named targets (species profiles: Bandy-bandy is his big road-cruising
// target, Golden-crowned Snake his lifer target). Starring in the picker changes them.
export const DEFAULT_TARGETS = Object.freeze(['bandy-bandy', 'golden-crowned-snake']);
const KEY = 'hf-targets';

const GROUP_TEXT = { frogs: 'Frog', snakes: 'Snake', geckos: 'Gecko', dusk: 'Dusk species' };
const TAXON_TEXT = { frog: 'Frog', snake: 'Snake', lizard: 'Lizard', turtle: 'Turtle' };

/** Diurnal species are dusk targets only, so picking one switches the map to Dusk. */
export function targetTime(species) {
  return species?.group === 'dusk' || species?.activity === 'diurnal' ? 'dusk' : 'night';
}

export function describe(species) {
  const kind = species.group === 'geckos' ? 'Gecko' : TAXON_TEXT[species.taxon] || GROUP_TEXT[species.group] || species.group;
  const bits = [kind];
  bits.push(targetTime(species) === 'dusk' ? 'dusk only' : 'night');
  if (species.threatened) bits.push('threatened, area level only');
  return bits.join(', ');
}

export function loadTargets(store = globalThis.localStorage) {
  try {
    const saved = JSON.parse(store?.getItem(KEY) || 'null');
    if (Array.isArray(saved) && saved.every((x) => typeof x === 'string')) return saved;
  } catch { /* fall back to the defaults */ }
  return [...DEFAULT_TARGETS];
}

export function saveTargets(ids, store = globalThis.localStorage) {
  try { store?.setItem(KEY, JSON.stringify(ids)); globalThis.dispatchEvent?.(new Event('hf-logs-changed')); } catch { /* private mode: keep in memory only */ }
}

/**
 * Rows for the picker. Each row counts the verified spots that hold the species
 * inside the current radius and toggles (time follows the species).
 * Returns { targets, all, none }: starred first, then species with spots, then the rest.
 */
export function pickerRows(species, spots, filter, starred = [], query = '') {
  const q = query.trim().toLowerCase();
  const star = new Set(starred);
  const rows = species
    .filter((s) => !q || s.commonName.toLowerCase().includes(q) || s.scientificName.toLowerCase().includes(q))
    .map((s) => ({
      species: s,
      starred: star.has(s.id),
      spots: candidates(spots, { ...filter, speciesId: s.id, time: targetTime(s) }).length,
      known: spots.some((p) => p.zones.some((z) => z.targets.some((t) => t.speciesId === s.id)))
    }));
  const byName = (a, b) => b.spots - a.spots || a.species.commonName.localeCompare(b.species.commonName);
  return {
    targets: rows.filter((r) => r.starred).sort(byName),
    all: rows.filter((r) => !r.starred && r.known).sort(byName),
    none: rows.filter((r) => !r.starred && !r.known).sort(byName)
  };
}
