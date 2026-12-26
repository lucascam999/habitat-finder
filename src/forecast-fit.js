// The night's forecast against each species' ideal, for Today and Plan
// (Lucas, 24 Dec 2026): the same chart as the night review, with the crosshair
// at the forecast.
import { nightFit } from './walk-fit.js';
import { matrixNodes, viewRows } from './walk-matrix.js';
import { speciesLink } from './species-link.js';

/** Sighting records per species summed over the spots' own counts. */
export function recordCounts(localRecords = []) {
  const out = new Map();
  for (const r of localRecords) for (const s of r.species) out.set(s.id, (out.get(s.id) ?? 0) + s.allTime);
  return out;
}

/** Species with any chance at these scored spots, for the groups being chased. */
export function chartSpecies(scores, groups) {
  return [...new Set(scores.flatMap((s) => groups.flatMap((g) => (s.groups[g]?.species ?? []).filter((x) => x.bestDay > 0).map((x) => x.speciesId))))];
}

/**
 * @param {object} o { ids, wx: { night, dusk }, place, when, part: 'day'|'night', start, seen: Set, hours: { day, night }, speciesById, groupModels, targets: string[], common, state, mark }
 * @returns {Node|null}  null when there is no forecast or nothing to show
 */
export function forecastCard({ ids, wx, place, when, part, start, seen, hours, speciesById, groupModels, targets, common, state, mark }) {
  if (!wx) return null;
  const name = (id) => speciesById.get(id)?.commonName ?? id;
  const { rows } = nightFit(ids, { groupOf: (id) => speciesById.get(id)?.group, groupModels, wx, targets: new Set(targets) });
  if (!rows.length) return null;
  const kind = (id) => speciesById.get(id)?.taxon;
  // Named for the page's own filter, whichever bubble is on.
  const [top] = start === 'one' ? rows.filter((r) => r.id === state.focus) : viewRows(rows, start, { part, common, kind, seen });
  if (!top) return null;
  const card = document.createElement('details');
  card.className = 'card wm-day';
  card.dataset.forecastFit = '';
  card.open = state.open ?? false;
  card.addEventListener('toggle', () => { state.open = card.open; });
  const head = document.createElement('summary');
  const title = document.createElement('b');
  title.textContent = 'How close to ideal weather';
  const line = document.createElement('span');
  line.className = 'meta';
  line.append(...(top.fit > 0 ? [`Closest ${when}: `, speciesLink(top.id, name(top.id)), `, ${Math.round(top.fit * 100)}% of its ideal`] : [`Gusts are over the safety limit ${when}`]));
  head.append(title, line);
  const note = document.createElement('p');
  note.className = 'meta';
  note.textContent = `Forecast for ${place}, ${hours[part]}. Weather only, so a close match can still be a slim chance. The ideals are estimates.`;
  card.append(head, matrixNodes(rows, name, { start, part, common, kind, seen, state, mark, words: { had: 'Forecast', lines: 'the forecast', x: { day: `Temperature, ${hours.day}`, night: `Temperature, ${hours.night}` } } }), note);
  return card;
}
