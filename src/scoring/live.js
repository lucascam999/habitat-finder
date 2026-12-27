// Live scoring for scripts and past walks: fetch the weather (and records,
// unless given), then score. Works in the browser and in Node 18+. The app's
// own spot scores use src/scores.js (one shared forecast, stored records).

import { recentFinds, recentAt } from './recent.js';
import { visitLift } from './fidelity.js';
import { forecastUrl } from './weather.js';
import { groupInputs } from './day.js';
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
      out[gm.id] = groupInputs(om, date, gm, { lat, lng });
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
 * (defaults to `date`). `records` ({ local, herpTotal }, e.g. from
 * data/local-records.json) skips the live record lookup.
 * Throws when the forecast or the records could not be fetched: a failed
 * lookup is never scored as a perfect night or as zero records (22 Dec).
 */
export async function scoreSpotLive({ spot, data, groupModels, profiles, date, recordsDate = date, hours, calibration, fetcher = fetch, records = null, habitat = null, mix = null, runoff = false, searched = null }) {
  const [inputs, ...loc] = await Promise.all([
    fetchInputs({ lat: spot.location.lat, lng: spot.location.lng, date, groupModels, fetcher }),
    ...(records ? [] : Object.values(localUrls(spot, since90(recordsDate))).map((u) => json(u, fetcher)))
  ]);
  if (!inputs || Object.values(inputs).every((v) => !v)) throw new Error(`no forecast for ${spot.id} on ${date}`);
  let rec = records;
  if (!rec) {
    const [allTime, recent, total] = loc;
    if (!allTime || !recent || !total) throw new Error(`no iNaturalist records for ${spot.id}`);
    rec = parseLocal({ allTime, recent, total }, data.species, spot.location.lat, spot.location.lng);
  }
  const threatened = new Set(data.species.filter((s) => s.threatened).map((s) => s.id));
  const speciesGroup = new Map(data.species.map((s) => [s.id, s.group]));
  return scoreSpot({ spot, groupModels, profiles, inputs, date, local: rec.local, herpTotal: rec.herpTotal, hours, calibration, threatened, habitat, speciesGroup, mix, runoff, searched, recent: recentAt(recentFinds(data.sightings || [], threatened), spot.id, date, (id) => speciesGroup.get(id)), lift: visitLift(data.species, data['species-profiles'] || []) });
}
