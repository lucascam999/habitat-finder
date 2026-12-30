// Conditions chart for Intel (Lucas picked option C, 21 Dec: a temperature x
// rain matrix plus one strip per condition). Everything here reads the same
// curves the scores use (data/scoring-model.json), so the chart can never
// disagree with the app's numbers.
import { curve, guildOf, guildModel } from './model.js';

export const TEMP = { input: 'tempWindow', min: 10, max: 30, unit: 'C', label: 'Temperature 8 to 11pm' };
export const RAIN72 = { input: 'rain72', min: 0, max: 40, unit: 'mm', label: 'Rain in the last 3 days' };
export const RAIN24 = { input: 'rain24', min: 0, max: 20, unit: 'mm', label: 'Rain in the last 24 hours' };
export const RAIN240 = { input: 'rain240', min: 0, max: 80, unit: 'mm', label: 'Rain in the last 10 days' };
export const HUMIDITY = { input: 'rhWindow', min: 40, max: 100, unit: '%', label: 'Humidity' };
export const WIND = { input: 'windMax', min: 0, max: 50, unit: 'km/h', label: 'Wind' };
/** By day it gets hotter, and some lizards are best past 30 degrees. */
export const TEMP_DAY = { ...TEMP, max: 40, label: 'Temperature, best hours by day' };
export const CLOUD = { input: 'cloudWindow', min: 0, max: 100, unit: '%', label: 'Cloud' };
export const DAY_MAX = { input: 'dayMax', min: 15, max: 40, unit: 'C', label: 'Hottest the day got' };
export const RAIN_NOW = { input: 'rainDuring', min: 0, max: 5, unit: 'mm', label: 'Rain falling' };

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

/** Where a mark sits on an axis: 0 at the left or the bottom, 1 at the right or the top. */
export function along(axis, x, up = false) {
  const t = (Math.max(axis.min, Math.min(axis.max, x)) - axis.min) / (axis.max - axis.min);
  return up && axis.flip ? 1 - t : t;
}

/**
 * Grid of any two conditions, temperature x rain unless told otherwise, each
 * cell the product of the two curves, scaled so the best cell is 1. The first
 * row is the top: the most of `up`, or the least where it is flipped.
 */
export function matrix(cond, { across = TEMP, up = rainAxis(cond), cols = 21, rows = 17 } = {}) {
  const fx = cond.factor(across.input);
  const fy = cond.factor(up.input);
  const xs = steps(across, cols);
  const ys = up.flip ? steps(up, rows) : steps(up, rows).reverse();
  const raw = ys.map((y) => xs.map((x) => value(fx, x) * value(fy, y)));
  const top = Math.max(...raw.flat()) || 1;
  const cells = raw.map((row) => row.map((v) => v / top));
  // Among cells that tie for the best: the least of what runs up the side, then of what runs across.
  let best = null;
  cells.forEach((row, i) => row.forEach((v, j) => {
    if (!best || v > best.v + 1e-9 || (Math.abs(v - best.v) < 1e-9 && ys[i] < best.y)) best = { x: xs[j], y: ys[i], v };
  }));
  // The same value for any weather, held at the edges of the chart.
  const clamp = (axis, x) => Math.max(axis.min, Math.min(axis.max, x));
  const at = (wx) => Math.min(1, (value(fx, clamp(across, wx[across.input])) * value(fy, clamp(up, wx[up.input]))) / top);
  return { across, up, xs, ys, cells, at, best };
}

/** The strips to show: temperature, every rain curve that applies, the species' own day heat or rain-while-out curve, humidity, wind. */
export function stripAxes(cond) {
  const rains = [RAIN72, RAIN24, RAIN240].filter((a) => cond.factor(a.input));
  // A species' own curve for the day's heat or rain while out (Diamond Python)
  // is not on the matrix, so it gets a strip, or it would look like its group.
  const own = [DAY_MAX, RAIN_NOW].filter((a) => cond.own(a.input));
  return [TEMP, ...(rains.length ? rains : [RAIN72]), ...own, HUMIDITY, WIND];
}

/** How much of the best a condition can cost: 0 = it makes no difference. */
export const effect = (cond, axis) => 1 - Math.min(...strip(cond, axis, 41).map(([, v]) => v));

