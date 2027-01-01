// Trip plans (Lucas, 27 Dec 2026): regions worth a trip at different times,
// from this week to about two months ahead. Pure functions, shared by the job
// that makes the plans (scripts/trips/build.mjs) and the Explore tab, tested in
// Node. The plans are the same for everyone: no start point, no trip dates.
import { MONTHS, seasonOf } from './explore-core.js';

/** The plans, made each day by .github/workflows/trips.yml. No AI. */
export const TRIPS_URL = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/trips/trips.json';
/** How far ahead plans go, days. */
export const AHEAD_DAYS = 70;
/** Nights in a trip. A judgement call: a long weekend, or part of a longer stay. */
export const TRIP_NIGHTS = 3;
/** Older plans than this are not shown: their "this week" has gone. */
export const STALE_DAYS = 4;

const DAY = 86400000;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/**
 * How much of a night's forecast to believe, by days ahead; the rest comes from
 * the usual weather. Measured on 15 years of past forecasts at eight places
 * from the Gold Coast to Hattah: docs/research/trip-plans.md. Past day 10 a
 * forecast was no better than the usual weather, so none is used.
 */
export const TRUST = Object.freeze([0.8, 0.77, 0.72, 0.72, 0.7, 0.68, 0.57, 0.48, 0.39, 0.37, 0.27]);
export const trustAt = (daysAhead) => TRUST[daysAhead] ?? 0;

/**
 * The times plans are made for: this week, next week, then early, mid and late
 * months. A leftover of under 5 days joins its neighbour.
 * @returns {{id: string, label: string, from: string, to: string}[]}
 */
export function timesFrom(today) {
  const out = [
    { id: 'this-week', label: 'This week', from: today, to: addDays(today, 6) },
    { id: 'next-week', label: 'Next week', from: addDays(today, 7), to: addDays(today, 13) }
  ];
  const last = addDays(today, AHEAD_DAYS - 1);
  for (let from = addDays(today, 14); from <= last;) {
    const [y, m, d] = from.split('-').map(Number);
    const part = d <= 10 ? 0 : d <= 20 ? 1 : 2;
    const end = part === 2 ? new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) : `${from.slice(0, 8)}${part ? 20 : 10}`;
    const to = end < last ? end : last;
    if (daysBetween(from, to) < 4) out.at(-1).to = to;
    else out.push({ id: `${from.slice(0, 7)}-${part + 1}`, label: `${['Early', 'Mid', 'Late'][part]} ${MONTHS[m - 1]}`, from, to });
    from = addDays(to, 1);
  }
  return out;
}

/** How a time of year suits a region, from when people record frogs, snakes and geckos there (the Explore calendar). For plans past the forecast. */
export function timeOfYear(season, date) {
  const s = seasonOf(season[Number(date.slice(5, 7)) - 1]);
  return { word: `${s.key} time of year`, go: s.go };
}

/** What a plan's dates rest on. */
export const BASIS = {
  forecast: 'From the weather forecast.',
  part: 'Part forecast, part usual weather. Check again closer to the day.',
  usual: 'An estimate from the usual weather at this time of year.'
};

/** The plans file if it is one we can use today, else null. */
export function readTrips(file, today) {
  if (!file || file.schemaVersion !== 1 || !Array.isArray(file.times) || !/^\d{4}-\d{2}-\d{2}$/.test(file.date)) return null;
  const age = daysBetween(file.date, today);
  return age <= STALE_DAYS && age >= -1 ? file : null;
}

/** A trip's walks as they can be walked now: shut ones give way to the next best. */
export function openWalks(trip, isOpen) {
  const spare = trip.spare.filter(isOpen);
  const walks = trip.walks.filter(isOpen);
  while (walks.length < trip.walks.length && spare.length) walks.push(spare.shift());
  return { walks, days: trip.days.filter(isOpen) };
}

/** Trips named at each time before Show more. */
export const PICKS = 3;
/** Regions closer than this are one part of the country (judgement call). */
const NEIGHBOURS_KM = 120;

/**
 * The trips to show for each time. The first few are picked across all the
 * times at once, each region once, at a time that suits it: a range of places
 * rather than the same few best places every time. The rest follow, best first.
 * @param {object} file  readTrips() result
 * @param {{ keep: (regionId: string) => boolean, today: string, kmApart?: (a: string, b: string) => number }} ctx
 */
export function tripsToShow(file, { keep, today, kmApart = () => Infinity }) {
  const times = file.times.map((time) => ({ ...time, trips: time.trips.filter((t) => keep(t.region) && t.nights[0] >= today) }))
    .filter((time) => time.trips.length);
  const used = new Set();
  const picks = new Map(times.map((t) => [t.id, []]));
  const all = times.flatMap((time) => time.trips.map((trip) => ({ time, trip }))).sort((a, b) => b.trip.rank - a.trip.rank);
  // Neighbours share their weather, so they are named at different times where there is a choice.
  for (const gap of [NEIGHBOURS_KM, 0]) {
    for (const { time, trip } of all) {
      const mine = picks.get(time.id);
      if (mine.length >= PICKS || used.has(trip.region) || mine.some((m) => kmApart(m.region, trip.region) < gap)) continue;
      mine.push(trip);
      used.add(trip.region);
    }
  }
  return times.map((time) => {
    const first = picks.get(time.id);
    return { ...time, picks: first.length, trips: [...first, ...time.trips.filter((t) => !first.includes(t)).sort((a, b) => b.rank - a.rank)] };
  });
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dow = (d) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
const month = (d) => MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3);
/** "Tue 29" */
export const nightLabel = (d) => `${dow(d)} ${Number(d.slice(8))}`;
/** "Tue 29 to Thu 31 Dec"; no weekday past the forecast, where the exact night means little. */
export function datesLabel(from, to, { weekday = true } = {}) {
  const day = (d) => (weekday ? nightLabel(d) : String(Number(d.slice(8))));
  return `${day(from)}${month(from) === month(to) ? '' : ` ${month(from)}`} to ${day(to)} ${month(to)}`;
}

/**
 * A trip's animals in the order Lucas asked for (1 Jan 2027): targets, then
 * what does not live within the search distance, then what does. Each keeps
 * the order it came in, likeliest first.
 * @param {[string, number][]} rows  species id and chance
 * @param {Set<string>} targets
 * @param {Set<string>|null} near  the species within the search distance, null where that can't be worked out
 */
export function splitFinds(rows, targets, near) {
  const rest = rows.filter(([id]) => !targets.has(id));
  return {
    targets: rows.filter(([id]) => targets.has(id)),
    different: near ? rest.filter(([id]) => !near.has(id)) : [],
    same: near ? rest.filter(([id]) => near.has(id)) : rest
  };
}
