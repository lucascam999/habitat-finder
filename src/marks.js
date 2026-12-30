// Small marks left of a name (Lucas, 22 Dec): a green star on saved spots
// and a target symbol on target species, wherever they appear in a list.
// Colours come from the theme variables (see .mk-* in styles.css).
import { loadSaved } from './saved.js';
import { loadTargets } from './targets.js';

const TARGET_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="3.4"/><circle cx="8" cy="8" r="0.9" class="dot"/></svg>';

/** Target symbol as an element (also used inside buttons). */
export function targetIcon() {
  const i = document.createElement('i');
  i.className = 'mk-target-ic';
  i.innerHTML = TARGET_SVG;
  return i;
}

/** Green star when this spot is saved, else null. */
export function savedMark(spotId, saved = loadSaved()) {
  if (!saved.includes(spotId)) return null;
  const s = document.createElement('span');
  s.className = 'mk mk-saved';
  s.title = 'Saved spot';
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'Saved');
  s.textContent = '\u2605';
  return s;
}

/** Target symbol when this species is a target, else null. */
export function targetMark(speciesId, targets = loadTargets()) {
  if (!targets.includes(speciesId)) return null;
  const s = document.createElement('span');
  s.className = 'mk mk-target';
  s.title = 'Target species';
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'Target');
  s.append(targetIcon());
  return s;
}

/**
 * A white tick in a blue bubble for a species you have seen (Lucas, 31 Dec
 * 2026), the size of a conservation tag. One only heard keeps the word.
 */
export function foundMark({ seen }) {
  const s = document.createElement('span');
  if (!seen) {
    s.className = 'in-heard';
    s.textContent = 'Heard';
    return s;
  }
  s.className = 'mk-seen';
  s.title = 'Seen';
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'Seen');
  s.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.6 8.5l3 3 5.8-6.4"/></svg>';
  return s;
}

let speciesAt = new Map();
/** @param {Map<string, number>} counts  spot id to how many species its page lists (scripts/records/areas.mjs) */
export const setSpeciesCounts = (counts) => { speciesAt = counts ?? new Map(); };
/** How many species could be at a spot, or null when it isn't known. */
export const speciesCountAt = (spotId) => speciesAt.get(spotId) ?? null;
/** "54 species", or null. */
export const speciesWords = (spotId) => (speciesAt.has(spotId) ? `${speciesAt.get(spotId)} species` : null);

// The suburb, small and grey under a spot's name, with the distance when known
// (Lucas, 26 Dec: keep the suburb in view, out of the bold name), and how many
// species could be there (Lucas, 30 Dec 2026).
export function placeKm(spot, km) {
  const s = document.createElement('small');
  s.className = 'q-km q-place';
  s.append([spot.suburb, km != null ? `${km} km` : null].filter(Boolean).join(', '));
  const words = speciesWords(spot.id);
  if (words) {
    // Wraps as one piece beside a long score.
    const n = document.createElement('span');
    n.className = 'q-sp';
    n.textContent = words;
    s.append(s.textContent ? ', ' : '', n);
  }
  return s;
}
