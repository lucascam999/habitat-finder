// How a spot's score shifts through the evening (Lucas, 24 Dec 2026): the
// night's score again for every half hour, with that half hour's weather and
// each species' usual time of night. Each point answers "what if the whole
// 2-hour search were like this moment", so it sits on the same scale as the
// score in the list. Pure functions, no DOM. docs/research/scoring-model.md,
// "Best times".
import { anyOf, findChance, groupConditions, guildModel, guildOf, NIGHT_GROUPS } from './model.js';
import { daylight, nightInputs, resolveWindow, timeIndex } from './weather.js';
import { partOfGroup } from './day.js';

export { clockText, spanText } from './clock-text.js';
import { clockFactor } from './night-clock.js';

export const STEP = 30; // minutes; the forecast is hourly, so finer would be false precision
/** A time counts as best while its score is at least this share of the peak (judgement call). */
export const NEAR_PEAK = 0.9;

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Sunset on a date in minutes after local midnight, null when the forecast lacks it. */
export function sunsetOf(om, date) {
  const iso = om.daily.sunset[timeIndex(om.daily.time, date)];
  return iso ? Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)) : null;
}

/**
 * Weather inputs for the half hour from `min`. Temperature, humidity and wind
 * are read between the hourly values; gusts, rain, storms and moon are the
 * hour's own.
 */
export function inputsAt(om, date, min, place) {
  const h = Math.floor(min / 60);
  const w = nightInputs(om, date, { start: hhmm(h * 60), end: hhmm((h + 1) * 60) }, place);
  const day = new Date(Date.parse(`${date}T00:00:00Z`) + h * 3600000).toISOString().slice(0, 13);
  const i = timeIndex(om.hourly.time, `${day}:00`);
  const f = (min + STEP / 2) / 60 - h;
  const between = (key) => {
    const [a, b] = [om.hourly[key][i], om.hourly[key][i + 1]];
    if (a === null || a === undefined) return null;
    return Math.round((b === null || b === undefined ? a : a + (b - a) * f) * 10) / 10;
  };
  const light = daylight(om, date, place);
  const dayPart = Math.round(((min + STEP / 2 - light.sunrise) / Math.max(1, light.sunset - light.sunrise)) * 100) / 100;
  const temp = between('temperature_2m');
  return { ...w, dayPart, tempWindow: temp, tempMax: temp, rhWindow: between('relative_humidity_2m'), windMax: between('wind_speed_10m') };
}

/**
 * A scored night as it would be at one moment.
 * @param {object} score   From scoreSpot() (species left out stay out).
 * @param {object} o { inputs, groupModels, clock(speciesId, groupId): number }
 * @returns {{ score: object, vetoes: object[], groupVetoes: object, active: Map<string, number> }}
 *   score ignores the safety limits; vetoes lists the ones crossed at that moment
 */
export function scoreAt(score, { inputs, groupModels, clock }) {
  const groups = {};
  const active = new Map();
  const groupVetoes = {};
  for (const [id, g] of Object.entries(score.groups)) {
    const gm = groupModels.get(id);
    const cond = groupConditions(gm, inputs);
    const guilds = new Map();
    const condFor = (speciesId) => {
      const guild = guildOf(gm, speciesId);
      if (!guild) return cond;
      if (!guilds.has(guild.id)) guilds.set(guild.id, groupConditions(guildModel(gm, guild), inputs));
      return guilds.get(guild.id);
    };
    const species = g.species.map((s) => {
      const c = condFor(s.speciesId);
      // Never above 1, so no hour beats the spot's best-day chance.
      const exposure = Math.min(1, s.season * c.activity * c.detection * clock(s.speciesId, id));
      active.set(s.speciesId, Math.max(active.get(s.speciesId) ?? 0, exposure));
      return { ...s, today: findChance(s.presence, s.p2, exposure, score.hours) };
    });
    groupVetoes[id] = cond.vetoes;
    groups[id] = { ...g, species, today: anyOf(species.map((s) => s.today)), expected: species.reduce((a, s) => a + s.today, 0) };
  }
  const ids = NIGHT_GROUPS.filter((id) => groups[id]);
  const night = ids.flatMap((id) => groups[id].species);
  const vetoes = [...new Map((ids.length ? ids : Object.keys(groups)).flatMap((id) => groupVetoes[id]).map((v) => [v.id, v])).values()];
  return { score: { ...score, groups, vetoes: [], dayVetoes: [], today: anyOf(night.map((s) => s.today)), expected: night.reduce((a, s) => a + s.today, 0) }, vetoes, groupVetoes, active };
}

