// One forecast snapshot for every spot (Lucas, 22 Dec: same conditions must
// give the same answer on every refresh). A single Open-Meteo request covers
// all spots at once, each at its own coordinates (3 decimals, about 100 m),
// so every spot gets the model cell it sits in (the audit found a coarser
// grid could hand a spot its neighbour cell's gusts). The snapshot is kept on the phone, so opening the app again within
// 10 minutes scores on exactly the same numbers with no request at all; after
// that a reload fetches once more, and scores change only if the forecast
// did. If the refresh fails, the last good snapshot (up to 12 hours old) is
// used and labelled with its time. With no snapshot at all, spots are not scored: missing
// weather is never treated as a good night.

import { OPEN_METEO_HOURLY, OPEN_METEO_DAILY } from './weather.js';
import { METNO, cellKey, metnoUrl, mergeMetno } from './metno.js';

export const GRID = 0.001;
// Open-Meteo updates its models about hourly, so a load within 30 minutes
// reuses the kept forecast (fewer requests against the daily limit).
export const MAX_AGE_MIN = 30;
/** An Open-Meteo forecast up to this old can carry a MET Norway refresh. */
export const BACKUP_BASE_H = 48;
/** Where the forecast came from, shown in the app. */
export const SOURCE = { name: 'Open-Meteo', url: 'https://open-meteo.com/' };
const KEY = 'hf.forecast.v2';

/** Grid key for a place. */
export function gridKey(lat, lng) {
  const r = (x) => (Math.round(x / GRID) * GRID).toFixed(3);
  return `${r(lat)},${r(lng)}`;
}

/** One Open-Meteo URL for many grid points (sorted, so the URL is stable). */
export function batchUrl(keys, timezone = 'Australia/Sydney', pastDays = 10) {
  const pts = [...keys].sort().map((k) => k.split(','));
  const p = new URLSearchParams({
    latitude: pts.map((x) => x[0]).join(','),
    longitude: pts.map((x) => x[1]).join(','),
    hourly: OPEN_METEO_HOURLY.join(','),
    daily: OPEN_METEO_DAILY.join(','),
    timezone,
    past_days: String(pastDays),
    forecast_days: '7',
    wind_speed_unit: 'kmh'
  });
  return { url: `https://api.open-meteo.com/v1/forecast?${p}`, keys: pts.map((x) => x.join(',')) };
}

const valid = (om) => Boolean(om?.hourly?.time?.length && om?.daily?.time?.length);

/** Split a batch response into grid key -> single-place response (null if malformed). */
export function splitBatch(body, keys) {
  const list = Array.isArray(body) ? body : [body];
  if (list.length !== keys.length || !list.every(valid)) return null;
  return Object.fromEntries(keys.map((k, i) => [k, list[i]]));
}

// The app keeps it in IndexedDB (forecast-store.js), tests in a plain object: await covers both.
async function readStore(storage) {
  try { return JSON.parse((await storage?.getItem(KEY)) ?? 'null'); } catch { return null; }
}
async function writeStore(storage, snap) {
  try { await storage?.setItem(KEY, JSON.stringify(snap)); } catch { /* full or private mode: keep it in memory */ }
}

/**
 * The forecast snapshot for these places.
 * @returns {Promise<{ asOf: string, stale: boolean, byKey: Record<string, object> } | null>}
 */
export async function getSnapshot({ places, fetcher = fetch, storage = null, now = () => Date.now(), timezone = 'Australia/Sydney' }) {
  const need = new Set(places.map((p) => gridKey(p.lat, p.lng)));
  const kept = await readStore(storage);
  const covers = (s) => s && [...need].every((k) => s.byKey?.[k]);
  if (covers(kept) && now() - Date.parse(kept.asOf) < MAX_AGE_MIN * 60000) return { ...kept, stale: false };
  const { url, keys } = batchUrl(need, timezone);
  let fresh = null;
  try {
    const res = await fetcher(url);
    if (res.ok) {
      const byKey = splitBatch(await res.json(), keys);
      if (byKey) fresh = { asOf: new Date(now()).toISOString(), source: SOURCE.name, byKey };
    }
  } catch { /* fall back below */ }
  if (fresh) { await writeStore(storage, fresh); return { ...fresh, stale: false }; }
  // Open-Meteo failed. Backup: MET Norway refreshes the hours ahead inside the
  // last good Open-Meteo forecast (it has no past weather of its own).
  const base = kept?.base ?? kept;
  if (covers(base) && now() - Date.parse(base.asOf) < BACKUP_BASE_H * 3600000) {
    const backup = await metnoSnapshot(base, need, fetcher, now, timezone);
    if (backup) { await writeStore(storage, backup); return { ...backup, stale: false }; }
  }
  // Refresh failed: the last good snapshot, if it covers these places and is from the last 12 hours.
  if (covers(kept) && now() - Date.parse(kept.asOf) < 12 * 3600000) return { ...kept, stale: true };
  return null;
}

/**
 * MET Norway backup: one request per 0.05 degree cell (at the cell's spots), each merged into the
 * Open-Meteo forecast of the grid points inside it. Null if any cell fails,
 * so a spot is never scored on part of a forecast.
 */
async function metnoSnapshot(base, need, fetcher, now, timezone) {
  const cells = new Map();
  for (const k of need) {
    const [lat, lng] = k.split(',').map(Number);
    const c = cellKey(lat, lng);
    (cells.get(c) ?? cells.set(c, []).get(c)).push(k);
  }
  const byKey = {};
  let estimatedGusts = false;
  for (const [c, keys] of cells) {
    let body = null;
    try {
      const res = await fetcher(metnoUrl(keys.map((k) => { const [lat, lng] = k.split(',').map(Number); return { lat, lng }; })));
      if (res.ok) body = await res.json();
    } catch { /* fall through */ }
    if (!body) return null;
    for (const k of keys) {
      const m = mergeMetno(base.byKey[k], body, timezone);
      if (!m.hours) return null;
      estimatedGusts ||= m.estimatedGusts;
      byKey[k] = m.om;
    }
  }
  return {
    asOf: new Date(now()).toISOString(),
    source: METNO.name,
    note: `hours ahead from ${METNO.name} (CC BY 4.0); past rain and temperatures from Open-Meteo as of ${base.asOf}${estimatedGusts ? '; gusts estimated from wind' : ''}`,
    base: { asOf: base.asOf, source: base.source, byKey: base.byKey },
    byKey
  };
}
