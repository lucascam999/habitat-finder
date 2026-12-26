// Backup forecast from MET Norway (api.met.no, Locationforecast 2.0), used
// only when Open-Meteo cannot be reached or hits its daily limit.
//
// MET Norway is an independent forecast (the Norwegian Meteorological
// Institute, ECMWF model outside the Nordics), free, no key, and it allows
// browser requests (CORS). Terms (api.met.no/doc/TermsOfService, checked
// 24 Dec 2026): identify the app (browsers do it with the Origin header), at
// most 4 decimals in coordinates, under 20 requests a second, respect Expires,
// credit "MET Norway" under CC BY 4.0.
//
// It has no past weather, so it cannot stand alone: the scores need the last
// 3 days of rain and 10 days of minimum temperatures. It therefore refreshes
// the hours ahead inside the last good Open-Meteo forecast (up to 2 days old),
// whose past hours stay as they were.

export const METNO = { name: 'MET Norway', url: 'https://api.met.no/', licence: 'https://creativecommons.org/licenses/by/4.0/' };

/**
 * Cell size for backup requests: one request covers the spots within about
 * 5 km, asked at their average position (wind and temperature change a lot
 * between a ridge and the water, so a cell centre over a bay misleads).
 */
export const CELL = 0.05;

/**
 * Gust estimate when MET Norway gives no gust: sustained wind times 1.6. A
 * judgement call within the overland gust factors of about 1.4 to 1.8 in the
 * WMO guidance on converting between wind averaging periods (Harper et al. 2010).
 */
export const GUST_FACTOR = 1.6;

export const cellKey = (lat, lng) => `${(Math.round(lat / CELL) * CELL).toFixed(2)},${(Math.round(lng / CELL) * CELL).toFixed(2)}`;

/** Request URL for the average of some places, 3 decimals (the terms allow at most 4). */
export function metnoUrl(places) {
  const avg = (k) => (places.reduce((a, p) => a + p[k], 0) / places.length).toFixed(3);
  return `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${avg('lat')}&lon=${avg('lng')}`;
}

/** "YYYY-MM-DDTHH:00" in the time zone for a UTC ISO time. */
export function localHour(iso, timezone = 'Australia/Sydney') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:00`;
}

/**
 * WMO weather code from a MET Norway symbol: thunder 95, heavy rain 65, rain 61,
 * else keep. MET Norway gives no thunder outside the Nordics (0 of 38 places
 * asked, 26 Dec 2026), so a storm already forecast stays.
 */
function code(symbol, prev) {
  if (!symbol || prev >= 95) return prev;
  if (symbol.includes('thunder')) return 95;
  if (symbol.includes('heavyrain')) return 65;
  if (symbol.includes('rain') || symbol.includes('sleet')) return 61;
  return Math.min(prev ?? 3, 3);
}

/**
 * A copy of an Open-Meteo response with its hours ahead replaced by MET
 * Norway's hourly forecast. Open-Meteo labels rain and gusts with the end of
 * their hour, so MET Norway's next-hour rain from T goes on label T+1.
 * Hours MET Norway gives only in 6-hour steps (after about 2 days) keep the
 * Open-Meteo values.
 * @returns {{ om: object, hours: number, estimatedGusts: boolean }}
 */
export function mergeMetno(om, metno, timezone = 'Australia/Sydney') {
  const out = { ...om, hourly: Object.fromEntries(Object.entries(om.hourly).map(([k, v]) => [k, [...v]])) };
  const at = new Map(out.hourly.time.map((t, i) => [t, i]));
  const series = metno?.properties?.timeseries ?? [];
  let hours = 0;
  let estimatedGusts = false;
  for (const s of series) {
    const one = s.data?.next_1_hours;
    if (!one) continue; // 6-hour steps: keep Open-Meteo
    const i = at.get(localHour(s.time, timezone));
    if (i === undefined) continue;
    const d = s.data.instant?.details ?? {};
    const h = out.hourly;
    if (d.air_temperature !== undefined) h.temperature_2m[i] = d.air_temperature;
    if (d.relative_humidity !== undefined) h.relative_humidity_2m[i] = d.relative_humidity;
    if (d.cloud_area_fraction !== undefined) h.cloud_cover[i] = d.cloud_area_fraction;
    if (d.wind_speed !== undefined) h.wind_speed_10m[i] = Math.round(d.wind_speed * 36) / 10;
    const next = i + 1 < h.time.length ? i + 1 : null;
    if (next !== null) {
      if (one.details?.precipitation_amount !== undefined) h.precipitation[next] = one.details.precipitation_amount;
      if (d.wind_speed_of_gust !== undefined) h.wind_gusts_10m[next] = Math.round(d.wind_speed_of_gust * 36) / 10;
      else if (d.wind_speed !== undefined) { h.wind_gusts_10m[next] = Math.round(d.wind_speed * 3.6 * GUST_FACTOR * 10) / 10; estimatedGusts = true; }
    }
    h.weather_code[i] = code(one.summary?.symbol_code, h.weather_code[i]);
    hours++;
  }
  return { om: out, hours, estimatedGusts };
}
