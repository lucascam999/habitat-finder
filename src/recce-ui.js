// Edit spot details, called recce mode until 26 Dec 2026 (Lucas, 23 Dec 2026; mockups in project files mockups/recce,
// option A plus C's drive recording). A panel over the spot map: slide the map
// under the crosshair or use GPS, say what it is, save. Roads are drawn point
// by point or recorded while driving. Logic is in recce-core.js,
// storage and sending in spot-edits.js.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { addFix } from './log-core.js';
import { directionsUrl, pinUrl } from './google-maps.js';
import { speciesLinks } from './species-link.js';
import { MY_KINDS, looksAt } from './my-stops.js';
import { KINDS, REPORT, REPORTS, SIGNS, makeRecord, newId, pathKm, pointOf, recordProblems } from './recce-core.js';
import { isWide } from './wide.js';

const DRAFT_KEY = 'hf.recceDraft.v1';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
export const button = (text, attrs, fn) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', fn); return b; };
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
export const niceDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const STOP = 'stop'; // a person's own stop to check: private, never sent (src/my-stops.js)
const TYPES = { ...KINDS, [STOP]: { label: 'Stop to check', hint: 'Under the big fig, left side (optional)' } };
const STATE = {
  live: 'Everyone can see it.',
  waiting: 'Only you can see it until it has been looked over.',
  here: 'Only you can see it. It is sent to be looked over next time you have signal.',
  refused: 'Not passed on to everyone. Only you can see it.',
  blocked: 'It names a threatened species, so only you can see it. Edit out the species to share it.',
  asked: 'Waiting for you. Nobody else can see it yet.'
};
const PLACED = (rec) => (rec.via === 'gps' ? 'by GPS on site' : 'placed by hand on the map');

/** One edit in words. Used on the spot page and in the list to check. */
export const describe = (rec) => (rec.kind === REPORT ? [el('b', {}, 'Reported: '), `${REPORTS[rec.what]}. `, rec.name ? `\u201c${rec.name}\u201d ` : ''] : [el('b', {}, `${KINDS[rec.kind].label}: `), rec.name, '. ', rec.signs ? `${SIGNS[rec.signs]}. ` : '', rec.path ? `About ${pathKm(rec.path)} km. ` : '']);
export const addedOn = (rec) => (rec.kind === REPORT ? `${niceDate(rec.seenOn)}.` : `${niceDate(rec.seenOn)}, ${PLACED(rec)}.`);

