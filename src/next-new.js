// New for you (Lucas, 30 Dec 2026): the animals someone has not seen yet, most
// likely first, each with its best walk near them and the weather to wait for.
// The chance is the app's own (scoring/model.js): how likely the animal lives on
// the walk, how readily it is found, this month's season, and the best weather
// that really comes. Nothing here changes a score. No DOM.
// Reasons and what was measured: docs/research/scoring-model.md, "New for you".
import { breather } from './breathe.js';
import { DAY_GROUP } from './scoring/day.js';
import { idealRange } from './scoring/ideal.js';
import { curve, DEFAULT_HOURS, findChance, guildModel, guildOf, weatherFit } from './scoring/model.js';
import { monthlyOn } from './scoring/regions.js';

/** A walk this close to the best chance is as good, so the nearest of them is named. Judgement call. */
export const AS_GOOD = 0.9;
/** How far above a month's usual evening its warm nights and days get, C (about 1 in 10; measured, see the docs). */
export const WARM = Object.freeze({ night: 4, day: 9 });
/** Rain before a frog walk, so the water beside it counts as it does in the wet weather frogs wait for, mm in 3 days. */
const WET = 20;
/** A night or day this close to the weather its chance is worked out for is one to go on. Judgement call, tried on past nights (see the docs). */
export const SUITS = 0.8;
/** How far ahead to look, in days. */
const AHEAD = 7;
/** The list: this many first, then more on a tap, and no further. */
export const FIRST = 5;
export const MOST = 15;

/** The warmest evening or best hours worth waiting for in a month, or null where the region has no climate. */
export function reachOf(region, group, date) {
  const usual = region?.climate?.evening;
  return usual ? monthlyOn(usual, date) + WARM[group === DAY_GROUP ? 'day' : 'night'] : null;
}

/** An animal's own curves in its region that month. */
export function curvesFor(models, group, speciesId) {
  const gm = models.get(group);
  const guild = guildOf(gm, speciesId);
  return { model: guild ? guildModel(gm, guild) : gm, key: guild ? `${group}/${guild.id}` : group };
}

/** What a month too cool for an animal's best takes off its best weather: 1 when it gets warm enough. */
export function coolCut(model, reach) {
  const temp = model.factors.find((f) => f.input === 'tempWindow');
  if (!temp || reach === null) return 1;
  const peak = temp.points.findIndex((p) => p[1] === Math.max(...temp.points.map((q) => q[1])));
  return reach >= temp.points[peak][0] ? 1 : curve(temp.points, reach) / temp.points[peak][1];
}

/**
 * The weather to wait for, in a few words, off the same curves as the scores:
 * "Warm night, 24° or more, after 18 mm of rain in 3 days".
 */
export function waitFor(model, { day, reach = null, month }) {
  const range = (input) => {
    const f = model.factors.find((x) => x.input === input);
    return f ? idealRange(f.points).map((x) => (x === null ? null : Math.round(x))) : [null, null];
  };
  const [from, to] = range('tempWindow');
  const cool = reach !== null && from !== null && Math.round(reach) < from;
  const temp = cool ? `about ${Math.round(reach)}°, as warm as ${month} gets` : from === null ? (to === null ? '' : `up to ${to}°`) : to === null ? `${from}° or more` : `${from} to ${to}°`;
  const rain = range('rain72')[0] ?? 0;
  const damp = range('rhWindow');
  const calm = (range('windMax')[1] ?? Infinity) <= 20;
  const dryOut = (range('rainDuring')[1] ?? Infinity) < 1;
  const kind = [];
  if (day) {
    if ((range('cloudWindow')[1] ?? 100) <= 50) kind.push('sunny');
  } else {
    if (rain < 3 && calm) kind.push('still');
    if (damp[1] !== null && damp[1] <= 65) kind.push('dry');
    else if (rain < 3 && (damp[0] ?? 0) >= 70) kind.push('humid');
  }
  if (!kind.length && !cool && (from ?? 0) >= 20) kind.push('warm');
  const lead = `${kind.join(', ')} ${day ? 'day' : 'night'}`.trim();
  const extra = rain >= 3 && !day ? `after ${rain} mm of rain in 3 days` : day ? (calm && !kind.includes('sunny') ? 'little wind' : '') : dryOut && !kind.includes('dry') ? 'no rain' : '';
  return [lead.replace(/^./, (c) => c.toUpperCase()), temp, extra].filter(Boolean).join(', ');
}

/**
 * The first night (or day) of the coming week whose forecast on the walk suits
 * the animal: null when none does, undefined when the forecast is not here.
 * One over a safety limit never suits.
 */
function nextGood(scorer, { spot, model, good, day }) {
  let known = false;
  for (const date of scorer.nextDates(AHEAD)) {
    if (day && scorer.dayOver(date)) continue;
    const weather = scorer.weatherAt(spot, date)?.[day ? DAY_GROUP : 'night'];
    if (!weather) continue;
    known = true;
    if (weatherFit(model, weather) >= SUITS * good) return date;
  }
  return known ? null : undefined;
}