// The chart of ideal weather: temperature across, and up the side whatever else
// matters most to that kind of animal (Lucas, 27 Dec 2026). Best is always up:
// `flip` puts the low end at the top. Reasons: docs/research/scoring-model.md,
// "Ideal weather chart".
const CALM = { ...WIND, max: 30, flip: true };
const SUN = { ...CLOUD, flip: true };
const DRY = { ...RAIN_NOW, max: 2, flip: true }; // most of the drop is over by 2 mm an hour
const MATTERS = 0.1;
/** What a kind of animal goes by besides temperature. */
export const GROUP_AXIS = Object.freeze({ frogs: RAIN72, snakes: DRY, geckos: CALM, dusk: SUN });
/** One species: its own evidence first, then its kind's. */
export function speciesAxis(cond, group) {
  if (group === 'frogs') return RAIN72;
  if (group === 'dusk') return effect(cond, SUN) >= MATTERS ? SUN : CALM;
  return [HUMIDITY, DAY_MAX, RAIN72, CALM].find((a) => cond.own(a.input) && effect(cond, a) >= MATTERS) ?? GROUP_AXIS[group] ?? RAIN72;
}
/** Several species: frogs decide if there are any, as rain moves them most, else the commonest kind. */
export function sharedAxis(rows) {
  const n = {};
  for (const r of rows) n[r.group] = (n[r.group] ?? 0) + 1;
  const [group] = n.frogs ? ['frogs'] : Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b));
  return GROUP_AXIS[group] ?? RAIN72;
}

/** One condition on its own: [x, value 0 to 1] samples. Wind is 0 past the gust veto. */
export function strip(cond, axis, n = 26) {
  const f = cond.factor(axis.input);
  const xs = steps(axis, n);
  const vals = xs.map((x) => value(f, x));
  const top = Math.max(...vals) || 1;
  return xs.map((x, i) => {
    const vetoed = axis.input === WIND.input && cond.gustVeto !== null && x > cond.gustVeto;
    return [x, vetoed ? 0 : vals[i] / top];
  });
}

/** A colour between the go-bar colours for a value 0 to 1 (only theme variables). */
export function shade(v) {
  const x = Math.max(0, Math.min(1, v));
  if (x <= 0.5) return `color-mix(in oklab, var(--go-bar-2) ${Math.round(x * 200)}%, var(--go-bar-0))`;
  return `color-mix(in oklab, var(--go-bar-4) ${Math.round((x - 0.5) * 200)}%, var(--go-bar-2))`;
}

// ---- Any condition on either side of a species' chart (Lucas, 31 Dec 2026) ----
const pct = (x) => `${Math.round(x)}%`;
const mm = (x) => `${Math.round(x)} mm`;
const deg = (x) => `${Math.round(x)}\u00b0`;
const kmh = (x) => `${Math.round(x)} km/h`;
const DAY_WORDS = [[0.02, 'sunrise'], [0.2, 'early morning'], [0.35, 'mid-morning'], [0.45, 'late morning'], [0.55, 'the middle of the day'], [0.7, 'early afternoon'], [0.85, 'mid-afternoon'], [0.98, 'late afternoon'], [Infinity, 'sunset']];
/** name: in the lists. say: one value beside the name. full: one value on its own. ends: the two ends of the axis. */
const CHOICES = [
  { axis: TEMP, name: 'Temperature', say: deg, full: deg },
  { axis: { ...DAY_MAX }, name: 'Hottest that day', say: deg, full: (x) => `a ${deg(x)} day` },
  { axis: { input: 'meanMin10', min: 0, max: 20, unit: 'C', label: 'Average night low, last 10 days' }, name: 'Nights, last 10 days', say: deg, full: (x) => `nights lately down to ${deg(x)}` },
  { axis: RAIN72, name: 'Rain, last 3 days', say: mm, full: (x) => `${mm(x)} of rain in 3 days` },
  { axis: RAIN24, name: 'Rain, last 24 hours', say: mm, full: (x) => `${mm(x)} of rain in 24 hours` },
  { axis: RAIN240, name: 'Rain, last 10 days', say: mm, full: (x) => `${mm(x)} of rain in 10 days` },
  { axis: { ...RAIN_NOW, flip: true }, name: 'Rain while out', say: (x) => (x < 0.05 ? 'no rain' : `${Math.round(x * 10) / 10} mm an hour`), full: (x) => (x < 0.05 ? 'no rain while out' : `${Math.round(x * 10) / 10} mm of rain an hour`), ends: ['Dry', null] },
  { axis: HUMIDITY, name: 'Humidity', say: pct, full: (x) => `${pct(x)} humidity` },
  { axis: CALM, name: 'Wind', say: kmh, full: (x) => (x < 0.5 ? 'no wind' : `${kmh(x)} wind`), ends: ['Calm', null] },
  { axis: SUN, name: 'Cloud', say: pct, full: (x) => (x < 0.5 ? 'no cloud' : `${pct(x)} cloud`), ends: ['Clear', 'Cloudy'] },
  { axis: { input: 'moonlight', min: 0, max: 1, unit: '%', label: 'Moonlight', flip: true }, name: 'Moonlight', say: (x) => pct(x * 100), full: (x) => (x < 0.005 ? 'no moonlight' : `${pct(x * 100)} moonlight`), ends: ['Dark', 'Full moon'] },
  { axis: { input: 'dayPart', min: 0, max: 1, unit: '', label: 'Time of day' }, name: 'Time of day', say: (x) => DAY_WORDS.find(([to]) => x <= to)[1], full: (x) => DAY_WORDS.find(([to]) => x <= to)[1], ends: ['Sunrise', 'Sunset'] }
];
/** Offered even with no curve, so the page can say nothing is known. The rest show only where they count. */
const ALWAYS = new Set(['tempWindow', 'dayMax', 'rain72', 'rhWindow', 'windMax', 'cloudWindow', 'rainDuring', 'moonlight']);
const NIGHT_ONLY = new Set(['moonlight', 'dayMax']);
const FLAT = 0.03;
/** How far a condition alone can pull the chance down: our own cut-offs. */
export const sizeOf = (e) => (e >= 0.5 ? 'big' : e >= 0.2 ? 'medium' : 'small');