/** Night animals are charted from this long before sunset, day animals to this long after it (minutes). */
const NIGHT_FROM = -60;
const DAY_TO = 30;
const NIGHT_END = 25 * 60;

/**
 * The day in half hours: day animals from sunrise to half an hour after
 * sunset, night animals from an hour before sunset to 1am. Each point holds
 * only the groups out at that hour, so the two never lend each other a score.
 * @param {('day'|'night')[]} o.parts
 * @returns {{ sunrise: number, sunset: number, points: {min: number, inputs: object, score: object, vetoes: object[], groupVetoes: object, active: Map}[] } | null}
 */
export function evening(score, { om, date, place, groupModels, profiles, parts = ['night'] }) {
  if (sunsetOf(om, date) === null) return null;
  const { sunrise, sunset } = daylight(om, date, place);
  const floor = (m) => Math.floor(m / STEP) * STEP;
  const has = (part) => parts.includes(part) && Object.keys(score.groups).some((id) => partOfGroup(id) === part);
  const hours = { day: [floor(sunrise), sunset + DAY_TO], night: [floor(sunset + NIGHT_FROM), NIGHT_END] };
  const on = parts.filter(has);
  if (!on.length) return null;
  const from = Math.min(...on.map((p) => hours[p][0]));
  const to = Math.max(...on.map((p) => hours[p][1]));
  const wins = new Map([...groupModels].map(([id, gm]) => [id, resolveWindow(gm.window, sunset, sunrise)]));
  // Day animals carry their time of day in the group's own curve (dayPart).
  const points = [];
  for (let min = from; min < to; min += STEP) {
    const mid = min + STEP / 2;
    const out = on.filter((p) => mid >= hours[p][0] && mid <= hours[p][1]);
    if (!out.length) continue;
    const groups = Object.fromEntries(Object.entries(score.groups).filter(([id]) => out.includes(partOfGroup(id))));
    const clock = (id, group) => (partOfGroup(group) === 'day' ? 1 : clockFactor(profiles.get(id), mid, sunset, wins.get(group)));
    try {
      const inputs = inputsAt(om, date, min, place);
      if (inputs.tempWindow === null) continue; // a gap in the forecast is left out, not guessed
      points.push({ min, inputs, ...scoreAt({ ...score, groups }, { inputs, groupModels, clock }) });
    } catch { /* past the end of the forecast */ }
  }
  return points.length > 2 ? { sunrise, sunset, points } : null;
}

/** Runs of neighbouring points that pass `test`, as { from, to } in minutes. */
export function runs(points, test) {
  const out = [];
  for (const p of points) {
    if (!test(p)) continue;
    const last = out.at(-1);
    if (last && last.to === p.min) last.to = p.min + STEP;
    else out.push({ from: p.min, to: p.min + STEP });
  }
  return out;
}

/**
 * The best stretch: the run around the peak that stays near it. Points are
 * { min, value }. Null when nothing is above 0; `flat` when the whole evening
 * is near the peak. `floor` is the value with nothing active (a site score
 * keeps its place part whatever the hour), so nearness is judged above it.
 */
export function bestStretch(points, floor = 0) {
  const top = points.reduce((a, p) => (p.value > (a?.value ?? 0) ? p : a), null);
  if (!top) return null;
  const run = runs(points, (p) => p.value > 0 && p.value - floor >= (top.value - floor) * NEAR_PEAK - 1e-9).find((r) => top.min >= r.from && top.min < r.to);
  return { ...run, peak: top, flat: run.from === points[0].min && run.to === points.at(-1).min + STEP };
}
