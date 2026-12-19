// Live scoring: fetch tonight's weather and local records, then score.
// Works in the browser and in Node 18+ (global fetch). Every call is fresh,
// so each page load gives a new picture. Network failures degrade to a score
// without that input, never to a blank tab.

import { forecastUrl, nightInputs } from './weather.js';
import { localUrls, parseLocal, since90 } from './local.js';
import { scoreSpot } from './model.js';

async function json(url, fetcher) {
  try {
    const res = await fetcher(url, { cache: 'no-cache' });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Local YYYY-MM-DD for a time zone. */
export function localDate(timezone = 'Australia/Sydney', when = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(when);
}

/**
 * Weather inputs per group for one place and date, or null if the forecast
 * could not be fetched. Past dates within 92 days work too (past_days).
 */
export async function fetchInputs({ lat, lng, date, groupModels, timezone = 'Australia/Sydney', fetcher = fetch }) {
  const url = forecastUrl(lat, lng, timezone).replace('past_days=10', `past_days=${pastDaysFor(date, timezone)}`);
  const om = await json(url, fetcher);
  if (!om) return null;
  const out = {};
  for (const gm of groupModels.values()) {
    try {
      out[gm.id] = nightInputs(om, date, gm.window, { lat, lng });
    } catch {
      out[gm.id] = null;
    }
  }
  return out;
}

function pastDaysFor(date, timezone) {
  const today = Date.parse(`${localDate(timezone)}T00:00:00Z`);
  const back = Math.ceil((today - Date.parse(`${date}T00:00:00Z`)) / 86400000);
  return Math.min(92, Math.max(10, back + 11));
}

/**
 * Score one spot live. `recordsDate` sets the 90-day window for local records
 * (defaults to `date`); the Planner keeps it at today so a week of nights
 * reuses one set of record lookups.
 */
export async function scoreSpotLive({ spot, data, groupModels, profiles, date, recordsDate = date, hours, calibration, fetcher = fetch }) {
  const [inputs, ...loc] = await Promise.all([
    fetchInputs({ lat: spot.location.lat, lng: spot.location.lng, date, groupModels, fetcher }),
    ...Object.values(localUrls(spot, since90(recordsDate))).map((u) => json(u, fetcher))
  ]);
  const [allTime, recent, total] = loc;
  const { local, herpTotal } = parseLocal({ allTime, recent, total }, data.species);
  const threatened = new Set(data.species.filter((s) => s.threatened).map((s) => s.id));
  return scoreSpot({ spot, groupModels, profiles, inputs, date, local, herpTotal, hours, calibration, threatened });
}
