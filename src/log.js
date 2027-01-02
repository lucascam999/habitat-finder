// Log tab (layout C, live walk mode, built overnight 19 Dec 2026 from
// mockups/log-intel/log-c.png; Lucas can swap to A or B in the morning).
//
// Start a walk at a spot and tap species as you find them; finish and the
// walk saves with its blanks, a weather snapshot and the model's predictions
// for calibration. Past walks can be added after the fact. Walks logged here
// live on this phone (localStorage) next to the walks in data/walk-logs.json.

import { speciesLink } from './species-link.js';
import { taxonMap } from './scoring/local.js';
import {
  ACTIVE_KEY, LOGS_KEY, canHear, heardAs, hoursBetween, logId, logsToCsv, nextHow, readStore,
  spotTargets, toGpx, toSchemaRecord, trackKm, weatherLine, writeStore
} from './log-core.js';
import {
  addDays, clockText, coveredKm, findPoints, hourlyRows, localIso, localTime, nightDate, pastWeatherUrl, pinFinds, slimScore, sunsetMinutes, weatherSpan,
  timingFor, walkTimes, walkWindows, windowInputs
} from './walk-core.js';
import { LEARN_KEY, learnFromWalks, mergeLogs } from './scoring/learn.js';
import { biggestShifts } from './walk-species.js';
import { photoUrl } from './species-photos.js';
import { microExport, microOf, sinceSunset } from './microhabitat.js';
import { createTracker } from './gps.js';
import { walkRecorder } from './native.js';
import { frogMatcher, placeCaptures, readFrogid, writeFrogid } from './frogid.js';
import { canCheckFrogid, FROGID_ERRORS, frogidLine, getFrogidUser, lastFrogidCheck, syncFrogid } from './frogid-profile.js';
import { PLACE_V, lookupPlace, placeKey } from './walk-place.js';
import { miniMap } from './walk-map.js';
import { conditionsChart } from './intel.js';
import { targetMark } from './marks.js';
import { joinThree, threeUrl, walkInputs } from './walk-conditions.js';
import { fitNodes, nightFit } from './walk-fit.js';
import { patternNodes, reviewNodes, tapChips } from './walk-review.js';
import { findPatterns, handover, walkRow } from './walk-patterns.js';
import { forecastUrl, nightInputs } from './scoring/weather.js';
import * as photoStore from './photo-store.js';
import { cachedFindObs, cachedInatLife, getInatUser, isOwner, refreshInatLife, repoWalksFor } from './inat-life.js';
import { assign, pendingCard, toAssign } from './inat-assign.js';
import { placedFinds, spotsNearFinds } from './inat-finds.js';
import { addFromInat, cachedWalkObs, readPicks, readWalkOf, refreshWalkObs, setPick, setWalkOf, walkOf, walkSightings } from './inat-walks.js';
import { backupOn, logsChanged } from './backup.js';
import { home as startPoint } from './home.js';
import { JOINED_KEY, readJoined } from './shared-core.js';
import { joinedCard, peopleCard } from './sharing-ui.js';
import { openYear, parkName, yearsWith } from './year.js';
import { nearestTrail } from './nearest-trail.js';
import { trailPicker, trailRows } from './trail-picker.js';
import * as L from '../vendor/leaflet/leaflet.esm.js';

const OTHER = '__other';
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'place';
import { localDate } from './scoring/live.js';
import { LOGGED_WINDOW } from './scoring/day.js';
import * as calib from './scoring/calibrate.js';

const trackLabel = (t) => `${trackKm(t)} km, ${t.length} point${t.length === 1 ? '' : 's'}`;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

function nowTime() {
  return new Date().toISOString();
}

function clock(iso) {
  return new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase();
}

function longDate(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
}

function monthLabel(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
}

function elapsed(startIso) {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(startIso)) / 60000));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const latest = new WeakMap(); // the Log now showing in each place

/**
 * Mount the Log tab.
 * @param {HTMLElement} root
 * @param {object} data   Loaded datasets.
 * @param {object} ctx  { getScorer(), storage, walkMap() -> createWalkMap() result, kmTo(spot),
 *   geolocation, getTargets(), lines (route-lines.js), sharing (sharing.js) or null }
 */
