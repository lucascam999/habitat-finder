// Day and night as two separate outings (Lucas, 26 Dec 2026: day herping on
// the same page as night). Day reptiles sit in the group with the id "dusk",
// from when they were only scored around sunset; it now covers the whole day.
// Day animals never count towards a night score, nor night animals towards a
// day score. Pure functions, no DOM. docs/research/scoring-model.md, "Day".
import { groupConditions, NIGHT_GROUPS } from './model.js';
import { daylight, nightInputs, resolveWindow } from './weather.js';

export const DAY_GROUP = 'dusk';
/** Hours assumed for day animals on a logged walk with no times: his walks are evenings. */
export const LOGGED_WINDOW = Object.freeze({ start: 'sunset-60', end: 'sunset+30' });
export const PART_GROUPS = Object.freeze({ day: [DAY_GROUP], night: NIGHT_GROUPS });
/** The outings a Day / Night / All choice covers. */
export const partsOf = (time) => (time === 'all' ? ['day', 'night'] : [time === 'day' ? 'day' : 'night']);
export const partOfGroup = (group) => (group === DAY_GROUP ? 'day' : 'night');

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * Weather inputs for a group's search window. A window with `best: 3` is a
 * whole day to choose from: the inputs are for its best 3 hours, so a hot day
 * is judged on its morning and a cool one on its middle. Hours over a safety
 * limit are chosen only when there is nothing else.
 */
export function groupInputs(om, date, gm, place) {
  const { best } = gm.window;
  if (!best) return nightInputs(om, date, gm.window, place);
  const light = daylight(om, date, place);
  const day = resolveWindow(gm.window, light.sunset, light.sunrise);
  const from = Math.ceil(day.start / 60);
  const to = Math.floor(day.end / 60);
  let top = null;
  for (let h = from; h + best <= Math.max(to, from + best); h++) {
    let inputs;
    try { inputs = nightInputs(om, date, { start: hhmm(h * 60), end: hhmm((h + best) * 60) }, place); } catch { continue; }
    const c = groupConditions(gm, inputs);
    const value = c.activity * c.detection - (c.vetoes.length ? 1 : 0);
    if (!top || value > top.value + 1e-9) top = { value, inputs };
  }
  if (!top) throw new Error(`no hourly data by day on ${date}`);
  return top.inputs;
}

/** The safety limits that zero an outing: day or night. */
export const partVetoes = (score, part) => (part === 'day' ? score.dayVetoes ?? score.groups[DAY_GROUP]?.conditions?.vetoes : score.vetoes) ?? [];

/** Chance of any species that passes `test`, on the better of the outings `time` covers. */
export function partChance(score, time, test = () => true, key = 'today') {
  return Math.max(0, ...partsOf(time).map((part) => 1 - PART_GROUPS[part].flatMap((g) => score.groups[g]?.species ?? []).filter((s) => test(s.speciesId)).reduce((m, s) => m * (1 - s[key]), 1)));
}

/** A copy of a score with only the groups a Day / Night / All choice covers. */
export const onlyParts = (score, time) => ({ ...score, groups: Object.fromEntries(Object.entries(score.groups).filter(([g]) => partsOf(time).includes(partOfGroup(g)))) });
