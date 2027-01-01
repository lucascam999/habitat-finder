// The one place that puts the filters that are on into words, so the map and
// the cards say the same thing (Lucas, 29 Dec 2026).
import { FILTER_KINDS } from './animals.js';

export const MODE_TEXT = { all: 'walks and cruises', walk: 'walks only', cruise: 'road cruises only' };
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

/**
 * What the map shows, in one line: "Top 10 tonight within 30 km". A filter is
 * named only when it is on. `species` is the one picked with Target, if any.
 */
export function filtersText(f, species = null) {
  const when = { day: 'today', all: 'today and tonight' }[f.time] ?? 'tonight';
  const show = f.savedOnly ? `saved spots ${when}` : `top ${f.top} ${when}${f.radiusKm ? ` within ${f.radiusKm} km` : ''}`;
  const rest = [f.late && f.time === 'night' && 'late night', f.newOnly && 'new spots', animalsText(f), f.mode !== 'all' && MODE_TEXT[f.mode], f.effort !== 'any' && EFFORT_TEXT[f.effort]].filter(Boolean).join(', ');
  if (species) return [`${species.commonName}: ${show}`, rest].filter(Boolean).join(', ');
  return `${show[0].toUpperCase()}${show.slice(1)}${rest ? `: ${rest}` : ''}`;
}