/**
 * Every condition that can go on this species' chart, the strongest first.
 * known: 'curve' = it changes the chance, 'flat' = looked for and no
 * difference found, 'none' = no good evidence either way.
 * @returns {{ axis: object, name: string, say: Function, full: Function, ends: string[], known: string, effect: number }[]}
 */
export function chartChoices(cond, group) {
  const day = group === 'dusk';
  const out = [];
  for (const c of CHOICES) {
    const f = cond.factor(c.axis.input);
    if (!f && (!ALWAYS.has(c.axis.input) || (day && NIGHT_ONLY.has(c.axis.input)))) continue;
    let axis = c.axis;
    if (axis === TEMP && day) axis = TEMP_DAY;
    // Only downpours hold frogs back, so the axis has to reach them.
    if (axis.input === RAIN_NOW.input && f) axis = { ...axis, max: Math.max(2, f.points.at(-1)[0]) };
    const e = effect(cond, axis);
    const ends = [0, 1].map((i) => c.ends?.[i] ?? c.say(i ? axis.max : axis.min));
    out.push({ ...c, axis, ends, known: !f ? 'none' : e < FLAT ? 'flat' : 'curve', effect: f ? e : 0 });
  }
  return out.sort((a, b) => b.effect - a.effect); // equals keep the order above
}

/** What a species' chart opens on: temperature, and what matters most to it besides. */
export function defaultPair(cond, group) {
  const up = group === 'frogs' ? rainAxis(cond) : speciesAxis(cond, group);
  return { across: TEMP.input, up: up.input };
}

/** One condition in a sentence or two: where it is best, and what the worst of it costs. */
export function choiceText(cond, { axis, say, known }) {
  if (known === 'none') return 'Not enough evidence either way for this animal. It counts for nothing in the scores, and the chart does not change in that direction.';
  if (known === 'flat') return 'Looked for, and no difference found, so the chart does not change in that direction.';
  const pts = strip(cond, axis, 81);
  const top = pts.findIndex(([, v]) => v > 1 - 1e-6);
  let [a, b] = [top, top];
  while (a > 0 && pts[a - 1][1] >= 0.9) a--;
  while (b < pts.length - 1 && pts[b + 1][1] >= 0.9) b++;
  const [from, to] = [say(pts[a][0]), say(pts[b][0])];
  const time = axis.input === 'dayPart';
  // Dry is what counts, not a tenth of a millimetre; and one that is nearly as good all along is best at its peak.
  const dry = axis.input === RAIN_NOW.input && pts[b][0] <= 0.2;
  const best = dry || from === to || (a === 0 && b === pts.length - 1) ? `Best at ${say(pts[top][0])}`
    : a === 0 && !time ? `Best up to ${to}` : b === pts.length - 1 && !time ? `Best at ${from} or more` : `Best from ${from} to ${to}`;
  const low = pts.reduce((m, p) => (p[1] < m[1] - 1e-9 ? p : m));
  return `${best.replace('at no rain', 'with no rain')}. Falls to about ${Math.max(1, Math.round(low[1] * 100))}% of that at ${say(low[0]).replace('no rain', '0 mm')}.`;
}

/** Whose curve it is and how sure it is. */
export function choiceBasis(cond, { axis, known }, kind) {
  const f = cond.factor(axis.input);
  if (known === 'none' || !f) return null;
  const unsure = f.judgementCall;
  if (cond.own(axis.input)) {
    if (cond.guild.species.length === 1) return unsure ? 'Our estimate for this species, from limited evidence.' : 'From records of this species.';
    return `${unsure ? 'Our estimate, shared' : 'From records, shared'} by the ${cond.guild.label.toLowerCase()}.`;
  }
  return `${unsure ? 'Our estimate for' : 'From records of'} ${kind}s in general, not this species.`;
}