/** That date in words: "tonight", "tomorrow", "Sat 2 Jan". */
export function nextWords(date, today, day) {
  const ahead = Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
  if (ahead === 0) return day ? 'today' : 'tonight';
  if (ahead === 1) return 'tomorrow';
  const part = (o) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', ...o });
  return `${part({ weekday: 'short' })} ${part({ day: 'numeric' })} ${part({ month: 'short' })}`;
}

/** The park or reserve a threatened animal can be named with: only one that holds more than one of our walks, or it would give the walk away. */
export function parkNames(spots, access) {
  const nameOf = new Map((access ?? []).map((a) => [a.id, a.npwsPark ?? a.name]));
  const held = new Map();
  for (const s of spots) { const n = nameOf.get(s.accessId); if (n) held.set(n, (held.get(n) ?? 0) + 1); }
  return (spot) => { const n = nameOf.get(spot.accessId); return held.get(n) > 1 ? n : null; };
}

/**
 * Every animal's best chance this month at the walks given.
 * @param {object} o
 * @param {object[]} o.spots  Loaded, open spots inside the search distance.
 * @param {object} o.scorer   createScorer().
 * @param {string} o.date     The middle of the month.
 * @param {string} o.month    Its name.
 * @param {(regionId: string|null) => object|null} o.regionOf  Its regional profile.
 * @param {(spot: object) => number} o.kmTo
 * @param {(spot: object) => string|null} o.parkOf  From parkNames().
 * @param {Map<string, object>} o.speciesById
 * @returns {Promise<object[]>}  Best first: { id, chance, day, wait, spotId, walk, km } and for a threatened animal { park } in place of the walk. next() is its next good night or day in the forecast (nextGood).
 */
export async function monthChances({ spots, scorer, date, month, regionOf, kmTo, parkOf, speciesById }) {
  const best = new Map();
  const rest = breather(20, { quiet: true });
  for (const spot of spots) {
    await rest();
    // Weather is put in below. Finds beside a walk count as they do today.
    const score = scorer.scoreGiven(spot, scorer.date, { frogs: { rain72: WET } });
    if (!score) continue;
    const models = scorer.modelsAt(spot, date);
    const profiles = scorer.profilesAt(spot);
    const region = regionOf(score.region);
    const km = kmTo(spot);
    for (const g of Object.values(score.groups)) {
      const reach = reachOf(region, g.id, date);
      for (const s of g.species) {
        if (!speciesById.has(s.speciesId)) continue;
        const { model, key } = curvesFor(models, g.id, s.speciesId);
        const weather = (scorer.weatherBest(score.region, key) ?? scorer.weatherBest(score.region, g.id) ?? 1) * coolCut(model, reach);
        const chance = findChance(s.presence, s.p2, monthlyOn(profiles.get(s.speciesId).season, date) * weather, DEFAULT_HOURS);
        const row = { spot, km, chance, model, good: weather, reach, day: g.id === DAY_GROUP };
        if (!best.has(s.speciesId)) best.set(s.speciesId, []);
        best.get(s.speciesId).push(row);
      }
    }
  }
  return [...best].map(([id, rows]) => {
    const top = Math.max(...rows.map((r) => r.chance));
    const r = rows.filter((x) => x.chance >= top * AS_GOOD).sort((a, b) => a.km - b.km)[0];
    const hidden = Boolean(speciesById.get(id).threatened);
    return { id, chance: r.chance, day: r.day, wait: waitFor(r.model, { day: r.day, reach: r.reach, month }), next: () => nextGood(scorer, r), ...(hidden ? { park: parkOf(r.spot) } : { spotId: r.spot.id, walk: r.spot.name, km: r.km }) };
  }).sort((a, b) => b.chance - a.chance || a.id.localeCompare(b.id));
}

/**
 * The two lists: the most likely ones not seen yet, then starred targets not
 * already in it. Heard but never seen still counts as new, as in Intel's Not seen filter.
 * @param {object[]} rows  monthChances()
 * @param {{life: Map<string, {seen: boolean}>, targets: Set<string>, skip?: (id: string) => boolean}} o
 */
export function newForYou(rows, { life, targets, skip = () => false }) {
  const fresh = rows.filter((r) => r.chance >= 0.005 && !life.get(r.id)?.seen && !skip(r.id));
  const likely = fresh.slice(0, MOST);
  const shown = new Set(likely.slice(0, FIRST).map((r) => r.id));
  const chased = fresh.filter((r) => targets.has(r.id) && !shown.has(r.id));
  const after = new Set(chased.map((r) => r.id));
  return {
    likely: likely.filter((r) => !after.has(r.id)),
    targets: chased,
    // Starred, not seen, and on no walk here.
    missing: [...targets].filter((id) => !life.get(id)?.seen && !skip(id) && !fresh.some((r) => r.id === id))
  };
}