/** Lettered pins for a person's own stops. The live walk map draws them too. */
export function drawMyStops(layer, stops) {
  for (const s of stops) {
    L.marker([s.lat, s.lng], {
      title: `Your stop ${s.letter}: ${MY_KINDS[s.type].label}${s.name ? `, ${s.name}` : ''}`, keyboard: false, zIndexOffset: 500,
      icon: L.divIcon({ className: 'hf-my-stop', html: `<span>${s.letter}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] })
    }).addTo(layer);
  }
}

/**
 * @param {object} o { edits: createSpotEdits(), myStops: createMyStops(), onChange(spotId), decide(fn) runs an approver's
 *   choice and shows what went wrong }
 */
export function createRecce({ edits, myStops, onChange, decide = (fn) => fn() }) {
  const listFor = (spotId) => edits.forSpot(spotId);

  // ---- Pins and roads on the spot map ----
  let layer = null;
  function draw(map, spotId, skipId = null) {
    layer?.remove();
    layer = L.layerGroup().addTo(map);
    const renderer = L.svg({ padding: 0.5 });
    drawMyStops(layer, myStops.forSpot(spotId).filter((s) => s.id !== skipId));
    for (const { rec } of listFor(spotId)) {
      if (rec.id === skipId) continue;
      const title = `${rec.name} (added by hand, not confirmed)`;
      if (rec.path) {
        L.polyline(rec.path, { renderer, color: 'var(--recce)', weight: 5, dashArray: '2 9', lineCap: 'round', className: 'hf-recce-road' }).bindTooltip(title).addTo(layer);
      } else {
        L.marker([rec.lat, rec.lng], {
          title, keyboard: false, zIndexOffset: 400,
          icon: L.divIcon({ className: 'hf-recce-pin', html: `<span>${KINDS[rec.kind].pin}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] })
        }).addTo(layer);
      }
    }
  }
  function clear() { layer?.remove(); layer = null; }

  // ---- Their own stops, on the spot page ----
  /** @param {{ speciesById: Map, places: Map, month: number }} o  as stopLooks() in src/stops.js */
  function stopsCard(spot, onEdit, o) {
    const mine = myStops.forSpot(spot.id);
    if (!mine.length) return null;
    const tool = (label, name, fn) => button(label, { class: 'linkish', [`data-my-stop-${name}`]: '' }, fn);
    return el('div', { class: 'card sd-section', 'data-my-stops': String(mine.length) },
      el('div', { class: 'label' }, 'Your stops'),
      el('div', { class: 'meta' }, 'Only you can see these.'),
      el('ol', { class: 'sd-stops my-stops' }, ...mine.map((s) => {
        const look = looksAt(s, spot, o);
        return el('li', { 'data-my-stop': s.id },
          el('span', { class: 'sd-pin k-mine' }, s.letter),
          el('div', {},
            el('div', { class: 'name' }, MY_KINDS[s.type].label),
            s.name ? el('div', { class: 'meta' }, s.name) : null,
            look.length ? el('div', { class: 'sd-look' }, 'Look for: ', ...speciesLinks(look)) : null,
            el('div', { class: 'meta' }, `Added ${addedOn(s)}`),
            el('div', { class: 'rc-links' },
              el('a', { href: pinUrl(s.lat, s.lng), target: '_blank', rel: 'noopener' }, 'Open in Google Maps'),
              tool('Edit', 'edit', () => onEdit({ ...s, kind: STOP })),
              tool('Remove', 'remove', () => { myStops.remove(s.id); onChange(spot.id); }))));
      })));
  }

  // ---- The warning card on the spot page ----
  function card(spotId, onEdit) {
    const items = listFor(spotId);
    if (!items.length) return null;
    const tool = (label, name, fn) => button(label, { class: 'linkish', [`data-recce-${name}`]: '' }, fn);
    const row = ({ rec, state, mine, id }) => el('li', { 'data-recce-id': rec.id, 'data-state': state },
      ...describe(rec),
      el('span', { class: 'meta' }, `Added ${mine ? 'by you' : 'by someone using the app'} ${addedOn(rec)} ${mine || state === 'asked' ? STATE[state] : ''}`),
      el('div', { class: 'rc-links' },
        el('a', { href: directionsUrl(pointOf(rec)), target: '_blank', rel: 'noopener' }, rec.path ? 'Directions to its start' : 'Directions'),
        mine ? tool('Edit', 'edit', () => onEdit(rec)) : null,
        mine ? tool('Remove', 'remove', () => { edits.remove(rec.id); onChange(spotId); }) : null,
        state === 'asked' ? tool('Approve', 'approve', () => decide(() => edits.approve([id]))) : null,
        state === 'asked' ? tool('Reject', 'reject', () => decide(() => edits.reject(id))) : null,
        !mine && state === 'live' && edits.approving() ? tool('Take down', 'down', () => decide(() => edits.takeDown(rec.id))) : null));
    return el('div', { class: 'recce-card', role: 'note', 'data-recce': String(items.length) },
      el('div', { class: 'rc-title' }, 'Added details, not confirmed'),
      el('ul', {}, ...items.map(row)),
      el('div', { class: 'meta' }, 'Herp Finder has not checked any of this. Read the signs yourself before you park or drive in. It does not change the gate times, access rules or scores.'));
  }

  /** The edit button near the top of the spot page. */
  const editButton = (onStart, onLogin, report = null) => el('div', { class: 'recce-actions' },
    edits.canEdit() ? button('Edit spot details', { class: 'btn recce-open', 'data-recce-open': '' }, onStart)
      : button('Log in to edit spot details', { class: 'btn recce-open', 'data-recce-login': '' }, onLogin), report);

  // ---- The recce panel ----
  let stop = null;
  function start(map, spot, edit = null) {
    stop?.();
    draw(map, spot.id, edit?.id);
    document.body.dataset.recce = 'on';
    const d = { kind: edit?.kind || 'parking', name: edit?.name || '', signs: edit?.signs || 'not-checked', type: edit?.type || 'rock', via: edit?.via || 'map', path: edit?.path ? edit.path.map((p) => [...p]) : [] };
    if (!edit) {
      try {
        const kept = JSON.parse(localStorage.getItem(DRAFT_KEY));
        if (kept?.spotId === spot.id && kept.path?.length) Object.assign(d, { kind: 'road', path: kept.path, via: kept.via, name: kept.name || '' });
      } catch { /* no draft */ }
    }
    let watch = null;
    let wake = null;
    let moving = false;
    const draftLayer = L.layerGroup().addTo(map);
    const renderer = L.svg({ padding: 0.5 });

    const cross = el('div', { class: 'recce-cross', 'aria-hidden': 'true' });
    const msg = el('div', { class: 'meta rc-msg', role: 'status' });
    const say = (t) => { msg.textContent = t; };
    const top = el('div', { class: 'recce-top' }, el('div', {}, el('b', {}, edit ? 'Change this detail' : 'Edit spot details'), el('small', {}, spot.name)),
      button('Close', { class: 'linkish', 'data-recce-close': '' }, () => finish()));
    const panel = el('section', { class: 'recce-panel', 'aria-label': 'Edit spot details' });
    document.body.append(cross, top, panel);
    map.invalidateSize({ animate: false }); // on a big screen the map has just grown

    // The crosshair sits in the middle of the map left showing above the panel.
    const crossPoint = () => {
      const m = map.getContainer().getBoundingClientRect();
      const t = top.getBoundingClientRect().bottom;
      return L.point(m.width / 2, Math.round((t + panel.getBoundingClientRect().top) / 2) - m.top);
    };
    const placeCross = () => { const p = crossPoint(); const m = map.getContainer().getBoundingClientRect(); cross.style.left = `${m.left + p.x}px`; cross.style.top = `${m.top + p.y}px`; };
    const atCross = () => { const ll = map.containerPointToLatLng(crossPoint()); return { lat: ll.lat, lng: ll.lng }; };
    const goTo = (p) => { moving = true; map.panBy(map.latLngToContainerPoint([p.lat, p.lng]).subtract(crossPoint()), { animate: false }); moving = false; };
    const onDrag = () => { if (!moving && d.kind !== 'road') { d.via = 'map'; say(''); } };
    map.on('dragstart zoomstart', onDrag);

    const keepDraft = () => {
      try {
        if (d.kind === 'road' && d.path.length && !edit) localStorage.setItem(DRAFT_KEY, JSON.stringify({ spotId: spot.id, path: d.path, via: d.via, name: d.name }));
        else if (!edit) localStorage.removeItem(DRAFT_KEY);
      } catch { /* full or private: the drawing still works, just not kept over a reload */ }
    };
    const latLngs = () => d.path.map((p) => [p[0], p[1]]);
    function drawPath() {
      draftLayer.clearLayers();
      if (d.kind !== 'road' || !d.path.length) return;
      L.polyline(latLngs(), { renderer, color: 'var(--recce)', weight: 6, dashArray: '2 10', lineCap: 'round', interactive: false, className: 'hf-recce-draft' }).addTo(draftLayer);
      L.circleMarker(latLngs()[0], { renderer, radius: 6, color: 'var(--recce)', fillColor: 'var(--recce-soft)', fillOpacity: 1, interactive: false }).addTo(draftLayer);
    }

    const geoError = (err) => say(err.code === 1 ? 'Location is blocked. Allow it in your browser settings.' : 'No GPS fix yet. Try again with a clear view of the sky.');
    function useGps(btn) {
      if (!navigator.geolocation) { say('This phone has no GPS available.'); return; }
      btn.disabled = true;
      say('Finding you...');
      navigator.geolocation.getCurrentPosition((pos) => {
        btn.disabled = false;
        if (!panel.isConnected) return;
        goTo({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        d.via = 'gps';
        say(`At your position, good to about ${Math.round(pos.coords.accuracy)} m.`);
      }, (err) => { btn.disabled = false; geoError(err); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    }
    async function record() {
      if (watch !== null) { stopRecording(); fill(); return; }
      if (!navigator.geolocation) { say('This phone has no GPS available.'); return; }
      d.via = 'gps';
      watch = navigator.geolocation.watchPosition((pos) => {
        if (!addFix(d.path, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, null, 15)) return;
        keepDraft();
        drawPath();
        goTo({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        say(`Recording: ${pathKm(d.path)} km so far.`);
        for (const b of panel.querySelectorAll('[data-needs-path]')) b.disabled = d.path.length < 2;
      }, geoError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
      fill();
      say('Recording. Waiting for GPS...');
      // Phones pause GPS when the screen locks, so hold the screen on if allowed.
      try { const lock = await navigator.wakeLock?.request('screen'); if (watch === null) lock?.release(); else wake = lock; } catch { /* not allowed: the note on screen covers it */ }
    }
    function stopRecording() {
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      watch = null;
      wake?.release().catch(() => {});
      wake = null;
    }

    function fill() {
      const road = d.kind === 'road';
      const rec = watch !== null;
      const types = el('div', { class: 'rc-types', role: 'group', 'aria-label': 'What is here' },
        ...Object.entries(TYPES).filter(([k]) => !edit || (k === STOP) === (edit.kind === STOP)).map(([k, v]) => {
          const b = button(v.label, { 'data-kind': k, 'aria-pressed': String(k === d.kind) }, () => { d.kind = k; fill(); });
          b.disabled = rec;
          return b;
        }));
      const name = el('input', { type: 'text', maxlength: '80', placeholder: TYPES[d.kind].hint, 'aria-label': 'Short description', 'data-recce-name': '' });
      name.value = d.name;
      name.addEventListener('input', () => { d.name = name.value; keepDraft(); });
      let signs = null;
      if (d.kind === 'parking') {
        signs = el('select', { 'aria-label': 'What the signs say', 'data-recce-signs': '' }, ...Object.entries(SIGNS).map(([v, t]) => el('option', { value: v }, t)));
        signs.value = d.signs;
        signs.addEventListener('change', () => { d.signs = signs.value; });
      }
      let type = null;
      if (d.kind === STOP) {
        type = el('select', { 'aria-label': 'What to check', 'data-recce-type': '' }, ...Object.entries(MY_KINDS).map(([v, k]) => el('option', { value: v }, k.label)));
        type.value = d.type;
        type.addEventListener('change', () => { d.type = type.value; });
      }
      const save = button(edit ? 'Save changes' : `Save ${TYPES[d.kind].label.toLowerCase()}`, { class: 'btn pri', 'data-recce-save': '' }, saveIt);
      let tools;
      if (road) {
        const undo = button('Undo', { class: 'btn', 'data-recce-undo': '' }, () => { d.path.pop(); keepDraft(); drawPath(); fill(); });
        undo.disabled = rec || !d.path.length;
        const add = button('Add point', { class: 'btn', 'data-recce-point': '' }, () => {
          const p = atCross();
          d.path.push([p.lat, p.lng]);
          d.via = 'map';
          keepDraft(); drawPath(); fill();
          say(d.path.length < 2 ? 'Now slide to the next bend and add another.' : `${pathKm(d.path)} km so far.`);
        });
        add.disabled = rec;
        save.disabled = d.path.length < 2;
        save.dataset.needsPath = '';
        tools = [el('div', { class: 'rc-row' }, add, undo, button(rec ? 'Stop recording' : 'Record drive', { class: `btn${rec ? ' rc-rec' : ''}`, 'data-recce-record': '', 'aria-pressed': String(rec) }, record)),
          el('div', { class: 'meta' }, rec ? 'Leave this open and the phone alone while you drive. Stop recording once you have parked.' : 'Slide the map and add a point at each bend, or record it as you drive.')];
      } else {
        tools = [el('div', { class: 'meta' }, 'Slide the map so the crosshair is on the place, or use your GPS when you are there.')];
      }
      cross.hidden = rec;
      const gps = road ? null : button('Use my GPS', { class: 'btn', 'data-recce-gps': '' }, (e) => useGps(e.currentTarget));
      panel.replaceChildren(types, ...tools, ...(type ? [type] : []), name, ...(signs ? [signs] : []), msg, el('div', { class: 'rc-row' }, gps, save),
        el('div', { class: 'meta rc-foot' }, d.kind === STOP ? 'Only you can see your stops. They are saved with your account.' : 'You see it straight away. Everyone else sees it once it has been looked over, marked as not confirmed. Leave out animal finds.'));
      drawPath();
      placeCross();
    }

    function saveIt() {
      stopRecording();
      const seenOn = edit?.seenOn || today();
      if (d.kind === STOP) {
        const at = atCross();
        const wrong = myStops.save({ id: edit?.id, spot, type: d.type, name: d.name, at, via: d.via, seenOn });
        if (wrong) { fill(); say(`Not saved: ${wrong}.`); return; }
        finish();
        showSaved(at);
        const card = document.querySelector('details[data-my-stops]');
        if (card) card.open = true;
        return;
      }
      const rec = makeRecord({ id: edit?.id || newId(d.kind, seenOn), spotId: spot.id, kind: d.kind, name: d.name, at: atCross(), path: latLngs(), signs: d.signs, via: d.via, seenOn });
      const bad = recordProblems(rec, spot);
      if (bad.length) { fill(); say(`Not saved: this ${bad[0]}.`); return; }
      if (!edits.save(rec)) { fill(); say('Not saved: this phone is out of storage or blocks it.'); return; }
      if (!edit) { try { localStorage.removeItem(DRAFT_KEY); } catch { /* nothing kept */ } }
      finish();
      showSaved(pointOf(rec));
    }
    /** Show what was just saved, in the strip of map above the half-height sheet. */
    function showSaved(p) {
      const size = map.getSize();
      map.panBy(map.latLngToContainerPoint([p.lat, p.lng]).subtract([size.x / 2, size.y * (isWide() ? 0.5 : 0.22)]), { animate: false });
    }
    function finish() {
      stop?.();
      onChange(spot.id);
    }
    const onKey = (e) => { if (e.key === 'Escape') finish(); };
    const onResize = () => placeCross();
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    stop = () => {
      stopRecording();
      map.off('dragstart zoomstart', onDrag);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      draftLayer.remove();
      cross.remove(); top.remove(); panel.remove();
      delete document.body.dataset.recce;
      stop = null;
    };

    fill();
    goTo(edit && !edit.path ? pointOf(edit) : d.path.length ? { lat: d.path.at(-1)[0], lng: d.path.at(-1)[1] } : spot.parking);
    if (d.path.length && !edit) say(`Picked up your unsaved road: ${pathKm(d.path)} km.`);
  }

  /** Changes when what is shown at a spot does. */
  const print = (spotId) => JSON.stringify([listFor(spotId), edits.reports(spotId), myStops.forSpot(spotId), edits.correct(spotId), edits.canEdit()]);

  return { print, draw, clear() { stop?.(); clear(); }, card, stopsCard, editButton, start, isOpen: () => stop !== null };
}
