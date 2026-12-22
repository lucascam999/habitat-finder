// Log tab (layout C, live walk mode, built overnight 19 Dec 2026 from
// mockups/log-intel/log-c.png; Lucas can swap to A or B in the morning).
//
// Start a walk at a spot and tap species as you find them; finish and the
// walk saves with its blanks, a weather snapshot and the model's predictions
// for calibration. Past walks can be added after the fact. Walks logged here
// live on this phone (localStorage) next to the walks in data/walk-logs.json.

import {
  ACTIVE_KEY, LOGS_KEY, hoursBetween, logId, logsToCsv, nextHow, readStore,
  addFix, spotTargets, toGpx, toSchemaRecord, trackKm, weatherLine, writeStore
} from './log-core.js';
import * as photoStore from './photo-store.js';
import { repoWalksFor } from './inat-life.js';
import * as L from '../vendor/leaflet/leaflet.esm.js';

const OTHER = '__other';
const HOME = [-33.718, 151.117]; // Wahroonga, the default start point
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'place';
import { fetchInputs, localDate, scoreSpotLive } from './scoring/live.js';
import * as calib from './scoring/calibrate.js';

const trackLabel = (t) => `${trackKm(t)} km, ${t.length} point${t.length === 1 ? '' : 's'}`;
const HOW_LABEL = { heard: 'heard', seen: 'seen' };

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

/**
 * Mount the Log tab.
 * @param {HTMLElement} root
 * @param {object} data   Loaded datasets.
 * @param {{getScorer?: () => object|null, storage?: Storage}} ctx
 */
