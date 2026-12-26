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
import { addStorms, stormCells, stormUrl } from './storms.js';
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
/**
 * The shared forecast every phone reads first (scripts/forecast-feed.mjs, on
 * a schedule), so phones rarely ask Open-Meteo themselves: each spot in a
 * request counts against the free limit (600 a minute, 10,000 a day).
 */
export const SHARED_URL = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/forecast/forecast.json';
/** A shared forecast is used while younger than its refresh interval plus this (GitHub starts jobs late). */
export const SHARED_SLACK_H = 3;
/** Hours a feed stays usable: its own interval (3 or more as spots grow) plus the slack. */
export const sharedMaxH = (feed) => (Number(feed?.everyH) || 3) + SHARED_SLACK_H;
/** Places per direct request, so a phone's own fallback never asks for hundreds at once. */
export const CHUNK = 100;

/** Unpack the shared feed into the usual Open-Meteo shape, per grid key. */
export function unpackFeed(feed) {
  if (!feed?.places || !feed.asOf || !feed.hourlyTime?.length || !feed.dailyTime?.length) return null;
  const byKey = {};
  for (const [k, p] of Object.entries(feed.places)) {
    byKey[k] = { timezone: feed.timezone, utc_offset_seconds: p.o, elevation: p.e, hourly: { time: feed.hourlyTime, ...p.h }, daily: { time: feed.dailyTime, ...p.d } };
  }
  return { asOf: feed.asOf, everyH: feed.everyH, source: feed.source || SOURCE.name, byKey };
}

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
export async function getSnapshot({ places, fetcher = fetch, storage = null, now = () => Date.now(), timezone = 'Australia/Sydney', sharedUrl = null }) {
  const need = new Set(places.map((p) => gridKey(p.lat, p.lng)));
  const kept = await readStore(storage);
  const covers = (s) => s && [...need].every((k) => s.byKey?.[k]);
  if (covers(kept) && now() - Date.parse(kept.asOf) < MAX_AGE_MIN * 60000) return { ...kept, stale: false };
  // The shared forecast first; only spots it lacks (new since its last run) are asked for directly.
  let shared = null;
  if (sharedUrl) {
    try {
      const res = await fetcher(sharedUrl);
      if (res.ok) shared = unpackFeed(await res.json());
    } catch { /* ask Open-Meteo below */ }
    if (shared && now() - Date.parse(shared.asOf) >= sharedMaxH(shared) * 3600000) shared = null;
    // A kept copy at least as new as the feed gives the same numbers with no change.
    if (shared && covers(kept) && Date.parse(kept.asOf) >= Date.parse(shared.asOf)) return { ...kept, stale: false };
  }
  const missing = [...need].filter((k) => !shared?.byKey[k]);
  let fresh = null;
  if (!missing.length) fresh = shared;
  else {
    const got = await fetchDirect(missing, fetcher, timezone);
    // Spots the feed lacks are fetched now; the feed's own time is kept as the older one.
    if (got) fresh = shared ? { ...shared, byKey: { ...shared.byKey, ...got } } : { asOf: new Date(now()).toISOString(), source: SOURCE.name, byKey: got };
  }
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

/** Open-Meteo directly, CHUNK places a request (side by side); null unless every part answers. */
async function fetchDirect(keysNeeded, fetcher, timezone) {
  const sorted = [...keysNeeded].sort();
  const parts = [];
  for (let i = 0; i < sorted.length; i += CHUNK) parts.push(batchUrl(sorted.slice(i, i + CHUNK), timezone));
  const got = await Promise.all(parts.map(async ({ url, keys }) => {
    try {
      const res = await fetcher(url);
      return res.ok ? splitBatch(await res.json(), keys) : null;
    } catch { return null; }
  }));
  if (!got.every(Boolean)) return null;
  return addStorms(Object.assign({}, ...got), await fetchStorms(sorted, fetcher, timezone));
}

/** The storm check for these places, cell -> answer; a part that fails is left out. */
async function fetchStorms(keys, fetcher, timezone) {
  const cells = stormCells(keys);
  const parts = [];
  for (let i = 0; i < cells.length; i += CHUNK) parts.push(cells.slice(i, i + CHUNK));
  const got = await Promise.all(parts.map(async (part) => {
    try {
      const res = await fetcher(stormUrl(part, timezone));
      return res.ok ? splitStorms(await res.json(), part) : {};
    } catch { return {}; }
  }));
  return Object.assign({}, ...got);
}

/** Storm answers by cell; empty when the answer does not match the request. */
export function splitStorms(body, cells) {
  const list = Array.isArray(body) ? body : [body];
  return list.length === cells.length ? Object.fromEntries(cells.map((c, i) => [c, list[i]])) : {};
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

