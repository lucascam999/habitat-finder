// How a spot's score shifts through the evening (Lucas, 24 Dec 2026): the
// night's score again for every half hour, with that half hour's weather and
// each species' usual time of night. Each point answers "what if the whole
// 2-hour search were like this moment", so it sits on the same scale as the
// score in the list. Pure functions, no DOM. docs/research/scoring-model.md,
// "Best times".
import { anyOf, findChance, groupConditions, guildModel, guildOf, NIGHT_GROUPS } from './model.js';
import { nightInputs, resolveWindow } from './weather.js';
import { clockFactor } from './night-clock.js';

export const STEP = 30; // minutes; the forecast is hourly, so finer would be false precision
/** A time counts as best while its score is at least this share of the peak (judgement call). */
export const NEAR_PEAK = 0.9;

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Sunset on a date in minutes after local midnight, null when the forecast lacks it. */
export function sunsetOf(om, date) {
  const iso = om.daily.sunset[om.daily.time.indexOf(date)];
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
  const i = om.hourly.time.indexOf(`${day}:00`);
  const f = (min + STEP / 2) / 60 - h;
  const between = (key) => {
    const [a, b] = [om.hourly[key][i], om.hourly[key][i + 1]];
    if (a === null || a === undefined) return null;
    return Math.round((b === null || b === undefined ? a : a + (b - a) * f) * 10) / 10;
  };
  return { ...w, tempWindow: between('temperature_2m'), rhWindow: between('relative_humidity_2m'), windMax: between('wind_speed_10m') };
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
  return { score: { ...score, groups, vetoes: [], today: anyOf(night.map((s) => s.today)), expected: night.reduce((a, s) => a + s.today, 0) }, vetoes, groupVetoes, active };
}

/**
 * The evening in half hours: night animals from an hour before sunset to 1am,
 * or the dusk animals alone around sunset.
 * @returns {{ sunset: number, points: {min: number, inputs: object, score: object, vetoes: object[], groupVetoes: object, active: Map}[] } | null}
 */
export function evening(score, { om, date, place, groupModels, profiles, dusk = false }) {
  const sunset = sunsetOf(om, date);
  if (sunset === null) return null;
  // Diurnal animals are never night targets, so the two are charted apart.
  score = { ...score, groups: Object.fromEntries(Object.entries(score.groups).filter(([id]) => (id === 'dusk') === dusk)) };
  const floor = (m) => Math.floor(m / STEP) * STEP;
  const from = floor(sunset - (dusk ? 120 : 60));
  const to = dusk ? floor(sunset + 60) : 25 * 60;
  const wins = new Map([...groupModels].map(([id, gm]) => [id, resolveWindow(gm.window, sunset)]));
  const points = [];
  for (let min = from; min < to; min += STEP) {
    const mid = min + STEP / 2;
    const clock = (id, group) => {
      // Diurnal animals are dusk targets only: none once their window shuts.
      if (group === 'dusk' && mid > wins.get('dusk').end) return 0;
      return clockFactor(profiles.get(id), mid, sunset, wins.get(group));
    };
    try {
      const inputs = inputsAt(om, date, min, place);
      if (inputs.tempWindow === null) continue; // a gap in the forecast is left out, not guessed
      points.push({ min, inputs, ...scoreAt(score, { inputs, groupModels, clock }) });
    } catch { /* past the end of the forecast */ }
  }
  return points.length > 2 ? { sunset, points } : null;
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

/** 20:30 as "8:30pm", 24:00 as "midnight". */
export function clockText(min) {
  const m = ((min % 1440) + 1440) % 1440;
  if (m === 0) return 'midnight';
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** "8:30 to 10pm", "11pm to 12:30am". */
export function spanText({ from, to }) {
  const [a, b] = [clockText(from), clockText(to)];
  return a.slice(-2) === b.slice(-2) && /[ap]m$/.test(a) ? `${a.slice(0, -2)} to ${b}` : `${a} to ${b}`;
}
