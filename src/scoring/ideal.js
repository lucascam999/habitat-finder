// Today's weather beside the ideal, for a kind of animal at a scored spot
// (Lucas, 27 Dec 2026). Read off the same curves and values as the score on
// screen, so the two can never disagree. Pure functions, no DOM.
import { PART_GROUPS } from './day.js';

const GOOD = 0.9; // within a tenth of the best counts as ideal, as in the night review (walk-fit.js)
const SKIP = new Set(['dayPart']); // the best hours are already the ones scored
const ORDER = ['tempWindow', 'dayMax', 'rain72', 'rain24', 'rain240', 'rainDuring', 'rhWindow', 'windMax', 'cloudWindow', 'cloudDay', 'meanMin10', 'moonlight'];
/** Only worth a line when it is holding the animal back. */
const QUIET = new Set(['meanMin10', 'moonlight']);

/** Where a curve is within a tenth of its best: [from, to], null at an end that stays good. */
export function idealRange(points) {
  const floor = GOOD * Math.max(...points.map((p) => p[1]));
  const cross = ([x0, y0], [x1, y1]) => x0 + ((floor - y0) * (x1 - x0)) / (y1 - y0);
  const first = points.findIndex((p) => p[1] >= floor);
  const last = points.findLastIndex((p) => p[1] >= floor);
  return [first === 0 ? null : cross(points[first - 1], points[first]), last === points.length - 1 ? null : cross(points[last], points[last + 1])];
}

const LABEL = { tempWindow: 'Temperature', dayMax: 'Hottest today', rain72: 'Rain, last 3 days', rain24: 'Rain, last day', rain240: 'Rain, last 10 days', rainDuring: 'Rain while out', rhWindow: 'Humidity', windMax: 'Wind', cloudWindow: 'Cloud', cloudDay: 'Cloud today', meanMin10: 'Nights lately', moonlight: 'Moonlight' };
const unitOf = (input) => ({ tempWindow: '\u00b0C', dayMax: '\u00b0C', meanMin10: '\u00b0C', rain72: ' mm', rain24: ' mm', rain240: ' mm', windMax: ' km/h' }[input] ?? '%');
const shownOf = (input, v) => Math.round(input === 'moonlight' ? v * 100 : v);

/** One condition in words, or null when it is not worth a line. */
export function idealRow(f) {
  if (f.missing || !f.points || SKIP.has(f.input) || !LABEL[f.input]) return null;
  const [from, to] = idealRange(f.points);
  if (from === null && to === null) return null; // hardly matters to this animal
  const row = { input: f.input, label: LABEL[f.input] };
  if (f.input === 'rainDuring') {
    const ok = to === null || f.value <= to;
    // Rain that would have to be heavy to matter is only mentioned when it is.
    if (ok && to >= 2.5) return null;
    const now = f.value < 0.05 ? 'none' : f.value < 0.5 ? 'hardly any' : f.value < 2.5 ? 'light' : f.value < 10 ? 'steady' : 'heavy';
    return { ...row, now, ideal: to < 2.5 ? 'little or none' : 'not heavy', ok };
  }
  // Judged on the numbers as shown, so 25 beside "25 to 30" is never marked down.
  const [v, a, b] = [f.value, from, to].map((x) => (x === null ? null : shownOf(f.input, x)));
  const unit = unitOf(f.input);
  const ok = (a === null || v >= a) && (b === null || v <= b);
  if (ok && QUIET.has(f.input)) return null;
  return { ...row, now: `${v}${unit}`, ideal: a === null ? `up to ${b}${unit}` : b === null ? `${a}${unit} or more` : a === b ? `${a}${unit}` : `${a} to ${b}${unit}`, ok };
}

/**
 * The conditions of the animals that count most among those passing `test`:
 * their own curves where they have some, else their group's.
 * @returns {{ rows: object[], fit: number, window: object|null } | null}  fit 1 = perfect weather
 */
export function idealFor(score, part, test, bestOf = () => null) {
  const sets = new Map(); // conditions -> { weight, window, key }
  for (const id of PART_GROUPS[part]) {
    const g = score.groups[id];
    for (const s of g?.species ?? []) {
      if (!test(s.speciesId)) continue;
      const cond = g.guilds?.[s.guild]?.conditions ?? g.conditions;
      if (!cond) continue;
      const x = sets.get(cond) ?? { weight: 0, window: g.window, key: g.guilds?.[s.guild]?.conditions ? `${g.id}/${s.guild}` : g.id };
      x.weight += s.bestDay;
      sets.set(cond, x);
    }
  }
  const [top] = [...sets].sort((a, b) => b[1].weight - a[1].weight);
  if (!top) return null;
  const [cond, { window, key }] = top;
  const rows = cond.factors.map(idealRow).filter(Boolean).sort((a, b) => ORDER.indexOf(a.input) - ORDER.indexOf(b.input));
  // Against the best weather it really gets: the region's best real nights for
  // these conditions (Lucas, 29 Dec 2026), so a near-best night reads near 100%.
  // Before a region is fitted, every curve at its peak at once.
  const best = bestOf(key) ?? cond.factors.reduce((m, f) => m * (f.missing || !f.points ? 1 : Math.max(...f.points.map((p) => p[1]))), 1);
  return { rows, fit: Math.min(1, (cond.activity * cond.detection) / best), window, key };
}
