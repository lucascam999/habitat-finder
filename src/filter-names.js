// The one place that puts the filters that are on into words, so the map and
// the cards say the same thing (Lucas, 29 Dec 2026).
import { FILTER_KINDS } from './animals.js';

export const MODE_TEXT = { all: 'walks and cruises', walk: 'walk', cruise: 'road cruise' };
export const TIME_TEXT = { day: 'day', night: 'night', all: 'day and night' };
export const EFFORT_TEXT = { easy: 'easy', any: 'any difficulty', hard: 'hard' };

/**
 * Which animals the scores are for: "unseen target snakes". Empty when it is
 * every animal. With `targetsInUse` (the targets found within the search and
 * ticked), Targets only says how many: "target species (4 of 6)".
 */
export function animalsText(f) {
  const kind = FILTER_KINDS.find((k) => k.id === f.group);
  const only = [f.unseen && 'unseen', f.targetsOnly && 'target'].filter(Boolean);
  const text = kind || only.length ? [...only, kind ? kind.label.toLowerCase() : 'species'].join(' ') : '';
  const n = f.targetsOnly && Number.isFinite(f.targetsInUse) ? ` (${f.targetsInUse}${Number.isFinite(f.targetsAll) && f.targetsAll !== f.targetsInUse ? ` of ${f.targetsAll}` : ''})` : '';
  return text + n;
}

/** Every filter that is on, in one line. `species` is the one picked with Target, if any. */
export function filtersText(f, species = null) {
  const show = f.savedOnly ? 'saved' : `top ${f.top}`;
  const rest = [f.newOnly && 'new spots', animalsText(f), MODE_TEXT[f.mode], !species && TIME_TEXT[f.time], EFFORT_TEXT[f.effort]].filter(Boolean).join(', ');
  if (species) return `${species.commonName} ${f.time === 'day' ? 'today' : 'tonight'}: ${show}, ${rest}`;
  return `${show[0].toUpperCase()}${show.slice(1)}: ${rest}`;
}
