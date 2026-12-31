// The phone owner's whole reptile and frog history on iNaturalist, worked
// through by itself (Lucas, 24 Dec 2026): for every sighting, the weather at
// that hour and which of our spots it was at, if the position settles it.
//
// These are finds, not walks. They carry no search time and no misses, so they
// never count as a walk, never feed the scores and are never guessed at: an
// unclear one stays unplaced. Kept on this phone only. The weather service is
// asked about a rounded place, never the sighting's own position.
import { cachedFindObs } from './inat-life.js';
import { readSpotOf } from './inat-assign.js';
import { readWalkOf, readPicks, unagreed, walkOf } from './inat-walks.js';
import { metresBetween, readStore, writeStore } from './log-core.js';
import { metresToPath, nightDate, pastWeatherUrl } from './walk-core.js';
import { dayLengthMin } from './scoring/astro.js';
import { forecastUrl, nightInputs } from './scoring/weather.js';

export const FIND_WX_KEY = 'hf.findWeather.v1';
const KEEP = ['tempWindow', 'rain72', 'rain24', 'rhWindow', 'windMax', 'gustMax', 'rainDuring', 'cloudWindow', 'rain240', 'meanMin10', 'moonlight'];
/** Weather lookups per app open. A long history fills in over a few opens, newest first. */
const PER_OPEN = 150;
const AT_ONCE = 4;
const NEAR_TRAIL_M = 250; // of a spot's mapped track (judgement)
const CLEAR_M = 150; // this much nearer one spot than the next settles it
const MAX_ACC_M = 300; // a vaguer position than this is not placed
const SAME_M = 1000; // same animal within this and 3 hours: one find
const HOUR = 3600000;

/** Rounded place for the weather service: about 1 km, or 10 km when iNaturalist scrambled it. */
export const coarse = (o) => { const dp = o.hidden ? 1 : 2; return { lat: Number(o.lat.toFixed(dp)), lng: Number(o.lng.toFixed(dp)) }; };
const wxKey = (o) => { const c = coarse(o); return [o.id, o.at, c.lat, c.lng].join('|'); };
const canLookUp = (o) => Boolean(o.at && Date.parse(o.at)) && typeof o.lat === 'number';

/**
 * Weather for the hour of a sighting. `om` is asked for in UTC, so this works
 * for a sighting anywhere and across daylight saving.
 * day: well after sunrise and over an hour before sunset.
 */
export function findInputs(om, o) {
  const t = Date.parse(o.at);
  const iso = new Date(t).toISOString();
  const h = Number(iso.slice(11, 13));
  const w = nightInputs(om, iso.slice(0, 10), { start: `${h}:00`, end: `${h + 1}:00` }, coarse(o));
  const next = om.daily.sunset.map((s) => Date.parse(`${s}Z`)).filter((s) => s > t).sort((a, b) => a - b)[0];
  const toSunset = (next - t) / HOUR;
  // The day it was found in, by the sun: the times here are in UTC, so a clock day would be the wrong one.
  const light = dayLengthMin(iso.slice(0, 10), o.lat, o.lng) * 60000;
  const set = next && t < next - light ? next - 24 * HOUR : next;
  const rose = set - light;
  const heat = om.hourly.time.flatMap((x, i) => { const at = Date.parse(`${x}Z`); const v = om.hourly.temperature_2m[i]; return at >= rose && at <= set && Number.isFinite(v) ? [v] : []; });
  const sun = { dayMax: heat.length ? Math.max(...heat) : null, dayPart: set ? Math.min(1, Math.round(((t - rose) / light) * 100) / 100) : null };
  return { ...sun, ...Object.fromEntries(KEEP.map((k) => [k, w[k] ?? null])), day: next ? toSunset > 1 && toSunset < 14 : null };
}

/**
 * Work out the weather of every sighting that does not have it yet.
 * @returns {Promise<{done: number, left: number}>}
 */
