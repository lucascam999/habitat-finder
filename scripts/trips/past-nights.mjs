// What the weather was really like in each region on past nights, for plans
// further ahead than a forecast can see (scripts/trips/build.mjs).
//
// For each region and month: ten years of nights from Open-Meteo's archive
// (ERA5, CC BY 4.0), boiled down to the numbers the scoring model reads. Kept
// between runs on the `trips` branch, so a month is asked for once a year. A new region
// is filled in by itself on the next run.
import { OPEN_METEO_DAILY, OPEN_METEO_HOURLY } from '../../src/scoring/weather.js';
import { groupInputs } from '../../src/scoring/day.js';
import { addDays } from '../../src/trips-core.js';
import { onLocalClock } from '../../src/scoring/local-clock.js';
import { stateOf } from '../../src/states.js';

const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
export const YEARS = 10;
/** Numbers kept a night, for a night out and for a day out. Moonlight is worked out for the date planned. */
export const FIELDS = ['tempWindow', 'tempMax', 'rhWindow', 'windMax', 'gustMax', 'rainDuring', 'rain24', 'rain72', 'rain240', 'meanMin10', 'dayMax', 'cloudDay', 'cloudWindow', 'dayPart'];
/** Open-Meteo counts each place, and more for longer spans (https://open-meteo.com/en/pricing). */
const callsFor = (places, days) => places * Math.max(1, days / 14);

export const packNight = (inputs) => FIELDS.map((f) => inputs[f] ?? null);
export const unpackNight = (row) => ({ ...Object.fromEntries(FIELDS.map((f, i) => [f, row[i]])), thunder: 0 });

const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
export const monthKey = (month) => String(month).padStart(2, '0');

/** Which region months are missing, or were filled for another weather point or over a year ago, soonest first. */
export function missingMonths(store, regions, months, lastYear) {
  return months.map((month) => ({ month, regions: regions.filter((r) => {
    const have = store.regions[r.id];
    const got = have?.months[monthKey(month)];
    return !got || have.point.lat !== r.point.lat || have.point.lng !== r.point.lng || got.lastYear < lastYear(month);
  }) })).filter((x) => x.regions.length);
}

/**
 * Fill what is missing, up to `budget` calls a run (the free limit is 10,000 a day, 5,000 an hour)
 * and no later than `until` (ms). A month is saved only once all its years are in.
 * @param {object} store  { regions: { id: { point, months: { "01": { lastYear, nights: { date: [night, day] } } } } } }
 * @param {{id, point, models: (date: string) => Map}[]} regions
 */
export async function fillPast(store, regions, months, { get, today, budget = 4000, until = Infinity, log = console.log }) {
  // The archive runs about a week behind, so a year counts once its month is well over.
  const lastYear = (month) => { const y = Number(today.slice(0, 4)); return addDays(monthEnd(y, month), 10) < today ? y : y - 1; };
  let spent = 0;
  for (const { month, regions: need } of missingMonths(store, regions, months, lastYear)) {
    const top = lastYear(month);
    const span = 42;
    const cost = callsFor(need.length, span) * YEARS;
    // Take as many regions as fit; the rest wait for the next run.
    const batch = spent + cost <= budget ? need : need.slice(0, Math.floor((budget - spent) / (callsFor(1, span) * YEARS)));
    if (!batch.length) { log(`past weather: ${need.length} regions of month ${month} left for the next run`); continue; }
    const got = new Map(batch.map((r) => [r.id, {}]));
    for (let y = top - YEARS + 1; y <= top; y++) {
      if (Date.now() > until) { log(`past weather: out of time at month ${month}, the rest waits for the next run`); return store; }
      const first = `${y}-${monthKey(month)}-01`;
      const p = new URLSearchParams({
        latitude: batch.map((r) => r.point.lat.toFixed(3)).join(','), longitude: batch.map((r) => r.point.lng.toFixed(3)).join(','),
        start_date: addDays(first, -10), end_date: addDays(monthEnd(y, month), 1),
        hourly: OPEN_METEO_HOURLY.join(','), daily: OPEN_METEO_DAILY.join(','), timezone: 'Australia/Sydney', wind_speed_unit: 'kmh'
      });
      const body = await get(`${ARCHIVE}?${p}`, callsFor(batch.length, span));
      const list = Array.isArray(body) ? body : [body];
      if (list.length !== batch.length) throw new Error('archive answer does not match the request');
      batch.forEach((r, i) => {
        for (let d = first; d <= monthEnd(y, month); d = addDays(d, 1)) got.get(r.id)[d] = nightsOf(list[i], d, r);
      });
    }
    for (const r of batch) {
      const have = store.regions[r.id];
      const same = have && have.point.lat === r.point.lat && have.point.lng === r.point.lng;
      store.regions[r.id] = { point: r.point, months: { ...(same ? have.months : {}), [monthKey(month)]: { lastYear: top, nights: got.get(r.id) } } };
    }
    spent += callsFor(batch.length, span) * YEARS;
    log(`past weather: month ${month}, ${batch.length} regions`);
  }
  return store;
}

/** One date's weather for a night out and a day out, packed. */
export function nightsOf(om, date, region) {
  const models = region.models(date);
  return ['frogs', 'dusk'].map((g) => packNight(groupInputs(onLocalClock(om, stateOf(region).timeZone), date, models.get(g), region.point)));
}

/** Months not needed again for most of a year are dropped, to keep the file small. */
export function dropMonths(store, keep) {
  const want = new Set(keep.map(monthKey));
  for (const r of Object.values(store.regions)) for (const m of Object.keys(r.months)) if (!want.has(m)) delete r.months[m];
  return store;
}
