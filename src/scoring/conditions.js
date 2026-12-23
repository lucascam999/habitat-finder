// Conditions chart for Intel (Lucas picked option C, 21 Dec: a temperature x
// rain matrix plus one strip per condition). Everything here reads the same
// curves the scores use (data/scoring-model.json), so the chart can never
// disagree with the app's numbers.
import { curve, guildOf, guildModel } from './model.js';

export const TEMP = { input: 'tempWindow', min: 10, max: 30, unit: 'C', label: 'Temperature 8 to 11pm' };
export const RAIN72 = { input: 'rain72', min: 0, max: 40, unit: 'mm', label: 'Rain in the last 3 days' };
export const RAIN24 = { input: 'rain24', min: 0, max: 20, unit: 'mm', label: 'Rain in the last 24 hours' };
export const HUMIDITY = { input: 'rhWindow', min: 40, max: 100, unit: '%', label: 'Humidity' };
export const WIND = { input: 'windMax', min: 0, max: 50, unit: 'km/h', label: 'Wind' };

/**
 * The curves that score one species: its own (guild) curves where the
 * evidence gave it some, else its group's.
 * @returns {{model: object, guild: object|null, factor: (input: string) => object|null, own: (input: string) => boolean, gustVeto: number|null}}
 */
export function speciesConditions(groupModel, speciesId) {
  const guild = guildOf(groupModel, speciesId);
  const model = guild ? guildModel(groupModel, guild) : groupModel;
  const ownInputs = new Set((guild?.factors || []).map((f) => f.input));
  return {
    model,
    guild,
    factor: (input) => model.factors.find((f) => f.input === input) ?? null,
    own: (input) => ownInputs.has(input),
    gustVeto: model.vetoes.find((v) => v.input === 'gustMax')?.above ?? null
  };
}

/** The rain axis: the species' own rain curve first, then 3-day rain, then 24-hour rain, else 3-day rain with no effect. */
export function rainAxis(cond) {
  if (cond.own('rain24') && !cond.own('rain72')) return RAIN24;
  if (cond.factor('rain72')) return RAIN72;
  if (cond.factor('rain24')) return RAIN24;
  return RAIN72;
}

const value = (f, x) => (f ? curve(f.points, x) ?? 1 : 1);
const steps = (axis, n) => Array.from({ length: n }, (_, i) => axis.min + ((axis.max - axis.min) * i) / (n - 1));

/**
 * Temperature x rain grid, each cell the product of the two curves, scaled so
 * the best cell is 1. rows run from the most rain (top) to none (bottom).
 */
export function matrix(cond, { cols = 21, rows = 17 } = {}) {
  const rain = rainAxis(cond);
  const ft = cond.factor(TEMP.input);
  const fr = cond.factor(rain.input);
  const temps = steps(TEMP, cols);
  const rains = steps(rain, rows).reverse();
  const raw = rains.map((r) => temps.map((t) => value(ft, t) * value(fr, r)));
  const top = Math.max(...raw.flat()) || 1;
  const cells = raw.map((row) => row.map((v) => v / top));
  let best = { row: 0, col: 0, v: -1 };
  // Among cells that tie for the top value: the least rain, then the coolest.
  cells.forEach((row, i) => row.forEach((v, j) => { if (v > best.v + 1e-9 || (Math.abs(v - best.v) < 1e-9 && i > best.row)) best = { row: i, col: j, v }; }));
  // The same value for any temperature and rain, held at the edges of the chart.
  const clamp = (axis, x) => Math.max(axis.min, Math.min(axis.max, x));
  const at = (t, r) => Math.min(1, (value(ft, clamp(TEMP, t)) * value(fr, clamp(rain, r))) / top);
  return { temps, rains, cells, rain, at, best: { temp: temps[best.col], rain: rains[best.row], row: best.row, col: best.col } };
}

/** The strips to show: temperature, every rain curve that applies, humidity, wind. */
export function stripAxes(cond) {
  const rains = [RAIN72, RAIN24].filter((a) => cond.factor(a.input));
  return [TEMP, ...(rains.length ? rains : [RAIN72]), HUMIDITY, WIND];
}

/** One condition on its own: [x, value 0 to 1] samples. Wind is 0 past the gust veto. */
export function strip(cond, axis, n = 26) {
  const f = cond.factor(axis.input);
  const xs = steps(axis, n);
  const vals = xs.map((x) => value(f, x));
  const top = Math.max(...vals) || 1;
  return xs.map((x, i) => {
    const vetoed = axis === WIND && cond.gustVeto !== null && x > cond.gustVeto;
    return [x, vetoed ? 0 : vals[i] / top];
  });
}

/** A colour between the go-bar colours for a value 0 to 1 (only theme variables). */
export function shade(v) {
  const x = Math.max(0, Math.min(1, v));
  if (x <= 0.5) return `color-mix(in oklab, var(--go-bar-2) ${Math.round(x * 200)}%, var(--go-bar-0))`;
  return `color-mix(in oklab, var(--go-bar-4) ${Math.round((x - 0.5) * 200)}%, var(--go-bar-2))`;
}