export function renderLog(root, data, ctx = {}) {
  const storage = ctx.storage || window.localStorage;
  const getScorer = ctx.getScorer || (() => null);
  const spots = new Map(data.spots.map((s) => [s.id, s]));
  const species = new Map(data.species.map((s) => [s.id, s]));
  const spotName = (id) => spots.get(id)?.name || (active()?.spotId === id && active().title) || id;
  // Where a walk was: a spot, or a place Lucas named and pinned himself.
  // A spot taken out of the app since: its id read as words, and said so.
  const goneName = (id) => `${String(id || 'Unknown spot').replace(/-dusk$/, '').split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')} (no longer listed)`;
  const whereName = (log) => log.place?.name || spots.get(log.spotId)?.name || log.joined?.title || goneName(log.spotId);
  function myPlaces() {
    const byName = new Map();
    for (const l of localLogs()) if (l.place?.name) byName.set(l.place.name, l.place);
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  const speciesName = (id) => species.get(id)?.commonName || id;
  const repoLogs = repoWalksFor(data, storage).map((l) => ({ ...l, origin: 'repo' }));
  let timer = null;
  let view = 'home'; // home | past | review | patterns
  let reviewId = null;
  let asking = false; // the after-walk checklist is open
  let busy = false;
  let chosenId = null; // the trail a person picked, never one filled in for them
  const geo = ctx.geolocation === undefined ? globalThis.navigator?.geolocation : ctx.geolocation;

  const localLogs = () => readStore(storage, LOGS_KEY, []).map((l) => (Array.isArray(l.found) ? l : { ...l, found: [] }));
  const saveLocal = (logs) => { const ok = writeStore(storage, LOGS_KEY, logs); if (ok) logsChanged(); return ok; };
  const backedUp = () => backupOn(storage);
  const active = () => readStore(storage, ACTIVE_KEY, null);
  const setActive = (w) => writeStore(storage, ACTIVE_KEY, w);
  const walkMap = () => ctx.walkMap?.() ?? null;
  const targets = () => [...(ctx.getTargets?.() || [])];
  const profiles = new Map((data['activity-profiles'] || []).map((p) => [p.id, p]));

  // Resumes by itself after a reload: the walk in progress is in storage.
  let onFix = () => {};
  const tracker = createTracker({ geo, recorder: walkRecorder(), get: active, set: setActive, onUpdate: () => onFix() });

  function allLogs() {
    const local = localLogs().map((l) => ({ ...l, origin: l.editsRepo ? 'edited' : 'phone' }));
    // A walk from the repo that was edited on this phone shows the phone copy.
    const editedIds = new Set(local.map((l) => l.id));
    return [...repoLogs.filter((l) => !editedIds.has(l.id)), ...local].sort((a, b) => b.date.localeCompare(a.date) || (b.startedAt || '').localeCompare(a.startedAt || ''));
  }

  // Walks someone else recorded and he was on. Shown in the Log and counted on
  // the life list, but never edited here, and kept out of patterns and scores.
  const joinedLogs = () => readJoined(storage).map((l) => ({ ...l, origin: 'joined' }));
  const everyLog = () => [...allLogs(), ...joinedLogs()].sort((a, b) => b.date.localeCompare(a.date) || (b.startedAt || '').localeCompare(a.startedAt || ''));

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  // Photo strip: thumbnails for a log (or the walk in progress, 'active'),
  // loaded from IndexedDB after the view draws. Tap a thumbnail to open it.
  function photoStrip(id, { removable = false } = {}) {
    const strip = el('div', { class: 'lg-photos', 'data-photos-for': id });
    photoStore.photosFor(id).then((list) => {
      for (const p of list) {
        const url = URL.createObjectURL(p.blob);
        const img = el('img', { src: url, alt: 'Walk photo', loading: 'lazy' });
        const link = el('a', { href: url, target: '_blank', rel: 'noopener', class: 'lg-photo' }, img);
        const cell = el('div', { class: 'lg-photo-cell' }, link);
        if (removable) {
          const x = el('button', { type: 'button', class: 'lg-photo-x', 'aria-label': 'Remove photo' }, '\u00d7');
          x.addEventListener('click', () => photoStore.removePhoto(p.id).then(() => cell.remove()));
          cell.append(x);
        }
        strip.append(cell);
      }
    }).catch(() => {});
    return strip;
  }

  function photoButton(onFiles, label = 'Add photos') {
    const input = el('input', { type: 'file', accept: 'image/*', multiple: true, class: 'lg-file', 'aria-label': label });
    input.addEventListener('change', () => { if (input.files?.length) onFiles([...input.files]); input.value = ''; });
    return el('label', { class: 'chip lg-photo-btn' }, input, el('span', { 'aria-hidden': 'true' }, label));
  }

  // Where the phone is now, as the first point of a find. Null without a good fix.
  function herePoint() {
    const p = tracker.here();
    return p ? [[Math.round(p.lat * 1e6) / 1e6, Math.round(p.lng * 1e6) / 1e6, nowTime(), 'gps']] : null;
  }

  // The animal last tapped gets the quick microhabitat taps under it.
  let shown = null;
  /** Reptile and frog records near a spot, the most recorded first when lists are sorted by it. */
  function recordsAt(spotId) {
    const here = (data['local-records'] || []).find((r) => r.id === spotId);
    // Its area has not loaded yet: how often each is recorded over every spot.
    return here ? new Map(here.species.map((x) => [x.id, x.allTime])) : new Map(Object.entries(data.everySpot?.recordCounts ?? {}));
  }
  // The tiles keep their places while they are tapped: found first as the list was opened.
  let tiles = { key: null, ids: [] };
  // Species tiles: tap cycles not found, heard (frogs only), seen. Seen tiles get a count.
  function findsGrid(spotId, finds, onChange, { stamp = false, part = null, key = spotId } = {}) {
    if (tiles.key !== key) {
      // What was found, then what is out at this time of day, then the most recorded here (Lucas, 2 Jan 2027).
      const records = recordsAt(spotId);
      const away = (id) => Number(part !== null && (species.get(id)?.group === 'dusk') !== (part === 'day'));
      tiles = { key, ids: spotTargets(spots.get(spotId)).map((t) => t.speciesId).sort((a, b) => Number(Boolean(finds[b])) - Number(Boolean(finds[a])) || away(a) - away(b) || (records.get(b) ?? 0) - (records.get(a) ?? 0)) };
    }
    const ids = [...Object.keys(finds).filter((id) => !tiles.ids.includes(id)), ...tiles.ids];
    const grid = el('div', { class: 'lg-grid', role: 'group', 'aria-label': 'Species found' });
    for (const id of ids) {
      const f = finds[id];
      const tile = el('button', {
        type: 'button', class: `lg-sp ${f ? `on ${f.how}` : ''}`, 'data-species': id, 'aria-pressed': String(!!f),
        'aria-label': `${speciesName(id)}: ${f ? heardAs(f) : 'not found'}. Tap to change.`
      },
      el('span', { class: 'lg-sp-name' }, speciesName(id)),
      el('span', { class: 'lg-sp-state' }, f ? `${heardAs(f)}${f.count > 1 ? ` x${f.count}` : ''}${f.at ? ` ${clock(f.at)}` : ''}` : canHear(species.get(id)) ? 'tap: heard, seen' : 'tap if seen'));
      tile.addEventListener('click', () => {
        const how = nextHow(f?.how, canHear(species.get(id)));
        const pts = f?.pts || (stamp ? herePoint() : null);
        shown = how ? id : null;
        if (how) finds[id] = { ...(f?.tags ? { tags: f.tags } : {}), how, count: how === 'seen' ? 1 : undefined, ...(stamp || f?.at ? { at: f?.at || nowTime() } : {}), ...(pts ? { pts } : {}) };
        else delete finds[id];
        onChange();
      });
      const cell = el('div', { class: 'lg-cell' }, tile);
      if (f?.how === 'seen') {
        const plus = el('button', { type: 'button', class: 'lg-count', 'aria-label': `One more ${speciesName(id)}` }, '+1');
        plus.addEventListener('click', () => { f.count = (f.count || 1) + 1; const pts = stamp && herePoint(); if (pts) f.pts = [...(f.pts || []), ...pts]; onChange(); });
        cell.append(plus);
      }
      grid.append(cell);
      if (stamp && f && shown === id) {
        grid.append(el('div', { class: 'lg-micro', 'data-micro': id }, el('div', { class: 'meta' }, 'Optional: tap any that fit. Look, don\u2019t move anything.'),
          tapChips(f.tags, (tags) => { if (Object.keys(tags).length) f.tags = tags; else delete f.tags; onChange(); }, canHear(species.get(id)))));
      }
    }
    return grid;
  }

  function addSpeciesField(finds, onChange, { stamp = false } = {}) {
    const listId = 'lg-species-list';
    const input = el('input', { type: 'text', class: 'lg-input', list: listId, placeholder: 'Add another species', 'aria-label': 'Add another species', autocomplete: 'off' });
    const opts = el('datalist', { id: listId }, ...[...species.values()].sort((a, b) => a.commonName.localeCompare(b.commonName)).map((s) => el('option', { value: s.commonName })));
    const pick = () => {
      const s = [...species.values()].find((x) => x.commonName.toLowerCase() === input.value.trim().toLowerCase());
      if (s && !finds[s.id]) {
        const pts = stamp && herePoint();
        finds[s.id] = { how: 'seen', count: 1, ...(stamp ? { at: nowTime() } : {}), ...(pts ? { pts } : {}) };
        onChange();
      }
    };
    input.addEventListener('change', pick);
    return el('div', { class: 'lg-add' }, input, opts);
  }

  let trails = null;
  function wherePicker(o) {
    trails ||= trailRows(spots.values());
    return trailPicker({ rows: trails, ...o });
  }

  // The nearest trail to the phone, for a walk starting now. Asked for only
  // while the bar is on screen, and again once the last answer is old.
  const NEAR_KEEP_MS = 2 * 60000;
  let near = null; // { at, state: 'finding' | 'found' | 'none' | 'off' | 'unknown', id, m }
  let onNear = () => {};
  function findNear() {
    if (near && (near.state === 'finding' || Date.now() - near.at < NEAR_KEEP_MS)) return;
    const done = (state, hit) => { near = { at: Date.now(), state, ...hit }; onNear(); };
    if (!geo) { done('off'); return; }
    done('finding');
    geo.getCurrentPosition(async ({ coords }) => {
      try {
        const hit = await nearestTrail({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }, data.spots, ctx.lines);
        done(hit ? 'found' : 'none', hit);
      } catch (err) {
        console.warn('[habitat-finder] nearest trail skipped', err);
        done('unknown');
      }
    }, (err) => done(err.code === 1 ? 'off' : 'unknown'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }
  const farText = (m) => (m < 975 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(1)} km`);
  const nearText = () => ({
    finding: 'Finding your nearest trail...',
    found: near?.m < 50 ? 'Nearest trail: you are at it.' : `Nearest trail, ${farText(near?.m)} away.`,
    none: 'No trail within 2 km of you. Type a name, or tap the arrow for the list.',
    off: 'Location is off. Type a name, or tap the arrow for the list.',
    unknown: 'Could not get your location. Type a name, or tap the arrow for the list.'
  }[near?.state] || '');

  // Name a new place and drop a pin on a small map. Coordinates are kept to
  // 4 decimals (about 10 m) and export as spot leads for the data work.
  function placePicker(onChange) {
    const name = el('input', { type: 'text', class: 'lg-input', placeholder: 'Place name, eg Lane Cove River at Fullers Bridge', 'aria-label': 'Place name', maxlength: '80' });
    const where = el('span', { class: 'meta', 'data-pin': '' }, 'Tap the map to drop a pin.');
    const box = el('div', { class: 'lg-pinmap', role: 'application', 'aria-label': 'Map: tap to drop a pin' });
    const state = { name: '', lat: null, lng: null };
    let map = null;
    let marker = null;
    const setPin = (lat, lng) => {
      state.lat = Math.round(lat * 1e4) / 1e4;
      state.lng = Math.round(lng * 1e4) / 1e4;
      where.textContent = `Pin at ${state.lat}, ${state.lng}`;
      if (map) {
        if (marker) marker.setLatLng([state.lat, state.lng]);
        else marker = L.circleMarker([state.lat, state.lng], { renderer: L.svg(), radius: 9, color: 'var(--cruise-ink)', weight: 2, fillColor: 'var(--cruise)', fillOpacity: 1 }).addTo(map);
      }
      onChange(state);
    };
    name.addEventListener('input', () => { state.name = name.value.trim(); onChange(state); });
    const locate = el('button', { type: 'button', class: 'chip' }, 'Use my location');
    locate.addEventListener('click', () => {
      const geo = globalThis.navigator?.geolocation;
      if (!geo) { where.textContent = 'Location is not available here. Tap the map instead.'; return; }
      geo.getCurrentPosition((pos) => { setPin(pos.coords.latitude, pos.coords.longitude); map?.setView([state.lat, state.lng], 15); },
        () => { where.textContent = 'Could not get your location. Tap the map instead.'; }, { enableHighAccuracy: true, timeout: 15000 });
    });
    // Leaflet needs the box in the page before it can size itself.
    requestAnimationFrame(() => {
      if (!box.isConnected) return;
      map = L.map(box, { zoomControl: true, attributionControl: true }).setView([startPoint().lat, startPoint().lng], 11);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'hf-plain-tiles', attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));
    });
    return { el: el('div', { class: 'lg-place' }, name, box, el('div', { class: 'lg-gps-row' }, where, locate)), state };
  }

  // Everything worked out about a saved walk: weather, scores, surroundings.
  // Walks that came with the app are read only, so theirs is kept in memory.
  const derived = new Map();
  function withDerived(log) {
    return derived.has(log.id) ? { ...log, ...derived.get(log.id) } : log;
  }
  function keepDerived(id, patch) {
    const fresh = localLogs();
    const i = fresh.findIndex((l) => l.id === id);
    if (i < 0 && id.startsWith('joined-')) { writeStore(storage, JOINED_KEY, readJoined(storage).map((l) => (l.id === id ? { ...l, ...patch } : l))); return; }
    if (i < 0) { derived.set(id, { ...derived.get(id), ...patch }); return; }
    fresh[i] = { ...fresh[i], ...patch };
    saveLocal(fresh);
  }
  const getLog = (id) => { const l = everyLog().find((x) => x.id === id); return l ? withDerived(l) : null; };

  // What the app was showing for a spot, saved so a later review compares with
  // the score as it stood, not one worked out in hindsight.
  function scoreNow(spotId, kind) {
    const scorer = getScorer();
    const row = scorer?.rows.get(spotId);
    if (!row) return null;
    const spot = spots.get(spotId);
    const km = ctx.kmTo?.(spot) ?? null;
    return { kind, savedAt: nowTime(), date: scorer.date, forecastAsOf: scorer.status().forecastAsOf, km, ...slimScore(row.score, scorer.site(spotId, km, scorer.partsFor(spot, 'all')[0])?.ten ?? null), weather: scorer.inputsNear(spot.location, 'frogs') };
  }

  // The weather for the last hours is still a forecast until the next day.
  const settledBy = (log) => Date.parse(log.endedAt || `${log.date}T13:00:00Z`) + 12 * 3600000;
  // Weather from one forecast alone (walks before 3 Jan 2027, or a request that failed) is read again from three.
  const oneForecast = (log) => Boolean(log.weatherAt) && !['shared', 'three', 'archive'].includes(log.weatherFrom) && Date.parse(localDate()) - Date.parse(log.date) <= 80 * 86400000;
  function staleParts(log) {
    const timed = Boolean(log.startedAt && log.endedAt);
    const weather = !log.weatherAt && !(log.weatherNote && !timed)
      ? true : Boolean(log.weatherAt) && (!log.nightWx || oneForecast(log) || (log.weatherSettled === false && Date.now() > settledBy(log)));
    return {
      weather,
      score: spots.has(log.spotId) && Boolean(getScorer()) && (!log.after || weather),
      place: Boolean(findPoints(log).length || log.drawn?.length || log.track?.length > 1) && (log.where?.key !== placeKey(log) || log.where.part || log.where.v !== PLACE_V)
    };
  }

  // Added after saving, so a slow network never holds up the save.
  const working = new Map();
  function enrich(id) {
    if (!working.has(id)) working.set(id, enrichNow(id).finally(() => working.delete(id)));
    return working.get(id);
  }
  async function enrichNow(id) {
    const log = getLog(id);
    if (!log) return;
    const spot = spots.get(log.spotId);
    const loc = spot?.location || (log.place ? { lat: log.place.lat, lng: log.place.lng } : null);
    const need = staleParts(log);
    const scorer = getScorer();
    const patch = {};
    if (loc && (need.weather || need.score)) {
      try {
        const url = pastWeatherUrl(forecastUrl(loc.lat, loc.lng), log.date, localDate());
        const shared = spot ? await scorer?.recentForecast?.(spot, log.date).catch(() => null) : null;
        const ask = async (u) => { const res = await fetch(u); return res.ok ? res.json() : null; };
        const three = shared ? null : threeUrl(url, log.date);
        const joined = three ? joinThree(await ask(three).catch(() => null), loc.lng) : null;
        // One forecast alone never replaces a walk's weather that is already there and settled.
        const om = shared || joined || (oneForecast(log) && log.weatherSettled !== false && log.nightWx && (log.after || !spot) ? null : await ask(url));
        if (om?.hourly?.time && om.daily?.time) {
          const timed = log.startedAt && log.endedAt;
          const windows = timed ? walkWindows(log.date, log.startedAt, log.endedAt, sunsetMinutes(om, log.date)) : null;
          const frogs = (data['scoring-model'] || []).find((g) => g.id === 'frogs')?.window || { start: '20:00', end: '23:00' };
          patch.weather = (windows && windowInputs(om, log.date, windows.night || windows.dusk, loc)) || nightInputs(om, log.date, frogs, loc);
          patch.nightWx = walkInputs(om, log, loc, { night: frogs, dusk: LOGGED_WINDOW });
          patch.weatherAt = nowTime();
          patch.weatherFrom = shared ? 'shared' : joined ? 'three' : url.includes('archive-api') ? 'archive' : 'forecast';
          patch.weatherSettled = Date.now() > settledBy(log);
          if (timed) patch.hourly = hourlyRows(om, log.date, log.startedAt, log.endedAt, loc);
          if (spot && scorer) {
            const past = await scorer.scorePast({ spot, om, date: log.date, windows, km: log.before?.km ?? ctx.kmTo?.(spot) ?? null, walkId: log.id });
            if (past) {
              patch.after = { at: nowTime(), ten: past.ten, weather: past.weather, standard: slimScore(past.standard), own: slimScore(past.own) };
              if (!log.targets?.length) {
                const row = log.date === scorer.date ? scorer.rows.get(spot.id) : null;
                patch.targets = calib.targetsFromScore(row?.score || past.standard);
                patch.modelVersion = calib.MODEL_VERSION;
                patch.targetsLater = !row; // worked out afterwards, so never shown as "at the time"
              }
            }
          }
        }
      } catch (err) {
        console.warn('[habitat-finder] log weather skipped', err);
      }
      patch.weatherTried = true;
    }
    if (need.place) {
      try {
        const where = await lookupPlace(log);
        if (where) patch.where = where;
      } catch (err) {
        console.warn('[habitat-finder] habitat of finds skipped', err);
      }
    }
    // The walk may have been edited while this was loading: then leave it, the
    // edit starts its own lookup.
    const now = getLog(id);
    if (!now || now.date !== log.date || now.spotId !== log.spotId || now.startedAt !== log.startedAt || now.endedAt !== log.endedAt) return;
    if (patch.where && placeKey(now) !== patch.where.key) delete patch.where;
    keepDerived(id, patch);
    if (view === 'home' && !active()) draw();
  }

  function saveWalk({ spotId, place, date, hours, method, finds, otherFinds, notes, startedAt, endedAt, track, before }) {
    const logs = localLogs();
    const taken = new Set([...repoLogs, ...logs].map((l) => l.id));
    // Walks at Lucas's own places keep a made-up spotId plus place (schema, PR 49).
    const sid = spotId || `place-${slug(place.name)}`;
    const id = logId(date, sid, taken);
    logs.push({
      id, date, spotId: sid, ...(place ? { place } : {}), hours, method,
      found: foundFrom(finds),
      ...(otherFinds ? { otherFinds } : {}),
      ...(notes ? { notes } : {}),
      targets: [], modelVersion: 'pending', source: 'Logged in the Herp Finder app',
      ...(startedAt ? { startedAt } : {}), ...(endedAt ? { endedAt } : {}),
      ...(track?.length > 1 ? { track, km: trackKm(track) } : {}), ...(before ? { before } : {})
    });
    if (!saveLocal(logs)) {
      flash('Could not save on this phone. Storage may be full or blocked.', 'error');
      return null;
    }
    enrich(id);
    return id;
  }

  const foundFrom = (finds) => Object.entries(finds).map(([speciesId, f]) => ({ speciesId, how: f.how, ...(f.guess ? { guess: true } : {}), ...(f.inat ? { inat: f.inat } : {}), ...(f.count > 1 ? { count: f.count } : f.how === 'seen' ? { count: 1 } : {}), ...(f.at ? { at: f.at } : {}), ...(f.pts?.length ? { pts: f.pts } : {}), ...(f.tags && Object.keys(f.tags).length ? { tags: f.tags } : {}) }));

  // Save changes to an earlier walk. Walks from the repo are copied onto this
  // phone with the change (editsRepo), so they export for calibration.
  function updateWalk(original, { spotId, place, date, hours, method, finds, otherFinds, notes, startedAt, endedAt }) {
    const logs = localLogs();
    const i = logs.findIndex((l) => l.id === original.id);
    const base = i >= 0 ? logs[i] : { ...original, editsRepo: true };
    delete base.origin;
    const next = { ...base, spotId: spotId || `place-${slug(place.name)}`, date, hours, method, found: foundFrom(finds), editedAt: nowTime() };
    if (startedAt && endedAt) Object.assign(next, { startedAt, endedAt }); else { delete next.startedAt; delete next.endedAt; }
    if (place) next.place = place; else delete next.place;
    const moved = next.spotId !== base.spotId || next.date !== base.date;
    // A different night or place makes the old scores and predictions wrong.
    if (moved) { for (const k of ['before', 'targets', 'oldScore', 'weatherNote', 'where']) delete next[k]; next.targets = []; next.modelVersion = 'pending'; }
    if (moved || next.startedAt !== base.startedAt || next.endedAt !== base.endedAt) for (const k of ['nightWx', 'weather', 'weatherAt', 'weatherTried', 'weatherSettled', 'hourly', 'after']) delete next[k];
    if (otherFinds) next.otherFinds = otherFinds; else delete next.otherFinds;
    if (notes) next.notes = notes; else delete next.notes;
    if (i >= 0) logs[i] = next; else logs.push(next);
    if (!saveLocal(logs)) { flash('Could not save on this phone. Storage may be full or blocked.', 'error'); return null; }
    // An iNaturalist find he took off stays off the next time he updates.
    const kept = new Set(next.found.flatMap((f) => f.inat || []));
    if (!moved) for (const obs of (base.found || []).flatMap((f) => f.inat || [])) if (!kept.has(obs)) setPick(obs, 'remove', storage);
    derived.delete(next.id);
    enrich(next.id);
    return next.id;
  }

  // Change a few fields of a saved walk, copying one that came with the app
  // onto the phone first.
  function patchWalk(id, patch) {
    if (id.startsWith('joined-')) return false; // someone else's walk
    const logs = localLogs();
    const i = logs.findIndex((l) => l.id === id);
    const { origin, ...base } = i >= 0 ? logs[i] : { ...getLog(id), editsRepo: true };
    const next = { ...base, ...patch, editedAt: nowTime() };
    if (i >= 0) logs[i] = next; else logs.push(next);
    if (!saveLocal(logs)) { flash('Could not save on this phone. Storage may be full or blocked.', 'error'); return false; }
    derived.delete(id);
    return true;
  }

  let editing = null;
  let flashMsg = null;
  function flash(text, kind = 'ok') {
    flashMsg = { text, kind };
  }

  // ---- Views ----

  // The parts of a live walk that both the map panel and the Log page show.
  function liveParts(walk, persist) {
    // The GPS watcher writes points straight to storage, so pick them up
    // before saving anything else.
    const keep = () => { const cur = active(); if (cur?.track) walk.track = cur.track; if (cur?.before) walk.before = cur.before; setActive(walk); };
    const changed = () => { keep(); persist(); };
    const note = el('textarea', { class: 'lg-input lg-note', rows: '2', placeholder: 'Quick note: other animals, conditions', 'aria-label': 'Quick note' });
    note.value = walk.note || '';
    note.addEventListener('input', () => { walk.note = note.value; keep(); });
    return {
      keep,
      finds: () => [findsGrid(walk.spotId, walk.finds, changed, { stamp: true, part: partNow(walk), key: `${walk.startedAt} ${partNow(walk)}` }), addSpeciesField(walk.finds, changed, { stamp: true })],
      extras: () => [
        el('div', { class: 'card tile' }, el('div', { class: 'label' }, 'Quick note'), note),
        el('div', { class: 'card tile' },
          el('div', { class: 'lg-gps-row' }, el('div', { class: 'label' }, 'Photos'),
            photoButton((files) => photoStore.addPhotos('active', files).then(persist).catch(() => flash('Could not save that photo on this phone.', 'error')))),
          photoStrip('active', { removable: true }))]
    };
  }

  function toggleGps() {
    const w = active();
    if (!w) return;
    w.gps = !w.gps;
    setActive(w);
    if (w.gps) tracker.start(); else tracker.stop();
  }

  function finishWalk() {
    const walk = active();
    if (!walk) return;
    const endedAt = nowTime();
    tracker.stop();
    const id = saveWalk({
      spotId: walk.spotId, date: walk.date, hours: hoursBetween(walk.startedAt, endedAt), method: walk.method,
      finds: walk.finds, otherFinds: '', notes: walk.note || '', startedAt: walk.startedAt, endedAt, track: walk.track, before: walk.before
    });
    if (id) {
      photoStore.reassign('active', id).then((n) => { if (n) { logsChanged(); draw(); } }).catch(() => {});
      setActive(null);
      const n = Object.keys(walk.finds).length;
      flash(n ? `Walk saved with ${n} find${n === 1 ? '' : 's'}.` : 'Walk saved with nothing found.');
      openReview(id, { fresh: true });
      return;
    }
    if (walk.gps) tracker.start();
    draw({ top: true });
  }

  /** The live walk on the full-screen map. False when there is no map to show. */
  function openLiveMap() {
    const walk = active();
    const m = walkMap();
    if (!walk || !m) return false;
    let shared = liveParts(walk, () => m.redraw());
    return m.openLive({
      walk: active, spot: spots.get(walk.spotId), title: spotName(walk.spotId), tracker,
      elapsed: () => elapsed(walk.startedAt),
      found: () => foundFrom(active()?.finds || {}),
      finds: () => shared.finds(), extras: () => shared.extras(),
      onGps: () => { toggleGps(); const w = active(); if (w) Object.assign(walk, { gps: w.gps }); },
      onFinish: finishWalk,
      onList: () => { shared = null; draw({ top: true }); }
    });
  }

  function liveView(walk) {
    const parts = liveParts(walk, () => draw());
    const st = tracker.state();
    const gpsText = () => { const w = active(); const t = tracker.state(); return !w?.gps ? (w?.track?.length ? `Paused, ${trackLabel(w.track)}` : 'Off') : t.error || (w.track?.length ? trackLabel(w.track) : 'Waiting for GPS...'); };
    onFix = () => {
      const t = document.getElementById('lg-gps-state');
      if (t) t.textContent = gpsText();
      walkMap()?.update();
    };
    const gpsBtn = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!walk.gps) }, walk.gps ? 'Pause GPS' : 'Record track');
    gpsBtn.addEventListener('click', () => { toggleGps(); draw(); });
    if (walk.gps && !st.on) tracker.start();
    const open = el('button', { type: 'button', class: 'btn pri', 'data-open-live': '' }, 'Open live map');
    open.addEventListener('click', () => openLiveMap());
    const finish = el('button', { type: 'button', class: 'btn' }, 'Finish walk');
    finish.addEventListener('click', finishWalk);
    const cancel = el('button', { type: 'button', class: 'btn ghost' }, 'Discard walk');
    cancel.addEventListener('click', () => {
      if (cancel.dataset.confirm) { tracker.stop(); photoStore.removePhotos('active').catch(() => {}); setActive(null); draw({ top: true }); return; }
      cancel.dataset.confirm = '1';
      cancel.textContent = 'Tap again to discard';
      setTimeout(() => { if (cancel.isConnected) { delete cancel.dataset.confirm; cancel.textContent = 'Discard walk'; } }, 4000);
    });
    stopTimer();
    timer = setInterval(() => {
      const w = active();
      if (!w) { stopTimer(); return; }
      const t = document.getElementById('lg-elapsed');
      if (t) t.textContent = elapsed(w.startedAt);
      walkMap()?.update();
    }, 15000);
    return [
      el('div', { class: 'lg-live-head' },
        el('div', {}, el('div', { class: 'label' }, walk.method === 'cruise' ? 'Cruising' : 'Walking'), el('h2', { class: 'lg-title' }, spotName(walk.spotId))),
        el('div', { class: 'lg-clock', 'aria-label': 'Time walking' }, el('i', { class: 'lg-dot', 'aria-hidden': 'true' }), el('span', { id: 'lg-elapsed' }, elapsed(walk.startedAt)))),
      walkMap() ? open : null,
      tracker.available ? el('div', { class: 'card tile lg-gps' },
        el('div', { class: 'lg-gps-row' }, el('div', {}, el('div', { class: 'label' }, 'GPS track'), el('span', { class: 'meta', id: 'lg-gps-state' }, gpsText())), gpsBtn),
        walk.gps ? el('p', { class: 'meta' }, tracker.background || 'Keep this page open. Phones pause GPS when the screen locks.') : null) : null,
      el('p', { class: 'meta lg-help' }, 'Tap a species when you find it. For a frog, once is heard and twice is seen. Anything not tapped counts as a blank when you finish.'),
      ...parts.finds(),
      ...parts.extras(),
      finish,
      cancel
    ];
  }

  // ---- Night review and patterns ----

  /** @param {{ fresh?: boolean }} o  fresh: the walk was just finished or logged, so ask what it was like. */
  function openReview(id, { fresh = false } = {}) {
    asking = fresh;
    yearBack = null;
    walkMap()?.close();
    view = 'review';
    reviewId = id;
    openFinds.clear();
    lastAssigned = null;
    loadSightings();
    draw({ top: true });
    refreshReview(id);
    ctx.sharing?.look(id).catch(() => {});
  }
  function refreshReview(id) {
    const log = getLog(id);
    if (!log) return;
    const need = staleParts(log);
    busy = need.weather || need.score || need.place;
    if (!busy) return;
    if (view === 'review') draw();
    enrich(id).then(() => {
      // Something changed while it was working (a new route or times): once more.
      const again = getLog(id);
      const left = again && staleParts(again);
      const redo = left && again.where?.key !== placeKey(again) && left.place && !again.where?.part && globalThis.navigator?.onLine !== false && again.editedAt !== log.editedAt;
      busy = false;
      if (view === 'review' && reviewId === id) { if (redo) refreshReview(id); else draw(); }
    });
  }

  // His own iNaturalist sightings, asked for once per visit to the Log.
  const byTaxon = taxonMap(data.species);
  const trailsOf = (id) => (ctx.lines?.whole(id)?.options || []).map((o) => o.path);
  const placeOf = (log) => ({ log, loc: spots.get(log.spotId)?.location || log.place || null, trails: trailsOf(log.spotId) });
  // Which walk or spot a sighting is from goes by the mapped lines, so nothing is said until they are here.
  let linesIn = true;
  // FrogID's confirmed frogs go on the walk they were recorded on (src/frogid.js).
  const waiting = () => Object.values(readFrogid(storage)).some((c) => !c.walk || c.was);
  const frogOf = frogMatcher(data.species);
  // FrogID may move the public place of these, so only the time says which walk it was.
  const placeHidden = (c) => Boolean(c.hidden) || (c.acc === null && c.names.some((n) => species.get(frogOf(n))?.threatened));
  let frogChanges = []; // walks changed since "Refresh my data" was tapped, for its list and Undo
  function placeFrogid() {
    needLines();
    if (!linesIn || !waiting()) return;
    const mine = allLogs().filter((l) => l.origin !== 'joined').map(placeOf);
    const timed = mine.filter((w) => w.log.startedAt && w.log.endedAt);
    const walkFor = (c) => {
      const hidden = placeHidden(c);
      if (!hidden && (c.lat === null || c.lng === null)) return null;
      return walkOf({ at: c.at, lat: c.lat, lng: c.lng, acc: c.acc, hidden }, hidden ? timed : mine)?.id ?? null;
    };
    const placed = placeCaptures(readFrogid(storage), walkFor, (id) => getLog(id)?.found, frogOf);
    for (const [id, found] of placed.walks) {
      const log = getLog(id);
      const wasLocal = localLogs().some((l) => l.id === id);
      if (!patchWalk(id, { found })) return;
      const kinds = found.filter((f) => !log.found.some((x) => x.speciesId === f.speciesId && !x.guess)).map((f) => speciesName(f.speciesId));
      frogChanges.push({ id, wasLocal, before: log.found, n: placed.on.get(id), text: `${whereName(log)}, ${longDate(log.date)}: ${kinds.join(', ') || 'FrogID changed its answer'}` });
    }
    try { writeFrogid(placed.saved, storage); } catch { /* full: tried again next time, and a frog already there is not added twice */ }
    if (placed.on.size) ctx.onFrogsPlaced?.([...placed.on].map(([id, n]) => ({ name: whereName(getLog(id)), when: longDate(getLog(id).date), added: n })));
  }
  let fetching = null;
  function needLines(log) {
    const lines = ctx.lines;
    if (!lines) return;
    const cached = cachedWalkObs(storage)?.obs?.length || cachedFindObs(storage).length || waiting();
    const want = [...(log ? [log.spotId] : []), ...(cached ? [...allLogs().map((l) => l.spotId), ...spotsNearFinds(data.spots, lines.bounds, storage)] : [])].filter((id) => !lines.has(id));
    linesIn = !want.length;
    if (linesIn || fetching) return;
    fetching = lines.loadAll(want).then(() => {
      fetching = null;
      placeFrogid();
      if (want.some(lines.has) && root.isConnected && latest.get(root) === mounted && !active() && (view === 'home' || view === 'review')) draw();
    });
  }
  const NO_SIGHTINGS = { others: [], waiting: [], herps: [], more: [], pending: [], toAdd: [], unnamed: [] };
  const sightingsFor = (log) => (linesIn ? walkSightings(log, cachedWalkObs(storage), { walks: allLogs().map(placeOf), walkOf: readWalkOf(storage), list: data['notable-animals'] || [], picks: readPicks(storage), speciesByTaxon: byTaxon }) : NO_SIGHTINGS);
  let asked = false;
  function loadSightings(force = false) {
    if (asked && !force) return;
    asked = true;
    refreshWalkObs(allLogs(), { store: storage, home: startPoint(), force }).then((c) => { if (c && (view === 'review' || (view === 'home' && !active()))) draw(); });
  }
  // "Refresh my data" on Me (Lucas, 28 Dec 2026): asks iNaturalist and
  // FrogID now, and puts every reptile and frog on the walk it is from. The rest wait in "Pending observations".
  const RECENT_MS = 14 * 86400000; // why a sighting was left off is only said for new ones
  const inatNode = el('section', { class: 'card me-inat', 'aria-label': 'Your sightings' });
  let inatState = {};
  async function refreshMine() {
    if (inatState.busy) return;
    frogChanges = [];
    inatState = { busy: true };
    fillInat();
    const began = Date.now();
    const done = (state) => { inatState = state; if (!active() && (view === 'home' || view === 'review')) draw(); ctx.onInat?.(); fillInat(); };
    try {
      const frog = await syncFrogid({ store: storage, force: true });
      if (frog?.changed) { ctx.onFrogid?.(); placeFrogid(); await fetching; placeFrogid(); }
      const inat = getInatUser(storage) ? await updateFromInat(began) : {};
      // One line for each walk, with what it held before either was added.
      const walks = new Map();
      for (const w of [...frogChanges, ...(inat.added || [])]) {
        const had = walks.get(w.id);
        walks.set(w.id, had ? { ...had, n: had.n + w.n, text: `${had.text}, ${w.text.slice(w.text.lastIndexOf(': ') + 2)}` } : w);
      }
      const added = [...walks.values()].map((w) => ({ ...w, after: JSON.stringify(getLog(w.id)?.found) }));
      const n = frogChanges.reduce((t, w) => t + w.n, 0);
      const said = [
        frog?.error ? FROGID_ERRORS[frog.error] : n ? `FrogID: ${n} frog${n === 1 ? '' : 's'} added or updated.` : null,
        n && inat.none ? null : inat.text || (frog && !frog.error && !n ? 'No new frogs for your walks.' : null)
      ].filter(Boolean).join(' ');
      done({ added, text: said, off: inat.off });
      for (const w of added) await enrich(w.id); // the ground, water and plants at the new pins
    } catch (err) {
      console.warn('[habitat-finder] refresh failed', err);
      done({ text: 'Something went wrong. Try again in a moment.' });
    }
  }
  /** The iNaturalist half: { text, added, off }. */
  async function updateFromInat(began) {
    const [cache, life] = await Promise.all([refreshWalkObs(allLogs(), { store: storage, home: startPoint(), force: true }), refreshInatLife({ store: storage, force: true })]);
    if (!(life?.fetchedAt >= began) || (allLogs().length && !(cache?.fetchedAt >= began))) return { text: 'Could not reach iNaturalist. Nothing was changed. Try again with a connection.' };
    globalThis.dispatchEvent?.(new Event('hf-inat-update')); // weather and spots of the new ones
    if (!allLogs().length) return { text: 'Your life list is up to date. You have no walks yet to put sightings on.' };
    // The new sightings may need more tracks than were here before.
    for (let i = 0; i < 2; i++) { needLines(); await fetching; }
    needLines();
    if (!linesIn) return { text: 'Could not load the tracks needed to match your sightings. No walk was changed. Try again with a connection.' };
    const added = [];
    const off = [];
    for (const { id } of allLogs()) {
      const log = getLog(id);
      const s = sightingsFor(log);
      const rows = s.toAdd.filter((x) => !x.wait);
      off.push(...s.unnamed.map((x) => ({ at: x.at, text: `${x.name} (${x.exact ? 'not in the app\u2019s list' : 'no exact species yet'})` })),
        ...s.toAdd.filter((x) => x.wait).map((x) => ({ at: x.at, text: `${speciesName(x.speciesId)} (a sound nobody on iNaturalist has agreed on yet)` })));
      if (!rows.length) continue;
      const wasLocal = localLogs().some((l) => l.id === id);
      if (!patchWalk(id, { found: addFromInat(log.found, rows) })) return { text: 'Could not save on this phone. Storage may be full or blocked.', added };
      const count = new Map();
      for (const x of rows) count.set(x.speciesId, (count.get(x.speciesId) || 0) + 1);
      added.push({ id, wasLocal, before: log.found, n: rows.length,
        text: `${whereName(log)}, ${longDate(log.date)}: ${[...count].map(([sp, c]) => `${speciesName(sp)}${c > 1 ? ` x${c}` : ''}`).join(', ')}` });
    }
    const fresh = [...new Set(off.filter((x) => began - Date.parse(x.at) < RECENT_MS).map((x) => x.text))];
    const n = added.reduce((t, w) => t + w.n, 0);
    return {
      added,
      none: !n,
      text: n ? `Added ${n} sighting${n === 1 ? '' : 's'} to ${added.length === 1 ? 'a walk' : `${added.length} walks`}.` : 'No new frogs or reptiles for your walks. If you only just uploaded, give iNaturalist a little while and try again.',
      off: fresh.length ? `Not on a walk: ${fresh.join(', ')}.` : null
    };
  }
  function undoInat() {
    inatState.added.forEach(restoreWalk);
    inatState = { text: 'Taken off again.' };
    if (!active()) draw();
    ctx.onInat?.();
    fillInat();
  }
  function fillInat() {
    const st = inatState;
    const [inat, frog] = [getInatUser(storage), getFrogidUser(storage)];
    const at = inat ? cachedWalkObs(storage)?.fetchedAt : lastFrogidCheck(storage)?.at;
    const when = at ? `Checked ${localDate(undefined, new Date(at)) === localDate() ? '' : `${longDate(localDate(undefined, new Date(at)))}, `}${clockText(new Date(at).toISOString())}` : inat ? `@${inat}` : '';
    const go = el('button', { type: 'button', class: 'btn pri', 'data-refresh-mine': '', disabled: Boolean(st.busy) }, st.busy ? 'Checking...' : 'Refresh my data');
    go.addEventListener('click', refreshMine);
    const link = (text, attrs, fn) => { const b = el('button', { type: 'button', class: 'linkish', ...attrs }, text); b.addEventListener('click', fn); return b; };
    const added = st.added || [];
    const undo = added.length && added.every((w) => JSON.stringify(getLog(w.id)?.found) === w.after) ? link('Undo', { 'data-inat-undo': '' }, undoInat) : null;
    const waiting = st.text && !st.busy && linesIn ? pendingWalks().reduce((n, w) => n + w.rows.length, 0) + assignRows().length : 0;
    const pick = waiting ? link(`${waiting} pending`, { 'data-inat-assign': '' }, () => { if (!active()) { view = 'home'; draw(); } ctx.openLog?.(); root.querySelector('[data-assign-card]')?.scrollIntoView({ block: 'center' }); }) : null;
    inatNode.replaceChildren(...[
      el('div', { class: 'me-home-row' }, el('div', {}, el('b', {}, [inat && 'iNaturalist', frog && 'FrogID'].filter(Boolean).join(' and ')), el('span', { class: 'meta' }, when)), inat || canCheckFrogid() ? go : null),
      frog ? el('p', { class: 'meta', 'data-frogid-line': '' }, frogidLine(storage)) : null,
      el('div', { role: 'status' }, st.text ? el('p', { class: 'meta' }, st.text) : null,
        added.length ? el('ul', { class: 'me-inat-list' }, ...added.slice(0, 5).map((w) => el('li', {}, w.text)), added.length > 5 ? el('li', {}, `and ${added.length - 5} more walks`) : null) : null,
        st.off ? el('p', { class: 'meta' }, st.off) : null),
      undo || pick ? el('div', { class: 'me-home-foot' }, pick, undo) : null
    ].filter(Boolean));
  }
  // Sightings that could be from more than one walk or spot, in one list.
  // `sights` saves working every walk out twice in one draw.
  function pendingWalks(sights = new Map()) {
    return allLogs().map((log) => {
      const s = sights.get(log.id) || sightingsFor(log);
      const meta = (x) => [clockText(x.at), x.why, x.hidden ? 'place hidden by iNaturalist' : null].filter(Boolean).join(', ');
      const kinds = new Map(s.herps.map((x) => [x.speciesId, x]));
      return { id: log.id, name: whereName(log), when: longDate(log.date), rows: [
        ...[...kinds.values()].map((x) => ({ ...x, meta: meta(x), ids: herpIds(s, x.speciesId) })),
        ...s.waiting.map((x) => ({ ...x, meta: meta(x), ids: [x.id] }))] };
    }).filter((w) => w.rows.length);
  }
  const herpIds = (s, speciesId) => s.toAdd.filter((y) => y.speciesId === speciesId && !y.wait).map((y) => y.id);
  // Put sightings on a walk because he said so: reptiles and frogs become
  // finds, other animals show on it. Returns what is needed to undo it.
  function putOn(id, ids) {
    setPick(ids, 'add', storage);
    setWalkOf(ids, id, storage);
    const log = getLog(id);
    const rows = sightingsFor(log).toAdd.filter((x) => ids.includes(x.id));
    const was = { id, wasLocal: localLogs().some((l) => l.id === id), before: log.found };
    if (!rows.length || !patchWalk(id, { found: addFromInat(log.found, rows) })) return { ids };
    enrich(id);
    return { ids, walk: { ...was, after: JSON.stringify(getLog(id).found) } };
  }
  function restoreWalk(w) {
    if (JSON.stringify(getLog(w.id)?.found) !== w.after) return; // changed since
    // A walk that came with the app goes back to its own copy.
    if (w.wasLocal) patchWalk(w.id, { found: w.before }); else { saveLocal(localLogs().filter((l) => l.id !== w.id)); derived.delete(w.id); }
  }
  let lastAssigned = null; // { text, undo() }
  const openPending = new Set();
  function assignRows() {
    const walks = allLogs().map(placeOf);
    const finds = placedFinds({ speciesByTaxon: byTaxon, walks, spots: data.spots.map((s) => ({ id: s.id, paths: trailsOf(s.id) })), store: storage });
    return toAssign(finds, walks.flatMap((w) => sightingsFor(w.log).pending), { name: speciesName, spotOfWalk: (id) => getLog(id)?.spotId ?? null });
  }
  function pendingBox(sights) {
    if (!linesIn) return null;
    return pendingCard(pendingWalks(sights), assignRows(), {
      open: openPending,
      onAdd: (groups, text) => {
        const done = groups.map((g) => putOn(g.id, g.ids));
        lastAssigned = { text, undo: () => { for (const d of done) { if (d.walk) restoreWalk(d.walk); setPick(d.ids, undefined, storage); setWalkOf(d.ids, undefined, storage); } } };
        draw();
      },
      onLeave: (ids, name, w) => { setPick(ids, 'remove', storage); lastAssigned = { text: `${name} left off ${w.name}.`, undo: () => setPick(ids, undefined, storage) }; draw(); },
      when: (at) => `${longDate(nightDate(at))}, ${clockText(at)}`, spotName, last: lastAssigned,
      walkName: (id) => { const l = getLog(id); return l ? whereName(l) : 'another walk'; },
      onPick: (r, pick, to) => {
        assign(r.ids, pick, storage);
        const done = pick.walk ? putOn(pick.walk, r.ids) : null;
        lastAssigned = { text: `${r.name}: ${to}.`, undo: () => { if (done?.walk) restoreWalk(done.walk); if (done) setPick(r.ids, undefined, storage); assign(r.ids, { undo: true }, storage); } };
        draw();
      },
      onUndo: () => { lastAssigned.undo(); lastAssigned = null; draw(); }
    });
  }
  // A new username mounts the Log again in the same place: the old one goes quiet.
  const mounted = {};
  latest.set(root, mounted);
  globalThis.addEventListener?.('hf-frogid', () => {
    if (!root.isConnected || latest.get(root) !== mounted) return;
    placeFrogid();
    if (view === 'home' && !active()) draw();
  });
  globalThis.addEventListener?.('hf-finds', () => {
    if (!root.isConnected || latest.get(root) !== mounted) return;
    loadSightings(!(Date.now() - (cachedWalkObs(storage)?.fetchedAt ?? 0) < 60000));
    if (view === 'home' && !active()) draw();
  });
  // Every species listed at the spot, or found, against the weather he had.
  const groupModels = new Map((data['scoring-model'] || []).map((g) => [g.id, g]));
  function fitFor(log, spot) {
    if (!log.nightWx) return null;
    const listed = Object.keys((log.after?.own ?? log.after?.standard)?.species || {});
    const ids = [...listed, ...(spot?.zones || []).flatMap((z) => z.targets.map((t) => t.speciesId)), ...log.found.map((f) => f.speciesId)];
    const fit = nightFit(ids, { groupOf: (id) => species.get(id)?.group, groupModels, wx: log.nightWx, found: new Map(log.found.map((f) => [f.speciesId, f.how])), targets: new Set(targets()), common: recordsAt(log.spotId) });
    if (!fit.rows.length) return null;
    return fitNodes(fit, { name: speciesName, common: recordsAt(log.spotId), kind: (id) => species.get(id)?.taxon, mark: (id) => targetMark(id, targets()), chart: (id, wx) => conditionsChart(groupModels.get(species.get(id).group), species.get(id), wx, null, { title: 'This walk', place: '', past: true }) });
  }
  let peopleBox = null; // keeps a half-typed name through a redraw
  function peopleNode({ id, joined }) {
    if (peopleBox?.id === id) peopleBox.node.redraw();
    else {
      peopleBox = { id, node: joined
        ? joinedCard(ctx.sharing, () => getLog(id)?.joined, () => { view = 'home'; flash('You left that walk.'); draw({ top: true }); })
        : peopleCard(ctx.sharing, () => getLog(id)) };
    }
    return peopleBox.node;
  }
  /** The sun is up, or not, where a walk in progress is. */
  const partNow = (walk) => { const loc = spots.get(walk.spotId)?.location || walk.place; return !loc ? null : (sinceSunset(nowTime(), loc.lat, loc.lng) ?? -1) < 0 ? 'day' : 'night'; };
  // Both ends before sunset. sinceSunset() is null or below 0 while the sun is up.
  const byDay = (log, loc) => Boolean(loc && log.startedAt && log.endedAt && [log.startedAt, log.endedAt].every((t) => (sinceSunset(t, loc.lat, loc.lng) ?? -1) < 0));
  // Worked out for the hours he was out: done again when those change.
  const NEW_TIMES = { weather: undefined, nightWx: undefined, weatherAt: undefined, hourly: undefined, after: undefined };
  const openFinds = new Set(); // drop-downs left open in the review
  let reviewMap = null;
  let removed = null; // the find just taken off a walk, until the next one or another walk: { walk, name, undo }
  function removeFind(walkId, speciesId) {
    const { found } = getLog(walkId);
    const i = found.findIndex((f) => f.speciesId === speciesId);
    if (i < 0) return;
    const f = found[i];
    const shown = () => { flashMsg = null; draw(); refreshReview(walkId); };
    if (!patchWalk(walkId, { found: found.filter((x) => x !== f) })) { draw({ top: true }); return; }
    // Its iNaturalist sightings stay off the next time he updates. Nothing changes on iNaturalist.
    const was = readPicks(storage);
    if (f.inat) setPick(f.inat, 'remove', storage);
    removed = { walk: walkId, name: speciesName(speciesId), undo: () => {
      const now = getLog(walkId)?.found;
      removed = null;
      if (now && !now.some((x) => x.speciesId === speciesId)) {
        if (!patchWalk(walkId, { found: [...now.slice(0, i), f, ...now.slice(i)] })) { draw({ top: true }); return; }
        for (const id of f.inat || []) setPick(id, was[id], storage);
      }
      shown();
    } };
    shown();
  }
  function reviewView(log) {
    const spot = spots.get(log.spotId) || null;
    const route = spot ? ctx.lines?.whole(spot.id) ?? null : null;
    return [
      flashMsg ? el('p', { class: `lg-flash ${flashMsg.kind}`, role: 'status' }, flashMsg.text) : null,
      ...reviewNodes({
        fit: fitFor(log, spot),
        log, spot, route, name: speciesName, speciesById: species, profiles, targets: targets(), busy,
        title: whereName(log), when: longDate(log.date), weatherText: log.weatherNote || weatherLine(log.weather, byDay(log, spot?.location || log.place)),
        onBack: leaveReview,
        onEdit: () => { editing = getLog(log.id); view = 'past'; flashMsg = null; draw({ top: true }); },
        onTimes: (start, end) => {
          const t = walkTimes(log.date, start, end);
          if (t.error) return t.error;
          if (!t.startedAt) return 'Add a start and a finish time.';
          patchWalk(log.id, { ...t, ...NEW_TIMES });
          flashMsg = null;
          draw();
          refreshReview(log.id);
          return null;
        },
        onDraw: () => {
          const m = walkMap();
          if (!m) return;
          m.openDraw({
            log, spot, title: whereName(log),
            onCancel: () => draw(),
            onSave: (drawn, pins, track, times) => {
              const found = (track ? pinFinds(log) : log.found).map(({ pts, ...f }) => {
                const all = [...(pts || []).filter((p) => p[3] !== 'placed'), ...(pins.get(f.speciesId) || [])];
                return { ...f, ...(all.length ? { pts: all } : {}) };
              });
              if (patchWalk(log.id, { drawn: drawn.length ? drawn : undefined, found, ...(track ? { track: track.length > 1 ? track : undefined } : {}), ...(times ? { ...times, ...NEW_TIMES } : {}) })) flash(backedUp() ? 'Route and pins saved.' : 'Route and pins saved on this phone.');
              draw({ top: true });
              refreshReview(log.id);
            }
          });
        },
        joined: log.joined || null,
        removed: removed?.walk === log.id ? removed : null,
        // His own photo of it from this walk, then the app's.
        photoOf: (id) => { const ids = new Set(log.found.find((f) => f.speciesId === id)?.inat || []); const own = ids.size ? cachedWalkObs(storage)?.obs.find((x) => ids.has(x.id) && x.photo) : null; const p = own ? null : (data['species-photos'] || []).find((r) => r.id === id)?.photos[0]; return own?.photo ?? (p ? photoUrl(p, 'small') : null); },
        onRemoveFind: (id) => removeFind(log.id, id),
        photos: photoStrip(log.id),
        remove: removeButton(log),
        day: byDay(log, spot?.location || log.place),
        asking: { open: asking, onOpen: (yes) => { asking = yes; }, onChange: (conditions) => patchWalk(log.id, { conditions }) },
        people: ctx.sharing ? peopleNode(log) : null,
        loc: spot?.location || log.place || null, openFinds, records: recordsAt(log.spotId),
        onAt: (id, time) => {
          const day = Number(time.slice(0, 2)) < 5 ? addDays(log.date, 1) : log.date;
          patchWalk(log.id, { found: log.found.map((f) => (f.speciesId === id ? { ...f, at: time ? localIso(day, time) : undefined } : f)) });
          draw();
          refreshReview(log.id);
        },
        sightings: log.joined ? null : sightingsFor(log),
        onPick: (obsId, pick) => { setPick(obsId, pick, storage); draw(); },
        onAdd: (ids) => { putOn(log.id, ids); draw(); refreshReview(log.id); },
        onGpx: log.track?.length > 1 ? () => download(`${log.id}.gpx`, toGpx(log, whereName(log)), 'application/gpx+xml') : null,
        otherWalks: allLogs().filter((l) => l.id !== log.id && l.date === log.date).map((l) => ({ id: l.id, name: whereName(l) })),
        walkName: (id) => { const l = getLog(id); return l ? whereName(l) : 'another walk'; },
        onWalkOf: (ids, walkId) => { if (walkId === 'none') setWalkOf(ids, 'none', storage); else putOn(walkId, ids); draw(); if (walkId === log.id) refreshReview(log.id); },
        // A find logged on the wrong walk, with its pin, time and taps.
        onMoveFind: (speciesId, walkId) => {
          const to = getLog(walkId);
          const f = log.found.find((x) => x.speciesId === speciesId);
          if (!to || !f) return;
          const had = to.found.find((x) => x.speciesId === speciesId);
          const joined = had ? { ...f, ...had, how: had.how === 'seen' || f.how === 'seen' ? 'seen' : had.how, guess: had.guess && f.guess ? true : undefined, ...(had.inat || f.inat ? { inat: [...(had.inat || []), ...(f.inat || [])] } : {}), ...(had.count || f.count ? { count: (had.count || 1) + (f.count || 1) } : {}), ...(had.pts || f.pts ? { pts: [...(had.pts || []), ...(f.pts || [])] } : {}) } : f;
          if (!patchWalk(walkId, { found: [...to.found.filter((x) => x.speciesId !== speciesId), joined] })) return;
          patchWalk(log.id, { found: log.found.filter((x) => x.speciesId !== speciesId) });
          if (f.inat) setWalkOf(f.inat, walkId, storage);
          flash(`${speciesName(speciesId)} moved to ${whereName(to)}.`);
          draw();
          refreshReview(log.id);
        },
        onTags: (id, tags) => {
          patchWalk(log.id, { found: log.found.map((f) => (f.speciesId === id ? { ...f, tags: Object.keys(tags).length ? tags : undefined } : f)) });
          draw();
        },
        mapReady: (box) => { reviewMap = miniMap(box, log, { route, speciesById: species, centre: spot?.location || log.place || startPoint() }); }
      })
    ];
  }

  const rowsNow = () => allLogs().map(withDerived).map((l) => walkRow(l, { spot: spots.get(l.spotId), groupOf: (id) => species.get(id)?.group ?? null }));
  const learnt = () => learnFromWalks(mergeLogs(repoLogs, allLogs().map(withDerived)), { baseP2: (id) => profiles.get(id)?.p2 ?? null });
  function patternsView() {
    const on = readStore(storage, LEARN_KEY, 'on') !== 'off';
    const l = learnt();
    const threatened = new Set(data.species.filter((x) => x.threatened).map((x) => x.id));
    return patternNodes({
      p: findPatterns(rowsNow(), { targets: targets(), name: speciesName, timing: (id) => timingFor(profiles.get(id), 20 * 60, 22 * 60) }),
      busy,
      learning: { on, walks: l.walks, shifts: biggestShifts(l, (id) => species.get(id)?.group), name: speciesName, onToggle: () => { writeStore(storage, LEARN_KEY, on ? 'off' : 'on'); location.reload(); } },
      onBack: () => { view = 'home'; draw({ top: true }); },
      // Only the app owner has the project chat to paste it into.
      onCopy: isOwner(getInatUser(storage)) && (async (b) => {
        const text = handover(rowsNow(), { name: speciesName, threatened, learnt: l });
        try { await navigator.clipboard.writeText(text); b.textContent = 'Copied. Paste it into the project chat'; } catch { download(`walk-patterns-${localDate()}.txt`, text, 'text/plain'); b.textContent = 'Saved as a file instead'; }
      })
    });
  }
  // Older walks get their weather and habitat one at a time, once per visit.
  async function fillPatterns() {
    if (busy) return;
    busy = true;
    for (const l of allLogs()) {
      const need = staleParts(withDerived(l));
      if (need.weather || need.score || need.place) { await enrich(l.id); if (view === 'patterns') draw(); }
      if (view !== 'patterns') break;
    }
    busy = false;
    if (view === 'patterns') draw();
  }

  function pastForm(existing = null) {
    const state = { finds: {} };
    for (const f of existing?.found || []) state.finds[f.speciesId] = { how: f.how, ...(f.guess ? { guess: true } : {}), ...(f.inat ? { inat: f.inat } : {}), ...(f.count ? { count: f.count } : {}), ...(f.at ? { at: f.at } : {}), ...(f.pts ? { pts: f.pts } : {}), ...(f.tags ? { tags: f.tags } : {}) };
    // A past walk is often added from home, so the nearest trail is never filled in here.
    const startSel = existing ? (existing.place ? `place:${existing.place.name}` : existing.spotId) : chosenId || '';
    const mine = new Map([...(existing?.place ? [existing.place] : []), ...myPlaces()].map((pl) => [pl.name, pl]));
    const spotSel = wherePicker({
      value: startSel, name: existing ? whereName(existing) : '',
      first: trailRows([...mine.values()].map((pl) => ({ id: `place:${pl.name}`, name: pl.name }))),
      other: { id: OTHER, name: 'Other place: drop a pin' }
    });
    let picker = null;
    const placeBox = el('div', { class: 'lg-placebox' });
    const showPlace = () => {
      if (spotSel.value === OTHER) {
        if (!picker) { picker = placePicker(() => {}); }
        placeBox.replaceChildren(picker.el);
      } else placeBox.replaceChildren();
    };
    // Where the walk was: { spotId } or { place }. Null with a message if not ready.
    const whereNow = () => {
      const v = spotSel.value;
      if (!v) return { error: 'Pick where the walk was.' };
      if (v === OTHER) {
        if (!picker?.state.name) return { error: 'Give the place a name.' };
        if (picker.state.lat === null) return { error: 'Drop a pin on the map for the place.' };
        return { spotId: null, place: { name: picker.state.name, lat: picker.state.lat, lng: picker.state.lng } };
      }
      if (v.startsWith('place:')) {
        const name = v.slice(6);
        const pl = mine.get(name);
        return pl ? { spotId: null, place: pl } : { error: 'That place could not be found.' };
      }
      return { spotId: v };
    };
    const date = el('input', { type: 'date', class: 'lg-input', value: existing?.date || localDate(), max: localDate(), 'aria-label': 'Date' });
    const hours = el('input', { type: 'number', class: 'lg-input', min: '0.25', max: '12', step: '0.25', value: String(existing?.hours ?? 2), inputmode: 'decimal', 'aria-label': 'Hours' });
    const start = el('input', { type: 'time', class: 'lg-input', 'aria-label': 'Start time', value: existing?.startedAt ? localTime(existing.startedAt) : '' });
    const end = el('input', { type: 'time', class: 'lg-input', 'aria-label': 'Finish time', value: existing?.endedAt ? localTime(existing.endedAt) : '' });
    // Both times in: the hours follow from them.
    const syncHours = () => {
      const t = walkTimes(date.value, start.value, end.value, Infinity);
      hours.readOnly = Boolean(t.hours);
      if (t.hours) hours.value = String(t.hours);
    };
    for (const x of [start, end, date]) x.addEventListener('input', syncHours);
    const method = el('select', { class: 'lg-input', 'aria-label': 'Method' }, el('option', { value: 'walk' }, 'Walk'), el('option', { value: 'cruise', selected: existing?.method === 'cruise' }, 'Road cruise'));
    const other = el('input', { type: 'text', class: 'lg-input', placeholder: 'Birds, mammals, anything else', 'aria-label': 'Other animals', value: existing?.otherFinds || '' });
    const notes = el('textarea', { class: 'lg-input', rows: '3', placeholder: 'How it went', 'aria-label': 'Notes' });
    notes.value = existing?.notes || '';
    let pending = [];
    const pendingNote = el('span', { class: 'meta' }, 'None');
    const pastPhotos = photoButton((files) => { pending = pending.concat(files); pendingNote.textContent = `${pending.length} photo${pending.length === 1 ? '' : 's'} ready`; });
    const gridBox = el('div');
    // A list of its own each time the page is opened, so what is found by then comes first.
    const opened = Date.now();
    const part = existing?.startedAt ? (byDay(existing, spots.get(existing.spotId)?.location || existing.place) ? 'day' : 'night') : null;
    const redraw = () => gridBox.replaceChildren(findsGrid(spots.has(spotSel.value) ? spotSel.value : null, state.finds, redraw, { part, key: `${opened} ${spotSel.value}` }), addSpeciesField(state.finds, redraw));
    let was = spotSel.value;
    spotSel.onChange(() => { if (spotSel.value === was) return; if (!existing && was) state.finds = {}; was = spotSel.value; showPlace(); redraw(); });
    showPlace();
    redraw();
    const error = el('p', { class: 'lg-error', role: 'alert', hidden: true });
    const save = el('button', { type: 'button', class: 'btn pri' }, existing ? 'Save changes' : 'Save walk');
    save.addEventListener('click', () => {
      const h = Number(hours.value);
      if (!date.value || date.value > localDate()) { error.textContent = 'Pick a date that is today or earlier.'; error.hidden = false; return; }
      if (!(h >= 0.25 && h <= 12)) { error.textContent = 'Hours must be between 0.25 and 12.'; error.hidden = false; return; }
      const t = walkTimes(date.value, start.value, end.value);
      if (t.error) { error.textContent = t.error; error.hidden = false; return; }
      const when = t.startedAt ? { startedAt: t.startedAt, endedAt: t.endedAt } : {};
      const at = whereNow();
      if (at.error) { error.textContent = at.error; error.hidden = false; return; }
      if (existing) {
        const id = updateWalk(existing, { ...at, ...when, date: date.value, hours: h, method: method.value, finds: state.finds, otherFinds: other.value.trim(), notes: notes.value.trim() });
        if (id) {
          flash('Changes saved.');
          editing = null;
          if (pending.length) photoStore.addPhotos(id, pending).then(() => { logsChanged(); draw(); }).catch(() => {});
          openReview(id);
          return;
        }
        draw({ top: true });
        return;
      }
      for (const f of Object.values(state.finds)) delete f.at;
      const before = date.value === getScorer()?.date && at.spotId ? scoreNow(at.spotId, 'logged') : null;
      const id = saveWalk({ before, ...at, ...when, date: date.value, hours: h, method: method.value, finds: state.finds, otherFinds: other.value.trim(), notes: notes.value.trim() });
      if (id) {
        chosenId = null;
        flash('Walk saved.');
        if (pending.length) photoStore.addPhotos(id, pending).then(() => { logsChanged(); draw(); }).catch(() => {});
        openReview(id, { fresh: true });
        return;
      }
      draw({ top: true });
    });
    const back = el('button', { type: 'button', class: 'btn ghost' }, 'Cancel');
    back.addEventListener('click', () => { view = 'home'; editing = null; draw({ top: true }); });
    const field = (label, input) => el('label', { class: 'lg-field' }, el('span', { class: 'label' }, label), input);
    return [
      el('h2', {}, existing ? 'Edit walk' : 'Add a past walk'),
      existing ? el('p', { class: 'meta lg-help' }, 'Tap a species to add it or take it off. Frogs can be heard or seen.') : null,
      el('div', { class: 'card tile' }, el('div', { class: 'lg-field' }, el('span', { class: 'label' }, 'Where'), spotSel.node), placeBox, el('div', { class: 'lg-row2' }, field('Date', date), field('Method', method)),
        el('div', { class: 'lg-row3' }, field('Start', start), field('Finish', end), field('Hours', hours)),
        el('p', { class: 'meta' }, 'Times are optional, but they give you the exact weather and a better review. Past midnight is fine: keep the date you set out.')),
      el('div', { class: 'label lg-sec' }, 'What did you find?'),
      existing ? null : el('p', { class: 'meta lg-help' }, 'Tap a species you found. For a frog, once is heard and twice is seen. Untapped targets are saved as blanks.'),
      gridBox,
      el('div', { class: 'card tile' }, field('Other animals', other), field('Notes', notes),
        el('div', { class: 'lg-gps-row' }, el('div', {}, el('div', { class: 'label' }, 'Photos'), pendingNote), pastPhotos)),
      error, save, back
    ];
  }

  // At the end of a walk's Review: Delete for a walk of theirs, Undo edits for one from the data.
  function removeButton(log) {
    if (log.origin !== 'phone' && log.origin !== 'edited') return null;
    const undo = log.origin === 'edited';
    const words = undo ? 'Undo edits' : 'Delete walk';
    const b = el('button', { type: 'button', class: 'lg-del', 'data-rv-remove': '' }, words);
    b.addEventListener('click', () => {
      if (!undo && !b.dataset.confirm) {
        b.dataset.confirm = '1';
        b.textContent = 'Tap again to delete';
        setTimeout(() => { if (b.isConnected) { delete b.dataset.confirm; b.textContent = words; } }, 4000);
        return;
      }
      saveLocal(localLogs().filter((l) => l.id !== log.id));
      if (!undo) photoStore.removePhotos(log.id).catch(() => {});
      leaveReview();
    });
    return b;
  }

  function walkCard(log, s) {
    const chips = el('div', { class: 'lg-chips' });
    for (const f of log.found) chips.append(el('span', { class: `lg-chip ${f.how}` }, speciesLink(species.has(f.speciesId) ? f.speciesId : null, speciesName(f.speciesId)), el('small', {}, ` ${heardAs(f)}${f.count > 1 ? ` x${f.count}` : ''}`)));
    const day = byDay(log, spots.get(log.spotId)?.location || log.place);
    const weather = log.weatherNote || (log.hourly?.length ? weatherSpan(log.hourly, day) : weatherLine(log.weather, day));
    // Compact card (Lucas, 21 Dec): a count on the card, species behind a tap.
    const seen = log.found.filter((f) => f.how === 'seen').length;
    const pending = new Set(s.herps.map((x) => x.speciesId)).size + s.waiting.length;
    const count = [log.found.length ? `${log.found.length} species${seen ? `, ${seen} seen` : ''}` : null,
      s.others.length ? `${s.others.length} other animal${s.others.length === 1 ? '' : 's'}` : null, pending ? `${pending} pending` : null].filter(Boolean).join(', ') || 'nothing found';
    const dist = coveredKm(log);
    const kmText = dist.walk || dist.drive ? `, ${[dist.walk ? `${dist.walk} km${dist.drive ? ' walked' : ''}` : null, dist.drive ? `${dist.drive} km driven` : null].filter(Boolean).join(' and ')}${dist.estimate ? ' drawn' : ''}` : log.km ? `, ${log.km} km` : '';
    const meta = [log.startedAt && log.endedAt ? `${clockText(log.startedAt)} to ${clockText(log.endedAt)}` : null, `${log.hours} h ${log.method === 'cruise' ? 'cruise' : 'walk'}${kmText}`, count].filter(Boolean).join(' \u00b7 ');
    const review = el('button', { type: 'button', class: 'btn lg-review', 'data-review': log.id, 'aria-label': `Review of ${whereName(log)} on ${longDate(log.date)}` }, 'Review');
    review.addEventListener('click', () => { flashMsg = null; openReview(log.id); });
    const also = [log.otherFinds, ...s.others.map((x) => x.name)].filter(Boolean).join(', ');
    const extra = [log.found.length ? chips : null, also ? el('div', { class: 'meta' }, `Also: ${also}`) : null,
      weather ? el('div', { class: 'meta' }, weather) : null, log.notes ? el('p', {}, log.notes) : null].filter(Boolean);
    // Edit, delete and photos are inside Review (Lucas, 31 Dec 2026). Only a walk with no other copy says where it is.
    const kept = backedUp() ? null : { phone: 'Saved on this phone', edited: 'Edited on this phone' }[log.origin];
    const noWeather = log.origin === 'phone' && !weather && (spots.has(log.spotId) || log.place) ? (log.weatherTried ? 'No weather yet' : 'Adding the weather...') : null;
    return el('article', { class: 'card tile lg-walk', 'data-log-id': log.id },
      el('div', { class: 'lg-walk-head' }, el('div', { class: 'name' }, whereName(log)), el('time', { class: 'meta', datetime: log.date }, longDate(log.date))),
      log.joined ? el('div', { class: 'meta lg-joined' }, el('span', { class: 'chip' }, 'Joined'), ` ${log.joined.by}\u2019s walk`) : null,
      el('div', { class: 'meta' }, meta),
      kept || noWeather ? el('div', { class: 'meta' }, [kept, noWeather].filter(Boolean).join(' \u00b7 ')) : null,
      el('div', { class: 'lg-walk-foot' }, extra.length ? el('details', { class: 'lg-notes' }, el('summary', {}, log.found.length ? 'Finds and notes' : 'Notes'), ...extra) : null, review));
  }

  // Walks saved offline get their weather the next time the Log opens online.
  const retried = new Set();
  function retryWeather() {
    if (globalThis.navigator?.onLine === false) return;
    loadSightings();
    for (const l of localLogs()) {
      if (((!l.weather && !l.weatherNote) || oneForecast(l)) && !retried.has(l.id)) { retried.add(l.id); enrich(l.id); }
    }
  }

  // Your year in herping (src/year.js). A walk opened from it goes back to it.
  let yearBack = null;
  const yearFrom = () => ({ logs: everyLog(), observations: cachedInatLife(storage)?.observations ?? [], frogid: readFrogid(storage) });
  function showYear(start = null) {
    const parks = new Map((data.access || []).map((a) => [a.id, parkName(a.name)]));
    openYear({ ...yearFrom(), today: localDate(), speciesByTaxon: taxonMap(data.species), frogOf: frogMatcher(data.species), speciesById: species, targets: new Set(targets()), whereName,
      parkOf: (id) => parks.get(spots.get(id)?.accessId) ?? null, own: cachedFindObs(storage), photos: new Map((data['species-photos'] || []).map((r) => [r.id, r.photos])),
      openWalk: (id, place) => { flashMsg = null; ctx.openLog?.(); openReview(id); yearBack = place; } }, start);
  }
  function leaveReview() {
    const place = yearBack;
    yearBack = null;
    view = 'home';
    flashMsg = null;
    draw({ top: true });
    if (place) showYear(place);
  }
  // Its box on Me, above the tabs (Lucas, 30 Dec 2026). Gone with nothing to show, or while a walk is running.
  const yearCard = el('button', { type: 'button', class: 'card yr-open', 'data-year': '' }, el('b', {}, 'Your year in herping'), el('span', { class: 'yr-go', 'aria-hidden': 'true' }, '\u203a'));
  yearCard.addEventListener('click', () => showYear());

  let homePicker = null;
  let seen = null; // watches for the bar coming on screen
  let drawLater = false;
  // Back to the app at the next trail: look again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && view === 'home' && !active() && !chosenId && homePicker?.node.offsetParent && !ctx.needsLogin?.()) findNear();
  });
  function home() {
    retryWeather();
    const where = wherePicker({ value: chosenId || '', onClose: () => { fillNear(); if (drawLater) setTimeout(() => { if (drawLater && view === 'home' && !active()) draw(); }, 400); } });
    homePicker = where;
    const hint = el('p', { class: 'meta lg-where-hint', role: 'status' });
    // Fills in the nearest trail, unless a person has picked one or is looking.
    const fillNear = () => {
      if (chosenId) { hint.textContent = ''; return; }
      hint.textContent = nearText();
      if (!where.open) where.set(near?.state === 'found' ? near.id : '');
    };
    onNear = () => { if (homePicker === where) fillNear(); };
    fillNear();
    where.onChange(() => { chosenId = where.value; fillNear(); });
    if (!ctx.needsLogin?.()) {
      seen?.disconnect();
      seen = new IntersectionObserver((rows) => { if (rows.some((r) => r.isIntersecting) && !chosenId) findNear(); });
      seen.observe(where.node);
    }
    const start = el('button', { type: 'button', class: 'btn pri' }, 'Start walk');
    const method = el('div', { class: 'seg lg-method', role: 'group', 'aria-label': 'Method' });
    for (const [v, label] of [['walk', 'Walk'], ['cruise', 'Road cruise']]) {
      const b = el('button', { type: 'button', 'data-value': v, 'aria-pressed': String(v === 'walk') }, label);
      b.addEventListener('click', () => method.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))));
      method.append(b);
    }
    start.addEventListener('click', () => {
      const spotId = where.value;
      if (!spotId) { hint.textContent = 'Pick a trail first.'; where.show(); return; }
      chosenId = null; // the next walk starts from wherever the phone is then
      near = null;
      photoStore.removePhotos('active').catch(() => {});
      const startedAt = nowTime();
      const before = scoreNow(spotId, 'start');
      setActive({ spotId, title: spotName(spotId), date: nightDate(startedAt), startedAt, gps: tracker.available, ...(before ? { before } : {}), method: method.querySelector('[aria-pressed="true"]')?.dataset.value || 'walk', finds: {}, note: '' });
      flashMsg = null;
      // Scores still loading: save today's as soon as it is in.
      if (!before) getScorer()?.scoreAll([spots.get(spotId)].filter(Boolean)).then(() => { const w = active(); const b = w?.startedAt === startedAt && !w.before && scoreNow(spotId, 'start'); if (b) { w.before = b; setActive(w); } }, () => {});
      draw({ top: true });
      openLiveMap();
    });
    const past = el('button', { type: 'button', class: 'linkish' }, 'or add a past walk');
    past.addEventListener('click', () => { view = 'past'; flashMsg = null; draw({ top: true }); });

    const patterns = el('button', { type: 'button', class: 'btn', 'data-patterns': '' }, 'Patterns across your walks');
    patterns.addEventListener('click', () => { view = 'patterns'; flashMsg = null; draw({ top: true }); fillPatterns(); });
    const logs = everyLog();
    const sights = new Map(allLogs().map((l) => [l.id, sightingsFor(l)]));
    const list = el('div', { class: 'lg-list' });
    let month = '';
    for (const log of logs) {
      const m = monthLabel(log.date);
      if (m !== month) { month = m; list.append(el('h3', { class: 'label lg-sec' }, m)); }
      list.append(walkCard(log, sights.get(log.id) || NO_SIGHTINGS));
    }
    const csv = el('button', { type: 'button', class: 'chip' }, 'Export CSV');
    csv.addEventListener('click', () => download(`herp-finder-walks-${localDate()}.csv`, logsToCsv(everyLog(), {
      spotName, speciesName, targetsFor: (log) => spotTargets(spots.get(log.spotId)).map((t) => t.speciesId)
    }), 'text/csv'));
    const json = el('button', { type: 'button', class: 'chip' }, 'Export everything');
    json.addEventListener('click', () => {
      const local = localLogs();
      const threatened = new Set(data.species.filter((x) => x.threatened).map((x) => x.id));
      // Walks at Lucas's own places are not spots yet: they export as spot
      // leads (name, pin, date, finds) for the spot research to follow up.
      const placeLeads = local.filter((l) => l.place).map((l) => ({ name: l.place.name, lat: l.place.lat, lng: l.place.lng, date: l.date, found: l.found.map((f) => ({ speciesId: f.speciesId, how: f.how })), ...(l.notes ? { notes: l.notes } : {}) }));
      download(`walk-logs-from-phone-${localDate()}.json`, JSON.stringify({ schemaVersion: 1, logs: local.map((l) => toSchemaRecord(withDerived(l), { threatened, micro: (log, id) => microOf(log, spots.get(log.spotId)?.location || log.place).filter((m) => m.speciesId === id).map((m) => microExport(m, { threatened: threatened.has(id) })).filter((m) => Object.keys(m).length) })), placeLeads }, null, 2) + '\n', 'application/json');
    });
    const finds = logs.reduce((n, l) => n + l.found.length, 0);
    const speciesSeen = new Set(logs.flatMap((l) => l.found.map((f) => f.speciesId))).size;
    return [
      el('div', { class: 'lg-top' }, el('h2', {}, 'Log'), el('span', { class: 'meta' }, `${logs.length} walk${logs.length === 1 ? '' : 's'}, ${speciesSeen} species, ${finds} finds`)),
      flashMsg ? el('p', { class: `lg-flash ${flashMsg.kind}`, role: 'status' }, flashMsg.text) : null,
      pendingBox(sights),
      ctx.needsLogin?.() ? el('div', { class: 'card empty muted', 'data-needs-login': '' }, 'Log in at the top of this page to record a walk.') : el('section', { class: 'card tile lg-start', 'aria-label': 'Start a walk' },
        el('div', { class: 'label' }, 'Start a walk'),
        where.node, hint, method, start, el('div', { class: 'lg-past-link' }, past)),
      allLogs().length > 1 ? patterns : null,
      logs.length ? list : ctx.needsLogin?.() ? null : el('div', { class: 'card empty muted' }, 'No walks yet.'),
      !logs.length ? null : el('details', { class: 'lg-export' }, el('summary', {}, 'Export walks'), csv, json, el('p', { class: 'meta' }, backedUp() ? 'Saved to your account and on this phone.' : 'Walks you log here are kept on this phone. Export them to keep a copy or to feed the scores.'))
    ];
  }

  function draw({ top = false } = {}) {
    const walk = active();
    // Weather arriving for a card must not shut the list someone is looking through.
    if (!top && !walk && view === 'home' && homePicker?.open && homePicker.node.isConnected) { drawLater = true; return; }
    drawLater = false;
    let parts;
    // Even if the list of spots did not load (no signal): a running walk must never look gone,
    // or starting another would write over it.
    yearCard.hidden = Boolean(walk) || view === 'review' || !yearsWith(yearFrom()).length;
    if (walk) parts = liveView(walk);
    else {
      stopTimer();
      tracker.stop();
      const log = view === 'review' ? getLog(reviewId) : null;
      if (view === 'review' && !log) view = 'home';
      if (view === 'home' || view === 'review') needLines(log);
      parts = view === 'past' ? pastForm(editing) : log ? reviewView(log) : view === 'patterns' ? patternsView() : home();
    }
    reviewMap?.remove();
    reviewMap = null;
    root.replaceChildren(...parts.filter(Boolean));
    if (top) {
      const sheet = root.closest('.sheet');
      if (sheet) sheet.scrollTop = 0;
      root.querySelector('h2')?.focus?.({ preventScroll: true });
    }
  }

  draw();
  placeFrogid();
  return {
    redraw: draw,
    showYear,
    yearCard,
    /** A walk opened from the year page is on screen: the phone's back button goes back to that page. */
    fromYear: { open: () => Boolean(yearBack) && view === 'review' && root.offsetParent !== null, close: leaveReview },
    /** The iNaturalist and FrogID card for the top of Me, or null with neither linked. */
    inatCard() { if (!getInatUser(storage) && !getFrogidUser(storage)) return null; fillInat(); return inatNode; },
    /** The map is ready: a walk in progress goes straight back to it. */
    resume() {
      const w = active();
      if (!w) return false;
      draw();
      return openLiveMap();
    },
    /** Open the Log home with this spot picked (from the spot detail view). */
    pickSpot(id) {
      if (!spots.has(id)) return;
      chosenId = id;
      if (!active()) view = 'home';
      flashMsg = null;
      draw({ top: true });
    }
  };
}
