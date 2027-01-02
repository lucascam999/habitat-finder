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
import { breather } from '../breathe.js';
import { unzipped } from '../packed.js';
import { METNO, cellKey, metnoUrl, mergeMetno } from './metno.js';

export const GRID = 0.001;
// Open-Meteo updates its models about hourly, so a load within 30 minutes
// reuses the kept forecast (fewer requests against the daily limit).
export const MAX_AGE_MIN = 30;
/** An Open-Meteo forecast up to this old can carry a MET Norway refresh. */
export const BACKUP_BASE_H = 48;
/** With nothing newer to be had, a forecast up to this old is used and labelled with its time. */
export const LAST_GOOD_H = 12;
/** Where the forecast came from, shown in the app. */
export const SOURCE = { name: 'Open-Meteo', url: 'https://open-meteo.com/' };
const KEY = 'hf.forecast.v2';
/**
 * The shared forecast every phone reads first (scripts/forecast-feed.mjs, on
 * a schedule), so phones rarely ask Open-Meteo themselves: each spot in a
 * request counts against the free limit (600 a minute, 10,000 a day). Zipped, because
 * GitHub refuses a file over 100 MB, which 13,000 spots passed (2 Jan 2027).
 */
export const SHARED_URL = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/forecast/forecast.json.gz';
/** The live app's shared forecast; null for tests and local runs, which ask Open-Meteo. */
export const liveSharedUrl = () => (globalThis.location?.hostname?.endsWith('github.io') ? SHARED_URL : null);
// It is the biggest file the app reads, so it starts downloading with the app, not once the spots are in.
const early = new Map(); // url -> the download under way, null once handed over
export function prefetchShared(url = liveSharedUrl(), areas = null) {
  if (!url) return;
  for (const u of areas ? areas.map((id) => areaUrl(url, id)) : [url]) {
    if (early.has(u)) continue;
    early.set(u, fetch(u, { priority: 'low' }));
    early.get(u).catch(() => {}); // dealt with where it is used
  }
}
/** fetch(), handing over the download already under way (once: asking again asks anew). */
export function fetchEarly(url) {
  const res = early.get(url);
  if (!res) return fetch(url);
  early.set(url, null);
  return res;
}
/** One area's part of the shared forecast (src/areas.js), beside the whole of it. */
export const areaUrl = (url, id) => url.replace(/[^/]+$/, `areas/${id}.json`);
/** Parts of one forecast put together, dated by the oldest. */
export function joinFeeds(parts) {
  if (!parts.length || !parts.every(Boolean)) return null;
  const oldest = parts.reduce((a, b) => (Date.parse(b.asOf) < Date.parse(a.asOf) ? b : a));
  return { ...oldest, byKey: Object.assign({}, ...parts.map((p) => p.byKey)) };
}
const bodyOf = async (res, url) => (url.endsWith('.gz') ? JSON.parse(new TextDecoder().decode(await unzipped(await res.arrayBuffer()))) : res.json());
/** The whole shared forecast, for the jobs that read every spot, as published (unpackFeed), or null. */
export async function wholeFeed(get = fetch) {
  const res = await get(SHARED_URL);
  return res.ok ? bodyOf(res, SHARED_URL) : null;
}
/** The shared forecast: only these areas of it, or all of it. Null when it can't be had. */
async function readShared(url, areas, fetcher) {
  let whole = !areas;
  const one = async (u) => {
    const res = await fetcher(u);
    if (res.status === 404) whole = true; // an area new since the last run: the whole one has the rest
    return res.ok ? unpackFeed(await bodyOf(res, u)) : null;
  };
  try {
    const parts = areas ? await Promise.all(areas.map((id) => one(areaUrl(url, id)))) : [];
    return whole ? await one(url) : joinFeeds(parts);
  } catch { return null; }
}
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
  return { asOf: feed.asOf, newsAt: feed.newsAt, everyH: feed.everyH, source: feed.source || SOURCE.name, byKey };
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
  try { return unpackKept(JSON.parse((await storage?.getItem(KEY)) ?? 'null')); } catch { return null; }
}
async function writeStore(storage, snap) {
  try { await storage?.setItem(KEY, await packKept(snap)); } catch { /* full or private mode: keep it in memory */ }
}
/** Keep a new forecast. On the phone the scores don't wait for it (forecast-store.js `later`). */
export const keepSnapshot = (storage, snap) => (storage?.later ? void writeStore(storage, snap) : writeStore(storage, snap));