export async function fillFindWeather(obs, { today, store = globalThis.localStorage, fetcher = (u) => fetch(u), now = Date.now(), limit = PER_OPEN }) {
  const had = readStore(store, FIND_WX_KEY, {});
  const can = obs.filter(canLookUp);
  const keep = Object.fromEntries(can.map((o) => [wxKey(o), had[wxKey(o)]]).filter(([, v]) => v));
  // Sightings from one outing share a request.
  const jobs = new Map();
  for (const o of [...can].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) {
    // Kept before every condition could go on the chart: looked up once more.
    if (keep[wxKey(o)]?.settled && 'moonlight' in keep[wxKey(o)]) continue;
    const c = coarse(o);
    const date = new Date(o.at).toISOString().slice(0, 10);
    const k = `${date}|${c.lat}|${c.lng}`;
    if (!jobs.has(k)) jobs.set(k, { date, c, obs: [] });
    jobs.get(k).obs.push(o);
  }
  const queue = [...jobs.values()].slice(0, limit);
  let stop = false;
  const work = async () => {
    while (queue.length && !stop) {
      const { date, c, obs: these } = queue.shift();
      try {
        // Sunset of the day after is needed to tell day from night.
        const res = await fetcher(pastWeatherUrl(forecastUrl(c.lat, c.lng, 'GMT'), date, today));
        if (res.status === 429) { stop = true; return; }
        const om = res.ok ? await res.json() : null;
        if (!om?.hourly?.time || !om.daily?.time) continue;
        for (const o of these) {
          const wx = findInputs(om, o);
          if (Number.isFinite(wx.tempWindow)) keep[wxKey(o)] = { ...wx, settled: now > Date.parse(o.at) + 12 * HOUR };
        }
      } catch (err) {
        console.info('[habitat-finder] weather of a sighting not available', err.message);
        if (globalThis.navigator?.onLine === false) stop = true;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  writeStore(store, FIND_WX_KEY, keep);
  const done = can.filter((o) => keep[wxKey(o)]).length;
  return { done, left: can.length - done };
}

/**
 * The spot a sighting was at: { id, m } when it is close to one spot's mapped
 * track and clearly nearer than any other, { near: [ids] } when two fit, or null.
 * @param {{id: string, paths: number[][][]}[]} spots
 */
export function spotOf(o, spots) {
  if (o.hidden || typeof o.lat !== 'number' || (o.acc ?? 0) > MAX_ACC_M) return null;
  const p = [o.lat, o.lng];
  const near = spots.filter((s) => s.paths.length).map((s) => ({ id: s.id, m: Math.min(...s.paths.map((l) => metresToPath(p, l))) })).sort((a, b) => a.m - b.m);
  const slack = o.acc ?? 0;
  if (!near.length || near[0].m > NEAR_TRAIL_M + slack) return null;
  if (near[1] && near[1].m - near[0].m <= Math.max(CLEAR_M, slack * 2)) return { near: near.filter((s) => s.m - near[0].m <= Math.max(CLEAR_M, slack * 2)).map((s) => s.id) };
  return { id: near[0].id, m: Math.round(near[0].m) };
}

/** Degrees, well over a kilometre: further from the box round a track than this, spotOf() never picks it. */
const FAR = 0.02;
/** Spots with a track near one of this phone's sightings: the only ones whose lines placing them needs. */
export function spotsNearFinds(spots, boundsOf, store = globalThis.localStorage) {
  const at = cachedFindObs(store).filter((o) => !o.hidden && typeof o.lat === 'number');
  if (!at.length) return [];
  return spots.filter((s) => boundsOf(s.id).some(([[south, west], [north, east]]) => at.some((o) => o.lat > south - FAR && o.lat < north + FAR && o.lng > west - FAR && o.lng < east + FAR))).map((s) => s.id);
}

/**
 * Everything worked out about this phone's sightings, newest first.
 * @param {object} o { speciesByTaxon, spots: [{id, paths}], walks: [{log, loc, trails}], store }
 * @returns {object[]} [{ id, ids, speciesId, at, date, wx, day, hidden, spot, walkId, pending, url }]
 */
export function placedFinds({ speciesByTaxon, spots = [], walks = [], store = globalThis.localStorage }) {
  const weather = readStore(store, FIND_WX_KEY, {});
  const chosen = readWalkOf(store);
  const picks = readPicks(store);
  const atSpot = readSpotOf(store);
  const out = [];
  for (const o of cachedFindObs(store)) {
    if (unagreed(o)) continue;
    const t = o.taxon;
    const speciesId = speciesByTaxon.get(t.id) ?? t.up.map((a) => speciesByTaxon.get(a)).filter(Boolean).at(-1) ?? null;
    if (!speciesId) continue;
    const date = o.at ? nightDate(o.at) : o.on;
    const nearby = walks.filter((w) => Math.abs(Date.parse(w.log.date) - Date.parse(date)) <= 86400000);
    const whose = o.at && picks[o.id] !== 'remove' ? walkOf(o, nearby, chosen[o.id]) : null;
    // The same animal again on the same night and patch is still one find.
    const same = out.find((r) => r.speciesId === speciesId && r.date === date && (whose?.id ? r.walkId === whose.id : !r.walkId && !o.hidden && !r.hidden && r.pos && typeof o.lat === 'number' && o.at && r.at && Math.abs(Date.parse(o.at) - Date.parse(r.at)) <= 3 * HOUR && metresBetween(r.pos, [o.lat, o.lng]) <= SAME_M));
    if (same) { same.ids.push(o.id); continue; }
    const { day = null, settled, ...wx } = (canLookUp(o) && weather[wxKey(o)]) || {};
    out.push({
      id: o.id, ids: [o.id], speciesId, at: o.at, date, wx: Object.keys(wx).length ? wx : null, day, hidden: o.hidden,
      pos: typeof o.lat === 'number' ? [o.lat, o.lng] : null, spot: atSpot[o.id] === 'none' ? null : atSpot[o.id] ? { id: atSpot[o.id], m: null } : spotOf(o, spots), walkId: whose?.id ?? null, pending: whose?.pending ?? null,
      url: `https://www.inaturalist.org/observations/${o.id}`
    });
  }
  return out.sort((a, b) => (b.at || b.date).localeCompare(a.at || a.date));
}

/** One species' finds on the conditions chart: walks gain the finds made on them, the rest stand alone. */
export function addFinds(rows, finds, { speciesId, inputs, valueAt, fitOf, dayAnimal = false }) {
  const mine = finds.filter((f) => f.speciesId === speciesId);
  const usable = (f) => f.wx && inputs.every((k) => Number.isFinite(f.wx[k]));
  const value = (f) => { const v = valueAt(f.wx); return { wx: f.wx, v, fit: fitOf(v) }; };
  const used = new Set();
  const out = rows.map((r) => {
    const f = mine.find((x) => x.walkId === r.id);
    if (!f) return r;
    used.add(f.id);
    // With no times on the walk, the sighting's own hour beats the usual hours.
    const better = !r.timed && usable(f) ? { ...value(f), timed: true, findTime: f.at } : {};
    return { ...r, ...better, how: 'seen', lives: true, inat: f };
  });
  const alone = mine.filter((f) => !used.has(f.id));
  return {
    rows: out,
    // A find by day is out of a night animal's hours, but a day animal's own.
    finds: alone.filter(usable).map((f) => ({ ...f, ...value(f), ...(dayAnimal ? { day: false } : {}) })),
    noTime: alone.filter((f) => !f.at).length,
    noWeather: alone.filter((f) => f.at && !usable(f)).length
  };
}

/** How much of the history has been worked out, for the life list. */
export function findSummary(finds) {
  return { total: finds.length, weather: finds.filter((f) => f.wx).length, spot: finds.filter((f) => f.spot?.id).length, walk: finds.filter((f) => f.walkId).length };
}
