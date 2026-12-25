// Edit spot details, called recce mode until 26 Dec 2026 (Lucas, 23 Dec 2026; mockups in project files mockups/recce,
// option A plus C's drive recording). A panel over the spot map: slide the map
// under the crosshair or use GPS, say what it is, save. Roads are drawn point
// by point or recorded while driving. Logic and storage are in recce-core.js.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { addFix } from './log-core.js';
import { directionsUrl } from './spot-detail.js';
import {
  KINDS, SIGNS, issueLink, loadRecce, makeRecord, mergeRecce, newId, pathKm, pointOf,
  recordProblems, saveRecce, threatenedNamed, tidyStore
} from './recce-core.js';

const DRAFT_KEY = 'hf.recceDraft.v1';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const button = (text, attrs, fn) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', fn); return b; };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
const niceDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * @param {object} o { live, species, onChange(spotId), canSend() -> may this phone send notes to the live app }  live: checked data/recce.json records
 */
export function createRecce({ live, species, onChange, canSend = () => true }) {
  const store = tidyStore(live, loadRecce(localStorage));
  saveRecce(localStorage, store);
  const listFor = (spotId) => mergeRecce(live, store).filter((x) => x.rec.spotId === spotId);
  const threatened = (r) => threatenedNamed(r.name, species);

  // ---- Pins and roads on the spot map ----
  let layer = null;
  function draw(map, spotId, skipId = null) {
    layer?.remove();
    layer = L.layerGroup().addTo(map);
    const renderer = L.svg({ padding: 0.5 });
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

  // ---- The warning card on the spot page ----
  function card(spotId, onEdit) {
    const items = listFor(spotId);
    const removedLive = store.removed.length;
    const waiting = items.filter((x) => x.state === 'phone');
    if (!items.length && !removedLive) return null;
    const row = ({ rec, state }) => el('li', { 'data-recce-id': rec.id, 'data-state': state },
      el('b', {}, `${KINDS[rec.kind].label}: `), rec.name, '. ',
      rec.signs ? `${SIGNS[rec.signs]}. ` : '', rec.path ? `About ${pathKm(rec.path)} km. ` : '',
      el('span', { class: 'meta' }, `Added ${niceDate(rec.seenOn)}, ${rec.via === 'gps' ? 'by GPS on site' : 'placed by hand on the map'}. ${state === 'live' ? 'Saved in the app.' : 'Only on this phone so far.'}`),
      el('div', { class: 'rc-links' },
        el('a', { href: directionsUrl(pointOf(rec)), target: '_blank', rel: 'noopener' }, rec.path ? 'Directions to its start' : 'Directions'),
        button('Edit', { class: 'linkish', 'data-recce-edit': '' }, () => onEdit(rec)),
        button('Remove', { class: 'linkish', 'data-recce-remove': '' }, () => remove(rec, state))));
    const box = el('div', { class: 'recce-card', role: 'note', 'data-recce': String(items.length) },
      el('div', { class: 'rc-title' }, 'Added details, not confirmed'),
      items.length ? el('ul', {}, ...items.map(row)) : null,
      el('div', { class: 'meta' }, "Habitat Finder has not checked any of this. Read the signs yourself before you park or drive in. It does not change the gate times, access rules or scores."));
    if (canSend() && (waiting.length || removedLive)) box.append(sendRow());
    return box;
  }

  // Everything waiting, from every spot, goes in one form.
  function sendRow() {
    const blocked = store.records.filter((r) => threatened(r).length);
    const ready = store.records.filter((r) => !threatened(r).length);
    const n = ready.length + store.removed.length;
    const out = el('div', { class: 'rc-send' });
    if (blocked.length) out.append(el('div', { class: 'meta', 'data-recce-blocked': '' }, `${blocked.length === 1 ? 'One note names' : `${blocked.length} notes name`} a threatened species, so ${blocked.length === 1 ? 'it stays' : 'they stay'} on this phone. Edit out the species to send ${blocked.length === 1 ? 'it' : 'them'}.`));
    if (n) {
      const link = issueLink(ready, store.removed);
      out.append(
        el('a', { class: 'btn', href: link.url, target: '_blank', rel: 'noopener', 'data-recce-send': '' }, `Send ${n - link.left} change${n - link.left === 1 ? '' : 's'} to the app`),
        el('div', { class: 'meta' }, `Opens a filled-in GitHub form. Tap Submit there and it goes live in about 5 to 10 minutes. The form and the notes are public, so leave out animal finds.${link.left ? ` ${link.left} more will be left to send after that.` : ''}`));
    }
    return out;
  }

  function remove(rec, state) {
    store.records = store.records.filter((r) => r.id !== rec.id);
    if (state === 'live' || live.some((r) => r.id === rec.id)) store.removed = [...new Set([...store.removed, rec.id])];
    saveRecce(localStorage, store);
    onChange(rec.spotId);
  }

  // ---- The recce panel ----
  let stop = null;
  function start(map, spot, edit = null) {
    stop?.();
    draw(map, spot.id, edit?.id);
    document.body.dataset.recce = 'on';
    const d = { kind: edit?.kind || 'parking', name: edit?.name || '', signs: edit?.signs || 'not-checked', via: edit?.via || 'map', path: edit?.path ? edit.path.map((p) => [...p]) : [] };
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

    // The crosshair sits in the middle of the map left showing above the panel.
    const crossPoint = () => {
      const m = map.getContainer().getBoundingClientRect();
      const t = top.getBoundingClientRect().bottom;
      return L.point(m.width / 2, Math.round((t + panel.getBoundingClientRect().top) / 2) - m.top);
    };
    const placeCross = () => { const p = crossPoint(); cross.style.left = `${p.x}px`; cross.style.top = `${p.y}px`; };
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
        ...Object.entries(KINDS).map(([k, v]) => {
          const b = button(v.label, { 'data-kind': k, 'aria-pressed': String(k === d.kind) }, () => { d.kind = k; fill(); });
          b.disabled = rec;
          return b;
        }));
      const name = el('input', { type: 'text', maxlength: '80', placeholder: KINDS[d.kind].hint, 'aria-label': 'Short description', 'data-recce-name': '' });
      name.value = d.name;
      name.addEventListener('input', () => { d.name = name.value; keepDraft(); });
      let signs = null;
      if (d.kind === 'parking') {
        signs = el('select', { 'aria-label': 'What the signs say', 'data-recce-signs': '' }, ...Object.entries(SIGNS).map(([v, t]) => el('option', { value: v }, t)));
        signs.value = d.signs;
        signs.addEventListener('change', () => { d.signs = signs.value; });
      }
      const save = button(edit ? 'Save changes' : `Save ${KINDS[d.kind].label.toLowerCase()}`, { class: 'btn pri', 'data-recce-save': '' }, saveIt);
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
      panel.replaceChildren(types, ...tools, name, ...(signs ? [signs] : []), msg, el('div', { class: 'rc-row' }, gps, save),
        el('div', { class: 'meta rc-foot' }, 'Saved as not confirmed, on this phone first.'));
      drawPath();
      placeCross();
    }

    function saveIt() {
      stopRecording();
      const seenOn = edit?.seenOn || today();
      const rec = makeRecord({ id: edit?.id || newId(d.kind, seenOn), spotId: spot.id, kind: d.kind, name: d.name, at: atCross(), path: latLngs(), signs: d.signs, via: d.via, seenOn });
      const bad = recordProblems(rec, spot);
      if (bad.length) { fill(); say(`Not saved: this ${bad[0]}.`); return; }
      const next = [...store.records.filter((r) => r.id !== rec.id), rec];
      if (!saveRecce(localStorage, { ...store, records: next })) { fill(); say('Not saved: this phone is out of storage or blocks it.'); return; }
      store.records = next;
      if (!edit) { try { localStorage.removeItem(DRAFT_KEY); } catch { /* nothing kept */ } }
      finish();
      // Show what was just saved, in the strip of map above the half-height sheet.
      const p = pointOf(rec);
      const size = map.getSize();
      map.panBy(map.latLngToContainerPoint([p.lat, p.lng]).subtract([size.x / 2, size.y * 0.22]), { animate: false });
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

  /** The notes on the phone changed under us (another device, same account). */
  function reload() { Object.assign(store, tidyStore(live, loadRecce(localStorage))); }

  return { reload, draw, clear() { stop?.(); clear(); }, card, start, isOpen: () => stop !== null };
}