/**
 * The kept copy as text, a place at a time so hundreds of spots never freeze the
 * screen. Every place has the same hours, so those are written once.
 */
export async function packKept(snap) {
  const breathe = breather(30);
  const { byKey, ...rest } = snap;
  const list = Object.values(byKey);
  const [time, days] = [list[0]?.hourly.time, list[0]?.daily.time];
  const same = (a, b) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));
  const parts = [];
  for (const [k, om] of Object.entries(byKey)) {
    await breathe();
    const shared = same(om.hourly.time, time) && same(om.daily.time, days);
    parts.push(`${JSON.stringify(k)}:${JSON.stringify(shared ? { ...om, hourly: { ...om.hourly, time: undefined }, daily: { ...om.daily, time: undefined } } : om)}`);
  }
  return `${JSON.stringify({ ...rest, hourlyTime: time, dailyTime: days }).slice(0, -1)},"byKey":{${parts.join()}}}`;
}

/** The kept copy as it was; copies from before the hours were shared come through unchanged. */
export function unpackKept(kept) {
  if (!kept?.byKey || !kept.hourlyTime) return kept;
  const { hourlyTime, dailyTime, ...snap } = kept;
  for (const om of Object.values(snap.byKey)) {
    om.hourly.time ??= hourlyTime;
    om.daily.time ??= dailyTime;
  }
  return snap;
}

/**
 * The forecast snapshot for these places. areas: which parts of the shared
 * forecast hold them, when it is not wanted whole.
 * @returns {Promise<{ asOf: string, stale: boolean, byKey: Record<string, object> } | null>}
 */
export async function getSnapshot({ places, fetcher = fetch, storage = null, now = () => Date.now(), timezone = 'Australia/Sydney', sharedUrl = null, areas = null }) {
  const need = new Set(places.map((p) => gridKey(p.lat, p.lng)));
  const kept = await readStore(storage);
  const covers = (s) => s && [...need].every((k) => s.byKey?.[k]);
  // A few places without a forecast (spots added since) never take the rest down with them.
  const some = (s) => s && [...need].some((k) => s.byKey?.[k]);
  const young = (s) => now() - Date.parse(s.asOf) < LAST_GOOD_H * 3600000;
  if (covers(kept) && now() - Date.parse(kept.asOf) < MAX_AGE_MIN * 60000) return { ...kept, stale: false };
  // The shared forecast first; only spots it lacks (new since its last run) are asked for directly.
  let shared = null;
  let late = null; // the shared forecast when its next run is overdue
  if (sharedUrl) {
    shared = await readShared(sharedUrl, areas, fetcher); // null: ask Open-Meteo below
    if (shared && now() - Date.parse(shared.asOf) >= sharedMaxH(shared) * 3600000) { late = shared; shared = null; }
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
    // No answer for the new ones: everywhere else still has its forecast, and those few wait for the next run.
    else if (some(shared)) fresh = shared;
  }
  if (fresh) { await keepSnapshot(storage, fresh); return { ...fresh, stale: false }; }
  // Open-Meteo failed. Backup: MET Norway refreshes the hours ahead inside the
  // last good Open-Meteo forecast (it has no past weather of its own).
  const base = kept?.base ?? kept;
  if (some(base) && now() - Date.parse(base.asOf) < BACKUP_BASE_H * 3600000) {
    const backup = await metnoSnapshot(base, [...need].filter((k) => base.byKey[k]), fetcher, now, timezone);
    if (backup) { await keepSnapshot(storage, backup); return { ...backup, stale: false }; }
  }
  // Refresh failed: the newest good snapshot from the last 12 hours, kept here or shared.
  const last = [late, kept].filter((s) => some(s) && young(s)).sort((a, b) => Date.parse(b.asOf) - Date.parse(a.asOf))[0];
  return last ? { ...last, stale: true } : null;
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