export function renderLog(root, data, ctx = {}) {
  const storage = ctx.storage || window.localStorage;
  const getScorer = ctx.getScorer || (() => null);
  const spots = new Map(data.spots.map((s) => [s.id, s]));
  const species = new Map(data.species.map((s) => [s.id, s]));
  const spotName = (id) => spots.get(id)?.name || id;
  // Where a walk was: a spot, or a place Lucas named and pinned himself.
  const whereName = (log) => log.place?.name || spotName(log.spotId);
  function myPlaces() {
    const byName = new Map();
    for (const l of localLogs()) if (l.place?.name) byName.set(l.place.name, l.place);
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  const speciesName = (id) => species.get(id)?.commonName || id;
  const repoLogs = repoWalksFor(data, storage).map((l) => ({ ...l, origin: 'repo' }));
  let timer = null;
  let view = 'home'; // home | past
  let lastSpotId = null;
  let watchId = null;
  const geo = ctx.geolocation === undefined ? globalThis.navigator?.geolocation : ctx.geolocation;

  const localLogs = () => readStore(storage, LOGS_KEY, []);
  const saveLocal = (logs) => writeStore(storage, LOGS_KEY, logs);
  const active = () => readStore(storage, ACTIVE_KEY, null);
  const setActive = (w) => writeStore(storage, ACTIVE_KEY, w);

  function allLogs() {
    const local = localLogs().map((l) => ({ ...l, origin: l.editsRepo ? 'edited' : 'phone' }));
    // A walk from the repo that was edited on this phone shows the phone copy.
    const editedIds = new Set(local.map((l) => l.id));
    return [...repoLogs.filter((l) => !editedIds.has(l.id)), ...local].sort((a, b) => b.date.localeCompare(a.date) || (b.startedAt || '').localeCompare(a.startedAt || ''));
  }

  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function stopGps() {
    if (watchId !== null && geo) geo.clearWatch(watchId);
    watchId = null;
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

  // Species tiles: tap cycles not found, heard, seen. Seen tiles get a count.
  function findsGrid(spotId, finds, onChange, { stamp = false } = {}) {
    const ids = spotTargets(spots.get(spotId)).map((t) => t.speciesId);
    for (const id of Object.keys(finds)) if (!ids.includes(id)) ids.push(id);
    const grid = el('div', { class: 'lg-grid', role: 'group', 'aria-label': 'Species found' });
    for (const id of ids) {
      const f = finds[id];
      const tile = el('button', {
        type: 'button', class: `lg-sp ${f ? `on ${f.how}` : ''}`, 'data-species': id, 'aria-pressed': String(!!f),
        'aria-label': `${speciesName(id)}: ${f ? HOW_LABEL[f.how] : 'not found'}. Tap to change.`
      },
      el('span', { class: 'lg-sp-name' }, speciesName(id)),
      el('span', { class: 'lg-sp-state' }, f ? `${HOW_LABEL[f.how]}${f.count > 1 ? ` x${f.count}` : ''}${f.at ? ` ${clock(f.at)}` : ''}` : 'tap: heard, seen'));
      tile.addEventListener('click', () => {
        const how = nextHow(f?.how);
        if (how) finds[id] = { how, count: how === 'seen' ? 1 : undefined, ...(stamp || f?.at ? { at: f?.at || nowTime() } : {}) };
        else delete finds[id];
        onChange();
      });
      const cell = el('div', { class: 'lg-cell' }, tile);
      if (f?.how === 'seen') {
        const plus = el('button', { type: 'button', class: 'lg-count', 'aria-label': `One more ${speciesName(id)}` }, '+1');
        plus.addEventListener('click', () => { f.count = (f.count || 1) + 1; onChange(); });
        cell.append(plus);
      }
      grid.append(cell);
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
        finds[s.id] = { how: 'seen', count: 1, ...(stamp ? { at: nowTime() } : {}) };
        onChange();
      }
    };
    input.addEventListener('change', pick);
    return el('div', { class: 'lg-add' }, input, opts);
  }

  function spotPicker(selected, { places = false } = {}) {
    const select = el('select', { class: 'lg-input', 'aria-label': 'Spot' });
    const sorted = [...spots.values()].sort((a, b) => a.name.localeCompare(b.name));
    const spotGroup = places ? el('optgroup', { label: 'Spots' }) : select;
    for (const s of sorted) spotGroup.append(el('option', { value: s.id, selected: s.id === selected }, s.name));
    if (places) {
      select.append(spotGroup);
      const mine = myPlaces();
      if (mine.length) select.append(el('optgroup', { label: 'Your places' }, ...mine.map((pl) => el('option', { value: `place:${pl.name}`, selected: selected === `place:${pl.name}` }, pl.name))));
      select.append(el('option', { value: OTHER, selected: selected === OTHER }, 'Other place: drop a pin'));
    }
    return select;
  }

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
      map = L.map(box, { zoomControl: true, attributionControl: true }).setView(HOME, 11);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'hf-plain-tiles', attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));
    });
    return { el: el('div', { class: 'lg-place' }, name, box, el('div', { class: 'lg-gps-row' }, where, locate)), state };
  }

  // Weather snapshot and model predictions, added after saving so a slow
  // network never holds up the save.
  async function enrich(id) {
    const logs = localLogs();
    const log = logs.find((l) => l.id === id);
    const spot = spots.get(log?.spotId);
    const loc = spot?.location || (log?.place ? { lat: log.place.lat, lng: log.place.lng } : null);
    if (!log || !loc) return;
    const scorer = getScorer();
    const groupModels = scorer?.groupModels || new Map((data['scoring-model'] || []).map((g) => [g.id, g]));
    try {
      const inputs = await fetchInputs({ lat: loc.lat, lng: loc.lng, date: log.date, groupModels });
      const w = inputs && (inputs.frogs || inputs.snakes || Object.values(inputs).find(Boolean));
      if (w) log.weather = w;
    } catch (err) {
      console.warn('[habitat-finder] log weather skipped', err);
    }
    if (spot && scorer && typeof calib.targetsFromScore === 'function') {
      try {
        const row = log.date === scorer.date ? scorer.rows.get(spot.id) : null;
        const score = row?.score || await scoreSpotLive({ spot, data, groupModels: scorer.groupModels, profiles: scorer.profiles, date: log.date, calibration: scorer.calibration });
        log.targets = calib.targetsFromScore(score);
        if (calib.MODEL_VERSION) log.modelVersion = calib.MODEL_VERSION;
      } catch (err) {
        console.warn('[habitat-finder] log targets skipped', err);
      }
    }
    const fresh = localLogs();
    const i = fresh.findIndex((l) => l.id === id);
    if (i >= 0) {
      fresh[i] = { ...fresh[i], weather: log.weather, weatherTried: true, targets: log.targets || fresh[i].targets, modelVersion: log.modelVersion || fresh[i].modelVersion };
      saveLocal(fresh);
      if (view === 'home' && !active()) draw();
    }
  }

  function saveWalk({ spotId, place, date, hours, method, finds, otherFinds, notes, startedAt, endedAt, track }) {
    const logs = localLogs();
    const taken = new Set([...repoLogs, ...logs].map((l) => l.id));
    // Walks at Lucas's own places keep a made-up spotId plus place (schema, PR 49).
    const sid = spotId || `place-${slug(place.name)}`;
    const id = logId(date, sid, taken);
    logs.push({
      id, date, spotId: sid, ...(place ? { place } : {}), hours, method,
      found: Object.entries(finds).map(([speciesId, f]) => ({ speciesId, how: f.how, ...(f.count > 1 ? { count: f.count } : f.how === 'seen' ? { count: 1 } : {}), ...(f.at ? { at: f.at } : {}) })),
      ...(otherFinds ? { otherFinds } : {}),
      ...(notes ? { notes } : {}),
      targets: [], modelVersion: 'pending', source: 'Logged in the Habitat Finder app',
      ...(startedAt ? { startedAt } : {}), ...(endedAt ? { endedAt } : {}),
      ...(track?.length > 1 ? { track, km: trackKm(track) } : {})
    });
    if (!saveLocal(logs)) {
      flash('Could not save on this phone. Storage may be full or blocked.', 'error');
      return null;
    }
    enrich(id);
    return id;
  }

  const foundFrom = (finds) => Object.entries(finds).map(([speciesId, f]) => ({ speciesId, how: f.how, ...(f.count > 1 ? { count: f.count } : f.how === 'seen' ? { count: 1 } : {}), ...(f.at ? { at: f.at } : {}) }));

  // Save changes to an earlier walk. Walks from the repo are copied onto this
  // phone with the change (editsRepo), so they export for calibration.
  function updateWalk(original, { spotId, place, date, hours, method, finds, otherFinds, notes }) {
    const logs = localLogs();
    const i = logs.findIndex((l) => l.id === original.id);
    const base = i >= 0 ? logs[i] : { ...original, editsRepo: true };
    delete base.origin;
    const next = { ...base, spotId: spotId || `place-${slug(place.name)}`, date, hours, method, found: foundFrom(finds), editedAt: nowTime() };
    if (place) next.place = place; else delete next.place;
    if (otherFinds) next.otherFinds = otherFinds; else delete next.otherFinds;
    if (notes) next.notes = notes; else delete next.notes;
    if (i >= 0) logs[i] = next; else logs.push(next);
    if (!saveLocal(logs)) { flash('Could not save on this phone. Storage may be full or blocked.', 'error'); return null; }
    return next.id;
  }

  let editing = null;
  let flashMsg = null;
  function flash(text, kind = 'ok') {
    flashMsg = { text, kind };
  }

  // ---- Views ----

  function liveView(walk) {
    const finds = walk.finds;
    // The GPS watcher writes points straight to storage, so pick them up
    // before saving anything else from this view.
    const keep = () => { const cur = active(); if (cur?.track) walk.track = cur.track; setActive(walk); };
    const persist = () => { keep(); draw(); };
    const head = el('div', { class: 'lg-live-head' },
      el('div', {}, el('div', { class: 'label' }, 'Walking'), el('h2', { class: 'lg-title' }, spotName(walk.spotId))),
      el('div', { class: 'lg-clock', 'aria-label': 'Time walking' }, el('i', { class: 'lg-dot', 'aria-hidden': 'true' }), el('span', { id: 'lg-elapsed' }, elapsed(walk.startedAt))));
    const note = el('textarea', { class: 'lg-input lg-note', rows: '2', placeholder: 'Quick note: other animals, conditions', 'aria-label': 'Quick note' });
    note.value = walk.note || '';
    note.addEventListener('input', () => { walk.note = note.value; keep(); });
    // GPS track: optional, only while this page is open and the screen is on.
    const gpsState = el('span', { class: 'meta', id: 'lg-gps-state' }, walk.track?.length ? trackLabel(walk.track) : 'Off');
    const gpsBtn = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!!walk.gps) }, walk.gps ? 'Stop track' : 'Record track');
    const startGps = () => {
      if (!geo || watchId !== null) return;
      watchId = geo.watchPosition((pos) => {
        const w = active();
        if (!w || !w.gps) { stopGps(); return; }
        w.track = w.track || [];
        if (addFix(w.track, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, nowTime())) {
          walk.track = w.track;
          setActive(w);
          const t = document.getElementById('lg-gps-state');
          if (t) t.textContent = trackLabel(w.track);
        }
      }, (err) => {
        const t = document.getElementById('lg-gps-state');
        if (t) t.textContent = err.code === 1 ? 'Location blocked. Allow it in your browser settings.' : 'No GPS fix yet';
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    };
    gpsBtn.addEventListener('click', () => {
      walk.gps = !walk.gps;
      if (!walk.gps) stopGps();
      keep();
      draw();
    });
    if (walk.gps) startGps(); else stopGps();
    const gpsCard = geo ? el('div', { class: 'card tile lg-gps' },
      el('div', { class: 'lg-gps-row' }, el('div', {}, el('div', { class: 'label' }, 'GPS track'), gpsState), gpsBtn),
      walk.gps ? el('p', { class: 'meta' }, 'Keep this page open. Most phones pause GPS when the screen locks.') : null) : null;

    const photoBox = el('div', { class: 'card tile' },
      el('div', { class: 'lg-gps-row' }, el('div', { class: 'label' }, 'Photos'),
        photoButton((files) => photoStore.addPhotos('active', files).then(() => draw()).catch(() => flash('Could not save that photo on this phone.', 'error')))),
      photoStrip('active', { removable: true }));

    const finish = el('button', { type: 'button', class: 'btn pri' }, 'Finish walk');
    finish.addEventListener('click', () => {
      const endedAt = nowTime();
      stopGps();
      const id = saveWalk({
        spotId: walk.spotId, date: walk.date, hours: hoursBetween(walk.startedAt, endedAt), method: walk.method,
        finds, otherFinds: '', notes: walk.note || '', startedAt: walk.startedAt, endedAt, track: active()?.track || walk.track
      });
      if (id) {
        photoStore.reassign('active', id).then((n) => { if (n) draw(); }).catch(() => {});
        setActive(null);
        const n = Object.keys(finds).length;
        flash(n ? `Walk saved with ${n} find${n === 1 ? '' : 's'}. Adding the weather...` : 'Walk saved as a blank night. Blanks teach the scores too.');
      }
      draw({ top: true });
    });
    const cancel = el('button', { type: 'button', class: 'btn ghost' }, 'Discard walk');
    cancel.addEventListener('click', () => {
      if (cancel.dataset.confirm) { stopGps(); photoStore.removePhotos('active').catch(() => {}); setActive(null); draw({ top: true }); return; }
      cancel.dataset.confirm = '1';
      cancel.textContent = 'Tap again to discard';
      setTimeout(() => { if (cancel.isConnected) { delete cancel.dataset.confirm; cancel.textContent = 'Discard walk'; } }, 4000);
    });
    stopTimer();
    timer = setInterval(() => {
      const t = document.getElementById('lg-elapsed');
      if (t) t.textContent = elapsed(walk.startedAt); else stopTimer();
    }, 15000);
    return [
      head,
      el('p', { class: 'meta lg-help' }, 'Tap a species when you find it: once for heard, twice for seen. Anything not tapped counts as a blank when you finish.'),
      findsGrid(walk.spotId, finds, persist, { stamp: true }),
      addSpeciesField(finds, persist, { stamp: true }),
      el('div', { class: 'card tile' }, el('div', { class: 'label' }, 'Quick note'), note),
      photoBox,
      gpsCard,
      finish,
      cancel
    ];
  }

  function pastForm(existing = null) {
    const state = { finds: {} };
    for (const f of existing?.found || []) state.finds[f.speciesId] = { how: f.how, ...(f.count ? { count: f.count } : {}), ...(f.at ? { at: f.at } : {}) };
    const startSel = existing ? (existing.place ? `place:${existing.place.name}` : existing.spotId) : lastSpotId || data.spots[0]?.id;
    const spotSel = spotPicker(startSel, { places: true });
    if (existing?.place && !spotSel.querySelector(`option[value="place:${CSS.escape(existing.place.name)}"]`)) {
      spotSel.prepend(el('option', { value: `place:${existing.place.name}`, selected: true }, existing.place.name));
    }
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
      if (v === OTHER) {
        if (!picker?.state.name) return { error: 'Give the place a name.' };
        if (picker.state.lat === null) return { error: 'Drop a pin on the map for the place.' };
        return { spotId: null, place: { name: picker.state.name, lat: picker.state.lat, lng: picker.state.lng } };
      }
      if (v.startsWith('place:')) {
        const name = v.slice(6);
        const pl = myPlaces().find((x) => x.name === name) || (existing?.place?.name === name ? existing.place : null);
        return pl ? { spotId: null, place: pl } : { error: 'That place could not be found.' };
      }
      return { spotId: v };
    };
    const date = el('input', { type: 'date', class: 'lg-input', value: existing?.date || localDate(), max: localDate(), 'aria-label': 'Date' });
    const hours = el('input', { type: 'number', class: 'lg-input', min: '0.25', max: '12', step: '0.25', value: String(existing?.hours ?? 2), inputmode: 'decimal', 'aria-label': 'Hours' });
    const method = el('select', { class: 'lg-input', 'aria-label': 'Method' }, el('option', { value: 'walk' }, 'Walk'), el('option', { value: 'cruise', selected: existing?.method === 'cruise' }, 'Road cruise'));
    const other = el('input', { type: 'text', class: 'lg-input', placeholder: 'Birds, mammals, anything else', 'aria-label': 'Other animals', value: existing?.otherFinds || '' });
    const notes = el('textarea', { class: 'lg-input', rows: '3', placeholder: 'How it went', 'aria-label': 'Notes' });
    notes.value = existing?.notes || '';
    let pending = [];
    const pendingNote = el('span', { class: 'meta' }, 'None');
    const pastPhotos = photoButton((files) => { pending = pending.concat(files); pendingNote.textContent = `${pending.length} photo${pending.length === 1 ? '' : 's'} ready`; });
    const gridBox = el('div');
    const redraw = () => gridBox.replaceChildren(spots.has(spotSel.value) ? findsGrid(spotSel.value, state.finds, redraw) : findsGrid(null, state.finds, redraw), addSpeciesField(state.finds, redraw));
    spotSel.addEventListener('change', () => { if (!existing) state.finds = {}; showPlace(); redraw(); });
    showPlace();
    redraw();
    const error = el('p', { class: 'lg-error', role: 'alert', hidden: true });
    const save = el('button', { type: 'button', class: 'btn pri' }, existing ? 'Save changes' : 'Save walk');
    save.addEventListener('click', () => {
      const h = Number(hours.value);
      if (!date.value || date.value > localDate()) { error.textContent = 'Pick a date that is today or earlier.'; error.hidden = false; return; }
      if (!(h >= 0.25 && h <= 12)) { error.textContent = 'Hours must be between 0.25 and 12.'; error.hidden = false; return; }
      const at = whereNow();
      if (at.error) { error.textContent = at.error; error.hidden = false; return; }
      if (existing) {
        const id = updateWalk(existing, { ...at, date: date.value, hours: h, method: method.value, finds: state.finds, otherFinds: other.value.trim(), notes: notes.value.trim() });
        if (id) {
          flash('Changes saved.');
          view = 'home';
          editing = null;
          if (pending.length) photoStore.addPhotos(id, pending).then(() => draw()).catch(() => {});
        }
        draw({ top: true });
        return;
      }
      for (const f of Object.values(state.finds)) delete f.at;
      const id = saveWalk({ ...at, date: date.value, hours: h, method: method.value, finds: state.finds, otherFinds: other.value.trim(), notes: notes.value.trim() });
      if (id) {
        flash('Walk saved. Adding the weather for that night...');
        view = 'home';
        if (pending.length) photoStore.addPhotos(id, pending).then(() => draw()).catch(() => {});
      }
      draw({ top: true });
    });
    const back = el('button', { type: 'button', class: 'btn ghost' }, 'Cancel');
    back.addEventListener('click', () => { view = 'home'; editing = null; draw({ top: true }); });
    const field = (label, input) => el('label', { class: 'lg-field' }, el('span', { class: 'label' }, label), input);
    return [
      el('h2', {}, existing ? 'Edit walk' : 'Add a past walk'),
      existing ? el('p', { class: 'meta lg-help' }, 'Tap a species to switch between heard, seen and not found.') : null,
      el('div', { class: 'card tile' }, field('Where', spotSel), placeBox, el('div', { class: 'lg-row3' }, field('Date', date), field('Hours', hours), field('Method', method))),
      el('div', { class: 'label lg-sec' }, 'What did you find?'),
      existing ? null : el('p', { class: 'meta lg-help' }, 'Tap once for heard, twice for seen. Untapped targets are saved as blanks.'),
      gridBox,
      el('div', { class: 'card tile' }, field('Other animals', other), field('Notes', notes),
        el('div', { class: 'lg-gps-row' }, el('div', {}, el('div', { class: 'label' }, 'Photos'), pendingNote), pastPhotos)),
      error, save, back
    ];
  }

  function walkCard(log) {
    const chips = el('div', { class: 'lg-chips' });
    for (const f of log.found) chips.append(el('span', { class: `lg-chip ${f.how}` }, speciesName(f.speciesId), el('small', {}, ` ${f.how}${f.count > 1 ? ` x${f.count}` : ''}`)));
    const weather = log.weatherNote || weatherLine(log.weather);
    // Compact card (Lucas, 21 Dec): a count on the card, species behind a tap.
    const seen = log.found.filter((f) => f.how === 'seen').length;
    const count = log.found.length
      ? `${log.found.length} species${seen ? `, ${seen} seen` : ''}`
      : 'blank night';
    const meta = [`${log.hours} h ${log.method === 'cruise' ? 'cruise' : 'walk'}${log.km ? `, ${log.km} km` : ''}`, count].join(' \u00b7 ');
    const extra = [log.found.length ? chips : null, log.otherFinds ? el('div', { class: 'meta' }, `Also: ${log.otherFinds}`) : null,
      weather ? el('div', { class: 'meta' }, weather) : null, log.notes ? el('p', {}, log.notes) : null].filter(Boolean);
    const card = el('article', { class: 'card tile lg-walk', 'data-log-id': log.id },
      el('div', { class: 'lg-walk-head' }, el('div', { class: 'name' }, whereName(log)), el('time', { class: 'meta', datetime: log.date }, longDate(log.date))),
      el('div', { class: 'meta' }, meta),
      log.origin === 'phone' && !weather ? el('div', { class: 'meta lg-wx-missing' }, log.weatherTried ? 'No weather snapshot yet. It will try again next time you open the Log with a connection.' : 'Adding the weather...') : null,
      extra.length ? el('details', { class: 'lg-notes' }, el('summary', {}, log.found.length ? 'Finds and notes' : 'Notes'), ...extra) : null);
    const edit = el('button', { type: 'button', class: 'lg-del lg-edit', 'data-edit': log.id, 'aria-label': `Edit walk at ${whereName(log)} on ${longDate(log.date)}` }, 'Edit');
    edit.addEventListener('click', () => { editing = log; view = 'past'; flashMsg = null; draw({ top: true }); });
    if (log.origin === 'repo') card.append(el('div', { class: 'lg-walk-foot slim' }, el('span', { class: 'meta' }, ''), edit));
    if (log.origin === 'edited') {
      const undo = el('button', { type: 'button', class: 'lg-del' }, 'Undo edits');
      undo.addEventListener('click', () => { saveLocal(localLogs().filter((l) => l.id !== log.id)); draw(); });
      card.append(el('div', { class: 'lg-walk-foot' }, el('span', { class: 'meta' }, 'Edited on this phone'), el('span', { class: 'lg-foot-btns' }, edit, undo)));
    }
    if (log.origin === 'phone') {
      card.append(photoStrip(log.id));
      if (log.track?.length > 1) {
        const gpx = el('button', { type: 'button', class: 'linkish lg-gpx' }, 'Download GPS track (GPX)');
        gpx.addEventListener('click', () => download(`${log.id}.gpx`, toGpx(log, whereName(log)), 'application/gpx+xml'));
        card.append(gpx);
      }
      const del = el('button', { type: 'button', class: 'lg-del', 'aria-label': `Delete walk at ${whereName(log)}` }, 'Delete');
      del.addEventListener('click', () => {
        if (!del.dataset.confirm) {
          del.dataset.confirm = '1';
          del.textContent = 'Tap again to delete';
          setTimeout(() => { if (del.isConnected) { delete del.dataset.confirm; del.textContent = 'Delete'; } }, 4000);
          return;
        }
        saveLocal(localLogs().filter((l) => l.id !== log.id));
        photoStore.removePhotos(log.id).catch(() => {});
        draw();
      });
      card.append(el('div', { class: 'lg-walk-foot' }, el('span', { class: 'meta' }, 'Saved on this phone'), el('span', { class: 'lg-foot-btns' }, edit, del)));
    }
    return card;
  }

  // Walks saved offline get their weather the next time the Log opens online.
  const retried = new Set();
  function retryWeather() {
    if (globalThis.navigator?.onLine === false) return;
    for (const l of localLogs()) {
      if (!l.weather && !l.weatherNote && l.weatherTried && !retried.has(l.id)) { retried.add(l.id); enrich(l.id); }
    }
  }

  function home() {
    retryWeather();
    const select = spotPicker(lastSpotId || ctx.suggestSpot?.() || data.spots[0]?.id);
    select.addEventListener('change', () => { lastSpotId = select.value; });
    const start = el('button', { type: 'button', class: 'btn pri' }, 'Start walk');
    const method = el('div', { class: 'seg lg-method', role: 'group', 'aria-label': 'Method' });
    for (const [v, label] of [['walk', 'Walk'], ['cruise', 'Road cruise']]) {
      const b = el('button', { type: 'button', 'data-value': v, 'aria-pressed': String(v === 'walk') }, label);
      b.addEventListener('click', () => method.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))));
      method.append(b);
    }
    start.addEventListener('click', () => {
      lastSpotId = select.value;
      photoStore.removePhotos('active').catch(() => {});
      setActive({ spotId: select.value, date: localDate(), startedAt: nowTime(), method: method.querySelector('[aria-pressed="true"]')?.dataset.value || 'walk', finds: {}, note: '' });
      flashMsg = null;
      draw({ top: true });
    });
    const past = el('button', { type: 'button', class: 'linkish' }, 'or add a past walk');
    past.addEventListener('click', () => { lastSpotId = select.value; view = 'past'; flashMsg = null; draw({ top: true }); });

    const logs = allLogs();
    const list = el('div', { class: 'lg-list' });
    let month = '';
    for (const log of logs) {
      const m = monthLabel(log.date);
      if (m !== month) { month = m; list.append(el('h3', { class: 'label lg-sec' }, m)); }
      list.append(walkCard(log));
    }
    const csv = el('button', { type: 'button', class: 'chip' }, 'Export CSV');
    csv.addEventListener('click', () => download(`habitat-finder-walks-${localDate()}.csv`, logsToCsv(allLogs(), {
      spotName, speciesName, targetsFor: (log) => spotTargets(spots.get(log.spotId)).map((t) => t.speciesId)
    }), 'text/csv'));
    const json = el('button', { type: 'button', class: 'chip' }, 'Export for calibration');
    json.addEventListener('click', () => {
      const local = localLogs();
      // Walks at Lucas's own places are not spots yet: they export as spot
      // leads (name, pin, date, finds) for the spot research to follow up.
      const placeLeads = local.filter((l) => l.place).map((l) => ({ name: l.place.name, lat: l.place.lat, lng: l.place.lng, date: l.date, found: l.found.map((f) => ({ speciesId: f.speciesId, how: f.how })), ...(l.notes ? { notes: l.notes } : {}) }));
      download(`walk-logs-from-phone-${localDate()}.json`, JSON.stringify({ schemaVersion: 1, logs: local.map(toSchemaRecord), placeLeads }, null, 2) + '\n', 'application/json');
    });
    const finds = logs.reduce((n, l) => n + l.found.length, 0);
    const speciesSeen = new Set(logs.flatMap((l) => l.found.map((f) => f.speciesId))).size;
    return [
      el('div', { class: 'lg-top' }, el('h2', {}, 'Log'), el('span', { class: 'meta' }, `${logs.length} walk${logs.length === 1 ? '' : 's'}, ${speciesSeen} species, ${finds} finds`)),
      flashMsg ? el('p', { class: `lg-flash ${flashMsg.kind}`, role: 'status' }, flashMsg.text) : null,
      el('section', { class: 'card tile lg-start', 'aria-label': 'Start a walk' },
        el('div', { class: 'label' }, 'Start a walk'),
        select, method, start, el('div', { class: 'lg-past-link' }, past)),
      logs.length ? list : el('div', { class: 'card empty muted' }, 'No walks yet. Start one at a spot, or add a past walk.'),
      el('div', { class: 'lg-export' }, csv, json, el('p', { class: 'meta' }, 'Walks you log here are kept on this phone. Export them to keep a copy or to feed the scores.'))
    ];
  }

  function draw({ top = false } = {}) {
    const walk = active();
    let parts;
    if (walk && spots.has(walk.spotId)) parts = liveView(walk);
    else if (view === 'past') { stopTimer(); stopGps(); parts = pastForm(editing); }
    else { stopTimer(); stopGps(); parts = home(); }
    root.replaceChildren(...parts.filter(Boolean));
    if (top) {
      const sheet = root.closest('.sheet');
      if (sheet) sheet.scrollTop = 0;
      root.querySelector('h2')?.focus?.({ preventScroll: true });
    }
  }

  draw();
  return {
    redraw: draw,
    /** Open the Log home with this spot picked (from the spot detail view). */
    pickSpot(id) {
      if (!spots.has(id)) return;
      lastSpotId = id;
      if (!active()) view = 'home';
      flashMsg = null;
      draw({ top: true });
    }
  };
}
